// Compute the public lookup from saved, sanitized daily summaries only.
(() => {
  "use strict";

  const core = ["temperatureMean", "temperatureMax", "temperatureMin", "rainTotal"];
  const fields = [...core, "sunshineTotal", "solarTotal", "humidityMean"];
  const iso = (year, month, day) => `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  const dateKey = value => {
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const parsed = new Date(`${value}T00:00:00Z`);
    return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
  };
  const finite = (value, field) => Number.isFinite(value) && (field !== "rainTotal" || value >= 0);
  const round = value => value === null ? null : Number(value.toFixed(4));

  function makeAdapter(archive) {
    const {snapshot, dailyByStation, stationThrough} = archive;
    const closedThrough = archive.closedThrough ?? snapshot?.referenceDate;
    if (!dateKey(closedThrough) || !Array.isArray(snapshot?.stations) || !dailyByStation) {
      throw new TypeError("공개용 일별 관측자료 형식이 올바르지 않습니다.");
    }
    const nextDay = new Date(`${closedThrough}T00:00:00Z`);
    nextDay.setUTCDate(nextDay.getUTCDate() + 1);
    const referenceId = snapshot.referenceStation?.id;
    const ids = new Set(snapshot.stations.map(station => station.id));
    if (referenceId) ids.add(referenceId);
    const archiveByStation = new Map([...ids].map(id => {
      const cutoff = stationThrough && Object.hasOwn(stationThrough, id) && dateKey(stationThrough[id])
        ? [closedThrough, stationThrough[id]].sort()[0] : closedThrough;
      const incoming = Object.hasOwn(dailyByStation, id) ? dailyByStation[id] : [];
      const dates = new Map();
      for (const row of incoming) {
        if (dateKey(row?.date) && row.date <= cutoff && row.status !== "missing" && row.status !== "future") {
          dates.set(row.date, row);
        }
      }
      return [id, dates];
    }));

    function monthly(requested, year, month) {
      if (!Number.isInteger(year) || year < 1900 || year > 9998 ||
          (month != null && (!Number.isInteger(month) || month < 1 || month > 12))) {
        throw new RangeError("조회할 연도 또는 월을 확인해 주세요.");
      }
      const stationIds = Array.isArray(requested) ? [...new Set(requested)] : [];
      if (!stationIds.length || stationIds.some(id => !archiveByStation.has(id))) {
        throw new RangeError("공개 자료의 관측지를 선택해 주세요.");
      }

      const numbers = month == null ? Array.from({length: 12}, (_, index) => index + 1) : [month];
      const months = [];
      const days = [];
      const series = stationIds.map(stationId => ({stationId, months: []}));

      for (const number of numbers) {
        const length = new Date(Date.UTC(year, number, 0)).getUTCDate();
        const isCurrent = nextDay.getUTCFullYear() === year && nextDay.getUTCMonth() === number - 1;
        const recordsFor = selected => Array.from({length}, (_, index) => {
          const date = iso(year, number, index + 1);
          return {date, elapsed: date <= closedThrough, records: selected.map(id => archiveByStation.get(id).get(date))};
        });
        const shared = recordsFor(stationIds);
        months.push(summarizeMonth(number, shared, isCurrent));
        for (const station of series) station.months.push(summarizeMonth(number, recordsFor([station.stationId]), isCurrent));
        if (month != null) {
          days.push(...shared.map(row => summarizeDay(row, stationIds.length === 1 && stationIds[0] === referenceId)));
        }
      }
      return {year, stationIds, expectedStations: stationIds.length, months, days, series};
    }

    return {snapshot, monthly};
  }

  function average(records, field) {
    const values = records.map(record => record?.[field]);
    return values.every(value => finite(value, field))
      ? values.reduce((total, value) => total + value, 0) / values.length
      : null;
  }

  function summarizeDay({date, elapsed, records}, showSunshine) {
    const values = Object.fromEntries(fields.map(field => [field,
      elapsed && (field !== "sunshineTotal" || showSunshine) ? round(average(records, field)) : null]));
    const observedStations = elapsed ? records.filter(record => core.some(field => finite(record?.[field], field))).length : 0;
    const status = !elapsed ? "future" : core.every(field => values[field] !== null) ? "complete"
      : records.some(Boolean) ? "partial" : "missing";
    return {date, ...values, status, observedStations};
  }

  function summarizeMonth(month, rows, isCurrent) {
    const elapsed = rows.filter(row => row.elapsed);
    const validRain = elapsed.map(row => average(row.records, "rainTotal")).filter(amount => amount !== null);
    const all = elapsed.length > 0 && validRain.length === elapsed.length;
    const any = elapsed.some(row => row.records.some(record => finite(record?.rainTotal, "rainTotal")));
    return {
      month, rainTotal: all ? round(validRain.reduce((total, amount) => total + amount, 0)) : null,
      status: !elapsed.length ? "future" : all ? isCurrent ? "inProgress" : "complete" : any ? "partial" : "missing",
      isCurrent, observedDays: validRain.length, expectedDays: elapsed.length, asOf: elapsed.at(-1)?.date ?? null,
    };
  }

  if (typeof module === "object" && module.exports) module.exports = {makeAdapter};
  if (typeof window !== "undefined" && window.YeongamObservationArchive) {
    window.YeongamPages = makeAdapter(window.YeongamObservationArchive);
  }
})();
