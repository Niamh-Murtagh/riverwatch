// Reads River Watch's sources: the Google Sheet, the river forecast and the saved history.
// A source that cannot be read gives an error or an empty result, never made-up values.
// Works in the browser (window.RiverwatchData) and in Node (require).
(function (root) {
  const inNode = typeof module !== "undefined" && module.exports;
  const Rules = inNode ? require("./rules.js") : root.RiverwatchRules;
  const Warnings = inNode ? require("./warnings.js") : root.RiverwatchWarnings;

  const SHEET_ID = "1X6D2RwtHqWRuTWk0vpjHypHohUzc1pK1RwwnAmu4JDI";
  const TABS = { towns: 0, thresholds: 342680089 };
  const HISTORY_FILE = "data/river_flow_daily_nov2015_oct2025.csv";
  const FLOOD_API = "https://flood-api.open-meteo.com/v1/flood";
  const NEEDED = {
    towns: ["town", "county", "river", "barrier_sets", "pumps", "sandbags", "staff_on_call",
      "flow_override_m3s", "warning_override", "notes", "Longitude", "Latitide",
      "flow_latitude", "flow_longitude", "warning_codes", "crew_only_in"],
    thresholds: ["town", "p95_flow_m3s", "p99_flow_m3s"],
  };

  // CSV with quoted fields (for example "2,000").
  function parseCSV(text) {
    const rows = [];
    let row = [];
    let field = "";
    let quoted = false;
    const s = String(text).replace(/^﻿/, "");
    for (let i = 0; i < s.length; i++) {
      const c = s[i];
      if (quoted) {
        if (c === '"' && s[i + 1] === '"') { field += '"'; i++; }
        else if (c === '"') quoted = false;
        else field += c;
      } else if (c === '"') quoted = true;
      else if (c === ",") { row.push(field); field = ""; }
      else if (c === "\n" || c === "\r") {
        if (c === "\r" && s[i + 1] === "\n") i++;
        row.push(field); rows.push(row); row = []; field = "";
      } else field += c;
    }
    if (field !== "" || row.length) { row.push(field); rows.push(row); }
    return rows;
  }

  function toObjects(text, needed, tab) {
    const [head, ...body] = parseCSV(text);
    const names = (head || []).map((h) => h.trim());
    const missing = needed.filter((n) => !names.includes(n));
    if (missing.length) throw new Error(`The ${tab} tab is missing the column(s): ${missing.join(", ")}`);
    return body
      .filter((r) => String(r[names.indexOf("town")] || "").trim() !== "")
      .map((r) => Object.fromEntries(names.map((n, i) => [n, r[i] === undefined ? "" : r[i]])));
  }

  async function get(url) {
    const response = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(20000) });
    if (!response.ok) throw new Error(`${response.status} from ${new URL(url, "http://local").host}`);
    return response.text();
  }

  // Read fresh each time, so a change in the sheet changes the advice.
  async function loadSheet() {
    const tab = async (name, label) => {
      const text = await get(`https://docs.google.com/spreadsheets/d/${SHEET_ID}/export?format=csv&gid=${TABS[name]}&_=${Date.now()}`);
      if (text.trimStart().startsWith("<")) throw new Error("The sheet is not shared as 'anyone with the link can view'");
      return toObjects(text, NEEDED[name], label);
    };
    const [rows, limits] = await Promise.all([tab("towns", "Sheet1"), tab("thresholds", "Flow_thresholds")]);
    const thresholds = Object.fromEntries(
      limits.map((r) => [Rules.key(r.town), { p95: r.p95_flow_m3s, p99: r.p99_flow_m3s }])
    );
    return { rows, thresholds };
  }

  // One request for every town's flow point: today and the next two days.
  async function loadForecasts(rows) {
    const usable = rows.filter((r) => Number.isFinite(Rules.number(r.flow_latitude)) && Number.isFinite(Rules.number(r.flow_longitude)));
    if (!usable.length) return {};
    const query = new URLSearchParams({
      latitude: usable.map((r) => Rules.number(r.flow_latitude)).join(","),
      longitude: usable.map((r) => Rules.number(r.flow_longitude)).join(","),
      daily: "river_discharge,river_discharge_max",
      forecast_days: "3",
      timezone: "Europe/Dublin",
    });
    try {
      const json = JSON.parse(await get(`${FLOOD_API}?${query}`));
      const results = Array.isArray(json) ? json : [json];
      if (results.length !== usable.length) return {};
      return Object.fromEntries(usable.map((r, i) => {
        const d = results[i].daily || {};
        return [Rules.key(r.town), { dates: d.time || [], flow: d.river_discharge || [], max: d.river_discharge_max || [] }];
      }));
    } catch {
      return {};
    }
  }

  // "date, Clonmel (m3/s), ..." -> { clonmel: { "2015-11-01": 14.6, ... }, ... }
  function parseHistory(text) {
    const [head, ...body] = parseCSV(text);
    const keys = head.slice(1).map((h) => Rules.key(h.replace(/\(.*\)/, "")));
    const history = Object.fromEntries(keys.map((k) => [k, {}]));
    body.forEach((r) => keys.forEach((k, i) => {
      const value = Rules.number(r[i + 1]);
      if (r[0] && Number.isFinite(value)) history[k][r[0]] = value;
    }));
    return history;
  }

  async function loadHistory(url = HISTORY_FILE) {
    try {
      return parseHistory(await get(url));
    } catch {
      return null;
    }
  }

  // Everything buildPlan needs. Only an unreadable sheet stops the plan.
  // saved: the history as CSV text or already parsed; left out, the website file is read.
  async function loadAll(saved) {
    const sheet = await loadSheet();
    const [forecasts, feed, history] = await Promise.all([
      loadForecasts(sheet.rows),
      Warnings.fetchFeed(),
      typeof saved === "string" ? parseHistory(saved) : saved || loadHistory(),
    ]);
    return { ...sheet, forecasts, feed, history };
  }

  const api = { SHEET_ID, TABS, HISTORY_FILE, parseCSV, toObjects, parseHistory, loadSheet, loadForecasts, loadHistory, loadAll };
  if (inNode) module.exports = api;
  else root.RiverwatchData = api;
})(typeof window !== "undefined" ? window : globalThis);
