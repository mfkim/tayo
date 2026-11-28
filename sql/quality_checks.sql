WITH checks AS (
    -- 1. 필수 컬럼 누락(NULL 또는 공백) 검증
    SELECT 'missing_required_fields'               AS check_name,
           'CRITICAL'                              AS severity,
           COUNT(*)                                AS failed_count,
           '현재 유효 노선에 필수 컬럼(노선명·기점·종점·운수사명) 누락 여부' AS description
    FROM v_bus_routes_current
    WHERE COALESCE(TRIM(route_name), '') = ''
       OR COALESCE(TRIM(start_station), '') = ''
       OR COALESCE(TRIM(end_station), '') = ''
       OR COALESCE(TRIM(corp_name), '') = ''

    UNION ALL

    -- 2. 연락처 가명처리(마스킹) 누락 검증
    SELECT 'unmasked_phone_exposure',
           'CRITICAL',
           COUNT(*),
           '운수사 연락처 마스킹(*) 누락으로 인한 원문 노출 여부'
    FROM bus_route_history
    WHERE corp_phone_masked IS NOT NULL
      AND corp_phone_masked !~ '\*'

    UNION ALL

    -- 3. 배차간격 도메인 이상치 검증
    SELECT 'invalid_term_minutes',
           'WARNING',
           COUNT(*),
           '배차간격 이상치(NULL, 0 이하 또는 180분 초과) 여부'
    FROM v_bus_routes_current
    WHERE term_minutes IS NULL
       OR term_minutes <= 0
       OR term_minutes > 180

    UNION ALL

    -- 4. 첫차·막차 시각 포맷 정규식 검증 (심야 24~25시 허용)
    SELECT 'invalid_bus_time_format',
           'WARNING',
           COUNT(*),
           '첫차·막차 시각 포맷(HH:MM) 위반 여부'
    FROM v_bus_routes_current
    WHERE (first_bus_time IS NOT NULL AND first_bus_time !~ '^([01][0-9]|2[0-5]):[0-5][0-9]$')
       OR (last_bus_time IS NOT NULL AND last_bus_time !~ '^([01][0-9]|2[0-5]):[0-5][0-9]$')

    UNION ALL

    -- 5. SCD Type 2 현재 유효 행 유일성 검증
    SELECT 'scd2_current_row_integrity',
           'CRITICAL',
           COUNT(*),
           '노선별 현재 유효(is_current=TRUE) 행이 정확히 1건인지 검증'
    FROM (SELECT route_id
          FROM bus_route_history
          GROUP BY route_id
          HAVING COUNT(*) FILTER (WHERE is_current = TRUE) <> 1) current_check

    UNION ALL

    -- 6. SCD Type 2 버전 번호 및 타임라인 연속성 검증 (윈도우 함수 활용)
    SELECT 'scd2_timeline_continuity',
           'CRITICAL',
           COUNT(*),
           'SCD Type 2 버전 연속성 및 이전 valid_to = 현재 valid_from 일치 검증'
    FROM (SELECT route_id,
                 version,
                 valid_from,
                 LAG(version) OVER (PARTITION BY route_id ORDER BY version)  AS prev_version,
                 LAG(valid_to) OVER (PARTITION BY route_id ORDER BY version) AS prev_valid_to
          FROM bus_route_history) timeline_check
    WHERE (prev_version IS NULL AND version <> 1)
       OR (prev_version IS NOT NULL AND version <> prev_version + 1)
       OR (prev_version IS NOT NULL AND prev_valid_to IS DISTINCT FROM valid_from)

    UNION ALL

    -- 7. 최근 ETL 배치 실행 건전성 검증
    SELECT 'latest_etl_run_health',
           'CRITICAL',
           CASE
               WHEN EXISTS (SELECT 1
                            FROM (SELECT status, fetched_count
                                  FROM etl_run_log
                                  ORDER BY run_id DESC
                                  LIMIT 1) latest
                            WHERE latest.status = 'SUCCESS'
                              AND latest.fetched_count > 0) THEN 0
               ELSE 1
               END,
           '최근 ETL 배치 실행 상태(SUCCESS 및 수집 건수 > 0) 검증')
SELECT check_name,
       severity,
       CASE WHEN failed_count = 0 THEN 'PASS' ELSE 'FAIL' END AS status,
       failed_count,
       description
FROM checks
ORDER BY CASE WHEN failed_count > 0 THEN 0 ELSE 1 END,
         severity,
         check_name;