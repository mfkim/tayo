import argparse
from datetime import datetime, timedelta, timezone
from email.utils import parsedate_to_datetime
import hashlib
import html
import logging
import re
import xml.etree.ElementTree as ET

from sqlalchemy import text

from tayo.config import SEOUL_TRAFFIC_RSS_URL
from tayo.db import engine, init_db
from tayo.etl.extract import create_http_session
from tayo.vector.embedder import get_embedder, to_pgvector_literal

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s - %(message)s",
)
logger = logging.getLogger(__name__)

KST = timezone(timedelta(hours=9))
CONTENT_NS = "{http://purl.org/rss/1.0/modules/content/}encoded"

ILLEGAL_XML_CHARS = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f]")
SCRIPT_STYLE_PATTERN = re.compile(r"<(script|style)[^>]*>.*?</\1>", re.IGNORECASE | re.DOTALL)
BLOCK_TAG_PATTERN = re.compile(r"<(?:br\s*/?|/p|/div|/li|/tr|/h[1-6])>", re.IGNORECASE)
HTML_TAG_PATTERN = re.compile(r"<[^>]+>")
MULTI_SPACE_PATTERN = re.compile(r"[ \t\r\f\v]+")
MULTI_NEWLINE_PATTERN = re.compile(r"\n{2,}")
ARCHIVE_ID_PATTERN = re.compile(r"(?:archives/|[?&]p=)(\d+)")

UPSERT_NOTICE_SQL = text("""
                         INSERT INTO bus_notices (notice_key, route_name, category, title, content,
                                                  published_at, embedding_model, embedding, source_name, source_url)
                         VALUES (:notice_key, :route_name, :category, :title, :content,
                                 :published_at, :embedding_model, CAST(:embedding AS vector), :source_name,
                                 :source_url) ON CONFLICT (notice_key) DO
                         UPDATE SET
                             route_name = EXCLUDED.route_name,
                             category = EXCLUDED.category,
                             title = EXCLUDED.title,
                             content = EXCLUDED.content,
                             published_at = EXCLUDED.published_at,
                             embedding_model = EXCLUDED.embedding_model,
                             embedding = EXCLUDED.embedding,
                             source_name = EXCLUDED.source_name,
                             source_url = EXCLUDED.source_url
                         """)

PURGE_SEED_SQL = text("DELETE FROM bus_notices WHERE notice_key LIKE 'gs-2026-%'")


def clean_html_text(raw_html: str | None, max_length: int = 1200) -> str:
    """RSS HTML 본문에서 태그와 특수 공백을 제거해 검색 가능한 평문으로 정제"""
    if not raw_html:
        return ""

    text_val = SCRIPT_STYLE_PATTERN.sub(" ", raw_html)
    text_val = BLOCK_TAG_PATTERN.sub("\n", text_val)
    text_val = HTML_TAG_PATTERN.sub(" ", text_val)
    text_val = html.unescape(text_val).replace("\xa0", " ")
    text_val = MULTI_SPACE_PATTERN.sub(" ", text_val)
    text_val = re.sub(r" *\n *", "\n", text_val)
    text_val = MULTI_NEWLINE_PATTERN.sub("\n", text_val).strip()

    if len(text_val) > max_length:
        return text_val[: max_length - 1].rstrip() + "…"
    return text_val


def parse_rss_datetime(raw_date: str | None) -> datetime:
    """서울시 RSS의 'YYYY-MM-DD HH:MM:SS' 또는 RFC 2822 날짜를 UTC datetime으로 변환"""
    if not raw_date:
        return datetime.now(timezone.utc)

    cleaned = raw_date.strip()
    for fmt in ("%Y-%m-%d %H:%M:%S", "%Y-%m-%d"):
        try:
            dt = datetime.strptime(cleaned, fmt).replace(tzinfo=KST)
            return dt.astimezone(timezone.utc)
        except ValueError:
            continue

    try:
        dt = parsedate_to_datetime(cleaned)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=KST)
        return dt.astimezone(timezone.utc)
    except (TypeError, ValueError):
        return datetime.now(timezone.utc)


def build_notice_key(link: str, guid: str, title: str) -> str:
    for candidate in (link, guid):
        match = ARCHIVE_ID_PATTERN.search(candidate)
        if match:
            return f"seoul-traffic-{match.group(1)}"

    digest = hashlib.sha1(f"{link}|{title}".encode("utf-8")).hexdigest()[:16]
    return f"seoul-traffic-{digest}"


def classify_notice_category(title: str, content: str, rss_categories: list[str]) -> str:
    combined = f"{title} {content} {' '.join(rss_categories)}"
    if any(k in combined for k in ("우회", "통제", "집회", "공사", "미정차")):
        return "우회·통제"
    if any(k in combined for k in ("정류소", "정류장", "이설", "신설", "폐쇄")):
        return "정류소변경"
    if any(k in combined for k in ("기후동행", "환급", "요금", "패스", "카드", "마일리지")):
        return "요금·패스"
    if any(k in combined for k in ("첫차", "막차", "심야", "배차", "증차", "연장")):
        return "배차·시간"
    if any(k in combined for k in ("버스", "노선", "시내버스", "마을버스", "공항버스")):
        return "버스안내"
    return "교통일반"


def match_gangseo_route(text_body: str, gangseo_route_names: list[str]) -> str | None:
    """공지 텍스트에서 강서구 경유 노선(60개) 중 언급된 노선명을 정규식으로 추출"""
    if not text_body or not gangseo_route_names:
        return None

    # 긴 노선명부터 매칭해 '6011'이 '601'로 오탐되는 현상 방지
    for route_name in sorted(gangseo_route_names, key=len, reverse=True):
        escaped = re.escape(route_name)
        if route_name.isdigit():
            # 숫자 단독 노선은 '번/버스/노선' 접미사가 있을 때만 매칭해 호수·금액 오탐 방지
            pattern = re.compile(rf"(?<![0-9-]){escaped}(?:\s*번|버스|노선)(?![0-9])")
        else:
            pattern = re.compile(rf"(?<![가-힣a-zA-Z0-9]){escaped}(?![0-9])")

        if pattern.search(text_body):
            return route_name
    return None


def parse_rss_xml(xml_text: str) -> list[dict[str, object]]:
    """RSS XML 문자열에서 item 목록을 구조화된 딕셔너리로 파싱"""
    sanitized = ILLEGAL_XML_CHARS.sub("", xml_text).strip()
    root = ET.fromstring(sanitized)

    items: list[dict[str, object]] = []
    for item in root.findall("./channel/item"):
        title = clean_html_text(item.findtext("title"), max_length=200)
        link = (item.findtext("link") or "").strip()
        guid = (item.findtext("guid") or "").strip()
        pub_date = parse_rss_datetime(item.findtext("pubDate"))
        categories = [
            clean_html_text(cat.text, max_length=50)
            for cat in item.findall("category")
            if cat.text and cat.text.strip()
        ]

        raw_content = item.findtext(CONTENT_NS) or item.findtext("description") or ""
        content = clean_html_text(raw_content, max_length=1200)
        if not title or not content:
            continue

        items.append(
            {
                "notice_key": build_notice_key(link, guid, title),
                "title": title,
                "content": content,
                "published_at": pub_date,
                "rss_categories": categories,
                "source_url": link or None,
            }
        )
    return items


def fetch_seoul_traffic_rss(pages: int = 3) -> list[dict[str, object]]:
    """서울시 교통 새소식 RSS를 지정 페이지 수만큼 수집하고 중복 제거"""
    collected: list[dict[str, object]] = []
    seen_keys: set[str] = set()

    with create_http_session() as session:
        session.headers.update({"User-Agent": "TAYO-Bus-Data-Pipeline/0.2"})
        for page in range(1, pages + 1):
            params = {"paged": page} if page > 1 else None
            response = session.get(SEOUL_TRAFFIC_RSS_URL, params=params, timeout=15)
            if response.status_code == 404:
                logger.info("RSS %d페이지 없음(404) — 수집 종료", page)
                break
            response.raise_for_status()

            page_items = parse_rss_xml(response.text)
            new_count = 0
            for item in page_items:
                key = str(item["notice_key"])
                if key not in seen_keys:
                    seen_keys.add(key)
                    collected.append(item)
                    new_count += 1

            logger.info("RSS %d페이지 수집 완료: %d건 (신규 %d건)", page, len(page_items), new_count)
            if new_count == 0:
                break

    return collected


def load_gangseo_route_names() -> list[str]:
    with engine.connect() as conn:
        rows = conn.execute(text("SELECT route_name FROM v_bus_routes_current")).scalars().all()
    return list(rows)


def collect_and_index_notices(*, pages: int = 3, purge_seeds: bool = True) -> int:
    init_db()
    embedder = get_embedder()
    gangseo_routes = load_gangseo_route_names()
    raw_notices = fetch_seoul_traffic_rss(pages=pages)

    if not raw_notices:
        logger.warning("수집된 공지사항이 없습니다.")
        return 0

    rows = []
    matched_route_count = 0
    for item in raw_notices:
        title = str(item["title"])
        content = str(item["content"])
        rss_cats = list(item["rss_categories"])
        category = classify_notice_category(title, content, rss_cats)
        route_name = match_gangseo_route(f"{title} {content}", gangseo_routes)
        if route_name:
            matched_route_count += 1

        tag_text = " ".join(rss_cats)
        doc_text = f"[{category}] {tag_text} {route_name or ''} {title} {content}"
        vector = embedder.embed(doc_text, task_type="document")

        rows.append(
            {
                "notice_key": item["notice_key"],
                "route_name": route_name,
                "category": category,
                "title": title,
                "content": content,
                "published_at": item["published_at"],
                "embedding_model": embedder.model_name,
                "embedding": to_pgvector_literal(vector),
                "source_name": "seoul-traffic-rss",
                "source_url": item["source_url"],
            }
        )

    with engine.begin() as conn:
        if purge_seeds:
            deleted = conn.execute(PURGE_SEED_SQL).rowcount
            if deleted:
                logger.info("기존 더미 시드 공지 %d건 삭제 완료", deleted)
        conn.execute(UPSERT_NOTICE_SQL, rows)

    logger.info(
        "실제 서울시 교통 공지 %d건 임베딩 적재 완료 (모델: %s, 강서구 노선 매핑: %d건)",
        len(rows),
        embedder.model_name,
        matched_route_count,
    )
    return len(rows)


def main() -> None:
    parser = argparse.ArgumentParser(description="서울시 교통 새소식 RSS 실데이터 수집 및 pgvector 적재")
    parser.add_argument("--pages", type=int, default=3, help="수집할 RSS 페이지 수 (기본 3)")
    parser.add_argument("--keep-seeds", action="store_true", help="기존 더미 시드(gs-2026-*) 유지")
    args = parser.parse_args()

    collect_and_index_notices(pages=args.pages, purge_seeds=not args.keep_seeds)


if __name__ == "__main__":
    main()
