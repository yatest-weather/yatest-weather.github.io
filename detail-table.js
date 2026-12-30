// Daily and period tables use the same published daily observations, even on an hourly chart.
(() => {
  "use strict";

  const fields = [
    ["temperatureMean", "평균기온", "℃", 0],
    ["temperatureMax", "최고기온", "℃", 1],
    ["temperatureMin", "최저기온", "℃", 2],
    ["humidityMean", "평균습도", "%", 3],
    ["rainTotal", "누적강수량", "mm", 6],
    ["solarTotal", "누적일사량", "MJ/㎡", 7],
  ];
  const station = ["label", "관측지"];
  const daily = [["date", "관측일"], station, ...fields, ["status", "자료 상태"]];
  const period = [station, ...fields, ["rainDays", "강수일수", "일"], ["coverage", "자료 있는 날"]];
  const statuses = {complete: "수신 완료", partial: "부분 수신", missing: "자료 없음"};
  const pageSize = 20;

  function dailyRow(site, date, record) {
    return {...record, date, label: site.label, status: statuses[record?.status] ?? statuses.missing};
  }

  function summarize(label, records) {
    const count = records.length;
    const available = records.filter(row => fields.some(([key]) => Number.isFinite(row?.[key]))).length;
    const result = {label, coverage: available, count, rainDays: null};
    for (const [key] of fields) {
      const values = records.map(row => row?.[key]);
      if (!count || !values.every(Number.isFinite)) {
        result[key] = null;
        continue;
      }
      if (key === "temperatureMax") result[key] = Math.max(...values);
      else if (key === "temperatureMin") result[key] = Math.min(...values);
      else {
        const total = values.reduce((sum, value) => sum + value, 0);
        const cumulative = key === "rainTotal" || key === "solarTotal";
        result[key] = Number((cumulative ? total : total / count).toFixed(2));
        if (key === "rainTotal") result.rainDays = values.filter(value => value >= 0.1).length;
      }
    }
    return result;
  }

  function cell(row, [key, , , sourceIndex]) {
    if (row.originalCells && sourceIndex != null) return row.originalCells[sourceIndex] ?? "";
    if (key === "coverage") return row.coverage + " / " + row.count + "일";
    return String(row[key] ?? "");
  }

  function compare(key, asc) {
    return (a, b) => {
      const x = a[key], y = b[key];
      if (x == null || y == null) return Number(x == null) - Number(y == null);
      const order = typeof x === "number" ? x - y : x.localeCompare(y, "ko");
      return asc ? order : -order;
    };
  }

  function serialize(columns, rows, delimiter) {
    const quote = value => {
      // Only numeric measurements may begin with a sign in spreadsheet exports.
      const safe = /^\s*[=+@-]/.test(value) && !Number.isFinite(Number(value)) ? "'" + value : value;
      return delimiter === "," ? '"' + safe.replaceAll('"', '""') + '"' : safe.replace(/[\t\r\n]+/g, " ");
    };
    const line = cells => cells.map(quote).join(delimiter);
    return [line(columns.map(([, label, unit]) => unit ? label + "(" + unit + ")" : label)),
      ...rows.map(row => line(columns.map(col => cell(row, col))))].join("\r\n");
  }

  function mount(root) {
    root.innerHTML = `
      <div class="section-heading">
        <div><h2 id="comparison-daily-title">일별 집계</h2>
          <p class="section-caption" data-range></p></div>
        <div class="dt-tools">
          <label>관측지 <select data-filter aria-label="집계 관측지"></select></label>
          <button type="button" data-copy>표 복사</button>
          <button type="button" data-csv>CSV 저장</button>
        </div>
      </div>
      <div class="dt-card">
        <div class="dt-toolbar">
          <div class="dt-modes" role="group" aria-label="집계 단위">
            <button type="button" data-mode="daily" aria-pressed="true">일별 내역</button>
            <button type="button" data-mode="period" aria-pressed="false">기간 요약</button>
          </div>
          <span data-message role="status"></span>
        </div>
        <div class="dt-scroll" role="region" aria-labelledby="comparison-daily-title" tabindex="0">
          <table><caption class="visually-hidden"></caption><thead></thead><tbody></tbody></table>
        </div>
        <div class="dt-pages" hidden>
          <button type="button" data-prev>이전</button>
          <span data-page aria-live="polite"></span>
          <button type="button" data-next>다음</button>
        </div>
      </div>
      <p class="data-note" data-note></p>`;
    const get = selector => root.querySelector(selector);
    const filter = get("[data-filter]");
    const modes = root.querySelectorAll("[data-mode]");
    const status = get("[data-message]");
    let data, rows, columns, catalogKey, sortKey, ascending, page, summary = false;

    function showRows() {
      const offset = page * pageSize;
      const visible = rows.slice(offset, offset + pageSize);
      get("tbody").replaceChildren(...visible.map(row => {
        const tr = document.createElement("tr");
        columns.forEach((column, i) => {
          const td = document.createElement(i === 0 ? "th" : "td");
          if (i === 0) td.scope = "row";
          const value = cell(row, column);
          if (column[0] === "status") {
            const chip = document.createElement("span");
            chip.className = "status-chip " + (value === statuses.complete ? "complete" : value === statuses.partial ? "partial" : "");
            chip.textContent = value;
            td.append(chip);
          } else td.textContent = value || "—";
          tr.append(td);
        });
        return tr;
      }));
      get(".dt-scroll").scrollTop = 0;
      get(".dt-pages").hidden = rows.length <= pageSize;
      get("[data-prev]").disabled = page === 0;
      get("[data-next]").disabled = offset + pageSize >= rows.length;
      get("[data-page]").textContent = (page + 1) + " / " + Math.ceil(rows.length / pageSize);
      status.textContent = rows.length.toLocaleString("ko-KR") + "행 · 복사·저장은 전체 페이지에 적용";
    }

    function sort() {
      const headers = get("thead").querySelectorAll("th");
      columns.forEach(([key], i) => {
        const active = key === sortKey;
        headers[i].setAttribute("aria-sort", active ? (ascending ? "ascending" : "descending") : "none");
        headers[i].querySelector("i").textContent = active ? (ascending ? "↑" : "↓") : "↕";
      });
      rows.sort(compare(sortKey, ascending));
      page = 0;
      showRows();
    }

    function render() {
      const {dates, stations, selectedIds, day} = data;
      const chosen = stations.filter(({id}) => filter.value === "all"
        || (filter.value === "graph" ? selectedIds.includes(id) : id === filter.value));
      columns = summary ? period : daily;
      const range = dates[0] + " ~ " + dates.at(-1) + " · " + chosen.length + "곳 · " + dates.length + "일";
      get("[data-range]").textContent = range;
      get("caption").textContent = range + (summary ? " 관측지별 기간 요약" : " 관측지별 일별 집계");
      for (const mode of modes) mode.setAttribute("aria-pressed", String((mode.dataset.mode === "period") === summary));
      get("[data-note]").textContent = summary
        ? "일평균의 평균, 기간 중 최고·최저, 강수량·일사량 합계, 강수일수(하루 0.1 mm 이상)입니다. 하루라도 해당 항목이 없으면 —로 표시합니다."
        : "그래프의 조회 기간을 일별로 표시합니다. 0은 실제 관측값이며, —는 미집계입니다. 덕진면은 농촌진흥청의 원문 표기를 따릅니다.";
      rows = chosen.flatMap(site => {
        const records = dates.map(date => day(site.id, date));
        return summary ? [summarize(site.label, records)]
          : records.map((record, i) => dailyRow(site, dates[i], record));
      });
      const head = document.createElement("tr");
      for (const [key, label, unit] of columns) {
        const th = document.createElement("th");
        th.scope = "col";
        const button = document.createElement("button");
        button.type = "button";
        button.textContent = label;
        const arrow = document.createElement("i");
        arrow.setAttribute("aria-hidden", "true");
        button.append(arrow);
        button.addEventListener("click", () => {
          ascending = sortKey === key ? !ascending : key === "label";
          sortKey = key;
          sort();
        });
        th.append(button);
        if (unit) {
          const suffix = document.createElement("span");
          suffix.textContent = unit;
          th.append(suffix);
        }
        head.append(th);
      }
      get("thead").replaceChildren(head);
      sort();
    }

    for (const mode of modes) mode.addEventListener("click", () => {
      summary = mode.dataset.mode === "period";
      sortKey = summary ? "label" : "date";
      ascending = summary;
      render();
    });
    get("[data-prev]").addEventListener("click", () => { page--; showRows(); });
    get("[data-next]").addEventListener("click", () => { page++; showRows(); });
    filter.addEventListener("change", render);
    get("[data-copy]").addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(serialize(columns, rows, "\t"));
        status.textContent = rows.length.toLocaleString("ko-KR") + "행 복사 완료 · 엑셀에 붙여넣으세요.";
      } catch {
        status.textContent = "복사할 수 없습니다. 브라우저 권한을 확인하거나 CSV로 저장하세요.";
      }
    });
    get("[data-csv]").addEventListener("click", () => {
      const file = new Blob(["\ufeff", serialize(columns, rows, ",")], {type: "text/csv;charset=utf-8"});
      const link = document.createElement("a");
      link.href = URL.createObjectURL(file);
      link.download = ["영암날씨", summary ? "기간요약" : "일별집계", data.dates[0], data.dates.at(-1)].join("_") + ".csv";
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    });
    return next => {
      const catalog = JSON.stringify(next.stations);
      if (catalogKey !== catalog) {
        filter.replaceChildren(new Option("그래프 관측지", "graph"), new Option("전체 관측지", "all"),
          ...next.stations.map(site => new Option(site.label, site.id)));
        catalogKey = catalog;
      } else if (data.selectedIds.join(",") !== next.selectedIds.join(",")) {
        filter.value = "graph";
      }
      data = next;
      if (!sortKey) sortKey = "date";
      render();
    };
  }

  if (typeof module === "object" && module.exports) module.exports = {summarize, compare, serialize, dailyRow, daily, period};
  if (typeof window !== "undefined") window.YeongamDetailTable = {mount};
})();
