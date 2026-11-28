from datetime import datetime
from pathlib import Path
from typing import Literal

from fastapi import FastAPI, HTTPException, Query
from pydantic import BaseModel
from sqlalchemy import text

from tayo.db import PROJECT_ROOT, engine
from tayo.vector.embedder import get_embedder, to_pgvector_literal

QUALITY_CHECKS_PATH = PROJECT_ROOT / "sql" / "quality_checks.sql"

app = FastAPI(
    title="TAYO Bus Data API",
    description="서울시 강서구 버스 노선 마스터, SCD Type 2 변경 이력 및 데이터 품질 조회 API",
    version="0.1.0",
)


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


class NoticeSearchResult(NoticeItem):
    similarity: float


@app.get("/health", tags=["System"])
def health_check() -> dict[str, str]:
    """API 서버와 PostgreSQL 연결 상태 확인"""
    with engine.connect() as conn:
        conn.execute(text("SELECT 1"))
    return {"status": "ok", "database": "connected"}


@app.get("/routes", response_model=list[RouteCurrent], tags=["Routes"])
def list_current_routes(
        route_type: str | None = Query(
            default=None,
            description="노선 유형 필터 (예: 간선, 지선, 마을)",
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


@app.get("/quality", response_model=QualityReport, tags=["Quality"])
def get_quality_report() -> QualityReport:
    """sql/quality_checks.sql을 실행해 실시간 데이터 품질 리포트 반환"""
    target_path = (
        QUALITY_CHECKS_PATH
        if QUALITY_CHECKS_PATH.exists()
        else Path.cwd() / "sql" / "quality_checks.sql"
    )
    quality_sql = target_path.read_text(encoding="utf-8")

    # 정규식 패턴의 콜론(:)이 바인드 파라미터로 오인되지 않도록 exec_driver_sql 사용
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
    """최근 버스 공지사항 목록을 조회합니다."""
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
            title, content, published_at, embedding_model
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
    """pgvector 코사인 유사도(<=>)로 질문과 가장 관련 높은 버스 공지사항을 검색합니다."""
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
