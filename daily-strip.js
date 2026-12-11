(function () {
  "use strict";

  const temperatureFormat = new Intl.NumberFormat("ko-KR", {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  });
  const weekdays = ["일", "월", "화", "수", "목", "금", "토"];
  const statusLabels = {
    partial: "부분 수신",
    missing: "자료 없음",
    unknown: "상태 미확인",
  };

  function node(tag, className, text) {
    const element = document.createElement(tag);
    element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
  }

  function number(value) {
    return typeof value === "number" && Number.isFinite(value);
  }

  function valueWithUnit(value, unit) {
    if (!number(value)) return "—";
    if (value > 0 && value < 0.05) return `<0.1 ${unit}`;
    if (value < 0 && value > -0.05) return `>−0.1 ${unit}`;
    return `${temperatureFormat.format(value)} ${unit}`;
  }

  function dateLabel(iso) {
    if (typeof iso !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null;
    const day = new Date(`${iso}T00:00:00Z`);
    if (!Number.isFinite(day.getTime()) || day.toISOString().slice(0, 10) !== iso) return null;
    return `${day.getUTCMonth() + 1}/${day.getUTCDate()} (${weekdays[day.getUTCDay()]})`;
  }

  function labeledValue(label, value, unit, className, raw) {
    const output = node("span", className);
    const formatted = raw === undefined ? valueWithUnit(value, unit) : (number(value) ? `${raw} ${unit}` : raw ?? "—");
    output.append(
      node("span", "daily-strip-label", `${label} `),
      node("span", "daily-strip-value", formatted),
    );
    return output;
  }

  function dayCard(day, dateText) {
    const card = node("li", "daily-strip-card");
    const siteStatus = ["complete", "partial", "missing"].includes(day.status) ? day.status : "unknown";
    card.dataset.status = siteStatus;
    const dateElement = node("time", "daily-strip-date", dateText);
    dateElement.dateTime = day.date;
    card.append(dateElement);

    const temperature = node("div", "daily-strip-temperature");
    const original = day.originalCells;
    if (number(day.temperatureMax) || number(day.temperatureMin)) {
      temperature.append(
        labeledValue("최고", day.temperatureMax, "℃", "daily-strip-high", original?.[1]),
        labeledValue("최저", day.temperatureMin, "℃", "daily-strip-low", original?.[2]),
      );
    } else {
      temperature.append(labeledValue("평균", day.temperatureMean, "℃", "daily-strip-mean", original?.[0]));
    }
    card.append(temperature, labeledValue("누적강수", day.rainTotal, "mm", "daily-strip-rain", original?.[6]));
    if (statusLabels[siteStatus]) card.append(node("span", "daily-strip-status", statusLabels[siteStatus]));
    return card;
  }

  window.renderObservationStrip = function (site, message) {
    const content = document.getElementById("daily-strip-content");
    const context = document.getElementById("daily-strip-context");
    const title = document.getElementById("daily-strip-title");
    if (!content || !context || !title) return;

    const station = site ? [site.area, site.name].filter(Boolean).join(" ") : "";
    const stationKey = site?.id ?? station;
    const changedStation = content.dataset.station !== String(stationKey);
    const previousScroll = changedStation ? 0 : content.scrollLeft;
    content.dataset.station = String(stationKey);
    title.textContent = "날짜별 관측 요약";
    const source = site?.sourceName ? `출처: ${site.sourceName}` : "";
    context.textContent = [station, source, "저장된 일별 실측 자료 · 예보 아님"].filter(Boolean).join(" · ");

    const days = (Array.isArray(site?.daily) ? site.daily : [])
      .map(day => ({ day, label: dateLabel(day?.date) }))
      .filter(item => item.label)
      .sort((a, b) => a.day.date.localeCompare(b.day.date));
    if (!days.length) {
      content.replaceChildren(node("p", "daily-strip-empty", message
        || (site ? "표시할 일별 관측자료가 없습니다." : "관측지를 선택하면 일별 관측자료를 볼 수 있습니다.")));
      return;
    }

    const list = node("ul", "daily-strip-list");
    list.setAttribute("role", "list");
    for (const { day, label } of days) list.append(dayCard(day, label));
    content.replaceChildren(list);
    content.scrollLeft = previousScroll;
  };
})();
