// Compare KST calendar days and complete hours on the same timeline.
(() => {
  "use strict";
  const metrics = {
    temperatureMean: ["평균기온", "℃", 0],
    temperatureMax: ["최고기온", "℃", 1],
    temperatureMin: ["최저기온", "℃", 2],
    humidityMean: ["평균습도", "%", 3],
    rainTotal: ["누적강수량", "mm", 4],
    solarTotal: ["누적일사량", "MJ/㎡", 5],
  };
  const colors = ["#ce4524", "#176ab6", "#10765b", "#8150b6", "#b76b03", "#027c90", "#bb3974", "#3d506a"];
  const DAY = 86400000;
  const shift = (key, n) => new Date(Date.parse(key) + DAY * n).toISOString().slice(0, 10);
  const daysBetween = (from, to) => (Date.parse(to) - Date.parse(from)) / DAY;
  const unit = row => metrics[row.metric][1];
  const hourly = row => row.interval === "hourly";
  const stamp = hour => String(hour).padStart(2, "0") + ":00";
  const short = date => date.slice(5).replace("-", "/");
  const number = value => Number.isFinite(value) ? String(Number(value.toFixed(3))) : "—";
  const valid = value => Number.isFinite(value) ? value : null;
  const escape = value => String(value).replace(/[&<>"']/g, c => ({"&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;"}[c]));
  const datesIn = (start, end) => Array.from({length: daysBetween(start, end) + 1}, (_, i) => shift(start, i));
  function series(row, dates, day, archive) {
    const column = metrics[row.metric][2];
    if (!hourly(row)) return dates.map(date => valid(day(row.id, date)?.[row.metric]));
    const records = archive?.hourlyByStation[row.id];
    const offset = records ? daysBetween(archive.startDate, dates[0]) * 24 : 0;
    return Array.from({length: dates.length * 24}, (_, i) => valid(records?.[offset + i]?.[column]));
  }
  function units(rows) {
    return [...new Set(rows.map(unit))];
  }
  function scale(values, u) {
    let low = Infinity, high = -Infinity;
    for (const v of values) if (Number.isFinite(v)) {
      low = Math.min(low, v);
      high = Math.max(high, v);
    }
    const zero = u === "mm" || u === "MJ/㎡";
    if (low === Infinity) { low = 0; high = 1; }
    if (zero) { low = Math.min(low, 0); high = Math.max(high, 0); }
    if (high === low) {
      if (!zero) low -= 1;
      high += 1;
    }
    const rough = (high - low) / 5;
    const factor = Math.pow(10, Math.floor(Math.log10(rough)));
    const step = [1, 2, 2.5, 5, 10].find(n => n * factor >= rough) * factor;
    const first = Math.floor(low / step), last = Math.ceil(high / step);
    return {low: first * step, high: last * step,
      ticks: Array.from({length: last - first + 1}, (_, i) => (first + i) * step)};
  }
  // Draw each uninterrupted run independently. Single measurements must remain visible.
  function linePath(values, x, y, markers) {
    let path = "", points = "", connected = false;
    values.forEach((v, i) => {
      if (v === null) { connected = false; return; }
      const px = x(i).toFixed(2), py = y(v).toFixed(2);
      path += (connected ? "L" : "M") + px + " " + py;
      if (markers || (!connected && values[i + 1] == null)) {
        points += '<circle cx="' + px + '" cy="' + py + '" r="3.6" stroke="#fff" stroke-width="1.2"/>';
      }
      connected = true;
    });
    return '<path d="' + path + '" stroke-width="2.4" stroke-linejoin="round" fill="none"/>' + points;
  }
  function graph(rows, dates, width) {
    const axes = units(rows);
    const hasHours = rows.some(hourly);
    const slots = dates.length * (hasHours ? 24 : 1);
    const left = 52, right = width - (axes.length > 1 ? 55 : 22);
    const top = 36, bottom = width < 560 ? 274 : 305;
    const x = slot => left + (right - left) * (slot + .5) / slots;
    const scales = axes.map(u => scale(rows.filter(row => unit(row) === u).flatMap(row => row.values), u));
    const y = (axis, v) => {
      const {low, high} = scales[axis];
      return bottom - (v - low) / (high - low) * (bottom - top);
    };
    let svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + width + ' ' + (bottom + 40) +
      '" role="img" aria-label="관측지별 기상 비교. 아래에서 시각별 관측값을 확인할 수 있습니다.">';
    const label = (px, py, value, align = "middle", color = "#425c6d") =>
      '<text x="' + px + '" y="' + py + '" text-anchor="' + align + '" fill="' + color + '">' + escape(value) + '</text>';
    for (const [i,u] of axes.entries()) {
      const offset = i ? right + 7 : left - 7;
      const side = i ? "start" : "end";
      svg += label(i ? right : left, 19, u, i ? "end" : "start", "#102f47");
      for (const value of scales[i].ticks) {
        const py = y(i, value);
        if (!i) svg += '<path d="M' + left + ' ' + py + 'H' + right + '" stroke="#dde6eb"/>';
        svg += label(offset, py + 4, number(value), side);
      }
      svg += '<path d="M' + (i ? right : left) + ' ' + top + 'V' + bottom + '" stroke="#98acb7"/>';
    }
    const hourlyTicks = hasHours && dates.length <= 2;
    const count = hourlyTicks ? slots : dates.length;
    const step = Math.max(1, Math.ceil(count / Math.max(2, Math.floor((right - left) / 67))));
    for (let i = 0; i < count; i += step) {
      const pos = hourlyTicks ? x(i) : hasHours ? x(i * 24 + 11.5) : x(i);
      const key = hourlyTicks ? (i % 24 ? stamp(i % 24) : short(dates[i / 24])) : short(dates[i]);
      svg += label(pos, bottom + 23, key);
    }
    svg += '<path d="M' + left + ' ' + bottom + 'H' + right + '" stroke="#98acb7"/>';
    const bars = rows.filter(r => r.style === "bar");
    for (const row of [...bars, ...rows.filter(r => r.style === "line")]) {
      const idx = axes.indexOf(unit(row));
      const at = i => x(hasHours && !hourly(row) ? i * 24 + 11.5 : i);
      const py = v => y(idx, v);
      svg += '<g stroke="' + row.color + '" fill="' + row.color + '">';
      if (row.style === "bar") {
        const peers = bars.filter(peer => peer.interval === row.interval);
        const group = Math.min(55, .72 * (right - left) / row.values.length);
        const w = group / peers.length;
        const base = py(Math.max(scales[idx].low, Math.min(0, scales[idx].high)));
        const shiftX = w * (peers.indexOf(row) + .5) - group / 2;
        let path = "";
        row.values.forEach((v,i) => {
          if (v !== null && py(v) !== base) path += "M" + (at(i) + shiftX).toFixed(2) + " " + base + "V" + py(v).toFixed(2);
        });
        svg += '<path d="' + path + '" stroke-width="' + Math.max(.4, w * .89) + '" opacity=".74"/>';
      } else {
        svg += linePath(row.values, at, py, row.values.length <= (right - left) / 10);
      }
      svg += "</g>";
    }
    svg += '<g id="dc-focus" pointer-events="none"></g></svg>';
    return {svg, slots, x, left, right, top, bottom, hasHours, y};
  }

  function start({snapshot, lookupDay, requested, initialId, date}) {
    const root = document.getElementById("detail-comparison");
    const daily = document.getElementById("detail-daily");
    if (!root?.hidden || !daily || !snapshot?.stations?.length || !lookupDay || !window.YeongamDetailTable) return;
    const url = root.parentElement.dataset.hourlyUrl;
    const ref = snapshot.referenceStation;
    const stations = snapshot.stations.map(s => ({id:s.id, label:s.area + " " + s.name, hours:Boolean(url)}));
    if (ref) stations.push({id:ref.id, label:ref.area + " " + ref.name, hours:false});
    const site = id => stations.find(s => s.id === id);
    const initial = requested.filter(site);
    if (!initial.length) initial.push(site(initialId)?.id ?? stations[0].id);
    const latest = [snapshot.referenceDate, ref?.referenceDate].filter(Boolean).sort().at(-1);
    const archive = window.YeongamObservationArchive;
    const first = [...Object.values(archive.dailyByStation).map(days => days[0]?.date), window.YeongamRdaOriginal?.rows?.[0]?.date]
      .filter(Boolean).sort()[0] ?? latest;
    const end = date >= first && date <= latest && lookupDay([initial[0]], date) ? date : latest;
    const earliest = n => shift(end, 1-n) < first ? first : shift(end, 1-n);
    const cache = new Map();
    const day = (id, when) => {
      const key = id + when;
      if (!cache.has(key)) cache.set(key, lookupDay([id], when)?.stations[0]?.summary ?? null);
      return cache.get(key);
    };
    const line = (id, metric="temperatureMean", interval="daily") =>
      ({id, metric, interval, style:metric === "rainTotal" ? "bar" : "line"});
    let choices = initial.map(id => line(id));
    const updateTable = window.YeongamDetailTable.mount(daily);
    const $ = selector => root.querySelector(selector);
    root.innerHTML = '<div class="dc-title"><h2 id="dc-title">기상 비교 그래프</h2>' +
      '<div class="dc-links"><a href="#daily">일별 집계 ↓</a><a href="#monthly-rain">강수량 분석 ↓</a></div></div>' +
      '<div class="dc-panel"><div class="dc-period"><strong>조회 기간</strong>' +
      '<label><span class="visually-hidden">시작일</span><input type="date" id="dc-start" required></label> ~ ' +
      '<label><span class="visually-hidden">종료일</span><input type="date" id="dc-end" required></label>' +
      '<div class="dc-shortcuts"><button data-span="1">1일</button><button data-span="7">7일</button>' +
      '<button data-span="30">30일</button><button data-span="365">1년</button><button data-task="recent">최근 7일</button></div></div>' +
      '<div id="dc-rows"></div><div class="dc-actions"><button data-task="add">＋ 그래프 추가</button>' +
      '<button data-task="pair">기온 + 강수량</button><button data-task="reset">초기화</button></div>' +
      '<div id="dc-message" role="status"></div><div class="dc-plot-head"><div id="dc-legend"></div>' +
      '<button data-task="export">그래프 값 CSV</button></div>' +
      '<div id="dc-plot"></div><div id="dc-readout" tabindex="0" role="group" aria-label="관측값 확인, 좌우 방향키로 이동"></div>' +
      '<div id="dc-note"></div></div>';
    for (const [el, value] of [[$("#dc-start"),earliest(7)],[$("#dc-end"),end]]) {
      el.min = first; el.max = latest; el.value = value;
    }
    function activate(el, id) {
      for (const child of el.parentElement.children) if (child !== el) child.hidden = true;
      el.hidden = false;
      el.parentElement.setAttribute("aria-labelledby", id);
    }
    activate(root,"dc-title");
    activate(daily,"comparison-daily-title");
    const tools = document.querySelector(".public-detail-tools");
    if (tools) {
      document.getElementById("monthly-rain-content").before(tools);
      tools.classList.add("dc-monthly-controls");
    }
    const startField = $("#dc-start"), endField = $("#dc-end");
    let hours, pending, failed = false, model, picture, cursor;
    function loadHours() {
      if (pending || hours || failed) return;
      pending = fetch(url).then(result => {
        if (!result.ok) throw new Error("hourly archive");
        return result.json();
      }).then(data => {
        if (data.source !== "sta-hourly-aggregate" || data.referenceDate !== snapshot.referenceDate ||
            !snapshot.stations.every(s => data.hourlyByStation?.[s.id]?.length === 24 * (daysBetween(data.startDate, data.referenceDate) + 1))) {
          throw new Error("hourly coverage");
        }
        hours = data;
      }).catch(() => { failed = true; }).finally(() => {
        pending = null;
        if (choices.some(hourly)) render();
      });
    }
    function selector(i, prop, label, options) {
      const id = "dc-" + prop + "-" + i;
      return '<label for="' + id + '"><span>' + label + '</span><select id="' + id + '" data-prop="' + prop +
        '" aria-label="' + (i+1) + '번 ' + label + '">' + options.map(([value, text, disabled]) =>
          '<option value="' + escape(value) + '"' + (choices[i][prop] === value ? " selected" : "") +
          (disabled ? " disabled" : "") + ">" + escape(text) + "</option>").join("") + "</select></label>";
    }
    function controls() {
      $("#dc-rows").innerHTML = choices.map((row,i) => {
        const others = units(choices.filter((_,j) => i !== j));
        return '<div class="dc-row" data-row="' + i + '"><b style="background:' + colors[i] + '">' + (i+1) + '</b>' +
          selector(i, "id", "관측지", stations.map(s => [s.id, s.label])) +
          selector(i, "metric", "관측 항목", Object.entries(metrics).map(([key,[name,u]]) =>
            [key,name + " (" + u + ")",others.length === 2 && !others.includes(u)])) +
          selector(i, "interval", "집계 단위", [["daily","일별"],["hourly","시간별",!site(row.id).hours]]) +
          selector(i, "style", "그래프", [["line","꺾은선"],["bar","막대"]]) +
          '<button data-task="remove" aria-label="' + (i+1) + '번 그래프 삭제"' +
          (choices.length === 1 ? " disabled" : "") + '>×</button></div>';
      }).join("");
      $('[data-task="add"]').disabled = choices.length >= colors.length;
      $('[data-task="pair"]').disabled = choices.length === colors.length;
    }
    function announce(text) {
      $("#dc-message").textContent = text;
    }
    function updateChoice(target) {
      const i = Number(target.closest(".dc-row").dataset.row);
      const row = choices[i], property = target.dataset.prop;
      const next = {...row, [property]:target.value};
      if (property === "metric" && (row.metric === "rainTotal" || next.metric === "rainTotal")) {
        next.style = next.metric === "rainTotal" ? "bar" : "line";
      }
      if (!site(next.id).hours) next.interval = "daily";
      choices[i] = next;
      controls();
      render();
      $("#" + target.id).focus({preventScroll:true});
      if (hourly(row) && next.interval !== row.interval && property === "id") announce("덕진면은 일별 자료만 있어 일별로 변경했습니다.");
    }
    function range(from, to) {
      startField.value = from < first ? first : from;
      endField.value = to > latest ? latest : to;
      render();
    }
    root.addEventListener("change", event => {
      const target = event.target;
      if (target.dataset.prop) updateChoice(target);
      if (target === startField || target === endField) render();
    });
    root.addEventListener("click", event => {
      const button = event.target.closest("button");
      if (!button) return;
      if (button.dataset.span) {
        const to = endField.validity.valid ? endField.value : latest;
        return range(shift(to,1-Number(button.dataset.span)),to);
      }
      const last = choices.at(-1);
      switch (button.dataset.task) {
        case "recent": return range(shift(latest,-6), latest);
        case "add": {
          const next = stations.find(s => (!hourly(last) || s.hours) && !choices.some(r => r.id === s.id && r.metric === last.metric));
          choices.push({...last, id:next?.id ?? last.id});
          break;
        }
        case "pair": {
          // Keep the first station and cadence; do not discard any other comparisons.
          const firstRow = choices[0];
          const pair = [unit(firstRow) === "℃" ? firstRow.metric : "temperatureMean","rainTotal"];
          const pairRows = pair.map(key => line(firstRow.id, key, firstRow.interval));
          const rest = choices.filter(row => !(row.id === firstRow.id && row.interval === firstRow.interval && pair.includes(row.metric)));
          if (units([...pairRows,...rest]).length > 2) return announce("기온과 강수량을 보려면 습도나 일사량을 기온으로 먼저 바꿔 주세요.");
          if (pairRows.length + rest.length > colors.length) return announce("비교할 수 있는 그래프는 최대 8개입니다. 한 줄을 삭제한 뒤 다시 시도해 주세요.");
          choices = [...pairRows,...rest];
          break;
        }
        case "remove": choices.splice(Number(button.closest(".dc-row").dataset.row), 1); break;
        case "reset": choices = [line(initial[0])]; controls(); return range(shift(latest,-6),latest);
        case "retry": failed = false; return render();
        case "export": return download();
        case "prev": return inspect(cursor - 1);
        case "next": return inspect(cursor + 1);
        default: return;
      }
      controls();
      render();
      if (button.dataset.task === "add") $("#dc-id-" + (choices.length - 1)).focus({preventScroll:true});
    });

    function inspect(index) {
      if (!picture) return;
      const {rows, dates} = model;
      const {x,y,top,bottom,slots,hasHours} = picture;
      cursor = Math.max(0,Math.min(slots-1,index));
      const d = hasHours ? Math.floor(cursor/24) : cursor;
      const when = dates[d] + (hasHours ? " " + stamp(cursor%24) : "");
      const axes = units(rows);
      let focus = '<path d="M' + x(cursor) + ' ' + top + 'V' + bottom + '" stroke="#436778" stroke-dasharray="4 4"/>';
      const list = rows.map((row,i) => {
        const sample = hourly(row) ? cursor : d;
        const value = row.values[sample];
        const px = hasHours && !hourly(row) ? x(24*d+11.5) : x(cursor);
        if (value !== null) focus += '<circle cx="' + px + '" cy="' + y(axes.indexOf(unit(row)), value) +
          '" r="4.8" fill="' + row.color + '" stroke="#fff" stroke-width="1.8"/>';
        const label = hourly(row) ? stamp(cursor%24) : "일별";
        return '<span><b style="color:' + row.color + '">' + (i+1) + '</b> ' + escape(site(row.id).label) + " · " +
          label + " " + metrics[row.metric][0] + ' <strong>' + (value === null ? "—" : number(value) + " " + unit(row)) + '</strong></span>';
      }).join("");
      $("#dc-focus").innerHTML = focus;
      $("#dc-when").textContent = when;
      $("#dc-values").innerHTML = list;
      $('[data-task="prev"]').disabled = cursor === 0;
      $('[data-task="next"]').disabled = cursor === slots - 1;
    }
    const canvas = $("#dc-plot"), readout = $("#dc-readout");
    function paint() {
      if (!model) return;
      const {rows,dates} = model;
      picture = graph(rows, dates, Math.max(300, canvas.clientWidth));
      canvas.innerHTML = picture.svg;
      readout.innerHTML = '<div><button data-task="prev" aria-label="이전 관측값">‹</button><strong id="dc-when"></strong>' +
        '<button data-task="next" aria-label="다음 관측값">›</button></div><div id="dc-values"></div>';
      inspect(cursor ?? picture.slots - 1);
    }
    function render() {
      const from = startField.value, to = endField.value;
      if (!startField.validity.valid || !endField.validity.valid || from > to) {
        announce("시작일과 종료일을 " + first + " ~ " + latest + " 사이에서 날짜 순서대로 선택해 주세요. 아래는 직전 조회 결과입니다.");
        return;
      }
      const dates = datesIn(from, to);
      for (const btn of root.querySelectorAll("[data-span]")) btn.setAttribute("aria-pressed", String(dates.length === Number(btn.dataset.span)));
      const needs = choices.some(hourly);
      const active = choices.filter(r => !hourly(r) || hours);
      if (needs && !hours) loadHours();
      updateTable({dates, stations, selectedIds:[...new Set(choices.map(row => row.id))],day});
      const rows = active.map(row => ({...row,color:colors[choices.indexOf(row)],values:series(row,dates,day,hours)}));
      model = {rows,dates};
      const axes = units(rows);
      $("#dc-legend").innerHTML = rows.map(row => {
        const count = row.values.filter(Number.isFinite).length;
        const marker = row.style === "bar" ? "▮" : "━";
        const title = site(row.id).label + " · " + metrics[row.metric][0] + " · " + (hourly(row) ? "시간별" : "일별");
        const info = count === row.values.length ? "" : " · " + count + "/" + row.values.length;
        return '<span><b style="color:' + row.color + '">' + marker + '</b> ' + escape(title) +
          ' <small>' + (axes.length === 1 ? "" : axes.indexOf(unit(row)) === 0 ? "왼쪽 " : "오른쪽 ") + unit(row) + info + "</small></span>";
      }).join("");
      const count = rows.length && rows.some(row => row.values.some(Number.isFinite));
      if (needs && failed) $("#dc-message").innerHTML = '시간별 자료를 불러오지 못했습니다. <button data-task="retry">다시 시도</button>';
      else if (needs && !hours) announce("시간별 자료를 불러오고 있습니다…");
      else if (!count) announce("이 기간과 항목에 관측값이 없습니다. 관측지 또는 기간을 바꿔 주세요.");
      else announce("");
      $("#dc-note").textContent = [
        "한국시간 기준 · " + dates.length + "일",
        "그래프에 마우스를 올리거나 화면을 터치해 값을 확인하세요. Ctrl + 휠로 기간을 조절합니다.",
        "관측값이 없으면 —로 표시합니다.",
        rows.some(hourly) ? "01:00은 01:00~01:59의 집계입니다." : "",
        rows.some(hourly) && rows.some(r => !hourly(r)) ? "일별 값은 해당 날짜 중앙에 표시합니다." : "",
        ref ? "덕진면은 일별만 제공합니다." : "",
        axes.length === 2 ? "비교할 수 있는 단위는 최대 두 가지입니다." : "",
      ].filter(Boolean).join(" ");
      $('[data-task="export"]').disabled = !count || rows.length !== choices.length;
      readout.hidden = !count;
      picture = null;
      cursor = null;
      if (count) paint();
      else canvas.replaceChildren();
    }
    function point(event) {
      if (!picture) return;
      const box = canvas.getBoundingClientRect();
      const {left, right,slots} = picture;
      const i = Math.floor((event.clientX-box.left-left)/(right-left)*slots);
      inspect(i);
    }
    canvas.addEventListener("pointermove", event => { if (event.pointerType !== "touch") point(event); });
    canvas.addEventListener("click", point);
    readout.addEventListener("keydown", event => {
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      event.preventDefault();
      inspect(cursor + (event.key === "ArrowLeft" ? -1 : 1));
    });
    canvas.addEventListener("wheel", event => {
      if (!picture || !event.ctrlKey || !event.deltaY) return;
      event.preventDefault();
      const days = model.dates.length;
      const size = Math.max(1, Math.min(daysBetween(first,latest)+1, event.deltaY > 0 ? Math.ceil(days * 1.5) : Math.floor(days / 1.5)));
      const f = Math.min(1,Math.max(0,(event.clientX-canvas.getBoundingClientRect().left-picture.left)/(picture.right-picture.left)));
      let from = shift(model.dates[0],Math.round(f*(days-size)));
      if (from < first) from = first;
      if (shift(from,size-1) > latest) from = shift(latest,1-size);
      range(from,shift(from,size-1));
    },{passive:false});
    function download() {
      const {dates,rows} = model;
      const csv = [["관측일","시간(KST)","관측지","관측 항목","집계 단위","값","단위"].join(",")];
      for (const row of rows) {
        row.values.forEach((value,i) => {
          const date = dates[hourly(row) ? Math.floor(i/24) : i];
          csv.push([date,hourly(row) ? stamp(i%24) : "",site(row.id).label,metrics[row.metric][0],
            hourly(row) ? "시간별" : "일별",value,unit(row)].join(","));
        });
      }
      const link = document.createElement("a");
      link.href = URL.createObjectURL(new Blob(["\uFEFF"+csv.join("\r\n")], {type:"text/csv;charset=utf-8"}));
      link.download = "영암날씨_그래프_" + dates[0] + "_" + dates.at(-1) + ".csv";
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href),1000);
    }
    controls();
    render();
    let width = canvas.clientWidth;
    const observer = new ResizeObserver(() => {
      if (picture && width !== canvas.clientWidth) {
        width = canvas.clientWidth;
        paint();
      }
    });
    observer.observe(canvas);
  }
  if (typeof module !== "undefined" && module.exports) module.exports = {series, scale, units, graph, datesIn, metrics};
  if (typeof window !== "undefined") window.YeongamComparison = {start};
})();
