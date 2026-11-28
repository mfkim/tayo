import logging
from pprint import pprint
from typing import Any

import requests

from tayo.config import BUS_ROUTE_LIST_URL, TARGET_ROUTES, settings

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s - %(message)s",
)
logger = logging.getLogger(__name__)


def fetch_route_by_name(
        session: requests.Session,
        route_name: str,
        api_key: str,
        timeout: int = 10,
) -> list[dict[str, Any]]:
    params = {
        "serviceKey": api_key,
        "strSrch": route_name,
        "resultType": "json",
    }

    response = session.get(BUS_ROUTE_LIST_URL, params=params, timeout=timeout)
    response.raise_for_status()

    try:
        payload = response.json()
    except requests.exceptions.JSONDecodeError as exc:
        raise RuntimeError(
            f"JSON 파싱 실패 (인증키 미반영 또는 XML 에러 응답 가능성):\n{response.text[:300]}"
        ) from exc

    header = payload.get("msgHeader", {})
    if header.get("headerCd") != "0":
        raise RuntimeError(
            f"API 응답 에러 [{header.get('headerCd')}]: {header.get('headerMsg')}"
        )

    items = payload.get("msgBody", {}).get("itemList") or []
    exact_matches = [item for item in items if item.get("busRouteNm") == route_name]
    logger.info("노선 [%s] 조회 완료: 전체 %d건 중 정확 일치 %d건", route_name, len(items), len(exact_matches))
    return exact_matches


def extract_target_routes(
        route_names: tuple[str, ...] = TARGET_ROUTES,
) -> list[dict[str, Any]]:
    api_key = settings.data_go_kr_api_key.strip()
    if not api_key or "인증키" in api_key or "your_" in api_key:
        raise ValueError(".env 파일의 DATA_GO_KR_API_KEY에 발급받은 일반 인증키를 입력하세요.")

    results: list[dict[str, Any]] = []
    with requests.Session() as session:
        for name in route_names:
            results.extend(fetch_route_by_name(session, name, api_key))

    return results


if __name__ == "__main__":
    routes = extract_target_routes()
    print(f"\n총 {len(routes)}건 수집 완료\n")
    for route in routes:
        pprint(
            {
                "busRouteId": route.get("busRouteId"),
                "busRouteNm": route.get("busRouteNm"),
                "routeType": route.get("routeType"),
                "stStationNm": route.get("stStationNm"),
                "edStationNm": route.get("edStationNm"),
                "term": route.get("term"),
                "firstBusTm": route.get("firstBusTm"),
                "lastBusTm": route.get("lastBusTm"),
                "corpNm": route.get("corpNm"),
            }
        )
        print("-" * 60)
