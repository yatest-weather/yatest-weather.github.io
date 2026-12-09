// Synthetic example observations. Never queries the PC, database, or weather APIs.
(() => {
  "use strict";

  const ids = ["A", "B"];
  const referenceDate = "2025-07-31";
  const sampleYears = [2024, 2025];
  const rainfall = [0, 0.04, 0, 4.8, 35.6, 88.2, 0, 13.4, 0, 5.3, 0];
  const isoDate = (year, month, day) => `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  const round = value => Number(value.toFixed(4));
  const readings = new Map();

  for (const [offset, id] of ids.entries()) {
    const daily = new Map();
    for (const year of sampleYears) {
      for (let day = 1; day <= 31; day++) {
        const date = isoDate(year, 7, day);
        const temperatureMean = round(25 + (day % 7) * 0.5 + offset + (year - 2024) * .4);
        const rainTotal = round(rainfall[(day + offset + year - 2024) % rainfall.length] * (offset ? .75 : 1));
        daily.set(date, {date, status: "complete", temperatureMean,
          temperatureMax: round(temperatureMean + 4.2), temperatureMin: round(temperatureMean - 5.1),
          humidityMean: round(68 + (day % 9) * 2.4 + offset), rainTotal, solarTotal: rainTotal > 15 ? 5.4 : 16.2});
      }
    }
    readings.set(id, daily);
  }

  const stations = ids.map(id => {
    const daily = [...readings.get(id).values()].slice(-7);
    const summary = {...daily.at(-1), temperatureDelta: round(daily.at(-1).temperatureMean - daily.at(-2).temperatureMean)};
    return {id, name: `예시 지점 ${id}`, area: "가상 관측 구역", networkName: "가상 관측망",
      status: "complete", daily, summary};
  });
  const metrics = ["temperatureMean", "temperatureMin", "temperatureMax", "rainTotal", "solarTotal", "humidityMean"];

  function monthly(requested, year, month) {
    if (!Number.isInteger(year) || year < 2000 || year > 9998 ||
        (month != null && (!Number.isInteger(month) || month < 1 || month > 12))) {
      throw new RangeError("조회할 연도 또는 월을 확인해 주세요.");
    }
    const stationIds = [...new Set(requested)];
    if (!stationIds.length || stationIds.some(id => !readings.has(id))) throw new RangeError("예시 지점을 선택해 주세요.");
    const numbers = month == null ? Array.from({length: 12}, (_, i) => i + 1) : [month];
    const daysFor = (selected, number) => {
      const length = new Date(Date.UTC(year, number, 0)).getUTCDate();
      return Array.from({length}, (_, i) => {
        const date = isoDate(year, number, i + 1);
        const values = selected.map(id => readings.get(id).get(date));
        const observedStations = values.filter(Boolean).length;
        const status = date > referenceDate ? "future" : observedStations === selected.length ? "complete"
          : observedStations ? "partial" : "missing";
        const row = {date, status, observedStations};
        for (const key of metrics) {
          row[key] = values.every(value => Number.isFinite(value?.[key]))
            ? round(values.reduce((sum, value) => sum + value[key], 0) / values.length) : null;
        }
        return row;
      });
    };
    const summaryFor = (number, rows) => {
      const elapsed = rows.filter(row => row.status !== "future");
      const observed = elapsed.filter(row => Number.isFinite(row.rainTotal));
      const complete = elapsed.length > 0 && observed.length === elapsed.length;
      return {month: number, status: !elapsed.length ? "future" : complete ? "complete" : observed.length ? "partial" : "missing",
        observedDays: observed.length, expectedDays: elapsed.length, asOf: elapsed.at(-1)?.date ?? null,
        rainTotal: complete ? round(observed.reduce((sum, row) => sum + row.rainTotal, 0)) : null};
    };
    const calendar = numbers.map(number => daysFor(stationIds, number));
    return {year, stationIds, expectedStations: stationIds.length, days: month == null ? [] : calendar[0],
      months: calendar.map((rows, i) => summaryFor(numbers[i], rows)),
      series: stationIds.map(stationId => ({
        stationId, months: numbers.map(number => summaryFor(number, daysFor([stationId], number))),
      }))};
  }

  window.YeongamPages = {snapshot: {source: "demo", referenceDate, updatedAt: null, stations}, monthly};
})();
