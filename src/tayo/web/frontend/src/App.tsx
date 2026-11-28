import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import {
  Activity,
  BusFront,
  Check,
  ChevronDown,
  ChevronRight,
  CircleAlert,
  Clock3,
  Database,
  ExternalLink,
  FileSearch,
  History,
  LoaderCircle,
  MapPin,
  Moon,
  RefreshCw,
  Route as RouteIcon,
  Search,
  ShieldCheck,
  Sun,
  TrainFront,
  X,
} from "lucide-react";
import { api } from "./api";
import { APP_CONFIG, getInitialTheme, type Theme } from "./config";
import ControlRoom from "./ControlRoom";
import { formatDateTime, formatNumber, getExternalHttpUrl, getRouteBadgeClass } from "./utils";
import type { Analytics, DashboardData, EtlRun, Notice, QualityReport, Route, RouteHistory, RouteStation } from "./types";
import RouteInsightsFallback from "./RouteInsightsFallback";
const InsightsCharts = lazy(() => import("./InsightsCharts"));

type ThemeIconProps = { theme: Theme; onToggle: () => void };
type RouteDialogTab = "history" | "stations";

const EMPTY_ROUTES: Route[] = [];
const STATION_MAP_WIDTH = 640;
const STATION_MAP_HEIGHT = 210;
const STATION_MAP_PADDING = 30;

function RouteStationMap({ stations }: { stations: RouteStation[] }) {
  const mappedStations = useMemo(() => {
    const locatedStations = stations.filter(
      (station) =>
        station.gps_x != null &&
        station.gps_y != null &&
        Number.isFinite(station.gps_x) &&
        Number.isFinite(station.gps_y) &&
        Math.abs(station.gps_x) <= 180 &&
        Math.abs(station.gps_y) <= 90,
    );
    if (!locatedStations.length) return [];

    const meanLatitude = locatedStations.reduce((sum, station) => sum + station.gps_y!, 0) / locatedStations.length;
    const longitudeScale = Math.cos((meanLatitude * Math.PI) / 180);
    const projected = locatedStations.map((station) => ({
      station,
      x: station.gps_x! * longitudeScale,
      y: -station.gps_y!,
    }));
    const minX = Math.min(...projected.map((point) => point.x));
    const maxX = Math.max(...projected.map((point) => point.x));
    const minY = Math.min(...projected.map((point) => point.y));
    const maxY = Math.max(...projected.map((point) => point.y));
    const spanX = maxX - minX;
    const spanY = maxY - minY;
    const scale = Math.min(
      (STATION_MAP_WIDTH - STATION_MAP_PADDING * 2) / (spanX || 1),
      (STATION_MAP_HEIGHT - STATION_MAP_PADDING * 2) / (spanY || 1),
    );
    const offsetX = (STATION_MAP_WIDTH - spanX * scale) / 2;
    const offsetY = (STATION_MAP_HEIGHT - spanY * scale) / 2;

    return projected.map(({ station, x, y }) => ({
      station,
      x: offsetX + (x - minX) * scale,
      y: offsetY + (y - minY) * scale,
    }));
  }, [stations]);

  const center = useMemo(() => {
    if (!mappedStations.length) return null;
    const locatedStations = mappedStations.map(({ station }) => station);
    return {
      latitude: locatedStations.reduce((sum, station) => sum + station.gps_y!, 0) / locatedStations.length,
      longitude: locatedStations.reduce((sum, station) => sum + station.gps_x!, 0) / locatedStations.length,
    };
  }, [mappedStations]);

  if (!mappedStations.length || !center) {
    return (
      <div className="station-map-empty">
        <MapPin size={17} />
        좌표 정보가 있는 강서구 정류소가 없습니다.
      </div>
    );
  }

  const mapUrl = `https://www.openstreetmap.org/?mlat=${center.latitude.toFixed(5)}&mlon=${center.longitude.toFixed(5)}#map=14/${center.latitude.toFixed(5)}/${center.longitude.toFixed(5)}`;

  return (
    <section className="station-map" aria-label="강서구 통과 구간 지도">
      <div className="station-map-heading">
        <div>
          <h3>강서구 통과 구간</h3>
          <p>강서구 정류장 위치 연결 · 실제 도로 경로와 다를 수 있습니다</p>
        </div>
        <a href={mapUrl} target="_blank" rel="noopener noreferrer">
          지도에서 보기 <ExternalLink size={12} />
        </a>
      </div>
      <svg
        className="station-map-canvas"
        viewBox={`0 0 ${STATION_MAP_WIDTH} ${STATION_MAP_HEIGHT}`}
        role="img"
        aria-label={`좌표가 있는 강서구 정류소 ${mappedStations.length}곳의 순서도`}
      >
        <path className="station-map-guide" d="M0 52H640M0 158H640M160 0V210M480 0V210" />
        {mappedStations.length > 1 && (
          <polyline
            className="station-map-route"
            points={mappedStations.map(({ x, y }) => `${x},${y}`).join(" ")}
          />
        )}
        {mappedStations.map(({ station, x, y }, index) => (
          <g key={`${station.seq}-${station.ars_id}`}>
            <circle
              className={`station-map-stop ${index === 0 ? "first" : ""} ${mappedStations.length > 1 && index === mappedStations.length - 1 ? "last" : ""}`}
              cx={x}
              cy={y}
              r={index === 0 || index === mappedStations.length - 1 ? 7 : 4}
            />
            {(index === 0 || index === mappedStations.length - 1) && mappedStations.length > 1 && (
              <text className="station-map-label" x={x} y={y - 13} textAnchor="middle">
                {index === 0 ? "구간 시작" : "구간 종료"}
              </text>
            )}
          </g>
        ))}
      </svg>
      <div className="station-map-legend">
        <span><i className="station-map-legend-start" />구간 시작</span>
        <span><i />경유 정류소 {mappedStations.length}곳</span>
        {mappedStations.length > 1 && <span><i className="station-map-legend-end" />구간 종료</span>}
      </div>
    </section>
  );
}

function ThemeButton({ theme, onToggle }: ThemeIconProps) {
  const isDark = theme === "dark";
  return (
    <button
      className="icon-button"
      type="button"
      onClick={onToggle}
      aria-label={isDark ? "라이트 모드로 변경" : "다크 모드로 변경"}
      title={isDark ? "라이트 모드" : "다크 모드"}
    >
      {isDark ? <Sun size={17} /> : <Moon size={17} />}
    </button>
  );
}

function Panel({
  children,
  className = "",
  id,
}: {
  children: ReactNode;
  className?: string;
  id?: string;
}) {
  return (
    <section id={id} className={`panel ${className}`}>
      {children}
    </section>
  );
}

function SectionTitle({
  eyebrow,
  title,
  description,
  action,
}: {
  eyebrow?: string;
  title: string;
  description?: string;
  action?: ReactNode;
}) {
  return (
    <div className="section-title">
      <div>
        {eyebrow && <p className="eyebrow">{eyebrow}</p>}
        <h2>{title}</h2>
        {description && <p className="section-description">{description}</p>}
      </div>
      {action}
    </div>
  );
}

function StatusIndicator({ status }: { status: "loading" | "ok" | "error" }) {
  const label = status === "ok" ? "데이터 연결 정상" : status === "error" ? "연결 확인 필요" : "연결 확인 중";
  return (
    <span className={`connection-status status-${status}`} role="status" aria-live="polite">
      <span className="status-dot" />
      <span className="status-label">{label}</span>
    </span>
  );
}

function KpiCard({
  label,
  value,
  detail,
  icon,
  tone = "blue",
}: {
  label: string;
  value: string;
  detail: string;
  icon: ReactNode;
  tone?: string;
}) {
  return (
    <Panel className={`kpi-card kpi-${tone}`}>
      <div className="kpi-topline">
        <span className="kpi-label">{label}</span>
        <span className="kpi-icon">{icon}</span>
      </div>
      <div className="kpi-value">{value}</div>
      <p className="kpi-detail">{detail}</p>
    </Panel>
  );
}

function RouteBadge({ type }: { type: string }) {
  return <span className={`badge ${getRouteBadgeClass(type)}`}>{type}</span>;
}

function EmptyState({
  icon,
  title,
  description,
}: {
  icon: ReactNode;
  title: string;
  description?: string;
}) {
  return (
    <div className="empty-state">
      <span className="empty-icon">{icon}</span>
      <strong>{title}</strong>
      {description && <span>{description}</span>}
    </div>
  );
}

function NoticeCard({ notice, onOpenRoute }: { notice: Notice; onOpenRoute: (name: string) => void }) {
  const sourceUrl = getExternalHttpUrl(notice.source_url);
  return (
    <article className="notice-card">
      <div className="notice-meta">
        <span className="badge badge-neutral">{notice.category}</span>
        {notice.route_name ? (
          <button type="button" className="badge badge-blue badge-button" onClick={() => onOpenRoute(notice.route_name!)}>
            {notice.route_name}번 노선
          </button>
        ) : (
          <span className="notice-source">서울시 교통</span>
        )}
        {typeof notice.similarity === "number" && (
          <span className="similarity-score">유사도 {notice.similarity.toFixed(3)}</span>
        )}
      </div>
      <h3>{notice.title}</h3>
      <p className="notice-content">{notice.content}</p>
      <div className="notice-footer">
        <time dateTime={notice.published_at}>{formatDateTime(notice.published_at)}</time>
        {sourceUrl && (
          <a href={sourceUrl} target="_blank" rel="noopener noreferrer">
            원문 보기 <ExternalLink size={13} />
          </a>
        )}
      </div>
    </article>
  );
}

function RouteDialog({
  routeName,
  onClose,
}: {
  routeName: string;
  onClose: () => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [tab, setTab] = useState<RouteDialogTab>("history");
  const [history, setHistory] = useState<RouteHistory[]>([]);
  const [stations, setStations] = useState<RouteStation[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
    const controller = new AbortController();
    setLoading(true);
    setError("");

    Promise.all([api.routeHistory(routeName, controller.signal), api.routeStations(routeName, controller.signal)])
      .then(([routeHistory, routeStations]) => {
        setHistory(routeHistory);
        setStations(routeStations);
      })
      .catch((cause: unknown) => {
        if (!controller.signal.aborted) {
          setError(cause instanceof Error ? cause.message : "노선 상세 정보를 불러오지 못했습니다.");
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });

    return () => controller.abort();
  }, [routeName]);

  const close = () => dialogRef.current?.close();
  const current = history[0];

  return (
    <dialog
      ref={dialogRef}
      className="route-dialog"
      aria-labelledby="route-dialog-title"
      onClose={onClose}
      onClick={(event) => {
        if (event.target === dialogRef.current) close();
      }}
    >
      <div className="dialog-header">
        <div>
          <div className="dialog-heading">
            <h2 id="route-dialog-title">{routeName}번 노선</h2>
            {current && <RouteBadge type={current.route_type_name} />}
          </div>
          <p>
            {current
              ? `${current.start_station} ↔ ${current.end_station} · ${current.corp_name || "운수사 정보 없음"}`
              : "노선 이력과 강서구 정류소 정보"}
          </p>
        </div>
        <button className="icon-button" type="button" onClick={close} aria-label="상세 창 닫기">
          <X size={18} />
        </button>
      </div>

      <div className="dialog-tabs" role="tablist" aria-label="노선 상세 정보">
        <button
          type="button"
          role="tab"
          aria-selected={tab === "history"}
          className={tab === "history" ? "dialog-tab active" : "dialog-tab"}
          onClick={() => setTab("history")}
        >
          <History size={15} /> 변경 이력 <span>{history.length}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "stations"}
          className={tab === "stations" ? "dialog-tab active" : "dialog-tab"}
          onClick={() => setTab("stations")}
        >
          <BusFront size={15} /> 경유 정류소 <span>{stations.length}</span>
        </button>
      </div>
      <div className="dialog-body">
        {loading ? (
          <div className="dialog-loading"><LoaderCircle className="spin" size={22} /> 상세 정보를 불러오는 중입니다.</div>
        ) : error ? (
          <div className="inline-error"><CircleAlert size={18} /> {error}</div>
        ) : tab === "history" ? (
          history.length ? (
            <div className="timeline">
              {history.map((item) => (
                <article key={item.history_id} className={`history-item ${item.is_current ? "current" : ""}`}>
                  <div className="history-topline">
                    <strong className="version-pill">v{item.version}</strong>
                    <span className={`state-pill ${item.is_current ? "is-current" : ""}`}>
                      {item.is_current ? "현재 적용 중" : "이전 버전"}
                    </span>
                    <span className="hash-label">#{item.row_hash.slice(0, 10)}</span>
                  </div>
                  <div className="history-facts">
                    <span>배차 <strong>{item.term_minutes ?? "—"}분</strong></span>
                    <span>첫차 <strong>{item.first_bus_time || "—"}</strong></span>
                    <span>막차 <strong>{item.last_bus_time || "—"}</strong></span>
                  </div>
                  <p className="history-date">
                    {formatDateTime(item.valid_from)} — {item.valid_to ? formatDateTime(item.valid_to) : "현재"}
                  </p>
                </article>
              ))}
            </div>
          ) : (
            <EmptyState icon={<History size={20} />} title="변경 이력이 없습니다." />
          )
        ) : stations.length ? (
          <div className="station-details">
            <RouteStationMap stations={stations} />
            <div className="station-list">
              {stations.map((station) => (
                <div className="station-row" key={`${station.seq}-${station.ars_id}`}>
                  <span className="station-seq">{String(station.seq).padStart(2, "0")}</span>
                  <span className="station-name">{station.station_name}</span>
                  <span className="station-ars">{station.ars_id || "번호 없음"}</span>
                </div>
              ))}
            </div>
          </div>
        ) : (
          <EmptyState icon={<BusFront size={20} />} title="저장된 강서구 정류소 정보가 없습니다." />
        )}
      </div>
    </dialog>
  );
}

function RouteRow({ route, onOpen }: { route: Route; onOpen: (name: string) => void }) {
  return (
    <>
      <tr className="route-row" onClick={() => onOpen(route.route_name)} tabIndex={0} onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          onOpen(route.route_name);
        }
      }}>
        <td><button type="button" className="route-name-button" onClick={(event) => {
          event.stopPropagation();
          onOpen(route.route_name);
        }}>{route.route_name}</button></td>
        <td><RouteBadge type={route.route_type_name} /></td>
        <td>{route.start_station} <span className="route-arrow">↔</span> {route.end_station}</td>
        <td className="cell-strong">{route.term_minutes ?? "—"}분</td>
        <td>{route.first_bus_time || "—"} <span className="route-arrow">—</span> {route.last_bus_time || "—"}</td>
        <td>{route.corp_name || "—"}{route.corp_phone_masked && <span className="cell-subtle"> · {route.corp_phone_masked}</span>}</td>
        <td><span className="version-pill">v{route.version}</span></td>
      </tr>
      <tr className="route-mobile-row">
        <td colSpan={7}>
          <button type="button" className="route-mobile-card" onClick={() => onOpen(route.route_name)}>
            <span className="mobile-route-head">
              <strong>{route.route_name}</strong><RouteBadge type={route.route_type_name} />
              <span className="mobile-term">{route.term_minutes ?? "—"}분 간격</span>
            </span>
            <span className="mobile-route-line">{route.start_station} ↔ {route.end_station}</span>
            <span className="mobile-route-meta">{route.corp_name || "운수사 정보 없음"} · v{route.version}</span>
          </button>
        </td>
      </tr>
    </>
  );
}

function App() {
  const [theme, setTheme] = useState<Theme>(getInitialTheme);
  const [controlRoom, setControlRoom] = useState(() => window.location.hash === "#control-room");
  const [dashboard, setDashboard] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const [loadError, setLoadError] = useState("");
  const [routeType, setRouteType] = useState("");
  const [routeSearch, setRouteSearch] = useState("");
  const [rankMode, setRankMode] = useState<"fastest" | "slowest">("fastest");
  const [selectedRoute, setSelectedRoute] = useState<string | null>(null);
  const [noticeQuery, setNoticeQuery] = useState("");
  const [noticeResults, setNoticeResults] = useState<Notice[]>([]);
  const [noticeStatus, setNoticeStatus] = useState("");
  const [noticeError, setNoticeError] = useState("");
  const [searchingNotices, setSearchingNotices] = useState(false);
  const [showAllNotices, setShowAllNotices] = useState(false);
  const searchController = useRef<AbortController | null>(null);
  const dashboardController = useRef<AbortController | null>(null);
  const insightsRef = useRef<HTMLElement>(null);
  const [chartsReady, setChartsReady] = useState(false);

  const loadDashboard = useCallback(async () => {
    const controller = new AbortController();
    dashboardController.current?.abort();
    dashboardController.current = controller;
    setRefreshing(true);
    setLoadError("");
    try {
      const [health, analytics, routes, quality, etlRuns, notices] = await Promise.all([
        api.health(controller.signal),
        api.analytics(controller.signal),
        api.routes(controller.signal),
        api.quality(controller.signal),
        api.etlRuns(controller.signal),
        api.notices(APP_CONFIG.noticeLimit, controller.signal),
      ]);
      setDashboard({ health, analytics, routes, quality, etlRuns, notices });
      setNoticeResults(notices);
      setNoticeStatus(`최근 등록 교통 공지 ${notices.length}건`);
      setShowAllNotices(false);
      setLastUpdated(new Date());
    } catch (cause) {
      if (!controller.signal.aborted) {
        setLoadError(cause instanceof Error ? cause.message : "대시보드 데이터를 불러오지 못했습니다.");
      }
    } finally {
      if (dashboardController.current === controller) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, []);

  useEffect(() => {
    void loadDashboard();
    return () => dashboardController.current?.abort();
  }, [loadDashboard]);

  useEffect(() => {
    const syncPage = () => setControlRoom(window.location.hash === "#control-room");
    window.addEventListener("hashchange", syncPage);
    return () => window.removeEventListener("hashchange", syncPage);
  }, []);

  useEffect(() => {
    const section = insightsRef.current;
    if (!section || chartsReady) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) {
        setChartsReady(true);
        observer.disconnect();
      }
    }, { rootMargin: "160px" });
    observer.observe(section);
    return () => observer.disconnect();
  }, [chartsReady]);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.querySelector('meta[name="theme-color"]')?.setAttribute(
      "content",
      theme === "dark" ? "#10141d" : "#f5f7fb",
    );
    window.localStorage.setItem(APP_CONFIG.themeStorageKey, theme);
  }, [theme]);

  useEffect(() => () => searchController.current?.abort(), []);

  const routes = dashboard?.routes ?? EMPTY_ROUTES;
  const filteredRoutes = useMemo(() => {
    const query = routeSearch.trim().toLocaleLowerCase("ko-KR");
    return routes.filter((route) => {
      const matchesType = !routeType || route.route_type_name === routeType;
      const matchesQuery =
        !query ||
        [route.route_name, route.start_station, route.end_station, route.corp_name]
          .filter((value): value is string => Boolean(value))
          .some((value) => value.toLocaleLowerCase("ko-KR").includes(query));
      return matchesType && matchesQuery;
    });
  }, [routeSearch, routeType, routes]);

  const changeTheme = () => setTheme((current) => current === "dark" ? "light" : "dark");

  const openRoute = (name: string) => setSelectedRoute(name);

  const resetNotices = async () => {
    searchController.current?.abort();
    setSearchingNotices(true);
    setNoticeError("");
    setNoticeQuery("");
    setShowAllNotices(true);
    setNoticeStatus("전체 공지사항을 불러오는 중입니다.");
    try {
      const notices = await api.notices(12);
      setNoticeResults(notices);
      setNoticeStatus(`전체 공지사항 ${notices.length}건`);
    } catch (cause) {
      setNoticeError(cause instanceof Error ? cause.message : "공지를 불러오지 못했습니다.");
      setNoticeStatus("전체 공지를 불러오지 못했습니다.");
    } finally {
      setSearchingNotices(false);
    }
  };

  const searchNotices = async (query = noticeQuery) => {
    const normalized = query.trim();
    if (normalized.length < 2) {
      setNoticeError("두 글자 이상 입력해 주세요.");
      setNoticeStatus("검색어를 확인해 주세요.");
      return;
    }
    searchController.current?.abort();
    const controller = new AbortController();
    searchController.current = controller;
    setSearchingNotices(true);
    setNoticeError("");
    setNoticeResults([]);
    setShowAllNotices(false);
    setNoticeQuery(normalized);
    setNoticeStatus(`“${normalized}” 관련 공지를 찾고 있습니다.`);
    try {
      const results = await api.searchNotices(normalized, controller.signal);
      setNoticeResults(results);
      setNoticeStatus(`“${normalized}” 검색 결과 ${results.length}건`);
    } catch (cause) {
      if (!controller.signal.aborted) {
        setNoticeError(cause instanceof Error ? cause.message : "공지 검색에 실패했습니다.");
        setNoticeStatus("검색을 완료하지 못했습니다.");
      }
    } finally {
      if (!controller.signal.aborted) setSearchingNotices(false);
    }
  };

  const analytics: Analytics | undefined = dashboard?.analytics;
  const quality: QualityReport | undefined = dashboard?.quality;
  const etlRuns: EtlRun[] = dashboard?.etlRuns ?? [];
  const healthStatus = loading ? "loading" : dashboard?.health.status === "ok" ? "ok" : "error";
  const latestRun = etlRuns[0];
  const rankedRoutes = rankMode === "fastest" ? analytics?.fastest_routes : analytics?.slowest_routes;

  return (
    <div className="app-shell">
      <header className="site-header">
        <div className="header-main">
          <a className="brand-lockup" href="#overview" aria-label="TAYO 대시보드 처음으로">
            <span className="brand-mark"><BusFront size={19} strokeWidth={2.2} /></span>
            <span className="brand-copy">
              <strong>{APP_CONFIG.name}</strong>
              <span>{APP_CONFIG.district} 버스 데이터 허브</span>
            </span>
          </a>
          <div className="header-actions">
            <StatusIndicator status={healthStatus} />
            <span className="header-divider" />
            <span className="updated-at" title={lastUpdated?.toLocaleString("ko-KR")}>
              {lastUpdated ? `업데이트 ${formatDateTime(lastUpdated.toISOString())}` : "업데이트 대기 중"}
            </span>
            <button
              className="icon-button refresh-button"
              type="button"
              onClick={() => void loadDashboard()}
              disabled={refreshing}
              aria-label={refreshing ? "데이터 새로고침 중" : "대시보드 데이터 새로고침"}
              title="데이터 새로고침"
            >
              <RefreshCw size={16} className={refreshing ? "spin" : ""} />
              <span>{refreshing ? "동기화 중" : "새로고침"}</span>
            </button>
            <ThemeButton theme={theme} onToggle={changeTheme} />
            <a className="docs-button" href="/docs" target="_blank" rel="noopener noreferrer">
              API <ExternalLink size={13} />
            </a>
          </div>
        </div>
        <nav className="section-nav" aria-label="대시보드 메뉴">
          {controlRoom ? (
            <a href="#overview"><ChevronRight className="control-nav-back-icon" size={14} /> 대시보드로 돌아가기</a>
          ) : APP_CONFIG.navItems.map((item) => (
            <a key={item.href} href={item.href}>{item.label}</a>
          ))}
        </nav>
      </header>

      <main className="dashboard-main">
        {controlRoom ? (
          <ControlRoom
            data={dashboard}
            loading={loading}
            refreshing={refreshing}
            loadError={loadError}
            lastUpdated={lastUpdated}
            onRefresh={() => void loadDashboard()}
            onOpenRoute={setSelectedRoute}
          />
        ) : (
          <>
        <section id="overview" className="hero-panel">
          <div className="hero-copy">
            <span className="hero-kicker"><Activity size={14} /> SEOUL · GANGSEO · DATA HUB</span>
            <h1>강서구 버스 운영,<br className="hero-mobile-break" /> <span>한눈에.</span></h1>
            <p>노선 현황부터 데이터 품질, 교통 공지까지. 강서구를 지나는 버스 데이터를 한 곳에서 살펴보세요.</p>
          </div>
          <a className="hero-summary" href="#control-room" aria-label="통합 데이터 관제실 열기">
            <span className="hero-summary-icon"><Database size={18} /></span>
            <div><strong>통합 데이터 관제</strong><span>노선 · 이력 · 공지</span></div>
            <ChevronRight className="hero-chevron" size={17} />
          </a>
        </section>

        {loadError && (
          <div className="page-alert" role="alert">
            <CircleAlert size={18} />
            <span>대시보드 데이터를 불러오지 못했습니다. {loadError}</span>
            <button type="button" onClick={() => void loadDashboard()}>다시 시도</button>
          </div>
        )}

        <section className="kpi-grid" aria-label="핵심 지표">
          <KpiCard
            label="강서구 경유 노선"
            value={loading && !analytics ? "—" : formatNumber(analytics?.total_routes)}
            detail={`SCD2 이력 ${formatNumber(analytics?.total_history_rows)}건`}
            icon={<RouteIcon size={18} />}
            tone="blue"
          />
          <KpiCard
            label="강서구 경유 정류소"
            value={loading && !analytics ? "—" : formatNumber(analytics?.total_gangseo_stops)}
            detail={`${APP_CONFIG.routeScopeLabel} 기준 고유 정류소`}
            icon={<TrainFront size={18} />}
            tone="teal"
          />
          <KpiCard
            label="평균 배차간격"
            value={analytics?.avg_term_minutes == null ? "—" : `${analytics.avg_term_minutes}분`}
            detail={`pgvector 공지 ${formatNumber(analytics?.total_notices)}건 인덱싱`}
            icon={<Clock3 size={18} />}
            tone="green"
          />
          <KpiCard
            label="데이터 품질"
            value={quality?.overall_status ?? "—"}
            detail={quality ? `${quality.total_checks - quality.failed_checks}/${quality.total_checks}개 검사 통과` : "검사 결과 확인 중"}
            icon={quality?.overall_status === "PASS" ? <ShieldCheck size={18} /> : <CircleAlert size={18} />}
            tone={quality?.overall_status === "FAIL" ? "rose" : "amber"}
          />
        </section>

        <Panel id="notices" className="notice-panel">
          <SectionTitle
            eyebrow="SEMANTIC SEARCH"
            title="교통 공지 검색"
            description="질문으로 찾고 싶은 운행 공지를 검색하세요."
            action={
              <button type="button" className="text-button" onClick={() => void resetNotices()}>
                전체 공지 보기 <ChevronRight size={15} />
              </button>
            }
          />
          <form
            className="search-form"
            onSubmit={(event) => {
              event.preventDefault();
              void searchNotices();
            }}
          >
            <div className="search-field">
              <Search size={18} />
              <input
                type="search"
                value={noticeQuery}
                onChange={(event) => setNoticeQuery(event.target.value)}
                placeholder="예: 마곡역 공사 때문에 우회하는 버스 있어?"
                aria-label="교통 공지 자연어 검색"
              />
              {noticeQuery && (
                <button type="button" className="clear-search" onClick={() => setNoticeQuery("")} aria-label="검색어 지우기">
                  <X size={15} />
                </button>
              )}
            </div>
            <button className="primary-button" type="submit" disabled={searchingNotices}>
              {searchingNotices ? <LoaderCircle className="spin" size={16} /> : <Search size={16} />}
              {searchingNotices ? "검색 중" : "공지 검색"}
            </button>
          </form>
          <div className="sample-queries">
            <span>추천 검색</span>
            {APP_CONFIG.sampleQueries.map((sample) => (
              <button key={sample.label} type="button" onClick={() => void searchNotices(sample.query)}>
                {sample.label}
              </button>
            ))}
          </div>
          <div className="results-heading">
            <p role="status" aria-live="polite">{noticeStatus}</p>
            {searchingNotices && <LoaderCircle className="spin" size={15} />}
          </div>
          {noticeError && <p className="inline-error"><CircleAlert size={16} /> {noticeError}</p>}
          {noticeResults.length ? (
            <div className="notice-grid">
              {noticeResults.map((notice) => (
                <NoticeCard key={notice.notice_id} notice={notice} onOpenRoute={openRoute} />
              ))}
            </div>
          ) : (
            <EmptyState
              icon={<FileSearch size={21} />}
              title={searchingNotices ? "공지를 찾는 중입니다." : showAllNotices ? "등록된 공지가 없습니다." : "검색 결과가 없습니다."}
              description={searchingNotices ? undefined : "다른 검색어로 다시 시도해 보세요."}
            />
          )}
        </Panel>

        <section id="insights" className="insights-section" ref={insightsRef}>
          <SectionTitle
            eyebrow="ROUTE INSIGHTS"
            title="운행 인사이트"
            description="노선 유형과 주요 정류소, 배차 현황을 살펴보세요."
          />
          <div className="insights-grid">
            {chartsReady ? (
              <Suspense fallback={<RouteInsightsFallback />}>
                <InsightsCharts analytics={analytics} />
              </Suspense>
            ) : <RouteInsightsFallback />}
            <Panel className="rank-panel">
              <div className="panel-heading rank-heading">
                <div><h3>배차간격 랭킹</h3><p>노선을 선택하면 상세 이력을 확인할 수 있습니다.</p></div>
                <div className="segmented-control" role="group" aria-label="배차간격 순위">
                  <button type="button" className={rankMode === "fastest" ? "selected" : ""} onClick={() => setRankMode("fastest")}>짧은 순</button>
                  <button type="button" className={rankMode === "slowest" ? "selected" : ""} onClick={() => setRankMode("slowest")}>긴 순</button>
                </div>
              </div>
              <div className="rank-list">
                {rankedRoutes?.map((route, index) => (
                  <button type="button" className="rank-row" key={route.route_name} onClick={() => openRoute(route.route_name)}>
                    <span className="rank-index">{String(index + 1).padStart(2, "0")}</span>
                    <span className="rank-route">
                      <span><strong>{route.route_name}</strong><RouteBadge type={route.route_type_name} /></span>
                      <small>{route.start_station} ↔ {route.end_station}</small>
                    </span>
                    <span className="rank-term">{route.term_minutes}<small>분</small></span>
                    <ChevronRight size={15} className="rank-chevron" />
                  </button>
                ))}
                {!rankedRoutes?.length && <div className="rank-empty"><EmptyState icon={<Clock3 size={20} />} title="배차 정보가 없습니다." /></div>}
              </div>
            </Panel>
            <Panel className="corp-panel">
              <div className="panel-heading">
                <div><h3>운수사별 운영 노선</h3><p>강서구 노선 기준 상위 운수사</p></div>
              </div>
              <div className="corp-list">
                {analytics?.corp_summary.map((corp, index) => (
                  <div className="corp-row" key={corp.corp_name}>
                    <div className="corp-row-top">
                      <span><i className={`corp-dot corp-dot-${index % 4}`} />{corp.corp_name}</span>
                      <strong>{corp.route_count}<small>개</small></strong>
                    </div>
                    <div className="corp-track"><i style={{ width: `${Math.max(8, (corp.route_count / Math.max(...analytics.corp_summary.map((item) => item.route_count), 1)) * 100)}%` }} /></div>
                    <p>평균 배차 {corp.avg_term_minutes ?? "—"}분</p>
                  </div>
                ))}
                {!analytics?.corp_summary.length && <EmptyState icon={<BusFront size={20} />} title="운수사 정보가 없습니다." />}
              </div>
            </Panel>
          </div>
        </section>

        <Panel id="routes" className="routes-panel">
          <SectionTitle
            eyebrow="ROUTE DIRECTORY"
            title="강서구 노선 탐색"
            description="노선의 변경 이력과 강서구 경유 정류소를 조회할 수 있습니다."
            action={<span className="route-count"><strong>{filteredRoutes.length}</strong> / {routes.length}개 노선</span>}
          />
          <div className="route-toolbar">
            <div className="route-filters" role="group" aria-label="노선 유형">
              {APP_CONFIG.routeTypes.map((item) => (
                <button
                  type="button"
                  key={item.value}
                  className={routeType === item.value ? "filter-chip active" : "filter-chip"}
                  aria-pressed={routeType === item.value}
                  onClick={() => setRouteType(item.value)}
                >
                  {item.label}
                </button>
              ))}
            </div>
            <label className="route-search">
              <Search size={16} />
              <input
                type="search"
                value={routeSearch}
                onChange={(event) => setRouteSearch(event.target.value)}
                placeholder="노선, 기점, 종점, 운수사 검색"
                aria-label="노선 검색"
              />
              {routeSearch && <button type="button" onClick={() => setRouteSearch("")} aria-label="검색어 지우기"><X size={14} /></button>}
            </label>
          </div>
          <div className="route-table-wrap">
            <table className="route-table">
              <thead><tr>
                <th>노선</th><th>유형</th><th>운행 구간</th><th>배차</th><th>첫차 · 막차</th><th>운수사</th><th>버전</th>
              </tr></thead>
              <tbody>
                {filteredRoutes.map((route) => <RouteRow key={route.route_id} route={route} onOpen={openRoute} />)}
              </tbody>
            </table>
            {!filteredRoutes.length && (
              <EmptyState
                icon={<Search size={20} />}
                title={loading ? "노선을 불러오는 중입니다." : "조건에 맞는 노선이 없습니다."}
                description={!loading ? "검색어나 노선 유형 필터를 변경해 보세요." : undefined}
              />
            )}
          </div>
        </Panel>

        <section id="quality" className="quality-grid">
          <Panel className="quality-panel">
            <SectionTitle
              eyebrow="DATA QUALITY"
              title="데이터 품질 관제"
              description="7개 정합성 검사를 실시간으로 확인합니다."
              action={
                quality && (
                  <span className={`quality-overall ${quality.overall_status === "PASS" ? "pass" : "fail"}`}>
                    {quality.overall_status === "PASS" ? <Check size={14} /> : <CircleAlert size={14} />}
                    {quality.overall_status}
                  </span>
                )
              }
            />
            <div className="quality-list">
              {quality?.checks.map((check) => (
                <article className="quality-row" key={check.check_name}>
                  <span className={`quality-status-dot ${check.status === "PASS" ? "pass" : "fail"}`} />
                  <div className="quality-copy">
                    <div><strong>{check.check_name}</strong><span className={`severity ${check.severity === "CRITICAL" ? "critical" : ""}`}>{check.severity}</span></div>
                    <p>{check.description}</p>
                  </div>
                  <span className={`check-result ${check.status === "PASS" ? "pass" : "fail"}`}>
                    {check.status === "PASS" ? "정상" : `${check.failed_count}건`}
                  </span>
                </article>
              ))}
              {!quality && <EmptyState icon={<ShieldCheck size={20} />} title="품질 검사 결과가 없습니다." />}
            </div>
          </Panel>
          <Panel className="etl-panel">
            <SectionTitle
              eyebrow="PIPELINE ACTIVITY"
              title="최근 ETL 실행"
              description={latestRun ? `최근 실행 ${formatDateTime(latestRun.finished_at)}` : "배치 실행 이력"}
            />
            <div className="etl-list">
              {etlRuns.map((run) => (
                <EtlRunCard key={run.run_id} run={run} />
              ))}
              {!etlRuns.length && <EmptyState icon={<Activity size={20} />} title="실행 이력이 없습니다." />}
            </div>
          </Panel>
        </section>
          </>
        )}
      </main>

      <footer className="site-footer">
        <a className="footer-brand" href="#overview"><span className="brand-mark small"><BusFront size={14} /></span>TAYO</a>
        <span>서울시 강서구 버스 데이터 플랫폼</span>
        <span className="footer-stack">FastAPI · React · PostgreSQL</span>
      </footer>

      {selectedRoute && <RouteDialog routeName={selectedRoute} onClose={() => setSelectedRoute(null)} />}
    </div>
  );
}

function EtlRunCard({ run }: { run: EtlRun }) {
  const success = run.status === "SUCCESS";
  return (
    <article className="etl-run">
      <div className="etl-run-head">
        <span className={`etl-status-mark ${success ? "success" : "failed"}`}>{success ? <Check size={12} /> : <CircleAlert size={12} />}</span>
        <strong>실행 #{run.run_id}</strong>
        <span className={`etl-status ${success ? "success" : "failed"}`}>{run.status}</span>
        <time>{formatDateTime(run.finished_at)}</time>
        <ChevronDown size={14} className="etl-chevron" />
      </div>
      <div className="etl-metrics">
        <span>수집 <strong>{formatNumber(run.fetched_count)}</strong></span>
        <span>신규 <strong>{formatNumber(run.inserted_count)}</strong></span>
        <span>변경 <strong>{formatNumber(run.updated_count)}</strong></span>
        <span>유지 <strong>{formatNumber(run.unchanged_count)}</strong></span>
      </div>
      {run.error_message && <p className="etl-error">{run.error_message}</p>}
    </article>
  );
}

export default App;
