// Rain analysis uses only published aggregates; no sensor value is filled or corrected here.
(() => {
  "use strict";
  const DAY = 86400000;
  const pad = n => String(n).padStart(2, "0");
  const shift = (date, n) => new Date(Date.parse(date) + n * DAY).toISOString().slice(0, 10);
  const length = (start,end) => (Date.parse(end) - Date.parse(start)) / DAY + 1;
  const datesIn = (start,end) => Array.from({length:length(start,end)}, (_,i) => shift(start,i));
  const mm = n => Number.isFinite(n) ? n > 0 && n < .1 ? "<0.1" : n.toFixed(1) : "—";
  const round = n => Math.round(n * 10000) / 10000;
  const md = date => date.slice(5).replace("-","/");
  const valid = x => Number.isFinite(x) && x >= 0;
  const palette = ["#15665a", "#2867aa", "#c45320", "#7754ac", "#b92d66", "#007b91", "#806218"];
  const durations = [60,180,1440];
  const escape = text => String(text).replace(/[&<>"']/g, c => ({"&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;"}[c]));
  const stationColor = (id, stations) => palette[stations.findIndex(s => s.id === id) % palette.length];
  function summarize(dates, values) {
    let validDays = 0, total = 0, wet = 0, latest = null, longest = 0, dry = 0, maximum = null;
    const running = values.map((value,i) => {
      if (!valid(value)) { dry = 0; return null; }
      validDays++;
      total += value;
      if (!maximum || value > maximum.amount) maximum = {amount:value,date:dates[i]};
      if (value >= .1) {
        latest = dates[i];
        wet++;
        dry = 0;
      } else longest = Math.max(longest, ++dry);
      // Never draw a lower bound as the true cumulative rainfall after a missing day.
      return validDays === i + 1 ? round(total) : null;
    });
    const complete = validDays === dates.length && validDays > 0;
    return {validDays, running, complete, measured: validDays ? round(total) : null,
      total: complete ? round(total) : null, wet:complete ? wet : null,
      longest:complete ? longest : null, latest, maximum};
  }
  function lastRain(id, end, start, read) {
    for (let n = 0, date = end; date >= start; n++,date = shift(date,-1)) {
      const value = read(id,date);
      if (!valid(value)) return {days:n || null, since:null, uncertain:true};
      if (value >= .1) return {days:n, since:date, uncertain:false};
    }
    return {days:length(start,end), since:null, uncertain:true};
  }
  function timeAt(date, minute) {
    const offset = Math.floor(minute / 1440);
    const h = minute - offset * 1440;
    return shift(date,offset) + " " + pad(Math.floor(h/60)) + ":" + pad(h%60);
  }
  // The daily archive indexes a window by its last included minute, not its start.
  function peaksFor(archive, id, dates) {
    const offset = length(archive.startDate, dates[0]) - 1;
    const records = archive.dailyByStation[id];
    return durations.map((minutes, j) => {
      let best = null, count = 0;
      for (let i=0;i<dates.length;i++) {
        const row = records?.[offset + i]?.[j];
        if (!row || !valid(row[0]) || !(row[2] > 0)) continue;
        count += row[2];
        if (!best || row[0] > best.amount) {
          best = {amount:row[0], start:timeAt(dates[i],row[1]-minutes+1), end:timeAt(dates[i],row[1])};
        }
      }
      return {minutes, count, complete:count === dates.length * 1440, best};
    });
  }

  // Screening, not automatic correction. Compare aligned clock hours, never daily-only sites.
  function spotChecks(hours, ids, dates) {
    const hits = [];
    const all = Object.entries(hours.hourlyByStation);
    const offset = (length(hours.startDate,dates[0])-1)*24;
    for (let n=0; n<dates.length*24; n++) {
      const entries = all.map(([id,records]) => [id,records[offset+n]?.[4] ?? null]);
      for (const [id,value] of entries) {
        if (!ids.includes(id) || !valid(value) || value < 20) continue;
        const peers = entries.filter(([other,v]) => other !== id && valid(v)).map(([,v])=>v).sort((a,b)=>a-b);
        if (peers.length < 3) continue;
        const m = Math.floor(peers.length/2);
        const median = peers.length % 2 ? peers[m] : (peers[m-1] + peers[m])/2;
        if (value - median >= 20 && value >= median * 3) {
          hits.push({id,value,median,entries,when:timeAt(dates[Math.floor(n/24)],n%24*60)});
        }
      }
    }
    return hits.sort((a,b)=>b.value-a.value || a.when.localeCompare(b.when));
  }

  const formatAxis = n => String(Number(n.toFixed(2)));
  function chart(dates, rows, width) {
    const left = 48, right = width - 48, top = 36, bottom = width > 540 ? 292 : 241;
    const span = (right-left) / dates.length;
    const x = i => left + (i+.5)*span;
    const max = values => values.reduce((acc,n) => Number.isFinite(n) ? Math.max(acc,n) : acc,0);
    const step = value => {
      const rough = Math.max(.025,value/4);
      const p = 10**Math.floor(Math.log10(rough));
      return [1,2,2.5,5,10].find(n=>n*p >= rough)*p;
    };
    const increment = step(max(rows.flatMap(row=>row.values)));
    const totalStep = step(max(rows.flatMap(row=>row.running)));
    const y = (value, tick) => bottom - (bottom-top) * value / (4*tick);
    const label = (x,y,text,anchor="middle") => '<text x="'+x+'" y="'+y+'" text-anchor="'+anchor+'">'+escape(text)+'</text>';
    let svg = '<svg xmlns="http://www.w3.org/2000/svg" role="img" aria-label="일강수량 막대와 기간 누적강수량 꺾은선" viewBox="0 0 '+width+' '+(bottom+39)+'">';
    svg += label(left,19,"일별 mm","start")+label(right,19,"누적 mm","end");
    for (let k=0;k<=4;k++) {
      const py = y(k,1);
      svg += '<path stroke="#dce5eb" d="M'+left+' '+py+'H'+right+'"/>';
      svg += label(left-6,py+4,formatAxis(increment*k),"end")+label(right+6,py+4,formatAxis(totalStep*k),"start");
    }
    const every = Math.max(1,Math.ceil(dates.length / Math.floor((right-left)/61)));
    for (let i=0;i<dates.length;i+=every) svg += label(x(i),bottom+22,md(dates[i]));
    const group = Math.min(65, span*.84), bar = group / rows.length;
    rows.forEach(({values,color},j)=>{
      let path = "";
      values.forEach((value,i)=>{
        if (value > 0) path += "M"+(x(i)+(j-(rows.length-1)/2)*bar).toFixed(2)+" "+bottom+"V"+y(value,increment).toFixed(2);
      });
      svg += '<path stroke="'+color+'" stroke-width="'+Math.max(.3,bar*.85)+'" opacity=".47" d="'+path+'"/>';
    });
    for (const row of rows) {
      let path = "", dots = "";
      row.running.forEach((v,i)=>{
        if (v === null) return;
        const px=x(i).toFixed(2), py=y(v,totalStep).toFixed(2);
        path += (i ? "L" : "M") + px + " " + py;
        if (span>21 || row.running[i+1] == null) dots += '<circle cx="'+px+'" cy="'+py+'" r="3.1" fill="'+row.color+'" stroke="#fff"/>';
      });
      svg += '<path stroke="'+row.color+'" fill="none" stroke-width="2.4" d="'+path+'"/>'+dots;
    }
    return {left,right,x,svg:svg+'<path data-guide stroke="#58718a" stroke-dasharray="4 4" d="M0 '+top+'V'+bottom+'"/></svg>'};
  }
  const api = {summarize, lastRain, peaksFor, spotChecks, chart, datesIn};
  if (typeof module === "object" && module.exports) module.exports = api;
  if (typeof window === "undefined") return;
  window.YeongamRainAnalysis = {start};

  function start({snapshot,lookupDay,query,selectFields}) {
    const section = document.getElementById("monthly-rain");
    const month = document.getElementById("monthly-rain-content");
    const monthly = window.YeongamMonthlyRain;
    if (!section || !month || !monthly?.subscribe || !snapshot || !lookupDay || section.querySelector(".ra-tabs")) return;
    const stations = [...snapshot.stations, ...(snapshot.referenceStation ? [snapshot.referenceStation] : [])];
    const fields = snapshot.stations.map(s=>s.id);
    const periods = Object.values(window.YeongamObservationArchive.dailyByStation).map(days=>days[0]?.date);
    const first = [...periods,window.YeongamRdaOriginal?.rows?.[0]?.date].filter(Boolean).sort()[0];
    const labels = new Map(stations.map(s=>[s.id,s.area+" "+s.name]));
    const name = id => escape(labels.get(id));
    const col = id => stationColor(id,stations);
    const badge = id => '<span class="ra-site"><i style="background:'+col(id)+'"></i>'+name(id)+'</span>';
    const fromUrl = query.get("rain");
    let mode = ["period","peaks"].includes(fromUrl) ? fromUrl : "monthly";
    let selection, rangeEnd, rows, dates, picture, focus, cachedPeaks, cachedHours;
    let sequence = 0;
    const cache = new Map();
    function read(id, date) {
      const key = id+date;
      if (!cache.has(key)) cache.set(key,lookupDay([id],date)?.stations[0]?.summary?.rainTotal ?? null);
      return cache.get(key);
    }
    const $ = key => section.querySelector(key);
    const create = (tag,cls) => Object.assign(document.createElement(tag),{className:cls});
    $("#monthly-rain-title").textContent = "강수량 분석";
    const caption = $(".section-caption");
    const actions = create("div","ra-tabs");
    actions.setAttribute("role","group");
    actions.setAttribute("aria-label","강수량 분석 방식");
    actions.innerHTML = '<button data-view="monthly">월별 비교</button><button data-view="period">기간 누적</button><button data-view="peaks">집중강수</button>';
    const field = create("button","ra-fields");
    field.textContent = "관찰포 6곳";
    field.addEventListener("click",selectFields);
    const panel = create("div","ra-panel");
    panel.innerHTML = '<div class="ra-period"><label>시작일 <input type="date" required id="ra-from"></label>'+
      '<label>종료일 <input type="date" required id="ra-to"></label>'+
      '<div class="ra-quick"><button data-days="7">7일</button><button data-days="30">30일</button><button data-days="90">90일</button>'+
      '<button data-action="year">연초부터</button><button data-action="latest">최근 30일</button></div></div>'+
      '<div class="ra-head"><span id="ra-selection"></span><button data-action="csv">CSV 저장</button></div>'+
      '<div id="ra-result" aria-live="polite"></div>';
    month.before(actions);
    month.after(panel);
    const periodStart = $("#ra-from"), periodEnd = $("#ra-to"), result = $("#ra-result");
    const hourlyUrl = document.getElementById("weekly").dataset.hourlyUrl;
    const peakUrl = section.dataset.rainPeaksUrl;
    const messages = {
      monthly:"관측지별 월 합계를 비교하거나 선택한 지점의 평균을 봅니다.",
      period:"막대는 일강수량, 꺾은선은 시작일부터의 누적강수량입니다. 날짜를 짚어 관측지별 값을 확인하세요.",
      peaks:"관찰포 1분 자료에서 1분씩 옮겨 가며 비가 가장 많이 내린 연속 1시간·3시간·24시간을 찾습니다.",
    };
    function view() {
      for (const button of actions.children) button.setAttribute("aria-pressed",String(button.dataset.view === mode));
      month.hidden = mode !== "monthly";
      panel.hidden = !month.hidden;
      if (caption) caption.textContent = messages[mode];
      const tools = section.querySelector(".public-detail-tools");
      if (tools && !field.isConnected) tools.prepend(field);
      if (selection) render();
    }
    function setRange(from,to) {
      periodStart.value = from < first ? first : from;
      periodEnd.value = to > rangeEnd ? rangeEnd : to;
      render();
    }
    function sync(info) {
      selection = info.ids.filter(id=>labels.has(id));
      field.setAttribute("aria-pressed",String(selection.length===fields.length && fields.every(id=>selection.includes(id))));
      const end = info.latest || snapshot.referenceDate;
      for (const input of [periodStart,periodEnd]) { input.min = first; input.max = end; }
      if (!rangeEnd) {
        const to = query.get("to") || query.get("date") || end;
        periodEnd.value = to;
        if (!periodEnd.validity.valid) periodEnd.value = end;
        periodStart.value = query.get("from") || shift(periodEnd.value,-29);
        if (!periodStart.validity.valid || periodStart.value > periodEnd.value) periodStart.value = first > shift(periodEnd.value,-29) ? first : shift(periodEnd.value,-29);
      } else if (periodEnd.value === rangeEnd && rangeEnd !== end && periodStart.validity.valid) {
        const newStart = shift(periodStart.value, length(rangeEnd,end)-1);
        periodStart.value = newStart < first ? first : newStart;
        periodEnd.value = end;
      }
      rangeEnd = end;
      view();
    }
    function resultTable(head, body) {
      return '<div class="ra-scroll" tabindex="0" role="region" aria-label="관측지 비교 표"><table><thead><tr>'+
        head.map(h=>'<th scope="col">'+h+'</th>').join("")+'</tr></thead><tbody>'+body+'</tbody></table></div>';
    }
    function summaryTable() {
      const body = rows.map(row=>{
        const {dry,maximum} = row;
        return '<tr><th scope="row">'+badge(row.id)+'</th><td><strong>'+mm(row.total)+'</strong></td><td>'+
          (row.wet ?? "—")+'</td><td>'+ (maximum ? mm(maximum.amount) + (maximum.amount > 0 ? ' <small>'+maximum.date+'</small>' : "") + (!row.complete ? ' <small class="ra-warn">관측된 날 중 최대</small>' : "") : "—")+
          '</td><td>'+(dry.since ? dry.since : "—")+'</td><td>'+(dry.uncertain ? "확인 불가" : dry.days+"일")+
          '</td><td>'+(row.longest === null ? "—" : row.longest+"일")+'</td><td>'+row.validDays+" / "+dates.length+"</td></tr>";
      }).join("");
      return resultTable(["관측지","기간 합계 (mm)","강수일수 (일)","일 최대 (mm)","마지막 강수일","종료일 기준 무강수","기간 최장 무강수","유효 일수"],body);
    }
    function paint() {
      const plot = $("#ra-plot");
      if (!plot || !plot.clientWidth || mode !== "period") return;
      picture = chart(dates,rows,Math.max(290,plot.clientWidth));
      plot.innerHTML = picture.svg;
      inspect(focus);
    }
    function inspect(index) {
      if (!picture) return;
      focus = Math.max(0,Math.min(dates.length-1,index));
      $("#ra-when").textContent = dates[focus];
      $("#ra-prev").disabled = !focus;
      $("#ra-next").disabled = focus === dates.length-1;
      $("[data-guide]").setAttribute("transform","translate("+picture.x(focus)+" 0)");
      $("#ra-values").innerHTML = rows.map(row=>'<span>'+badge(row.id)+' 일 <b>'+mm(row.values[focus])+'</b> · 누적 <b>'+
        mm(row.running[focus])+'</b> mm</span>').join("");
    }
    function plotPeriod() {
      const complete = rows.filter(row=>row.complete).sort((a,b)=>b.total-a.total);
      const high = complete[0], low = complete.at(-1);
      const partial = rows.length !== complete.length;
      let summary = "";
      if (high && complete.length > 1 && high.total === low.total) summary = "자료가 모두 있는 "+complete.length+"곳의 누적강수량이 같습니다. <strong>"+mm(high.total)+" mm</strong>";
      else if (high && complete.length > 1) summary = "최다 "+name(high.id)+" "+mm(high.total)+" mm · 최소 "+name(low.id)+" "+mm(low.total)+
        " mm <strong>차이 "+mm(high.total-low.total)+" mm</strong>";
      else if (high) summary = name(high.id)+" <strong>"+mm(high.total)+" mm</strong> · 강수 "+high.wet+"일";
      else summary = "모든 날짜의 자료가 있는 관측지가 없습니다.";
      result.innerHTML = '<div class="ra-summary">'+summary+(partial ? " <small>완료 지점만 비교</small>":"")+
        '</div><div class="ra-key"><span>▮ 일강수량 · 왼쪽</span><span>━ 기간 누적 · 오른쪽</span></div>'+
        '<div id="ra-plot"></div><div class="ra-readout" tabindex="0" aria-label="날짜별 강수량, 좌우 방향키로 이동">'+
        '<div><button id="ra-prev" data-action="prev" aria-label="이전 날짜">‹</button><b id="ra-when"></b>'+
        '<button id="ra-next" data-action="next" aria-label="다음 날짜">›</button></div><div id="ra-values"></div></div>'+
        summaryTable()+'<p class="ra-note">강수일은 하루 0.1 mm 이상입니다. 마지막 강수일과 연속 무강수는 조회 기간 밖도 포함해 종료일부터 거슬러 봅니다. '+
        '일자료가 빠지면 해당 지점의 누적선은 그 전날까지만 표시하고, 기간 합계와 강수일수는 비워 둡니다.</p>';
      focus = dates.length-1;
      paint();
    }
    function peakBlock() {
      const peakRows = rows.filter(r=>fields.includes(r.id));
      const ref = rows.some(r=>!fields.includes(r.id));
      const head = ["관측지","연속 1시간","연속 3시간","연속 24시간"];
      const body = peakRows.map(row=>{
        const cells = row.peaks.map(peak=>{
          if (!peak.best) return '<td>—<small>자료 없음</small></td>';
          const {amount,start,end} = peak.best;
        const sameYear = dates[0].slice(0,4) === dates.at(-1).slice(0,4) && start.slice(0,4) === end.slice(0,4);
        const times = start.slice(0,10) === end.slice(0,10) ? end.slice(11) : sameYear ? end.slice(5) : end;
          return '<td><strong>'+mm(amount)+' mm</strong>'+
            (amount > 0 ? '<small>'+(sameYear ? start.slice(5) : start)+' ~ '+times+'</small>' : "")+
            (peak.complete ? "" : '<small class="ra-warn">일부 구간만 확인</small>')+'</td>';
        }).join("");
        return '<tr><th scope="row">'+badge(row.id)+'</th>'+cells+'</tr>';
      }).join("");
      const best = peakRows.filter(r=>r.peaks[0].best && r.peaks[0].complete).sort((a,b)=>b.peaks[0].best.amount-a.peaks[0].best.amount)[0];
      const banner = best?.peaks[0].best;
      const top = banner && banner.amount > 0 ?
        '<div class="ra-summary">1시간 최다 강수 <strong>'+name(best.id)+' '+mm(banner.amount)+' mm</strong> '+banner.start+' ~ '+banner.end.slice(5)+
        (peakRows.some(r=>!r.peaks[0].complete) ? ' <small>모든 구간이 확인된 지점끼리 비교</small>' : "")+'</div>' : "";
      result.innerHTML = top + resultTable(head, body) +
        '<p class="ra-note">예를 들어 14:30~15:29는 60분입니다. 한국시간으로 마지막 1분이 조회 기간에 포함된 구간을 비교하므로 시작은 전날일 수 있습니다. '+
        '각 구간에 빠진 분이 있으면 제외합니다. 동률은 첫 구간, 일부 구간만 확인된 값은 관측 가능한 범위의 최대입니다.'+
        (ref ? " 덕진면은 일자료만 제공해 제외했습니다." : "")+'</p>' +
        '<div id="ra-checks"><button data-action="checks">관찰포 6곳 같은 시각 비교</button> <small>강수량 차이가 큰 시간 찾기</small></div>';
    }
    function checks(hours) {
      const candidates = spotChecks(hours, selection, dates);
      const wrap = $("#ra-checks");
      wrap.innerHTML = '<h3>관찰포 간 차이가 큰 시간 <span>'+candidates.length+'건</span></h3>'+
        '<p class="ra-note">정시부터 1시간 동안 선택 지점에 내린 비가 다른 관찰포 중앙값보다 20 mm 이상 많고 3배 이상인 경우를 표시합니다. '+
        '다른 관찰포 3곳 이상에 값이 있을 때만 비교합니다. 국지성 비일 수도 있으므로 오류로 확정하거나 값을 바꾸지 않습니다.</p>';
      if (!candidates.length) {
        wrap.insertAdjacentHTML("beforeend", '<p class="ra-note">비교 가능한 시간 중 이 조건에 해당하는 값이 없습니다.</p>');
        return;
      }
      const display = candidates.slice(0,100).map(item=>'<tr><th scope="row">'+item.when+'</th><td>'+name(item.id)+'</td>'+
        item.entries.map(([id,value])=>'<td'+(id===item.id ? ' class="ra-warn"':"")+'>'+mm(value)+'</td>').join("")+'</tr>').join("");
      wrap.insertAdjacentHTML("beforeend",resultTable(["시작 시각","확인할 지점",...candidates[0].entries.map(([id])=>name(id))], display)+
        '<p class="ra-note">단위 mm · 정시 기준 강수량이 큰 순서로 최대 100건까지 표시합니다. 위의 연속 구간 최대와 시각이 다를 수 있습니다.</p>');
    }
    async function getData(key,url) {
      if (!url) throw new Error("연결할 자료 없음");
      const response = await fetch(url);
      if (!response.ok) throw new Error("관측 파일을 받을 수 없습니다.");
      const archive = await response.json();
      const peaks = key === "peaks";
      const arrays = peaks ? archive.dailyByStation : archive.hourlyByStation;
      const count = length(archive.startDate,archive.referenceDate)*(peaks ? 1 : 24);
      if (archive.referenceDate !== snapshot.referenceDate || archive.source !== (peaks ? "sta-rain-peaks":"sta-hourly-aggregate") ||
        !fields.every(id=>Array.isArray(arrays?.[id]) && arrays[id].length===count)) throw new Error("관측기간 불일치");
      return archive;
    }
    async function showPeaks(token) {
      const selected = rows.filter(row=>fields.includes(row.id));
      if (!selected.length) {
        result.innerHTML = '<p class="ra-empty">덕진면은 일별 강수량만 제공합니다. <button data-action="fields">관찰포 6곳으로 보기</button></p>';
        return;
      }
      if (!peakUrl) { result.textContent = "이 게시본에 연속 강수량 자료가 없습니다."; return; }
      result.textContent = "분 단위로 계산한 강수 구간을 불러오는 중입니다…";
      try {
        cachedPeaks ??= getData("peaks",peakUrl);
        const data = await cachedPeaks;
        if (token !== sequence) return;
        for (const row of selected) row.peaks = peaksFor(data,row.id,dates);
        peakBlock();
        $('[data-action="csv"]').disabled = false;
      } catch {
        cachedPeaks = null;
        if (token === sequence) result.innerHTML = '<p class="ra-empty">집중강수 자료를 불러오지 못했습니다. <button data-action="retry">다시 시도</button></p>';
      }
    }
    async function showChecks(token) {
      const wrap = $("#ra-checks");
      wrap.textContent = "관찰포 6곳의 같은 시각 강수량을 비교하고 있습니다…";
      try {
        cachedHours ??= getData("hours",hourlyUrl);
        const data = await cachedHours;
        if (token === sequence) checks(data);
      } catch {
        cachedHours = null;
        if (token === sequence) wrap.innerHTML = '시간별 자료를 불러오지 못했습니다. <button data-action="checks">다시 시도</button>';
      }
    }
    function render() {
      const version = ++sequence;
      picture = null;
      if (mode==="monthly") return;
      const csv = $('[data-action="csv"]');
      csv.disabled = true;
      $("#ra-selection").textContent = selection.map(id=>labels.get(id)).join(" · ") || "선택 없음";
      if (!selection.length) {
        result.innerHTML = '<p class="ra-empty">관측지를 선택해 주세요. <button data-action="fields">관찰포 6곳 선택</button></p>';
        return;
      }
      if (!periodStart.validity.valid || !periodEnd.validity.valid || periodStart.value>periodEnd.value) {
        result.textContent = first+" ~ "+rangeEnd+" 사이에서 시작일과 종료일을 날짜 순서대로 지정하세요.";
        return;
      }
      dates = datesIn(periodStart.value,periodEnd.value);
      for (const btn of panel.querySelectorAll("[data-days]")) btn.setAttribute("aria-pressed",String(Number(btn.dataset.days)===dates.length));
      rows = selection.map(id=>({id,color:col(id)}));
      if (mode==="peaks") return showPeaks(version);
      for (const row of rows) {
        row.values = dates.map(date=>read(row.id,date));
        Object.assign(row, summarize(dates,row.values));
        row.dry = lastRain(row.id,periodEnd.value,first,read);
      }
      csv.disabled = false;
      plotPeriod();
    }
    function download() {
      const output = [];
      if (mode==="period") {
        output.push(["관측일","관측지","일강수량(mm)","조회 시작일부터 누적(mm)","강수일(0.1mm 이상=1)","강수자료 상태"]);
        dates.forEach((date,i)=>rows.forEach(r=>{
          const value = r.values[i];
          output.push([date,labels.get(r.id),value,r.running[i],valid(value) ? Number(value>=.1) : null,valid(value) ? "관측" : "미집계"]);
        }));
      } else {
        output.push(["조회 시작","조회 종료","관측지","연속 시간(h)","최대 강수량(mm)","시작(KST)","마지막 분(KST)","유효 구간 수","전체 구간 수"]);
        for (const row of rows) for (const p of row.peaks ?? []) {
          output.push([dates[0],dates.at(-1),labels.get(row.id),p.minutes/60,p.best?.amount,
            p.best?.start,p.best?.end,p.count,dates.length*1440]);
        }
      }
      const csv = output.map(row=>row.map(v=>'"'+String(v ?? "").replaceAll('"','""')+'"').join(",")).join("\r\n");
      const link = document.createElement("a");
      link.href = URL.createObjectURL(new Blob(["\uFEFF", csv], {type:"text/csv;charset=utf-8"}));
      link.download = (mode==="peaks" ? "집중강수" : "누적강수량")+"_"+dates[0]+"_"+dates.at(-1)+".csv";
      link.click();
      setTimeout(()=>URL.revokeObjectURL(link.href),1500);
    }
    actions.addEventListener("click", event=>{
      const which = event.target.closest("[data-view]")?.dataset.view;
      if (which && which !== mode) { mode=which; view(); }
    });
    panel.addEventListener("change", event=>{
      if (event.target.matches("input")) render();
    });
    panel.addEventListener("click", event=>{
      const button = event.target.closest("button");
      if (!button) return;
      const to = periodEnd.validity.valid ? periodEnd.value : rangeEnd;
      if (button.dataset.days) return setRange(shift(to,1-Number(button.dataset.days)),to);
      switch (button.dataset.action) {
        case "year": return setRange(to.slice(0,4)+"-01-01",to);
        case "latest": return setRange(shift(rangeEnd,-29),rangeEnd);
        case "fields": return selectFields();
        case "csv": return download();
        case "prev": return inspect(focus-1);
        case "next": return inspect(focus+1);
        case "retry": return render();
        case "checks": return showChecks(sequence);
      }
    });
    function locate(event) {
      if (!picture || !event.target.closest("#ra-plot")) return;
      const box = $("#ra-plot").getBoundingClientRect();
      const ratio = (event.clientX-box.left-picture.left)/(picture.right-picture.left);
      inspect(Math.floor(ratio*dates.length));
    }
    panel.addEventListener("pointermove", e=>{ if (e.pointerType!=="touch") locate(e); });
    panel.addEventListener("click",locate);
    panel.addEventListener("keydown",e=>{
      if (e.target.closest(".ra-readout") && ["ArrowLeft","ArrowRight"].includes(e.key)) {
        e.preventDefault(); inspect(focus+(e.key==="ArrowLeft" ? -1 : 1));
      }
    });
    let lastWidth = 0;
    new ResizeObserver(()=>{
      if (panel.clientWidth && panel.clientWidth !== lastWidth) { lastWidth=panel.clientWidth; paint(); }
    }).observe(panel);
    view();
    monthly.subscribe(info=>{ if (info.latest) sync(info); });
    if (location.hash==="#monthly-rain") requestAnimationFrame(()=>section.scrollIntoView());
  }
})();
