// River Watch gauge check: is each river high at an OPW gauge right now?
// It compares the live height with that gauge's own high marks. It is information for the
// Duty Officer and NEVER changes a level: the Flood Plan sets levels from forecast flow.
// Works in the browser (window.RiverwatchGauges) and in Node (require).
(function (root) {
  // high / veryHigh: the height (metres above Malin Head datum) the gauge has equalled or
  // exceeded 5% / 1% of the time. Source: waterlevel.ie/hydro-data/thresholds/spercentiles.json
  // (Office of Public Works), read 27 November 2026. since: first year of that record.
  const GAUGES = {
    Clonmel: [{ station: "16011", name: "Clonmel", high: 16.08, veryHigh: 16.702, since: 1953 }],
    Fermoy: [{ station: "18107", name: "Fermoy Bridge", high: 20.903, veryHigh: 21.703, since: 2001 }],
    Mallow: [{ station: "18055", name: "Mallow Railway Bridge", high: 44.687, veryHigh: 45.388, since: 2001 }],
    Bandon: [
      { station: "20001", name: "Bandon", high: 10.627, veryHigh: 11.352, since: 2025 },
      { station: "20002", name: "Curranure (downstream)", high: 5.22, veryHigh: 5.517, since: 1975 },
    ],
    Enniscorthy: [{ station: "12001", name: "Scarawalsh (upstream)", high: 7.245, veryHigh: 7.747, since: 1955 }],
    Ennis: [{ station: "27002", name: "Ballycorey (upstream)", high: 5.886, veryHigh: 6.196, since: 1954 }],
    Athlone: [{ station: "26027", name: "Athlone", high: 35.406, veryHigh: 35.714, since: 2007 }],
    "Carrick-on-Shannon": [{ station: "26085", name: "Jamestown (downstream)", high: 41.093, veryHigh: 41.517, since: 2005 }],
  };
  const STATIONS = Object.values(GAUGES).flat().map((g) => g.station);
  const STALE_HOURS = 3;
  const RANK = { "very-high": 3, high: 2, below: 1, unknown: 0 };

  // OPW times are UTC, written "2026-11-27 12:00".
  const when = (time) => Date.parse(`${String(time || "").replace(" ", "T")}:00Z`);
  const irishClock = (time) => {
    const ms = when(time);
    return Number.isNaN(ms) ? "" : new Date(ms).toLocaleTimeString("en-IE", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Dublin" });
  };
  const metres = (v) => `${Math.abs(v).toFixed(2)} m`;

  function checkGauge(gauge, reading, now) {
    const raw = reading ? String(reading.height || "").trim() : "";
    const height = raw === "" ? NaN : Number(raw);
    const time = when(reading && reading.heightTime);
    const unknown = (why) => ({ ...gauge, status: "unknown", height: null, time: null,
      text: `${gauge.name} gauge: ${why}, so it could not be checked.` });
    if (!Number.isFinite(height) || Number.isNaN(time)) return unknown("no current reading");
    if (now.getTime() - time > STALE_HOURS * 3600 * 1000) return unknown(`the last reading is more than ${STALE_HOURS} hours old`);

    const at = irishClock(reading.heightTime);
    const status = height >= gauge.veryHigh ? "very-high" : height >= gauge.high ? "high" : "below";
    const text = status === "very-high"
      ? `${gauge.name} gauge is VERY HIGH: ${metres(height - gauge.veryHigh)} above the height it exceeds only 1% of the time (read ${at}).`
      : status === "high"
        ? `${gauge.name} gauge is HIGH: ${metres(height - gauge.high)} above the height it exceeds only 5% of the time (read ${at}).`
        : `${gauge.name} gauge is ${metres(gauge.high - height)} below its high mark (read ${at}).`;
    const short = gauge.since >= 2020 ? ` Its record only starts in ${gauge.since}.` : "";
    return { ...gauge, status, height, time: reading.heightTime, text: text + short };
  }

  // readings: { "16011": { height: "15.63", heightTime: "2026-11-27 12:15" }, ... } or null.
  function assess(readings, now = new Date()) {
    const towns = {};
    for (const [town, list] of Object.entries(GAUGES)) {
      const gauges = list.map((g) => checkGauge(g, readings && readings[g.station], now));
      const status = gauges.reduce((worst, g) => (RANK[g.status] > RANK[worst] ? g.status : worst), "unknown");
      towns[town] = { town, status, gauges, partlyChecked: status !== "unknown" && gauges.some((g) => g.status === "unknown") };
    }
    const names = (f) => Object.values(towns).filter(f).map((t) => t.town);
    return {
      towns,
      high: names((t) => t.status === "high" || t.status === "very-high"),
      unchecked: names((t) => t.status === "unknown"),
    };
  }

  const isHigh = (t) => Boolean(t) && (t.status === "high" || t.status === "very-high");
  const label = (status) => ({ "very-high": "VERY HIGH", high: "HIGH", below: "below high mark", unknown: "not checked" })[status];

  // One line per town whose river is high, set against what the forecast says.
  function howevers(gaugeCheck, planTowns) {
    return gaugeCheck.high.map((name) => {
      const t = planTowns.find((p) => p.name === name);
      const forecast = t && t.level ? `the plan says ${t.level}` : "the plan could not set a level";
      const high = gaugeCheck.towns[name].gauges.filter((g) => g.status === "high" || g.status === "very-high");
      // "However" only where the gauge adds something the level does not already say.
      const lead = t && t.level === "Barriers" ? "Right now" : "However, right now";
      return `${name}: ${forecast}. ${lead} the river is ${label(gaugeCheck.towns[name].status)}. ${high.map((g) => g.text).join(" ")}`;
    });
  }

  // The same, cut to one short line per town for the top of the page.
  function shortHowevers(gaugeCheck, planTowns) {
    return gaugeCheck.high.map((name) => {
      const t = planTowns.find((p) => p.name === name);
      const peak = t && typeof t.peak === "number" ? ` (${t.peakSource === "rehearsal" ? "rehearsal" : "forecast"} peak ${t.peak.toFixed(2)} m³/s)` : "";
      const forecast = t && t.level ? `the plan says ${t.level}${peak}` : "the plan could not set a level";
      const lead = t && t.level === "Barriers" ? "Right now" : "However, right now";
      const high = gaugeCheck.towns[name].gauges.filter((g) => g.status === "high" || g.status === "very-high").map((g) => {
        const very = g.status === "very-high";
        return `${g.name} gauge ${metres(g.height - (very ? g.veryHigh : g.high))} above its ${very ? "1%" : "5%"} height at ${irishClock(g.time)}`;
      });
      return `${name}: ${forecast}. ${lead} the river is ${label(gaugeCheck.towns[name].status)}: ${high.join("; ")}.`;
    });
  }

  const api = { GAUGES, STATIONS, STALE_HOURS, assess, howevers, shortHowevers, isHigh, label };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.RiverwatchGauges = api;
})(typeof window !== "undefined" ? window : globalThis);
