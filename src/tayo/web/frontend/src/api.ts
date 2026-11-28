import { APP_CONFIG } from "./config";
import type {
  Analytics,
  EtlRun,
  Notice,
  QualityReport,
  Route,
  RouteHistory,
  RouteStation,
} from "./types";

async function requestJson<T>(url: string, signal?: AbortSignal): Promise<T> {
  const response = await fetch(url, { signal });
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    const detail = typeof body?.detail === "string" ? body.detail : response.statusText;
    throw new Error(`${response.status}: ${detail}`);
  }
  return response.json() as Promise<T>;
}

export const api = {
  health: (signal?: AbortSignal) => requestJson<{ status: string; database: string }>("/health", signal),
  analytics: (signal?: AbortSignal) => requestJson<Analytics>("/analytics/summary", signal),
  routes: (signal?: AbortSignal) => requestJson<Route[]>("/routes", signal),
  quality: (signal?: AbortSignal) => requestJson<QualityReport>("/quality", signal),
  etlRuns: (signal?: AbortSignal) =>
    requestJson<EtlRun[]>(`/etl/runs?limit=${APP_CONFIG.etlRunLimit}`, signal),
  notices: (limit: number = APP_CONFIG.noticeLimit, signal?: AbortSignal) =>
    requestJson<Notice[]>(`/notices?limit=${limit}`, signal),
  searchNotices: (query: string, signal?: AbortSignal) =>
    requestJson<Notice[]>(
      `/notices/search?q=${encodeURIComponent(query)}&limit=${APP_CONFIG.searchResultLimit}`,
      signal,
    ),
  routeHistory: (routeName: string, signal?: AbortSignal) =>
    requestJson<RouteHistory[]>(`/routes/${encodeURIComponent(routeName)}/history`, signal),
  routeStations: (routeName: string, signal?: AbortSignal) =>
    requestJson<RouteStation[]>(
      `/routes/${encodeURIComponent(routeName)}/stations?gangseo_only=true`,
      signal,
    ),
};
