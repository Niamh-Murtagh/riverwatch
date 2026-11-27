// Built-in answers: made-up flows against a made-up sheet.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const Rules = require("../rules.js");
const Data = require("../data.js");
const Answers = require("../answers.js");
const Gauges = require("../gauges.js");

const NOW = new Date("2026-11-26T12:00:00Z");
const DATES = ["2026-11-26", "2026-11-27", "2026-11-28"];
const SHEET = [
  ["Clonmel", "Tipperary", "EI26"], ["Fermoy", "Cork", "EI04"], ["Mallow", "Cork", "EI04"],
  ["Bandon", "Cork", "EI04"], ["Enniscorthy", "Wexford", "EI30"], ["Ennis", "Clare", "EI03"],
  ["Athlone", "Westmeath", "EI29 EI24"], ["Carrick-onShannon", "Leitrim", "EI14 EI24"],
];
const rows = SHEET.map(([town, county, codes]) => ({
  town, county, river: "River", barrier_sets: town === "Bandon" ? "0" : "1", pumps: "2", sandbags: "100",
  staff_on_call: "3", flow_override_m3s: "", warning_override: "", notes: "Normal service",
  warning_codes: codes + (town === "Athlone" || town === "Carrick-onShannon" ? "" : ""),
  crew_only_in: town === "Mallow" ? "Mallow" : "",
}));
const summary = Data.parseCSV(fs.readFileSync(path.join(__dirname, "..", "data", "flow_thresholds_summary.csv"), "utf8")).slice(1);
const thresholds = Object.fromEntries(summary.map((r) => [Rules.key(r[0]), { p95: r[3], p99: r[4] }]));
const forecasts = Object.fromEntries(SHEET.map(([t]) => [Rules.key(t), { dates: DATES, flow: [5, 5, 5] }]));
const history = Data.parseHistory(fs.readFileSync(path.join(__dirname, "..", Data.HISTORY_FILE), "utf8"));
const input = { rows, thresholds, forecasts, feed: [], now: NOW };
const context = {
  plan: Rules.buildPlan(input),
  study: Rules.studyRanking(history, thresholds),
  runWhatIf: (whatIf) => Rules.buildPlan({ ...input, whatIf }),
  compare: Rules.compare,
};
const ask = (q) => Answers.answer(q, context);

test("tonight's plan lists every level and says who decides", () => {
  const a = ask("What is tonight's plan?");
  assert.equal(a.kind, "plan");
  assert.match(a.text, /Barriers: none/);
  assert.match(a.text, /Duty Officer decides by 16:00/);
});

test("why a town is at its level shows the working", () => {
  const a = ask("Why is Fermoy at this level?");
  assert.equal(a.kind, "town");
  assert.match(a.text, /Fermoy is at Normal/);
  assert.match(a.text, /76\.62/);
});

test("what if the Suir at Clonmel reaches 150, with units in the question", () => {
  for (const q of [
    "What if the Suir at Clonmel reaches 150 m³/s?",
    "what if the suir at clonmel reaches 150 meters cubed per second, what happens then",
    "What if the Suir reaches 150 m3/s?",
  ]) {
    const a = ask(q);
    assert.equal(a.kind, "what-if", q);
    assert.match(a.text, /Clonmel is at Barriers/, q);
    assert.match(a.text, /Clonmel crew erects barriers/, q);
    assert.match(a.text, /hypothetical/, q);
  }
});

test("a what-if on a shared river asks which town", () => {
  assert.match(ask("What if the Blackwater reaches 200?").text, /Fermoy and Mallow/);
});

test("what-if warnings, barrier sets and crew repairs", () => {
  assert.match(ask("What if Clonmel gets a red warning?").text, /Clonmel is at Standby/);
  assert.match(ask("What if Bandon gets its barrier set back and reaches 60?").text, /changes nothing|crew/i);
  assert.match(ask("What if the Mallow crew van is fixed?").text, /WHAT-IF/);
});

test("study question names Ennis, the trend and a limit", () => {
  for (const q of ["Which town should be studied first?", "Which town most needs a permanent wall?"]) {
    const a = ask(q);
    assert.equal(a.kind, "study");
    assert.match(a.text, /Ennis should be first in line/);
    assert.match(a.text, /Last four winters 7, first four 6/);
    assert.match(a.text, /does not show that any town needs a wall/);
  }
});

test("out-of-scope questions are refused and redirected", () => {
  for (const q of ["Will my house in Mallow flood tonight?", "Is the road to Ennis closed?", "Does insurance cover this?", "Is there tidal flooding in Bandon?"]) {
    const a = ask(q);
    assert.equal(a.kind, "out-of-scope", q);
    assert.match(a.text, /area office/);
    assert.doesNotMatch(a.text, /Normal|Standby|Barriers/);
  }
});

test("it does not predict flooding", () => {
  const a = ask("Will Mallow flood tonight?");
  assert.equal(a.kind, "limit");
  assert.match(a.text, /can't predict/);
});

test("answers about levels carry the accuracy caution, refusals stay short", () => {
  for (const q of ["What is tonight's plan?", "Why is Fermoy at this level?", "Where do the crews go?", "What if Clonmel reaches 150?"]) {
    assert.match(ask(q).text, /Normal does not mean a river is safe/, q);
  }
  assert.doesNotMatch(ask("Will my house in Mallow flood tonight?").text, /river is safe/);
});

test("accuracy questions give the check and its limits", () => {
  for (const q of ["How accurate is River Watch?", "Can we trust it?", "Does Normal mean safe?", "How do you know it is right?"]) {
    const a = ask(q);
    assert.equal(a.kind, "accuracy", q);
    assert.match(a.text, /8 of 47/);
    assert.match(a.text, /not its forecasts/);
  }
});

// Every gauge below its high mark, except the ones a test changes.
const check = (changes = {}) => Gauges.assess({
  ...Object.fromEntries(Object.values(Gauges.GAUGES).flat().map((g) => [g.station, { height: String(g.high - 1), heightTime: "2026-11-26 11:15" }])),
  ...changes,
}, NOW);
const withGauges = (q, gauges) => Answers.answer(q, { ...context, gauges }).text;

test("a high river is set against the forecast, without changing the level", () => {
  const high = check({ 20001: { height: "10.739", heightTime: "2026-11-26 11:15" } });
  const town = withGauges("Why is Bandon at this level?", high);
  assert.match(town, /Bandon is at Normal/);
  assert.match(town, /HOWEVER, right now the river is HIGH/);
  const plan = withGauges("What is tonight's plan?", high);
  assert.match(plan, /HOWEVER, these are forecast flows/);
  assert.match(plan, /Bandon: the plan says Normal\. However, right now the river is HIGH/);
  assert.match(plan, /Barriers: none/);
  // A what-if is hypothetical, so tonight's river reading is left out of it.
  assert.doesNotMatch(withGauges("What if Bandon reaches 60?", high), /right now|10\.739|gauge is/i);
});

test("gauges are mentioned only when high or unread", () => {
  for (const q of ["What is tonight's plan?", "Why is Bandon at this level?"]) {
    assert.doesNotMatch(withGauges(q, check()), /right now|high mark|not checked|could not be checked/i, q);
  }
  const oneHigh = withGauges("Why is Bandon at this level?", check({ 20001: { height: "10.739", heightTime: "2026-11-26 11:15" } }));
  assert.match(oneHigh, /Bandon gauge is HIGH/);
  assert.doesNotMatch(oneHigh, /Curranure/);
  assert.match(withGauges("Why is Bandon at this level?", check({ 20002: undefined })), /Curranure \(downstream\) gauge: no current reading/);
  assert.match(withGauges("What is tonight's plan?", check({ 20002: undefined })), /Only partly checked, a gauge did not report: Bandon/);
  const silent = withGauges("What is tonight's plan?", Gauges.assess(null, NOW));
  assert.match(silent, /River gauges NOT checked: /);
  assert.doesNotMatch(silent, /above its high mark/);
  assert.match(ask("What is tonight's plan?").text, /gauges could not be checked/);
});

test("crews and unknown questions", () => {
  assert.match(ask("Where do the crews go?").text, /Mallow crew: no barrier job \(limited to Mallow tonight\)/);
  assert.equal(ask("Who won the match?").kind, "unknown");
});
