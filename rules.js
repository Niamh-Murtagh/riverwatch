// River Watch rules: the Flood Plan 2026/27 in plain JavaScript.
// Every level, crew and count comes from here, never from the chatbot.
// Anything that cannot be worked out is reported as "not checked", never as Normal.
// Works in the browser (window.RiverwatchRules) and in Node (require).
(function (root) {
  const Warnings = typeof module !== "undefined" && module.exports
    ? require("./warnings.js")
    : root.RiverwatchWarnings;

  const LEVELS = ["Normal", "Standby", "Barriers"];
  const BARRIERS = 2;
  const PLACES_PER_CREW = 2; // Section 6
  const CREWS = [
    { base: "Clonmel", area: ["Clonmel", "Fermoy", "Enniscorthy"] },
    { base: "Mallow", area: ["Mallow", "Fermoy", "Bandon"] },
    { base: "Athlone", area: ["Athlone", "Carrick-on-Shannon", "Ennis"] },
  ];
  // Met Éireann county codes (warning feed description, June 2020).
  const COUNTY_CODES = {
    carlow: "EI01", cavan: "EI02", clare: "EI03", cork: "EI04", donegal: "EI06", dublin: "EI07",
    galway: "EI10", kerry: "EI11", kildare: "EI12", kilkenny: "EI13", leitrim: "EI14", laois: "EI15",
    limerick: "EI16", longford: "EI18", louth: "EI19", mayo: "EI20", meath: "EI21", monaghan: "EI22",
    offaly: "EI23", roscommon: "EI24", sligo: "EI25", tipperary: "EI26", waterford: "EI27",
    westmeath: "EI29", wexford: "EI30", wicklow: "EI31",
  };
  // Section 8: winters 1 October to 31 March, 2016/17 to 2024/25.
  const FIRST_WINTER = 2016;
  const LAST_WINTER = 2024;

  // How the river model compared with OPW gauge records (check run 26 November 2026, with
  // the ten-year thresholds). These are fixed results: they do not change with the sheet.
  const ACCURACY = {
    caution: "Normal does not mean a river is safe. In a check against OPW gauge records, 2016/17 to 2024/25, the river model stayed below even Standby for 8 of 47 large river peaks. Check gauge levels and Met Éireann warnings too.",
    details: [
      "The check took each gauge's highest flow in each year (October to September), 2016/17 to 2024/25, and the model's highest flow within two days of it.",
      "For 47 peaks in a gauge's own top 1% of flows (six gauges), the model reached Standby or higher 39 times and Barriers 19 times. It stayed at Normal 8 times.",
      "One miss: Fermoy, December 2018. The gauge reached 404 m³/s while the model showed 49.70.",
      "The check used the model's past estimates, not its forecasts, left out rain warnings and did not measure false alarms. Live accuracy is unknown.",
    ],
  };

  // ---------- small helpers ----------
  // "Carrick-onShannon" and "Carrick-on-Shannon" are the same town.
  const key = (name) => String(name || "").toLowerCase().replace(/[^a-z]/g, "");
  const TOWN_NAMES = {};
  CREWS.forEach((c) => c.area.forEach((t) => (TOWN_NAMES[key(t)] = t)));
  const townName = (name) => TOWN_NAMES[key(name)] || String(name || "").trim();
  const text = (v) => String(v === undefined || v === null ? "" : v).trim();

  // Empty -> null. Not a plain number -> NaN. "2,000" -> 2000.
  function number(value) {
    const s = text(value).replace(/,/g, "");
    if (s === "") return null;
    return /^-?\d+(\.\d+)?$/.test(s) ? Number(s) : NaN;
  }
  const isFlow = (v) => typeof v === "number" && Number.isFinite(v) && v >= 0;
  const flow = (v) => v.toFixed(2);
  const list = (a) => (a.length < 2 ? a.join("") : a.slice(0, -1).join(", ") + " and " + a[a.length - 1]);

  const todayInIreland = (now) =>
    new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Dublin" }).format(now);
  function addDays(iso, n) {
    const d = new Date(iso + "T00:00:00Z");
    d.setUTCDate(d.getUTCDate() + n);
    return d.toISOString().slice(0, 10);
  }
  const shortDate = (iso) =>
    new Date(iso + "T00:00:00Z").toLocaleDateString("en-IE", { day: "numeric", month: "short", timeZone: "UTC" });

  // Same method as Google Sheets PERCENTILE (linear interpolation), on sorted values.
  function percentileSorted(v, p) {
    const h = (v.length - 1) * p;
    const i = Math.floor(h);
    return v[i] + (h - i) * (v[Math.min(i + 1, v.length - 1)] - v[i]);
  }
  const percentile = (values, p) => percentileSorted([...values].sort((a, b) => a - b), p);

  // The saved history never changes, so each town's values and dates are sorted only once.
  const sortedValueCache = new WeakMap();
  const sortedDateCache = new WeakMap();
  function sortedValues(series) {
    if (!sortedValueCache.has(series)) sortedValueCache.set(series, Object.values(series).sort((a, b) => a - b));
    return sortedValueCache.get(series);
  }
  function sortedDates(series) {
    if (!sortedDateCache.has(series)) sortedDateCache.set(series, Object.keys(series).sort());
    return sortedDateCache.get(series);
  }
  function prepareHistory(history) {
    Object.values(history).forEach((series) => {
      sortedValues(series);
      sortedDates(series);
    });
    return history;
  }

  // ---------- notes (Section 7: "Read the notes column") ----------
  function noteCounties(note) {
    const m = text(note).match(/spans\s+([A-Za-z]+)\s+and\s+([A-Za-z]+)/i);
    return m ? [m[1], m[2]] : [];
  }

  // The rules act on sheet columns. This flags a note that the columns do not back up.
  function checkNote(row, barrierSets) {
    const note = text(row.notes);
    if (!note || /^normal service\.?$/i.test(note)) return [];
    const issues = [];
    const counties = noteCounties(note);
    const barrier = /barrier/i.test(note);
    const crew = /crew/i.test(note);
    counties.forEach((c) => {
      if (!COUNTY_CODES[key(c)]) issues.push(`The note names "${c}", which is not a county the rules know.`);
    });
    if (barrier && barrierSets !== 0) {
      issues.push("The note mentions barriers but barrier_sets is not 0. Check before relying on a barrier set.");
    }
    if (crew && !text(row.crew_only_in)) {
      issues.push("The note mentions a crew but crew_only_in is empty, so no crew limit is applied.");
    }
    if (!counties.length && !barrier && !crew) {
      issues.push("The rules do not act on this note. Read it before deciding.");
    }
    return issues;
  }

  // Every county that applies: the warning_codes column, the county column and the notes.
  function warningCodes(row, flags) {
    const listed = Warnings.parseCodes(row.warning_codes);
    const named = [row.county, ...noteCounties(row.notes)].map((c) => COUNTY_CODES[key(c)]).filter(Boolean);
    const all = [...new Set([...listed, ...named])];
    if (all.some((c) => !listed.includes(c)) || listed.some((c) => !named.includes(c))) {
      flags.push(`warning_codes (${listed.join(" ") || "empty"}) does not match the county and notes. All of ${all.join(" ")} were checked.`);
    }
    return all;
  }

  // ---------- one town: Sections 2 to 5 ----------
  // assume: hypothetical changes for a what-if, for example { flow: 150, warning: "red" }.
  function assessTown(row, threshold, forecast, feed, now, assume = {}) {
    const name = townName(row.town);
    const flags = [];
    const reasons = [];
    const rehearsal = [];
    const problems = [];
    const today = todayInIreland(now);
    const dates = [0, 1, 2].map((n) => addDays(today, n));

    // Forecast: highest daily flow for today and the next two days.
    let live = null;
    if (forecast && Array.isArray(forecast.dates) && dates.every((d, i) => forecast.dates[i] === d) &&
        dates.every((d, i) => isFlow(forecast.flow[i]))) {
      const values = forecast.flow.slice(0, 3);
      const peak = Math.max(...values);
      const others = (forecast.max || []).slice(0, 3).filter(isFlow);
      live = {
        peak,
        date: dates[values.indexOf(peak)],
        days: dates.map((d, i) => ({ date: d, flow: values[i] })),
        highestAlternative: others.length ? Math.max(...others) : null, // information only
      };
    }

    // Section 5: a rehearsal value replaces the forecast peak.
    let peak = null;
    let peakSource = null;
    const rawOverride = text(row.flow_override_m3s);
    if (assume.barrierSets !== undefined) {
      reasons.push(`What-if: ${name} is assumed to have ${assume.barrierSets} barrier set(s). This is hypothetical.`);
    }
    if (assume.crewOnlyIn !== undefined) {
      const limit = text(row.crew_only_in);
      reasons.push(`What-if: the ${name} crew is assumed ${limit ? `limited to ${limit}` : "free to work anywhere in its area"}. This is hypothetical.`);
    }
    if (assume.flow !== undefined) {
      peak = assume.flow;
      peakSource = "what-if";
      reasons.push(`What-if: ${flow(peak)} m³/s is assumed for ${name}. This is hypothetical and the sheet is unchanged.`);
    } else if (rawOverride !== "") {
      const value = number(rawOverride);
      if (isFlow(value)) {
        peak = value;
        peakSource = "rehearsal";
        rehearsal.push(`Rehearsal flow ${flow(value)} m³/s from the sheet is used instead of the forecast peak.`);
        reasons.push(rehearsal[rehearsal.length - 1]);
        if (live) reasons.push(`For reference, the live forecast peak is ${flow(live.peak)} m³/s.`);
      } else {
        problems.push(`flow_override_m3s is "${rawOverride}", which is not a usable number.`);
      }
    } else if (live) {
      peak = live.peak;
      peakSource = "forecast";
      reasons.push(`Forecast peak ${flow(peak)} m³/s on ${shortDate(live.date)}: the highest modelled daily flow for today and the next two days.`);
    } else {
      problems.push("The river forecast for today and the next two days could not be read.");
    }

    const p95 = threshold ? number(threshold.p95) : null;
    const p99 = threshold ? number(threshold.p99) : null;
    const thresholdsOk = isFlow(p95) && isFlow(p99) && p95 > 0 && p99 >= p95;
    if (!thresholdsOk) problems.push("The 95th and 99th percentile thresholds are missing or not usable.");

    // Section 3
    let flowLevel = null;
    let pctAbove99 = null;
    if (peak !== null && thresholdsOk) {
      flowLevel = peak >= p99 ? 2 : peak >= p95 ? 1 : 0;
      pctAbove99 = ((peak - p99) / p99) * 100;
      reasons.push(
        flowLevel === 2
          ? `At or above the 99th percentile (${flow(p99)}), by ${pctAbove99.toFixed(1)}%: Barriers on flow.`
          : flowLevel === 1
            ? `At or above the 95th percentile (${flow(p95)}) and below the 99th (${flow(p99)}): Standby on flow.`
            : `Below the 95th percentile (${flow(p95)}): Normal on flow.`
      );
    }

    // Sections 4 and 5: rain warnings
    const codes = warningCodes(row, flags);
    // A what-if warning replaces tonight's live and rehearsal warnings for this town.
    const assuming = assume.warning !== undefined;
    const assumed = assuming && assume.warning !== "none" ? assume.warning : null;
    const check = assuming
      ? { checked: true, reason: null, levelChange: 0, highest: null, warnings: [] }
      : Warnings.checkTown(feed, codes, now);
    const rawWarning = assuming ? "" : text(row.warning_override).toLowerCase();
    const override = ["yellow", "orange", "red"].includes(rawWarning) ? rawWarning : null;
    if (assuming) {
      reasons.push(`What-if: ${assumed ? `an assumed ${assumed} rain warning` : "having no rain warning"} replaces tonight's warnings for ${name}. This is hypothetical.`);
    }
    if (rawWarning && !override) {
      flags.push(`warning_override is "${rawWarning}", which is not yellow, orange or red, so it was not applied.`);
    }
    if (override) {
      rehearsal.push(`Rehearsal ${override} rain warning from the sheet is treated as live.`);
      reasons.push(rehearsal[rehearsal.length - 1]);
    }
    const raisedByLive = check.checked && check.levelChange === 1;
    const raisedByRehearsal = override === "orange" || override === "red";
    const raise = raisedByLive || raisedByRehearsal || assumed === "orange" || assumed === "red";

    if (!check.checked) {
      reasons.push(`Live rain warnings could not be checked: ${check.reason}.`);
    } else if (!assuming && !check.warnings.length) {
      reasons.push("No live rain warning for this town's county in the next 48 hours.");
    } else {
      check.warnings.forEach((w) =>
        reasons.push(`Live ${w.level} rain warning: "${w.headline}" (${w.onset} to ${w.expiry})${w.level === "yellow" ? ". Yellow changes nothing." : "."}`)
      );
    }
    if (override === "yellow" || assumed === "yellow") reasons.push("A yellow warning is mentioned but changes nothing.");

    const level = flowLevel === null ? null : Math.min(flowLevel + (raise ? 1 : 0), BARRIERS);
    if (raise && level !== null) {
      reasons.push(
        flowLevel === BARRIERS
          ? "Already at Barriers on flow, so the orange or red warning cannot raise it further."
          : `Orange or red rain warning raises it one level: ${LEVELS[flowLevel]} to ${LEVELS[level]}.`
      );
    }
    const warningsUncertain = !check.checked || Boolean(rawWarning && !override);
    const mayBeHigher = level !== null && level < BARRIERS && !raise && warningsUncertain;

    const barrierSets = number(row.barrier_sets);
    // A what-if that changes these columns would make the note disagree on purpose.
    if (assume.barrierSets === undefined && assume.crewOnlyIn === undefined) {
      flags.push(...checkNote(row, barrierSets));
    }

    return {
      name,
      county: text(row.county),
      river: text(row.river),
      status: level === null ? "not-checked" : "ok",
      level: level === null ? null : LEVELS[level],
      flowLevel: flowLevel === null ? null : LEVELS[flowLevel],
      mayBeHigher,
      peak,
      peakSource,
      peakDate: peakSource === "forecast" ? live.date : null,
      forecast: live,
      p95: thresholdsOk ? p95 : null,
      p99: thresholdsOk ? p99 : null,
      pctAbove99,
      warningCodes: codes,
      liveWarnings: check,
      rehearsalWarning: override,
      rehearsal,
      barrierSets: Number.isInteger(barrierSets) && barrierSets >= 0 ? barrierSets : null,
      staffOnCall: number(row.staff_on_call),
      pumps: number(row.pumps),
      sandbags: number(row.sandbags),
      notes: text(row.notes),
      latitude: number(row.Latitide),
      longitude: number(row.Longitude),
      problems,
      reasons: [...reasons, ...problems, `Level: ${level === null ? "not checked" : LEVELS[level]}${mayBeHigher ? " (may be higher)" : ""}.`],
      flags,
      crew: null,
      crewReason: null,
      flagAreaManager: false,
      actions: [],
    };
  }

  // ---------- crews: Sections 6 and 7 ----------
  // crew_only_in on a crew's base town row limits where that crew can work tonight.
  function crewCoverage(rows, planFlags) {
    const bases = CREWS.map((c) => key(c.base));
    rows.forEach((r) => {
      if (text(r.crew_only_in) && !bases.includes(key(r.town))) {
        planFlags.push(`crew_only_in on the ${townName(r.town)} row is ignored: it only works on a crew's base town row.`);
      }
    });
    return CREWS.map((c) => {
      const row = rows.find((r) => key(r.town) === key(c.base));
      const raw = row ? text(row.crew_only_in) : "";
      if (!raw) return { base: c.base, area: c.area, allowed: c.area, limited: false };
      const parts = raw.split(/[,;/]|\s+and\s+/i).map(text).filter(Boolean);
      const allowed = c.area.filter((t) => parts.some((p) => key(p) === key(t)));
      const unknown = parts.filter((p) => !c.area.some((t) => key(p) === key(t)));
      if (unknown.length) {
        const counted = allowed.length ? `Only ${list(allowed)} counted` : "No town is counted for that crew";
        planFlags.push(`crew_only_in for the ${c.base} crew lists "${list(unknown)}", which is not in its area. ${counted}. Check the sheet.`);
      }
      return { base: c.base, area: c.area, allowed, limited: true };
    });
  }

  // Every way of giving each town one of its crews without exceeding two places per crew.
  function assignments(towns) {
    const out = [];
    const picked = [];
    const load = {};
    (function step(i) {
      if (i === towns.length) return out.push([...picked]);
      for (const base of towns[i].options) {
        if ((load[base] || 0) >= PLACES_PER_CREW) continue;
        load[base] = (load[base] || 0) + 1;
        picked.push(base);
        step(i + 1);
        picked.pop();
        load[base] -= 1;
      }
    })(0);
    return out;
  }

  function distance(a, b) {
    if (!a || !b || ![a.latitude, a.longitude, b.latitude, b.longitude].every(Number.isFinite)) return 0;
    const x = (b.longitude - a.longitude) * Math.cos(((a.latitude + b.latitude) * Math.PI) / 360);
    return Math.hypot(x, b.latitude - a.latitude) * 111.2;
  }

  // Section 6 ranking: percent above the 99th (to one decimal place), then the higher peak.
  const rankValue = (t) => Math.round(t.pctAbove99 * 10) / 10 + 0; // + 0 turns -0 into 0

  function allocateCrews(towns, coverage) {
    const limitText = (c) => `the ${c.base} crew is limited to ${c.allowed.length ? list(c.allowed) : "no towns"} tonight`;
    const ranked = towns
      .filter((t) => t.level === LEVELS[BARRIERS] && t.barrierSets >= 1)
      .sort((a, b) => rankValue(b) - rankValue(a) || b.peak - a.peak);
    ranked.forEach((t, i) => {
      t.rank = i + 1;
      t.options = coverage.filter((c) => c.allowed.includes(t.name)).map((c) => c.base);
    });

    // Go down the ranking. A town is covered if it fits without removing any higher-ranked town.
    const covered = [];
    ranked.forEach((t) => {
      if (assignments([...covered, t]).length) covered.push(t);
    });

    // Where a town could have either crew: prefer more free places, then the nearer base.
    const byName = Object.fromEntries(towns.map((t) => [t.name, t]));
    const score = (a) => {
      let busy = 0;
      let km = 0;
      covered.forEach((t, i) => {
        if (t.options.length < 2) return;
        busy += a.filter((base, j) => j !== i && base === a[i]).length;
        km += distance(t, byName[a[i]]);
      });
      return [busy, km];
    };
    const options = assignments(covered);
    options.sort((a, b) => score(a)[0] - score(b)[0] || score(a)[1] - score(b)[1]);
    const chosen = options[0] || [];
    covered.forEach((t, i) => (t.crew = chosen[i]));

    covered.forEach((t) => {
      const blocked = coverage.filter((c) => c.area.includes(t.name) && !c.allowed.includes(t.name));
      const other = t.options.find((b) => b !== t.crew);
      if (blocked.length) {
        t.crewReason = `${t.crew} crew: ${list(blocked.map(limitText))}.`;
      } else if (!other) {
        t.crewReason = `${t.crew} crew covers ${t.name}.`;
      } else if (!assignments(covered.map((c) => (c === t ? { ...c, options: [other] } : c))).length) {
        t.crewReason = `${t.crew} crew: the ${other} crew's places are needed for other towns.`;
      } else {
        const load = (base) => covered.filter((c) => c !== t && c.crew === base).length;
        t.crewReason = load(t.crew) < load(other)
          ? `${t.crew} crew: either crew could take it, and this one has more free places.`
          : `${t.crew} crew: either crew could take it, and this base is nearer.`;
      }
    });

    towns.filter((t) => t.level === LEVELS[BARRIERS] && !t.crew).forEach((t) => {
      t.flagAreaManager = true;
      if (t.barrierSets === 0) {
        t.crewReason = "No barrier set available (barrier_sets is 0), so barriers cannot be erected. It takes no crew place.";
      } else if (t.barrierSets === null) {
        t.crewReason = "barrier_sets is not a usable number, so no crew is assigned. Confirm whether a barrier set is available.";
      } else if (!t.options.length) {
        const blocked = coverage.filter((c) => c.area.includes(t.name));
        t.crewReason = blocked.length
          ? `No crew can reach it tonight: ${list(blocked.map(limitText))}.`
          : "No crew's area includes this town.";
      } else {
        const holders = covered.filter((c) => t.options.includes(c.crew)).map((c) => c.name);
        t.crewReason = `No crew place left: the ${list(t.options)} crew places go to higher-ranked towns (${list(holders)}).`;
      }
    });

    return coverage.map((c) => ({
      ...c,
      places: PLACES_PER_CREW,
      assigned: covered.filter((t) => t.crew === c.base).map((t) => t.name),
    }));
  }

  function actionsFor(t) {
    const count = (v) => (Number.isFinite(v) ? v : "number not recorded");
    const standby = [
      `Confirm staff on call (${count(t.staffOnCall)})`,
      `Check pumps (${count(t.pumps)})`,
      `Stage sandbags (${count(t.sandbags)})`,
    ];
    if (t.level === null) return ["Level not worked out: the Duty Officer must check this town."];
    if (t.level === "Normal") return ["No action required by the Flood Plan."];
    if (t.level === "Standby") return standby;
    return t.crew
      ? [`${t.crew} crew erects barriers before 18:00`, ...standby]
      : [...standby, "Flag to the Area Manager"];
  }

  // ---------- what-if input ----------
  // { "Clonmel": 150 } or { "Bandon": { flow: 50, warning: "red", barrierSets: 1 },
  //   "Mallow": { crewOnlyIn: "any" } }
  function readWhatIf(whatIf, rows) {
    const assumed = {};
    Object.entries(whatIf).forEach(([town, change]) => {
      const k = key(town);
      if (!rows.some((r) => key(r.town) === k)) throw new Error(`Unknown town in what-if: ${town}`);
      const c = typeof change === "number" ? { flow: change } : { ...change };
      if (c.flow !== undefined && !isFlow(c.flow)) throw new Error(`What-if flow for ${town} must be a number of 0 or more`);
      if (c.warning !== undefined && !["none", "yellow", "orange", "red"].includes(c.warning)) {
        throw new Error("What-if warning must be none, yellow, orange or red");
      }
      if (c.barrierSets !== undefined && !(Number.isInteger(c.barrierSets) && c.barrierSets >= 0)) {
        throw new Error("What-if barrier sets must be a whole number of 0 or more");
      }
      if (c.crewOnlyIn !== undefined) {
        if (!CREWS.some((x) => key(x.base) === k)) throw new Error(`No crew is based at ${town}`);
        if (typeof c.crewOnlyIn !== "string") throw new Error("What-if crew limit must be text");
      }
      if (!["flow", "warning", "barrierSets", "crewOnlyIn"].some((f) => c[f] !== undefined)) {
        throw new Error(`What-if for ${town} changes nothing`);
      }
      assumed[k] = c;
    });
    return assumed;
  }

  // ---------- tonight's plan ----------
  // whatIf changes are applied to a copy: the sheet is never touched.
  function buildPlan({ rows: sheetRows, thresholds, forecasts, feed, now = new Date(), whatIf = {}, history = null }) {
    const flags = [];
    const assumed = readWhatIf(whatIf, sheetRows);
    const rows = sheetRows.map((r) => {
      const c = assumed[key(r.town)];
      if (!c) return r;
      const copy = { ...r };
      if (c.barrierSets !== undefined) copy.barrier_sets = String(c.barrierSets);
      if (c.crewOnlyIn !== undefined) copy.crew_only_in = /^any$/i.test(c.crewOnlyIn.trim()) ? "" : c.crewOnlyIn;
      return copy;
    });

    Object.values(TOWN_NAMES).forEach((name) => {
      const n = rows.filter((r) => key(r.town) === key(name)).length;
      if (n !== 1) flags.push(n ? `${name} appears ${n} times in the sheet.` : `${name} is missing from the sheet.`);
    });

    const towns = rows.map((r) => {
      const k = key(r.town);
      return assessTown(r, thresholds[k], forecasts ? forecasts[k] : null, feed, now, assumed[k]);
    });
    const crews = allocateCrews(towns, crewCoverage(rows, flags));
    towns.forEach((t) => (t.actions = actionsFor(t)));

    // Do the sheet thresholds still match the saved ten-year history?
    if (history) {
      towns.forEach((t) => {
        const series = history[key(t.name)];
        if (!series || t.p99 === null) return;
        [["95th", t.p95, 0.95], ["99th", t.p99, 0.99]].forEach(([label, used, p]) => {
          const calculated = percentileSorted(sortedValues(series), p);
          if (Math.abs(calculated - used) > 0.0051) {
            t.flags.push(`The sheet's ${label} percentile (${flow(used)}) differs from the value calculated from the saved history (${flow(calculated)}). The sheet value is used.`);
          }
        });
      });
    }

    const names = (f) => towns.filter(f).map((t) => t.name);
    const hypothetical = Object.keys(assumed).length > 0;
    if (hypothetical) flags.unshift("What-if scenario, not tonight's plan. The sheet has not been changed.");
    const rehearsing = names((t) => t.rehearsal.length);
    if (rehearsing.length) flags.push(`Uses rehearsal values from the sheet for ${list(rehearsing)}.`);
    const unchecked = names((t) => t.level === null);
    if (unchecked.length) flags.push(`Not checked: ${list(unchecked)}. The crew plan may change once checked.`);
    const higher = names((t) => t.mayBeHigher);
    if (higher.length) flags.push(`Warnings could not be fully checked for ${list(higher)}: levels may be higher, and the crew plan may change.`);

    return {
      date: todayInIreland(now),
      decideBy: "16:00",
      barriersBy: "18:00",
      hypothetical,
      complete: !unchecked.length && !higher.length,
      towns,
      crews,
      areaManager: names((t) => t.flagAreaManager),
      flags,
    };
  }

  // What changes between tonight's plan and a what-if.
  function compare(base, scenario) {
    return scenario.towns.flatMap((after) => {
      const before = base.towns.find((t) => t.name === after.name);
      if (before.level === after.level && before.crew === after.crew) return [];
      return [{ town: after.name, levelBefore: before.level, levelAfter: after.level, crewBefore: before.crew, crewAfter: after.crew }];
    });
  }

  // ---------- Section 8: which town to study first ----------
  function studyRanking(history, thresholds) {
    const results = Object.values(TOWN_NAMES).map((town) => {
      const series = history && history[key(town)];
      const p99 = thresholds[key(town)] ? number(thresholds[key(town)].p99) : null;
      if (!series || !isFlow(p99) || p99 <= 0) return { town, counted: false, reason: "History or threshold missing" };

      const winters = [];
      for (let year = FIRST_WINTER; year <= LAST_WINTER; year++) {
        winters.push({ year, winter: `${year}/${String(year + 1).slice(2)}`, events: 0, days: 0, present: 0 });
      }
      let highDaysOutsideCount = 0;
      let inside = null; // the winter of the high-flow run we are in, if any
      for (const d of sortedDates(series)) {
        const high = series[d] >= p99;
        const month = Number(d.slice(5, 7));
        const year = month >= 10 ? Number(d.slice(0, 4)) : month <= 3 ? Number(d.slice(0, 4)) - 1 : null;
        const w = year === null ? undefined : winters[year - FIRST_WINTER];
        if (!w) {
          if (high) highDaysOutsideCount++;
          inside = null;
          continue;
        }
        if (isFlow(series[d])) w.present++;
        if (high) {
          w.days++;
          if (inside !== w) w.events++;
        }
        inside = high ? w : null;
      }
      // A winter with any day missing cannot be counted honestly.
      const gap = winters.find((w) => w.present !== (Date.UTC(w.year + 1, 3, 1) - Date.UTC(w.year, 9, 1)) / 86400000);
      if (gap) return { town, counted: false, reason: `Flow history is incomplete for winter ${gap.winter}` };
      const sum = (a, f) => a.reduce((n, w) => n + w[f], 0);
      const firstFour = sum(winters.slice(0, 4), "events");
      const lastFour = sum(winters.slice(-4), "events");
      return {
        town,
        counted: true,
        p99,
        winters,
        events: sum(winters, "events"),
        days: sum(winters, "days"),
        firstFour,
        lastFour,
        trend: lastFour > firstFour ? "more" : lastFour < firstFour ? "fewer" : "the same number",
        highDaysOutsideCount,
      };
    });

    const done = results.filter((r) => r.counted).sort((a, b) => b.events - a.events || a.town.localeCompare(b.town));
    const missing = results.filter((r) => !r.counted);
    const top = done.length ? done.filter((r) => r.events === done[0].events) : [];
    // Each town is measured against its own threshold, so high-flow days are similar everywhere.
    // The wording follows the figures, in case a threshold in the sheet is changed.
    const highDays = done.map((r) => r.days + r.highDaysOutsideCount);
    const fewest = Math.min(...highDays);
    const most = Math.max(...highDays);
    const relative = !done.length ? [] : [
      most - fewest <= 5
        ? `It cannot show which town floods worst. Each town is measured against its own threshold, so all have about the same number of high-flow days over the ten saved years (${fewest} to ${most}).`
        : `It cannot show which town floods worst. Each town is measured against its own threshold: over the ten saved years they have ${fewest} to ${most} days at or above it.`,
    ];
    return {
      complete: !missing.length,
      ranking: done,
      missing,
      first: top.map((r) => r.town), // more than one name means a tie, which the plan does not break
      limits: [
        "This shows which town to study first. It does not show that any town needs a wall.",
        ...relative,
        "It does not show damage or cost.",
        "It does not show how long each event lasted: one day counts the same as many.",
        "It ignores defences already in place or planned.",
        "It uses modelled river flow, not gauge measurements.",
        ...done
          .filter((r) => r.events === 0 && r.highDaysOutsideCount > 0)
          .map((r) => `${r.town} has no counted events, but ${r.highDaysOutsideCount} days at or above its threshold fall outside the counted winters.`),
      ],
    };
  }

  const api = { ACCURACY, LEVELS, CREWS, COUNTY_CODES, key, townName, number, percentile, prepareHistory, todayInIreland, addDays, buildPlan, compare, studyRanking };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.RiverwatchRules = api;
})(typeof window !== "undefined" ? window : globalThis);
