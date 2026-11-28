import math

from tayo.config import EMBEDDING_DIM
from tayo.vector.embedder import LocalKoreanEmbedder, to_pgvector_literal
from tayo.vector.collect_notices import (
    clean_html_text,
    match_gangseo_route,
    parse_rss_xml,
)


def _cosine_similarity(a: list[float], b: list[float]) -> float:
    return sum(x * y for x, y in zip(a, b, strict=True))


def test_local_embedder_dimension_and_unit_norm() -> None:
    embedder = LocalKoreanEmbedder()
    vec = embedder.embed("마곡역 도로 공사로 601번 임시 우회 운행")

    assert len(vec) == EMBEDDING_DIM
    norm = math.sqrt(sum(v * v for v in vec))
    assert math.isclose(norm, 1.0, rel_tol=1e-6)
    literal = to_pgvector_literal(vec)
    assert literal.startswith("[") and literal.endswith("]")


def test_semantic_ranking_for_gangseo_bus_queries() -> None:
    embedder = LocalKoreanEmbedder()

    doc_detour = embedder.embed(
        "[우회운행] 601번 마곡역 인근 공항대로 도로 포장 공사로 인한 임시 우회 운행 안내"
    )
    doc_airport = embedder.embed(
        "[공항안내] 김포공항 국내선·국제선 청사 경유 공항리무진 승차장 위치 및 배차 안내"
    )
    doc_snow = embedder.embed(
        "[기상·통제] 강서구 화곡동·우장산 고지대 폭설 및 도로 결빙 시 마을버스 우회 운행 기준"
    )

    q_magok = embedder.embed("마곡역 공사 때문에 우회하는 버스 있어?", task_type="query")
    q_airport = embedder.embed("김포공항 리무진 어디서 타?", task_type="query")
    q_snow = embedder.embed("눈 많이 오면 화곡동 마을버스 어떻게 다녀?", task_type="query")

    assert _cosine_similarity(q_magok, doc_detour) > _cosine_similarity(q_magok, doc_airport)
    assert _cosine_similarity(q_airport, doc_airport) > _cosine_similarity(q_airport, doc_detour)
    assert _cosine_similarity(q_snow, doc_snow) > _cosine_similarity(q_snow, doc_airport)


def test_clean_html_text_strips_tags_and_entities() -> None:
    raw = "<p>네,&nbsp;받을 수 있습니다.<br />11월 1일부터&nbsp;시행됩니다.</p>"
    assert clean_html_text(raw) == "네, 받을 수 있습니다.\n11월 1일부터 시행됩니다."


def test_match_gangseo_route_avoids_partial_number_false_positives() -> None:
    gangseo_routes = ["601", "6628", "강서05", "6011"]
    assert match_gangseo_route("601번 개화동 방향 임시 우회", gangseo_routes) == "601"
    assert match_gangseo_route("6011번 공항버스 안내", gangseo_routes) == "6011"
    assert match_gangseo_route("강서05 마을버스 정류소 이설", gangseo_routes) == "강서05"
    assert match_gangseo_route("601호 사무실 이전 안내", gangseo_routes) is None


def test_parse_rss_xml_extracts_seoul_traffic_item() -> None:
    sample_xml = """<?xml version="1.0" encoding="UTF-8"?>
    <rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/">
      <channel>
        <item>
          <title>모바일 기후동행패스 환급금을 현금으로 받을 수 있나요?</title>
          <link>https://news.seoul.go.kr/traffic/archives/519473</link>
          <pubDate>2026-11-26 15:36:13</pubDate>
          <category><![CDATA[기후동행패스 FAQ]]></category>
          <content:encoded><![CDATA[<p>네, 받을 수 있습니다.<br />계좌 입금 가능합니다.</p>]]></content:encoded>
        </item>
      </channel>
    </rss>
    """
    items = parse_rss_xml(sample_xml)
    assert len(items) == 1
    assert items[0]["notice_key"] == "seoul-traffic-519473"
    assert items[0]["source_url"] == "https://news.seoul.go.kr/traffic/archives/519473"
    assert "계좌 입금 가능합니다." in str(items[0]["content"])
