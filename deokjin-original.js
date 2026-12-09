(() => {
  "use strict";
  const button = document.getElementById("deokjin-original-open");
  const frame = document.getElementById("deokjin-original-frame");
  if (!button || !frame) return;

  // Load the provider's own public UI on request. Never fetch/copy its observations
  // into the Yeongam archive, feed them to filters, or compute on the contents.
  const source = "https://weather.rda.go.kr/analysis/inquiry.do";
  button.hidden = false;
  button.addEventListener("click", () => {
    const opening = frame.hidden;
    if (opening && !frame.hasAttribute("src")) frame.src = source;
    frame.hidden = !opening;
    button.setAttribute("aria-expanded", String(opening));
    button.textContent = opening ? "농진청 원본 화면 접기" : "농진청 원본 화면 열기";
  });

  const data = window.YeongamRdaOriginal;
  if (!Array.isArray(data?.rows) || !data.rows.length) return;
  const table = document.getElementById("deokjin-original-rows");
  const month = document.getElementById("deokjin-original-month");
  const grouped = new Map();
  for (const row of data.rows) {
    const key = row.date.slice(0, 7);
    if (!grouped.has(key)) grouped.set(key, []);
    grouped.get(key).push(row);
  }
  for (const key of [...grouped.keys()].sort().reverse()) month.append(new Option(key, key));
  function renderRows() {
    const items = document.createDocumentFragment();
    for (const row of grouped.get(month.value) ?? []) {
      const tr = document.createElement("tr");
      const day = document.createElement("th");
      day.scope = "row";
      day.textContent = row.date;
      tr.append(day);
      for (const value of row.cells) {
        const cell = document.createElement("td");
        cell.textContent = value ?? "";
        if (value === null) cell.setAttribute("aria-label", "원본에서 제공하지 않음");
        tr.append(cell);
      }
      items.append(tr);
    }
    table.replaceChildren(items);
  }
  month.addEventListener("change", renderRows);
  document.getElementById("deokjin-original-range").textContent = `저장 원본: ${data.rows[0].date} ~ ${data.rows.at(-1).date}`;
  document.getElementById("deokjin-original-data").hidden = false;
  renderRows();
})();
