// The live gauge check: made-up readings against the saved high marks.
const test = require("node:test");
const assert = require("node:assert");
const Gauges = require("../gauges.js");
const Rules = require("../rules.js");

const NOW = new Date("2026-11-27T12:00:00Z");
const at = (height, heightTime = "2026-11-27 11:15") => ({ height: String(height), heightTime });
// Every gauge well below its high mark, with the changes a test asks for on top.
const readings = (changes = {}) => ({
  ...Object.fromEntries(Object.values(Gauges.GAUGES).flat().map((g) => [g.station, at((g.high - 1).toFixed(3))])),
  ...changes,
});

test("there is at least one gauge for every town, with sensible high marks", () => {
  assert.deepEqual(Object.keys(Gauges.GAUGES).sort(), Rules.CREWS.flatMap((c) => c.area).filter((t, i, a) => a.indexOf(t) === i).sort());
  for (const g of Object.values(Gauges.GAUGES).flat()) {
    assert.match(g.station, /^\d{5}$/);
    assert.ok(g.veryHigh > g.high, g.name);
  }
  assert.ok(Gauges.STATIONS.length <= 12, "the chat service reads at most 12 stations at once");
});

test("a river is high at the 5% mark and very high at the 1% mark", () => {
  const status = (height) => Gauges.assess(readings({ 16011: at(height) }), NOW).towns.Clonmel.status;
  assert.equal(status(16.079), "below");
  assert.equal(status(16.08), "high");
  assert.equal(status(16.701), "high");
  assert.equal(status(16.702), "very-high");
});

test("the text says how far from the mark, and when it was read in Irish time", () => {
  const check = Gauges.assess(readings({ 16011: at(16.15) }), NOW);
  assert.equal(check.towns.Clonmel.gauges[0].text, "Clonmel gauge is HIGH: 0.07 m above the height it exceeds only 5% of the time (read 11:15).");
  assert.deepEqual(check.high, ["Clonmel"]);
  const summer = Gauges.assess({ 16011: at(15, "2026-07-01 11:15") }, new Date("2026-07-01T12:00:00Z"));
  assert.match(summer.towns.Clonmel.gauges[0].text, /1\.08 m below its high mark \(read 12:15\)/);
});

test("missing, blank or old readings are never treated as low", () => {
  for (const reading of [undefined, {}, { height: "", heightTime: "2026-11-27 11:15" }, { height: "x", heightTime: "2026-11-27 11:15" },
    { height: "15" }, at(15, "2026-11-27 08:59"), { level: "1.2", time: "2026-11-27 11:15" }]) {
    const check = Gauges.assess({ ...readings(), 16011: reading }, NOW);
    assert.equal(check.towns.Clonmel.status, "unknown", JSON.stringify(reading));
    assert.match(check.towns.Clonmel.gauges[0].text, /could not be checked/);
    assert.deepEqual(check.unchecked, ["Clonmel"]);
  }
  const nothing = Gauges.assess(null, NOW);
  assert.equal(nothing.unchecked.length, 8);
  assert.deepEqual(nothing.high, []);
});

test("with two gauges the higher one counts, and a silent one is reported", () => {
  const both = Gauges.assess(readings({ 20001: at(10.739), 20002: at(5.6) }), NOW).towns.Bandon;
  assert.equal(both.status, "very-high");
  assert.equal(both.partlyChecked, false);
  assert.match(both.gauges[0].text, /Its record only starts in 2025/);
  assert.doesNotMatch(both.gauges[1].text, /record only starts/);
  const one = Gauges.assess(readings({ 20002: undefined }), NOW);
  assert.equal(one.towns.Bandon.status, "below");
  assert.equal(one.towns.Bandon.partlyChecked, true);
});

test("'However' sets a high river against the forecast level", () => {
  const check = Gauges.assess(readings({ 20001: at(10.739), 16011: at(16.8) }), NOW);
  const lines = Gauges.howevers(check, [{ name: "Clonmel", level: "Barriers" }, { name: "Bandon", level: "Normal" }]);
  assert.match(lines[0], /^Clonmel: the plan says Barriers\. Right now the river is VERY HIGH\./);
  assert.match(lines[1], /^Bandon: the plan says Normal\. However, right now the river is HIGH\. Bandon gauge is HIGH/);
  assert.match(Gauges.howevers(check, [])[1], /could not set a level\. However/);
});

test("the short line gives the forecast, then where the river is now", () => {
  const check = Gauges.assess(readings({ 20001: at(10.739), 20002: at(5.6) }), NOW);
  const [line] = Gauges.shortHowevers(check, [{ name: "Bandon", level: "Normal", peak: 6.38, peakSource: "forecast" }]);
  assert.equal(line, "Bandon: the plan says Normal (forecast peak 6.38 m³/s). However, right now the river is VERY HIGH: " +
    "Bandon gauge 0.11 m above its 5% height at 11:15; Curranure (downstream) gauge 0.08 m above its 1% height at 11:15.");
  assert.match(Gauges.shortHowevers(check, [{ name: "Bandon", level: "Normal", peak: 150, peakSource: "rehearsal" }])[0], /rehearsal peak 150\.00/);
});
