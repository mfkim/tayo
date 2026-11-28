import pytest

from tayo.etl.transform import (
    mask_phone_number,
    parse_bus_time,
    parse_corp_info,
    parse_term_minutes,
    transform_route,
)


@pytest.mark.parametrize(
    ("raw_corp", "expected_name", "expected_phone"),
    [
        ("다모아자동차  02-2662-8678", "다모아자동차", "02-2662-8678"),
        ("영인운수 02-2665-3121", "영인운수", "02-2665-3121"),
        ("서울운수   1577-1234", "서울운수", "1577-1234"),
        ("전화번호없는운수사", "전화번호없는운수사", None),
        (None, None, None),
    ],
)
def test_parse_corp_info(
        raw_corp: str | None,
        expected_name: str | None,
        expected_phone: str | None,
) -> None:
    assert parse_corp_info(raw_corp) == (expected_name, expected_phone)


@pytest.mark.parametrize(
    ("raw_phone", "expected_masked"),
    [
        ("02-2662-8678", "02-****-8678"),
        ("02-662-8678", "02-***-8678"),
        ("010-1234-5678", "010-****-5678"),
        ("1577-1234", "1577-****"),
        (None, None),
    ],
)
def test_mask_phone_number(raw_phone: str | None, expected_masked: str | None) -> None:
    assert mask_phone_number(raw_phone) == expected_masked


@pytest.mark.parametrize(
    ("raw_time", "expected_hhmm"),
    [
        ("20261128040000", "04:00"),
        ("20261128232000", "23:20"),
        ("20261128243000", "24:30"),
        ("invalid", None),
        (None, None),
    ],
)
def test_parse_bus_time(raw_time: str | None, expected_hhmm: str | None) -> None:
    assert parse_bus_time(raw_time) == expected_hhmm


def test_parse_term_minutes() -> None:
    assert parse_term_minutes("12") == 12
    assert parse_term_minutes(" 7 ") == 7
    assert parse_term_minutes("미정") is None
    assert parse_term_minutes(None) is None


def test_row_hash_ignores_date_prefix_and_detects_business_change() -> None:
    base_raw = {
        "busRouteId": "100100086",
        "busRouteNm": "601",
        "routeType": "3",
        "stStationNm": "개화동",
        "edStationNm": "혜화역",
        "term": "12",
        "firstBusTm": "20261128040000",
        "lastBusTm": "20261128225000",
        "corpNm": "다모아자동차  02-2662-8678",
    }
    next_day_raw = {
        **base_raw,
        "firstBusTm": "20261129040000",
        "lastBusTm": "20261129225000",
    }
    term_changed_raw = {
        **base_raw,
        "term": "15",
    }

    day1 = transform_route(base_raw)
    day2 = transform_route(next_day_raw)
    changed = transform_route(term_changed_raw)

    assert day1.corp_name == "다모아자동차"
    assert day1.corp_phone_masked == "02-****-8678"
    assert day1.row_hash == day2.row_hash
    assert day1.row_hash != changed.row_hash
