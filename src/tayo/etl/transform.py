from dataclasses import asdict, dataclass
import hashlib
import json
from pprint import pprint
import re
from typing import Any

ROUTE_TYPE_MAP: dict[str, str] = {
    "0": "공용",
    "1": "공항",
    "2": "마을",
    "3": "간선",
    "4": "지선",
    "5": "순환",
    "6": "광역",
    "7": "인천",
    "8": "경기",
    "9": "폐지",
}

CORP_SPLIT_PATTERN = re.compile(
    r"^(?P<name>.+?)\s+(?P<phone>(?:0\d{1,2}-\d{3,4}-\d{4}|1\d{3}-\d{4}))$"
)
PHONE_MASK_PATTERN = re.compile(r"^(?P<prefix>0\d{1,2})-(?P<mid>\d{3,4})-(?P<last>\d{4})$")
BUS_TIME_PATTERN = re.compile(r"^\d{8}(?P<hour>\d{2})(?P<minute>\d{2})\d{2}$")


@dataclass(frozen=True)
class NormalizedRoute:
    route_id: str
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
    row_hash: str


def parse_corp_info(raw_corp: str | None) -> tuple[str | None, str | None]:
    """운수사명과 전화번호가 섞인 문자열을 정규식으로 분리"""
    if not raw_corp:
        return None, None

    cleaned = raw_corp.strip()
    match = CORP_SPLIT_PATTERN.match(cleaned)
    if match:
        corp_name = re.sub(r"\s+", " ", match.group("name").strip())
        return corp_name, match.group("phone")

    return re.sub(r"\s+", " ", cleaned), None


def mask_phone_number(phone: str | None) -> str | None:
    """전화번호 가운데 자리를 마스킹해 가명처리"""
    if not phone:
        return None

    match = PHONE_MASK_PATTERN.match(phone.strip())
    if match:
        masked_mid = "*" * len(match.group("mid"))
        return f"{match.group('prefix')}-{masked_mid}-{match.group('last')}"

    if re.fullmatch(r"1\d{3}-\d{4}", phone.strip()):
        return f"{phone.strip()[:4]}-****"

    return "****"


def parse_bus_time(raw_time: str | None) -> str | None:
    """
    14자리 일시 문자열(YYYYMMDDHHMMSS)에서 날짜를 제거하고 HH:MM 형식으로 추출

    심야 막차(24:xx, 25:xx) 예외를 안전하게 수용하기 위해 datetime.time 대신 문자열로 유지
    """
    if not raw_time:
        return None

    match = BUS_TIME_PATTERN.match(raw_time.strip())
    if not match:
        return None

    return f"{match.group('hour')}:{match.group('minute')}"


def parse_term_minutes(raw_term: str | None) -> int | None:
    """배차간격 문자열을 정수로 변환"""
    if raw_term is None:
        return None

    cleaned = str(raw_term).strip()
    return int(cleaned) if cleaned.isdigit() else None


def compute_row_hash(tracked_fields: dict[str, Any]) -> str:
    """SCD Type 2 변경 감지(diff)용 결정적 SHA-256 해시를 생성"""
    canonical = json.dumps(
        tracked_fields,
        sort_keys=True,
        ensure_ascii=False,
        separators=(",", ":"),
    )
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def transform_route(raw: dict[str, Any]) -> NormalizedRoute:
    """원본 API 노선 딕셔너리 1건을 정제된 NormalizedRoute 객체로 변환"""
    route_id = str(raw.get("busRouteId", "")).strip()
    route_name = str(raw.get("busRouteNm", "")).strip()
    route_type_code = str(raw.get("routeType", "")).strip()
    route_type_name = ROUTE_TYPE_MAP.get(route_type_code, "기타")
    start_station = str(raw.get("stStationNm", "")).strip()
    end_station = str(raw.get("edStationNm", "")).strip()
    term_minutes = parse_term_minutes(raw.get("term"))
    first_bus_time = parse_bus_time(raw.get("firstBusTm"))
    last_bus_time = parse_bus_time(raw.get("lastBusTm"))

    corp_name, corp_phone = parse_corp_info(raw.get("corpNm"))
    corp_phone_masked = mask_phone_number(corp_phone)

    # 실제 비즈니스 속성 변경만 감지하도록 수집 시각·날짜 없이 정제된 필드만 해싱
    tracked_fields = {
        "route_name": route_name,
        "route_type_code": route_type_code,
        "route_type_name": route_type_name,
        "start_station": start_station,
        "end_station": end_station,
        "term_minutes": term_minutes,
        "first_bus_time": first_bus_time,
        "last_bus_time": last_bus_time,
        "corp_name": corp_name,
        "corp_phone_masked": corp_phone_masked,
    }
    row_hash = compute_row_hash(tracked_fields)

    return NormalizedRoute(
        route_id=route_id,
        route_name=route_name,
        route_type_code=route_type_code,
        route_type_name=route_type_name,
        start_station=start_station,
        end_station=end_station,
        term_minutes=term_minutes,
        first_bus_time=first_bus_time,
        last_bus_time=last_bus_time,
        corp_name=corp_name,
        corp_phone_masked=corp_phone_masked,
        row_hash=row_hash,
    )


def transform_routes(raw_routes: list[dict[str, Any]]) -> list[NormalizedRoute]:
    return [transform_route(raw) for raw in raw_routes]


if __name__ == "__main__":
    from tayo.etl.extract import extract_target_routes

    raw_items = extract_target_routes()
    normalized_items = transform_routes(raw_items)

    print(f"\n총 {len(normalized_items)}건 정제 완료\n")
    for item in normalized_items:
        pprint(asdict(item))
        print("-" * 60)
