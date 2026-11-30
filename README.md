# TAYO — 서울시 강서구 버스 데이터 엔지니어링 파이프라인

![Python](https://img.shields.io/badge/Python-3.12%2B-3776AB?logo=python&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-18-4169E1?logo=postgresql&logoColor=white)
![pgvector](https://img.shields.io/badge/pgvector-HNSW%20768d-008080)
![FastAPI](https://img.shields.io/badge/FastAPI-0.115%2B-009688?logo=fastapi&logoColor=white)
![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)
![TypeScript](https://img.shields.io/badge/TypeScript-7.0%2B-3178C6?logo=typescript&logoColor=white)
![Vite](https://img.shields.io/badge/Vite-8.4%2B-646CFF?logo=vite&logoColor=white)
![Recharts](https://img.shields.io/badge/Recharts-3.11%2B-22B5BF)
![Docker](https://img.shields.io/badge/Docker-Compose%20V2-2496ED?logo=docker&logoColor=white)
![uv](https://img.shields.io/badge/uv-package%20manager-DE5FE9)

**TAYO**는 공공데이터포털 서울시 버스 API와 서울시 교통 새소식 RSS 실데이터를 수집·정제·이력화하고, **SCD Type 2 변경 감지**, **7대 SQL 데이터 품질 관제**, **`pgvector` 기반 시맨틱 공지 검색**, **웹·모바일 반응형 대시보드**까지 End-to-End로 구현한 데이터 엔지니어링 프로젝트입니다.

> **스코프 설계:** 서울시 정류소 고유번호(`arsId`) 체계에서 **강서구(`16xxx`)를 경유하는 전체 60개 버스 노선**(지선 25 · 간선 21 · 마을 8 · 공항 6)을 자동 탐색해 API 트래픽 한도 내에서 100% 실데이터 파이프라인을 안정적으로 운영합니다.

---

## 시스템 아키텍처

```mermaid
flowchart LR
    subgraph Sources["External Live Data Sources"]
        BUS_API["공공데이터포털<br/>서울시 노선/정류소 API"]
        RSS["서울시 교통 새소식<br/>공식 RSS Feed"]
    end

    subgraph Pipeline["Python ETL & Vector Pipeline (uv)"]
        DISC["discover.py<br/>강서구(arsId 16xxx) 자동 탐색"]
        EXT["extract.py<br/>Retry Session 수집"]
        TRF["transform.py<br/>정규식 정제 · 마스킹 · SHA-256"]
        LOAD["load.py / run.py<br/>SCD Type 2 Diff 적재"]
        VEC["collect_notices.py<br/>HTML 정제 · 노선 매핑 · 768d 임베딩"]
    end

    subgraph DB["PostgreSQL 18 + pgvector (Docker compose.yaml)"]
        SCOPE[("bus_route_scope<br/>bus_route_station")]
        HIST[("bus_route_history (SCD2)<br/>v_bus_routes_current<br/>etl_run_log")]
        NOTICE[("bus_notices<br/>HNSW Cosine Index")]
        QC["sql/quality_checks.sql<br/>7대 정합성·가명처리 검증"]
    end

    subgraph Serving["Serving Layer (FastAPI)"]
        API["REST API & Swagger (/docs)<br/>/routes · /analytics · /quality · /notices/search"]
        WEB["반응형 웹/모바일 대시보드 (/)<br/>Tailwind CSS · Chart.js"]
    end

    BUS_API --> DISC --> SCOPE
    BUS_API --> EXT --> TRF --> LOAD --> HIST
    SCOPE -. "타겟 60개 route_id" .-> EXT
    RSS --> VEC --> NOTICE
    HIST -. "노선명 정규식 매칭" .-> VEC
    HIST --> QC
    SCOPE --> API
    HIST --> API
    NOTICE --> API
    QC --> API
    API --> WEB
```

---

## 핵심 엔지니어링 포인트

### 1. API 할당량 방어를 위한 Discovery / ETL 이원화
* **탐색(`discover.py`):** 서울시 관할 노선 중 타 자치구 마을버스·경기·인천·폐지 노선을 사전 제외한 뒤 경유 정류소(`getStaionByRoute`)를 조회해 `arsId`가 `16000`~`16999`인 정류소를 1개라도 지나는 **강서구 60개 노선과 정류소 좌표**를 `bus_route_scope`·`bus_route_station`에 저장합니다.
* **일일 적재(`run.py`):** 확정된 `route_id` 60건만 참조해 `getBusRouteList`를 1~10회만 호출하므로, 일일 API 호출 한도(1,000건)를 여유 있게 지키며 반복 실행할 수 있습니다.

### 2. 정규표현식 기반 비정형 정제 및 가명처리 (`transform.py`)
* **운수사·연락처 분리 및 마스킹:** `'다모아자동차  02-2662-8678'`처럼 혼재된 문자열을 정규식으로 분리하고 전화번호 가운데 자리를 마스킹(`02-****-8678`)해 민감 정보 노출을 차단합니다.
* **결정적 `row_hash` 설계:** API의 첫차·막차 시각(`20261128040000`)에 매일 바뀌는 수집 날짜(`YYYYMMDD`)가 포함되어 있어 그대로 해싱하면 거짓 변경(False Positive)이 발생합니다. 날짜 접두사를 제거한 `HH:MM`(심야 `24:xx`~`25:xx` 허용)과 비즈니스 속성만 정규화해 SHA-256 해시를 계산합니다.

### 3. DB 제약조건으로 보증하는 SCD Type 2 이력 관리 (`schema.sql`, `load.py`)
* `row_hash`가 동일하면 적재를 스킵해 **멱등성**을 보장하고, 속성 변경 시 `FOR UPDATE` 행 잠금 후 기존 버전을 마감(`valid_to = now, is_current = FALSE`)하고 신규 버전을 동일 시각(`valid_from = now`)으로 적재합니다.
* 부분 유니크 인덱스(`WHERE is_current = TRUE`)와 `CHECK` 제약조건으로 노선당 현재 유효 행이 1건을 넘지 않도록 DB 레벨에서 강제합니다.
* 모든 배치 실행의 `fetched / inserted / updated / unchanged` 및 에러 내역은 `etl_run_log`에 기록됩니다.

### 4. 단일 SQL 기반 7대 데이터 품질 자동 관제 (`quality_checks.sql`)
CLI 검증과 FastAPI `GET /quality`가 동일한 `sql/quality_checks.sql`을 실행해 단일 진실 공급원(SSOT)을 유지합니다.
* **CRITICAL (5종):** 필수 컬럼 누락, 연락처 마스킹 누락(원문 노출), SCD2 현재 유효 행 유일성, `LAG()` 윈도우 함수 기반 SCD2 버전·타임라인 연속성, 최근 ETL 배치 성공 여부
* **WARNING (2종):** 배차간격 도메인 이상치(`NULL`, `<= 0`, `> 180분`), 첫차·막차 시각 정규식 포맷 위반

### 5. `pgvector` HNSW 기반 서울시 실데이터 공지 시맨틱 검색
* 서울시 교통 새소식 공식 RSS(`news.seoul.go.kr/traffic/feed`)를 실시간 수집해 HTML 태그·엔티티를 정제하고, 강서구 60개 노선과의 정규식 매칭(숫자 노선은 `번/버스/노선` 접미사 경계 조건으로 `601호` 등 오탐 방지) 및 카테고리 자동 분류를 수행합니다.
* 768차원 벡터 컬럼과 **HNSW 코사인 인덱스(`vector_cosine_ops`)**를 구성해 자연어 질의를 `<=>` 코사인 거리로 검색합니다.
* 임베더는 전략 패턴으로 분리되어 추가 키 없이 즉시 동작하는 한국어 서브워드·도메인 동의어 임베더(`local-ko-ngram-768`)가 기본 적용되며, `.env` 설정 변경만으로 Gemini Embedding API(`gemini-embedding-001`)로 전환할 수 있습니다.

### 6. 반응형 웹 · 모바일웹 대시보드 (`src/tayo/web/`)
* React 19 + TypeScript + Vite 기반 SPA이며, Vite 빌드 산출물을 FastAPI가 `/`와 `/assets/`에서 서빙합니다.
* 개발 시 `npm run web:dev`로 Vite 개발 서버를 실행하고, FastAPI API 요청은 `127.0.0.1:8000`으로 프록시합니다.
* 테마 설정은 시스템 다크 모드를 기본으로 따르고, 사용자의 선택을 브라우저에 저장합니다.
* **운행 인사이트:** 노선 유형별 분포 및 평균 배차간격, 방향별 ARS 정류소 ID를 역명 기준으로 통합 집계한 **강서구 환승 정류소 TOP 10**, 배차간격 TOP/BOTTOM 비교, 주요 운수사 현황
* **실무 관제 기능:** 통합 데이터 관제 화면에서 API·DB 연결 상태, 데이터 품질 검사, 최근 ETL 실행, 주요 환승 정류소 현황을 한눈에 확인합니다. `pgvector` 자연어 공지 검색(유사도 스코어 + 서울시 원문 링크), 60개 노선 탐색기(클릭 시 SCD2 변경 이력 타임라인 및 좌표 기반 강서구 통과 구간 지도·정류소 목록)도 제공합니다.

---

## 대시보드 미리보기

<p align="center">
  <img src="docs/images/dashboard-desktop.png" alt="TAYO 데스크톱 대시보드" width="100%">
  <br>
  <sub>데스크톱 대시보드</sub>
</p>

<p align="center">
  <img src="docs/images/dashboard-mobile.png" alt="TAYO 모바일 대시보드" width="320">
  <br>
  <sub>모바일 반응형 대시보드</sub>
</p>

---

## 기술 스택

| 영역 | 기술 | 선정 이유 |
| :--- | :--- | :--- |
| **Language / Env** | Python, `uv`, `src-layout` | 고속 의존성 해결(`uv.lock`) 및 표준 패키지 구조 |
| **Database** | PostgreSQL 18 + `pgvector` | 관계형 마스터·SCD2 이력과 768d 벡터 검색(HNSW)을 단일 DB로 통합 |
| **Infrastructure** | Docker (`compose.yaml`) | PG 18 표준 볼륨(`/var/lib/postgresql`), `pg_isready` 헬스체크, 로그 로테이션 |
| **ETL / ORM** | `requests` (Retry), SQLAlchemy 2.0, `psycopg` v3 | 네트워크 일시 오류 복원력 확보 및 최신 PostgreSQL 드라이버 적용 |
| **Serving / UI** | FastAPI, Pydantic v2, React 19, TypeScript, Vite, Recharts | 타입 안전한 컴포넌트 UI, 반응형 차트, 빌드 산출물 단일 서빙 |
| **Test** | `pytest` | 정규식 파싱·가명처리·해시 불변성·RSS 정제·벡터 랭킹 회귀 검증 |

---

## 프로젝트 구조

```text
tayo/
├── compose.yaml                  # PostgreSQL 18 (pgvector) Docker Compose V2 설정
├── .env.example                  # 환경변수 템플릿
├── pyproject.toml                # 프로젝트 메타데이터 및 의존성
├── uv.lock                       # 의존성 버전 잠금 파일
├── package.json                  # 프론트엔드 빌드 스크립트 및 의존성
├── package-lock.json             # 프론트엔드 의존성 잠금 파일
├── sql/
│   ├── schema.sql                # SCD2, 정류소, 배치 로그, pgvector HNSW DDL
│   └── quality_checks.sql        # 7대 데이터 품질 검증 쿼리 (CLI · API 공용)
├── src/
│   └── tayo/
│       ├── config.py             # 환경변수 및 도메인 상수 관리
│       ├── db.py                 # SQLAlchemy 2.0 엔진 및 스키마 초기화
│       ├── etl/
│       │   ├── discover.py       # 강서구(arsId 16xxx) 경유 전 노선 자동 탐색
│       │   ├── extract.py        # 재시도 세션 기반 공공데이터 API 수집
│       │   ├── transform.py      # 정규식 파싱, 전화번호 마스킹, SHA-256 해시
│       │   ├── load.py           # SCD Type 2 변경 감지 적재 및 실행 로그 기록
│       │   └── run.py            # E-T-L 통합 배치 실행기
│       ├── vector/
│       │   ├── embedder.py       # 768d 임베더 (Local Korean / Gemini 전략 패턴)
│       │   └── collect_notices.py# 서울시 교통 RSS 실데이터 수집·정제·벡터 적재
│       ├── api/
│       │   └── main.py           # FastAPI 조회·집계·품질·벡터 검색·대시보드 서빙
│       └── web/
│           └── frontend/
│               ├── index.html    # React 앱 진입 HTML
│               ├── vite.config.ts# 개발 프록시 및 프로덕션 빌드 설정
│               └── src/
│                   ├── App.tsx   # 대시보드 컴포넌트와 화면 상태
│                   ├── api.ts    # API 클라이언트
│                   ├── config.ts # UI 옵션, 검색 예시, 공통 설정
│                   └── styles.css# 라이트/다크 디자인 토큰 및 반응형 스타일
└── tests/
    ├── test_transform.py         # 정규식·마스킹·해시 불변성 단위 테스트
    └── test_vector.py            # 임베딩 정규화·랭킹·RSS 정제·노선 매칭 테스트
```

---

## 빠른 시작 (Quick Start)

### 1. 사전 준비
* Docker / Docker Compose V2
* Python & [`uv`](https://docs.astral.sh/uv/)
* Node.js 20.19+ 또는 22.12+ 및 npm
* [공공데이터포털(`data.go.kr`)](https://www.data.go.kr) **`서울특별시_노선정보조회 서비스`** 일반 인증키(**Decoding**)

### 2. 환경변수 설정 및 의존성 설치
```bash
git clone https://github.com/mfkim/tayo.git
cd tayo

cp .env.example .env
# .env 파일의 POSTGRES_PASSWORD와 DATA_GO_KR_API_KEY(Decoding 키) 입력

uv sync
npm ci
npm run web:build
```

### 3. PostgreSQL 18 (`pgvector`) 컨테이너 실행
```bash
docker compose up -d
docker compose ps   # STATUS가 Up ... (healthy) 인지 확인
```

### 4. 실데이터 파이프라인 실행
```bash
# (1) 강서구 경유 전 노선 자동 탐색 (초기 1회 실행, 후보 확인은 --dry-run)
uv run python -m tayo.etl.discover

# (2) 강서구 60개 노선 SCD Type 2 ETL 적재 (반복 실행 시 변경분만 버전 갱신)
uv run python -m tayo.etl.run

# (3) 서울시 교통 새소식 RSS 실데이터 수집 및 pgvector 임베딩 적재
uv run python -m tayo.vector.collect_notices --pages 3

# (4) 7대 데이터 품질 검증 SQL 직접 실행
docker compose exec -T db psql -U tayo -d tayo < sql/quality_checks.sql
```

### 5. 대시보드 및 API 서버 실행
```bash
uv run uvicorn tayo.api.main:app --reload
```
* **웹 · 모바일 대시보드:** `http://127.0.0.1:8000`
* **Swagger API 문서:** `http://127.0.0.1:8000/docs`

프론트엔드 개발 중에는 별도 터미널에서 `npm run web:dev`를 실행하고 Vite가 출력한 주소를 사용하세요.

### 6. 테스트 실행
```bash
uv run pytest -v
```

---

## 주요 API 엔드포인트

| Method | Endpoint | 설명 |
| :--- | :--- | :--- |
| `GET` | `/` | 웹 · 모바일웹 반응형 대시보드 |
| `GET` | `/health` | FastAPI 서버 및 PostgreSQL 연결 상태 확인 |
| `GET` | `/analytics/summary` | 유형별 분포, 강서구 HUB 정류소 TOP 10, 배차 랭킹, 운수사 통계 |
| `GET` | `/routes` | 현재 유효한(`is_current=TRUE`) 강서구 60개 노선 목록 (`?route_type=간선`) |
| `GET` | `/routes/{route_name}/history` | 특정 노선의 SCD Type 2 전체 버전 변경 이력 |
| `GET` | `/routes/{route_name}/stations` | 특정 노선의 경유 정류소 목록 (`?gangseo_only=true`) |
| `GET` | `/quality` | `sql/quality_checks.sql` 기반 7대 품질 검증 실시간 리포트 |
| `GET` | `/etl/runs` | 최근 ETL 배치 실행 로그 (`etl_run_log`) |
| `GET` | `/notices` | 수집된 서울시 교통 공지사항 목록 |
| `GET` | `/notices/search?q=...` | `pgvector` HNSW 코사인 유사도 기반 자연어 공지 검색 |