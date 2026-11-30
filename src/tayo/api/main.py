from datetime import datetime
from pathlib import Path
from typing import Literal

from fastapi import FastAPI, HTTPException, Query
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel
from sqlalchemy import text

from tayo.db import PROJECT_ROOT, engine
from tayo.vector.embedder import get_embedder, to_pgvector_literal

QUALITY_CHECKS_PATH = PROJECT_ROOT / "sql" / "quality_checks.sql"
WEB_DIR = Path(__file__).resolve().parents[1] / "web"
WEB_BUILD_DIR = WEB_DIR / "dist"

app = FastAPI(
    title="TAYO Bus Data API",
    description="서울시 강서구 버스 노선 마스터, SCD Type 2 변경 이력, 데이터 품질 및 pgvector 공지 검색 API",
    version="0.2.0",
)

if (WEB_BUILD_DIR / "assets").exists():
    app.mount("/assets", StaticFiles(directory=WEB_BUILD_DIR / "assets"), name="assets")


class RouteCurrent(BaseModel):
    route_id: str
    version: int
    route_name: str
    route_type_code: str
    route_type_name: str
    start_station: str
    end_station: str
    term_minutes: int | None
    first_bus_time: str | None
    last_bus_time: str | None
    corp_name: str | None
    corp_phone_masked: str | None
    valid_from: datetime


class RouteHistory(RouteCurrent):
    history_id: int
    row_hash: str
    valid_to: datetime | None
    is_current: bool


class RouteStationItem(BaseModel):
    seq: int
    ars_id: str | None
    station_name: str
    gps_x: float | None
    gps_y: float | None
    is_gangseo: bool


class QualityCheckItem(BaseModel):
    check_name: str
    severity: str
    status: Literal["PASS", "FAIL"]
    failed_count: int
    description: str


class QualityReport(BaseModel):
    overall_status: Literal["PASS", "FAIL"]
    total_checks: int
    failed_checks: int
    checks: list[QualityCheckItem]


class EtlRunItem(BaseModel):
    run_id: int
    started_at: datetime
    finished_at: datetime
    status: str
    fetched_count: int
    inserted_count: int
    updated_count: int
    unchanged_count: int
    error_message: str | None


class NoticeItem(BaseModel):
    notice_id: int
    notice_key: str
    route_name: str | None
    category: str
    title: str
    content: str
    published_at: datetime
    embedding_model: str
    source_name: str | None = None
    source_url: str | None = None


class NoticeSearchResult(NoticeItem):
    similarity: float


class RouteTypeStat(BaseModel):
    route_type_name: str
    route_count: int
    avg_term_minutes: float | None
    min_term_minutes: int | None
    max_term_minutes: int | None


class RouteTermRank(BaseModel):
    route_name: str
    route_type_name: str
    start_station: str
    end_station: str
    term_minutes: int
    corp_name: str | None


class GangseoHubStop(BaseModel):
    ars_id: str
    ars_ids: list[str]
    station_name: str
    route_count: int
    route_names: list[str]


class CorpStat(BaseModel):
    corp_name: str
    route_count: int
    avg_term_minutes: float | None


class AnalyticsSummary(BaseModel):
    total_routes: int
    total_history_rows: int
    total_gangseo_stops: int
    avg_term_minutes: float | None
    total_notices: int
    by_route_type: list[RouteTypeStat]
    fastest_routes: list[RouteTermRank]
    slowest_routes: list[RouteTermRank]
    top_gangseo_hubs: list[GangseoHubStop]
    corp_summary: list[CorpStat]


@app.get("/", include_in_schema=False)
def serve_dashboard() -> FileResponse:
    """반응형 웹·모바일웹 대시보드 진입점을 반환"""
    index_path = WEB_BUILD_DIR / "index.html"
    if not index_path.exists():
        raise HTTPException(
            status_code=503,
            detail="프론트엔드 빌드가 없습니다. 프로젝트 루트에서 `npm ci && npm run web:build`을 실행해 주세요.",
        )
    return FileResponse(index_path)


@app.get("/health", tags=["System"])
def health_check() -> dict[str, str]:
    """API 서버와 PostgreSQL 연결 상태 확인"""
    with engine.connect() as conn:
        conn.execute(text("SELECT 1"))
    return {"status": "ok", "database": "connected"}


@app.get("/analytics/summary", response_model=AnalyticsSummary, tags=["Analytics"])
def get_analytics_summary() -> AnalyticsSummary:
    """강서구 버스 노선·정류소·배차간격·운수사 핵심 통계 인사이트 집계"""
    with engine.connect() as conn:
        kpi = conn.execute(
            text("""
                 SELECT (SELECT COUNT(*) ::int FROM v_bus_routes_current) AS total_routes,
                        (SELECT COUNT(*) ::int FROM bus_route_history)    AS total_history_rows,
                        (SELECT COUNT(DISTINCT ars_id) ::int
                         FROM bus_route_station
                         WHERE is_gangseo = TRUE
                           AND ars_id IS NOT NULL)                        AS total_gangseo_stops,
                        (SELECT ROUND(AVG(term_minutes)::numeric, 1) ::float
                         FROM v_bus_routes_current
                         WHERE term_minutes IS NOT NULL)                  AS avg_term_minutes,
                        (SELECT COUNT(*) ::int FROM bus_notices)          AS total_notices
                 """)
        ).mappings().one()

        by_route_type = conn.execute(
            text("""
                 SELECT route_type_name,
                        COUNT(*)::int AS route_count, ROUND(AVG(term_minutes)::numeric, 1)::float AS avg_term_minutes, MIN(term_minutes)::int AS min_term_minutes, MAX(term_minutes) ::int AS max_term_minutes
                 FROM v_bus_routes_current
                 GROUP BY route_type_name
                 ORDER BY route_count DESC, route_type_name ASC
                 """)
        ).mappings().all()

        fastest_routes = conn.execute(
            text("""
                 SELECT route_name,
                        route_type_name,
                        start_station,
                        end_station,
                        term_minutes,
                        corp_name
                 FROM v_bus_routes_current
                 WHERE term_minutes IS NOT NULL
                 ORDER BY term_minutes ASC, route_name ASC LIMIT 8
                 """)
        ).mappings().all()

        slowest_routes = conn.execute(
            text("""
                 SELECT route_name,
                        route_type_name,
                        start_station,
                        end_station,
                        term_minutes,
                        corp_name
                 FROM v_bus_routes_current
                 WHERE term_minutes IS NOT NULL
                 ORDER BY term_minutes DESC, route_name ASC LIMIT 8
                 """)
        ).mappings().all()

        top_gangseo_hubs = conn.execute(
            text("""
                 SELECT MIN(s.ars_id) AS ars_id,
                        ARRAY_AGG(DISTINCT s.ars_id ORDER BY s.ars_id) AS ars_ids,
                        MIN(BTRIM(s.station_name)) AS station_name,
                        COUNT(DISTINCT r.route_id)::int AS route_count,
                        ARRAY_AGG(DISTINCT r.route_name ORDER BY r.route_name) AS route_names
                 FROM bus_route_station s
                          JOIN v_bus_routes_current r ON r.route_id = s.route_id
                 WHERE s.is_gangseo = TRUE
                   AND s.ars_id IS NOT NULL
                 GROUP BY REGEXP_REPLACE(BTRIM(s.station_name), '[[:space:]]+', '', 'g')
                 ORDER BY route_count DESC, station_name ASC, ars_id ASC LIMIT 10
                 """)
        ).mappings().all()

        corp_summary = conn.execute(
            text("""
                 SELECT COALESCE(corp_name, '미상') AS corp_name,
                        COUNT(*)::int AS route_count, ROUND(AVG(term_minutes)::numeric, 1) ::float AS avg_term_minutes
                 FROM v_bus_routes_current
                 GROUP BY COALESCE(corp_name, '미상')
                 ORDER BY route_count DESC, corp_name ASC LIMIT 8
                 """)
        ).mappings().all()

    return AnalyticsSummary(
        total_routes=kpi["total_routes"],
        total_history_rows=kpi["total_history_rows"],
        total_gangseo_stops=kpi["total_gangseo_stops"],
        avg_term_minutes=kpi["avg_term_minutes"],
        total_notices=kpi["total_notices"],
        by_route_type=[RouteTypeStat(**dict(row)) for row in by_route_type],
        fastest_routes=[RouteTermRank(**dict(row)) for row in fastest_routes],
        slowest_routes=[RouteTermRank(**dict(row)) for row in slowest_routes],
        top_gangseo_hubs=[GangseoHubStop(**dict(row)) for row in top_gangseo_hubs],
        corp_summary=[CorpStat(**dict(row)) for row in corp_summary],
    )


@app.get("/routes", response_model=list[RouteCurrent], tags=["Routes"])
def list_current_routes(
        route_type: str | None = Query(
            default=None,
            description="노선 유형 필터 (예: 간선, 지선, 마을, 공항)",
        ),
) -> list[dict]:
    """현재 유효한(is_current=TRUE) 버스 노선 목록 조회"""
    sql = """
          SELECT route_id,
                 version,
                 route_name,
                 route_type_code,
                 route_type_name,
                 start_station,
                 end_station,
                 term_minutes,
                 first_bus_time,
                 last_bus_time,
                 corp_name,
                 corp_phone_masked,
                 valid_from
          FROM v_bus_routes_current \
          """
    params: dict[str, str] = {}
    if route_type:
        sql += " WHERE route_type_name = :route_type"
        params["route_type"] = route_type
    sql += " ORDER BY route_name"

    with engine.connect() as conn:
        rows = conn.execute(text(sql), params).mappings().all()
    return [dict(row) for row in rows]


@app.get("/routes/{route_name}/history", response_model=list[RouteHistory], tags=["Routes"])
def get_route_history(route_name: str) -> list[dict]:
    """특정 노선의 SCD Type 2 전체 버전 변경 이력을 최신순으로 조회"""
    sql = text("""
               SELECT history_id,
                      route_id,
                      version,
                      route_name,
                      route_type_code,
                      route_type_name,
                      start_station,
                      end_station,
                      term_minutes,
                      first_bus_time,
                      last_bus_time,
                      corp_name,
                      corp_phone_masked,
                      row_hash,
                      valid_from,
                      valid_to,
                      is_current
               FROM bus_route_history
               WHERE route_name = :route_name
               ORDER BY version DESC
               """)
    with engine.connect() as conn:
        rows = conn.execute(sql, {"route_name": route_name}).mappings().all()

    if not rows:
        raise HTTPException(status_code=404, detail=f"노선 '{route_name}' 이력을 찾을 수 없습니다.")
    return [dict(row) for row in rows]


@app.get("/routes/{route_name}/stations", response_model=list[RouteStationItem], tags=["Routes"])
def get_route_stations(
        route_name: str,
        gangseo_only: bool = Query(default=False, description="강서구 정류소(arsId 16xxx)만 조회"),
) -> list[dict]:
    """특정 노선의 경유 정류소 목록을 순번대로 조회"""
    sql = text("""
               SELECT s.seq,
                      s.ars_id,
                      s.station_name,
                      s.gps_x,
                      s.gps_y,
                      s.is_gangseo
               FROM bus_route_station s
                        JOIN v_bus_routes_current r ON r.route_id = s.route_id
               WHERE r.route_name = :route_name
                 AND (:gangseo_only = FALSE OR s.is_gangseo = TRUE)
               ORDER BY s.seq ASC
               """)
    with engine.connect() as conn:
        rows = conn.execute(sql, {"route_name": route_name, "gangseo_only": gangseo_only}).mappings().all()
    return [dict(row) for row in rows]


@app.get("/quality", response_model=QualityReport, tags=["Quality"])
def get_quality_report() -> QualityReport:
    """sql/quality_checks.sql을 실행해 실시간 데이터 품질 리포트 반환"""
    target_path = (
        QUALITY_CHECKS_PATH
        if QUALITY_CHECKS_PATH.exists()
        else Path.cwd() / "sql" / "quality_checks.sql"
    )
    quality_sql = target_path.read_text(encoding="utf-8")

    with engine.connect() as conn:
        rows = conn.exec_driver_sql(quality_sql).mappings().all()

    checks = [QualityCheckItem(**dict(row)) for row in rows]
    failed_checks = sum(1 for item in checks if item.status == "FAIL")

    return QualityReport(
        overall_status="PASS" if failed_checks == 0 else "FAIL",
        total_checks=len(checks),
        failed_checks=failed_checks,
        checks=checks,
    )


@app.get("/etl/runs", response_model=list[EtlRunItem], tags=["ETL"])
def list_etl_runs(limit: int = Query(default=10, ge=1, le=100)) -> list[dict]:
    """최근 ETL 배치 실행 이력을 최신순으로 조회"""
    sql = text("""
               SELECT run_id,
                      started_at,
                      finished_at,
                      status,
                      fetched_count,
                      inserted_count,
                      updated_count,
                      unchanged_count,
                      error_message
               FROM etl_run_log
               ORDER BY run_id DESC LIMIT :limit
               """)
    with engine.connect() as conn:
        rows = conn.execute(sql, {"limit": limit}).mappings().all()
    return [dict(row) for row in rows]


@app.get("/notices", response_model=list[NoticeItem], tags=["Notices"])
def list_notices(
        category: str | None = Query(default=None, description="카테고리 필터 (예: 우회운행, 배차조정)"),
        route_name: str | None = Query(default=None, description="특정 노선 필터 (예: 601)"),
        limit: int = Query(default=20, ge=1, le=100),
) -> list[dict]:
    """최근 버스 공지사항 목록 조회"""
    clauses: list[str] = []
    params: dict[str, object] = {"limit": limit}

    if category:
        clauses.append("category = :category")
        params["category"] = category
    if route_name:
        clauses.append("route_name = :route_name")
        params["route_name"] = route_name

    where_sql = f"WHERE {' AND '.join(clauses)}" if clauses else ""
    sql = text(f"""
        SELECT
            notice_id, notice_key, route_name, category,
            title, content, published_at, embedding_model,
            source_name, source_url
        FROM bus_notices
        {where_sql}
        ORDER BY published_at DESC
        LIMIT :limit
    """)
    with engine.connect() as conn:
        rows = conn.execute(sql, params).mappings().all()
    return [dict(row) for row in rows]


@app.get("/notices/search", response_model=list[NoticeSearchResult], tags=["Notices"])
def search_notices(
        q: str = Query(..., min_length=2, description="자연어 검색 질의 (예: 마곡역 공사 우회 버스)"),
        limit: int = Query(default=5, ge=1, le=20),
        category: str | None = Query(default=None, description="카테고리 필터"),
) -> list[dict]:
    """pgvector 코사인 유사도(<=>)로 질문과 가장 관련 높은 버스 공지사항을 검색"""
    embedder = get_embedder()
    query_literal = to_pgvector_literal(embedder.embed(q, task_type="query"))

    params: dict[str, object] = {
        "query_embedding": query_literal,
        "embedding_model": embedder.model_name,
        "limit": limit,
    }
    category_clause = ""
    if category:
        category_clause = "AND category = :category"
        params["category"] = category

    sql = text(f"""
        SELECT
            notice_id, notice_key, route_name, category,
            title, content, published_at, embedding_model,
            source_name, source_url,
            ROUND((1 - (embedding <=> CAST(:query_embedding AS vector)))::numeric, 4)::float AS similarity
        FROM bus_notices
        WHERE embedding_model = :embedding_model
        {category_clause}
        ORDER BY embedding <=> CAST(:query_embedding AS vector)
        LIMIT :limit
    """)

    with engine.connect() as conn:
        rows = conn.execute(sql, params).mappings().all()
    return [dict(row) for row in rows]
