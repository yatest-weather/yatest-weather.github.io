"use strict";

const metrics = [
  {key: "temperatureMean", name: "평균기온", unit: "℃", nonnegative: false},
  {key: "temperatureMax", name: "최고기온", unit: "℃", nonnegative: false},
  {key: "temperatureMin", name: "최저기온", unit: "℃", nonnegative: false},
  {key: "humidityMean", name: "평균습도", unit: "%", nonnegative: true},
  {key: "rainTotal", name: "누적강수량", unit: "mm", nonnegative: true},
  {key: "solarTotal", name: "누적일사량", unit: "MJ/㎡", nonnegative: true},
];
const hourlyMetrics = [
  metrics[0], metrics[3],
  {key: "rainCumulative", name: "당일 누적강수량", unit: "mm", nonnegative: true},
  {key: "solarCumulative", name: "당일 누적일사량", unit: "MJ/㎡", nonnegative: true},
];
const statusNames = {
  complete: "수신 완료",
  partial: "부분 수신",
  missing: "자료 없음",
};
const updateNames = {
  disabled: "꺼짐",
  running: "자료 확인 중",
  current: "최신 자료",
  updated: "저장 완료",
  limited: "호출 한도 도달",
  checked: "확인 완료",
  unavailable: "사용할 수 없음",
  error: "확인 실패",
};
const elements = Object.fromEntries([
  "request-status", "reference-date", "snapshot-time", "area-filter", "network-filter",
  "update-notice", "update-state", "update-message",
  "station-count", "observation-map", "map-empty", "map-source", "station-table-body",
  "map-zoom-controls", "map-zoom-in", "map-zoom-out", "map-zoom-reset", "map-zoom-level", "map-detail-level",
  "selected-title", "selected-status", "selected-context", "selected-temp", "selected-rain",
  "selected-solar", "selected-humidity", "selected-delta", "selected-coverage",
  "table-date", "chart-context", "metric-select", "chart-source", "chart-resolution",
  "chart-resolution-label", "chart-note", "weekly-title",
  "weather-chart", "chart-empty", "chart-container", "chart-values",
  "representative-title", "representative-context", "representative-values", "representative-temp",
  "representative-rain", "representative-solar", "representative-humidity", "representative-humidity-note",
  "representative-delta", "representative-details", "representative-source", "representative-update", "reference-legend",
  "ri-form", "ri-query", "ri-results", "ri-status", "ri-clear",
  "station-picker", "station-picker-trigger", "station-picker-list", "station-picker-selected", "station-picker-all",
  "station-picker-clear", "station-picker-count", "station-picker-default", "station-picker-apply",
  "detail-station-select",
  "day-detail", "day-detail-title", "day-detail-context", "day-detail-empty", "day-detail-table", "day-detail-body", "day-detail-back",
  "selected-station-default-save", "selected-station-default-status",
].map(id => [id, document.getElementById(id)]));
const numberFormat = new Intl.NumberFormat("ko-KR", {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});
const countFormat = new Intl.NumberFormat("ko-KR");
const timeFormat = new Intl.DateTimeFormat("ko-KR", {
  timeZone: "Asia/Seoul",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});
const SVG = "http://www.w3.org/2000/svg";
const DEOKJIN_CALENDAR_ID = "rda-526821A001";
const DEFAULT_STATION_KEY = "yeongam.weather.defaultStationId.v1";
const published = document.documentElement?.dataset?.portalMode === "published";
const publicPage = published ? document.documentElement.dataset.publicPage : "";
const publicQuery = publicPage ? new URLSearchParams(window.location.search) : null;
const state = {
  stations: [],
  visible: [],
  selectedId: null,
  stationSignature: null,
  reference: null,
  referenceSignature: null,
  chartSource: null,
  updateState: null,
  referenceUpdateState: null,
  pollErrors: 0,
  lookupFailed: false,
  searchedVillage: null,
  villageSelection: false,
  // null uses separate view defaults; an empty Set explicitly clears both views.
  analysisStationIds: null,
  // undefined means the picker is showing the applied selection, not a draft.
  draftStationIds: undefined,
  archiveDate: null,
};
const map = window.YEONGAM_MAP;
const mapContext = window.YEONGAM_MAP_CONTEXT;
const overviewBox = map?.overviewViewBox ?? map?.viewBox;
const mapBounds = typeof overviewBox === "string" ? overviewBox.trim().split(/[ ,]+/).map(Number) : [];
const hasMapGeometry = mapBounds.length === 4 && mapBounds.every(finite) && mapBounds[2] > 0 && mapBounds[3] > 0
  && Array.isArray(map?.paths) && map.paths.length > 0;
const mapView = {zoom: 1, x: .5, y: .5};
const MAP_ZOOM_STEP = 1.25;
const MAP_MAX_ZOOM = 4;
const MAP_RI_DETAIL_ZOOM = 1.9;
const villages = Array.isArray(window.YEONGAM_RI) ? window.YEONGAM_RI : [];
const villageBoundaries = Array.isArray(window.YEONGAM_RI_BOUNDARIES) ? window.YEONGAM_RI_BOUNDARIES : [];
const villagesByCode = new Map(villages.map(village => [String(village.code), village]));
const riHover = {code: null, layer: null};
const villageDataUnavailable = "마을 위치 자료를 불러오지 못했습니다. 포털 서버를 다시 실행한 뒤 새로고침해 주세요.";

function finite(value) {
  return typeof value === "number" && Number.isFinite(value);
}

function valueText(value) {
  if (!finite(value)) return "—";
  if (value === 0 || Math.abs(value) >= .05) return numberFormat.format(value);
  return value > 0 ? "<0.1" : ">−0.1";
}

function statusOf(row) {
  return row?.status === "complete" || row?.status === "partial" ? row.status : "missing";
}

function fullDate(iso) {
  const match = String(iso ?? "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return match ? `${match[1]}.${match[2]}.${match[3]}.` : "—";
}

function shortDate(iso) {
  const match = String(iso ?? "").match(/^\d{4}-(\d{2})-(\d{2})$/);
  return match ? `${Number(match[1])}/${Number(match[2])}` : "—";
}

function timestamp(value) {
  if (!value) return "—";
  const parsed = new Date(value);
  if (!Number.isFinite(parsed.getTime())) return "—";
  const parts = Object.fromEntries(timeFormat.formatToParts(parsed).map(part => [part.type, part.value]));
  return `${parts.year}.${parts.month}.${parts.day}. ${parts.hour}:${parts.minute}`;
}

function textElement(tag, content, cssClass) {
  const node = document.createElement(tag);
  node.textContent = content;
  if (cssClass) node.className = cssClass;
  return node;
}

function svgElement(tag, attributes = {}, content) {
  const node = document.createElementNS(SVG, tag);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, String(value));
  if (content !== undefined) node.textContent = content;
  return node;
}

function selectedStation() {
  return state.visible.find(site => site.id === state.selectedId);
}

function publicDeokjinDay(date = null) {
  const source = window.YeongamRdaOriginal;
  if (!published || source?.source !== "rda-daily-original" || !Array.isArray(source.rows)) return null;
  const row = date ? source.rows.find(day => day.date === date) : source.rows.at(-1);
  return Array.isArray(row?.cells) && row.cells.length === 9 ? row : null;
}

function showingPublicDeokjin() {
  return (state.chartSource === null || state.chartSource === "reference") && document.getElementById("selected-deokjin-default")
    ? publicDeokjinDay(publicReference()?.referenceDate) : null;
}

function hasReferenceData() {
  return Boolean(state.reference?.referenceDate || state.reference?.hourlyDate);
}

function publicReference() {
  return published && state.reference?.id === DEOKJIN_CALENDAR_ID && hasReferenceData() ? state.reference : null;
}

const rdaMetricIndex = {temperatureMean: 0, temperatureMax: 1, temperatureMin: 2, humidityMean: 3, rainTotal: 6, solarTotal: 7};
function observedValue(row, key) {
  if (row?.originalCells && Object.hasOwn(rdaMetricIndex, key)) return row.originalCells[rdaMetricIndex[key]] ?? "—";
  return valueText(row?.[key]);
}

function analysisStationCatalog() {
  const byId = new Map(state.stations.map(site => [site.id, site]));
  if (state.reference?.id) byId.set(state.reference.id, state.reference);
  return byId;
}

function allFieldStationIds() {
  return new Set(state.stations.map(site => site.id));
}

function allPickerStationIds() {
  const ids = allFieldStationIds();
  if (publicReference()) ids.add(state.reference.id);
  return ids;
}

function analysisStationSelection(selection = state.analysisStationIds) {
  return selection ?? (publicReference() ? new Set([state.reference.id]) : allFieldStationIds());
}

function pickerStationSelection() {
  return analysisStationSelection(state.draftStationIds);
}

function pickerStationLabel(site) {
  return [site.area, site.name].filter(Boolean).join(" ") || String(site.id);
}

function requestedCalendarStations() {
  const value = publicQuery?.get("stations") ?? "";
  return value && value.length <= 256 ? [...new Set(value.split(","))] : [];
}

function storedDefaultStation() {
  if (!publicPage) return null;
  try {
    const id = window.localStorage?.getItem(DEFAULT_STATION_KEY);
    return analysisStationCatalog().has(id) ? id : null;
  } catch {
    return null;
  }
}

function saveSelectedDefaultStation() {
  const site = showingPublicDeokjin() ? publicReference() : selectedStation();
  const message = elements["selected-station-default-status"];
  if (!site || !message) return;
  try {
    if (!window.localStorage) throw new Error("Preferences unavailable");
    window.localStorage.setItem(DEFAULT_STATION_KEY, site.id);
    message.textContent = `${pickerStationLabel(site)}을(를) 기본 지역으로 저장했어요.`;
  } catch {
    message.textContent = "이 브라우저에서는 기본 지역을 저장할 수 없습니다.";
  }
  message.hidden = false;
}

function renderPublicDayDetail() {
  const section = elements["day-detail"];
  if (publicPage !== "details" || !section || !publicQuery.has("date")) return;

  const catalog = analysisStationCatalog();
  const ids = requestedCalendarStations();
  const day = ids.length && ids.every(id => catalog.has(id))
    ? window.YeongamPages.lookupDay?.(ids, publicQuery.get("date")) : null;
  section.hidden = false;
  if (!day) {
    elements["day-detail-empty"].textContent = "날짜 또는 관측지를 확인할 수 없습니다. 달력에서 날짜를 다시 선택해 주세요.";
    elements["day-detail-empty"].hidden = false;
  } else {
    const scope = day.stations.map(({id}) => pickerStationLabel(catalog.get(id)));
    elements["day-detail-title"].textContent = `${fullDate(day.date)} 관측 상세`;
    elements["day-detail-context"].textContent = scope.length === 1
      ? scope[0] : `선택 관측지 ${scope.length}곳 · 평균은 모든 선택 지점에 값이 있는 항목만 표시합니다.`;
    const back = new URLSearchParams({month: day.date.slice(0, 7), stations: ids.join(",")});
    elements["day-detail-back"].href = `./?${back}#observation-calendar`;

    const tableRow = (name, summary, average = false) => {
      const row = textElement("tr", "", average ? "day-detail-average" : undefined);
      const label = textElement("th", name);
      label.setAttribute("scope", "row");
      row.append(label);
      for (const metric of metrics) row.append(textElement("td", observedValue(summary, metric.key) || "—"));
      row.append(textElement("td", average ? "지점별 값의 평균" : statusNames[statusOf(summary)]));
      return row;
    };
    const rows = day.stations.map(({summary}, index) => tableRow(scope[index], summary));
    if (day.average) rows.push(tableRow("선택 지점 평균", day.average, true));
    elements["day-detail-body"].replaceChildren(...rows);
    elements["day-detail-table"].hidden = false;
  }
  if (window.location.hash === "#day-detail") section.scrollIntoView?.();
}

function syncAnalysisStations({clearCalendarOverride = false} = {}) {
  const ids = [...analysisStationSelection()];
  const referenceId = state.reference?.id ?? DEOKJIN_CALENDAR_ID;
  const dates = [
    ...(ids.some(id => id !== referenceId) ? [state.archiveDate] : []),
    ...(ids.includes(referenceId) ? [state.reference?.referenceDate] : []),
  ].filter(Boolean).sort();
  const latest = dates[0] ?? null;
  const original = publicDeokjinDay();
  const defaultView = state.analysisStationIds === null && (!published || original);
  window.YeongamMonthlyRain?.setStations?.(ids, null, latest, {
    calendarIds: defaultView ? [referenceId] : ids,
    calendarLatestIsoDate: defaultView ? original?.date ?? state.reference?.referenceDate ?? null : latest,
    clearCalendarOverride,
  });
  const selectedSitesCalendar = document.getElementById("selected-sites-calendar");
  if (selectedSitesCalendar) {
    selectedSitesCalendar.hidden = !ids.length;
    const search = new URLSearchParams({stations: ids.join(",")});
    if (latest) search.set("month", latest.slice(0, 7));
    selectedSitesCalendar.setAttribute("href", `./?${search}#observation-calendar`);
  }
}

function focusPickerChoice(key, value) {
  const list = elements["station-picker-list"];
  const checkbox = [...(list?.querySelectorAll("input") ?? [])].find(input => input.dataset[key] === value);
  (checkbox ?? elements["station-picker-all"])?.focus();
}

function appendPickerArea(list, area, sites, includedIds) {
  const group = domPickerCheckbox(`${area} 전체`, "station-picker-area-toggle");
  group.check.dataset.pickerArea = area;
  const count = sites.filter(site => includedIds.has(site.id)).length;
  group.check.checked = count === sites.length;
  group.check.indeterminate = count > 0 && count < sites.length;
  group.check.addEventListener("change", () => changeAnalysisStations(sites.map(site => site.id), group.check.checked));
  const choices = textElement("div", "", "station-picker-area-choices");
  choices.setAttribute("role", "group");
  choices.setAttribute("aria-label", `${area} 관측지`);
  for (const site of sites) {
    const choice = domPickerCheckbox(site.name || pickerStationLabel(site), "station-picker-option");
    choice.check.checked = includedIds.has(site.id);
    choice.check.dataset.pickerStation = site.id;
    choice.check.setAttribute("aria-label", pickerStationLabel(site));
    choice.check.addEventListener("change", () => changeAnalysisStations([site.id], choice.check.checked));
    choices.append(choice.label);
  }
  const block = textElement("div", "", "station-picker-area");
  block.append(group.label, choices);
  list.append(block);
}

function domPickerCheckbox(labelText, className) {
  const label = textElement("label", "", className);
  const check = document.createElement("input");
  check.type = "checkbox";
  label.append(check, textElement("span", labelText));
  return {label, check};
}

function renderStationPicker() {
  const picker = elements["station-picker"];
  const list = elements["station-picker-list"];
  const selected = elements["station-picker-selected"];
  const clear = elements["station-picker-clear"];
  const count = elements["station-picker-count"];
  if (!picker || !list || !selected || !clear || !count) return;
  picker.hidden = false;
  const active = document.activeElement?.dataset;
  const catalog = analysisStationCatalog();
  const includedIds = pickerStationSelection();
  const area = elements["area-filter"]?.value;
  const network = elements["network-filter"]?.value;
  const choices = [...catalog.values()].filter(site => (!area || site.area === area)
    && (!network || site.networkId === network));
  const areas = new Map();
  for (const site of choices) {
    const name = site.area || "기타 관측지";
    if (!areas.has(name)) areas.set(name, []);
    areas.get(name).push(site);
  }
  list.replaceChildren();
  for (const [name, sites] of areas) appendPickerArea(list, name, sites, includedIds);
  if (!choices.length) list.append(textElement("span", "현재 필터에 해당하는 관측지가 없습니다.", "station-picker-hint"));
  selected.replaceChildren();
  const allIds = allPickerStationIds();
  const all = allIds.size > 0 && includedIds.size === allIds.size && [...allIds].every(id => includedIds.has(id));
  selected.hidden = all || !includedIds.size;
  for (const id of all ? [] : includedIds) {
    const site = catalog.get(id);
    if (!site) continue;
    const label = pickerStationLabel(site);
    const chip = textElement("button", "", "station-picker-chip");
    chip.type = "button";
    chip.setAttribute("aria-label", `${label} 선택 해제`);
    const remove = textElement("span", "×");
    remove.setAttribute("aria-hidden", "true");
    chip.append(textElement("span", label), remove);
    chip.addEventListener("click", () => {
      changeAnalysisStations([id], false);
      focusPickerChoice("pickerStation", id);
    });
    selected.append(chip);
  }
  const size = includedIds.size;
  const pending = state.draftStationIds !== undefined;
  const selection = pending ? state.draftStationIds : state.analysisStationIds;
  const label = selection === null ? "기본 보기" : all ? `전체 ${publicReference() ? "관측지" : "관찰포"} ${size}곳` : `${size}곳 선택`;
  count.textContent = pending ? `${label} · 미적용` : label;
  clear.disabled = size === 0;
  if (active?.pickerStation) focusPickerChoice("pickerStation", active.pickerStation);
  else if (active?.pickerArea) focusPickerChoice("pickerArea", active.pickerArea);
}

function updateAnalysisSelection(options) {
  renderStationPicker();
  updateMapSelection();
  syncAnalysisStations(options);
}

function selectionWithChanges(current, ids, selected) {
  const catalog = analysisStationCatalog();
  const selection = new Set(current);
  for (const id of ids) {
    if (selected && catalog.has(id)) selection.add(id);
    else selection.delete(id);
  }
  return selection;
}

function setPickerSelection(selection) {
  if (elements["station-picker-apply"]) {
    state.draftStationIds = selection;
    renderStationPicker();
  } else {
    state.analysisStationIds = selection;
    updateAnalysisSelection();
  }
}

function changeAnalysisStations(ids, selected) {
  setPickerSelection(selectionWithChanges(pickerStationSelection(), ids, selected));
}

function togglePinAnalysisStation(id) {
  if (!elements["station-picker"] || !analysisStationCatalog().has(id)) return;
  if (state.analysisStationIds === null) {
    state.analysisStationIds = new Set([id]);
    updateAnalysisSelection();
    return;
  }
  const current = analysisStationSelection();
  state.analysisStationIds = selectionWithChanges(current, [id], !current.has(id));
  updateAnalysisSelection();
}

function referenceActive() {
  return state.chartSource === "reference" || (state.chartSource === null && hasReferenceData());
}

function referenceForVillage(village) {
  return village && state.reference?.riCode && String(village.code) === String(state.reference.riCode);
}

function renderObservationView() {
  const reference = referenceActive();
  const source = elements["chart-source"];
  if (source) {
    source.options[1].disabled = !hasReferenceData();
    source.value = reference ? "reference" : "station";
    elements["chart-resolution-label"].hidden = !reference || (published && !state.reference?.hourlyDate);
  }
  if (reference && elements["chart-resolution"]) {
    const resolution = elements["chart-resolution"];
    resolution.options[0].disabled = !state.reference?.referenceDate;
    resolution.options[1].disabled = !state.reference?.hourlyDate;
    if (resolution.selectedOptions[0]?.disabled) {
      resolution.value = state.reference?.referenceDate ? "daily" : "hourly";
    }
  }
  window.renderObservationStrip?.(reference ? state.reference : selectedStation() ?? null,
    reference ? undefined : emptyVillageMessage() ?? undefined);
  renderChart();
}

function selectReference() {
  if (hasReferenceData()) {
    state.chartSource = "reference";
    if (publicReference()) updateSelection();
    else {
      renderObservationView();
      updateMapSelection();
    }
  }
}

function normalizePlace(value) {
  return String(value ?? "").normalize("NFKC").replace(/[\s.·-]+/gu, "").toLowerCase();
}

function bareVillage(value) {
  return normalizePlace(value).replace(/리$/u, "");
}

function searchVillages(query, villageList = villages) {
  const normalized = normalizePlace(query);
  if (!normalized || normalized === "리") return [];
  return villageList.flatMap(village => {
    const name = normalizePlace(village.name);
    const bare = bareVillage(village.name);
    const area = normalizePlace(village.area);
    const shortArea = area.replace(/[읍면]$/u, "");
    const names = [name, bare, area + name, area + bare, shortArea + name, shortArea + bare];
    if (names.includes(normalized)) return [{village, rank: 0}];
    if (names.some(alias => alias.startsWith(normalized))) return [{village, rank: 1}];
    return name.includes(normalized) ? [{village, rank: 2}] : [];
  }).sort((left, right) => left.rank - right.rank
    || left.village.name.localeCompare(right.village.name, "ko-KR")
    || left.village.area.localeCompare(right.village.area, "ko-KR"));
}

function stationForVillage(village) {
  if (!village) return null;
  const area = normalizePlace(village.area);
  return state.stations.find(site => {
    if (site.riCode) return String(site.riCode) === String(village.code);
    if (normalizePlace(site.area) !== area) return false;
    return bareVillage(site.name) === bareVillage(village.name);
  }) ?? null;
}

function villageLabel(village) {
  return `${village.area} ${village.name}`;
}

function villageAvailability(station, village) {
  if (referenceForVillage(village)) return "덕진면 대표 관측소";
  if (station) return "관측소 있음";
  if (state.lookupFailed) return "관측소 확인 불가";
  return state.stationSignature === null ? "관측소 확인 중" : "관측소 없음";
}

function emptyVillageMessage() {
  if (!state.villageSelection || !state.searchedVillage) return null;
  const label = villageLabel(state.searchedVillage);
  if (referenceForVillage(state.searchedVillage)) return `${label}의 덕진면 대표 관측은 별도로 표시합니다.`;
  const site = stationForVillage(state.searchedVillage);
  if (site) return `${label} 관측소가 현재 필터에 포함되지 않습니다.`;
  if (state.lookupFailed) return `${label} 관측소를 확인할 수 없습니다.`;
  if (state.stationSignature === null) return `${label} 관측소를 확인하고 있습니다.`;
  return `${label}에는 등록된 관측소가 없습니다.`;
}

function closeVillageResults() {
  const results = elements["ri-results"];
  results.hidden = true;
  results.replaceChildren();
  if (elements["ri-query"].getAttribute("role") === "combobox") {
    elements["ri-query"].setAttribute("aria-expanded", "false");
  }
}

function setVillageStatus(message) {
  if (elements["ri-status"] && elements["ri-status"].textContent !== message) {
    elements["ri-status"].textContent = message;
  }
}

function showVillageResults(matches = searchVillages(elements["ri-query"].value)) {
  const results = elements["ri-results"];
  results.replaceChildren();
  for (const {village} of matches.slice(0, 8)) {
    const site = stationForVillage(village);
    const item = document.createElement("li");
    const button = document.createElement("button");
    button.type = "button";
    if (site || referenceForVillage(village)) button.classList.add("has-station");
    button.append(
      textElement("span", villageLabel(village), "ri-result-name"),
      textElement("span", villageAvailability(site, village), "ri-result-site"),
    );
    button.addEventListener("click", () => chooseVillage(village));
    item.append(button);
    results.append(item);
  }
  results.hidden = !matches.length;
  if (elements["ri-query"].getAttribute("role") === "combobox") {
    elements["ri-query"].setAttribute("aria-expanded", String(Boolean(matches.length)));
  }
  return matches;
}

function chooseVillage(village) {
  const station = stationForVillage(village);
  state.searchedVillage = village;
  if (hasMapGeometry && mapView.zoom > 1 && finite(village.x) && finite(village.y)) {
    const [x, y, width, height] = mapBounds;
    centerMap((village.x - x) / width, (village.y - y) / height);
  }
  state.villageSelection = true;
  state.selectedId = null;
  state.chartSource = referenceForVillage(village) && hasReferenceData() ? "reference" : "station";
  const area = elements["area-filter"];
  const network = elements["network-filter"];
  if (station) {
    if (area.value && area.value !== station.area) area.value = station.area;
    if (network.value && network.value !== station.networkId) network.value = station.networkId;
  }
  elements["ri-query"].value = villageLabel(village);
  elements["ri-clear"].hidden = false;
  closeVillageResults();
  applyFilters();
  elements["ri-query"].focus();
}

function clearVillageSearch() {
  const hadVillage = Boolean(state.searchedVillage);
  state.searchedVillage = null;
  state.villageSelection = false;
  if (hadVillage) state.chartSource = null;
  elements["ri-query"].value = "";
  elements["ri-clear"].hidden = true;
  closeVillageResults();
  setVillageStatus(villages.length ? "" : villageDataUnavailable);
  if (hadVillage) applyFilters();
}

function handleVillageInput() {
  const input = elements["ri-query"];
  if (!normalizePlace(input.value)) {
    clearVillageSearch();
    return;
  }
  elements["ri-clear"].hidden = false;
  if (!villages.length) {
    closeVillageResults();
    setVillageStatus(villageDataUnavailable);
    return;
  }
  const matches = showVillageResults();
  setVillageStatus(matches.length
    ? `검색 결과 ${matches.length}곳${matches.length > 8 ? " 중 8곳 표시" : ""}`
    : "일치하는 마을이 없습니다.");
}

function setupVillageSearch() {
  const input = elements["ri-query"];
  const form = elements["ri-form"];
  const results = elements["ri-results"];
  const clear = elements["ri-clear"];
  if (!input || !form || !results || !clear || !elements["ri-status"]) return;
  let composing = false;
  input.addEventListener("compositionstart", () => { composing = true; });
  input.addEventListener("compositionend", () => {
    composing = false;
    handleVillageInput();
  });
  input.addEventListener("input", event => {
    if (!composing && !event.isComposing) handleVillageInput();
  });
  input.addEventListener("focus", () => {
    if (input.value && input.value !== (state.searchedVillage && villageLabel(state.searchedVillage))) {
      handleVillageInput();
    }
  });
  form.addEventListener("submit", event => {
    event.preventDefault();
    if (composing) return;
    const matches = searchVillages(input.value);
    const exact = matches.filter(match => match.rank === 0);
    const best = exact.length === 1 ? exact[0] : matches.length === 1 ? matches[0] : null;
    if (best) {
      chooseVillage(best.village);
    } else {
      handleVillageInput();
      if (matches.length) setVillageStatus("마을과 읍·면을 확인한 뒤 결과를 선택하세요.");
    }
  });
  form.addEventListener("keydown", event => {
    if (composing || event.isComposing) return;
    if (event.key === "Escape" && !results.hidden) {
      event.preventDefault();
      input.focus();
      closeVillageResults();
      return;
    }
    if (results.hidden || !["ArrowDown", "ArrowUp"].includes(event.key)) return;
    const choices = [...results.querySelectorAll("button")];
    if (event.target !== input && !choices.includes(event.target)) return;
    const index = choices.indexOf(event.target);
    const next = event.key === "ArrowDown" ? Math.min(index + 1, choices.length - 1) : index - 1;
    event.preventDefault();
    (choices[next] ?? input).focus();
  });
  form.addEventListener("focusout", event => {
    if (event.relatedTarget && !form.contains(event.relatedTarget)) closeVillageResults();
  });
  clear.addEventListener("click", () => {
    clearVillageSearch();
    input.focus();
  });
  closeVillageResults();
  if (!villages.length) setVillageStatus(villageDataUnavailable);
}

function fillFilters() {
  const areas = new Set(state.stations.map(site => site.area).filter(Boolean));
  if (state.reference?.area) areas.add(state.reference.area);
  const networks = new Map(state.stations.map(site => [site.networkId, site.networkName]));
  setOptions(elements["area-filter"], [...areas].map(area => [area, area]));
  setOptions(elements["network-filter"], [...networks].filter(([id, name]) => id && name));
  const detailStation = elements["detail-station-select"];
  if (detailStation) {
    const sites = publicReference() ? [state.reference, ...state.stations] : state.stations;
    detailStation.replaceChildren(...sites.map(site => new Option(pickerStationLabel(site), site.id)));
  }
}

function setOptions(selectElement, entries) {
  if (!selectElement) return;
  const selected = selectElement.value;
  const choices = [["", "전체"], ...entries];
  const existing = [...selectElement.options];
  if (existing.length === choices.length
    && existing.every((option, index) => option.value === choices[index][0] && option.text === choices[index][1])) return;
  selectElement.replaceChildren(...choices.map(([value, label]) => new Option(label, value)));
  if (choices.some(([value]) => value === selected)) selectElement.value = selected;
}

function applyFilters() {
  const area = elements["area-filter"]?.value;
  const network = elements["network-filter"]?.value;
  state.visible = state.stations.filter(site => (!area || site.area === area)
    && (!network || site.networkId === network));
  if (state.villageSelection) {
    const site = stationForVillage(state.searchedVillage);
    state.selectedId = state.visible.some(visible => visible.id === site?.id) ? site.id : null;
  } else if (!selectedStation()) {
    state.selectedId = state.visible[0]?.id ?? null;
  }
  if (state.searchedVillage && elements["ri-results"]?.hidden
    && elements["ri-query"]?.value === villageLabel(state.searchedVillage)) {
    const site = stationForVillage(state.searchedVillage);
    setVillageStatus(`${villageLabel(state.searchedVillage)} · ${villageAvailability(site, state.searchedVillage)}`);
  }
  const complete = state.visible.filter(site => statusOf(site) === "complete").length;
  const partial = state.visible.filter(site => statusOf(site) === "partial").length;
  const missing = state.visible.length - complete - partial;
  if (elements["station-count"]) elements["station-count"].textContent = state.visible.length
    ? `관측소 ${state.visible.length}곳 · 수신 완료 ${complete} · 부분 수신 ${partial} · 자료 없음 ${missing}`
    : "현재 조건에 해당하는 관측소가 없습니다.";
  const reception = document.getElementById("station-reception-count");
  if (reception) {
    const evidence = currentQualityEvidence();
    const flagged = state.visible.filter(site => anomalyLabels(site).length > 0).length;
    const anomalies = evidence ? `이상치 후보 ${flagged}곳` : "분자료 이상치 미점검";
    const details = `수신 불량 ${partial + missing}건 · 부분 수신 ${partial}곳 · 미수신 ${missing}곳 · ${anomalies}`;
    reception.textContent = `${complete}곳`;
    document.getElementById("station-reception-summary").setAttribute("title", details);
    document.getElementById("station-reception-detail").textContent = details;
  }
  renderMap();
  renderTable();
  updateSelection();
  renderStationPicker();
}

function select(id) {
  if (publicReference() && id === state.reference.id) {
    selectReference();
    return;
  }
  if (!state.visible.some(site => site.id === id)) return;
  state.villageSelection = false;
  state.selectedId = id;
  state.chartSource = "station";
  updateSelection();
}

function updateMapSelection() {
  const mapElement = elements["observation-map"];
  if (!mapElement) return;
  const includedIds = analysisStationSelection();
  const deokjin = showingPublicDeokjin();
  for (const node of mapElement.querySelectorAll("[data-station]")) {
    const id = node.dataset.station ?? node.getAttribute("data-station");
    const active = !deokjin && id === state.selectedId;
    const included = includedIds.has(id);
    node.classList.toggle("selected", active);
    node.classList.toggle("analysis-selected", included && state.analysisStationIds !== null);
    node.setAttribute("aria-pressed", String(elements["station-picker"] ? included : active));
  }
  const referenceMarker = mapElement.querySelector(".reference-marker");
  if (referenceMarker) {
    const included = includedIds.has(state.reference?.id);
    referenceMarker.classList.toggle("selected", referenceActive());
    referenceMarker.classList.toggle("analysis-selected", included);
    referenceMarker.setAttribute("aria-pressed", String(elements["station-picker"] ? included : referenceActive()));
  }
}

function updateSelection() {
  updateMapSelection();
  const activeId = publicReference() && referenceActive() ? state.reference.id : state.selectedId;
  for (const row of elements["station-table-body"]?.querySelectorAll("[data-station]") ?? []) {
    const active = row.dataset.station === activeId;
    row.classList.toggle("selected", active);
    row.querySelector("button").setAttribute("aria-pressed", String(active));
  }
  if (elements["detail-station-select"]) elements["detail-station-select"].value = activeId ?? "";
  renderSelected();
  renderObservationView();
}

function analysisPinBadge() {
  const badge = svgElement("g", {class: "marker-analysis-badge", "aria-hidden": "true"});
  badge.append(
    svgElement("circle", {cx: 13, cy: -13, r: 7}),
    svgElement("path", {d: "M9.8 -13.1l2.1 2.1 4.1 -4.4"}),
  );
  return badge;
}

function limited(value, low, high) {
  return Math.max(low, Math.min(high, value));
}

function centerMap(x, y) {
  const margin = .5 / mapView.zoom;
  mapView.x = limited(x, margin, 1 - margin);
  mapView.y = limited(y, margin, 1 - margin);
}

function positionMap() {
  const [x, y, width, height] = mapBounds;
  const margin = .5 / mapView.zoom;
  elements["observation-map"].setAttribute("viewBox", [x + width * (mapView.x - margin),
    y + height * (mapView.y - margin), width / mapView.zoom, height / mapView.zoom].map(value => Number(value.toFixed(8))).join(" "));
}

function zoomMap(zoom, anchorX = .5, anchorY = .5) {
  if (!hasMapGeometry) return;
  const before = mapView.zoom;
  const next = limited(zoom, 1, MAP_MAX_ZOOM);
  if (next === before) return;
  const shift = 1 / before - 1 / next;
  mapView.zoom = next;
  centerMap(mapView.x + (anchorX - .5) * shift, mapView.y + (anchorY - .5) * shift);
  renderMap();
  updateMapSelection();
}

function clearRiHover() {
  if (riHover.code === null) return;
  riHover.layer?.replaceChildren();
  riHover.code = null;
}

function showRiHover(svg, event) {
  const code = event.target?.closest?.("[data-ri-code]")?.getAttribute("data-ri-code");
  const village = villagesByCode.get(code);
  if (!riHover.layer || !village || !finite(village.x) || !finite(village.y)) return clearRiHover();
  if (riHover.code === code) return;

  const [mapX, mapY, mapWidth, mapHeight] = mapBounds;
  const rect = svg.getBoundingClientRect();
  const scale = Math.min(rect.width / mapWidth, rect.height / mapHeight) * mapView.zoom;
  if (!finite(scale) || scale <= 0) return clearRiHover();
  const pixel = 1 / scale;
  const centerX = mapX + mapWidth * mapView.x;
  const centerY = mapY + mapHeight * mapView.y;
  const left = centerX - rect.width * pixel / 2;
  const right = centerX + rect.width * pixel / 2;
  const top = centerY - rect.height * pixel / 2;
  const bottom = centerY + rect.height * pixel / 2;
  const margin = 6 * pixel;
  const representativeVisible = village.x >= left + margin && village.x <= right - margin
    && village.y >= top + margin && village.y <= bottom - margin;
  if (!representativeVisible && (!finite(event.clientX) || !finite(event.clientY))) return clearRiHover();
  const x = representativeVisible ? village.x : limited(left + (event.clientX - rect.left) * pixel, left + margin, right - margin);
  const y = representativeVisible ? village.y : limited(top + (event.clientY - rect.top) * pixel, top + margin, bottom - margin);
  const label = villageLabel(village);
  const width = Math.min(right - left - 2 * margin, (label.length * 13 + 14) * pixel);
  const height = 24 * pixel;
  if (width <= 0 || height > bottom - top - 2 * margin) return clearRiHover();
  const tx = limited(x, left + margin + width / 2, right - margin - width / 2);
  const ty = limited(y - top >= 37 * pixel ? y - 22 * pixel : y + 22 * pixel,
    top + margin + height / 2, bottom - margin - height / 2);
  riHover.layer.replaceChildren(
    svgElement("circle", {cx: x, cy: y, r: 4.5 * pixel, class: "ri-hover-dot"}),
    svgElement("rect", {x: tx - width / 2, y: ty - height / 2, width, height, rx: 5 * pixel, class: "ri-hover-tag"}),
    svgElement("text", {x: tx, y: ty, "font-size": 13 * pixel, class: "ri-hover-label",
      "text-anchor": "middle", "dominant-baseline": "central"}, label),
  );
  riHover.code = code;
}

function setupMapZoom() {
  const svg = elements["observation-map"];
  if (!svg) return;
  elements["map-zoom-in"]?.addEventListener("click", () => zoomMap(mapView.zoom * MAP_ZOOM_STEP));
  elements["map-zoom-out"]?.addEventListener("click", () => zoomMap(mapView.zoom / MAP_ZOOM_STEP));
  elements["map-zoom-reset"]?.addEventListener("click", () => zoomMap(1));
  if (!hasMapGeometry) return;
  const [, , width, height] = mapBounds;
  svg.addEventListener("wheel", event => {
    if (!event.ctrlKey || !event.deltaY) return;
    event.preventDefault();
    const rect = svg.getBoundingClientRect();
    const scale = Math.min(rect.width / width, rect.height / height);
    if (!scale) return;
    const x = limited(.5 + (event.clientX - rect.left - rect.width / 2) / (width * scale), 0, 1);
    const y = limited(.5 + (event.clientY - rect.top - rect.height / 2) / (height * scale), 0, 1);
    zoomMap(mapView.zoom * (event.deltaY < 0 ? MAP_ZOOM_STEP : 1 / MAP_ZOOM_STEP), x, y);
  }, {passive: false});

  let drag = null;
  svg.addEventListener("pointerdown", event => {
    if (event.button !== 0 || event.pointerType !== "mouse" || mapView.zoom === 1
      || event.target?.closest?.(".map-marker")) return;
    const scale = Math.min(svg.clientWidth / width, svg.clientHeight / height) * mapView.zoom;
    if (!scale) return;
    clearRiHover();
    drag = {id: event.pointerId, x: event.clientX, y: event.clientY, centerX: mapView.x, centerY: mapView.y, scale};
    svg.setPointerCapture(event.pointerId);
    svg.classList.add("map-panning");
    event.preventDefault();
  });
  svg.addEventListener("pointermove", event => {
    if (!drag) {
      if (event.pointerType !== "touch" && !event.buttons) showRiHover(svg, event);
      return;
    }
    if (drag.id !== event.pointerId) return;
    centerMap(drag.centerX - (event.clientX - drag.x) / (drag.scale * width),
      drag.centerY - (event.clientY - drag.y) / (drag.scale * height));
    positionMap();
  });
  const finishDrag = event => {
    if (drag?.id !== event.pointerId) return;
    drag = null;
    svg.classList.remove("map-panning");
  };
  for (const event of ["pointerup", "pointercancel", "lostpointercapture"]) svg.addEventListener(event, finishDrag);
  svg.addEventListener("pointerleave", clearRiHover);
}

function renderRiBoundaries(svg, detailed) {
  if (!villageBoundaries.length) return;
  const layer = svgElement("g", {class: `ri-boundaries${detailed ? "" : " ri-boundaries-overview"}`, "aria-hidden": "true"});
  for (const village of villageBoundaries) {
    if (typeof village.d === "string") layer.append(svgElement("path", {
      d: village.d, class: "ri-boundary", "fill-rule": "evenodd",
      "data-ri-code": village.code,
    }));
  }
  svg.append(layer);
}

function renderRiDetail(svg, scale) {
  const detail = svgElement("g", {class: "ri-detail", "aria-hidden": "true"});
  const px = 1 / scale;
  const fontSize = 12 * px;
  const layouts = [[7, -5, "start"], [-7, -5, "end"], [0, 16, "middle"], [0, -8, "middle"],
    [21, -5, "start"], [-21, -5, "end"], [0, 31, "middle"], [0, -20, "middle"]];
  const occupied = [];
  const markers = state.visible.map(site => map.points?.[site.id]);
  if (hasReferenceData()) markers.push(villages.find(referenceForVillage));
  markers.push(state.searchedVillage);
  for (const mark of markers) {
    if (finite(mark?.x) && finite(mark?.y)) occupied.push([mark.x - 16 * px, mark.y - 16 * px,
      mark.x + 16 * px, mark.y + 16 * px]);
  }
  const [mapX, mapY, mapWidth, mapHeight] = mapBounds;
  for (const village of villages) {
    const {x, y, name} = village;
    if (!finite(x) || !finite(y) || typeof name !== "string" || !name) continue;
    detail.append(svgElement("circle", {cx: x, cy: y, r: 2.1 * px, class: "ri-detail-point"}));
    const labelWidth = name.length * fontSize;
    for (const [dx, dy, anchor] of layouts) {
      const tx = x + dx * px;
      const ty = y + dy * px;
      const left = tx - (anchor === "middle" ? labelWidth / 2 : anchor === "end" ? labelWidth : 0);
      const box = [left - 2 * px, ty - fontSize, left + labelWidth + 2 * px, ty + 3 * px];
      if (box[0] < mapX || box[1] < mapY || box[2] > mapX + mapWidth || box[3] > mapY + mapHeight
          || occupied.some(other => box[0] < other[2] && box[2] > other[0] && box[1] < other[3] && box[3] > other[1])) continue;
      occupied.push(box);
      detail.append(svgElement("text", {x: tx, y: ty, "font-size": fontSize,
        class: "ri-detail-label", "text-anchor": anchor}, name));
      break;
    }
  }
  svg.append(detail);
}

function renderMapContext(svg, scale, detailed) {
  if (!mapContext?.paths?.length) return;
  const layer = svgElement("g", {class: "map-context", "aria-hidden": "true", "pointer-events": "none"});
  for (const {d} of mapContext.paths) {
    layer.append(svgElement("path", {d, class: "map-context-land", "fill-rule": "evenodd"}));
  }
  if (!detailed) {
    const [mapX, , width] = mapBounds;
    const center = mapX + width * mapView.x;
    const halfVisibleWidth = (svg.clientWidth / 2 - 4) / scale;
    const fontSize = 12 / scale;
    for (const {x, y, text, water} of mapContext.labels ?? []) {
      const halfLabel = text.length * fontSize / 2;
      const offset = x - center;
      const anchor = offset - halfLabel < -halfVisibleWidth ? "start"
        : offset + halfLabel > halfVisibleWidth ? "end" : "middle";
      layer.append(svgElement("text", {x, y, class: water ? "map-context-water-label" : "map-context-label",
        "text-anchor": anchor, "font-size": fontSize}, text));
    }
  }
  svg.append(layer);
}

function currentQualityEvidence() {
  const evidence = window.YeongamStationQuality;
  return published && state.archiveDate && evidence?.referenceDate === state.archiveDate ? evidence.stations : null;
}

function anomalyLabels(site) {
  const counts = currentQualityEvidence()?.[site.id];
  return [["temperature", "기온"], ["humidity", "습도"], ["rain", "강수"]]
    .filter(([key]) => Number.isSafeInteger(counts?.[key]) && counts[key] > 0)
    .map(([key, label]) => `${label} ${countFormat.format(counts[key])}건`);
}

function publicDataQuality(site) {
  if (!published || !site || !state.archiveDate || site.id === DEOKJIN_CALENDAR_ID) return null;
  const {summary} = site;
  const reasons = [];
  if (statusOf(site) !== "complete") reasons.push("수신 누락");
  if (["temperatureMean", "temperatureMin", "temperatureMax", "rainTotal"].some(key => !finite(summary?.[key]))) {
    reasons.push("기온·강수 필수값 누락");
  }
  const anomalies = anomalyLabels(site);
  if (anomalies.length) reasons.push(`이상치 후보 (${anomalies.join(", ")})`);
  return reasons.length ? reasons.join(" · ") : null;
}

function renderMap() {
  const svg = elements["observation-map"];
  if (!svg) return;
  riHover.layer = null;
  riHover.code = null;
  // Keep the SVG accessible through its aria-label, without a background hover tooltip.
  svg.replaceChildren();
  elements["map-empty"].hidden = hasMapGeometry;
  if (elements["map-zoom-controls"]) {
    elements["map-zoom-controls"].hidden = !hasMapGeometry;
    elements["map-zoom-in"].disabled = mapView.zoom === MAP_MAX_ZOOM;
    elements["map-zoom-out"].disabled = mapView.zoom === 1;
    elements["map-zoom-reset"].disabled = mapView.zoom === 1;
    elements["map-zoom-level"].textContent = `${Math.round(mapView.zoom * 100)}%`;
  }
  if (!hasMapGeometry) return;
  const detail = mapView.zoom >= MAP_RI_DETAIL_ZOOM && villages.length > 0;
  if (elements["map-detail-level"]) elements["map-detail-level"].textContent = detail ? "법정리" : "읍·면";
  svg.setAttribute("data-zoomed", String(mapView.zoom > 1));
  positionMap();
  const [minX, minY, width, height] = mapBounds;
  const scale = Math.min(svg.clientWidth / width, svg.clientHeight / height) || 1;
  renderMapContext(svg, scale * mapView.zoom, detail);
  for (const boundary of map.paths) {
    if (typeof boundary.d !== "string") continue;
    const cls = boundary.type === "outer" ? "map-boundary" : "map-boundary district";
    const shape = svgElement("path", {d: boundary.d, class: cls, "fill-rule": "evenodd", "aria-hidden": "true"});
    if (boundary.label) shape.append(svgElement("title", {}, boundary.label));
    svg.append(shape);
  }
  renderRiBoundaries(svg, detail);
  if (detail) renderRiDetail(svg, scale * mapView.zoom);
  else for (const label of map.labels ?? []) {
    if (!finite(label.x) || !finite(label.y)) continue;
    svg.append(svgElement("text", {transform: `translate(${label.x} ${label.y}) scale(${1 / Math.sqrt(mapView.zoom)})`,
      class: "district-label", "text-anchor": "middle", "aria-hidden": "true"}, label.text ?? label.name ?? label.label));
  }

  // Offset clustered markers and draw leaders to each approximate locality.
  const radius = Math.max(15, 12.5 / scale) / mapView.zoom;
  const separation = 2.75 * radius;
  const pin = state.searchedVillage;
  const area = elements["area-filter"].value;
  const referenceVillage = hasReferenceData() && (!area || area === state.reference.area)
    && !elements["network-filter"].value ? villages.find(referenceForVillage) : null;
  const hasReferenceMarker = finite(referenceVillage?.x) && finite(referenceVillage?.y);
  const drawSearchPin = pin && finite(pin.x) && finite(pin.y)
    && !(hasReferenceMarker && referenceForVillage(pin));
  const placed = drawSearchPin ? [{x: pin.x, y: pin.y}] : [];
  elements["reference-legend"].hidden = !hasReferenceMarker;
  if (hasReferenceMarker) placed.push(referenceVillage);
  for (const site of state.visible) {
    const point = map.points?.[site.id];
    if (!finite(point?.x) || !finite(point?.y)) continue;
    const display = placeMarker(point, placed, separation, radius, minX, minY, width, height);
    placed.push(display);
    const quality = publicDataQuality(site);
    const marker = svgElement("g", {
      class: `map-marker ${statusOf(site)}`,
      "data-station": site.id,
      role: "button",
      tabindex: 0,
      "aria-label": `${site.area} ${site.name}, ${statusNames[statusOf(site)]}${quality ? `, ${quality}` : ""}`,
    });
    if (quality) marker.setAttribute("data-quality", "warning");
    const village = villagesByCode.get(String(site.riCode)) ?? villages.find(entry => stationForVillage(entry)?.id === site.id);
    if (village) marker.setAttribute("data-ri-code", village.code);
    marker.append(svgElement("title", {}, `${site.area} ${site.name} · ${statusNames[statusOf(site)]}${quality ? ` · ${quality}` : ""}`));
    if (display.x !== point.x || display.y !== point.y) {
      marker.append(svgElement("line", {
        x1: point.x, y1: point.y, x2: display.x, y2: display.y, class: "marker-leader",
      }));
    }
    const symbol = svgElement("g", {transform: `translate(${display.x} ${display.y}) scale(${radius / 16})`});
    symbol.append(
      svgElement("circle", {r: 22, class: "marker-hit"}),
      svgElement("circle", {r: 22, class: "marker-halo"}),
      svgElement("circle", {r: 16, class: "marker-dot"}),
      svgElement("text", {x: 0, y: 0, class: "marker-code"}, site.id),
      svgElement("text", {x: 0, y: display.y > minY + height * .86 ? -28 : 36, class: "marker-name"}, site.name),
      analysisPinBadge(),
    );
    marker.append(symbol);
    const choose = () => { select(site.id); togglePinAnalysisStation(site.id); };
    marker.addEventListener("click", choose);
    marker.addEventListener("keydown", event => {
      if (event.key !== "Enter" && event.key !== " ") return;
      event.preventDefault();
      choose();
    });
    svg.append(marker);
  }
  if (hasReferenceMarker) {
    const {x, y} = referenceVillage;
    const marker = svgElement("g", {
      class: "map-marker reference-marker", role: "button", tabindex: 0,
      transform: `translate(${x} ${y}) scale(${radius / 16})`,
      "aria-label": "덕진면 장선리 대표 관측소", "aria-pressed": String(referenceActive()),
      "data-ri-code": referenceVillage.code,
    });
    marker.append(
      svgElement("title", {}, "덕진면 장선리 · 영암 대표 관측"),
      svgElement("circle", {r: 22, class: "marker-hit"}),
      svgElement("circle", {r: 22, class: "marker-halo"}),
      svgElement("path", {d: "M0 -17 17 0 0 17 -17 0Z", class: "reference-diamond"}),
      svgElement("text", {x: 0, y: 0, class: "marker-code reference-code"}, "덕진"),
      analysisPinBadge(),
    );
    const choose = () => { selectReference(); togglePinAnalysisStation(state.reference.id); };
    marker.addEventListener("click", choose);
    marker.addEventListener("keydown", event => {
      if (event.key !== "Enter" && event.key !== " ") return;
      event.preventDefault();
      choose();
    });
    svg.append(marker);
  }
  if (drawSearchPin) drawVillagePin(svg, pin, scale, minX, minY, width, height);
  riHover.layer = svgElement("g", {class: "ri-hover", "aria-hidden": "true"});
  svg.append(riHover.layer);
  if (map.attribution?.label) {
    elements["map-source"].replaceChildren(
      textElement("span", state.stations.some(site => site.stationPosition)
        ? "확인된 공개 위치를 사용하며, 나머지는 법정리 대표 위치입니다."
        : "법정리 대표 위치 · 실제 장비 위치와 다를 수 있음"),
      textElement("span", map.attribution.label),
    );
  }
}

function drawVillagePin(svg, pin, scale, minX, minY, width, height) {
  const label = villageLabel(pin);
  const pinScale = Math.max(1, .9 / scale) / mapView.zoom;
  const labelMargin = Math.min(width / 2, (label.length * 8 + 7) * pinScale);
  const labelX = Math.max(minX + labelMargin, Math.min(pin.x, minX + width - labelMargin));
  const labelY = pin.y > minY + 55 * pinScale ? -41 : Math.min(32, (minY + height - pin.y) / pinScale);
  const group = svgElement("g", {
    class: "ri-location", transform: `translate(${pin.x} ${pin.y}) scale(${pinScale})`,
    role: "img", "aria-label": `${label} 검색 위치`, "pointer-events": "none",
  });
  group.append(
    svgElement("path", {
      d: "M0 0C-3-5-12-14-12-22a12 12 0 0 1 24 0C12-14 3-5 0 0Z",
      class: "ri-pin",
    }),
    svgElement("circle", {cx: 0, cy: -22, r: 4, class: "ri-pin-center", fill: "white"}),
    svgElement("text", {x: (labelX - pin.x) / pinScale, y: labelY, "text-anchor": "middle", class: "ri-pin-label"}, label),
  );
  svg.append(group);
}

function placeMarker(point, placed, separation, radius, minX, minY, width, height) {
  const fits = candidate => (
    candidate.x >= minX + radius && candidate.x <= minX + width - radius &&
    candidate.y >= minY + radius && candidate.y <= minY + height - radius &&
    placed.every(other => Math.hypot(candidate.x - other.x, candidate.y - other.y) >= separation)
  );
  if (fits(point)) return point;
  for (const factor of [1, 1.5, 2, 2.7, 3.5]) {
    for (let index = 0; index < 12; index += 1) {
      const angle = index * Math.PI / 6;
      const candidate = {
        x: point.x + Math.cos(angle) * separation * factor,
        y: point.y + Math.sin(angle) * separation * factor,
      };
      if (fits(candidate)) return candidate;
    }
  }
  return point;
}

function statusChip(node, station) {
  const status = statusOf(station);
  node.className = `status-chip ${status}`;
  node.textContent = statusNames[status];
}

function renderTable(emptyMessage = "현재 조건에 해당하는 관측소가 없습니다.") {
  const body = elements["station-table-body"];
  if (!body) return;
  body.replaceChildren();
  const reference = publicReference();
  const area = elements["area-filter"]?.value;
  const network = elements["network-filter"]?.value;
  const includeReference = reference && (!area || area === reference.area) && !network;
  const displayed = includeReference ? [reference, ...state.visible] : state.visible;
  if (!displayed.length) {
    const row = body.insertRow();
    const cell = row.insertCell();
    cell.colSpan = 8;
    cell.className = "empty-cell";
    cell.textContent = emptyMessage;
    return;
  }
  const fragment = document.createDocumentFragment();
  for (const site of displayed) {
    const row = document.createElement("tr");
    row.dataset.station = site.id;
    const header = document.createElement("th");
    header.scope = "row";
    const button = textElement("button", site.name, "site-button");
    button.type = "button";
    button.setAttribute("aria-label", `${site.area} ${site.name} 관측소 선택`);
    const isReference = includeReference && site === reference;
    header.append(button, textElement("span", site.area, "table-area"));
    row.append(header);
    const original = isReference && state.archiveDate ? publicDeokjinDay(state.archiveDate) : null;
    const matchedDay = isReference ? (original ? {originalCells: original.cells} : null) : site.summary;
    for (const metric of metrics) row.append(textElement("td", observedValue(matchedDay, metric.key)));
    const statusCell = document.createElement("td");
    const status = document.createElement("span");
    if (isReference) status.textContent = matchedDay ? "농진청 제공" : "자료 없음";
    else statusChip(status, site);
    statusCell.append(status);
    row.append(statusCell);
    row.addEventListener("click", () => select(site.id));
    fragment.append(row);
  }
  body.append(fragment);
}

function renderSelected() {
  const site = selectedStation();
  const emptyMessage = emptyVillageMessage();
  if (!elements["selected-title"]) return;
  const deokjin = showingPublicDeokjin();
  if (elements["selected-station-default-save"]) {
    elements["selected-station-default-save"].hidden = !(deokjin ? publicReference() : site);
  }
  const returning = document.getElementById("selected-deokjin-default");
  const detailsLink = document.getElementById("selected-weather-link");
  const tempChange = document.getElementById("selected-temperature-change");
  const origin = document.getElementById("selected-weather-mode");
  const address = document.getElementById("selected-public-address");
  const quality = document.getElementById("selected-quality-badge");
  const humidity = elements["selected-humidity"];
  const humidityUnit = humidity?.parentElement?.querySelector("small");
  const humidityLabel = humidity?.closest?.("div")?.querySelector("dt");
  if (returning) returning.hidden = Boolean(deokjin) || !publicDeokjinDay();
  if (detailsLink) {
    const detailStation = deokjin && publicReference() ? state.reference.id : site?.id;
    const weeklyHref = publicPage === "main"
      ? `./details.html${detailStation ? `?station=${encodeURIComponent(detailStation)}` : ""}#weekly` : "#weekly";
    const defaultCalendarOnly = deokjin && !publicReference();
    detailsLink.setAttribute("href", defaultCalendarOnly ? "#observation-calendar" : weeklyHref);
    detailsLink.textContent = defaultCalendarOnly ? "한 달 달력 보기" : "날씨 자세히";
  }
  if (tempChange) tempChange.hidden = Boolean(deokjin);
  if (origin) origin.textContent = deokjin ? "날씨 · 농진청 실측" : "날씨 · 실측";
  if (humidityUnit) humidityUnit.hidden = Boolean(deokjin && !deokjin.cells[3]);
  if (humidityLabel) humidityLabel.textContent = deokjin ? "습도" : "평균습도";
  if (deokjin) {
    const [temperature, , , relativeHumidity, , , rainfall, sunlight] = deokjin.cells;
    elements["selected-title"].textContent = "덕진면";
    elements["selected-context"].textContent = `${fullDate(deokjin.date)} 기준 · 농촌진흥청 일별 관측`;
    elements["selected-status"].hidden = true;
    elements["selected-temp"].textContent = temperature ?? "";
    elements["selected-rain"].textContent = rainfall ?? "";
    elements["selected-solar"].textContent = sunlight ?? "";
    humidity.textContent = relativeHumidity ?? "";
    elements["selected-coverage"].textContent = "";
    if (address) address.hidden = true;
    if (quality) quality.hidden = true;
    window.renderFigGuide?.({id: DEOKJIN_CALENDAR_ID, name: "덕진면"}, deokjin.date);
    return;
  }
  elements["selected-title"].textContent = site?.name ?? "선택 관측소 없음";
  elements["selected-status"].hidden = !site;
  statusChip(elements["selected-status"], site);
  elements["selected-context"].textContent = site ? `${site.area} · ${site.networkName} · 관측소 ${site.id}` : emptyMessage ?? "";
  if (address) {
    address.hidden = !site?.publicAddress;
    address.textContent = site?.publicAddress ?? "";
  }
  if (quality) {
    const reason = publicDataQuality(site);
    quality.hidden = !reason;
    quality.textContent = reason ? `자료 점검 후보: ${reason} · 센서 고장 판정이 아닙니다.` : "";
  }
  window.renderFigGuide?.(site, state.archiveDate);
  elements["selected-temp"].textContent = valueText(site?.summary?.temperatureMean);
  renderDelta(elements["selected-delta"], site?.summary?.temperatureDelta);
  elements["selected-rain"].textContent = valueText(site?.summary?.rainTotal);
  elements["selected-solar"].textContent = valueText(site?.summary?.solarTotal);
  elements["selected-humidity"].textContent = valueText(site?.summary?.humidityMean);
  elements["selected-coverage"].textContent = site
    ? `분자료 ${countFormat.format(site.receivedMinutes)} / ${countFormat.format(site.expectedMinutes)}건 수신`
    : "";
}

function renderDelta(trend, delta) {
  trend.className = "";
  if (!finite(delta)) {
    trend.textContent = "비교 자료 없음";
  } else if (delta === 0) {
    trend.textContent = "0.0℃ 변동 없음";
  } else {
    const amount = Math.abs(delta);
    const difference = amount < .05 ? "0.1℃ 미만" : `${delta > 0 ? "+" : "−"}${numberFormat.format(amount)}℃`;
    trend.className = delta > 0 ? "rising" : "falling";
    trend.textContent = `${difference} ${delta > 0 ? "상승" : "하락"}`;
  }
}

function renderReference() {
  if (!elements["representative-title"]) return;
  const site = state.reference;
  const summary = site?.summary;
  const latest = site?.referenceDate;
  const station = [site?.area, site?.name].filter(Boolean).join(" ");
  elements["representative-title"].textContent = station || "덕진면 장선리";
  elements["representative-values"].hidden = !latest;
  elements["representative-details"].hidden = !hasReferenceData();
  elements["representative-context"].textContent = latest ? `${fullDate(latest)} 기준 · 일별 실측`
    : site?.hourlyDate ? "시간별 자료만 저장되어 있습니다." : "저장된 덕진면 관측자료가 없습니다.";
  elements["representative-temp"].textContent = valueText(summary?.temperatureMean);
  elements["representative-rain"].textContent = valueText(summary?.rainTotal);
  elements["representative-solar"].textContent = valueText(summary?.solarTotal);
  elements["representative-humidity"].textContent = valueText(summary?.humidityMean);
  elements["representative-humidity-note"].hidden = summary?.humiditySource !== "hourly-24h";
  elements["representative-humidity-note"].textContent = "평균습도는 같은 날의 시간별 24건을 평균한 값입니다.";
  if (site?.sourceName) elements["representative-source"].textContent = `출처: ${site.sourceName}`;
  renderDelta(elements["representative-delta"], summary?.temperatureDelta);
}

function niceStep(span) {
  const raw = span / 4;
  const power = 10 ** Math.floor(Math.log10(raw));
  return Math.max(.1, ([1, 2, 2.5, 5, 10].find(candidate => candidate >= raw / power) ?? 10) * power);
}

function hourLabel(iso) {
  return String(iso ?? "").match(/^\d{4}-\d{2}-\d{2} (\d{2}:\d{2})$/)?.[1] ?? "—";
}

function chartMetric(hourly, rows) {
  const select = elements["metric-select"];
  // Keep the running-cumulative measures distinct from period totals, even after API refresh.
  const choices = hourly
    ? hourlyMetrics.filter((item, index) => index < 2 || rows.some(row => finite(row[item.key])))
    : metrics;
  if (select.options.length !== choices.length
    || choices.some((item, index) => select.options[index]?.value !== item.key)) {
    const previous = select.value;
    select.replaceChildren(...choices.map(item => new Option(item.name, item.key)));
    if (choices.some(item => item.key === previous)) select.value = previous;
  }
  return choices.find(item => item.key === select.value) ?? choices[0];
}

function renderChart() {
  if (!elements["weather-chart"]) return;
  const reference = referenceActive();
  const site = reference ? state.reference : selectedStation();
  const hourly = reference && elements["chart-resolution"].value === "hourly";
  const days = (hourly ? site?.hourly : site?.daily) ?? [];
  const metric = chartMetric(hourly, days);
  const dateLabel = hourly ? hourLabel : shortDate;
  const period = hourly ? fullDate(site?.hourlyDate)
    : days.length ? `${fullDate(days[0].date)} ~ ${fullDate(days.at(-1).date)}` : "";
  const label = hourly ? "시간별" : "최근 7일";
  const svg = elements["weather-chart"];
  const valuesContainer = elements["chart-values"];
  const values = days.map(day => day[metric.key]).filter(finite);
  svg.replaceChildren();
  valuesContainer.replaceChildren();
  valuesContainer.classList.toggle("hourly", hourly);
  valuesContainer.tabIndex = hourly && days.length ? 0 : -1;
  elements["weekly-title"].textContent = `${reference ? "덕진면 대표 관측" : "선택 관찰포"} ${label}`;
  elements["chart-context"].textContent = days.length
    ? `${site.area} ${site.name} · ${period} · ${metric.name} (${metric.unit})`
    : (reference ? "저장된 덕진면 관측자료가 없습니다."
      : emptyVillageMessage() ?? "관측지를 선택하면 일별 추이를 확인할 수 있습니다.");
  elements["chart-note"].textContent = reference
    ? (publicReference() ? "농촌진흥청 일별 관측값입니다. 값을 보정하거나 이상치를 제외하지 않으며, 미제공 값은 채우지 않습니다."
      : hourly ? "저장된 실측값입니다. 누적량은 해당 시각까지의 당일 누적값이며, 자료가 없는 시간은 끊어 표시합니다."
      : "저장된 실측값입니다. 일부 일 평균습도는 시간별 관측 24건의 평균이며, 자료가 없는 날짜는 끊어 표시합니다.")
    : "자료가 없는 날짜는 그래프에서 끊어 표시합니다. 빈 원은 부분 수신 자료입니다.";
  elements["chart-empty"].hidden = Boolean(values.length);
  svg.toggleAttribute("hidden", !values.length);
  elements["chart-empty"].textContent = site
    ? "이 기간에 선택 항목의 집계자료가 없습니다."
    : "표시할 관측자료가 없습니다.";
  if (days.length) {
    for (const day of days) {
      const value = day[metric.key];
      const item = textElement("div", "", `chart-value ${finite(value) ? statusOf(day) : "missing"}`);
      item.setAttribute("aria-label", `${dateLabel(day.date)} ${observedValue(day, metric.key)} ${finite(value) ? metric.unit : "미집계"}`);
      item.append(textElement("small", dateLabel(day.date)), textElement("strong", observedValue(day, metric.key)));
      valuesContainer.append(item);
    }
  }
  if (!values.length) return;
  svg.setAttribute("aria-label", `${site.area} ${site.name} ${label} ${metric.name} 추이, 단위 ${metric.unit}`);
  const width = Math.max(230, Math.floor(elements["chart-container"].clientWidth));
  const height = width > 600 ? 276 : 246;
  svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
  const left = width > 400 ? 66 : 49;
  const right = width - 20;
  const bottom = height - 32;
  const top = 24;
  const low = Math.min(...values);
  const high = Math.max(...values);
  const padding = Math.max((high - low) * .1, .08);
  const lower = metric.nonnegative && !(reference && publicReference() && low < 0) ? 0 : low - padding;
  const upper = Math.max(lower + .1, high + padding);
  const step = niceStep(upper - lower);
  const minTick = Math.floor(lower / step) * step;
  const maxTick = Math.max(minTick + step, Math.ceil(upper / step) * step);
  const x = index => days.length === 1 ? (left + right) / 2 : left + (right - left) * index / (days.length - 1);
  const y = value => bottom - (bottom - top) * (value - minTick) / (maxTick - minTick);
  for (let value = minTick; value <= maxTick + step / 100; value += step) {
    svg.append(
      svgElement("line", {x1: left, y1: y(value), x2: right, y2: y(value), class: "chart-grid"}),
      svgElement("text", {x: left - 9, y: y(value) + 4, class: "chart-label", "text-anchor": "end"},
        valueText(Math.abs(value) < 1e-8 ? 0 : value)),
    );
  }
  svg.append(
    svgElement("line", {x1: left, y1: top, x2: left, y2: bottom, class: "chart-axis"}),
    svgElement("line", {x1: left, y1: bottom, x2: right, y2: bottom, class: "chart-axis"}),
    svgElement("text", {x: left, y: 14, class: "chart-label"}, metric.unit),
  );
  let path = "";
  let previous = false;
  const points = [];
  for (const [index, day] of days.entries()) {
    const showTick = hourly ? index % (width >= 620 ? 3 : 6) === 0 : width >= 480 || index % 2 === 0;
    if (showTick || index === days.length - 1) {
      svg.append(svgElement("text", {x: x(index), y: bottom + 21, class: "chart-label", "text-anchor": "middle"}, dateLabel(day.date)));
    }
    const value = day[metric.key];
    if (!finite(value)) {
      previous = false;
      continue;
    }
    path += `${previous ? "L" : "M"}${x(index)},${y(value)} `;
    previous = true;
    const point = svgElement("circle", {
      cx: x(index), cy: y(value), r: hourly ? 3.8 : 5, class: `chart-point ${statusOf(day)}`,
    });
    const derived = metric.key === "humidityMean" && day.humiditySource === "hourly-24h" ? " · 시간별 24건 평균" : "";
    point.append(svgElement("title", {}, `${dateLabel(day.date)} · ${observedValue(day, metric.key)} ${metric.unit}${derived} · ${statusNames[statusOf(day)]}`));
    points.push(point);
  }
  svg.append(svgElement("path", {d: path.trim(), class: "chart-line"}), ...points);
}

function renderUpdate(update) {
  const updateState = Object.hasOwn(updateNames, update?.state) ? update.state : "unavailable";
  const notice = elements["update-notice"];
  const message = typeof update?.message === "string" ? update.message : "";
  const label = updateNames[updateState];
  notice.dataset.state = updateState;
  notice.hidden = false;
  if (elements["update-state"].textContent !== label) elements["update-state"].textContent = label;
  if (elements["update-message"].textContent !== message) elements["update-message"].textContent = message;
  state.updateState = updateState;
}

function renderReferenceUpdate(update) {
  const notice = elements["representative-update"];
  if (!notice) return;
  const updateState = Object.hasOwn(updateNames, update?.state) ? update.state : "unavailable";
  const message = typeof update?.message === "string" ? update.message : "";
  state.referenceUpdateState = updateState;
  notice.dataset.state = updateState;
  notice.hidden = !message;
  if (notice.textContent !== message) notice.textContent = message;
}

function updateRunning() {
  return state.updateState === "running" || state.referenceUpdateState === "running";
}

function schedulePoll() {
  setTimeout(() => {
    if (updateRunning()) loadSnapshot();
  }, 2000);
}

async function loadSnapshot(initial = false) {
  try {
    let snapshot;
    if (published) {
      snapshot = window.YeongamPages?.snapshot;
    } else {
      const response = initial
        ? await fetch("/api/refresh", {method: "POST", headers: {"X-SFM-Portal": "1"}, cache: "no-store"})
        : await fetch("/api/snapshot", {cache: "no-store"});
      if (!response.ok) throw new Error("snapshot unavailable");
      snapshot = await response.json();
    }
    if (!Array.isArray(snapshot?.stations)) throw new Error("invalid station list");
    state.pollErrors = 0;
    state.lookupFailed = false;
    state.archiveDate = snapshot.referenceDate ?? null;
    elements["reference-date"].textContent = fullDate(snapshot.referenceDate);
    elements["snapshot-time"].textContent = timestamp(snapshot.updatedAt);
    if (elements["table-date"]) elements["table-date"].textContent = snapshot.referenceDate
      ? `${fullDate(snapshot.referenceDate)} 관측자료`
      : "저장된 관측 기준일이 없습니다.";
    elements["request-status"].hidden = snapshot.source !== "empty";
    elements["request-status"].classList.remove("error");
    if (snapshot.source === "empty") {
      elements["request-status"].textContent = "이 PC에 표시할 SFM 저장 관측자료가 없습니다.";
    }
    const stationSignature = JSON.stringify(snapshot.stations);
    const reference = snapshot.referenceStation ?? null;
    const referenceSignature = JSON.stringify(reference);
    const referenceChanged = referenceSignature !== state.referenceSignature;
    if (referenceChanged) {
      state.reference = reference;
      state.referenceSignature = referenceSignature;
      if (!hasReferenceData() && state.chartSource === "reference") state.chartSource = null;
      renderReference();
    }
    if (stationSignature !== state.stationSignature || referenceChanged) {
      state.stations = snapshot.stations;
      state.stationSignature = stationSignature;
      const catalog = analysisStationCatalog();
      if (publicPage && !state.selectedId) {
        const requested = requestedCalendarStations().filter(id => catalog.has(id));
        const explicit = publicQuery.get("station");
        const saved = !requested.length && !publicQuery.has("date") ? storedDefaultStation() : null;
        const initial = catalog.has(explicit) ? explicit : saved;
        if (initial) {
          state.selectedId = initial;
          state.chartSource = initial === publicReference()?.id ? "reference" : "station";
        }
        if (state.analysisStationIds === null) {
          if ((publicPage === "main" || publicPage === "details") && requested.length) state.analysisStationIds = new Set(requested);
          else if (publicPage === "details" && catalog.has(explicit)) state.analysisStationIds = new Set([explicit]);
          else if (saved && !catalog.has(explicit)) state.analysisStationIds = new Set([saved]);
        }
      }
      if (state.analysisStationIds !== null) {
        state.analysisStationIds = new Set([...state.analysisStationIds].filter(id => catalog.has(id)));
      }
      fillFilters();
      applyFilters();
      window.YeongamMonthlyRain?.setCatalog?.(state.stations, state.reference);
    }
    syncAnalysisStations();
    renderPublicDayDetail();
    if (publicPage === "details") {
      window.YeongamComparison?.start({
        ...window.YeongamPages, requested: requestedCalendarStations(),
        initialId: publicQuery.get("station") || storedDefaultStation() || state.selectedId, date: publicQuery.get("date"),
      });
      window.YeongamRainAnalysis?.start({
        ...window.YeongamPages, query: publicQuery,
        selectFields() {
          state.analysisStationIds = allFieldStationIds();
          state.draftStationIds = undefined;
          updateAnalysisSelection({clearCalendarOverride: true});
        },
      });
    }
    if (initialCalendarLink) {
      const month = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(publicQuery.get("month") ?? "");
      if (month) window.YeongamMonthlyRain?.showMonth?.(Number(month[1]), Number(month[2]));
      initialCalendarLink = false;
    }
    if (!published) renderUpdate(snapshot.update);
    renderReferenceUpdate(snapshot.referenceUpdate);
    if (updateRunning()) schedulePoll();
  } catch {
    if (updateRunning()) {
      state.pollErrors += 1;
      const waiting = state.pollErrors <= 2;
      const status = waiting ? {state: "running", message: "갱신 상태를 다시 확인 중입니다."}
        : {state: "error", message: "갱신 상태를 확인하지 못했습니다. 페이지를 새로고침해 주세요."};
      if (state.updateState === "running") renderUpdate(status);
      if (state.referenceUpdateState === "running") renderReferenceUpdate(status);
      if (waiting) schedulePoll();
      return;
    }
    state.lookupFailed = true;
    elements["request-status"].hidden = false;
    elements["request-status"].classList.add("error");
    elements["request-status"].textContent = published
      ? "공개용 자료를 불러오지 못했습니다. 페이지를 새로고침해 주세요."
      : "저장된 관측자료를 불러오지 못했습니다. 로컬 서버와 SFM 저장소 상태를 확인한 뒤 페이지를 새로고침해 주세요.";
    if (elements["station-count"]) elements["station-count"].textContent = "관측소의 자료 상태를 확인할 수 없습니다.";
    renderMap();
    renderTable("관측자료 조회 실패");
    renderSelected();
    renderReference();
    renderObservationView();
    renderStationPicker();
  }
}

for (const id of ["area-filter", "network-filter"]) {
  elements[id]?.addEventListener("change", () => {
    const area = elements["area-filter"].value;
    state.chartSource = area && area === state.reference?.area && hasReferenceData()
      && !elements["network-filter"].value ? "reference" : "station";
    applyFilters();
  });
}
elements["station-picker-all"]?.addEventListener("click", () => {
  setPickerSelection(allPickerStationIds());
});
elements["station-picker-default"]?.addEventListener("click", () => {
  setPickerSelection(null);
});
elements["station-picker-clear"]?.addEventListener("click", () => {
  setPickerSelection(new Set());
  elements["station-picker-all"]?.focus();
});
const stationPicker = elements["station-picker"];
if (stationPicker) {
  stationPicker.addEventListener("toggle", () => {
    if (!stationPicker.open && state.draftStationIds !== undefined) {
      state.draftStationIds = undefined;
      renderStationPicker();
    }
  });
  elements["station-picker-apply"]?.addEventListener("click", () => {
    if (state.draftStationIds !== undefined) state.analysisStationIds = state.draftStationIds;
    state.draftStationIds = undefined;
    if (publicPage === "main" && state.analysisStationIds?.size === 1) select([...state.analysisStationIds][0]);
    updateAnalysisSelection({clearCalendarOverride: true});
    stationPicker.open = false;
    const resultId = publicPage === "details" ? "monthly-rain" : "observation-calendar";
    const section = document.getElementById(resultId);
    const heading = document.getElementById(`${resultId}-title`);
    heading?.setAttribute("tabindex", "-1");
    heading?.focus?.({preventScroll: true});
    section?.scrollIntoView?.({block: "start"});
  });
  stationPicker.addEventListener("keydown", event => {
    if (event.key !== "Escape" || !stationPicker.open) return;
    event.preventDefault();
    stationPicker.open = false;
    elements["station-picker-trigger"]?.focus();
  });
  document.addEventListener("click", event => {
    if (stationPicker.open && !stationPicker.contains(event.target)
      && !event.target?.closest?.('a[href="#station-picker"]')) stationPicker.open = false;
  });
}
elements["detail-station-select"]?.addEventListener("change", event => select(event.target.value));
elements["selected-station-default-save"]?.addEventListener("click", saveSelectedDefaultStation);
elements["chart-source"]?.addEventListener("change", event => {
  state.chartSource = event.target.value;
  renderObservationView();
  updateMapSelection();
});
document.getElementById("selected-deokjin-default")?.addEventListener("click", () => {
  if (!publicDeokjinDay()) return;
  state.chartSource = null;
  updateSelection();
  document.getElementById("selected-weather-link")?.focus();
});
elements["chart-resolution"]?.addEventListener("change", renderChart);
elements["representative-details"]?.addEventListener("click", selectReference);
elements["metric-select"]?.addEventListener("change", renderChart);
const resizeObserver = new ResizeObserver(entries => {
  for (const entry of entries) {
    if (entry.target === elements["chart-container"]) renderChart();
    if (entry.target === elements["observation-map"]) {
      renderMap();
      updateMapSelection();
    }
  }
});
for (const id of ["chart-container", "observation-map"]) if (elements[id]) resizeObserver.observe(elements[id]);
setupVillageSearch();
setupMapZoom();
const viewerOnly = document.documentElement?.dataset?.portalMode === "viewer";
if (viewerOnly) document.getElementById("portal-mode-label").textContent = "조회 전용";
let initialCalendarLink = publicPage === "main";
const detailAnchors = new Set(["#weekly", "#daily", "#monthly-rain"]);
if (publicPage === "main" && detailAnchors.has(window.location.hash)) {
  window.location.replace(`./details.html${window.location.search}${window.location.hash}`);
} else {
  loadSnapshot(!viewerOnly && !published);
}
