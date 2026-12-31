// The public site only receives the KMA weather fields prepared by the scheduled job.
// The forecast branch advances without changing yesterday's observation publication.
(() => {
  "use strict";
  const container = document.getElementById("kma-forecast");
  if (!container || !window.YeongamForecastCard) return;
  const url = "https://raw.githubusercontent.com/yatest-weather/yatest-weather.github.io/forecast/forecast.json";
  const update = window.YeongamForecastCard.mount(container,null);
  const minute = 60_000;
  let activeSite = null, pending = false, checkAfter = 0, newest = 0;
  function choose(id) {
    activeSite = id;
    update(id);
    refresh();
  }
  async function refresh() {
    if (!activeSite || document.hidden || pending || Date.now() < checkAfter) return;
    pending = true;
    const abort = new AbortController();
    const timer = setTimeout(()=>abort.abort(),12000);
    try {
      const response = await fetch(url, {
        signal:abort.signal,credentials:"omit",referrerPolicy:"no-referrer",
        redirect:"error",cache:"no-cache"
      });
      if (!response.ok) throw new Error("Unavailable");
      const bulletin = await response.json();
      const issued = Date.parse(bulletin?.issuedAt);
      if (bulletin.source !== "kma-vilage" || !Number.isFinite(issued) || issued > Date.now() ||
          !bulletin.byStation || !Object.values(bulletin.byStation).every(rows=>Array.isArray(rows))) {
        throw new Error("Unusable forecast");
      }
      if (issued > newest) {
        update(activeSite, bulletin);
        newest = issued;
      }
      // Check after the next scheduled release; retry delayed publications sparingly.
      checkAfter = Math.max(Date.now()+10*minute, newest + 195*minute);
    } catch {
      // A network outage must never remove existing observations or invent a forecast.
      checkAfter = Date.now()+10*minute;
    } finally {
      clearTimeout(timer);
      pending = false;
    }
  }
  window.SfmKma = {choose};
  document.addEventListener("visibilitychange", refresh);
  window.addEventListener("online",refresh);
  setInterval(refresh,60_000);
})();
