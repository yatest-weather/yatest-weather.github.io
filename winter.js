(() => {
  "use strict";

  const DAY_MS = 24 * 60 * 60 * 1000;
  const SVG = "http://www.w3.org/2000/svg";
  const STATION = "yeongam.weather.defaultStationId.v1";
  const STATIONS = "yeongam.weather.winter.defaultStations.v1";
  const METRICS = {
    mean: ["평균기온", "Mean"],
    max: ["최고기온", "Max"],
    min: ["최저기온", "Min"],
    frost: ["영하 지속시간", "BelowZeroMinutes"],
  };
  const STATUS = {"not-installed": "설치 전", "installation-day": "설치일 제외", partial: "부분 자료", missing: "자료 없음"};
  const fmt = new Intl.NumberFormat("ko-KR", {minimumFractionDigits: 1, maximumFractionDigits: 1});
  const whole = new Intl.NumberFormat("ko-KR");
  const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));

  function stamp(day) {
    if (typeof day !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return NaN;
    const value = Date.parse(`${day}T00:00:00Z`);
    return Number.isFinite(value) && new Date(value).toISOString().slice(0, 10) === day ? value : NaN;
  }
  const iso = date => new Date(date).toISOString().slice(0, 10);
  const avg = values => values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
  const rounded = value => Math.abs(value) < .05 ? 0 : value;
  const number = value => Number.isFinite(value) ? fmt.format(rounded(value)) : "—";
  const signed = value => Number.isFinite(value) ? `${rounded(value) > 0 ? "+" : ""}${number(value)}` : "—";
  const duration = (value, sign = false) => {
    if (!Number.isFinite(value)) return "—";
    if (value && Math.abs(value) < .05) return `${value < 0 ? "−" : sign ? "+" : ""}<0.1`;
    return sign ? signed(value) : number(value);
  };
  const hours = minutes => Number.isFinite(minutes) ? duration(minutes / 60) : "—";
  const quantity = (value, unit, sign = false) => Number.isFinite(value)
    ? (unit === "시간" ? `${duration(value, sign)} 시간` : `${sign ? signed(value) : number(value)}℃`) : "—";

  function defaultRange(start, end) {
    return {start: iso(Math.max(stamp(start), stamp(end) - 6 * DAY_MS)), end};
  }

  function preferredStations(storage, all) {
    try {
      let group;
      try { group = JSON.parse(storage?.getItem(STATIONS) ?? "null"); } catch { /* Ignore an invalid older group. */ }
      if (Array.isArray(group) && group.length && group.every(id => all.includes(id))) return [...new Set(group)];
      const station = storage?.getItem(STATION);
      if (all.includes(station)) return [station];
    } catch { /* The dashboard still works in browsers that block storage. */ }
    return all.slice();
  }

  function storeStations(storage, selected) {
    if (!storage || !selected.length) return false;
    try {
      if (selected.length === 1) {
        storage.setItem(STATION, selected[0]);
        storage.removeItem(STATIONS);
      } else {
        storage.setItem(STATIONS, JSON.stringify(selected));
      }
      return true;
    } catch {
      return false;
    }
  }

  function aggregate(data, {selected, start, end, resolution, metric}) {
    const byStation = resolution === "hour" ? data.hourlyByStation : data.dailyByStation;
    const indexes = new Map(selected.map(id => [id, new Map((byStation[id] ?? []).map(row => [row.date, row]))]));
    const stats = new Map();
    const rows = [];
    const [, suffix] = METRICS[metric];
    for (let cursor = stamp(start); cursor <= stamp(end); cursor += DAY_MS) {
      const day = iso(cursor);
      const count = resolution === "hour" ? 24 : 1;
      for (let hour = 0; hour < count; hour++) {
        const date = count === 1 ? day : `${day} ${String(hour).padStart(2, "0")}:00`;
        const out = [], inside = [], outFrost = [], inFrost = [];
        const statuses = new Set();
        for (const [id, lookup] of indexes) {
          const row = lookup.get(date);
          const a = row?.[`outdoor${suffix}`], b = row?.[`inside${suffix}`];
          const f = row?.outdoorBelowZeroMinutes, g = row?.insideBelowZeroMinutes;
          if (row?.status !== "complete" || ![a, b, f, g, row?.pairedMinutes].every(Number.isFinite)) {
            statuses.add(row?.status ?? "missing");
            continue;
          }
          out.push(metric === "frost" ? a / 60 : a);
          inside.push(metric === "frost" ? b / 60 : b);
          outFrost.push(f);
          inFrost.push(g);
          const totals = stats.get(id) ?? {out: [], in: [], outFrost: 0, inFrost: 0, coverage: 0};
          totals.out.push(a);
          totals.in.push(b);
          totals.outFrost += f;
          totals.inFrost += g;
          totals.coverage += row.pairedMinutes;
          stats.set(id, totals);
        }
        const outdoor = avg(out), interior = avg(inside);
        rows.push({date, outdoor, interior, delta: out.length ? interior - outdoor : null,
          outFrost: avg(outFrost), inFrost: avg(inFrost), count: out.length,
          missing: [...statuses].map(status => STATUS[status] ?? STATUS.missing).join(" · ")});
      }
    }
    const times = [...stats.values()];
    const reduce = values => metric === "max" ? Math.max(...values)
      : metric === "min" ? Math.min(...values) : avg(values);
    const outFrost = avg(times.map(row => row.outFrost));
    const inFrost = avg(times.map(row => row.inFrost));
    const outdoor = metric === "frost" ? (outFrost === null ? null : outFrost / 60) : avg(times.map(row => reduce(row.out)));
    const interior = metric === "frost" ? (inFrost === null ? null : inFrost / 60) : avg(times.map(row => reduce(row.in)));
    return {rows, summary: {outdoor, interior, delta: outdoor === null ? null : interior - outdoor, outFrost, inFrost,
      comparable: times.length, coverage: avg(times.map(row => row.coverage)),
      totalMinutes: (Math.round((stamp(end) - stamp(start)) / DAY_MS) + 1) * 1440}};
  }

  function zoomRange(view, total, ratio, direction) {
    if (total < 2) return {first: 0, last: Math.max(0, total - 1)};
    const current = view.last - view.first + 1;
    const width = direction < 0 ? Math.max(2, Math.min(current - 1, Math.round(current * .77)))
      : Math.min(total, Math.max(current + 1, Math.ceil(current / .77)));
    const first = clamp(Math.round(view.first + clamp(ratio, 0, 1) * (current - width)), 0, total - width);
    return {first, last: first + width - 1};
  }

  if (typeof module === "object" && module.exports) {
    module.exports = {defaultRange, preferredStations, storeStations, aggregate, zoomRange};
  }
  if (typeof document === "undefined" || typeof window === "undefined") return;
  const dashboard = document.getElementById("winter-dashboard");
  if (!dashboard) return;
  const el = id => document.getElementById(`winter-${id}`);
  const text = (id, value) => { if (el(id)) el(id).textContent = value; };
  const getStorage = () => { try { return window.localStorage; } catch { return null; } };
  const svgElement = (name, attrs = {}, content = null) => {
    const element = document.createElementNS(SVG, name);
    for (const [key, value] of Object.entries(attrs)) element.setAttribute(key, value);
    if (content !== null) element.textContent = content;
    return element;
  };
  const shortDate = day => `${Number(day.slice(5, 7))}.${Number(day.slice(8, 10))}`;
  const longDate = day => day.slice(0, 10).replaceAll("-", ".") + (day.length > 10 ? day.slice(10) : "");

  for (const media of dashboard.querySelectorAll(".winter-card-media")) {
    const image = media.querySelector("img");
    let scale = 1;
    const zoom = (next, x = media.clientWidth / 2, y = media.clientHeight / 2) => {
      const last = scale;
      scale = clamp(next, 1, 4);
      if (scale === last) return;
      const left = media.scrollLeft, top = media.scrollTop;
      media.dataset.zoomed = String(scale > 1);
      image.style.width = scale > 1 ? `${scale * 100}%` : "";
      media.scrollLeft = Math.max(0, (left + x) * scale / last - x);
      media.scrollTop = Math.max(0, (top + y) * scale / last - y);
    };
    media.addEventListener("wheel", event => {
      if (!event.ctrlKey || !event.deltaY) return;
      event.preventDefault();
      const box = media.getBoundingClientRect();
      zoom(scale * (event.deltaY < 0 ? 1.24 : 1 / 1.24), event.clientX - box.left, event.clientY - box.top);
    }, {passive: false});
    media.addEventListener("keydown", event => {
      if (!["+", "=", "-", "0"].includes(event.key)) return;
      event.preventDefault();
      zoom(event.key === "0" ? 1 : scale * (event.key === "-" ? 1 / 1.24 : 1.24));
    });
  }

  const data = window.YeongamWinterObservations;
  const chart = el("chart"), svg = el("svg"), tooltip = el("tooltip");
  if (data?.source !== "sta-winter-paired" || !Number.isFinite(stamp(data.startDate))
      || !Number.isFinite(stamp(data.referenceDate)) || data.startDate > data.referenceDate
      || !Array.isArray(data.stations) || !data.stations.length || !data.dailyByStation || !data.hourlyByStation) {
    text("reference", "비교 자료를 아직 불러오지 못했습니다.");
    for (const control of el("controls").elements) control.disabled = true;
    svg.append(svgElement("text", {x: 450, y: 160, "text-anchor": "middle", class: "winter-chart-missing"}, "표시할 비교 자료가 없습니다."));
    return;
  }

  const ids = data.stations.map(site => site.id);
  const initial = defaultRange(data.startDate, data.referenceDate);
  const inputStart = el("start"), inputEnd = el("end");
  for (const input of [inputStart, inputEnd]) { input.min = data.startDate; input.max = data.referenceDate; }
  inputStart.value = initial.start;
  inputEnd.value = initial.end;
  text("reference", `${longDate(data.referenceDate)}까지 게시된 관측자료 · 결측 또는 부직포 설치 전 자료는 비교에서 제외합니다.`);
  const referenceDate = document.getElementById("reference-date");
  if (referenceDate) referenceDate.textContent = longDate(data.referenceDate);
  const snapshotTime = document.getElementById("snapshot-time");
  if (snapshotTime?.parentElement) snapshotTime.parentElement.hidden = true;
  const state = {
    selected: preferredStations(getStorage(), ids), start: initial.start, end: initial.end,
    resolution: "day", metric: "mean", rows: [], chartView: {first: 0, last: 0}, active: null,
    width: 0, layout: null, page: 0,
  };
  const checks = new Map();
  for (const site of data.stations) {
    const label = document.createElement("label");
    const check = document.createElement("input");
    const name = document.createElement("span");
    check.type = "checkbox";
    check.value = site.id;
    check.checked = state.selected.includes(site.id);
    name.textContent = `${site.area} ${site.name}`;
    label.append(check, name);
    el("stations").append(label);
    checks.set(site.id, check);
    check.addEventListener("change", () => {
      state.selected = ids.filter(id => checks.get(id).checked);
      refresh();
    });
    const item = document.createElement("li");
    item.textContent = `${site.area} ${site.name} · ${longDate(site.installedDate)}${site.installationStatus === "estimated" ? " (추정)" : ""}`;
    el("installation-list").append(item);
  }

  function setError(message = "") {
    text("error", message);
    el("error").hidden = !message;
  }

  function updateWindow() {
    state.chartView = {first: 0, last: Math.max(0, state.rows.length - 1)};
    state.active = null;
    state.page = 0;
    tooltip.hidden = true;
    text("point", "");
  }

  function applyDate() {
    const start = inputStart.value, end = inputEnd.value;
    if (!Number.isFinite(stamp(start)) || !Number.isFinite(stamp(end)) || start > end) {
      setError("올바른 시작일과 종료일을 선택하세요.");
      return false;
    }
    if (start < data.startDate || end > data.referenceDate) {
      setError(`게시된 기간(${longDate(data.startDate)} ~ ${longDate(data.referenceDate)}) 안에서 선택하세요.`);
      return false;
    }
    state.start = start;
    state.end = end;
    setError();
    refresh();
    return true;
  }

  el("controls").addEventListener("submit", event => { event.preventDefault(); applyDate(); });
  el("recent").addEventListener("click", () => {
    inputStart.value = initial.start;
    inputEnd.value = initial.end;
    applyDate();
  });
  el("all").addEventListener("click", () => {
    for (const input of checks.values()) input.checked = true;
    state.selected = ids.slice();
    refresh();
  });
  el("save").addEventListener("click", () => {
    const stored = storeStations(getStorage(), state.selected);
    text("preference", stored
      ? (state.selected.length === 1 ? "기본 지역으로 저장했습니다. 첫 화면에도 적용됩니다."
        : "이 페이지의 기본 관측지 조합으로 저장했습니다.")
      : "이 브라우저에서 기본 지역을 저장할 수 없습니다.");
    el("preference").dataset.tone = stored ? "ok" : "error";
  });
  el("resolution").addEventListener("change", event => {
    if (!["day", "hour"].includes(event.target?.value)) return;
    state.resolution = event.target.value;
    refresh();
  });
  el("metric").addEventListener("change", event => {
    if (!Object.hasOwn(METRICS, event.target?.value)) return;
    state.metric = event.target.value;
    refresh();
  });

  function refresh() {
    const {rows, summary} = aggregate(data, state);
    state.rows = rows;
    updateWindow();
    const {selected, start, end, metric, resolution} = state;
    const unit = metric === "frost" ? "시간" : "℃";
    const [label] = METRICS[metric];
    text("period-title", `${longDate(start)} ~ ${longDate(end)} · ${label}`);
    text("coverage", `비교 가능 관측지 ${summary.comparable}/${selected.length}곳 · 전체 ${ids.length}곳`);
    text("out-metric-label", `외기 ${label}`);
    text("in-metric-label", `부직포 내 ${label}`);
    text("delta-label", metric === "frost" ? "영하 지속시간 차이" : "외기 대비 온도차");
    text("out-stat", quantity(summary.outdoor, unit));
    text("in-stat", quantity(summary.interior, unit));
    text("delta-stat", quantity(summary.delta, unit, true));
    el("delta-stat").dataset.negative = String(summary.delta < 0);
    text("frost-out", quantity(summary.outFrost === null ? null : summary.outFrost / 60, "시간"));
    text("frost-in", quantity(summary.inFrost === null ? null : summary.inFrost / 60, "시간"));
    text("frost-coverage", `지점당 확인 ${hours(summary.coverage)} / ${whole.format(summary.totalMinutes / 60)}시간`);
    text("table-title", resolution === "hour" ? "시간별 비교표" : "날짜별 비교표");
    text("date-col", resolution === "hour" ? "날짜·시간" : "날짜");
    text("out-col", `외기 (${unit})`);
    text("in-col", `부직포 내 (${unit})`);
    text("delta-col", `차이 (${unit})`);
    el("freeze-legend").hidden = metric === "frost";
    el("save").disabled = !selected.length;
    renderChart();
    renderTable();
  }

  function axisStep(span) {
    const rough = span / 5;
    const magnitude = 10 ** Math.floor(Math.log10(rough || 1));
    return ([1, 2, 2.5, 5, 10].find(step => step * magnitude >= rough) ?? 10) * magnitude;
  }

  function renderChart() {
    const {first, last} = state.chartView;
    const visible = state.rows.slice(first, last + 1);
    const width = Math.max(280, Math.round(chart.clientWidth || 850));
    const height = width < 520 ? 235 : 310;
    const left = 49, right = width - 13, top = 22, bottom = height - 40;
    const frost = state.metric === "frost";
    const values = visible.flatMap(row => row.count ? [row.outdoor, row.interior] : []);
    const min = Math.min(0, ...values), max = Math.max(0, ...values);
    const step = axisStep(Math.max(max - min, frost ? 1 : 2));
    const low = Math.floor(min / step) * step;
    const high = Math.max(low + step, Math.ceil(max / step) * step);
    const x = index => visible.length <= 1 ? (left + right) / 2 : left + (index - first) * (right - left) / (visible.length - 1);
    const y = value => bottom - (value - low) / (high - low) * (bottom - top);
    state.width = width;
    state.layout = {width, height, left, right, top, bottom, x, y};
    svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
    const fragment = document.createDocumentFragment();
    fragment.append(svgElement("title", {id: "winter-svg-title"}, `외기와 부직포 내부 ${METRICS[state.metric][0]} 비교`));
    const line = (x1, y1, x2, y2, className) => svgElement("line", {x1, y1, x2, y2, class: className});
    const label = (x, y, content, anchor = "start") => svgElement("text", {x, y, "text-anchor": anchor, class: "winter-chart-axis"}, content);
    fragment.append(label(5, 12, frost ? "시간" : "℃"));
    const ticks = Math.round((high - low) / step);
    for (let index = 0; index <= ticks; index++) {
      const value = low + index * step, py = y(value);
      fragment.append(line(left, py, right, py, !frost && Math.abs(value) < 1e-8 ? "winter-chart-freeze" : "winter-chart-grid"),
        label(left - 7, py + 4, Number.isInteger(value) ? String(value) : value.toFixed(1), "end"));
    }
    fragment.append(line(left, top, left, bottom, "winter-chart-axis-line"));
    const xTicks = Math.min(visible.length, Math.max(2, Math.floor((right - left) / (state.resolution === "hour" ? 91 : 62))));
    for (let i = 0; i < xTicks; i++) {
      const position = xTicks === 1 ? 0 : Math.round(i * (visible.length - 1) / (xTicks - 1));
      const row = visible[position], px = x(first + position);
      const anchor = xTicks === 1 ? "middle" : i === 0 ? "start" : i === xTicks - 1 ? "end" : "middle";
      fragment.append(line(px, bottom, px, bottom + 4, "winter-chart-axis-line"),
        label(px, bottom + 21, shortDate(row.date) + (state.resolution === "hour" ? row.date.slice(10) : ""), anchor));
    }
    const polygons = {warmer: "", cooler: ""};
    const pathPoint = (px, py) => `${px.toFixed(2)},${py.toFixed(2)}`;
    const section = (a, b, warm) => {
      polygons[warm ? "warmer" : "cooler"] += `M${pathPoint(a.x, a.a)} L${pathPoint(b.x, b.a)} L${pathPoint(b.x, b.b)} L${pathPoint(a.x, a.b)} Z `;
    };
    for (let index = 1; index < visible.length; index++) {
      const leftRow = visible[index - 1], rightRow = visible[index];
      if (!leftRow.count || !rightRow.count) continue;
      const a = {x: x(first + index - 1), a: y(leftRow.outdoor), b: y(leftRow.interior)};
      const b = {x: x(first + index), a: y(rightRow.outdoor), b: y(rightRow.interior)};
      if (leftRow.delta * rightRow.delta < 0) {
        const ratio = leftRow.delta / (leftRow.delta - rightRow.delta);
        const p = {x: a.x + (b.x - a.x) * ratio, a: a.a + (b.a - a.a) * ratio};
        p.b = p.a;
        section(a, p, leftRow.delta > 0);
        section(p, b, rightRow.delta > 0);
      } else {
        section(a, b, leftRow.delta + rightRow.delta >= 0);
      }
    }
    for (const [key, d] of Object.entries(polygons)) if (d) fragment.append(svgElement("path", {d, class: `winter-chart-fill-${key}`}));
    const addSeries = (key, suffix) => {
      let drawing = false, d = "";
      for (const [index, row] of visible.entries()) {
        if (!row.count) { drawing = false; continue; }
        const px = x(first + index), py = y(row[key]);
        d += `${drawing ? "L" : "M"}${pathPoint(px, py)} `;
        drawing = true;
        if (visible.length <= 31 || (!visible[index - 1]?.count && !visible[index + 1]?.count)) {
          fragment.append(svgElement("circle", {cx: px, cy: py, r: 2.65, class: `winter-chart-mark-${suffix}`}));
        }
      }
      if (d) fragment.append(svgElement("path", {d, class: `winter-chart-${suffix}`}));
    };
    addSeries("outdoor", "out");
    addSeries("interior", "in");
    if (!values.length) {
      const message = state.selected.length ? "이 기간에 비교할 관측자료가 없습니다." : "비교할 관측지를 선택하세요.";
      fragment.append(svgElement("text", {x: (left + right) / 2, y: (top + bottom) / 2, "text-anchor": "middle",
        class: "winter-chart-missing"}, message));
    }
    fragment.append(svgElement("g", {id: "winter-cursor", "aria-hidden": "true"}));
    svg.replaceChildren(fragment);
    el("zoom-reset").disabled = first === 0 && last === state.rows.length - 1;
    text("zoom-range", el("zoom-reset").disabled ? "Ctrl + 휠로 확대·축소"
      : `${longDate(visible[0].date)} ~ ${longDate(visible.at(-1).date)}`);
    if (state.active !== null && state.active >= first && state.active <= last) inspectPoint(state.active, false);
  }

  function inspectPoint(index, showTooltip = true) {
    const {first, last} = state.chartView;
    if (!state.layout || !state.rows.length) return;
    const actual = clamp(index, first, last);
    const row = state.rows[actual];
    const {x, y, top, bottom, width} = state.layout;
    state.active = actual;
    const marker = document.getElementById("winter-cursor");
    const px = x(actual);
    const points = [svgElement("line", {x1: px, x2: px, y1: top, y2: bottom, class: "winter-chart-cursor"})];
    if (row.count) {
      points.push(svgElement("circle", {cx: px, cy: y(row.outdoor), r: 4, class: "winter-chart-mark-out"}),
        svgElement("circle", {cx: px, cy: y(row.interior), r: 4, class: "winter-chart-mark-in"}));
    }
    marker?.replaceChildren(...points);
    const unit = state.metric === "frost" ? "시간" : "℃";
    const details = row.count
      ? `외기 ${quantity(row.outdoor, unit)} · 내부 ${quantity(row.interior, unit)} · 차이 ${quantity(row.delta, unit, true)} · ${row.count}/${state.selected.length}곳`
      : (state.selected.length ? row.missing || "비교 자료 없음" : "선택 관측지 없음");
    const message = `${longDate(row.date)} · ${details}`;
    if (el("point").textContent !== message) text("point", message);
    if (!showTooltip) return;
    const date = document.createElement("strong"), body = document.createElement("span");
    date.textContent = longDate(row.date);
    body.textContent = details;
    tooltip.replaceChildren(date, body);
    tooltip.hidden = false;
    const scaledX = px * chart.clientWidth / width;
    tooltip.style.left = `${clamp(scaledX + 8, 4, Math.max(4, chart.clientWidth - tooltip.offsetWidth - 4))}px`;
    tooltip.style.top = "6px";
  }

  function positionRatio(event) {
    const {width, left, right} = state.layout;
    const rect = svg.getBoundingClientRect();
    const px = (event.clientX - rect.left) * width / Math.max(1, rect.width);
    return clamp((px - left) / (right - left), 0, 1);
  }
  chart.addEventListener("pointermove", event => {
    if (!state.layout || !state.rows.length || event.pointerType === "touch") return;
    const {first, last} = state.chartView;
    inspectPoint(first + Math.round(positionRatio(event) * (last - first)));
  });
  chart.addEventListener("pointerup", event => {
    if (!state.layout || !state.rows.length || event.pointerType !== "touch") return;
    const {first, last} = state.chartView;
    inspectPoint(first + Math.round(positionRatio(event) * (last - first)));
  });
  chart.addEventListener("pointerleave", () => { tooltip.hidden = true; });
  const zoomChart = (ratio, direction) => {
    state.chartView = zoomRange(state.chartView, state.rows.length, ratio, direction);
    tooltip.hidden = true;
    renderChart();
  };
  chart.addEventListener("wheel", event => {
    if (!event.ctrlKey || !event.deltaY || !state.layout || !state.rows.length) return;
    event.preventDefault();
    zoomChart(positionRatio(event), event.deltaY);
  }, {passive: false});
  chart.addEventListener("keydown", event => {
    if (!["ArrowLeft", "ArrowRight", "Home", "End", "+", "=", "-", "0", "Escape"].includes(event.key)) return;
    event.preventDefault();
    const {first, last} = state.chartView;
    if (event.key === "Escape") { tooltip.hidden = true; return; }
    if (event.key === "0") { resetZoom(); return; }
    if (["+", "=", "-"].includes(event.key)) { zoomChart(.5, event.key === "-" ? 1 : -1); return; }
    inspectPoint(event.key === "Home" ? first : event.key === "End" ? last
      : state.active === null ? first : state.active + (event.key === "ArrowLeft" ? -1 : 1), false);
  });
  function resetZoom() {
    state.chartView = {first: 0, last: Math.max(0, state.rows.length - 1)};
    tooltip.hidden = true;
    renderChart();
  }
  el("zoom-reset").addEventListener("click", resetZoom);

  function renderTable() {
    const pageSize = 24;
    const pages = Math.max(1, Math.ceil(state.rows.length / pageSize));
    const start = state.page * pageSize;
    const fragment = document.createDocumentFragment();
    for (const item of state.rows.slice(start, start + pageSize)) {
      const row = document.createElement("tr");
      const format = state.metric === "frost" ? duration : (value, sign) => sign ? signed(value) : number(value);
      const values = [longDate(item.date), format(item.outdoor), format(item.interior), format(item.delta, true),
        hours(item.outFrost), hours(item.inFrost), `${item.count}/${state.selected.length}곳${item.count ? "" : ` · ${state.selected.length ? item.missing || "자료 없음" : "선택 없음"}`}`];
      for (const [index, value] of values.entries()) {
        const cell = document.createElement(index === 0 ? "th" : "td");
        if (index === 0) cell.scope = "row";
        cell.textContent = value;
        if (value === "—") cell.dataset.empty = "true";
        row.append(cell);
      }
      fragment.append(row);
    }
    el("table-body").replaceChildren(fragment);
    el("table-nav").hidden = pages <= 1;
    el("page-prev").disabled = state.page === 0;
    el("page-next").disabled = state.page === pages - 1;
    text("table-summary", `${state.page + 1} / ${pages}쪽`);
  }
  el("page-prev").addEventListener("click", () => { state.page = Math.max(0, state.page - 1); renderTable(); });
  el("page-next").addEventListener("click", () => { state.page = Math.min(Math.ceil(state.rows.length / 24) - 1, state.page + 1); renderTable(); });
  if (typeof ResizeObserver === "function") {
    const watchSize = new ResizeObserver(() => {
      if (Math.max(280, Math.round(chart.clientWidth || 850)) !== state.width) {
        tooltip.hidden = true;
        renderChart();
      }
    });
    watchSize.observe(chart);
  }
  refresh();
})();
