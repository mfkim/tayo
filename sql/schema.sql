CREATE EXTENSION IF NOT EXISTS vector;

-- 1. 노선 마스터 SCD Type 2 이력 테이블
CREATE TABLE IF NOT EXISTS bus_route_history
(
    history_id        BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    route_id          VARCHAR(32)  NOT NULL,
    version           INT          NOT NULL DEFAULT 1,
    route_name        VARCHAR(50)  NOT NULL,
    route_type_code   VARCHAR(10)  NOT NULL,
    route_type_name   VARCHAR(20)  NOT NULL,
    start_station     VARCHAR(100) NOT NULL,
    end_station       VARCHAR(100) NOT NULL,
    term_minutes      INT,
    first_bus_time    VARCHAR(5),
    last_bus_time     VARCHAR(5),
    corp_name         VARCHAR(100),
    corp_phone_masked VARCHAR(30),
    row_hash          CHAR(64)     NOT NULL,
    valid_from        TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    valid_to          TIMESTAMPTZ,
    is_current        BOOLEAN      NOT NULL DEFAULT TRUE,
    created_at        TIMESTAMPTZ  NOT NULL DEFAULT NOW(),

    CONSTRAINT uq_bus_route_history_version UNIQUE (route_id, version),
    CONSTRAINT chk_scd2_validity CHECK (
        (is_current = TRUE AND valid_to IS NULL) OR
        (is_current = FALSE AND valid_to IS NOT NULL)
        )
);

-- 노선당 현재 유효(is_current = TRUE) 레코드는 최대 1건만 허용
CREATE UNIQUE INDEX IF NOT EXISTS uq_bus_route_history_current
    ON bus_route_history (route_id)
    WHERE is_current = TRUE;

CREATE INDEX IF NOT EXISTS idx_bus_route_history_route_name
    ON bus_route_history (route_name);

-- 2. 현재 유효 노선만 조회하는 마스터 뷰
CREATE OR REPLACE VIEW v_bus_routes_current AS
SELECT history_id,
       route_id,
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
       valid_from
FROM bus_route_history
WHERE is_current = TRUE;

-- 3. 파이프라인 배치 실행 이력 테이블
CREATE TABLE IF NOT EXISTS etl_run_log
(
    run_id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    started_at      TIMESTAMPTZ NOT NULL,
    finished_at     TIMESTAMPTZ NOT NULL,
    status          VARCHAR(20) NOT NULL,
    fetched_count   INT         NOT NULL DEFAULT 0,
    inserted_count  INT         NOT NULL DEFAULT 0,
    updated_count   INT         NOT NULL DEFAULT 0,
    unchanged_count INT         NOT NULL DEFAULT 0,
    error_message   TEXT
);