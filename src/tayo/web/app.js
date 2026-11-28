const ROUTE_TYPE_STYLE = {
    간선: {bg: "#2563EB", badge: "bg-blue-100 text-blue-700"},
    지선: {bg: "#16A34A", badge: "bg-green-100 text-green-700"},
    마을: {bg: "#0D9488", badge: "bg-teal-100 text-teal-700"},
    공항: {bg: "#D97706", badge: "bg-amber-100 text-amber-700"},
    광역: {bg: "#DC2626", badge: "bg-red-100 text-red-700"},
    순환: {bg: "#CA8A04", badge: "bg-yellow-100 text-yellow-700"},
};

const state = {
    analytics: null,
    routes: [],
    selectedRouteType: "",
    searchKeyword: "",
    termRankMode: "fastest",
    routeTypeChart: null,
    hubStopsChart: null,
    modalData: {
        routeName: null,
        history: [],
        stations: [],
        activeTab: "history",
    },
};

function escapeHtml(value) {
    if (value === null || value === undefined) return "";
    return String(value)
        .replaceAll("&", "&amp;")
        .replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;")
        .replaceAll('"', "&quot;")
        .replaceAll("'", "&#39;");
}

function getTypeStyle(typeName) {
    return ROUTE_TYPE_STYLE[typeName] || {bg: "#64748B", badge: "bg-slate-100 text-slate-700"};
}

function formatKstDateTime(isoString) {
    if (!isoString) return "-";
    const d = new Date(isoString);
    return new Intl.DateTimeFormat("ko-KR", {
        timeZone: "Asia/Seoul",
        year: "2-digit",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
    }).format(d);
}

async function fetchJson(url) {
    const res = await fetch(url);
    if (!res.ok) {
        throw new Error(`HTTP ${res.status}: ${url}`);
    }
    return res.json();
}

async function loadAllData() {
    const refreshBtn = document.getElementById("refreshBtn");
    refreshBtn.disabled = true;
    refreshBtn.textContent = "불러오는 중...";

    try {
        const [health, analytics, routes, quality, etlRuns, notices] = await Promise.all([
            fetchJson("/health"),
            fetchJson("/analytics/summary"),
            fetchJson("/routes"),
            fetchJson("/quality"),
            fetchJson("/etl/runs?limit=6"),
            fetchJson("/notices?limit=6"),
        ]);

        state.analytics = analytics;
        state.routes = routes;

        renderHealth(health);
        renderKpis(analytics, quality, etlRuns);
        renderRouteTypeChart(analytics.by_route_type);
        renderHubStopsChart(analytics.top_gangseo_hubs);
        renderTermRankings();
        renderCorpSummary(analytics.corp_summary);
        renderRoutesList();
        renderQualityReport(quality);
        renderEtlRuns(etlRuns);
        renderNotices(notices, "최신 등록 공지사항 (상위 6건) — 상단 검색창에 질문을 입력해 pgvector 유사도 검색을 실행해 보세요.");
    } catch (err) {
        console.error(err);
        const badge = document.getElementById("healthBadge");
        badge.className = "inline-flex items-center gap-1.5 rounded-full bg-red-100 px-2.5 py-1 text-xs font-semibold text-red-700";
        badge.innerHTML = `<span class="h-2 w-2 rounded-full bg-red-500"></span>연결 오류`;
    } finally {
        refreshBtn.disabled = false;
        refreshBtn.textContent = "새로고침";
    }
}

function renderHealth(health) {
    const badge = document.getElementById("healthBadge");
    if (health.status === "ok") {
        badge.className = "inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-700";
        badge.innerHTML = `<span class="h-2 w-2 rounded-full bg-emerald-500"></span>DB 정상`;
    }
}

function renderKpis(analytics, quality, etlRuns) {
    document.getElementById("kpiRoutes").textContent = analytics.total_routes;
    document.getElementById("kpiHistorySub").textContent = `SCD2 이력 레코드 총 ${analytics.total_history_rows}건`;
    document.getElementById("kpiStops").textContent = analytics.total_gangseo_stops;
    document.getElementById("kpiAvgTerm").textContent = analytics.avg_term_minutes ?? "-";
    document.getElementById("kpiNoticeSub").textContent = `pgvector 공지 ${analytics.total_notices}건 인덱싱`;

    const qStatusEl = document.getElementById("kpiQualityStatus");
    const passed = quality.total_checks - quality.failed_checks;
    qStatusEl.textContent = quality.overall_status;
    qStatusEl.className =
        quality.overall_status === "PASS"
            ? "rounded-lg bg-emerald-100 px-2.5 py-1 text-lg font-extrabold text-emerald-700"
            : "rounded-lg bg-red-100 px-2.5 py-1 text-lg font-extrabold text-red-700";
    document.getElementById("kpiQualityRatio").textContent = `${passed}/${quality.total_checks} 통과`;

    const latest = etlRuns[0];
    document.getElementById("kpiEtlSub").textContent = latest
        ? `최근 ETL: ${latest.status} (${formatKstDateTime(latest.finished_at)})`
        : "최근 ETL 이력 없음";
}

function renderRouteTypeChart(items) {
    const ctx = document.getElementById("routeTypeChart");
    if (state.routeTypeChart) state.routeTypeChart.destroy();

    const labels = items.map((i) => i.route_type_name);
    const counts = items.map((i) => i.route_count);
    const colors = items.map((i) => getTypeStyle(i.route_type_name).bg);

    state.routeTypeChart = new Chart(ctx, {
        type: "doughnut",
        data: {
            labels,
            datasets: [
                {
                    data: counts,
                    backgroundColor: colors,
                    borderWidth: 2,
                    borderColor: "#FFFFFF",
                },
            ],
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            cutout: "62%",
            plugins: {
                legend: {display: false},
            },
        },
    });

    const listEl = document.getElementById("routeTypeSummaryList");
    listEl.innerHTML = items
        .map((item) => {
            const style = getTypeStyle(item.route_type_name);
            return `
        <div class="flex items-center justify-between rounded-xl bg-slate-50 px-3 py-2">
          <div class="flex items-center gap-2">
            <span class="h-2.5 w-2.5 rounded-full" style="background:${style.bg}"></span>
            <span class="font-bold text-slate-800">${escapeHtml(item.route_type_name)}</span>
            <span class="text-slate-500">${item.route_count}개</span>
          </div>
          <span class="font-semibold text-slate-700">평균 ${item.avg_term_minutes ?? "-"}분</span>
        </div>
      `;
        })
        .join("");
}

function renderHubStopsChart(hubs) {
    const ctx = document.getElementById("hubStopsChart");
    if (state.hubStopsChart) state.hubStopsChart.destroy();

    const labels = hubs.map((h) => `${h.station_name} (${h.ars_id})`);
    const counts = hubs.map((h) => h.route_count);

    state.hubStopsChart = new Chart(ctx, {
        type: "bar",
        data: {
            labels,
            datasets: [
                {
                    label: "경유 노선 수",
                    data: counts,
                    backgroundColor: "#2563EB",
                    borderRadius: 6,
                    barThickness: 16,
                },
            ],
        },
        options: {
            indexAxis: "y",
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
                legend: {display: false},
                tooltip: {
                    callbacks: {
                        afterLabel: (context) => {
                            const hub = hubs[context.dataIndex];
                            const preview = hub.route_names.slice(0, 8).join(", ");
                            const extra = hub.route_names.length > 8 ? ` 외 ${hub.route_names.length - 8}개` : "";
                            return `경유: ${preview}${extra}`;
                        },
                    },
                },
            },
            scales: {
                x: {
                    beginAtZero: true,
                    ticks: {precision: 0, font: {size: 11}},
                    grid: {color: "#F1F5F9"},
                },
                y: {
                    ticks: {font: {size: 11}},
                    grid: {display: false},
                },
            },
        },
    });
}

function renderTermRankings() {
    if (!state.analytics) return;
    const items =
        state.termRankMode === "fastest"
            ? state.analytics.fastest_routes
            : state.analytics.slowest_routes;

    const container = document.getElementById("termRankList");
    container.innerHTML = items
        .map((r, idx) => {
            const style = getTypeStyle(r.route_type_name);
            return `
        <button type="button" data-open-route="${escapeHtml(r.route_name)}"
                class="flex items-center justify-between rounded-xl border border-slate-100 bg-slate-50/70 px-3 py-2.5 text-left transition hover:border-blue-200 hover:bg-blue-50/50">
          <div class="min-w-0 pr-2">
            <div class="flex items-center gap-1.5">
              <span class="text-[11px] font-bold text-slate-400">#${idx + 1}</span>
              <span class="text-sm font-extrabold text-slate-900">${escapeHtml(r.route_name)}</span>
              <span class="rounded-full px-2 py-0.5 text-[10px] font-bold ${style.badge}">${escapeHtml(r.route_type_name)}</span>
            </div>
            <p class="mt-0.5 truncate text-[11px] text-slate-500">${escapeHtml(r.start_station)} ↔ ${escapeHtml(r.end_station)}</p>
          </div>
          <span class="shrink-0 rounded-lg bg-white px-2.5 py-1 text-xs font-extrabold text-slate-800 shadow-xs">
            ${r.term_minutes}분
          </span>
        </button>
      `;
        })
        .join("");
}

function renderCorpSummary(corps) {
    const maxCount = Math.max(...corps.map((c) => c.route_count), 1);
    const el = document.getElementById("corpSummaryList");
    el.innerHTML = corps
        .map((corp) => {
            const pct = Math.round((corp.route_count / maxCount) * 100);
            return `
        <div>
          <div class="flex items-center justify-between text-xs">
            <span class="font-semibold text-slate-800">${escapeHtml(corp.corp_name)}</span>
            <span class="text-slate-500"><strong class="text-slate-800">${corp.route_count}개</strong> · 평균 ${corp.avg_term_minutes ?? "-"}분</span>
          </div>
          <div class="mt-1 h-2 w-full overflow-hidden rounded-full bg-slate-100">
            <div class="h-full rounded-full bg-slate-800" style="width:${pct}%"></div>
          </div>
        </div>
      `;
        })
        .join("");
}

function renderRoutesList() {
    const kw = state.searchKeyword.trim().toLowerCase();
    const filtered = state.routes.filter((r) => {
        if (state.selectedRouteType && r.route_type_name !== state.selectedRouteType) {
            return false;
        }
        if (!kw) return true;
        return [r.route_name, r.start_station, r.end_station, r.corp_name]
            .filter(Boolean)
            .some((v) => v.toLowerCase().includes(kw));
    });

    document.getElementById("routeCountLabel").textContent = `표시 중인 노선: ${filtered.length} / ${state.routes.length}개`;

    const cardContainer = document.getElementById("routesCardContainer");
    const tbody = document.getElementById("routesTableBody");

    if (filtered.length === 0) {
        const emptyHtml = `<div class="py-8 text-center text-xs text-slate-400">검색 조건에 일치하는 노선이 없습니다.</div>`;
        cardContainer.innerHTML = emptyHtml;
        tbody.innerHTML = `<tr><td colspan="7">${emptyHtml}</td></tr>`;
        return;
    }

    // 모바일 카드 렌더링
    cardContainer.innerHTML = filtered
        .map((r) => {
            const style = getTypeStyle(r.route_type_name);
            return `
        <button type="button" data-open-route="${escapeHtml(r.route_name)}"
                class="w-full rounded-xl border border-slate-200/80 bg-white p-3.5 text-left shadow-xs transition active:scale-[0.99]">
          <div class="flex items-center justify-between">
            <div class="flex items-center gap-2">
              <span class="text-base font-extrabold text-slate-900">${escapeHtml(r.route_name)}</span>
              <span class="rounded-full px-2 py-0.5 text-[11px] font-bold ${style.badge}">${escapeHtml(r.route_type_name)}</span>
              ${r.version > 1 ? `<span class="rounded-full bg-purple-100 px-2 py-0.5 text-[10px] font-bold text-purple-700">v${r.version} 변경이력</span>` : ""}
            </div>
            <span class="text-xs font-bold text-blue-600">${r.term_minutes ?? "-"}분 간격</span>
          </div>
          <p class="mt-1.5 text-xs font-medium text-slate-700">${escapeHtml(r.start_station)} ↔ ${escapeHtml(r.end_station)}</p>
          <div class="mt-2 flex items-center justify-between text-[11px] text-slate-400">
            <span>첫차 ${escapeHtml(r.first_bus_time || "-")} · 막차 ${escapeHtml(r.last_bus_time || "-")}</span>
            <span>${escapeHtml(r.corp_name || "-")}</span>
          </div>
        </button>
      `;
        })
        .join("");

    // 데스크톱 테이블 렌더링
    tbody.innerHTML = filtered
        .map((r) => {
            const style = getTypeStyle(r.route_type_name);
            return `
        <tr data-open-route="${escapeHtml(r.route_name)}" class="cursor-pointer transition hover:bg-blue-50/50">
          <td class="py-3 pr-3 font-extrabold text-slate-900">${escapeHtml(r.route_name)}</td>
          <td class="px-3 py-3">
            <span class="rounded-full px-2.5 py-0.5 text-[11px] font-bold ${style.badge}">${escapeHtml(r.route_type_name)}</span>
          </td>
          <td class="px-3 py-3 text-slate-700">${escapeHtml(r.start_station)} ↔ ${escapeHtml(r.end_station)}</td>
          <td class="px-3 py-3 font-bold text-slate-800">${r.term_minutes ?? "-"}분</td>
          <td class="px-3 py-3 text-slate-600">${escapeHtml(r.first_bus_time || "-")} ~ ${escapeHtml(r.last_bus_time || "-")}</td>
          <td class="px-3 py-3 text-slate-600">
            ${escapeHtml(r.corp_name || "-")}
            <span class="ml-1 text-[11px] text-slate-400">${escapeHtml(r.corp_phone_masked || "")}</span>
          </td>
          <td class="py-3 pl-3 text-right">
            <span class="rounded-md px-2 py-0.5 text-[11px] font-bold ${r.version > 1 ? "bg-purple-100 text-purple-700" : "bg-slate-100 text-slate-600"}">
              v${r.version}
            </span>
          </td>
        </tr>
      `;
        })
        .join("");
}

function renderQualityReport(report) {
    const badge = document.getElementById("qualityOverallBadge");
    badge.textContent = `${report.overall_status} (${report.total_checks - report.failed_checks}/${report.total_checks})`;
    badge.className =
        report.overall_status === "PASS"
            ? "rounded-full bg-emerald-100 px-3 py-1 text-xs font-bold text-emerald-700"
            : "rounded-full bg-red-100 px-3 py-1 text-xs font-bold text-red-700";

    const listEl = document.getElementById("qualityChecksList");
    listEl.innerHTML = report.checks
        .map((c) => {
            const isPass = c.status === "PASS";
            const sevClass =
                c.severity === "CRITICAL"
                    ? "bg-rose-50 text-rose-700"
                    : "bg-amber-50 text-amber-700";
            return `
        <div class="flex items-start justify-between gap-3 rounded-xl border border-slate-100 bg-slate-50/70 px-3.5 py-2.5">
          <div class="min-w-0">
            <div class="flex flex-wrap items-center gap-1.5">
              <span class="rounded px-1.5 py-0.5 text-[10px] font-bold ${sevClass}">${escapeHtml(c.severity)}</span>
              <span class="font-mono text-xs font-bold text-slate-800">${escapeHtml(c.check_name)}</span>
            </div>
            <p class="mt-1 text-[11px] text-slate-500">${escapeHtml(c.description)}</p>
          </div>
          <span class="shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-extrabold ${isPass ? "bg-emerald-100 text-emerald-700" : "bg-red-100 text-red-700"}">
            ${escapeHtml(c.status)} (${c.failed_count})
          </span>
        </div>
      `;
        })
        .join("");
}

function renderEtlRuns(runs) {
    const el = document.getElementById("etlRunsList");
    if (!runs.length) {
        el.innerHTML = `<p class="text-xs text-slate-400">실행 이력이 없습니다.</p>`;
        return;
    }

    el.innerHTML = runs
        .map((run) => {
            const ok = run.status === "SUCCESS";
            return `
        <div class="rounded-xl border border-slate-100 bg-slate-50/70 p-3 text-xs">
          <div class="flex items-center justify-between">
            <span class="font-bold text-slate-800">Run #${run.run_id}</span>
            <span class="rounded-full px-2 py-0.5 text-[10px] font-bold ${ok ? "bg-emerald-100 text-emerald-700" : "bg-red-100 text-red-700"}">
              ${escapeHtml(run.status)}
            </span>
          </div>
          <p class="mt-1 text-[11px] text-slate-400">${formatKstDateTime(run.finished_at)}</p>
          <div class="mt-2 grid grid-cols-4 gap-1.5 text-center text-[11px]">
            <div class="rounded-lg bg-white py-1"><span class="block text-slate-400">수집</span><strong class="text-slate-800">${run.fetched_count}</strong></div>
            <div class="rounded-lg bg-white py-1"><span class="block text-slate-400">신규</span><strong class="text-blue-600">${run.inserted_count}</strong></div>
            <div class="rounded-lg bg-white py-1"><span class="block text-slate-400">변경</span><strong class="text-purple-600">${run.updated_count}</strong></div>
            <div class="rounded-lg bg-white py-1"><span class="block text-slate-400">스킵</span><strong class="text-slate-600">${run.unchanged_count}</strong></div>
          </div>
        </div>
      `;
        })
        .join("");
}

function renderNotices(items, statusText) {
    document.getElementById("noticeResultStatus").textContent = statusText;
    const container = document.getElementById("noticeResults");

    if (!items.length) {
        container.innerHTML = `<p class="col-span-full py-4 text-center text-xs text-slate-400">검색 결과가 없습니다.</p>`;
        return;
    }

    container.innerHTML = items
        .map((n) => {
            const hasScore = typeof n.similarity === "number";
            const pct = hasScore ? Math.max(0, Math.min(100, Math.round(n.similarity * 100))) : null;
            return `
        <article class="flex flex-col justify-between rounded-xl border border-slate-200/80 bg-white p-4 shadow-xs">
          <div>
            <div class="flex flex-wrap items-center justify-between gap-1.5">
              <div class="flex items-center gap-1.5">
                <span class="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-bold text-slate-700">${escapeHtml(n.category)}</span>
                ${
                n.route_name
                    ? `<button type="button" data-open-route="${escapeHtml(n.route_name)}" class="rounded-md bg-blue-100 px-2 py-0.5 text-[11px] font-bold text-blue-700 hover:bg-blue-200">${escapeHtml(n.route_name)}번</button>`
                    : `<span class="rounded-md bg-slate-50 px-2 py-0.5 text-[11px] font-medium text-slate-500">서울시 교통</span>`
            }
              </div>
              ${
                hasScore
                    ? `<span class="text-[11px] font-extrabold text-blue-600">유사도 ${n.similarity.toFixed(3)}</span>`
                    : ""
            }
            </div>
            <h3 class="mt-2 text-sm font-bold leading-snug text-slate-900">${escapeHtml(n.title)}</h3>
            <p class="mt-1.5 line-clamp-3 text-xs leading-relaxed text-slate-600">${escapeHtml(n.content)}</p>
          </div>
          <div class="mt-3 border-t border-slate-100 pt-2">
            ${
                hasScore
                    ? `<div class="mb-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-100"><div class="h-full rounded-full bg-blue-600" style="width:${pct}%"></div></div>`
                    : ""
            }
            <div class="flex items-center justify-between text-[11px] text-slate-400">
              <span>${formatKstDateTime(n.published_at)}</span>
              ${
                n.source_url
                    ? `<a href="${escapeHtml(n.source_url)}" target="_blank" rel="noopener noreferrer" class="font-semibold text-blue-600 hover:underline">원문 보기 ↗</a>`
                    : `<span class="font-mono">${escapeHtml(n.embedding_model)}</span>`
            }
            </div>
          </div>
        </article>
      `;
        })
        .join("");
}

async function runNoticeSearch(query) {
    const q = query.trim();
    if (q.length < 2) return;
    document.getElementById("noticeQueryInput").value = q;
    document.getElementById("noticeResultStatus").textContent = `"${q}" 벡터 유사도 검색 중...`;

    try {
        const results = await fetchJson(`/notices/search?q=${encodeURIComponent(q)}&limit=6`);
        renderNotices(results, `"${q}"에 대한 pgvector 코사인 유사도 상위 ${results.length}건`);
    } catch (err) {
        console.error(err);
        document.getElementById("noticeResultStatus").textContent = "검색 중 오류가 발생했습니다.";
    }
}

async function openRouteModal(routeName) {
    const modal = document.getElementById("routeModal");
    modal.classList.remove("hidden");
    modal.classList.add("flex");
    document.getElementById("modalRouteTitle").textContent = `${routeName}번 노선`;
    document.getElementById("modalRouteSubtitle").textContent = "데이터를 불러오는 중...";
    document.getElementById("modalBody").innerHTML = `<p class="py-6 text-center text-slate-400">불러오는 중...</p>`;

    try {
        const [history, stations] = await Promise.all([
            fetchJson(`/routes/${encodeURIComponent(routeName)}/history`),
            fetchJson(`/routes/${encodeURIComponent(routeName)}/stations?gangseo_only=true`),
        ]);

        state.modalData = {routeName, history, stations, activeTab: "history"};
        const latest = history[0];
        const style = getTypeStyle(latest.route_type_name);

        const badge = document.getElementById("modalRouteTypeBadge");
        badge.textContent = latest.route_type_name;
        badge.className = `rounded-full px-2.5 py-0.5 text-xs font-bold ${style.badge}`;
        document.getElementById("modalRouteSubtitle").textContent =
            `${latest.start_station} ↔ ${latest.end_station} · ${latest.corp_name || "-"} (${latest.corp_phone_masked || "-"})`;

        renderModalTab();
    } catch (err) {
        console.error(err);
        document.getElementById("modalBody").innerHTML = `<p class="py-6 text-center text-red-500">노선 상세 정보를 불러오지 못했습니다.</p>`;
    }
}

function renderModalTab() {
    const tabHistoryBtn = document.getElementById("modalTabHistory");
    const tabStationsBtn = document.getElementById("modalTabStations");
    const body = document.getElementById("modalBody");
    const {history, stations, activeTab} = state.modalData;

    tabHistoryBtn.textContent = `SCD Type 2 변경 이력 (${history.length})`;
    tabStationsBtn.textContent = `강서구 경유 정류소 (${stations.length})`;

    if (activeTab === "history") {
        tabHistoryBtn.className = "border-b-2 border-blue-600 px-4 py-2.5 text-xs font-bold text-blue-600";
        tabStationsBtn.className = "border-b-2 border-transparent px-4 py-2.5 text-xs font-semibold text-slate-500 hover:text-slate-800";

        body.innerHTML = `
      <div class="space-y-3">
        ${history
            .map(
                (h) => `
          <div class="rounded-xl border ${h.is_current ? "border-emerald-200 bg-emerald-50/40" : "border-slate-200 bg-slate-50"} p-3.5">
            <div class="flex items-center justify-between">
              <div class="flex items-center gap-2">
                <span class="rounded-md bg-slate-900 px-2 py-0.5 text-[11px] font-bold text-white">v${h.version}</span>
                <span class="rounded-full px-2 py-0.5 text-[11px] font-bold ${h.is_current ? "bg-emerald-100 text-emerald-700" : "bg-slate-200 text-slate-600"}">
                  ${h.is_current ? "현재 유효 (is_current=TRUE)" : "이전 이력 (종료)"}
                </span>
              </div>
              <span class="font-mono text-[11px] text-slate-400">hash: ${escapeHtml(h.row_hash.slice(0, 12))}…</span>
            </div>
            <div class="mt-2.5 grid grid-cols-2 gap-2 text-xs sm:grid-cols-3">
              <div><span class="text-slate-400">배차간격:</span> <strong class="text-slate-900">${h.term_minutes ?? "-"}분</strong></div>
              <div><span class="text-slate-400">첫차:</span> <strong class="text-slate-900">${escapeHtml(h.first_bus_time || "-")}</strong></div>
              <div><span class="text-slate-400">막차:</span> <strong class="text-slate-900">${escapeHtml(h.last_bus_time || "-")}</strong></div>
            </div>
            <div class="mt-2 text-[11px] text-slate-500">
              유효기간: ${formatKstDateTime(h.valid_from)} ~ ${h.valid_to ? formatKstDateTime(h.valid_to) : "현재"}
            </div>
          </div>
        `
            )
            .join("")}
      </div>
    `;
    } else {
        tabStationsBtn.className = "border-b-2 border-blue-600 px-4 py-2.5 text-xs font-bold text-blue-600";
        tabHistoryBtn.className = "border-b-2 border-transparent px-4 py-2.5 text-xs font-semibold text-slate-500 hover:text-slate-800";

        if (!stations.length) {
            body.innerHTML = `<p class="py-6 text-center text-slate-400">저장된 강서구 정류소 정보가 없습니다.</p>`;
            return;
        }

        body.innerHTML = `
      <div class="space-y-1.5">
        ${stations
            .map(
                (st) => `
          <div class="flex items-center justify-between rounded-lg border border-slate-100 bg-slate-50/70 px-3 py-2">
            <div class="flex items-center gap-2.5">
              <span class="w-8 text-right font-mono text-[11px] font-bold text-slate-400">#${st.seq}</span>
              <span class="font-semibold text-slate-800">${escapeHtml(st.station_name)}</span>
            </div>
            <span class="rounded bg-blue-50 px-2 py-0.5 font-mono text-[11px] font-bold text-blue-700">${escapeHtml(st.ars_id || "-")}</span>
          </div>
        `
            )
            .join("")}
      </div>
    `;
    }
}

function closeRouteModal() {
    const modal = document.getElementById("routeModal");
    modal.classList.add("hidden");
    modal.classList.remove("flex");
}

function bindEvents() {
    document.getElementById("refreshBtn").addEventListener("click", loadAllData);

    document.getElementById("noticeSearchForm").addEventListener("submit", (e) => {
        e.preventDefault();
        runNoticeSearch(document.getElementById("noticeQueryInput").value);
    });

    document.querySelectorAll(".sample-query-chip").forEach((btn) => {
        btn.addEventListener("click", () => runNoticeSearch(btn.dataset.sampleQuery));
    });

    document.getElementById("resetNoticeBtn").addEventListener("click", async () => {
        document.getElementById("noticeQueryInput").value = "";
        const notices = await fetchJson("/notices?limit=12");
        renderNotices(notices, `전체 공지사항 (${notices.length}건)`);
    });

    document.getElementById("tabFastestBtn").addEventListener("click", () => {
        state.termRankMode = "fastest";
        document.getElementById("tabFastestBtn").className = "rounded-md bg-white px-3 py-1 text-slate-900 shadow-sm";
        document.getElementById("tabSlowestBtn").className = "rounded-md px-3 py-1 text-slate-500 hover:text-slate-900";
        renderTermRankings();
    });

    document.getElementById("tabSlowestBtn").addEventListener("click", () => {
        state.termRankMode = "slowest";
        document.getElementById("tabSlowestBtn").className = "rounded-md bg-white px-3 py-1 text-slate-900 shadow-sm";
        document.getElementById("tabFastestBtn").className = "rounded-md px-3 py-1 text-slate-500 hover:text-slate-900";
        renderTermRankings();
    });

    document.getElementById("routeFilterInput").addEventListener("input", (e) => {
        state.searchKeyword = e.target.value;
        renderRoutesList();
    });

    document.querySelectorAll(".route-type-pill").forEach((btn) => {
        btn.addEventListener("click", () => {
            state.selectedRouteType = btn.dataset.routeType || "";
            document.querySelectorAll(".route-type-pill").forEach((el) => {
                el.className = "route-type-pill shrink-0 rounded-full bg-slate-100 px-3.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-200";
            });
            btn.className = "route-type-pill shrink-0 rounded-full bg-slate-900 px-3.5 py-1.5 text-xs font-semibold text-white";
            renderRoutesList();
        });
    });

    // 노선 클릭 위임 (테이블, 모바일 카드, 배차 랭킹, 공지 노선 배지 모두 지원)
    document.addEventListener("click", (e) => {
        const target = e.target.closest("[data-open-route]");
        if (target) {
            openRouteModal(target.dataset.openRoute);
        }
    });

    document.getElementById("closeModalBtn").addEventListener("click", closeRouteModal);
    document.getElementById("routeModal").addEventListener("click", (e) => {
        if (e.target.id === "routeModal") closeRouteModal();
    });
    document.addEventListener("keydown", (e) => {
        if (e.key === "Escape") closeRouteModal();
    });

    document.getElementById("modalTabHistory").addEventListener("click", () => {
        state.modalData.activeTab = "history";
        renderModalTab();
    });
    document.getElementById("modalTabStations").addEventListener("click", () => {
        state.modalData.activeTab = "stations";
        renderModalTab();
    });
}

document.addEventListener("DOMContentLoaded", () => {
    bindEvents();
    loadAllData();
});