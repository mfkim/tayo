from dataclasses import dataclass
from datetime import datetime, timezone
import logging

from sqlalchemy import Engine, text

from tayo.etl.transform import NormalizedRoute

logger = logging.getLogger(__name__)

SELECT_CURRENT_SQL = text("""
                          SELECT history_id, version, row_hash
                          FROM bus_route_history
                          WHERE route_id = :route_id
                            AND is_current = TRUE
                              FOR UPDATE
                          """)

CLOSE_CURRENT_SQL = text("""
                         UPDATE bus_route_history
                         SET valid_to   = :valid_to,
                             is_current = FALSE
                         WHERE history_id = :history_id
                         """)

INSERT_ROUTE_SQL = text("""
                        INSERT INTO bus_route_history (route_id,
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
                                                       is_current)
                        VALUES (:route_id,
                                :version,
                                :route_name,
                                :route_type_code,
                                :route_type_name,
                                :start_station,
                                :end_station,
                                :term_minutes,
                                :first_bus_time,
                                :last_bus_time,
                                :corp_name,
                                :corp_phone_masked,
                                :row_hash,
                                :valid_from,
                                NULL,
                                TRUE)
                        """)

INSERT_RUN_LOG_SQL = text("""
                          INSERT INTO etl_run_log (started_at,
                                                   finished_at,
                                                   status,
                                                   fetched_count,
                                                   inserted_count,
                                                   updated_count,
                                                   unchanged_count,
                                                   error_message)
                          VALUES (:started_at,
                                  :finished_at,
                                  :status,
                                  :fetched_count,
                                  :inserted_count,
                                  :updated_count,
                                  :unchanged_count,
                                  :error_message)
                          """)


@dataclass(frozen=True)
class LoadStats:
    fetched: int
    inserted: int
    updated: int
    unchanged: int


def load_routes_scd2(engine: Engine, routes: list[NormalizedRoute]) -> LoadStats:
    """정제된 노선 목록을 SCD Type 2 방식으로 PostgreSQL에 적재"""
    now = datetime.now(timezone.utc)
    inserted = 0
    updated = 0
    unchanged = 0

    with engine.begin() as conn:
        for route in routes:
            current = conn.execute(
                SELECT_CURRENT_SQL,
                {"route_id": route.route_id},
            ).mappings().first()

            if current is None:
                version = 1
                inserted += 1
                logger.info("신규 적재: [%s] %s (v%d)", route.route_id, route.route_name, version)
            elif current["row_hash"] == route.row_hash:
                unchanged += 1
                logger.info("변경 없음(스킵): [%s] %s (v%d)", route.route_id, route.route_name, current["version"])
                continue
            else:
                # 부분 유니크 인덱스 충돌 방지를 위해 기존 행 마감(UPDATE)을 먼저 수행
                conn.execute(
                    CLOSE_CURRENT_SQL,
                    {"history_id": current["history_id"], "valid_to": now},
                )
                version = current["version"] + 1
                updated += 1
                logger.info(
                    "변경 감지(SCD2 갱신): [%s] %s (v%d -> v%d)",
                    route.route_id,
                    route.route_name,
                    current["version"],
                    version,
                )

            conn.execute(
                INSERT_ROUTE_SQL,
                {
                    "route_id": route.route_id,
                    "version": version,
                    "route_name": route.route_name,
                    "route_type_code": route.route_type_code,
                    "route_type_name": route.route_type_name,
                    "start_station": route.start_station,
                    "end_station": route.end_station,
                    "term_minutes": route.term_minutes,
                    "first_bus_time": route.first_bus_time,
                    "last_bus_time": route.last_bus_time,
                    "corp_name": route.corp_name,
                    "corp_phone_masked": route.corp_phone_masked,
                    "row_hash": route.row_hash,
                    "valid_from": now,
                },
            )

    return LoadStats(
        fetched=len(routes),
        inserted=inserted,
        updated=updated,
        unchanged=unchanged,
    )


def record_etl_run(
        engine: Engine,
        *,
        started_at: datetime,
        status: str,
        stats: LoadStats | None = None,
        error_message: str | None = None,
) -> None:
    """ETL 실행 결과(성공/실패)를 별도 트랜잭션으로 etl_run_log에 기록"""
    with engine.begin() as conn:
        conn.execute(
            INSERT_RUN_LOG_SQL,
            {
                "started_at": started_at,
                "finished_at": datetime.now(timezone.utc),
                "status": status,
                "fetched_count": stats.fetched if stats else 0,
                "inserted_count": stats.inserted if stats else 0,
                "updated_count": stats.updated if stats else 0,
                "unchanged_count": stats.unchanged if stats else 0,
                "error_message": error_message,
            },
        )
