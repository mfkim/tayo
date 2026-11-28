from datetime import datetime, timezone
import logging

from sqlalchemy import text

from tayo.db import engine, init_db
from tayo.vector.embedder import get_embedder, to_pgvector_literal

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s - %(message)s",
)
logger = logging.getLogger(__name__)

SAMPLE_NOTICES: list[dict[str, str | None]] = [
    {
        "notice_key": "gs-2026-001",
        "route_name": "601",
        "category": "우회운행",
        "title": "601번 마곡역 인근 공항대로 도로 포장 공사로 인한 임시 우회 운행 안내",
        "content": (
            "마곡역 교차로 야간 도로 포장 정비 공사로 인해 601번 개화동 방향 노선이 "
            "발산역에서 마곡중앙로로 임시 우회 운행합니다. 공사 시간 중 마곡역 1번 출구 정류소는 미정차합니다."
        ),
        "published_at": "2026-11-28T09:00:00+09:00",
    },
    {
        "notice_key": "gs-2026-002",
        "route_name": "6628",
        "category": "배차조정",
        "title": "6628번 출근 시간대 화곡·까치산 구간 혼잡 완화 증차 및 배차간격 단축",
        "content": (
            "평일 오전 7시~9시 출근 러시아워 승객 집중으로 6628번(외발산동~여의도) 차량을 "
            "2대 추가 투입하여 배차간격을 기존 7분에서 5~6분으로 단축 운행합니다."
        ),
        "published_at": "2026-11-27T14:30:00+09:00",
    },
    {
        "notice_key": "gs-2026-003",
        "route_name": "강서05",
        "category": "정류소변경",
        "title": "마을버스 강서05 강서구청 사거리 정류소 임시 이설 안내",
        "content": (
            "강서구청 인근 보도블록 정비 및 지하 매설물 공사로 강서05번 강서구청 정류소가 "
            "전방 40m 지점 임시 승차장으로 이동 운영됩니다."
        ),
        "published_at": "2026-11-26T11:00:00+09:00",
    },
    {
        "notice_key": "gs-2026-004",
        "route_name": "601",
        "category": "시간조정",
        "title": "601번 동절기 개화동 기점 첫차 시각 조정 및 막차 운행 안내",
        "content": (
            "동절기 새벽 출근 승객 편의를 위해 601번 개화동 출발 첫차 시각은 04:00로 유지되며, "
            "혜화역 회차 막차 출발 시각을 22:50으로 정시 운영합니다."
        ),
        "published_at": "2026-11-25T16:20:00+09:00",
    },
    {
        "notice_key": "gs-2026-005",
        "route_name": None,
        "category": "기상·통제",
        "title": "강서구 화곡동·우장산 고지대 폭설 및 도로 결빙 시 마을버스 우회 운행 기준",
        "content": (
            "겨울철 대설주의보 발령 및 언덕길 결빙 발생 시 우장산·화곡본동 경유 마을버스와 지선버스는 "
            "제설 완료 전까지 주요 간선도로(화곡로·강서로)로 안전 우회 운행합니다."
        ),
        "published_at": "2026-11-24T10:15:00+09:00",
    },
    {
        "notice_key": "gs-2026-006",
        "route_name": None,
        "category": "공항안내",
        "title": "김포공항 국내선·국제선 청사 경유 공항리무진 승차장 위치 및 배차 안내",
        "content": (
            "김포공항 국내선 1층 3~5번 승차장 및 국제선 1층 6번 승차장에서 강서구 방면 및 "
            "인천공항 연계 공항버스를 이용할 수 있으며 심야 시간대에는 배차간격이 확대됩니다."
        ),
        "published_at": "2026-11-23T13:00:00+09:00",
    },
    {
        "notice_key": "gs-2026-007",
        "route_name": "강서05",
        "category": "정류소변경",
        "title": "발산역·마곡지구 지하철 5호선 환승 연계 정류소 명칭 변경 안내",
        "content": (
            "강서05번 및 발산역 경유 노선의 이용객 혼선을 줄이기 위해 기존 마곡동 정류소 명칭을 "
            "'발산역·이대서울병원'으로 통일 변경하여 환승 안내를 강화합니다."
        ),
        "published_at": "2026-11-22T09:40:00+09:00",
    },
    {
        "notice_key": "gs-2026-008",
        "route_name": "6628",
        "category": "우회운행",
        "title": "주말 여의도공원 대규모 행사 및 집회로 인한 6628번 구간 통제 우회 안내",
        "content": (
            "토요일 오후 여의대로 일대 대규모 집회 및 도로 통제로 인해 여의도 방면 6628번 버스가 "
            "국회의사당역을 경유하지 않고 여의도환승센터에서 조기 회차 운행합니다."
        ),
        "published_at": "2026-11-21T18:00:00+09:00",
    },
    {
        "notice_key": "gs-2026-009",
        "route_name": None,
        "category": "시간조정",
        "title": "연말 강서구 주요 역세권(가양역·등촌역·염창역) 심야 막차 연장 운행 계획",
        "content": (
            "12월 연말 귀가 수요 증가에 맞춰 가양역·등촌역·염창역 공항대로 구간을 지나는 "
            "주요 간선·지선버스의 막차 시각을 자정 이후까지 한시적으로 연장 운영합니다."
        ),
        "published_at": "2026-11-20T15:10:00+09:00",
    },
    {
        "notice_key": "gs-2026-010",
        "route_name": None,
        "category": "일반안내",
        "title": "강서구 전 노선 전기 저상버스 확대 투입 및 휠체어 탑승 지원 안내",
        "content": (
            "교통약자 이동 편의 증진을 위해 강서구 관내 간선·지선·마을버스 노선에 친환경 전기 저상버스를 "
            "순차 도입하고 있으며 승하차 시 리프트 작동 안내 방송을 제공합니다."
        ),
        "published_at": "2026-11-19T11:30:00+09:00",
    },
    {
        "notice_key": "gs-2026-011",
        "route_name": None,
        "category": "정류소변경",
        "title": "강서농수산물시장 및 수명산파크 방면 정류소 신설 및 BIT 단말기 설치 완료",
        "content": (
            "수명산파크 3단지 인근 신규 정류소에 버스도착정보안내단말기(BIT)를 신규 설치하여 "
            "실시간 도착 예정 시간과 혼잡도 정보를 확인할 수 있습니다."
        ),
        "published_at": "2026-11-18T14:00:00+09:00",
    },
    {
        "notice_key": "gs-2026-012",
        "route_name": None,
        "category": "배차조정",
        "title": "방화동·개화산역 출근 시간대 9호선 혼잡 분산용 맞춤버스 연계 안내",
        "content": (
            "지하철 9호선 개화·김포공항·가양 구간 급행 열차 혼잡을 분산하기 위해 방화동과 여의도를 "
            "직결하는 출근 시간대 다람쥐버스 및 간선버스 배차를 집중 편성했습니다."
        ),
        "published_at": "2026-11-17T08:50:00+09:00",
    },
]

UPSERT_NOTICE_SQL = text("""
                         INSERT INTO bus_notices (notice_key, route_name, category, title, content,
                                                  published_at, embedding_model, embedding)
                         VALUES (:notice_key, :route_name, :category, :title, :content,
                                 :published_at, :embedding_model,
                                 CAST(:embedding AS vector)) ON CONFLICT (notice_key) DO
                         UPDATE SET
                             route_name = EXCLUDED.route_name,
                             category = EXCLUDED.category,
                             title = EXCLUDED.title,
                             content = EXCLUDED.content,
                             published_at = EXCLUDED.published_at,
                             embedding_model = EXCLUDED.embedding_model,
                             embedding = EXCLUDED.embedding
                         """)


def seed_notices() -> int:
    init_db()
    embedder = get_embedder()
    logger.info("임베딩 모델 [%s]로 공지 %d건 벡터화 및 적재 시작", embedder.model_name, len(SAMPLE_NOTICES))

    rows = []
    for item in SAMPLE_NOTICES:
        route_prefix = f"노선 {item['route_name']} " if item["route_name"] else ""
        doc_text = f"[{item['category']}] {route_prefix}{item['title']} {item['content']}"
        vector = embedder.embed(doc_text, task_type="document")
        rows.append(
            {
                "notice_key": item["notice_key"],
                "route_name": item["route_name"],
                "category": item["category"],
                "title": item["title"],
                "content": item["content"],
                "published_at": datetime.fromisoformat(str(item["published_at"])).astimezone(timezone.utc),
                "embedding_model": embedder.model_name,
                "embedding": to_pgvector_literal(vector),
            }
        )

    with engine.begin() as conn:
        conn.execute(UPSERT_NOTICE_SQL, rows)

    logger.info("bus_notices %d건 임베딩 적재 완료", len(rows))
    return len(rows)


if __name__ == "__main__":
    seed_notices()
