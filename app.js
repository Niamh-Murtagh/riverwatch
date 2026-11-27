// River Watch page: reads the data, shows tonight's plan and its working, and runs the chat.
// All sheet and feed text is added with textContent, never as HTML.
(() => {
  "use strict";
  const config = window.RIVERWATCH_CONFIG || {};
  const Rules = window.RiverwatchRules;
  const Data = window.RiverwatchData;
  const Answers = window.RiverwatchAnswers;
  const Gauges = window.RiverwatchGauges;
  const workerUrl = String(config.workerUrl || "").replace(/\/+$/, "");
  const AUTO_REFRESH_MS = 5 * 60 * 1000;

  const $ = (id) => document.getElementById(id);
  let state = null; // { input, plan, study, gauges, readAt }  gauges is undefined until first read
  let loading = null;
  let gaugesLoading = Promise.resolve();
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
  const joinNames = (a) => (a.length < 2 ? a.join("") : a.slice(0, -1).join(", ") + " and " + a[a.length - 1]);
  const gaugeOf = (name) => (state && state.gauges ? state.gauges.towns[name] : null);
  const partlyChecked = (check) => Object.values(check.towns).filter((t) => t.partlyChecked).map((t) => t.town);
  // Which gauges were not read, in words. Empty when all of them were.
  const missingGauges = (check) => {
    const names = [...check.unchecked, ...partlyChecked(check).map((n) => `${n} (partly)`)];
    return names.length ? `River gauges not checked: ${joinNames(names)}.` : "";
  };

  // ---------- loading ----------
  // Live gauge heights come through the chat service, because OPW does not let web pages read them directly.
  // Anything that cannot be read is shown as "not checked", never as low.
  async function loadGauges() {
    if (!workerUrl) return Gauges.assess(null);
    try {
      const response = await fetch(`${workerUrl}/levels?stations=${Gauges.STATIONS.join(",")}`, { signal: AbortSignal.timeout(15000) });
      return Gauges.assess(response.ok ? (await response.json()).readings : null);
    } catch {
      return Gauges.assess(null);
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
        const current = { input, plan, study, gauges: state ? state.gauges : undefined, readAt: new Date() };
        state = current;
        render();
        // The gauges load on their own, so a slow gauge never holds up the plan.
        gaugesLoading = loadGauges().then((gauges) => {
          if (state !== current) return;
          current.gauges = gauges;
          renderGauges();
          renderSummary();
          renderMap();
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
    ["summary", "crews", "manager", "towns", "study", "warnings", "gauges"].forEach((id) => $(id).replaceChildren());
    renderMap(); // clears the town markers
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
        el("small", {}, towns.map((t) => t.name + (t.mayBeHigher ? " (may be higher)" : "") +
          (Gauges.isHigh(gaugeOf(t.name)) ? " (river high)" : "")).join(", ") || "No towns"));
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

  const gaugeLink = (g) => el("a", { href: `https://waterlevel.ie/00000${g.station}/0001/`, target: "_blank", rel: "noopener" }, "see gauge");

  // A town card mentions its gauge only when the river is high. Unread gauges are reported at the top.
  function gaugeNow(t) {
    const check = gaugeOf(t.name);
    if (!Gauges.isHigh(check)) return null;
    return el("div", { class: `gauge-now ${check.status}` },
      el("strong", {}, t.level === "Barriers" ? "Right now:" : "HOWEVER, right now:"),
      check.gauges.filter(Gauges.isHigh).map((g) => el("p", {}, `${g.text} `, gaugeLink(g))));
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
      gaugeNow(t),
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
          typeof alternative === "number" ? el("p", {}, `Highest alternative forecast run (information only): ${flow(alternative)} m³/s`) : null)));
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

  // One full-width bubble at the top: all clear, warnings, or "could not be checked".
  function renderWarnings() {
    const { plan, input, readAt } = state;
    const source = () => el("small", {}, `Met Éireann, checked ${clock(readAt)} · `,
      el("a", { href: "https://www.met.ie/warnings", target: "_blank", rel: "noopener" }, "all warnings on met.ie"));
    const bubble = (css, ...content) => $("warnings").replaceChildren(el("div", { class: `bubble ${css}` }, ...content));
    // Warnings typed into the sheet for a rehearsal must never sit under an all-clear.
    const rehearsals = plan.towns.filter((t) => t.rehearsalWarning).map((t) => `${t.name} (${t.rehearsalWarning})`);
    const rehearsal = rehearsals.length
      ? el("p", { class: "rehearsal-line" }, `REHEARSAL warning set in the sheet: ${rehearsals.join(", ")}`)
      : null;

    if (!Array.isArray(input.feed)) {
      bubble("unknown", el("p", { class: "bubble-head" }, "⚠ Rain warnings could not be read. This is not an all-clear."), rehearsal, source());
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
    const unchecked = unknown.length
      ? el("p", { class: "bubble-head" }, `⚠ Rain warnings could not be fully checked for ${unknown.map((t) => t.name).join(", ")}. This is not an all-clear.`)
      : null;

    if (cards.length) {
      const highest = ["red", "orange", "yellow"].find((l) => [...found.values()].some((w) => w.level === l));
      bubble(highest, el("p", { class: "bubble-head" }, `⚠ ${highest.toUpperCase()} rain warning in the next 48 hours`), unchecked, cards, rehearsal, source());
    } else if (unknown.length) {
      bubble("unknown", unchecked, rehearsal, source());
    } else if (rehearsal) {
      bubble("practice", el("p", { class: "bubble-head" }, "No live rain warnings. The sheet has rehearsal warnings."), rehearsal, source());
    } else {
      bubble("clear", el("p", { class: "bubble-head" }, "✓ No rain warnings for the eight towns tonight or in the next 48 hours"), source());
    }
  }

  // The second bubble: which rivers are high at the gauges right now. It never changes a level.
  function renderGauges() {
    const { gauges, plan } = state;
    const bubble = (css, ...content) => $("gauges").replaceChildren(el("div", { class: `bubble ${css}` }, ...content));
    if (!gauges) {
      bubble("", el("p", { class: "bubble-head" }, "Checking the river gauges…"));
      return;
    }
    const partly = partlyChecked(gauges);
    const gaps = [
      gauges.unchecked.length ? `NOT checked: ${joinNames(gauges.unchecked)}.` : "",
      partly.length ? `Only partly checked (a gauge did not report): ${joinNames(partly)}.` : "",
    ].filter(Boolean).join(" ");
    const gapLine = gaps ? el("p", { class: "gap-line" }, `⚠ River gauges ${gaps} Do not treat these as low.`) : null;
    // Keeps the list open across the automatic refresh.
    const wasOpen = Boolean($("gauges").querySelector("details[open]"));
    const all = el("details", {},
      el("summary", {}, "Show every gauge"),
      el("ul", {}, Object.values(gauges.towns).map((t) =>
        el("li", {}, el("strong", {}, `${t.town}: `), t.gauges.flatMap((g) => [`${g.text} `, gaugeLink(g), " "])))));
    if (wasOpen) all.open = true;
    const source = el("small", {}, "Gauges never change a level. High is not proof of flooding, and low is not proof of safety. OPW, waterlevel.ie.");

    if (gauges.high.length) {
      const veryHigh = gauges.high.some((n) => gauges.towns[n].status === "very-high");
      bubble(veryHigh ? "river-very-high" : "river-high",
        el("p", { class: "bubble-head" }, `🌊 However, right now the river is high at ${joinNames(gauges.high)}.`),
        items(Gauges.shortHowevers(gauges, plan.towns)),
        el("p", { class: "mark-note" }, "A 5% height is one the river is above only 5% of the time."),
        gapLine, all, source);
    } else if (gaps) {
      const none = gauges.unchecked.length === Object.keys(gauges.towns).length;
      bubble("unknown",
        el("p", { class: "bubble-head" }, none
          ? "⚠ The river gauges could not be checked. This is not an all-clear."
          : "⚠ The river gauges could only be partly checked. This is not an all-clear."),
        gapLine, all, source);
    } else {
      bubble("river-quiet", el("p", { class: "bubble-head" }, "No river gauge checked is above its high mark right now."), all, source);
    }
  }

  // ---------- map ----------
  // Town centre positions, for drawing only. The rules do not use them.
  const PLACES = {
    Clonmel: [52.354, -7.704, "top"], Fermoy: [52.138, -8.276, "right"], Mallow: [52.134, -8.645, "left"],
    Bandon: [51.746, -8.737, "bottom"], Enniscorthy: [52.501, -6.566, "right"], Ennis: [52.843, -8.982, "left"],
    Athlone: [53.423, -7.94, "right"], "Carrick-on-Shannon": [53.945, -8.09, "right"],
  };
  const COLOURS = { Barriers: "#c0262d", Standby: "#e0a100", Normal: "#1f8a4c", Unknown: "#5b46b0" };
  let map = null;
  let markers = null;

  function renderMap() {
    if (!window.L) return;
    if (!map) {
      map = L.map("map", { scrollWheelZoom: false, zoomSnap: 0.25 });
      L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
        maxZoom: 17,
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors',
      }).addTo(map);
      // Extra room at the sides so the town names are not cut off.
      map.fitBounds(Object.values(PLACES).map(([lat, lon]) => [lat, lon]), { paddingTopLeft: [75, 40], paddingBottomRight: [100, 50] });
      markers = L.layerGroup().addTo(map);
    }
    markers.clearLayers();
    if (!state) return;
    const bases = state.plan.crews.map((c) => c.base);
    state.plan.towns.forEach((t) => {
      // Only the eight known names are drawn, so no sheet text reaches the map labels.
      const place = PLACES[t.name];
      if (!place) return;
      const [lat, lon, direction] = place;
      const level = t.level || "Not checked";
      const offset = { right: [10, 0], left: [-10, 0], top: [0, -10], bottom: [0, 10] }[direction];
      const check = gaugeOf(t.name);
      const high = Gauges.isHigh(check);
      const label = `${bases.includes(t.name) ? "🚚 " : ""}${t.name}${level === "Normal" ? "" : ` · ${level}`}${high ? " · river high" : ""}`;
      const detail = el("div", {},
        el("strong", {}, `${t.name}: ${level}${t.mayBeHigher ? " (may be higher)" : ""}`),
        el("div", {}, t.peak === null ? "Peak flow not known" : `Peak ${flow(t.peak)} m³/s (${t.peakSource})`),
        check ? el("div", {}, `River at the gauge now: ${Gauges.label(check.status)}${check.partlyChecked ? " (partly checked)" : ""}`) : null,
        t.level === "Barriers" ? el("div", {}, t.crew ? `${t.crew} crew` : "No crew: flag to Area Manager") : null);
      // A blue ring marks a river that is high right now, whatever the town's level.
      if (high) L.circleMarker([lat, lon], { radius: 16, color: "#0b4fd1", weight: 4, fill: false, interactive: false }).addTo(markers);
      L.circleMarker([lat, lon], { radius: t.level === "Normal" ? 8 : 11, color: "#fff", weight: 2, fillColor: COLOURS[levelClass(t)], fillOpacity: 1 })
        .bindTooltip(label, { permanent: true, direction, offset: high ? offset.map((v) => v * 1.7) : offset, className: `map-label ${levelClass(t)}` })
        .bindPopup(detail)
        .addTo(markers);
    });
  }

  function render() {
    renderStatus();
    renderBanners();
    renderSummary();
    renderMap();
    renderCrews();
    renderTowns();
    renderStudy();
    renderWarnings();
    renderGauges();
  }

  // ---------- decision record ----------
  function decisionRecord() {
    const { plan, readAt } = state;
    const lines = [`River Watch recommendation for ${plan.date} (data read at ${clock(readAt)})`, ""];
    plan.towns.forEach((t) => lines.push(`${t.name}: ${t.level || "NOT CHECKED"}${t.mayBeHigher ? " (may be higher)" : ""}` +
      `${t.peak === null ? "" : `, peak ${flow(t.peak)} m³/s ${t.peakSource}`}` +
      `${t.level === "Barriers" ? `, ${t.crew ? `${t.crew} crew` : "no crew, flag to Area Manager"}` : ""}`));
    // Any river that was high, or any gauge that was not read, when the decision was made.
    const { gauges } = state;
    const rivers = !gauges ? ["The river gauges were not checked."] : [...Gauges.howevers(gauges, plan.towns), missingGauges(gauges)].filter(Boolean);
    if (rivers.length) lines.push("", "River gauges (information only, they do not change a level):", ...rivers.map((r) => `- ${r}`));
    if (plan.flags.length) lines.push("", "Notes:", ...plan.flags.map((f) => `- ${f}`));
    lines.push("", `Caution: ${Rules.ACCURACY.caution}`);
    lines.push("", "Duty Officer decision:", "Reason:", "Name and time:");
    return lines.join("\n");
  }

  // ---------- chat ----------
  function addMessage(role, text, source, tags = [], caution = "", river = "") {
    const node = el("div", { class: `msg ${role}` },
      source ? el("span", { class: "source" }, source) : null, text,
      tags.length ? el("div", {}, tags.map((t) => el("span", { class: "tag" }, t))) : null,
      river ? el("div", { class: "river" }, `🌊 ${river}`) : null,
      caution ? el("div", { class: "caution" }, `⚠ ${caution}`) : null);
    $("log").append(node);
    // Show the start of a long answer rather than its end.
    $("log").scrollTop = role === "bot" ? node.offsetTop - $("log").offsetTop : $("log").scrollHeight;
    return node;
  }

  // A one-line gauge note for under an AI answer: empty unless a river is high or a gauge was not read.
  function gaugeNote() {
    const gauges = state && state.gauges;
    if (!gauges) return "The river gauges could not be checked.";
    const high = gauges.high.length ? `River high at the gauge right now: ${joinNames(gauges.high)}.` : "";
    return [high, missingGauges(gauges)].filter(Boolean).join(" ");
  }

  function rulesAnswer(question) {
    return Answers.answer(question, {
      plan: state.plan,
      study: state.study,
      gauges: state.gauges,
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
    addMessage("user", question);
    const waiting = addMessage("bot", "Reading the latest data…");
    try {
      await refresh(); // each question uses the sheet as it is now
      await gaugesLoading;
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
          // The cautions are added by the page, so they do not depend on the AI's wording.
          addMessage("bot", reply.answer, `AI answer (Claude) · data read ${clock(new Date(reply.asOf))}`, tags, Rules.ACCURACY.caution, gaugeNote());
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
  // The first sentence is the one to catch the eye.
  const firstStop = Rules.ACCURACY.caution.indexOf(". ") + 1;
  $("caution").append(el("strong", {}, Rules.ACCURACY.caution.slice(0, firstStop)), `${Rules.ACCURACY.caution.slice(firstStop)} `,
    el("a", { href: "https://waterlevel.ie", target: "_blank", rel: "noopener" }, "OPW gauges"), " · ",
    el("a", { href: "https://www.met.ie/warnings", target: "_blank", rel: "noopener" }, "Met Éireann warnings"));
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
  ["What is tonight's plan?", "Where do the crews go?"].forEach((question) => {
    const chip = el("button", { type: "button" }, question);
    chip.addEventListener("click", () => { if (!$("send").disabled) ask(question); });
    $("chips").append(chip);
  });
  addMessage("bot", "Hello. Ask me about tonight's plan, why a town is at its level, a \"what if\", or which town to study first.", "River Watch");

  // The map library loads on its own, so a slow or blocked map never holds up the plan.
  if (!window.L) {
    const library = $("leaflet-js");
    library.addEventListener("load", renderMap);
    library.addEventListener("error", () => {
      $("map").replaceChildren(el("p", { class: "map-failed" }, "The map could not be loaded. Every town's level is listed below."));
    });
  }

  setInterval(() => { if (!document.hidden) refresh(); }, AUTO_REFRESH_MS);
  // Coming back from editing the sheet re-reads it.
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && (!state || Date.now() - state.readAt > 15000)) refresh();
  });
  refresh();
})();
