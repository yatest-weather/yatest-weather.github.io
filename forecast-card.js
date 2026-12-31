// Daily observations stay in the existing station card. Forecast times are KST,
// independent of the time zone on the reader's device.
(() => {
  "use strict";

  const HOUR = 3600000;
  const DAY = HOUR * 24;
  const KST = HOUR * 9;
  const labels = ["관측", "오늘", "내일", "모레"];
  const sky = {1:"맑음", 3:"구름많음", 4:"흐림"};
  const rain = {1:"비", 2:"비/눈", 3:"눈", 4:"소나기"};
  const missing = "—";
  const pad = value => String(value).padStart(2, "0");
  const kstDate = time => new Date(time + KST).toISOString().slice(0,10);
  const shortDate = iso => Number(iso.slice(5,7)) + "/" + Number(iso.slice(8,10));
  const safeNumber = (value, min, max) =>
    Number.isFinite(value) && value >= min && value <= max ? String(value) : missing;

  function rainfall(value) {
    if (value === "강수없음" || value === "강수 없음") return "0";
    if (typeof value !== "string" || value.length > 24) return missing;
    const mm = value.replace(/\s|mm/gi, "");
    if (mm === "30이상50미만") return "30~50";
    if (!/^\d{1,3}(?:\.\d{1,2})?(?:~\d{1,3}(?:\.\d{1,2})?)?(?:이상|미만)?$/.test(mm)) return missing;
    if (mm.endsWith("미만")) return "<" + mm.slice(0,-2);
    if (mm.endsWith("이상")) return "≥" + mm.slice(0,-2);
    return mm;
  }

  function skyText(row) {
    if (row.precip === 0) return sky[row.sky] ?? missing;
    return rain[row.precip] ?? missing;
  }

  // Never carry yesterday's time slots into today's panel after midnight.
  function forecastFor(data, id, offset, now) {
    const date = kstDate(now + offset * DAY);
    const empty = {date, rows:[], note:"이 지점의 예보가 아직 없습니다."};
    if (data?.source !== "kma-vilage" || !id ||
        !/^\d{4}-\d{2}-\d{2}T\d{2}:00:00\+09:00$/.test(data.issuedAt)) return empty;
    const issue = Date.parse(data.issuedAt);
    if (!Number.isFinite(issue) || issue > now) return empty;
    const issued = shortDate(data.issuedAt)+" "+data.issuedAt.slice(11,16)+" 발표";
    // After two missed KMA bulletins an old forecast could mislead growers.
    if (now - issue >= 6 * HOUR) {
      return {...empty, issued, note:"예보 갱신이 늦어져 이전 예보는 표시하지 않습니다."};
    }
    const records = data.byStation?.[id];
    if (!Array.isArray(records)) return {...empty, issued};
    const timeline = new Map();
    const midnight = Date.parse(date+"T00:00:00+09:00");
    for (const row of records) {
      if (row?.date !== date || !Number.isInteger(row.hour) || row.hour < 0 || row.hour > 23 ||
          midnight + row.hour * HOUR <= now) continue;
      timeline.set(row.hour, row);
    }
    const rows = [...timeline.values()].sort((a,b) => a.hour - b.hour);
    const endOfDay = !offset && (now - midnight) >= 23 * HOUR;
    const note = rows.length ? "" : endOfDay ? "오늘 남은 시간의 예보가 없습니다. 내일 탭을 확인하세요." : "이 날짜의 예보가 없습니다.";
    return {date, rows, issued, note, delayed: now - issue > 4 * HOUR};
  }

  const columns = [
    ["시각", row => pad(row.hour)+"시"],
    ["날씨", skyText],
    ["기온", row => safeNumber(row.temperature, -70, 70), "℃"],
    ["강수확률", row => safeNumber(row.probability, 0, 100), "%"],
    ["강수량", row => rainfall(row.rain), "mm"],
    ["습도", row => safeNumber(row.humidity, 0, 100), "%"],
    ["풍속", row => safeNumber(row.wind, 0, 200), "m/s"],
  ];
  function mount(root, initialData) {
    const card = root.parentElement;
    const doc = root.ownerDocument;
    let data = initialData, stationId, active = 0;
    const node = (tag, cls, text) => {
      const el = doc.createElement(tag);
      el.className = cls;
      if (text != null) el.textContent = text;
      return el;
    };
    const button = (text, cls) => {
      const control = node("button", cls, text);
      control.type = "button";
      return control;
    };
    const tabs = node("div", "kma-periods");
    tabs.setAttribute("role", "group");
    tabs.setAttribute("aria-label", "관측과 일자별 기상청 예보 선택");
    const dates = [];
    const buttons = labels.map((label, index) => {
      const control = button(label,"kma-period");
      const date = node("small","kma-date");
      dates.push(date);
      control.append(date);
      control.addEventListener("click", () => {
        active = index;
        render();
      });
      tabs.append(control);
      return control;
    });
    const panel = node("div","kma-panel");
    const title = node("strong","kma-day");
    title.setAttribute("aria-live","polite");
    const issue = node("span","kma-issue");
    const previous = button("‹","kma-arrow");
    const next = button("›","kma-arrow");
    previous.setAttribute("aria-label","이전 시간대");
    next.setAttribute("aria-label","다음 시간대");
    const head = node("div","kma-head");
    head.append(title, previous, next);
    const message = node("p","kma-info");
    const view = node("div","kma-scroll");
    view.tabIndex = 0;
    view.setAttribute("role","region");
    view.setAttribute("aria-label","시간별 예보, 좌우로 이동");
    const footer = node("div","kma-source");
    const source = node("a","","기상청 단기예보");
    source.href = "https://www.data.go.kr/data/15084084/openapi.do";
    source.target = "_blank";
    source.rel = "noopener noreferrer";
    footer.append(source, issue);
    panel.append(head,message,view, footer);
    root.replaceChildren(tabs,panel);
    function navigate() {
      const end = Math.max(0,view.scrollWidth - view.clientWidth);
      previous.hidden = next.hidden = !end || view.hidden;
      previous.disabled = view.scrollLeft <= 1;
      next.disabled = view.scrollLeft >= end - 1;
    }
    for (const [arrow,sign] of [[previous,-1],[next,1]]) {
      arrow.addEventListener("click", () => {
        view.scrollBy({left: sign * Math.max(65, view.clientWidth - 130), behavior:"auto"});
      });
    }
    view.addEventListener("scroll",navigate,{passive:true});
    if (typeof ResizeObserver === "function") new ResizeObserver(navigate).observe(view);
    function tableFor(rows, date) {
      const table = node("table","kma-table");
      const caption = node("caption","visually-hidden",date+" 기상청 시간별 예보, 한국시간");
      table.append(caption);
      const body = node("tbody","");
      for (const [i,[label,read,unit]] of columns.entries()) {
        const tr = node("tr","");
        const heading = node("th","",label);
        heading.scope = "row";
        if (unit) heading.append(node("small","", " "+unit));
        tr.append(heading);
        for (const row of rows) {
          const cell = node(i === 0 ? "th" : "td","",read(row));
          if (i === 0) cell.scope = "col";
          if (i===2) cell.className = "kma-temp";
          if (i===4 && !["0",missing].includes(cell.textContent)) cell.className = "kma-wet";
          tr.append(cell);
        }
        body.append(tr);
        table.append(body);
      }
      return table;
    }
    let lastHour;
    function render() {
      const now = Date.now();
      lastHour = Math.floor(now / HOUR);
      for (const [i,tab] of buttons.entries()) {
        tab.setAttribute("aria-pressed",String(i === active));
        if (i) dates[i].textContent = shortDate(kstDate(now + (i-1)*DAY));
      }
      root.hidden = !stationId;
      panel.hidden = !active || !stationId;
      card.classList.toggle("showing-forecast",!panel.hidden);
      if (panel.hidden) return;
      const summary = forecastFor(data, stationId, active-1, now);
      title.textContent = shortDate(summary.date)+" 시간별 예보";
      issue.textContent = summary.issued ?? "";
      message.textContent = summary.note || (summary.delayed ? "새 예보가 늦어져 직전 발표 자료를 표시합니다." :
        "관측지 주변 예보 · 좌우로 이동해 보세요.");
      message.classList.toggle("kma-delay", Boolean(summary.delayed || summary.note));
      view.hidden = !summary.rows.length;
      view.replaceChildren(...(summary.rows.length ? [tableFor(summary.rows,summary.date)] : []));
      view.scrollLeft = 0;
      navigate();
    }
    // Keep a long-lived tab in sync with Korea's midnight and advancing hours.
    const refresh = () => {
      if (root.isConnected && !doc.hidden && Math.floor(Date.now()/HOUR) !== lastHour) render();
    };
    const timer = setInterval(() => {
      if (!root.isConnected) clearInterval(timer);
      else refresh();
    }, 60000);
    function update(id, nextData) {
      if (nextData !== undefined) data = nextData;
      stationId = id;
      if (!id) active = 0;
      render();
    }
    render();
    return update;
  }
  if (typeof window !== "undefined") window.YeongamForecastCard = {mount};
  if (typeof module !== "undefined") module.exports = {forecastFor, rainfall, skyText, mount};
})();
