from pathlib import Path

from sqlalchemy import Engine, create_engine

from tayo.config import settings

PROJECT_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_SCHEMA_PATH = PROJECT_ROOT / "sql" / "schema.sql"

engine: Engine = create_engine(
    settings.database_url,
    pool_pre_ping=True,
    future=True,
)


def init_db(schema_path: Path = DEFAULT_SCHEMA_PATH) -> None:
    target_path = schema_path if schema_path.exists() else Path.cwd() / "sql" / "schema.sql"
    schema_sql = target_path.read_text(encoding="utf-8")

    with engine.begin() as conn:
        conn.exec_driver_sql(schema_sql)
