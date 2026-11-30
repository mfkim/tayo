import {
  Activity,
  AlertTriangle,
  Check,
  CircleAlert,
  Clock3,
  Database,
  MapPin,
  Radio,
  RefreshCw,
  Route as RouteIcon,
  ShieldCheck,
  Workflow,
} from "lucide-react";
import type { ReactNode } from "react";
import type { DashboardData } from "./types";
import { formatDateTime, formatNumber } from "./utils";

type ControlRoomProps = {
  data: DashboardData | null;
  loading: boolean;
  refreshing: boolean;
  loadError: string;
  lastUpdated: Date | null;
  onRefresh: () => void;
  onOpenRoute: (routeName: string) => void;
};

function ControlMetric({
  label,
  value,
  detail,
  icon,
  tone,
}: {
  label: string;
  value: string;
  detail: string;
  icon: ReactNode;
  tone: string;
}) {
  return (
    <article className="control-metric">
      <div className={`control-metric-icon ${tone}`}>{icon}</div>
      <span className="control-metric-label">{label}</span>
      <strong>{value}</strong>
      <small>{detail}</small>
    </article>
  );
}

export default function ControlRoom({
  data,
  loading,
  refreshing,
  loadError,
  lastUpdated,
  onRefresh,
  onOpenRoute,
}: ControlRoomProps) {
  const quality = data?.quality;
  const latestRun = data?.etlRuns[0];
  const hubs = data?.analytics.top_gangseo_hubs ?? [];
  const maxRoutes = Math.max(...hubs.map((hub) => hub.route_count), 1);
  const healthy = data?.health.status === "ok" && data.health.database === "connected";

  return (
    <section id="control-room" className="control-room">
      <div className="control-room-topline">
        <div>
          <p className="control-eyebrow"><Radio size={13} /> TAYO OPERATIONS CENTER</p>
          <h1>통합 데이터 관제실</h1>
          <p className="control-intro">강서구 버스 데이터 파이프라인과 품질 상태를 한 화면에서 확인합니다.</p>
        </div>
        <div className="control-meta">
          <span className={`control-system-status ${healthy ? "is-healthy" : data ? "is-error" : "is-pending"}`}>
            <i />
            {loading && !data ? "연결 확인 중" : healthy ? "시스템 정상" : "점검 필요"}
          </span>
          <span className="control-snapshot">
            {lastUpdated ? `데이터 확인 ${formatDateTime(lastUpdated.toISOString())}` : "데이터 스냅샷 대기 중"}
          </span>
          <button type="button" className="control-refresh" onClick={onRefresh} disabled={refreshing}>
            <RefreshCw size={14} className={refreshing ? "spin" : ""} />
            {refreshing ? "동기화 중" : "새로고침"}
          </button>
        </div>
      </div>

      {loadError && (
        <div className="control-alert" role="alert">
          <CircleAlert size={16} />
          <span>데이터를 갱신하지 못했습니다. {loadError}</span>
          <button type="button" onClick={onRefresh}>다시 시도</button>
        </div>
      )}

      <div className="control-metrics" aria-label="관제 핵심 지표">
        <ControlMetric
          label="관제 노선"
          value={loading && !data ? "—" : formatNumber(data?.analytics.total_routes)}
          detail={`SCD2 이력 ${formatNumber(data?.analytics.total_history_rows)}건`}
          icon={<RouteIcon size={17} />}
          tone="blue"
        />
        <ControlMetric
          label="강서구 정류소"
          value={loading && !data ? "—" : formatNumber(data?.analytics.total_gangseo_stops)}
          detail="고유 정류소 기준"
          icon={<MapPin size={17} />}
          tone="teal"
        />
        <ControlMetric
          label="데이터 품질"
          value={quality?.overall_status ?? (loading ? "확인 중" : "—")}
          detail={quality ? `${quality.total_checks - quality.failed_checks}/${quality.total_checks}개 검사 통과` : "검사 결과 대기"}
          icon={quality?.overall_status === "PASS" ? <ShieldCheck size={17} /> : <AlertTriangle size={17} />}
          tone={quality?.overall_status === "FAIL" ? "rose" : "green"}
        />
        <ControlMetric
          label="최근 파이프라인"
          value={latestRun?.status ?? (loading ? "확인 중" : "기록 없음")}
          detail={latestRun ? formatDateTime(latestRun.finished_at) : "ETL 실행 이력"}
          icon={<Workflow size={17} />}
          tone={latestRun?.status === "SUCCESS" ? "green" : "amber"}
        />
      </div>

      <div className="control-grid">
        <section className="control-panel control-quality">
          <div className="control-panel-heading">
            <div>
              <span className="control-section-label">QUALITY MONITOR</span>
              <h2>데이터 품질 검사</h2>
            </div>
            <span className={`control-panel-badge ${quality?.overall_status === "PASS" ? "good" : quality ? "bad" : ""}`}>
              {quality ? `${quality.failed_checks}건 실패` : "결과 대기"}
            </span>
          </div>
          <div className="control-check-list">
            {quality?.checks.map((check) => (
              <article className="control-check" key={check.check_name}>
                <span className={`control-check-icon ${check.status === "PASS" ? "good" : "bad"}`}>
                  {check.status === "PASS" ? <Check size={13} /> : <AlertTriangle size={13} />}
                </span>
                <div className="control-check-copy">
                  <div>
                    <strong>{check.check_name}</strong>
                    <span className={`control-severity ${check.severity === "CRITICAL" ? "critical" : ""}`}>
                      {check.severity}
                    </span>
                  </div>
                  <p>{check.description}</p>
                </div>
                <span className={`control-check-result ${check.status === "PASS" ? "good" : "bad"}`}>
                  {check.status === "PASS" ? "정상" : `${formatNumber(check.failed_count)}건`}
                </span>
              </article>
            ))}
            {!quality && (
              <div className="control-empty">
                <ShieldCheck size={18} />
                {loading ? "품질 검사 결과를 불러오는 중입니다." : "품질 검사 결과를 불러오지 못했습니다."}
              </div>
            )}
          </div>
        </section>

        <div className="control-side-column">
          <section className="control-panel control-service">
            <div className="control-panel-heading">
              <div>
                <span className="control-section-label">SERVICE HEALTH</span>
                <h2>서비스 연결 상태</h2>
              </div>
              <Activity size={17} />
            </div>
            <div className="control-service-row">
              <span className={`control-service-dot ${data?.health.status === "ok" ? "online" : ""}`} />
              <div><strong>REST API</strong><small>{data ? data.health.status : loading ? "확인 중" : "상태 확인 불가"}</small></div>
              <span>{data?.health.status === "ok" ? "정상" : "—"}</span>
            </div>
            <div className="control-service-row">
              <span className={`control-service-dot ${data?.health.database === "connected" ? "online" : ""}`} />
              <div><strong>PostgreSQL</strong><small>{data ? data.health.database : loading ? "확인 중" : "상태 확인 불가"}</small></div>
              <span>{data?.health.database === "connected" ? "정상" : "—"}</span>
            </div>
            <div className="control-service-foot"><Database size={13} /> 화면 데이터는 마지막 성공 조회 기준입니다.</div>
          </section>

          <section className="control-panel control-etl">
            <div className="control-panel-heading">
              <div>
                <span className="control-section-label">LATEST PIPELINE RUN</span>
                <h2>최근 ETL 실행</h2>
              </div>
              <Clock3 size={17} />
            </div>
            {latestRun ? (
              <>
                <div className="control-etl-status">
                  <span className={latestRun.status === "SUCCESS" ? "good" : "bad"}>
                    {latestRun.status === "SUCCESS" ? <Check size={14} /> : <AlertTriangle size={14} />}
                    {latestRun.status}
                  </span>
                  <time>{formatDateTime(latestRun.finished_at)}</time>
                </div>
                <div className="control-etl-counts">
                  <span>수집 <strong>{formatNumber(latestRun.fetched_count)}</strong></span>
                  <span>신규 <strong>{formatNumber(latestRun.inserted_count)}</strong></span>
                  <span>변경 <strong>{formatNumber(latestRun.updated_count)}</strong></span>
                  <span>유지 <strong>{formatNumber(latestRun.unchanged_count)}</strong></span>
                </div>
                {latestRun.error_message && <p className="control-etl-error">{latestRun.error_message}</p>}
              </>
            ) : (
              <div className="control-empty">
                <Workflow size={18} />
                {loading ? "실행 이력을 불러오는 중입니다." : "표시할 ETL 실행 이력이 없습니다."}
              </div>
            )}
          </section>

          <section className="control-panel control-hubs">
            <div className="control-panel-heading">
              <div>
                <span className="control-section-label">GANGSEO TRANSIT</span>
                <h2>주요 환승 정류소</h2>
              </div>
              <MapPin size={17} />
            </div>
            {hubs.length ? (
              <ol className="control-hub-list">
                {hubs.slice(0, 5).map((hub, index) => (
                  <li key={hub.ars_id}>
                    <span className="control-hub-rank">{String(index + 1).padStart(2, "0")}</span>
                    <button
                      type="button"
                      title={`${hub.station_name} · 통합 정류소 번호 ${hub.ars_ids.join(", ")}`}
                      onClick={() => hub.route_names[0] && onOpenRoute(hub.route_names[0])}
                    >
                      {hub.station_name}
                    </button>
                    <span className="control-hub-bar"><i style={{ width: `${(hub.route_count / maxRoutes) * 100}%` }} /></span>
                    <strong>{formatNumber(hub.route_count)}</strong>
                  </li>
                ))}
              </ol>
            ) : (
              <div className="control-empty">
                <MapPin size={18} />
                {loading ? "정류소 집계를 불러오는 중입니다." : "정류소 집계가 없습니다."}
              </div>
            )}
            {hubs.length > 0 && <p className="control-hub-note">방향별 ARS는 역명 기준 통합 · 정류소 선택 시 관련 노선 상세 정보를 엽니다.</p>}
          </section>
        </div>
      </div>
    </section>
  );
}
