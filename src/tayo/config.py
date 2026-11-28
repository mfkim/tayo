import os
from dataclasses import dataclass
from urllib.parse import quote_plus

from dotenv import load_dotenv

load_dotenv()

BUS_ROUTE_LIST_URL = "http://ws.bus.go.kr/api/rest/busRouteInfo/getBusRouteList"
BUS_STATIONS_BY_ROUTE_URL = "http://ws.bus.go.kr/api/rest/busRouteInfo/getStaionByRoute"

# 탐색 미실행 시 기본 폴백 노선
TARGET_ROUTES: tuple[str, ...] = ("601", "6628", "강서05")

# 강서구 정류소 5자리 고유번호(arsId) 앞 2자리
GANGSEO_ARS_PREFIX = "16"
# 서울시 관할 노선 유형 (1:공항, 2:마을, 3:간선, 4:지선, 5:순환, 6:광역 / 7:인천·8:경기·9:폐지 제외)
SEOUL_ROUTE_TYPES: frozenset[str] = frozenset({"1", "2", "3", "4", "5", "6"})
# 마을버스(routeType=2) 사전 필터
GANGSEO_NEARBY_MAUL_PREFIXES: tuple[str, ...] = ("강서", "양천")

EMBEDDING_DIM = 768

SEOUL_TRAFFIC_RSS_URL = "https://news.seoul.go.kr/traffic/feed"


@dataclass(frozen=True)
class Settings:
    postgres_host: str = os.getenv("POSTGRES_HOST", "localhost")
    postgres_port: int = int(os.getenv("POSTGRES_PORT", "5432"))
    postgres_user: str = os.getenv("POSTGRES_USER", "tayo")
    postgres_password: str = os.getenv("POSTGRES_PASSWORD", "")
    postgres_db: str = os.getenv("POSTGRES_DB", "tayo")
    data_go_kr_api_key: str = os.getenv("DATA_GO_KR_API_KEY", "")
    embedding_provider: str = os.getenv("EMBEDDING_PROVIDER", "local")
    gemini_api_key: str = os.getenv("GEMINI_API_KEY", "")

    @property
    def database_url(self) -> str:
        encoded_pw = quote_plus(self.postgres_password)
        return (
            f"postgresql+psycopg://{self.postgres_user}:{encoded_pw}"
            f"@{self.postgres_host}:{self.postgres_port}/{self.postgres_db}"
        )


settings = Settings()
