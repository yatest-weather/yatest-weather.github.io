(() => {
  "use strict";

  function dateParts(value) {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value ?? "");
    if (!match) return null;
    const [, year, month, day] = match.map(Number);
    const date = new Date(value + "T00:00:00Z");
    if (!Number.isFinite(+date) || date.toISOString().slice(0, 10) !== value) return null;
    return {year, month, day};
  }

  function guideFor(date) {
    const parts = dateParts(date);
    if (!parts) return {
      stage: "관측일 확인 필요",
      stageDetail: "기준일을 확인할 수 없어 시기별 단계를 표시하지 않습니다.",
      risk: "현장 점검 참고",
      riskDetail: "기상 피해 여부는 관측값만으로 확인할 수 없습니다.",
      pest: "현장 예찰 필요",
      pestDetail: "관측소 기상자료만으로 병해충 발생을 확인할 수 없습니다.",
      work: "현장 상태 확인",
      workDetail: "작형과 실제 포장 상태를 먼저 확인하세요.",
    };
    const {month, day} = parts;
    const winter = month === 12 || month <= 2;
    const earlySpring = month === 3 || month === 4;
    const growth = month === 5 || month === 6;
    const harvest = month >= 8 && month <= 10;
    const stage = winter ? "월동 관리 시기"
      : month === 3 && day < 21 ? "발아 준비 참고"
        : earlySpring ? "발아·새순 생장 참고"
          : month === 5 && day < 11 ? "새순 생장 참고"
            : growth ? "열매달림·생장 참고"
              : month === 7 ? "과실 성숙 참고"
                : harvest ? "수확 시기 참고" : "현장 단계 확인";
    const stageDetail = winter
      ? "전남 노지 재배 안내의 월동 관리 시기입니다. 가온 시설은 작형이 다를 수 있습니다."
      : month === 11 ? "수확 종료 여부와 현재 생육 단계를 포장에서 확인하세요."
        : "농사로 무가온 시설재배 일정에 따른 참고 단계입니다. 품종과 가온·노지 여부에 따라 실제 시기가 다릅니다.";
    const risk = winter || earlySpring ? "저온·동해 점검" : month <= 8 ? "고온·배수 점검" : "배수·열과 점검";
    const riskDetail = winter || earlySpring
      ? "월동 또는 발아기에는 저온에 대비해 피복과 생육 상태를 살펴보세요."
      : "강수 뒤 고인 물과 배수 상태를 확인하세요. 수확기에는 과실이 터지는지 함께 살펴보세요.";
    const mite = month >= 4 && month <= 11;
    const thrips = month >= 5 && month <= 9;
    const pest = thrips ? "응애·총채벌레 예찰" : mite ? "응애 예찰" : "현장 예찰 필요";
    const pestDetail = thrips
      ? "시설재배에서 안내하는 시기입니다. 잎 뒷면과 열매 주변을 살펴 흔적이 있는지 확인하세요."
      : mite ? "시설재배 응애 예찰 시기입니다. 잎과 열매에 피해 흔적이 있는지 살펴보세요."
        : "이 시기의 병해충 발생은 단정하지 않습니다. 포장에서 이상 증상을 확인하세요.";
    const work = winter ? "월동 시설 살피기"
      : earlySpring ? "피복·새눈 점검" : growth ? "새가지·착과 관찰"
        : month === 7 ? "과실 성숙 상태 확인" : harvest ? "수확·배수 상태 확인" : "수확 종료 여부 확인";
    const workDetail = winter ? "노지 피복의 들뜸이나 파손을 살피고 포장별 월동 준비 상태를 확인하세요."
      : earlySpring ? "서리 가능성과 새눈 상태를 확인하고, 피복을 벗기는 시기는 포장별로 판단하세요."
        : growth ? "새가지가 겹치는 곳과 열매 달림 상태를 확인하세요."
          : harvest ? "성숙한 과실과 비가림·배수 상태를 함께 살펴보세요."
            : "열매의 성숙 정도와 포장 상태를 직접 확인해 작업 시기를 정하세요.";
    return {stage, stageDetail, risk, riskDetail, pest, pestDetail, work, workDetail};
  }

  function observedText(summary) {
    const items = [
      ["일 최저", summary?.temperatureMin, "℃"],
      ["일 최고", summary?.temperatureMax, "℃"],
      ["일 강수량", summary?.rainTotal, "mm"],
    ].filter(([, value]) => Number.isFinite(value));
    return items.length
      ? items.map(([label, value, unit]) => `${label} ${value.toFixed(1)} ${unit}`).join(" · ")
      : "선택 지점의 표시 가능한 일별 관측값이 없습니다.";
  }

  const shiftDay = (iso, offset) => new Date(Date.parse(iso) + offset * 86400000).toISOString().slice(0,10);
  const dayLabel = iso => Number(iso.slice(5,7)) + "/" + Number(iso.slice(8));
  const rainText = amount => amount === null ? "—" : amount > 0 && amount < .1 ? "<0.1" : amount.toFixed(1);

  function rainReminder(end, read, now = Date.now()) {
    if (!dateParts(end)) return null;
    function entry(day) {
      const date = shiftDay(end, -day);
      const n = read(date);
      const amount = Number.isFinite(n) && n >= 0 ? n : null;
      return {date, amount, icon: amount === null ? "—" : amount > 0 ? "☔" : "☀️"};
    }
    const week = Array.from({length:7}, (_,i) => entry(6-i));
    const last = week.at(-1);
    const yesterday = new Date(now + 9*3600000 - 86400000).toISOString().slice(0,10);
    const when = yesterday === end ? "어제" : dayLabel(end);
    if (last.amount === null) return {week, text:when+" 강수량은 아직 확인할 수 없어요."};
    const wet = last.amount > 0;
    let days = 0, sum = 0, before = last;
    // Keep looking past the seven icons, stopping at the first unobserved day.
    while (before.amount !== null && (before.amount > 0) === wet) {
      days++;
      sum += before.amount;
      before = days < 7 ? week[6-days] : entry(days);
    }
    const atLeast = before.amount === null ? "최소 " : "";
    let text;
    if (wet) {
      text = days === 1 ? when+" 비가 "+rainText(last.amount)+"mm 내렸어요."
        : atLeast+days+"일 연속 비가 왔어요. 합계 "+rainText(sum)+"mm";
    } else if (before.amount !== null) {
      text = days === 1 ? "마지막 비는 "+dayLabel(before.date)+", "+rainText(before.amount)+"mm 내렸어요."
        : days+"일째 비가 안 왔어요. 마지막 비 "+dayLabel(before.date)+" · "+rainText(before.amount)+"mm";
    } else {
      text = days === 1 ? when+"는 비가 안 왔어요." : "최근 "+days+"일간 비가 안 왔어요.";
    }
    return {week,text};
  }

  function renderRain(site, end) {
    const card = document.getElementById("farm-rain");
    if (!card) return;
    card.hidden = true;
    const pages = window.YeongamPages;
    if (!pages?.lookupDay || !site?.id) return;
    const report = rainReminder(end, iso => pages.lookupDay([site.id], iso)?.stations[0]?.summary?.rainTotal);
    if (!report) return;
    const {week,text} = report;
    const search = new URLSearchParams({rain:"period", stations:site.id, from:week[0].date, to:end});
    const graph = document.getElementById("farm-rain-graph");
    graph.href = "./details.html?" + search + "#monthly-rain";
    graph.setAttribute("aria-label",site.name+" 최근 7일 강수량 그래프");
    document.getElementById("farm-rain-site").textContent = site.name+" · "+dayLabel(end)+" 기준";
    document.getElementById("farm-rain-summary").textContent = text;
    const strip = document.getElementById("farm-rain-week");
    strip.replaceChildren(...week.map(({date,amount,icon}) => {
      const item = document.createElement("button");
      item.type = "button";
      item.className = "farm-rain-day";
      const info = amount === null ? "자료 없음" : amount > 0 ? "비 "+rainText(amount)+"mm" : "무강수";
      item.setAttribute("aria-label",date+" "+(amount === null ? info : "강수량 "+rainText(amount)+"mm"));
      const label = document.createElement("span");
      label.textContent = dayLabel(date);
      const mark = document.createElement("span");
      mark.className = "farm-rain-icon";
      mark.textContent = icon;
      mark.setAttribute("aria-hidden","true");
      const description = document.createElement("span");
      description.className = "farm-rain-tip";
      description.setAttribute("aria-hidden","true");
      description.textContent = amount === null ? info : rainText(amount)+" mm";
      item.addEventListener("click", () => item.focus({preventScroll:true}));
      item.addEventListener("keydown", event => {
        if (event.key === "Escape") item.blur();
      });
      item.append(label, mark);
      if (amount > 0) {
        const total = document.createElement("span");
        total.className = "farm-rain-amount";
        total.setAttribute("aria-hidden","true");
        total.textContent = rainText(amount);
        item.append(total);
      }
      item.append(description);
      return item;
    }));
    card.hidden = false;
  }

  const guidesByCrop = new Map([
    ["fig", {name: "무화과", guideFor}],
    ["rice", {name: "벼"}],
    ["sweet-potato", {name: "고구마"}],
    ["tomato", {name: "토마토"}],
  ]);
  const defaultCrop = "fig";
  const cropStorageKey = "yeongam-weather.default-crop";
  let savedCrop = readSavedCrop();
  let selectedCrop = savedCrop ?? defaultCrop;
  let previousInput;
  let boundPicker;
  let boundSaveButton;

  function readSavedCrop() {
    if (typeof window === "undefined") return null;
    try {
      const value = window.localStorage?.getItem(cropStorageKey);
      return guidesByCrop.has(value) ? value : null;
    } catch {
      // Storage restrictions must not stop the weather dashboard from rendering.
      return null;
    }
  }

  function showPreference(message, failed = false) {
    const status = document.getElementById("farm-helper-preference");
    if (!status) return;
    status.className = failed ? "fig-guide-save-error" : "visually-hidden";
    status.textContent = message;
  }

  function syncPicker(picker) {
    const label = document.getElementById("farm-helper-crop-value");
    if (label) label.textContent = guidesByCrop.get(selectedCrop).name;
    for (const button of picker?.querySelectorAll("[data-crop]") ?? []) {
      const crop = button.dataset.crop;
      button.setAttribute("aria-pressed", String(crop === selectedCrop));
      const badge = button.querySelector("[data-default-badge]");
      if (badge) badge.hidden = crop !== (savedCrop ?? defaultCrop);
    }
  }

  function saveDefaultCrop() {
    try {
      window.localStorage.setItem(cropStorageKey, selectedCrop);
    } catch {
      showPreference("이 브라우저에서는 기본 작물을 저장할 수 없습니다.", true);
      return;
    }
    savedCrop = selectedCrop;
    syncPicker(boundPicker);
    showPreference(`기본 작물을 ${guidesByCrop.get(selectedCrop).name}로 저장했습니다.`);
  }

  // A future signed-in farm profile can pass its saved crop through the same setter.
  function setCrop(value) {
    selectedCrop = guidesByCrop.has(value) ? value : defaultCrop;
    if (previousInput) render(...previousInput);
    return selectedCrop;
  }

  function render(site, referenceDate) {
    const root = document.getElementById("fig-guide");
    if (!root) return;
    previousInput = [site, referenceDate];
    renderRain(site, referenceDate);
    const picker = document.getElementById("farm-helper-crop");
    if (picker && picker !== boundPicker) {
      const trigger = document.getElementById("farm-helper-crop-trigger");
      const closePicker = () => {
        picker.open = false;
        trigger?.focus?.();
      };
      for (const button of picker.querySelectorAll("[data-crop]")) {
        button.addEventListener("click", () => {
          setCrop(button.dataset.crop);
          showPreference("");
          closePicker();
        });
      }
      picker.addEventListener("keydown", event => {
        if (event.key !== "Escape" || !picker.open) return;
        event.preventDefault();
        closePicker();
      });
      picker.addEventListener("focusout", event => {
        if (event.relatedTarget && !picker.contains(event.relatedTarget)) picker.open = false;
      });
      boundPicker = picker;
    }
    const saveButton = document.getElementById("farm-helper-save-default");
    if (saveButton && saveButton !== boundSaveButton) {
      saveButton.addEventListener("click", saveDefaultCrop);
      boundSaveButton = saveButton;
    }
    syncPicker(picker);
    const crop = guidesByCrop.get(selectedCrop);
    const cards = document.getElementById("fig-guide-cards");
    const pending = document.getElementById("farm-helper-pending");
    if (cards) cards.hidden = !crop.guideFor;
    if (pending) {
      pending.hidden = Boolean(crop.guideFor);
      pending.textContent = crop.guideFor ? "" : `${crop.name} 재배 안내는 준비 중입니다.`;
    }
    if (!crop.guideFor) return;
    const guide = crop.guideFor(referenceDate);
    const put = (key, text) => {
      const node = document.getElementById(`fig-guide-${key}`);
      if (node) node.textContent = text;
    };
    for (const key of ["stage", "risk", "pest", "work"]) {
      put(key, guide[key]);
      put(`${key}-detail`, guide[`${key}Detail`]);
    }
    put("observed", observedText(site?.summary));
  }

  if (typeof window !== "undefined") {
    window.renderFigGuide = render;
    window.YeongamFarmHelper = {setCrop};
  }
  if (typeof module !== "undefined") module.exports = {guideFor, observedText, rainReminder};
})();
