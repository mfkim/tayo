import logging
from typing import Any

import requests
from requests.adapters import HTTPAdapter
from urllib3.util.retry import Retry

from tayo.config import (
    BUS_ROUTE_LIST_URL,
    BUS_STATIONS_BY_ROUTE_URL,
    TARGET_ROUTES,
    settings,
)

logger = logging.getLogger(__name__)


def get_api_key() -> str:
    api_key = settings.data_go_kr_api_key.strip()
    if not api_key or "인증키" in api_key or "your_" in api_key:
        raise ValueError(".env 파일의 DATA_GO_KR_API_KEY에 발급받은 일반 인증키를 입력해 주세요.")
    return api_key


def create_http_session() -> requests.Session:
    """일시적 네트워크 오류 및 5xx 응답에 자동 재시도하는 HTTP 세션을 생성"""
    retry = Retry(
        total=3,
        backoff_factor=0.5,
        status_forcelist=(429, 500, 502, 503, 504),
        allowed_methods=("GET",),
    )
    adapter = HTTPAdapter(max_retries=retry)
    session = requests.Session()
    session.mount("http://", adapter)
    session.mount("https://", adapter)
    return session


def _request_bus_api(
        session: requests.Session,
        url: str,
        params: dict[str, Any],
        timeout: int = 15,
) -> list[dict[str, Any]]:
    response = session.get(url, params=params, timeout=timeout)
    response.raise_for_status()

    try:
        payload = response.json()
    except requests.exceptions.JSONDecodeError as exc:
        raise RuntimeError(
            f"JSON 파싱 실패 (인증키 오류 또는 XML 에러 응답):\n{response.text[:300]}"
        ) from exc

    header = payload.get("msgHeader", {})
    header_cd = str(header.get("headerCd", ""))
    # 서울시 버스 API에서 headerCd='4'는 "결과가 없습니다" 정상 빈 응답
    if header_cd == "4":
        return []
    if header_cd != "0":
        raise RuntimeError(f"API 응답 에러 [{header_cd}]: {header.get('headerMsg')}")

    items = payload.get("msgBody", {}).get("itemList") or []
    return items if isinstance(items, list) else [items]


def fetch_route_by_name(
        session: requests.Session,
        route_name: str,
        api_key: str,
        timeout: int = 15,
) -> list[dict[str, Any]]:
    """노선명으로 조회 후 정확히 일치하는 노선만 반환"""
    items = _request_bus_api(
        session,
        BUS_ROUTE_LIST_URL,
        params={"serviceKey": api_key, "strSrch": route_name, "resultType": "json"},
        timeout=timeout,
    )
    exact_matches = [item for item in items if item.get("busRouteNm") == route_name]
    logger.info("노선 [%s] 조회 완료: 전체 %d건 중 정확 일치 %d건", route_name, len(items), len(exact_matches))
    return exact_matches


def fetch_all_bus_routes(
        session: requests.Session,
        api_key: str,
) -> list[dict[str, Any]]:
    """전체 노선 카탈로그를 수집해 busRouteId 기준으로 중복 제거

    1회 호출(strSrch='')을 먼저 시도하고, 결과가 없으면 숫자 '0'~'9' 10회 호출로 폴백
    """
    deduped: dict[str, dict[str, Any]] = {}

    items = _request_bus_api(
        session,
        BUS_ROUTE_LIST_URL,
        params={"serviceKey": api_key, "strSrch": "", "resultType": "json"},
    )
    if items:
        for item in items:
            route_id = str(item.get("busRouteId", "")).strip()
            if route_id:
                deduped[route_id] = item
        logger.info("전체 노선 카탈로그 1회 호출 완료: %d건", len(deduped))
        return list(deduped.values())

    logger.info("빈 검색어 미지원 감지 — 숫자 0~9 기반 전체 노선 수집으로 폴백합니다.")
    for digit in "0123456789":
        chunk = _request_bus_api(
            session,
            BUS_ROUTE_LIST_URL,
            params={"serviceKey": api_key, "strSrch": digit, "resultType": "json"},
        )
        for item in chunk:
            route_id = str(item.get("busRouteId", "")).strip()
            if route_id:
                deduped[route_id] = item

    logger.info("전체 노선 카탈로그 폴백 수집 완료: %d건", len(deduped))
    return list(deduped.values())


def fetch_stations_by_route(
        session: requests.Session,
        route_id: str,
        api_key: str,
) -> list[dict[str, Any]]:
    """특정 노선의 경유 정류소 목록(arsId, 정류소명, 좌표 포함)을 조회"""
    return _request_bus_api(
        session,
        BUS_STATIONS_BY_ROUTE_URL,
        params={"serviceKey": api_key, "busRouteId": route_id, "resultType": "json"},
    )


def extract_target_routes(
        route_names: tuple[str, ...] = TARGET_ROUTES,
) -> list[dict[str, Any]]:
    """지정된 소수 노선명의 원본 데이터 수집"""
    api_key = get_api_key()
    results: list[dict[str, Any]] = []
    with create_http_session() as session:
        for name in route_names:
            results.extend(fetch_route_by_name(session, name, api_key))
    return results


def extract_routes_by_ids(target_route_ids: set[str]) -> list[dict[str, Any]]:
    """확정된 route_id 집합에 해당하는 최신 노선 마스터 데이터 일괄 수집"""
    api_key = get_api_key()
    with create_http_session() as session:
        all_routes = fetch_all_bus_routes(session, api_key)

    matched = [
        route
        for route in all_routes
        if str(route.get("busRouteId", "")).strip() in target_route_ids
    ]
    logger.info("타겟 %d개 중 %d개 노선 마스터 수집 완료", len(target_route_ids), len(matched))
    return matched
