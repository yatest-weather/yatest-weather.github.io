// Derive public statistics without altering either source's published observations.
(() => {
  "use strict";

  const core = ["temperatureMean", "temperatureMax", "temperatureMin", "rainTotal"];
  const fields = [...core, "sunshineTotal", "solarTotal", "humidityMean"];
  const referenceSource = "rda-daily-original";
  const deokjinId = "rda-526821A001";
  const iso = (year, month, day) => `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  const dateKey = value => {
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const parsed = new Date(`${value}T00:00:00Z`);
    return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
  };
  const hasReading = (record, field) => Number.isFinite(record?.[field]) &&
    (field !== "rainTotal" || record.source === referenceSource || record[field] >= 0);
  const round = value => value === null ? null : Number(value.toFixed(4));

  function numberFromText(cell) {
    if (typeof cell !== "string") return null;
    const text = cell.trim();
    if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(text)) return null;
    const number = Number(text);
    return Number.isFinite(number) ? number : null;
  }

  function durationFromText(cell) {
    if (typeof cell !== "string") return null;
    const match = /^(\d{1,2}):([0-5]\d)$/.exec(cell.trim());
    return match ? Number(match[1]) * 60 + Number(match[2]) : null;
  }

  function shiftDate(day, count) {
    const date = new Date(`${day}T00:00:00Z`);
    date.setUTCDate(date.getUTCDate() + count);
    return date.toISOString().slice(0, 10);
  }

  function deokjinObservations(original, now) {
    if (original?.source !== referenceSource || original.station !== "영암군 덕진면" || !Array.isArray(original.rows)) return null;
    const dates = new Map();
    const lastClosedDay = new Date(now - 15 * 60 * 60 * 1000).toISOString().slice(0, 10); // Yesterday in Korea.
    for (const entry of original.rows) {
      if (!dateKey(entry?.date) || entry.date > lastClosedDay || !Array.isArray(entry.cells) || entry.cells.length !== 9) continue;
      const [mean, high, low, humidity, , , rain, solar, sunshine] = entry.cells;
      const row = {
        date: entry.date, source: referenceSource, originalCells: [...entry.cells],
        temperatureMean: numberFromText(mean), temperatureMax: numberFromText(high), temperatureMin: numberFromText(low),
        humidityMean: numberFromText(humidity), rainTotal: numberFromText(rain), solarTotal: numberFromText(solar),
        sunshineTotal: durationFromText(sunshine),
      };
      if (!fields.some(field => hasReading(row, field))) continue;
      row.status = core.every(field => hasReading(row, field)) ? "complete" : "partial";
      dates.set(row.date, row);
    }
    if (!dates.size) return null;
    const latest = [...dates.keys()].sort().at(-1);
    const summary = dates.get(latest);
    const empty = date => ({date, source: referenceSource, status: "missing", ...Object.fromEntries(fields.map(field => [field, null]))});
    const daily = Array.from({length: 7}, (_, index) => {
      const date = shiftDate(latest, index - 6);
      return dates.get(date) ?? empty(date);
    });
    return {dates, latest, station: {
      id: deokjinId, riCode: "4683031029", area: "덕진면", name: "장선리", displayName: "영암군 덕진면",
      networkId: "reference", networkName: "농촌진흥청", source: referenceSource,
      sourceName: "농촌진흥청 국립농업과학원", sourceUrl: "https://weather.rda.go.kr/analysis/inquiry.do",
      referenceDate: latest, status: summary.status, summary, daily,
    }};
  }

  function makeAdapter(archive, original, {now = Date.now()} = {}) {
    const {snapshot, dailyByStation, stationThrough} = archive;
    const closedThrough = archive.closedThrough ?? snapshot?.referenceDate;
    if (!dateKey(closedThrough) || !Array.isArray(snapshot?.stations) || !dailyByStation) {
      throw new TypeError("공개용 일별 관측자료 형식이 올바르지 않습니다.");
    }
    const deokjin = deokjinObservations(original, now);
    const referenceId = deokjin?.station.id ?? snapshot.referenceStation?.id;
    const ids = new Set(snapshot.stations.map(station => station.id));
    if (referenceId) ids.add(referenceId);
    const archiveByStation = new Map([...ids].map(id => {
      if (deokjin && id === deokjinId) return [id, deokjin.dates];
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

    function lookupDay(requested, date) {
      if (!dateKey(date) || !Array.isArray(requested)) return null;
      const stationIds = [...new Set(requested)];
      if (!stationIds.length || stationIds.some(id => !archiveByStation.has(id))) return null;
      const records = stationIds.map(id => archiveByStation.get(id).get(date) ?? null);
      const combined = records.length > 1 && records.every(Boolean)
        ? summarizeDay({date, elapsed: true, records}, false) : null;
      const average = combined && fields.some(field => Number.isFinite(combined[field])) ? combined : null;
      return {date, stations: stationIds.map((id, index) => ({id, summary: records[index]})), average};
    }

    function monthly(requested, year, month) {
      if (!Number.isInteger(year) || year < 1900 || year > 9998 ||
          (month != null && (!Number.isInteger(month) || month < 1 || month > 12))) {
        throw new RangeError("조회할 연도 또는 월을 확인해 주세요.");
      }
      const stationIds = Array.isArray(requested) ? [...new Set(requested)] : [];
      if (!stationIds.length || stationIds.some(id => !archiveByStation.has(id))) {
        throw new RangeError("공개 자료의 관측지를 선택해 주세요.");
      }
      const through = deokjin && stationIds.includes(deokjinId)
        ? stationIds.length === 1 ? deokjin.latest : [closedThrough, deokjin.latest].sort()[0]
        : closedThrough;
      const nextDay = shiftDate(through, 1);

      const numbers = month == null ? Array.from({length: 12}, (_, index) => index + 1) : [month];
      const months = [];
      const days = [];
      const series = stationIds.map(stationId => ({stationId, months: []}));

      for (const number of numbers) {
        const length = new Date(Date.UTC(year, number, 0)).getUTCDate();
        const isCurrent = nextDay.slice(0, 7) === iso(year, number, 1).slice(0, 7);
        const recordsFor = selected => Array.from({length}, (_, index) => {
          const date = iso(year, number, index + 1);
          return {date, elapsed: date <= through, records: selected.map(id => archiveByStation.get(id).get(date))};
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

    return {snapshot: deokjin ? {...snapshot, referenceStation: deokjin.station} : snapshot, monthly, lookupDay};
  }

  function average(records, field) {
    return records.every(record => hasReading(record, field))
      ? records.reduce((total, record) => total + record[field], 0) / records.length
      : null;
  }

  function summarizeDay({date, elapsed, records}, showSunshine) {
    const values = Object.fromEntries(fields.map(field => [field,
      elapsed && (field !== "sunshineTotal" || showSunshine) ? round(average(records, field)) : null]));
    const observedStations = elapsed ? records.filter(record => core.some(field => hasReading(record, field))).length : 0;
    const status = !elapsed ? "future" : core.every(field => values[field] !== null) ? "complete"
      : records.some(Boolean) ? "partial" : "missing";
    return {date, ...values, status, observedStations};
  }

  function summarizeMonth(month, rows, isCurrent) {
    const elapsed = rows.filter(row => row.elapsed);
    const validRain = elapsed.map(row => average(row.records, "rainTotal")).filter(amount => amount !== null);
    const all = elapsed.length > 0 && validRain.length === elapsed.length;
    const any = elapsed.some(row => row.records.some(record => hasReading(record, "rainTotal")));
    return {
      month, rainTotal: all ? round(validRain.reduce((total, amount) => total + amount, 0)) : null,
      status: !elapsed.length ? "future" : all ? isCurrent ? "inProgress" : "complete" : any ? "partial" : "missing",
      isCurrent, observedDays: validRain.length, expectedDays: elapsed.length, asOf: elapsed.at(-1)?.date ?? null,
    };
  }

  if (typeof module === "object" && module.exports) module.exports = {makeAdapter};
  if (typeof window !== "undefined" && window.YeongamObservationArchive) {
    window.YeongamPages = makeAdapter(window.YeongamObservationArchive, window.YeongamRdaOriginal);
  }
})();
