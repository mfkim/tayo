import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { APP_CONFIG } from "./config";
import type { Analytics } from "./types";
import { formatNumber, getRouteColor } from "./utils";

export default function InsightsCharts({ analytics }: { analytics?: Analytics }) {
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
          <div><h3>주요 환승 정류소</h3><p>강서구에서 가장 많은 노선이 지나는 TOP 10</p></div>
          <span className="chart-unit">경유 노선 수</span>
        </div>
        {analytics?.top_gangseo_hubs.length ? (
          <div className="chart-wrap hub-chart">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={analytics.top_gangseo_hubs}
                layout="vertical"
                margin={{ top: 4, right: 12, bottom: 0, left: 8 }}
                barCategoryGap={9}
              >
                <CartesianGrid horizontal={false} stroke="var(--chart-grid)" />
                <XAxis type="number" allowDecimals={false} axisLine={false} tickLine={false} tick={{ fill: "var(--text-muted)", fontSize: 11 }} />
                <YAxis type="category" dataKey="station_name" width={90} axisLine={false} tickLine={false} tick={{ fill: "var(--text-secondary)", fontSize: 11 }} />
                <Tooltip
                  formatter={(value) => [`${value}개 노선`, "경유"]}
                  contentStyle={{ background: "var(--surface-raised)", borderColor: "var(--line)", borderRadius: 10 }}
                  labelStyle={{ color: "var(--text-primary)" }}
                />
                <Bar dataKey="route_count" fill={APP_CONFIG.colors.blue} radius={[0, 5, 5, 0]} maxBarSize={17} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        ) : <div className="chart-empty">정류소 통계가 없습니다.</div>}
      </section>
    </>
  );
}
