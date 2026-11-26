// Run with: node --test
// All warnings below are made-up test data, not real Met Éireann warnings.
const test = require("node:test");
const assert = require("node:assert");
const { checkTown, parseCodes } = require("../warnings.js");

const NOW = new Date("2026-11-26T12:00:00Z");
const warning = (over = {}) => ({
  type: "Rain", level: "orange", status: "Warning", regions: ["EI26"],
  onset: "2026-11-26T18:00:00+00:00", expiry: "2026-11-27T18:00:00+00:00",
  headline: "TEST", description: "TEST", ...over,
});
const run = (list, codes = "EI26") => checkTown(list, parseCodes(codes), NOW);

test("yellow is mentioned with no level change", () => {
  const r = run([warning({ level: "yellow" })]);
  assert.equal(r.warnings.length, 1);
  assert.equal(r.levelChange, 0);
});

test("orange and red each raise one level", () => {
  assert.equal(run([warning({ level: "orange" })]).levelChange, 1);
  assert.equal(run([warning({ level: "red" })]).levelChange, 1);
});

test("several warnings still raise only one level", () => {
  const r = run([warning({ level: "yellow" }), warning(), warning({ level: "red" })]);
  assert.equal(r.levelChange, 1);
  assert.equal(r.highest, "red");
});

test("other warning types, counties and advisories are ignored", () => {
  const r = run([
    warning({ type: "Wind" }),
    warning({ regions: ["EI04"] }),
    warning({ status: "Advisory" }),
  ]);
  assert.equal(r.checked, true);
  assert.equal(r.warnings.length, 0);
  assert.equal(r.levelChange, 0);
});

test("48 hour window", () => {
  const count = (onset, expiry) => run([warning({ onset, expiry })]).warnings.length;
  assert.equal(count("2026-11-25T00:00:00Z", "2026-11-26T13:00:00Z"), 1, "already in force");
  assert.equal(count("2026-11-28T11:00:00Z", "2026-11-29T00:00:00Z"), 1, "starts in 47 hours");
  assert.equal(count("2026-11-28T13:00:00Z", "2026-11-29T00:00:00Z"), 0, "starts in 49 hours");
  assert.equal(count("2026-11-25T00:00:00Z", "2026-11-26T11:00:00Z"), 0, "expired");
});

test("Athlone checks Westmeath and Roscommon", () => {
  for (const code of ["EI29", "EI24"]) {
    assert.equal(run([warning({ regions: [code] })], "EI29 EI24").levelChange, 1, code);
  }
  assert.equal(run([warning({ regions: ["EI29", "EI24"] })], "EI29 EI24").levelChange, 1);
});

test("Carrick-on-Shannon checks Leitrim and Roscommon", () => {
  for (const code of ["EI14", "EI24"]) {
    assert.equal(run([warning({ regions: [code] })], "EI14 EI24").levelChange, 1, code);
  }
});

test("an unreadable feed or bad warning is unknown, not all clear", () => {
  for (const r of [run(null), run({}), run([warning({ expiry: "" })]), run([], "")]) {
    assert.equal(r.checked, false);
    assert.equal(r.levelChange, null);
  }
});
