import { LoaderCircle } from "lucide-react";

export default function RouteInsightsFallback() {
  return (
    <>
      <div className="panel chart-panel chart-skeleton">
        <div className="panel-heading"><div><h3>노선 유형별 분포</h3><p>유형별 운행 노선 및 평균 배차</p></div></div>
        <div className="chart-placeholder"><LoaderCircle className="spin" size={20} /> 차트를 불러오는 중입니다.</div>
      </div>
      <div className="panel chart-panel chart-skeleton">
        <div className="panel-heading"><div><h3>주요 환승 정류소</h3><p>강서구에서 가장 많은 노선이 지나는 TOP 10</p></div></div>
        <div className="chart-placeholder"><LoaderCircle className="spin" size={20} /> 차트를 불러오는 중입니다.</div>
      </div>
    </>
  );
}
