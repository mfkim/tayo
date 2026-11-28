import { APP_CONFIG } from "./config";

const numberFormatter = new Intl.NumberFormat("ko-KR");
const dateFormatter = new Intl.DateTimeFormat("ko-KR", {
  timeZone: "Asia/Seoul",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

export function formatNumber(value: number | null | undefined): string {
  return value == null ? "—" : numberFormatter.format(value);
}

export function formatDateTime(value: string | null | undefined): string {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : dateFormatter.format(date);
}

export function getExternalHttpUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:" ? url.href : null;
  } catch {
    return null;
  }
}

export function getRouteColor(typeName: string): string {
  const color = Object.entries(APP_CONFIG.colors.routeTypes).find(([name]) => name === typeName)?.[1];
  return color ?? APP_CONFIG.colors.slate;
}

export function getRouteBadgeClass(typeName: string): string {
  const classes: Record<string, string> = {
    간선: "badge-blue",
    지선: "badge-green",
    마을: "badge-teal",
    공항: "badge-amber",
    광역: "badge-rose",
    순환: "badge-violet",
  };
  return classes[typeName] ?? "badge-neutral";
}
