import argparse
import logging
import re
import time
from typing import Any

from sqlalchemy import Engine, text

from tayo.config import (
    GANGSEO_ARS_PREFIX,
    GANGSEO_NEARBY_MAUL_PREFIXES,
    SEOUL_ROUTE_TYPES,
)
from tayo.db import engine, init_db
from tayo.etl.extract import (
    create_http_session,
    fetch_all_bus_routes,
    fetch_stations_by_route,
    get_api_key,
)

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s - %(message)s",
)
logger = logging.getLogger(__name__)

# 강서구 5자리 정류소 고유번호(16000 ~ 16999)
GANGSEO_ARS_PATTERN = re.compile(rf"^{GANGSEO_ARS_PREFIX}\d{{3}}$")

UPSERT_SCOPE_SQL = text("""
                        INSERT INTO bus_route_scope (route_id, route_name, route_type_code, total_stop_count,
                                                     gangseo_stop_count, discovered_at)
                        VALUES (:route_id, :route_name, :route_type_code, :total_stop_count, :gangseo_stop_count,
                                NOW()) ON CONFLICT (route_id) DO
                        UPDATE SET
                            route_name = EXCLUDED.route_name,
                            route_type_code = EXCLUDED.route_type_code,
                            total_stop_count = EXCLUDED.total_stop_count,
                            gangseo_stop_count = EXCLUDED.gangseo_stop_count,
                            discovered_at = NOW()
                        """)

DELETE_ROUTE_STATIONS_SQL = text("DELETE FROM bus_route_station WHERE route_id = :route_id")

UPSERT_STATION_SQL = text("""
                          INSERT INTO bus_route_station (route_id, seq, station_id, ars_id, station_name, gps_x, gps_y,
                                                         is_gangseo, updated_at)
                          VALUES (:route_id, :seq, :station_id, :ars_id, :station_name, :gps_x, :gps_y, :is_gangseo,
                                  NOW()) ON CONFLICT (route_id, seq) DO
                          UPDATE SET
                              station_id = EXCLUDED.station_id,
                              ars_id = EXCLUDED.ars_id,
                              station_name = EXCLUDED.station_name,
                              gps_x = EXCLUDED.gps_x,
                              gps_y = EXCLUDED.gps_y,
                              is_gangseo = EXCLUDED.is_gangseo,
                              updated_at = NOW()
                          """)


def _parse_float(value: Any) -> float | None:
    if value is None:
        return None
    try:
        return float(str(value).strip())
    except ValueError:
        return None


def _is_gangseo_ars(ars_id: Any) -> bool:
    if ars_id is None:
        return False
    return bool(GANGSEO_ARS_PATTERN.match(str(ars_id).strip()))


def filter_candidate_routes(all_routes: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """서울시 관할 노선 중 강서구 경유 가능성이 있는 후보 노선만 추려 API 호출 최소화"""
    candidates: list[dict[str, Any]] = []
    for route in all_routes:
        route_type = str(route.get("routeType", "")).strip()
        route_name = str(route.get("busRouteNm", "")).strip()

        if route_type not in SEOUL_ROUTE_TYPES:
            continue
        # 타 자치구 마을버스(강남01 등)는 강서구를 경유하지 않으므로 사전 제외
        if route_type == "2" and not route_name.startswith(GANGSEO_NEARBY_MAUL_PREFIXES):
            continue

        candidates.append(route)
    return candidates


def save_discovered_route(
        db_engine: Engine,
        route: dict[str, Any],
        stations: list[dict[str, Any]],
        gangseo_stop_count: int,
) -> None:
    route_id = str(route.get("busRouteId", "")).strip()
    route_name = str(route.get("busRouteNm", "")).strip()
    route_type_code = str(route.get("routeType", "")).strip()

    station_rows = []
    for idx, st in enumerate(stations, start=1):
        raw_seq = str(st.get("seq", "")).strip()
        seq = int(raw_seq) if raw_seq.isdigit() else idx
        ars_id = str(st.get("arsId", "")).strip() or None
        station_id = str(st.get("station") or st.get("stationId") or "").strip() or None

        station_rows.append(
            {
                "route_id": route_id,
                "seq": seq,
                "station_id": station_id,
                "ars_id": ars_id,
                "station_name": str(st.get("stationNm", "")).strip() or "UNKNOWN",
                "gps_x": _parse_float(st.get("gpsX")),
                "gps_y": _parse_float(st.get("gpsY")),
                "is_gangseo": _is_gangseo_ars(ars_id),
            }
        )

    with db_engine.begin() as conn:
        conn.execute(
            UPSERT_SCOPE_SQL,
            {
                "route_id": route_id,
                "route_name": route_name,
                "route_type_code": route_type_code,
                "total_stop_count": len(station_rows),
                "gangseo_stop_count": gangseo_stop_count,
            },
        )
        conn.execute(DELETE_ROUTE_STATIONS_SQL, {"route_id": route_id})
        if station_rows:
            conn.execute(UPSERT_STATION_SQL, station_rows)


def discover_gangseo_routes(
        *,
        dry_run: bool = False,
        delay: float = 0.05,
        limit: int | None = None,
) -> int:
    init_db()
    api_key = get_api_key()

    with create_http_session() as session:
        all_routes = fetch_all_bus_routes(session, api_key)
        candidates = filter_candidate_routes(all_routes)
        if limit is not None:
            candidates = candidates[:limit]

        logger.info(
            "전체 %d개 노선 중 탐색 후보 %d개 선별 (예상 getStaionByRoute 호출: %d회)",
            len(all_routes),
            len(candidates),
            len(candidates),
        )
        if dry_run:
            logger.info("--dry-run 모드 종료 (정류소 API 호출 없음)")
            return 0

        discovered_count = 0
        for idx, route in enumerate(candidates, start=1):
            route_id = str(route.get("busRouteId", "")).strip()
            route_name = str(route.get("busRouteNm", "")).strip()

            try:
                stations = fetch_stations_by_route(session, route_id, api_key)
            except Exception as exc:
                logger.warning("[%d/%d] 노선 %s(%s) 정류소 조회 실패: %s", idx, len(candidates), route_name, route_id, exc)
                continue

            gangseo_stop_count = sum(1 for st in stations if _is_gangseo_ars(st.get("arsId")))
            if gangseo_stop_count > 0:
                save_discovered_route(engine, route, stations, gangseo_stop_count)
                discovered_count += 1
                logger.info(
                    "[%d/%d] 강서구 경유 확정: %s (강서 정류소 %d / 전체 %d)",
                    idx,
                    len(candidates),
                    route_name,
                    gangseo_stop_count,
                    len(stations),
                )
            elif idx % 50 == 0:
                logger.info("탐색 진행 중... [%d/%d] (현재 확정: %d개)", idx, len(candidates), discovered_count)

            if delay > 0:
                time.sleep(delay)

    logger.info("강서구 경유 노선 탐색 완료: 총 %d개 노선 확정 및 DB 저장", discovered_count)
    return discovered_count


def main() -> None:
    parser = argparse.ArgumentParser(description="강서구(arsId 16xxx) 경유 버스 노선 자동 탐색기")
    parser.add_argument("--dry-run", action="store_true", help="후보 노선 수만 확인하고 정류소 API는 호출하지 않음")
    parser.add_argument("--delay", type=float, default=0.05, help="API 호출 간격(초)")
    parser.add_argument("--limit", type=int, default=None, help="테스트용 최대 탐색 건수 제한")
    args = parser.parse_args()

    discover_gangseo_routes(dry_run=args.dry_run, delay=args.delay, limit=args.limit)


if __name__ == "__main__":
    main()
