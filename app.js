// River Watch page: reads the data, shows tonight's plan and its working, and runs the chat.
// All sheet and feed text is added with textContent, never as HTML.
(() => {
  "use strict";
  const config = window.RIVERWATCH_CONFIG || {};
  const Rules = window.RiverwatchRules;
  const Data = window.RiverwatchData;
  const Answers = window.RiverwatchAnswers;
  const workerUrl = String(config.workerUrl || "").replace(/\/+$/, "");
  const AUTO_REFRESH_MS = 5 * 60 * 1000;

  const $ = (id) => document.getElementById(id);
  let state = null; // { input, plan, study, levels, readAt }
  let loading = null;
  const history = [];

  function el(tag, attributes = {}, ...children) {
    const node = document.createElement(tag);
    Object.entries(attributes).forEach(([name, value]) => {
      if (value === false || value === null || value === undefined) return;
      if (name === "class") node.className = value;
      else node.setAttribute(name, value);
    });
    children.flat().forEach((c) => {
      if (c === null || c === undefined || c === false) return;
      node.append(c instanceof Node ? c : document.createTextNode(String(c)));
    });
    return node;
  }
  const items = (lines) => el("ul", {}, lines.map((l) => el("li", {}, l)));
  const flow = (v) => (typeof v === "number" ? v.toFixed(2) : "not known");
  const clock = (d) => d.toLocaleTimeString("en-IE", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Dublin" });
  const irishTime = (iso) => {
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? String(iso || "not given") : d.toLocaleString("en-IE", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Dublin" });
  };
  const levelClass = (t) => t.level || "Unknown";

  // ---------- loading ----------
  async function loadWaterLevels(rows) {
    if (!workerUrl) return null;
    const stations = rows.map((r) => String(r.station || "").trim()).filter((s) => /^\d{5}$/.test(s));
    try {
      const response = await fetch(`${workerUrl}/levels?stations=${stations.join(",")}`, { signal: AbortSignal.timeout(15000) });
      return response.ok ? (await response.json()).readings : null;
    } catch {
      return null;
    }
  }

  function refresh() {
    if (loading) return loading;
    $("refresh").disabled = true;
    loading = (async () => {
      try {
        const input = await Data.loadAll();
        const plan = Rules.buildPlan(input);
        const study = input.history ? Rules.studyRanking(input.history, input.thresholds) : null;
        state = { input, plan, study, levels: state && state.levels, readAt: new Date() };
        render();
        loadWaterLevels(input.rows).then((levels) => {
          state.levels = levels;
          renderTowns();
        });
      } catch (error) {
        console.error(error);
        state = null;
        showFailure(error);
      } finally {
        $("refresh").disabled = false;
        loading = null;
      }
    })();
    return loading;
  }

  // ---------- drawing ----------
  function showFailure(error) {
    $("status").replaceChildren(el("li", { class: "bad" }, "Sheet could not be read"));
    $("banners").replaceChildren(el("div", { class: "banner error", role: "alert" },
      `No advice is shown because the sheet could not be read (${error.message}). Check the sheet and your connection, then press Refresh.`));
    ["summary", "crews", "manager", "towns", "study", "warnings"].forEach((id) => $(id).replaceChildren());
  }

  function renderStatus() {
    const { input, readAt } = state;
    const chip = (ok, good, bad) => el("li", { class: ok ? null : "bad" }, ok ? `✓ ${good}` : `✗ ${bad}`);
    $("status").replaceChildren(
      chip(true, "Sheet read", ""),
      chip(Object.keys(input.forecasts).length > 0, "River forecast read", "River forecast not read"),
      chip(Array.isArray(input.feed), "Warnings read", "Warnings not read"),
      chip(Boolean(input.history), "10-year history read", "History not read"),
      el("li", {}, `Data read at ${clock(readAt)}`),
    );
  }

  function renderBanners() {
    const { plan } = state;
    const kind = (flag) => (/rehearsal/i.test(flag) ? "rehearsal" : "check");
    $("banners").replaceChildren(...plan.flags.map((f) => el("div", { class: `banner ${kind(f)}` }, f)));
  }

  function renderSummary() {
    const { plan } = state;
    const tile = (level, label, css) => {
      const towns = plan.towns.filter((t) => t.level === level);
      return el("div", { class: `tile ${css}` },
        el("b", {}, towns.length), el("span", {}, label),
        el("small", {}, towns.map((t) => t.name + (t.mayBeHigher ? " (may be higher)" : "")).join(", ") || "No towns"));
    };
    const tiles = [tile("Barriers", "Barriers", "Barriers"), tile("Standby", "Standby", "Standby"), tile("Normal", "Normal", "Normal")];
    if (plan.towns.some((t) => t.level === null)) tiles.push(tile(null, "Not checked", "Unknown"));
    $("summary").replaceChildren(...tiles);
  }

  function renderCrews() {
    const { plan } = state;
    $("crews").replaceChildren(...plan.crews.map((c) =>
      el("div", { class: `crew${c.assigned.length ? " busy" : ""}` },
        el("h4", {}, `🚚 ${c.base} crew`),
        el("p", { class: "jobs" }, c.assigned.length ? `Barriers at ${c.assigned.join(" and ")}` : "No barrier job tonight"),
        el("small", {}, `Covers ${c.area.join(", ")} · ${c.assigned.length} of ${c.places} places used`),
        c.limited ? el("small", { class: "flag" }, `Limited tonight to ${c.allowed.join(", ") || "no towns"}`) : null)));

    const flagged = plan.towns.filter((t) => t.flagAreaManager);
    $("manager").replaceChildren(...(flagged.length ? [el("div", { class: "manager" },
      el("h4", {}, "Flag to the Area Manager"),
      items(flagged.map((t) => `${t.name}: ${t.crewReason}`)))] : []));
  }

  function waterLevel(t) {
    const row = state.input.rows.find((r) => Rules.townName(r.town) === t.name);
    const station = row ? String(row.station || "").trim() : "";
    if (!/^\d{5}$/.test(station)) return null;
    const reading = state.levels && state.levels[station];
    const link = el("a", { href: `https://waterlevel.ie/00000${station}/0001/`, target: "_blank", rel: "noopener" }, `OPW gauge ${station}`);
    return el("p", {}, "Gauge water level (information only): ",
      reading ? `${reading.level} m at ${reading.time} UTC, ` : workerUrl ? "not available just now, " : "not connected yet, see ",
      link);
  }

  function townCard(t) {
    const numbers = t.peak === null
      ? el("p", { class: "numbers" }, "Peak flow not known")
      : el("p", { class: "numbers" },
        t.peakSource === "rehearsal" ? "Rehearsal peak " : "Forecast peak ",
        el("b", {}, `${flow(t.peak)} m³/s`),
        el("span", {}, ` (${t.peakSource === "rehearsal" ? "from the sheet" : "modelled"}) · Standby from ${flow(t.p95)} · Barriers from ${flow(t.p99)}`));
    const alternative = t.forecast && t.forecast.highestAlternative;
    return el("article", { class: `town is-${levelClass(t)}`, "data-town": t.name },
      el("div", { class: "town-head" },
        el("h4", {}, t.name, el("small", {}, `River ${t.river}`), t.rehearsal.length ? el("span", { class: "tag" }, "REHEARSAL VALUE") : null),
        el("span", { class: `badge ${levelClass(t)}` }, (t.level || "Not checked") + (t.mayBeHigher ? " · may be higher" : ""))),
      numbers,
      t.level === "Barriers" ? el("p", { class: "crew-line" }, t.crew ? `🚚 ${t.crew} crew` : "No crew: flagged to the Area Manager") : null,
      t.level === "Normal" ? el("p", {}, t.actions[0]) : items(t.actions),
      t.flags.map((f) => el("p", { class: "flag" }, `⚠ ${f}`)),
      el("details", {},
        el("summary", {}, "Why this level?"),
        items([...t.reasons, ...(t.crewReason ? [t.crewReason] : [])]),
        el("div", { class: "info" },
          t.notes ? el("p", {}, `Sheet note: “${t.notes}”`) : null,
          el("p", {}, `Counties checked for warnings: ${t.warningCodes.join(", ")}`),
          t.forecast ? el("p", {}, `Forecast by day: ${t.forecast.days.map((d) => `${d.date} ${flow(d.flow)}`).join(" · ")}`) : null,
          typeof alternative === "number" ? el("p", {}, `Highest alternative forecast run (information only): ${flow(alternative)} m³/s`) : null,
          waterLevel(t))));
  }

  function renderTowns() {
    if (!state) return;
    const open = new Set([...document.querySelectorAll(".town details[open]")].map((d) => d.closest(".town").dataset.town));
    const order = { Barriers: 0, Unknown: 1, Standby: 2, Normal: 3 };
    const towns = [...state.plan.towns].sort((a, b) => order[levelClass(a)] - order[levelClass(b)] || (a.rank || 99) - (b.rank || 99));
    $("towns").replaceChildren(...towns.map((t) => {
      const card = townCard(t);
      if (open.has(t.name)) card.querySelector("details").open = true;
      return card;
    }));
  }

  function renderStudy() {
    const { study } = state;
    if (!study || !study.ranking.length) {
      $("study").replaceChildren(el("p", { class: "flag" }, "The study count cannot be shown: the saved history or thresholds could not be read."));
      return;
    }
    const head = study.first.length > 1 ? `Tie: ${study.first.join(" and ")}` : `Study first: ${study.first[0]}`;
    const table = el("table", {},
      el("thead", {}, el("tr", {},
        el("th", { scope: "col" }, "Town"), el("th", { scope: "col", class: "num" }, "High-flow events"),
        el("th", { scope: "col", class: "num" }, "First four winters"), el("th", { scope: "col", class: "num" }, "Last four winters"),
        el("th", { scope: "col" }, "Lately"))),
      el("tbody", {}, study.ranking.map((r) => el("tr", { class: study.first.includes(r.town) ? "first" : null },
        el("td", {}, r.town), el("td", { class: "num" }, r.events), el("td", { class: "num" }, r.firstFour),
        el("td", { class: "num" }, r.lastFour), el("td", {}, r.trend === "the same number" ? "same" : r.trend)))));
    $("study").replaceChildren(
      el("p", { class: "headline" }, head),
      el("p", {}, "An event is a run of days in a row at or above the town's 99th percentile, between 1 October and 31 March, winters 2016/17 to 2024/25."),
      study.complete ? "" : el("p", { class: "flag" }, `Not counted: ${study.missing.map((m) => m.town).join(", ")}. The ranking may be wrong.`),
      el("div", { class: "table-scroll" }, table),
      el("h3", {}, "What this count cannot tell you"),
      items(study.limits));
  }

  function renderWarnings() {
    const { plan, input, readAt } = state;
    if (!Array.isArray(input.feed)) {
      $("warnings").replaceChildren(el("p", { class: "flag" }, "Met Éireann's warning feed could not be read. This is not an all-clear."));
      return;
    }
    const countyNames = Object.fromEntries(Object.entries(Rules.COUNTY_CODES).map(([n, c]) => [c, n[0].toUpperCase() + n.slice(1)]));
    const found = new Map();
    plan.towns.forEach((t) => t.liveWarnings.warnings.forEach((w) => {
      const id = `${w.headline}|${w.onset}|${w.level}`;
      if (!found.has(id)) found.set(id, { ...w, towns: [], counties: new Set() });
      found.get(id).towns.push(t.name);
      w.matchedCodes.forEach((c) => found.get(id).counties.add(countyNames[c] || c));
    }));
    const cards = [...found.values()].map((w) => el("div", { class: `warning ${w.level}` },
      el("h3", {}, w.headline),
      el("p", {}, w.description),
      el("p", {}, `Level: ${w.level} · Issued ${irishTime(w.issued)} · From ${irishTime(w.onset)} to ${irishTime(w.expiry)} (Irish time)`),
      el("p", {}, `Counties matched: ${[...w.counties].join(", ")} · Towns: ${w.towns.join(", ")}`)));
    const unknown = plan.towns.filter((t) => !t.liveWarnings.checked);
    $("warnings").replaceChildren(
      ...(unknown.length ? [el("p", { class: "flag" }, `Warnings could not be fully checked for ${unknown.map((t) => t.name).join(", ")}.`)] : []),
      ...(cards.length || unknown.length ? cards : [el("p", {}, "No Met Éireann rain warning for any of the eight towns' counties in the next 48 hours.")]),
      el("p", {}, `Feed read at ${clock(readAt)}.`));
  }

  function render() {
    renderStatus();
    renderBanners();
    renderSummary();
    renderCrews();
    renderTowns();
    renderStudy();
    renderWarnings();
  }

  // ---------- decision record ----------
  function decisionRecord() {
    const { plan, readAt } = state;
    const lines = [`River Watch recommendation for ${plan.date} (data read at ${clock(readAt)})`, ""];
    plan.towns.forEach((t) => lines.push(`${t.name}: ${t.level || "NOT CHECKED"}${t.mayBeHigher ? " (may be higher)" : ""}` +
      `${t.peak === null ? "" : `, peak ${flow(t.peak)} m³/s ${t.peakSource}`}` +
      `${t.level === "Barriers" ? `, ${t.crew ? `${t.crew} crew` : "no crew, flag to Area Manager"}` : ""}`));
    if (plan.flags.length) lines.push("", "Notes:", ...plan.flags.map((f) => `- ${f}`));
    lines.push("", `Caution: ${Rules.ACCURACY.caution}`);
    lines.push("", "Duty Officer decision:", "Reason:", "Name and time:");
    return lines.join("\n");
  }

  // ---------- chat ----------
  function addMessage(role, text, source, tags = [], caution = "") {
    const node = el("div", { class: `msg ${role}` },
      source ? el("span", { class: "source" }, source) : null, text,
      tags.length ? el("div", {}, tags.map((t) => el("span", { class: "tag" }, t))) : null,
      caution ? el("div", { class: "caution" }, `⚠ ${caution}`) : null);
    $("log").append(node);
    // Show the start of a long answer rather than its end.
    $("log").scrollTop = role === "bot" ? node.offsetTop - $("log").offsetTop : $("log").scrollHeight;
    return node;
  }

  function rulesAnswer(question) {
    return Answers.answer(question, {
      plan: state.plan,
      study: state.study,
      runWhatIf: (whatIf) => Rules.buildPlan({ ...state.input, whatIf }),
      compare: Rules.compare,
    }).text;
  }

  async function aiAnswer(question) {
    const response = await fetch(`${workerUrl}/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ question, history: history.slice(-6) }),
      signal: AbortSignal.timeout(90000),
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok || !body.answer) throw new Error(body.error || `chat service error ${response.status}`);
    return body;
  }

  async function ask(question) {
    $("send").disabled = true;
    $("chips").classList.add("compact");
    addMessage("user", question);
    const waiting = addMessage("bot", "Reading the latest data…");
    try {
      await refresh(); // each question uses the sheet as it is now
      if (!state) throw new Error("no data");
      let failure = "";
      if (workerUrl) {
        waiting.textContent = "Thinking…";
        try {
          const reply = await aiAnswer(question);
          const tags = [];
          if (reply.usedWhatIf) tags.push("WHAT-IF: hypothetical");
          if (reply.complete === false) tags.push("SOME DATA NOT CHECKED");
          if (reply.rehearsalTowns && reply.rehearsalTowns.length) tags.push(`REHEARSAL VALUES: ${reply.rehearsalTowns.join(", ")}`);
          waiting.remove();
          // The caution is added by the page, so it does not depend on the AI's wording.
          addMessage("bot", reply.answer, `AI answer (Claude) · data read ${clock(new Date(reply.asOf))}`, tags, Rules.ACCURACY.caution);
          history.push({ role: "user", content: question }, { role: "assistant", content: reply.answer.slice(0, 2000) });
          return;
        } catch (error) {
          const unreachable = error instanceof TypeError || error.name === "TimeoutError";
          failure = `The AI chat is unavailable (${unreachable ? "it could not be reached" : error.message}). `;
        }
      }
      waiting.remove();
      addMessage("bot", rulesAnswer(question), `${failure}Rules answer · data read ${clock(state.readAt)}`);
    } catch (error) {
      console.error(error);
      waiting.remove();
      addMessage("bot", "I can't answer right now, because the sheet could not be read. No advice is given without it.");
    } finally {
      $("send").disabled = false;
      $("ask-input").focus({ preventScroll: true });
    }
  }

  // ---------- start ----------
  $("caution").append(el("p", {}, `⚠ ${Rules.ACCURACY.caution} `,
    el("a", { href: "https://waterlevel.ie", target: "_blank", rel: "noopener" }, "OPW gauges"), " · ",
    el("a", { href: "https://www.met.ie/warnings", target: "_blank", rel: "noopener" }, "Met Éireann warnings")));
  $("accuracy").append(items(Rules.ACCURACY.details));
  $("sheet-link").href = config.sheetUrl;
  $("chat-mode").textContent = workerUrl
    ? "Claude explains the results. The rules work out every level and crew."
    : "AI chat is not connected yet. Answers come straight from the rules and cover a fixed set of questions.";
  $("refresh").addEventListener("click", refresh);
  $("copy").addEventListener("click", async () => {
    if (!state) return;
    try {
      await navigator.clipboard.writeText(decisionRecord());
      $("copied").textContent = "Copied. Paste it into your record.";
    } catch {
      $("copied").textContent = "Copy was blocked by the browser.";
    }
  });
  $("ask").addEventListener("submit", (event) => {
    event.preventDefault();
    const question = $("ask-input").value.trim();
    if (!question || $("send").disabled) return;
    $("ask-input").value = "";
    ask(question);
  });
  [
    "What is tonight's plan?",
    "Why is Fermoy at this level?",
    "What if the Suir at Clonmel reaches 150 m³/s?",
    "Where do the crews go?",
    "Which town should be studied first?",
  ].forEach((question) => {
    const chip = el("button", { type: "button" }, question);
    chip.addEventListener("click", () => { if (!$("send").disabled) ask(question); });
    $("chips").append(chip);
  });
  addMessage("bot", "Hello. Ask me about tonight's plan, why a town is at its level, a \"what if\", or which town to study first.", "River Watch");

  setInterval(() => { if (!document.hidden) refresh(); }, AUTO_REFRESH_MS);
  // Coming back from editing the sheet re-reads it.
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && (!state || Date.now() - state.readAt > 15000)) refresh();
  });
  refresh();
})();
