import {
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
} from "recharts";
import type { Analytics } from "./types";
import { formatNumber, getRouteColor } from "./utils";

export default function InsightsCharts({ analytics }: { analytics?: Analytics }) {
  const hubs = analytics?.top_gangseo_hubs ?? [];
  const maxHubRouteCount = Math.max(...hubs.map((hub) => hub.route_count), 1);

  return (
    <>
      <section className="panel chart-panel route-type-panel">
        <div className="panel-heading">
          <div><h3>노선 유형별 분포</h3><p>유형별 운행 노선 및 평균 배차</p></div>
        </div>
        {analytics?.by_route_type.length ? (
          <div className="type-chart-content">
            <div className="chart-wrap donut-wrap">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={analytics.by_route_type}
                    dataKey="route_count"
                    nameKey="route_type_name"
                    innerRadius="65%"
                    outerRadius="91%"
                    paddingAngle={4}
                    stroke="none"
                  >
                    {analytics.by_route_type.map((item) => (
                      <Cell key={item.route_type_name} fill={getRouteColor(item.route_type_name)} />
                    ))}
                  </Pie>
                  <Tooltip
                    formatter={(value) => [`${value}개`, "노선 수"]}
                    contentStyle={{ background: "var(--surface-raised)", borderColor: "var(--line)", borderRadius: 10 }}
                    labelStyle={{ color: "var(--text-primary)" }}
                  />
                </PieChart>
              </ResponsiveContainer>
              <div className="donut-center">
                <strong>{formatNumber(analytics.total_routes)}</strong><span>전체 노선</span>
              </div>
            </div>
            <div className="type-legend">
              {analytics.by_route_type.map((item) => (
                <div className="type-legend-row" key={item.route_type_name}>
                  <span className="legend-name">
                    <i style={{ background: getRouteColor(item.route_type_name) }} />
                    {item.route_type_name}<b>{item.route_count}</b>
                  </span>
                  <span>평균 {item.avg_term_minutes ?? "—"}분</span>
                </div>
              ))}
            </div>
          </div>
        ) : <div className="chart-empty">노선 통계가 없습니다.</div>}
      </section>

      <section className="panel chart-panel hub-panel">
        <div className="panel-heading">
          <div><h3>주요 환승 정류소</h3><p>방향별 정류소 ID를 역명 기준으로 통합한 노선 TOP 10</p></div>
          <span className="chart-unit">경유 노선 수</span>
        </div>
        {hubs.length ? (
          <ol className="hub-chart-list" aria-label="노선이 많이 지나는 정류소 순위">
            {hubs.map((hub, index) => (
              <li className="hub-chart-row" key={hub.ars_id}>
                <span className="hub-chart-rank">{String(index + 1).padStart(2, "0")}</span>
                <span className="hub-chart-name" title={`${hub.station_name} · 통합 정류소 번호 ${hub.ars_ids.join(", ")}`}>
                  {hub.station_name}
                </span>
                <span className="hub-chart-track" aria-hidden="true">
                  <i
                    className="hub-chart-bar"
                    style={{ width: `${(hub.route_count / maxHubRouteCount) * 100}%` }}
                  />
                </span>
                <strong className="hub-chart-value">{formatNumber(hub.route_count)}</strong>
              </li>
            ))}
          </ol>
        ) : <div className="chart-empty">정류소 통계가 없습니다.</div>}
      </section>
    </>
  );
}
