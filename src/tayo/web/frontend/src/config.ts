export const APP_CONFIG = {
  name: "TAYO",
  district: "강서구",
  routeScopeLabel: "arsId 16xxx",
  themeStorageKey: "tayo-theme",
  noticeLimit: 6,
  etlRunLimit: 6,
  searchResultLimit: 6,
  navItems: [
    { href: "#overview", label: "개요" },
    { href: "#notices", label: "공지 검색" },
    { href: "#insights", label: "운행 인사이트" },
    { href: "#routes", label: "노선 탐색" },
    { href: "#quality", label: "데이터 품질" },
  ],
  routeTypes: [
    { label: "전체", value: "" },
    { label: "지선", value: "지선" },
    { label: "간선", value: "간선" },
    { label: "마을", value: "마을" },
    { label: "공항", value: "공항" },
  ],
  sampleQueries: [
    { label: "기후동행패스 환급금", query: "기후동행패스 환급금 현금으로 받을 수 있어?" },
    { label: "버스 우회·통제", query: "버스 우회 운행 도로 통제 안내" },
    { label: "심야·막차 연장", query: "심야버스 막차 연장 배차 시간" },
    { label: "정류소 변경 안내", query: "정류소 위치 변경 및 신설 안내" },
  ],
  colors: {
    blue: "#4263eb",
    green: "#15a36e",
    teal: "#0f9f9a",
    amber: "#d99118",
    red: "#e35d6a",
    purple: "#8b69d6",
    slate: "#64748b",
    routeTypes: {
      간선: "#4263eb",
      지선: "#15a36e",
      마을: "#0f9f9a",
      공항: "#d99118",
      광역: "#e35d6a",
      순환: "#8b69d6",
    },
  },
} as const;

export type Theme = "light" | "dark";

export function getInitialTheme(): Theme {
  const savedTheme = window.localStorage.getItem(APP_CONFIG.themeStorageKey);
  if (savedTheme === "light" || savedTheme === "dark") return savedTheme;
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}
