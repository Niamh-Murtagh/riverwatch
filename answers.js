// Built-in answers, taken straight from the rules. Used when the AI chat is not
// connected or fails. It answers a fixed set of questions and says so when it cannot.
// Works in the browser (window.RiverwatchAnswers) and in Node (require).
(function (root) {
  const inNode = typeof module !== "undefined" && module.exports;
  const Rules = inNode ? require("./rules.js") : root.RiverwatchRules;
  const Gauges = inNode ? require("./gauges.js") : root.RiverwatchGauges;
  const OUT_OF_SCOPE =
    "River Watch can't answer that. Coastal and tidal flooding, road closures, insurance and anything about an individual home or property are outside the Flood Plan.\nPlease contact the council's area office. If anyone is in immediate danger, call 112 or 999.";
  const CANNOT =
    "I can't answer that from River Watch's data.\nI can answer: tonight's plan, why a town is at its level, where the crews go, rain warnings, \"what if\" questions about a town, and which town to study first.";

  // Longer names first, so "Enniscorthy" is not read as "Ennis".
  const TOWNS = [
    ["Carrick-on-Shannon", /\bcarrick(\W*on\W*shannon)?\b/i], ["Enniscorthy", /\benniscorthy\b/i],
    ["Ennis", /\bennis\b/i], ["Athlone", /\bathlone\b/i], ["Bandon", /\bbandon\b/i],
    ["Clonmel", /\bclonmel\b/i], ["Fermoy", /\bfermoy\b/i], ["Mallow", /\bmallow\b/i],
  ];
  const RIVERS = {
    suir: ["Clonmel"], blackwater: ["Fermoy", "Mallow"], slaney: ["Enniscorthy"],
    fergus: ["Ennis"], shannon: ["Athlone", "Carrick-on-Shannon"],
  };

  const townsIn = (q) => TOWNS.filter(([, re]) => re.test(q)).map(([name]) => name);
  const joinNames = (a) => (a.length < 2 ? a.join("") : a.slice(0, -1).join(", ") + " and " + a[a.length - 1]);
  const bullet = (lines) => lines.map((l) => `- ${l}`).join("\n");

  // The flow figure in a question, ignoring units such as m3/s and "95th".
  function flowIn(q) {
    const cleaned = q
      .replace(/m\s*(³|\^?3)\s*(\/|per)?\s*s(ec(ond)?)?|cumecs?|met(re|er)s?\s+cubed(\s+(per|a)\s+second)?|cubic\s+met(re|er)s?(\s+(per|a)\s+second)?/gi, " ")
      .replace(/\d+(\.\d+)?\s*(th|st|nd|rd|%|percent)/gi, " ")
      .replace(/(\d),(\d{3})/g, "$1$2");
    const numbers = cleaned.match(/\d+(\.\d+)?/g);
    return numbers && numbers.length === 1 ? Number(numbers[0]) : null;
  }

  const rehearsalNote = (towns) => {
    const names = towns.filter((t) => t.rehearsal.length).map((t) => t.name);
    return names.length ? `\n\nThis uses rehearsal values from the sheet (${joinNames(names)}).` : "";
  };

  // The live gauges are mentioned only when a river is high, or when one could not be read.
  // They never change a level.
  function townGauge(name, level, gauges) {
    const t = gauges && gauges.towns[name];
    const worth = t ? t.gauges.filter((g) => g.status !== "below") : [];
    if (!worth.length) return "";
    const lines = bullet(worth.map((g) => g.text));
    const lead = level === "Barriers" ? "Right now" : "HOWEVER, right now";
    return Gauges.isHigh(t) ? `\n\n${lead} the river is ${Gauges.label(t.status)}:\n${lines}` : `\n\n${lines}`;
  }

  function planGauges(plan, gauges) {
    if (!gauges) return "The live river gauges could not be checked.";
    const parts = [];
    if (gauges.high.length) parts.push(`HOWEVER, these are forecast flows. Right now at the gauges:\n${bullet(Gauges.howevers(gauges, plan.towns))}`);
    if (gauges.unchecked.length) parts.push(`River gauges NOT checked: ${joinNames(gauges.unchecked)}.`);
    const partly = Object.values(gauges.towns).filter((t) => t.partlyChecked).map((t) => t.town);
    if (partly.length) parts.push(`Only partly checked, a gauge did not report: ${joinNames(partly)}.`);
    return parts.join("\n\n");
  }

  function townAnswer(t, gauges) {
    const lines = [...t.reasons];
    if (t.crewReason) lines.push(t.crewReason);
    const flags = t.flags.length ? `\n\nPlease check:\n${bullet(t.flags)}` : "";
    return `${t.name} is ${t.level ? `at ${t.level}` : "not checked"}${t.mayBeHigher ? " (may be higher)" : ""}.\n${bullet(lines)}${townGauge(t.name, t.level, gauges)}\n\nWhat to do:\n${bullet(t.actions)}${flags}`;
  }

  function planAnswer(plan, gauges) {
    const at = (level) => plan.towns.filter((t) => t.level === level);
    const barriers = at("Barriers").map((t) => `${t.name}: ${t.crew ? `${t.crew} crew` : "NO CREW, flag to Area Manager"}${t.mayBeHigher ? " (may be higher)" : ""}`);
    const names = (list) => (list.length ? joinNames(list.map((t) => t.name + (t.mayBeHigher ? " (may be higher)" : ""))) : "none");
    const parts = [`Tonight's plan for ${plan.date}`];
    parts.push(barriers.length ? `Barriers:\n${bullet(barriers)}` : "Barriers: none");
    parts.push(`Standby: ${names(at("Standby"))}`);
    parts.push(`Normal: ${names(at("Normal"))}`);
    if (at(null).length) parts.push(`NOT CHECKED: ${names(at(null))}`);
    const rivers = planGauges(plan, gauges);
    if (rivers) parts.push(rivers);
    if (plan.flags.length) parts.push(`Note:\n${bullet(plan.flags)}`);
    parts.push(`This is a recommendation. The Duty Officer decides by ${plan.decideBy}.`);
    return parts.join("\n\n");
  }

  function crewAnswer(plan) {
    const crews = plan.crews.map((c) => {
      const towns = c.assigned.length ? joinNames(c.assigned) : "no barrier job";
      const limit = c.limited ? ` (limited to ${c.allowed.length ? joinNames(c.allowed) : "no towns"} tonight)` : "";
      return `${c.base} crew: ${towns}${limit}`;
    });
    const without = plan.towns.filter((t) => t.flagAreaManager).map((t) => `${t.name}: ${t.crewReason}`);
    return `Where the crews go:\n${bullet(crews)}${without.length ? `\n\nFlag to the Area Manager:\n${bullet(without)}` : ""}${rehearsalNote(plan.towns)}`;
  }

  function studyAnswer(study) {
    if (!study || !study.ranking.length) return "The study count could not be worked out, because the saved history or thresholds could not be read.";
    const rows = study.ranking.filter((r) => study.first.includes(r.town));
    const head = study.first.length > 1
      ? `Tie: ${joinNames(study.first)} have the most high-flow events. The plan does not say how to break a tie.`
      : `${study.first[0]} should be first in line for a flood-defence study.`;
    const detail = rows.map((r) => `${r.town}: ${r.events} events in the winters 2016/17 to 2024/25. Last four winters ${r.lastFour}, first four ${r.firstFour}: ${r.trend} lately.`);
    const gap = study.complete ? "" : `\n\nWarning: ${joinNames(study.missing.map((m) => m.town))} could not be counted, so this answer may be wrong.`;
    return `${head}\n${bullet(detail)}\n\nWhat the count cannot tell you:\n${bullet(study.limits)}${gap}`;
  }

  function warningAnswer(plan) {
    const unchecked = plan.towns.filter((t) => !t.liveWarnings.checked);
    if (unchecked.length) return "Rain warnings could not be checked, so levels may be higher. Check Met Éireann directly.";
    const lines = plan.towns.flatMap((t) => [
      ...t.liveWarnings.warnings.map((w) => `${t.name}: ${w.level} rain warning, "${w.headline}" (${w.onset} to ${w.expiry})`),
      ...(t.rehearsalWarning ? [`${t.name}: ${t.rehearsalWarning} warning (rehearsal value from the sheet)`] : []),
    ]);
    return lines.length ? `Rain warnings affecting the towns:\n${bullet(lines)}` : "No rain warning for any of the eight towns in the next 48 hours (Met Éireann feed).";
  }

  function whatIfAnswer(q, named, context) {
    const rivers = Object.keys(RIVERS).filter((r) => new RegExp(`\\b${r}\\b`, "i").test(q));
    let towns = named;
    if (!towns.length && rivers.length === 1) towns = RIVERS[rivers[0]];
    if (!towns.length) return "Tell me which town you mean, for example: \"What if the Suir at Clonmel reaches 150?\"";
    if (towns.length > 1) return `Which town do you mean: ${joinNames(towns)}? Ask about one at a time.`;
    const town = towns[0];

    const change = {};
    const colour = q.match(/\b(yellow|orange|red)\b/i);
    if (/\bno (rain )?warning|warning (is )?(lifted|removed|cancelled)/i.test(q)) change.warning = "none";
    else if (colour && /warning/i.test(q)) change.warning = colour[1].toLowerCase();
    if (/barrier set/i.test(q) && /back|return|available|arrive|gets?\b/i.test(q)) change.barrierSets = 1;
    else if (/\b(no|without) (a )?barrier set/i.test(q)) change.barrierSets = 0;
    if (/(van|crew)/i.test(q) && /fixed|repaired|back|anywhere|whole area/i.test(q)) change.crewOnlyIn = "any";
    const value = flowIn(q);
    if (value !== null && change.barrierSets === undefined) change.flow = value;
    if (!Object.keys(change).length) {
      return "I couldn't work out what to change. Give one flow figure (modelled m³/s), a warning colour, a returned barrier set, or a repaired crew van.";
    }

    let scenario;
    try {
      scenario = context.runWhatIf({ [town]: change });
    } catch (error) {
      return `I couldn't run that: ${error.message}.`;
    }
    const after = scenario.towns.find((t) => t.name === town);
    const changes = context.compare(context.plan, scenario).map((c) =>
      `${c.town}: ${c.levelBefore || "not checked"} to ${c.levelAfter || "not checked"}, crew ${c.crewBefore || "none"} to ${c.crewAfter || "none"}`);
    return `WHAT-IF (hypothetical, the sheet is unchanged)\n${townAnswer(after)}\n\nWhat changes from tonight:\n${changes.length ? bullet(changes) : "- No level or crew changes."}${rehearsalNote(scenario.towns)}`;
  }

  // context: { plan, study, gauges, runWhatIf(changes), compare(before, after) }
  function answer(question, context) {
    const q = String(question || "").trim();
    const named = townsIn(q);
    const { plan, study, gauges } = context;
    // Answers about levels always carry the accuracy caution.
    const about = ["plan", "town", "crews", "what-if", "limit", "warnings"];
    const reply = (kind, text) => ({ kind, text: about.includes(kind) ? `${text}\n\nCaution: ${Rules.ACCURACY.caution}` : text });

    if (/\b(house|home|property|flat|apartment|basement|garden|farm|premises)\b|insur|\broads?\b|traffic|coast|\btid(e|es|al)\b|\bsea\b/i.test(q)) {
      return reply("out-of-scope", OUT_OF_SCOPE);
    }
    if (/\bwhat(\s+would\s+happen)?\s+if\b|\bsuppose\b|^\s*if\b|\bwhat happens (if|when)\b/i.test(q)) {
      return reply("what-if", whatIfAnswer(q, named, context));
    }
    if (/accura|reliab|\btrust|how (do|can|would) (we|you|i) know|(is|are) (it|this|these|you) (right|correct)|mean(s)? safe/i.test(q)) {
      return reply("accuracy", `${Rules.ACCURACY.caution}\n\n${bullet(Rules.ACCURACY.details)}`);
    }
    if (/\bstud(y|ies|ied)\b|\bwall\b|defen[cs]e|first in line|high.?flow events?|most events/i.test(q)) {
      return reply("study", studyAnswer(study));
    }
    if (/\bwill\b.*\bflood|going to flood|\bpredict/i.test(q)) {
      const detail = named.map((n) => townAnswer(plan.towns.find((t) => t.name === n), gauges)).join("\n\n");
      return reply("limit", `River Watch can't predict whether flooding will happen.${detail ? ` This is what the Flood Plan says for tonight.\n\n${detail}` : " It can show tonight's level for each town."}`);
    }
    if (/\bcrews?\b/i.test(q) && !/\bwhy\b/i.test(q)) return reply("crews", crewAnswer(plan));
    if (/warning/i.test(q) && !named.length) return reply("warnings", warningAnswer(plan));
    if (named.length) {
      return reply("town", named.map((n) => townAnswer(plan.towns.find((t) => t.name === n), gauges)).join("\n\n") + rehearsalNote(plan.towns.filter((t) => named.includes(t.name))));
    }
    if (/tonight|\bplan\b|summary|\blevels?\b|standby|barriers|\bnormal\b|status|area manager/i.test(q)) {
      return reply("plan", planAnswer(plan, gauges));
    }
    return reply("unknown", CANNOT);
  }

  const api = { answer, planAnswer, OUT_OF_SCOPE };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.RiverwatchAnswers = api;
})(typeof window !== "undefined" ? window : globalThis);
