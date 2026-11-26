// Run with: node --test
// Scenario flows and warnings here are made up. The last section uses the saved real history.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const Rules = require("../rules.js");
const Data = require("../data.js");

const NOW = new Date("2026-11-26T12:00:00Z");
const DATES = ["2026-11-26", "2026-11-27", "2026-11-28"];
const SHEET = [
  // town, county, codes, latitude, longitude, notes
  ["Clonmel", "Tipperary", "EI26", 52.3497, -7.7168, "Normal service"],
  ["Fermoy", "Cork", "EI04", 52.1396, -8.2754, "Normal service"],
  ["Mallow", "Cork", "EI04", 52.1311, -8.6567, "Normal service"],
  ["Bandon", "Cork", "EI04", 51.747, -8.7315, "Normal service"],
  ["Enniscorthy", "Wexford", "EI30", 52.5023, -6.5669, "Normal service"],
  ["Ennis", "Clare", "EI03", 52.8467, -8.9818, "Normal service"],
  ["Athlone", "Westmeath", "EI29 EI24", 53.4215, -7.9408, "Town spans Westmeath and Roscommon"],
  ["Carrick-onShannon", "Leitrim", "EI14 EI24", 53.9231, -8.0303, "Town spans Leitrim and Roscommon"],
];
const makeRows = (edits = {}) => SHEET.map(([town, county, codes, lat, lon, notes]) => ({
  town, county, river: "River", barrier_sets: "1", pumps: "2", sandbags: "1,000", staff_on_call: "3",
  flow_override_m3s: "", warning_override: "", notes, Latitide: String(lat), Longitude: String(lon),
  flow_latitude: String(lat), flow_longitude: String(lon), warning_codes: codes, crew_only_in: "",
  ...(edits[town] || {}),
}));
const LIMITS = Object.fromEntries(SHEET.map(([t]) => [Rules.key(t), { p95: "50", p99: "100" }]));
const warning = (code, level = "orange", over = {}) => ({
  type: "Rain", level, status: "Warning", regions: [code], headline: "TEST", description: "TEST",
  onset: "2026-11-26T18:00:00Z", expiry: "2026-11-27T18:00:00Z", ...over,
});

function plan({ flows = {}, rows = {}, feed = [], thresholds = {}, whatIf, forecasts, history } = {}) {
  const f = forecasts !== undefined ? forecasts : Object.fromEntries(
    SHEET.map(([t]) => [Rules.key(t), { dates: DATES, flow: [10, flows[t] ?? 10, 10], max: [11, (flows[t] ?? 10) + 5, 11] }])
  );
  return Rules.buildPlan({ rows: makeRows(rows), thresholds: { ...LIMITS, ...thresholds }, forecasts: f, feed, now: NOW, whatIf, history });
}
const get = (p, name) => p.towns.find((t) => t.name === name);
const level = (options, name = "Clonmel") => get(plan(options), name).level;
const crewOf = (p) => Object.fromEntries(p.towns.filter((t) => t.crew).map((t) => [t.name, t.crew]));

// ---------- Sections 2 and 3: levels ----------
test("levels: at or above the 95th is Standby, at or above the 99th is Barriers", () => {
  assert.equal(level({ flows: { Clonmel: 49.99 } }), "Normal");
  assert.equal(level({ flows: { Clonmel: 50 } }), "Standby");
  assert.equal(level({ flows: { Clonmel: 99.99 } }), "Standby");
  assert.equal(level({ flows: { Clonmel: 100 } }), "Barriers");
});

test("the peak is the highest of today and the next two days", () => {
  const forecasts = { clonmel: { dates: DATES, flow: [20, 30, 120], max: [25, 40, 180] } };
  const t = get(plan({ forecasts }), "Clonmel");
  assert.equal(t.peak, 120);
  assert.equal(t.peakDate, "2026-11-28");
  assert.equal(t.forecast.highestAlternative, 180);
  assert.equal(t.level, "Barriers"); // the higher alternative run does not decide anything
});

test("missing, stale or partial forecasts are Not checked, never Normal", () => {
  const cases = [
    null,
    {},
    { clonmel: { dates: ["2026-11-25", "2026-11-26", "2026-11-27"], flow: [1, 1, 1] } },
    { clonmel: { dates: DATES, flow: [1, null, 1] } },
    { clonmel: { dates: DATES.slice(0, 2), flow: [1, 1] } },
  ];
  for (const forecasts of cases) {
    const p = plan({ forecasts });
    assert.equal(get(p, "Clonmel").level, null);
    assert.equal(get(p, "Clonmel").status, "not-checked");
    assert.equal(p.complete, false);
    assert.match(p.flags.join(" "), /Not checked/);
  }
});

test("unusable thresholds are Not checked", () => {
  for (const bad of [{ p95: "", p99: "100" }, { p95: "50", p99: "high" }, { p95: "120", p99: "100" }]) {
    assert.equal(level({ thresholds: { clonmel: bad } }), null);
  }
});

// ---------- Sections 4 and 5: warnings and rehearsal ----------
test("orange or red raises one level, yellow changes nothing", () => {
  assert.equal(level({ feed: [warning("EI26")] }), "Standby");
  assert.equal(level({ flows: { Clonmel: 60 }, feed: [warning("EI26", "red")] }), "Barriers");
  assert.equal(level({ flows: { Clonmel: 150 }, feed: [warning("EI26", "red")] }), "Barriers");
  const t = get(plan({ feed: [warning("EI26", "yellow")] }), "Clonmel");
  assert.equal(t.level, "Normal");
  assert.match(t.reasons.join(" "), /Yellow changes nothing/);
});

test("two-county towns count warnings for either county", () => {
  for (const code of ["EI29", "EI24"]) assert.equal(level({ feed: [warning(code)] }, "Athlone"), "Standby");
  for (const code of ["EI14", "EI24"]) assert.equal(level({ feed: [warning(code)] }, "Carrick-on-Shannon"), "Standby");
});

test("the second county is still checked if warning_codes leaves it out", () => {
  const t = get(plan({ rows: { Athlone: { warning_codes: "EI29" } }, feed: [warning("EI24")] }), "Athlone");
  assert.equal(t.level, "Standby");
  assert.match(t.flags.join(" "), /does not match/);
});

test("rehearsal values replace the forecast and are always declared", () => {
  const p = plan({ rows: { Clonmel: { flow_override_m3s: "150", warning_override: "yellow" } } });
  const t = get(p, "Clonmel");
  assert.equal(t.level, "Barriers");
  assert.equal(t.peakSource, "rehearsal");
  assert.equal(t.rehearsal.length, 2);
  assert.match(p.flags.join(" "), /rehearsal values/);
});

test("rehearsal flow works even when the forecast is unavailable", () => {
  assert.equal(level({ forecasts: null, rows: { Clonmel: { flow_override_m3s: "60" } } }), "Standby");
});

test("rehearsal warning counts as live, and live plus rehearsal still raise only one level", () => {
  assert.equal(level({ rows: { Clonmel: { warning_override: "Orange" } } }), "Standby");
  assert.equal(level({ rows: { Clonmel: { warning_override: "red" } }, feed: [warning("EI26", "red")] }), "Standby");
});

test("a rehearsal value that cannot be understood is not silently ignored", () => {
  assert.equal(level({ rows: { Clonmel: { flow_override_m3s: "lots" } } }), null);
  const t = get(plan({ rows: { Clonmel: { warning_override: "amber" } } }), "Clonmel");
  assert.equal(t.mayBeHigher, true);
  assert.match(t.flags.join(" "), /amber/);
});

test("if the warning feed fails, levels below Barriers may be higher", () => {
  const p = plan({ flows: { Fermoy: 150 }, feed: null });
  assert.equal(get(p, "Clonmel").mayBeHigher, true);
  assert.equal(get(p, "Fermoy").mayBeHigher, false);
  assert.equal(p.complete, false);
});

// ---------- Sections 6 and 7: crews ----------
const mallowOnly = { Mallow: { crew_only_in: "Mallow" } };

test("crews go down the ranking, and a town without a place is flagged", () => {
  const p = plan({ flows: { Clonmel: 130, Fermoy: 120, Enniscorthy: 110 }, rows: mallowOnly });
  assert.deepEqual(crewOf(p), { Clonmel: "Clonmel", Fermoy: "Clonmel" });
  const t = get(p, "Enniscorthy");
  assert.equal(t.flagAreaManager, true);
  assert.match(t.crewReason, /Clonmel and Fermoy/);
  assert.deepEqual(t.actions, ["Confirm staff on call (3)", "Check pumps (2)", "Stage sandbags (1000)", "Flag to the Area Manager"]);
  assert.match(get(p, "Fermoy").crewReason, /Mallow crew is limited to Mallow/);
});

test("Fermoy takes whichever crew lets the most towns be covered", () => {
  const p = plan({ flows: { Fermoy: 150, Clonmel: 130, Enniscorthy: 120 } });
  assert.deepEqual(crewOf(p), { Fermoy: "Mallow", Clonmel: "Clonmel", Enniscorthy: "Clonmel" });
  const q = plan({ flows: { Mallow: 150, Bandon: 140, Fermoy: 130, Clonmel: 120 } });
  assert.equal(crewOf(q).Fermoy, "Clonmel");
  assert.equal(q.areaManager.length, 0);
});

test("a lower-ranked town never displaces a higher-ranked one", () => {
  const p = plan({ flows: { Clonmel: 150, Enniscorthy: 140, Mallow: 130, Bandon: 125, Fermoy: 120 } });
  assert.deepEqual(p.areaManager, ["Fermoy"]);
});

test("when either crew could take Fermoy: more free places first, then the nearer base", () => {
  const alone = get(plan({ flows: { Fermoy: 120 } }), "Fermoy");
  assert.equal(alone.crew, "Mallow");
  assert.match(alone.crewReason, /nearer/);
  const busy = get(plan({ flows: { Fermoy: 120, Mallow: 130 } }), "Fermoy");
  assert.equal(busy.crew, "Clonmel");
  assert.match(busy.crewReason, /more free places/);
});

test("a town with no barrier set takes no crew place and is flagged", () => {
  const p = plan({
    flows: { Clonmel: 200, Fermoy: 120, Enniscorthy: 110 },
    rows: { ...mallowOnly, Clonmel: { barrier_sets: "0" } },
  });
  assert.deepEqual(crewOf(p), { Fermoy: "Clonmel", Enniscorthy: "Clonmel" });
  assert.deepEqual(p.areaManager, ["Clonmel"]);
  assert.match(get(p, "Clonmel").crewReason, /No barrier set/);
});

test("an unreadable barrier_sets value sends no crew and asks for a check", () => {
  const t = get(plan({ flows: { Clonmel: 200 }, rows: { Clonmel: { barrier_sets: "?" } } }), "Clonmel");
  assert.equal(t.crew, null);
  assert.equal(t.flagAreaManager, true);
});

test("a town no crew can reach says why", () => {
  const t = get(plan({ flows: { Bandon: 150 }, rows: mallowOnly }), "Bandon");
  assert.equal(t.crew, null);
  assert.match(t.crewReason, /No crew can reach it/);
});

test("a town raised only by a warning ranks after towns above their 99th, closest first", () => {
  const p = plan({
    flows: { Athlone: 101, "Carrick-onShannon": 95, Ennis: 60 },
    feed: [warning("EI14"), warning("EI03")],
  });
  assert.equal(get(p, "Ennis").level, "Barriers");
  assert.deepEqual(crewOf(p), { Athlone: "Athlone", "Carrick-on-Shannon": "Athlone" });
  assert.deepEqual(p.areaManager, ["Ennis"]);
});

test("a tie on percentage (one decimal place) goes to the higher peak", () => {
  const p = plan({
    flows: { "Carrick-onShannon": 150, Athlone: 110.04, Ennis: 220.02 },
    thresholds: { ennis: { p95: "50", p99: "200" } },
  });
  assert.deepEqual(p.areaManager, ["Athlone"]);
});

test("a crew_only_in value that matches no town is reported", () => {
  const p = plan({ flows: { Mallow: 150 }, rows: { Mallow: { crew_only_in: "Mallo" } } });
  assert.equal(get(p, "Mallow").crew, null);
  assert.match(p.flags.join(" "), /Mallo"|Mallo,/);
});

test("random scenarios: crew places match a brute-force check of the plan", () => {
  let seed = 42;
  const random = (n) => { seed = (seed * 16807) % 2147483647; return seed % n; };
  const areas = { Clonmel: ["Clonmel", "Fermoy", "Enniscorthy"], Mallow: ["Mallow", "Fermoy", "Bandon"], Athlone: ["Athlone", "Carrick-on-Shannon", "Ennis"] };
  const fits = (towns, allowed, load = {}) => !towns.length || Object.keys(allowed).some((crew) => {
    if (!allowed[crew].includes(towns[0]) || (load[crew] || 0) >= 2) return false;
    return fits(towns.slice(1), allowed, { ...load, [crew]: (load[crew] || 0) + 1 });
  });
  for (let run = 0; run < 600; run++) {
    const flows = {};
    const rows = {};
    SHEET.forEach(([t]) => {
      flows[t] = random(3) === 0 ? 10 : 100 + random(60);
      rows[t] = { barrier_sets: random(6) === 0 ? "0" : "1" };
    });
    const allowed = { ...areas };
    const limit = ["", "Mallow", "Fermoy"][random(3)];
    if (limit) { rows.Mallow.crew_only_in = limit; allowed.Mallow = [limit]; }
    const p = plan({ flows, rows });

    const ranked = SHEET.map(([t]) => ({ t, name: Rules.townName(t) }))
      .filter(({ t }) => flows[t] >= 100 && rows[t].barrier_sets === "1")
      .sort((a, b) => flows[b.t] - flows[a.t]);
    // Best subset = the one that keeps the highest-ranked towns, compared rank by rank.
    let best = null;
    for (let mask = (1 << ranked.length) - 1; mask >= 0 && !best; mask--) {
      const chosen = ranked.filter((_, i) => mask & (1 << (ranked.length - 1 - i))).map((r) => r.name);
      if (fits(chosen, allowed)) best = chosen;
    }
    // Equal peaks can legitimately swap places, so compare the covered flows.
    const peaks = (names) => names.map((n) => get(p, n).peak).sort((a, b) => a - b);
    assert.deepEqual(peaks(Object.keys(crewOf(p))), peaks(best), `run ${run}`);
    p.crews.forEach((c) => {
      assert.ok(c.assigned.length <= 2);
      c.assigned.forEach((town) => assert.ok(allowed[c.base].includes(town)));
    });
  }
});

// ---------- what-if, notes, actions ----------
test("what-if Suir at Clonmel 150 against the real threshold", () => {
  const thresholds = { clonmel: { p95: "79.35", p99: "132.03" } };
  const base = plan({ thresholds });
  const scenario = plan({ thresholds, whatIf: { Clonmel: 150 } });
  const t = get(scenario, "Clonmel");
  assert.equal(t.level, "Barriers");
  assert.equal(t.crew, "Clonmel");
  assert.equal(t.pctAbove99.toFixed(1), "13.6");
  assert.equal(scenario.hypothetical, true);
  assert.match(scenario.flags[0], /What-if/);
  assert.deepEqual(Rules.compare(base, scenario), [
    { town: "Clonmel", levelBefore: "Normal", levelAfter: "Barriers", crewBefore: null, crewAfter: "Clonmel" },
  ]);
  assert.throws(() => plan({ whatIf: { Dublin: 5 } }), /Unknown town/);
  assert.throws(() => plan({ whatIf: { Clonmel: -1 } }), /0 or more/);
});

test("what-if warnings replace tonight's warnings for that town only", () => {
  const raised = plan({ flows: { Clonmel: 60 }, whatIf: { Clonmel: { warning: "red" } } });
  assert.equal(get(raised, "Clonmel").level, "Barriers");
  assert.equal(get(raised, "Clonmel").rehearsal.length, 0);
  assert.equal(raised.hypothetical, true);
  const lifted = plan({ flows: { Clonmel: 60 }, feed: [warning("EI26")], whatIf: { Clonmel: { warning: "none" } } });
  assert.equal(get(lifted, "Clonmel").level, "Standby");
  assert.equal(level({ flows: { Clonmel: 60 }, whatIf: { Clonmel: { warning: "yellow" } } }), "Standby");
});

test("what-if barrier set and crew limit change the crews, without touching the sheet rows", () => {
  const rows = { ...mallowOnly, Bandon: { barrier_sets: "0" } };
  const before = plan({ flows: { Bandon: 150 }, rows });
  assert.equal(get(before, "Bandon").crew, null);
  const after = plan({ flows: { Bandon: 150 }, rows, whatIf: { Bandon: { barrierSets: 1 }, Mallow: { crewOnlyIn: "any" } } });
  assert.equal(get(after, "Bandon").crew, "Mallow");
  assert.doesNotMatch(get(after, "Bandon").flags.join(" "), /barrier_sets/);
  assert.throws(() => plan({ whatIf: { Bandon: { crewOnlyIn: "any" } } }), /No crew is based/);
  assert.throws(() => plan({ whatIf: { Bandon: { warning: "amber" } } }), /warning must be/);
  assert.throws(() => plan({ whatIf: { Bandon: {} } }), /changes nothing/);
});

test("notes that the columns do not back up are flagged", () => {
  const flags = (town, row) => get(plan({ rows: { [town]: row } }), town).flags.join(" ");
  assert.equal(flags("Clonmel", {}), "");
  assert.equal(flags("Athlone", {}), "");
  assert.equal(flags("Bandon", { notes: "Barrier set on loan to another council", barrier_sets: "0" }), "");
  assert.match(flags("Bandon", { notes: "Barrier set on loan to another council" }), /barrier_sets is not 0/);
  assert.match(flags("Mallow", { notes: "Mallow crew van in repair" }), /crew_only_in is empty/);
  assert.match(flags("Ennis", { notes: "Pump station offline" }), /do not act on this note/);
});

test("a changed sheet threshold is used, and flagged against the saved history", () => {
  const history = { clonmel: { "2020-01-01": 1, "2020-01-02": 2, "2020-01-03": 3 } };
  const t = get(plan({ flows: { Clonmel: 60 }, history }), "Clonmel");
  assert.equal(t.level, "Standby");
  assert.match(t.flags.join(" "), /differs from the value calculated/);
});

test("a missing town is reported", () => {
  const p = Rules.buildPlan({ rows: makeRows().slice(1), thresholds: LIMITS, forecasts: {}, feed: [], now: NOW });
  assert.match(p.flags.join(" "), /Clonmel is missing/);
});

test("CSV reading keeps quoted commas", () => {
  assert.deepEqual(Data.parseCSV('a,b\r\n"2,000","say ""hi"""\n'), [["a", "b"], ["2,000", 'say "hi"']]);
  assert.equal(Rules.number("2,000"), 2000);
  assert.ok(Number.isNaN(Rules.number("about 5")));
  assert.throws(() => Data.toObjects("town\nClonmel", ["town", "notes"], "Sheet1"), /notes/);
});

// ---------- Section 8: study ranking ----------
function series(high) {
  const s = {};
  for (let d = "2015-11-01"; d <= "2025-10-31"; d = Rules.addDays(d, 1)) s[d] = high.includes(d) ? 200 : 1;
  return s;
}
const flatHistory = (edits) => Object.fromEntries(SHEET.map(([t]) => [Rules.key(t), series(edits[t] || [])]));

test("study count: runs, winter edges, summer days and ties", () => {
  const days = ["2016-09-30", "2016-10-01", "2016-10-02", "2016-10-04", "2017-03-31", "2017-04-01", "2018-07-01"];
  const result = Rules.studyRanking(flatHistory({ Clonmel: days, Ennis: ["2022-12-01", "2023-12-01", "2024-12-01"] }), LIMITS);
  const clonmel = result.ranking.find((r) => r.town === "Clonmel");
  assert.equal(clonmel.events, 3);
  assert.equal(clonmel.days, 4);
  assert.equal(clonmel.firstFour, 3);
  assert.equal(clonmel.trend, "fewer");
  assert.deepEqual(result.first, ["Clonmel", "Ennis"]);
});

test("study count refuses to count a town with a gap in its history", () => {
  const history = flatHistory({});
  delete history.ennis["2020-01-15"];
  const result = Rules.studyRanking(history, LIMITS);
  assert.equal(result.complete, false);
  assert.equal(result.missing[0].town, "Ennis");
});

const root = path.join(__dirname, "..", "data");
const realHistory = Data.parseHistory(fs.readFileSync(path.join(root, "river_flow_daily_nov2015_oct2025.csv"), "utf8"));
const realLimits = Object.fromEntries(
  Data.parseCSV(fs.readFileSync(path.join(root, "flow_thresholds_summary.csv"), "utf8")).slice(1)
    .map((r) => [Rules.key(r[0]), { p95: r[3], p99: r[4] }])
);

test("real history: thresholds match the saved summary", () => {
  assert.equal(Object.keys(realLimits).length, 8);
  for (const [town, t] of Object.entries(realLimits)) {
    const values = Object.values(realHistory[town]);
    assert.equal(values.length, 3653);
    assert.ok(Math.abs(Rules.percentile(values, 0.95) - t.p95) < 0.0051, town);
    assert.ok(Math.abs(Rules.percentile(values, 0.99) - t.p99) < 0.0051, town);
  }
});

// Expected figures come from a separate check written before this code.
test("real history: study count matches the independent check", () => {
  const result = Rules.studyRanking(realHistory, realLimits);
  const actual = Object.fromEntries(result.ranking.map((r) => [r.town, [r.events, r.firstFour, r.lastFour]]));
  assert.deepEqual(actual, {
    Ennis: [14, 6, 7], Mallow: [10, 1, 6], Bandon: [10, 1, 7], Fermoy: [9, 1, 6],
    "Carrick-on-Shannon": [9, 4, 2], Clonmel: [8, 2, 4], Enniscorthy: [8, 2, 4], Athlone: [0, 0, 0],
  });
  assert.deepEqual(result.first, ["Ennis"]);
  assert.equal(result.ranking.find((r) => r.town === "Athlone").highDaysOutsideCount, 37);
  assert.match(result.limits.join(" "), /Athlone has no counted events/);
  assert.match(result.limits[1], /cannot show which town floods worst.*about the same number.*\(37 to 39\)/);
});

test("the similar-days wording is dropped if a changed threshold makes the towns differ", () => {
  const lowered = { ...realLimits, ennis: { p95: "10", p99: "20" } };
  const limit = Rules.studyRanking(realHistory, lowered).limits[1];
  assert.match(limit, /cannot show which town floods worst/);
  assert.doesNotMatch(limit, /about the same/);
});
