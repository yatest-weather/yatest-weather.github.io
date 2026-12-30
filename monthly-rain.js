(() => {
  "use strict";

  const RDA_ID = "rda-526821A001";
  const SVG_NS = "http://www.w3.org/2000/svg";
  const WEEKDAYS = ["월", "화", "수", "목", "금", "토", "일"];
  const MIN_YEAR = 2000;
  const KST_OFFSET = 9 * 60 * 60 * 1000;
  const RAIN_STAGE_LIMITS = [30, 80];
  const RAIN_DAY_MIN_MM = 0.1;
  const published = document.documentElement?.dataset?.portalMode === "published";
  const publicCalendar = published && ["calendar", "main"].includes(document.documentElement.dataset.publicPage);
  const publicArchive = published && window.YeongamPages?.snapshot?.source === "observations";
  const original = published && window.YeongamRdaOriginal?.source === "rda-daily-original"
    ? window.YeongamRdaOriginal : null;
  const originalRows = new Map((original?.rows ?? []).map(row => [row.date, row.cells]));
  const originalLatest = original?.rows.at(-1)?.date ?? "";
  const finite = value => typeof value === "number" && Number.isFinite(value);
  const observedRain = value => finite(value) && value >= 0;
  const displayNumber = value => finite(value) ? value.toFixed(1) : "—";
  const positiveLabel = value => value > 0 && value < 0.1 ? "<0.1" : displayNumber(value);
  const missingEndpoint = new Error("monthly route missing");
  const restartHint = "이 웹 서버에 월별 조회 기능이 없습니다. 서버를 다시 실행한 뒤 새로고침하세요.";

  function dailyRainLabel(value) {
    const amount = positiveLabel(value);
    const boundary = RAIN_STAGE_LIMITS.find(limit => value < limit && Number(amount) === limit);
    if (!boundary) return amount;
    const morePrecise = value.toFixed(2);
    return Number(morePrecise) < boundary ? morePrecise : `<${boundary}`;
  }

  function kstDate() {
    return new Date(Date.now() + KST_OFFSET).toISOString().slice(0, 10);
  }

  function monthLength(year, month) {
    return new Date(Date.UTC(year, month, 0)).getUTCDate();
  }

  function monthOffset(year, month) {
    return (new Date(Date.UTC(year, month - 1, 1)).getUTCDay() + 6) % 7;
  }

  function weatherKind(rainTotal) {
    if (!observedRain(rainTotal)) return null;
    if (rainTotal === 0) return "sun";
    const [moderate, heavy] = RAIN_STAGE_LIMITS;
    return rainTotal < moderate ? "rain1" : rainTotal < heavy ? "rain2" : "rain3";
  }

  const labels = {
    rain1: "강수 1단계", rain2: "강수 2단계", rain3: "강수 3단계",
    sun: "무강수 (0 mm)",
  };

  function dom(name, className, value) {
    const element = document.createElement(name);
    if (className) element.className = className;
    if (value !== undefined) element.textContent = value;
    return element;
  }

  function svg(name, attrs, value) {
    const element = document.createElementNS(SVG_NS, name);
    Object.entries(attrs || {}).forEach(([key, attribute]) => element.setAttribute(key, String(attribute)));
    if (value !== undefined) element.textContent = value;
    return element;
  }

  function weatherIcon(kind, decorative = false) {
    const mark = svg("svg", {class: `mr-weather-symbol mr-weather-${kind}`, viewBox: "0 0 56 43", focusable: "false"});
    if (decorative) mark.setAttribute("aria-hidden", "true");
    else {
      mark.setAttribute("role", "img");
      mark.setAttribute("aria-label", labels[kind]);
    }
    if (kind === "sun") {
      mark.append(svg("circle", {cx: 28, cy: 21.5, r: 7.5, class: "mr-sun-center"}));
      mark.append(svg("path", {d: "M28 6v5m0 21v5M12.5 21.5h5m21 0h5M17 10.5l3.5 3.5m15 15l3.5 3.5m0-22l-3.5 3.5m-15 15L17 32.5", class: "mr-sun-rays"}));
      return mark;
    }
    mark.append(svg("path", {d: "M15.5 28a8 8 0 0 1-1.1-15.9 11.8 11.8 0 0 1 22.2-2.6A9.4 9.4 0 0 1 41 28z", class: "mr-cloud-shape"}));
    const dropXs = {rain1: [28], rain2: [23, 33], rain3: [18, 28, 38]}[kind] || [];
    dropXs.forEach((x, i) => {
      const y = 31 + (dropXs.length === 3 && i === 1 ? 2 : 0);
      mark.append(svg("path", {d: "M0 0c1 1.7 2.6 3.5 2.6 5.2a2.6 2.6 0 1 1-5.2 0C-2.6 3.5-1 1.7 0 0z", transform: `translate(${x} ${y})`, class: "mr-raindrop"}));
    });
    return mark;
  }

  function control(labelText, element, className = "mr-control") {
    const label = dom("label", className);
    label.append(dom("span", "", labelText), element);
    return label;
  }

  function labelForMonth(summary, withCoverage = false) {
    if (!summary || summary.status === "future") return publicArchive ? "공개 전" : "미도래";
    const limit = summary.asOf ? Number(summary.asOf.slice(-2)) : summary.expectedDays;
    if (finite(summary.rainTotal)) {
      const total = `${positiveLabel(summary.rainTotal)} mm`;
      return summary.status === "inProgress" ? `${total} (${limit}일까지)` : total;
    }
    if (summary.status === "partial") {
      return withCoverage ? `자료 부족 (${summary.observedDays}/${summary.expectedDays}일)` : "자료 부족";
    }
    return "자료 없음";
  }

  const chartRoot = document.getElementById("monthly-rain-content");
  const calendarRoot = document.getElementById("observation-calendar-content");
  if (!chartRoot && !calendarRoot) return;
  const calendarHeading = publicCalendar ? document.getElementById("observation-calendar-title") : null;

  const today = kstDate();
  const [currentYear, currentMonth] = today.split("-").map(Number);
  const state = {ids: [], names: new Map(), referenceLatest: "", latest: "", year: currentYear,
    annualYearChanged: false, independentViews: !chartRoot || !calendarRoot,
    calendarIds: [], calendarLatest: "", calendarOverride: null, calendarYear: currentYear,
    month: currentMonth, calendarDateChanged: false, compare: false, annual: null, calendar: null,
    annualJob: null, calendarJob: null, annualVisible: !window.IntersectionObserver,
    calendarVisible: !window.IntersectionObserver};

  function makeYearField(label) {
    const field = dom("select");
    field.setAttribute("aria-label", label);
    for (let year = currentYear; year >= MIN_YEAR; year--) {
      const option = dom("option", "", `${year}년`);
      option.value = year;
      field.append(option);
    }
    return field;
  }

  const yearField = makeYearField("월별 강수량 조회 연도");
  const compare = dom("input");
  compare.type = "checkbox";
  const chartTools = dom("div", "mr-toolbar");
  const yearSelect = dom("span", "select-wrap");
  yearSelect.append(yearField);
  const chartNames = dom("p", "mr-sources");
  const stationColors = ["#15665a", "#2867aa", "#c45320", "#7754ac", "#b92d66", "#007b91", "#806218"];
  function segmented(label, options, onChoice) {
    const group = dom("div", "mr-choice");
    group.setAttribute("role", "group");
    group.setAttribute("aria-label", label);
    const buttons = options.map(([key, text], i) => {
      const button = dom("button", "", text);
      button.type = "button";
      button.setAttribute("aria-pressed", String(i === 0));
      button.addEventListener("click", () => {
        buttons.forEach(el => el.setAttribute("aria-pressed", String(el === button)));
        onChoice(key);
      });
      group.append(button);
      return button;
    });
    return group;
  }
  let byStation = false, samePeriod = true;
  const grouping = segmented("여러 지점 표시 방식", [["average", "지점 평균"], ["stations", "지역별 나란히"]], key => {
    byStation = key === "stations";
    syncHeadings();
    renderAnnual();
  });
  const comparison = segmented("전년 비교 기준", [["same", "동기간"], ["full", "월 전체"]], key => {
    samePeriod = key === "same";
    renderAnnual();
  });
  chartTools.append(control("조회 연도", yearSelect), grouping, control("전년과 비교", compare, "mr-compare"), comparison);
  const chartBody = dom("div", "mr-chart-body");
  chartRoot?.replaceChildren(chartTools, chartNames, chartBody);

  const monthStrip = dom("div", "mr-month-strip");
  monthStrip.setAttribute("role", "group");
  monthStrip.setAttribute("aria-label", "달력 월 선택");
  const monthButtons = Array.from({length: 12}, (_item, index) => {
    const month = index + 1;
    const button = dom("button", "mr-month-chip", `${month}월`);
    button.type = "button";
    button.addEventListener("click", () => showMonth(state.calendarYear, month));
    monthStrip.append(button);
    return button;
  });

  const calendarYear = makeYearField("관측 달력 연도");
  const calendarYearSelect = dom("span", "select-wrap mr-calendar-year");
  calendarYearSelect.append(calendarYear);
  const monthText = dom("h3", "mr-month-title");
  monthText.setAttribute("aria-live", "polite");
  const previous = dom("button", "mr-month-step", "이전 달");
  const advance = dom("button", "mr-month-step", "다음 달");
  previous.type = advance.type = "button";
  const monthNav = dom("div", "mr-month-nav");
  const monthStep = dom("div", "mr-month-controls");
  monthStep.append(previous, monthText, advance);
  const representativeButton = publicCalendar ? dom("button", "mr-month-step mr-representative", "영암 대표 기상 [덕진면]") : null;
  if (representativeButton) {
    representativeButton.type = "button";
    representativeButton.addEventListener("click", () => {
      const [year, month] = representativeLatest().split("-").map(Number);
      showMonth(year, month, [RDA_ID]);
    });
    const sources = dom("div", "mr-calendar-source-controls");
    sources.append(representativeButton, calendarYearSelect);
    monthNav.append(sources, monthStep);
  } else {
    monthNav.append(calendarYearSelect, monthStep);
  }
  const calendarNames = dom("p", "mr-sources");
  const calendarBody = dom("div", "mr-calendar-body");
  calendarRoot?.replaceChildren(monthStrip, monthNav, calendarNames, calendarBody);

  function stationName(id) {
    return state.names.get(id) || (id === RDA_ID ? "덕진면 장선리" : `관측소 ${id}`);
  }

  const isDeokjinOnly = ids => ids.length === 1 && ids[0] === RDA_ID;

  function headingText(ids) {
    if (!ids.length) return "지도에서 관측지를 선택하세요.";
    if (originalLatest && isDeokjinOnly(ids)) return "덕진면 · 농촌진흥청";
    if (ids.join() === "11,12,13,14,15,16") return "전체 관찰포 6곳 평균";
    const names = ids.map(stationName).join(", ");
    return ids.length === 1 ? names : `선택 ${ids.length}개 지점 평균 · ${names}`;
  }

  const calendarStationIds = () => state.calendarOverride ?? state.calendarIds;
  const hasCalendarRain = value => published && calendarStationIds().includes(RDA_ID) ? finite(value) : observedRain(value);
  const representativeLatest = () => originalLatest || state.referenceLatest
    || (isDeokjinOnly(state.calendarIds) ? state.calendarLatest : "");

  const subscribers = new Set();
  function notifySelection(fn) {
    fn({ids: [...state.ids], names: new Map(state.names), year: state.year, latest: state.latest});
  }

  function syncHeadings() {
    yearField.value = state.year;
    grouping.hidden = state.ids.length < 2;
    comparison.hidden = !state.compare;
    calendarYear.value = state.calendarYear;
    monthText.textContent = `${state.calendarYear}년 ${state.month}월`;
    if (calendarHeading) calendarHeading.textContent = `${state.month}월 기상 관측 캘린더`;
    if (representativeButton) {
      representativeButton.disabled = !representativeLatest();
      representativeButton.setAttribute("aria-pressed", String(isDeokjinOnly(calendarStationIds())));
    }
    monthButtons.forEach((button, index) => {
      const month = index + 1;
      button.disabled = state.calendarYear === currentYear && month > currentMonth;
      button.setAttribute("aria-pressed", String(month === state.month));
    });
    const activeMonth = monthButtons[state.month - 1];
    if (monthStrip.clientWidth && activeMonth.offsetLeft < monthStrip.scrollLeft) {
      monthStrip.scrollLeft = activeMonth.offsetLeft;
    } else if (monthStrip.clientWidth && activeMonth.offsetLeft + activeMonth.offsetWidth > monthStrip.scrollLeft + monthStrip.clientWidth) {
      monthStrip.scrollLeft = activeMonth.offsetLeft + activeMonth.offsetWidth - monthStrip.clientWidth;
    }
    [[chartNames, state.ids], [calendarNames, calendarStationIds()]].forEach(([host, ids]) => {
      const link = dom("a", "", "관측지 변경");
      link.href = "#station-picker";
      link.addEventListener("click", () => {
        const selector = document.getElementById("station-picker");
        if (selector?.tagName === "DETAILS") selector.open = true;
      });
      const separate = host === chartNames && byStation && ids.length > 1;
      if (host === chartNames) link.textContent = "관측지 추가·변경";
      host.replaceChildren(dom("span", "", separate ? `선택한 관측지 ${ids.length}곳` : headingText(ids)), link);
      if (host === calendarNames && !publicCalendar && originalLatest && !isDeokjinOnly(ids)) {
        const useDeokjin = dom("button", "mr-month-step", "덕진면 보기");
        useDeokjin.type = "button";
        useDeokjin.addEventListener("click", () => showMonth(state.calendarYear, state.month, [RDA_ID]));
        host.append(useDeokjin);
      }
    });
    previous.disabled = state.calendarYear === MIN_YEAR && state.month === 1;
    advance.disabled = state.calendarYear === currentYear && state.month === currentMonth;
    compare.disabled = state.year === MIN_YEAR;
    subscribers.forEach(notifySelection);
  }

  function message(body, value, retry) {
    const status = dom("p", "mr-message", value);
    status.setAttribute("role", "status");
    body.replaceChildren(status);
    if (retry) {
      const button = dom("button", "mr-month-step mr-retry", "다시 불러오기");
      button.type = "button";
      button.addEventListener("click", retry);
      body.append(button);
    }
  }

  function view(node, label) {
    const host = dom("div", "mr-scroll");
    host.tabIndex = 0;
    host.setAttribute("role", "region");
    host.setAttribute("aria-label", label);
    host.append(node);
    return host;
  }

  const annualByMonth = result => new Map((result?.months || []).map(summary => [summary.month, summary]));

  function calendarHref(month) {
    const date = `${state.year}-${String(month).padStart(2, "0")}`;
    return `./?month=${date}&stations=${state.ids.map(encodeURIComponent).join(",")}#observation-calendar`;
  }

  // A group is either one site or the original multi-site daily average.
  function plotGroups(current, prior) {
    const groups = !byStation || state.ids.length < 2
      ? [{name: state.ids.length > 1 ? "선택 평균" : stationName(state.ids[0]), current, before: prior, ids: state.ids}]
      : state.ids.map((id, index) => ({
        name: stationName(id), color: stationColors[index], ids: [id],
        current: current.series?.find(row => row.stationId === id),
        before: prior?.series?.find(row => row.stationId === id),
      }));
    return groups.map(group => {
      const now = annualByMonth(group.current);
      const before = annualByMonth(group.before);
      const cutoff = state.annual.cutoff;
      if (state.compare && samePeriod && cutoff) {
        for (const [month, row] of before) {
          if (month > cutoff.month) before.set(month, {month, status: "future", rainTotal: null});
          else if (month === cutoff.month && cutoff.partial) before.set(month, cutoff.partial.get(group.ids.join()));
        }
      }
      return {...group, now, before};
    });
  }

  function monthlyChart(groups) {
    const bars = groups.flatMap(group => [
      {group, key:"current", rows:group.now, year:state.year},
      ...(state.compare ? [{group, key:"prior", rows:group.before, year:state.year - 1}] : []),
    ]);
    const measurements = bars.flatMap(item => [...item.rows.values()]).map(row => row?.rainTotal).filter(finite);
    const max = Math.max(5, ...measurements);
    const power = 10 ** Math.floor(Math.log10(max / 4));
    const step = power * ([1, 2, 2.5, 5, 10].find(tick => tick * power * 4 >= max) || 10);
    const ceiling = 4 * step;
    const label = state.compare ? `${state.year}년과 전년의 월별 강수량 비교, 단위 mm` : `${state.year}년 월별 강수량, 단위 mm`;
    const width = Math.max(864, 72 + 12 * (bars.length * 9 + 12));
    const plot = svg("svg", {class: "mr-plot", viewBox: `0 0 ${width} 245`, role: "img", "aria-label": label,
      style: `min-width:${Math.round(width * .8)}px`});
    const left = 55, right = width - 17, top = 20, baseline = 201, gap = (right - left) / 12;
    const slot = Math.min(24, (gap - 12) / bars.length);
    const barWidth = Math.min(20, slot - 1.5);
    for (let tick = 0; tick <= 4; tick++) {
      const ordinate = baseline - tick * (baseline - top) / 4;
      plot.append(svg("line", {x1: left, y1: ordinate, x2: right, y2: ordinate, class: "mr-gridline"}));
      plot.append(svg("text", {x: left - 9, y: ordinate + 4, "text-anchor": "end", class: "mr-axis"}, Math.round(tick * step * 10) / 10));
    }
    plot.append(svg("text", {x: 17, y: 13, class: "mr-axis"}, "mm"));
    for (let month = 1; month <= 12; month++) {
      const center = left + (month - 0.5) * gap;
      const group = svg("g", {class: "mr-plot-month"});
      const values = bars.map(bar => `${bar.group.name} ${bar.year}년 ${labelForMonth(bar.rows.get(month), true)}`);
      group.append(svg("title", {}, [`${month}월`, ...values].join("\n")));
      const rect = svg("rect", {x: center - gap / 2, y: top, width: gap, height: baseline + 30 - top, class: "mr-plot-hit"});
      group.append(rect);
      bars.forEach(({group:station, key, rows}, i) => {
        const row = rows.get(month);
        const x = center + (i + .5 - bars.length / 2) * slot;
        if (finite(row?.rainTotal)) {
          const height = Math.max(2, (baseline - top) * row.rainTotal / ceiling);
          const color = station.color || stationColors[0];
          group.append(svg("rect", {x: x - barWidth / 2, y: baseline - height, width: barWidth, height, rx: 1.4,
            style: `fill:${color};fill-opacity:${key === "prior" ? .21 : 1};stroke:${color}`,
            class: `mr-bar-${key}${row.status === "inProgress" ? " mr-bar-in-progress" : ""}`}));
        } else if (row?.status !== "future") {
          group.append(svg("text", {x, y: baseline - 4, "text-anchor": "middle", class: "mr-missing-mark",
            style: `font-size:${Math.min(14,slot)}px`}, "×"));
        }
      });
      group.append(svg("text", {x: center, y: baseline + 24, "text-anchor": "middle", class: "mr-axis"}, `${month}월`));
      if (!calendarRoot && validMonth(state.year, month)) {
        const jump = svg("a", {href: calendarHref(month), "aria-label": `${state.year}년 ${month}월 관측 달력 보기`});
        jump.append(group);
        plot.append(jump);
      } else {
        if (calendarRoot && validMonth(state.year, month)) group.addEventListener("click", () => showAnnualMonth(month));
        plot.append(group);
      }
    }
    return view(plot, "월별 강수량 막대그래프");
  }

  function monthlyTable(current, before) {
    const table = dom("table", "mr-month-table");
    const caption = dom("caption", "visually-hidden", "월별 강수량 상세값과 자료 상태");
    const head = dom("thead");
    const header = dom("tr");
    ["월", `${state.year}년`, ...(state.compare ? [`${state.year - 1}년`] : [])].forEach(value => {
      const cell = dom("th", "", value);
      cell.scope = "col";
      header.append(cell);
    });
    head.append(header);
    const content = dom("tbody");
    for (let month = 1; month <= 12; month++) {
      const row = dom("tr");
      const monthCell = dom("th");
      monthCell.scope = "row";
      const available = validMonth(state.year, month);
      const jump = dom(!calendarRoot && available ? "a" : "button", "mr-month-link", `${month}월`);
      if (!calendarRoot && available) {
        jump.href = calendarHref(month);
      } else {
        jump.type = "button";
        jump.disabled = !available;
        jump.addEventListener("click", () => showAnnualMonth(month));
      }
      jump.setAttribute("aria-label", `${state.year}년 ${month}월 관측 달력 보기`);
      monthCell.append(jump);
      row.append(monthCell);
      [current.get(month), ...(state.compare ? [before.get(month)] : [])].forEach(value => {
        const cell = dom("td", "", labelForMonth(value, true));
        cell.dataset.status = value?.status || "missing";
        row.append(cell);
      });
      content.append(row);
    }
    table.append(caption, head, content);
    return view(table, "월별 강수량 수치 목록");
  }

  function renderAnnual() {
    if (!state.annual) return;
    const {current: result, previous: prior, cutoff} = state.annual;
    const groups = plotGroups(result, prior);
    const mean = groups.length === 1 ? groups[0] : null;
    const legend = dom("div", "mr-plot-legend");
    if (!mean) {
      for (const group of groups) {
        const key = dom("span", "mr-key-site", group.name);
        key.setAttribute("style", "--mr-site:" + group.color);
        legend.append(key);
      }
    }
    legend.append(dom("span", "mr-key-current", `${state.year}년`));
    if (state.compare) legend.append(dom("span", "mr-key-prior", `${state.year - 1}년`));
    legend.append(dom("span", "mr-key-status", "× 자료 부족·없음"));
    const timing = cutoff && state.compare ? (!cutoff.month
      ? `${state.year}년은 아직 공개된 날짜가 없습니다.`
      : samePeriod
        ? `두 해 모두 ${cutoff.month}월 ${cutoff.days}일까지 비교합니다.`
        : `${state.year}년은 ${cutoff.month}월 ${cutoff.days}일까지, ${state.year - 1}년은 월 전체를 표시합니다.`) : "";
    const note = dom("p", "mr-note", [timing, "점선 막대는 월 중간까지의 누적값입니다. 해당 날짜에 빠진 강수량이 있으면 합계를 표시하지 않습니다."].filter(Boolean).join(" "));
    const hint = groups.length > 1 ? [dom("p", "mr-drag-tip", "그래프를 좌우로 밀면 다른 달을 볼 수 있습니다.")] : [];
    chartBody.replaceChildren(legend, ...hint, monthlyChart(groups), note);
    if (mean) {
      const details = dom("details", "mr-table-details");
      details.append(dom("summary", "", "월별 수치와 자료 상태 보기"), monthlyTable(mean.now, mean.before));
      chartBody.append(details);
    }
    if (state.ids.length > 1 && result.series?.length) {
      const stations = dom("details", "mr-table-details");
      stations.append(dom("summary", "", "관측지별 월별 수치 보기"));
      const table = dom("table", "mr-station-table");
      const head = dom("thead");
      const headers = dom("tr");
      const sources = mean
        ? result.series.map(series => ({name: stationName(series.stationId), now: annualByMonth(series)}))
        : groups;
      const columns = sources.flatMap(group => [
        [group.name, group.now, state.year], ...(!mean && state.compare ? [[group.name, group.before, state.year-1]] : []),
      ]);
      const corner = dom("th", "", "월");
      corner.scope = "col";
      headers.append(corner);
      columns.forEach(([name, , year]) => {
        const column = dom("th", "", name);
        column.scope = "col";
        column.append(dom("span", "mr-table-year", `${year}년`));
        headers.append(column);
      });
      head.append(headers);
      const rows = dom("tbody");
      for (let month = 1; month <= 12; month++) {
        const row = dom("tr");
        const heading = dom("th", "", `${month}월`);
        heading.scope = "row";
        row.append(heading, ...columns.map(([, summaries]) => dom("td", "", labelForMonth(summaries.get(month), true))));
        rows.append(row);
      }
      table.append(head, rows);
      stations.append(view(table, "월별 관측지별 수치 목록"));
      chartBody.append(stations);
    }
  }

  function dayDetailHref(date, row) {
    if (!publicCalendar || !["complete", "partial"].includes(row?.status)) return "";
    const ids = calendarStationIds();
    const hasReading = row.originalCells
      ? [0, 1, 2, 6].some(index => numberFromOriginal(row.originalCells[index]) !== null)
      : [row.temperatureMean, row.temperatureMax, row.temperatureMin].some(finite) || hasCalendarRain(row.rainTotal);
    return ids.length && hasReading
      ? `./details.html?date=${date}&stations=${ids.map(encodeURIComponent).join(",")}#day-detail`
      : "";
  }

  function calendarDay(tableCell, day, row) {
    const future = row?.status === "future";
    tableCell.dataset.state = row?.status || "missing";
    const date = dom("time", "mr-date", String(day));
    date.dateTime = `${state.calendarYear}-${String(state.month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    const detailHref = dayDetailHref(date.dateTime, row);
    if (detailHref) {
      tableCell.classList.add("mr-day-linked");
      const link = dom("a", "mr-day-link");
      link.href = detailHref;
      link.setAttribute("aria-label", `${state.calendarYear}년 ${state.month}월 ${day}일 상세 관측 보기`);
      link.append(date);
      tableCell.append(link);
    } else {
      tableCell.append(date);
    }
    if (future || !row || row.status === "missing") {
      const pending = date.dateTime === today ? "집계 전" : publicArchive && date.dateTime < today ? "공개 전" : "미도래";
      tableCell.append(dom("span", "mr-day-status", future ? pending : "자료 없음"));
      return;
    }
    const raw = row.originalCells;
    const kind = weatherKind(raw ? numberFromOriginal(raw[6]) : row.rainTotal);
    const snapshot = dom("div", "mr-day-snapshot");
    if (kind) snapshot.append(weatherIcon(kind));
    const temperature = dom("div", "mr-day-temp");
    [["mr-temp-mean", "평균", row.temperatureMean], ["mr-temp-max", "최고", row.temperatureMax],
      ["mr-temp-min", "최저", row.temperatureMin]].forEach(([type, label, value], index) => {
      const line = dom("span", `mr-temp-line ${type}`);
      line.append(dom("span", "mr-temp-label", label), dom("span", "mr-temp-value",
        raw ? raw[index] ?? "" : finite(value) ? `${displayNumber(value)}°` : "—"));
      temperature.append(line);
    });
    snapshot.append(temperature);
    tableCell.append(snapshot);
    if (raw) {
      const amount = dom("span", "mr-day-rain");
      amount.append(dom("span", "", "강수 "), dom("span", "mr-raw-rain", raw[6] ?? ""));
      tableCell.append(amount);
    } else {
      tableCell.append(dom("span", "mr-day-rain", `강수 ${hasCalendarRain(row.rainTotal) ? `${row.rainTotal < 0 ? displayNumber(row.rainTotal) : dailyRainLabel(row.rainTotal)} mm` : "—"}`));
    }
    if (row.status === "partial") tableCell.append(dom("span", "mr-day-status", "일부 자료 누락"));
  }

  function renderCalendar() {
    if (!state.calendar) return;
    const days = new Map(state.calendar.days.map(row => [Number(row.date.slice(-2)), row]));
    const count = monthLength(state.calendarYear, state.month);
    const offset = monthOffset(state.calendarYear, state.month);
    const table = dom("table", "mr-calendar");
    const head = dom("thead");
    const weekdays = dom("tr");
    WEEKDAYS.forEach(name => {
      const weekday = dom("th", "", name);
      weekday.scope = "col";
      weekdays.append(weekday);
    });
    head.append(weekdays);
    const body = dom("tbody");
    for (let week = 0; week < Math.ceil((count + offset) / 7); week++) {
      const row = dom("tr");
      for (let weekday = 0; weekday < 7; weekday++) {
        const index = week * 7 + weekday - offset + 1;
        const cell = dom("td", "mr-day");
        if (index > 0 && index <= count) calendarDay(cell, index, days.get(index));
        else {
          cell.classList.add("mr-outside");
          const date = new Date(Date.UTC(state.calendarYear, state.month - 1, index));
          const faded = dom("time", "mr-date", String(date.getUTCDate()));
          faded.dateTime = date.toISOString().slice(0, 10);
          faded.setAttribute("aria-hidden", "true");
          cell.append(faded);
        }
        row.append(cell);
      }
      body.append(row);
    }
    table.append(dom("caption", "visually-hidden", `${state.calendarYear}년 ${state.month}월 지점별 관측 달력`), head, body);
    const legend = dom("ul", "mr-weather-legend");
    const [moderate, heavy] = RAIN_STAGE_LIMITS;
    const legendRows = [["sun", "0 mm (무강수)"], ["rain1", `0 초과~${moderate} mm 미만`],
      ["rain2", `${moderate}~${heavy} mm 미만`], ["rain3", `${heavy} mm 이상`]];
    legendRows.forEach(([type, value]) => {
      const item = dom("li");
      item.append(weatherIcon(type, true), dom("span", "", value));
      legend.append(item);
    });
    const legendRow = publicCalendar ? dom("div", "mr-calendar-legend-row") : legend;
    if (publicCalendar) legendRow.append(legend, dom("span", "mr-metric-key", "기온 ℃ · 강수 mm"));
    const note = dom("p", "mr-note", "해 아이콘은 강수량이 0 mm인 날의 표시이며, 실제 하늘 상태를 뜻하지 않습니다. 자료가 없으면 아이콘을 표시하지 않습니다.");
    if (state.calendar.original && !publicCalendar) {
      const source = dom("p", "mr-calendar-coverage", "기온 ℃ · 강수 mm · 출처: 농촌진흥청");
      calendarBody.replaceChildren(source, view(table, "요일별 덕진면 관측 달력"), legendRow, note);
      return;
    }
    const elapsed = [...days.values()].filter(row => row.status !== "future");
    const knownRain = elapsed.filter(row => row.status !== "missing" && hasCalendarRain(row.rainTotal));
    const confirmed = elapsed.filter(row => row.status === "complete").length;
    const period = elapsed.length ? `관측 완료 ${confirmed}/${elapsed.length}일` : "아직 집계할 날짜가 없습니다.";
    const rainDays = knownRain.length ? ` · 강수일수 ${knownRain.filter(row => row.rainTotal >= RAIN_DAY_MIN_MM).length}일 (강수량 확인 ${knownRain.length}일)` : "";
    const rainSum = knownRain.reduce((sum, row) => sum + row.rainTotal, 0);
    const rainGap = knownRain.length && knownRain.length < elapsed.length ? " (확인 자료만)" : "";
    const monthlyRain = knownRain.length ? `${displayNumber(rainSum)} mm${rainGap}` : "—";
    const coverage = dom("p", "mr-calendar-coverage", `${period}${rainDays} · ${state.month}월 누적 강수량 ${monthlyRain}`);
    calendarBody.replaceChildren(coverage, view(table, "요일별 관측 달력"), legendRow, note);
    if (calendarStationIds().length > 1) calendarBody.append(dom("p", "mr-note", "평균·최고·최저기온과 강수량은 각각 지점별 일 대표값의 평균입니다. 지점 하나라도 해당 값이 빠지면 평균을 표시하지 않습니다."));
  }

  async function requestYear(ids, year, month, signal) {
    if (published) {
      return window.YeongamPages.monthly(ids, year, month);
    }
    const search = new URLSearchParams({stations: ids.join(","), year: String(year)});
    if (month) search.set("month", String(month));
    const response = await fetch(`/api/monthly?${search}`, {signal, cache: "no-store"});
    if (response.status === 404) throw missingEndpoint;
    if (!response.ok) throw new Error("monthly observations unavailable");
    const value = await response.json();
    if (!Array.isArray(value.months) || (month && !Array.isArray(value.days))) throw new Error("invalid monthly observations");
    return value;
  }

  function numberFromOriginal(raw) {
    // Interpret supplied numeric text only for statistics and icons, never rewrite the original cell.
    if (typeof raw !== "string" || !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(raw.trim())) return null;
    const numeric = Number(raw);
    return finite(numeric) ? numeric : null;
  }

  function originalMonth(year, month) {
    return {original: true, days: Array.from({length: monthLength(year, month)}, (_, index) => {
      const date = `${year}-${String(month).padStart(2, "0")}-${String(index + 1).padStart(2, "0")}`;
      const originalCells = originalRows.get(date);
      return {date, originalCells, rainTotal: numberFromOriginal(originalCells?.[6]),
        status: originalCells ? "complete" : date > originalLatest ? "future" : "missing"};
    })};
  }

  // Never prorate the preceding year's monthly total. Read the actual days
  // from the published adapter, respecting independent gaps at each station.
  async function comparisonCutoff(current, signal) {
    const last = [...current.months].reverse().find(row => row.status !== "future" && row.expectedDays);
    if (!last) return {month: 0, days: 0};
    const month = last.month;
    const days = last.expectedDays;
    if (days === monthLength(state.year, month)) return {month, days};
    const year = state.year - 1;
    const partial = new Map();
    const groups = [state.ids, ...(state.ids.length > 1 ? state.ids.map(id => [id]) : [])];
    await Promise.all(groups.map(async ids => {
      const result = await requestYear(ids, year, month, signal);
      const rows = new Map(result.days.map(row => [row.date, row.rainTotal]));
      const count = Math.min(days, monthLength(year, month));
      const asOf = d => `${year}-${String(month).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
      const amounts = Array.from({length:count}, (_, i) => rows.get(asOf(i + 1))).filter(finite);
      const covered = amounts.length === count;
      partial.set(ids.join(), {month, asOf:asOf(count), expectedDays:count, observedDays:amounts.length,
        status: covered ? "inProgress" : amounts.length ? "partial" : "missing",
        rainTotal: covered ? Number(amounts.reduce((sum, n) => sum + n, 0).toFixed(4)) : null});
    }));
    return {month, days, partial};
  }

  async function loadAnnual() {
    if (!chartRoot) return;
    state.annualJob?.abort();
    state.annual = null;
    if (!state.ids.length) return message(chartBody, "조회할 관측지를 선택하세요.");
    if (!state.annualVisible) return;
    const job = new AbortController();
    state.annualJob = job;
    message(chartBody, "월별 강수량을 불러오는 중입니다.");
    try {
      const [current, prior] = await Promise.all([requestYear(state.ids, state.year, null, job.signal),
        state.compare ? requestYear(state.ids, state.year - 1, null, job.signal) : null]);
      if (job.signal.aborted) return;
      const cutoff = prior ? await comparisonCutoff(current, job.signal) : null;
      if (job.signal.aborted) return;
      state.annual = {current, previous: prior, cutoff};
      renderAnnual();
    } catch (error) {
      if (!job.signal.aborted) message(chartBody, error === missingEndpoint ? restartHint : "월별 강수량을 읽지 못했습니다.", loadAnnual);
    }
  }

  async function loadCalendar() {
    if (!calendarRoot) return;
    state.calendarJob?.abort();
    state.calendar = null;
    const ids = calendarStationIds();
    if (!ids.length) return message(calendarBody, "조회할 관측지를 선택하세요.");
    if (!state.calendarVisible) return message(calendarBody, "달력이 화면에 표시되면 관측자료를 불러옵니다.");
    const job = new AbortController();
    state.calendarJob = job;
    message(calendarBody, "관측 달력을 불러오는 중입니다.");
    try {
      const result = originalLatest && isDeokjinOnly(ids)
        ? originalMonth(state.calendarYear, state.month)
        : await requestYear(ids, state.calendarYear, state.month, job.signal);
      if (job.signal.aborted) return;
      state.calendar = result;
      renderCalendar();
    } catch (error) {
      if (!job.signal.aborted) message(calendarBody, error === missingEndpoint ? restartHint : "관측 달력을 읽지 못했습니다.", loadCalendar);
    }
  }

  function validMonth(year, month) {
    return Number.isInteger(year) && MIN_YEAR <= year && year <= currentYear
      && Number.isInteger(month) && 1 <= month && month <= 12 && (year !== currentYear || month <= currentMonth);
  }

  function showMonth(year, month, scope = null, scroll = false) {
    if (!calendarRoot || !validMonth(year, month)) return;
    const changed = year !== state.calendarYear || month !== state.month
      || (scope !== null && scope.join() !== calendarStationIds().join());
    const annualYearChanged = !state.independentViews && year !== state.year;
    if (scope !== null) state.calendarOverride = scope;
    state.calendarDateChanged = true;
    state.calendarYear = year;
    state.month = month;
    if (!state.independentViews) {
      state.annualYearChanged = true;
      state.year = year;
      if (year === MIN_YEAR) state.compare = compare.checked = false;
    }
    syncHeadings();
    if (annualYearChanged) loadAnnual();
    if (changed) loadCalendar();
    if (scroll) {
      calendarRoot.closest("section")?.scrollIntoView();
      monthText.tabIndex = -1;
      monthText.focus({preventScroll: true});
    }
  }

  function showAnnualMonth(month) {
    showMonth(state.year, month, state.ids, true);
  }

  function stepMonth(step) {
    const date = new Date(Date.UTC(state.calendarYear, state.month - 1 + step, 1));
    showMonth(date.getUTCFullYear(), date.getUTCMonth() + 1);
  }

  previous.addEventListener("click", () => stepMonth(-1));
  advance.addEventListener("click", () => stepMonth(1));
  yearField.addEventListener("change", () => {
    const year = Number(yearField.value);
    if (!state.independentViews) {
      showMonth(year, year === currentYear ? Math.min(currentMonth, state.month) : state.month);
      return;
    }
    if (!validMonth(year, 1) || year === state.year) return;
    state.annualYearChanged = true;
    state.year = year;
    if (year === MIN_YEAR) state.compare = compare.checked = false;
    syncHeadings();
    loadAnnual();
  });
  calendarYear.addEventListener("change", () => {
    const year = Number(calendarYear.value);
    showMonth(year, year === currentYear ? Math.min(currentMonth, state.month) : state.month);
  });
  compare.addEventListener("change", () => {
    state.compare = compare.checked;
    comparison.hidden = !state.compare;
    loadAnnual();
  });

  if (window.IntersectionObserver) {
    const observer = new window.IntersectionObserver(entries => {
      entries.forEach(entry => {
        if (!entry.isIntersecting) return;
        observer.unobserve(entry.target);
        if (entry.target === chartRoot) {
          state.annualVisible = true;
          loadAnnual();
        } else {
          state.calendarVisible = true;
          loadCalendar();
        }
      });
    }, {rootMargin: "100px"});
    if (chartRoot) observer.observe(chartRoot);
    if (calendarRoot) observer.observe(calendarRoot);
  }

  syncHeadings();
  if (chartRoot) message(chartBody, "조회할 관측지를 선택하세요.");
  if (calendarRoot) message(calendarBody, "조회할 관측지를 선택하세요.");

  function normalizeStations(ids) {
    const requested = ids.map(String);
    return [...new Set(requested.filter(id => published
      ? state.names.has(id) || (id === RDA_ID && originalLatest)
      : id === RDA_ID || /^1[1-6]$/.test(id)))].sort();
  }

  function normalizeLatest(date) {
    return typeof date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : "";
  }

  function setStationNames(stations, reference) {
    const entries = [...(Array.isArray(stations) ? stations : []), ...(reference ? [reference] : [])];
    state.names = new Map(entries.map(station => [String(station.id), [station.area, station.name].filter(Boolean).join(" ")]));
    state.referenceLatest = normalizeLatest(reference?.referenceDate);
    syncHeadings();
  }

  window.YeongamMonthlyRain = Object.freeze({
    subscribe(fn) {
      subscribers.add(fn);
      notifySelection(fn);
      return () => subscribers.delete(fn);
    },
    setCatalog: setStationNames,
    setStationNames,
    showMonth(year, month, ids) {
      const selected = Array.isArray(ids) ? normalizeStations(ids) : [];
      showMonth(year, month, selected.length ? selected : null);
    },
    setStations(ids, defaultId, latestIsoDate, {calendarIds, calendarLatestIsoDate = latestIsoDate, clearCalendarOverride = false} = {}) {
      const requested = Array.isArray(ids) && ids.length ? ids : [defaultId];
      const annualIds = normalizeStations(requested);
      const hasCalendarIds = Array.isArray(calendarIds);
      state.independentViews = hasCalendarIds || !chartRoot || !calendarRoot;
      const dailyIds = hasCalendarIds ? normalizeStations(calendarIds) : annualIds;
      const latest = isDeokjinOnly(annualIds) && originalLatest ? originalLatest : normalizeLatest(latestIsoDate);
      const dailyLatest = isDeokjinOnly(dailyIds) && originalLatest ? originalLatest : normalizeLatest(calendarLatestIsoDate);
      const annualScopeChanged = state.ids.join() !== annualIds.join();
      const calendarScopeChanged = state.calendarIds.join() !== dailyIds.join();
      const discardOverride = state.calendarOverride !== null && (clearCalendarOverride || annualScopeChanged || calendarScopeChanged);
      const reloadAnnual = annualScopeChanged || state.latest !== latest;
      const reloadCalendar = calendarScopeChanged || state.calendarLatest !== dailyLatest;
      if (!reloadAnnual && !reloadCalendar && !discardOverride) return;
      state.ids = annualIds;
      state.latest = latest;
      state.calendarIds = dailyIds;
      state.calendarLatest = dailyLatest;
      if (discardOverride) state.calendarOverride = null;
      if (!state.annualYearChanged && latest) {
        const [year, month] = latest.split("-").map(Number);
        if (validMonth(year, month)) state.year = year;
      }
      if (!state.calendarDateChanged && dailyLatest) {
        const [year, month] = dailyLatest.split("-").map(Number);
        if (validMonth(year, month)) {
          state.calendarYear = year;
          state.month = month;
        }
      }
      if (state.year === MIN_YEAR) state.compare = compare.checked = false;
      syncHeadings();
      if (reloadAnnual) loadAnnual();
      if (reloadCalendar || discardOverride) loadCalendar();
    },
  });
})();
