from datetime import datetime, timezone
import logging

from tayo.db import engine, init_db
from tayo.etl.extract import extract_target_routes
from tayo.etl.load import LoadStats, load_routes_scd2, record_etl_run
from tayo.etl.transform import transform_routes

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s - %(message)s",
)
logger = logging.getLogger(__name__)


def run_pipeline() -> LoadStats:
    started_at = datetime.now(timezone.utc)
    init_db()

    try:
        raw_routes = extract_target_routes()
        normalized_routes = transform_routes(raw_routes)
        stats = load_routes_scd2(engine, normalized_routes)
        record_etl_run(engine, started_at=started_at, status="SUCCESS", stats=stats)
        logger.info(
            "파이프라인 완료: fetched=%d, inserted=%d, updated=%d, unchanged=%d",
            stats.fetched,
            stats.inserted,
            stats.updated,
            stats.unchanged,
        )
        return stats
    except Exception as exc:
        record_etl_run(
            engine,
            started_at=started_at,
            status="FAILED",
            error_message=str(exc),
        )
        logger.exception("파이프라인 실패")
        raise


if __name__ == "__main__":
    run_pipeline()
