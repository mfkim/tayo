export interface Route {
  route_id: string;
  version: number;
  route_name: string;
  route_type_code: string;
  route_type_name: string;
  start_station: string;
  end_station: string;
  term_minutes: number | null;
  first_bus_time: string | null;
  last_bus_time: string | null;
  corp_name: string | null;
  corp_phone_masked: string | null;
  valid_from: string;
}

export interface RouteHistory extends Route {
  history_id: number;
  row_hash: string;
  valid_to: string | null;
  is_current: boolean;
}

export interface RouteStation {
  seq: number;
  ars_id: string | null;
  station_name: string;
  gps_x: number | null;
  gps_y: number | null;
  is_gangseo: boolean;
}

export interface RouteTypeStat {
  route_type_name: string;
  route_count: number;
  avg_term_minutes: number | null;
  min_term_minutes: number | null;
  max_term_minutes: number | null;
}

export interface RouteTermRank {
  route_name: string;
  route_type_name: string;
  start_station: string;
  end_station: string;
  term_minutes: number;
  corp_name: string | null;
}

export interface GangseoHub {
  ars_id: string;
  ars_ids: string[];
  station_name: string;
  route_count: number;
  route_names: string[];
}

export interface CorpStat {
  corp_name: string;
  route_count: number;
  avg_term_minutes: number | null;
}

export interface Analytics {
  total_routes: number;
  total_history_rows: number;
  total_gangseo_stops: number;
  avg_term_minutes: number | null;
  total_notices: number;
  by_route_type: RouteTypeStat[];
  fastest_routes: RouteTermRank[];
  slowest_routes: RouteTermRank[];
  top_gangseo_hubs: GangseoHub[];
  corp_summary: CorpStat[];
}

export interface QualityCheck {
  check_name: string;
  severity: string;
  status: "PASS" | "FAIL";
  failed_count: number;
  description: string;
}

export interface QualityReport {
  overall_status: "PASS" | "FAIL";
  total_checks: number;
  failed_checks: number;
  checks: QualityCheck[];
}

export interface EtlRun {
  run_id: number;
  started_at: string;
  finished_at: string;
  status: string;
  fetched_count: number;
  inserted_count: number;
  updated_count: number;
  unchanged_count: number;
  error_message: string | null;
}

export interface Notice {
  notice_id: number;
  notice_key: string;
  route_name: string | null;
  category: string;
  title: string;
  content: string;
  published_at: string;
  embedding_model: string;
  source_name: string | null;
  source_url: string | null;
  similarity?: number;
}

export interface DashboardData {
  health: { status: string; database: string };
  analytics: Analytics;
  routes: Route[];
  quality: QualityReport;
  etlRuns: EtlRun[];
  notices: Notice[];
}
