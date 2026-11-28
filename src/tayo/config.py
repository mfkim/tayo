import os
from dataclasses import dataclass
from urllib.parse import quote_plus

from dotenv import load_dotenv

load_dotenv()

BUS_ROUTE_LIST_URL = "http://ws.bus.go.kr/api/rest/busRouteInfo/getBusRouteList"
TARGET_ROUTES: tuple[str, ...] = ("601", "6628", "강서05")


@dataclass(frozen=True)
class Settings:
    postgres_host: str = os.getenv("POSTGRES_HOST", "localhost")
    postgres_port: int = int(os.getenv("POSTGRES_PORT", "5432"))
    postgres_user: str = os.getenv("POSTGRES_USER", "tayo")
    postgres_password: str = os.getenv("POSTGRES_PASSWORD", "")
    postgres_db: str = os.getenv("POSTGRES_DB", "tayo")
    data_go_kr_api_key: str = os.getenv("DATA_GO_KR_API_KEY", "")

    @property
    def database_url(self) -> str:
        encoded_pw = quote_plus(self.postgres_password)
        return (
            f"postgresql+psycopg://{self.postgres_user}:{encoded_pw}"
            f"@{self.postgres_host}:{self.postgres_port}/{self.postgres_db}"
        )


settings = Settings()
