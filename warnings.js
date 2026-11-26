// Riverwatch rain-warning check, using Met Éireann's JSON feed.
// Works in the browser (window.RiverwatchWarnings) and in Node (require).
(function (root) {
  const FEED_URL = "https://www.met.ie/Open_Data/json/warning_IRELAND.json";
  const WINDOW_HOURS = 48;
  const RANK = { yellow: 1, orange: 2, red: 3 };

  // "EI29 EI24" (the warning_codes column in Sheet1) -> ["EI29", "EI24"]
  function parseCodes(text) {
    return String(text || "").toUpperCase().split(/[\s,;]+/).filter(Boolean);
  }

  // feed: the parsed JSON array. codes: the town's county codes.
  // Returns checked:false when the answer is unknown, so it is never shown as "no warning".
  function checkTown(feed, codes, now = new Date()) {
    const unknown = (reason) => ({ checked: false, reason, levelChange: null, highest: null, warnings: [] });
    if (!Array.isArray(feed)) return unknown("Warning feed could not be read");
    if (!codes.length) return unknown("Town has no county code");

    const from = now.getTime();
    const to = from + WINDOW_HOURS * 3600 * 1000;
    const warnings = [];

    for (const w of feed) {
      if (!/rain/i.test(w.type || "")) continue;
      if (/advisory/i.test(w.status || "")) continue;
      if (!Array.isArray(w.regions)) return unknown("A rain warning has no county list");
      const matched = codes.filter((c) => w.regions.includes(c));
      if (!matched.length) continue;

      const onset = Date.parse(w.onset);
      const expiry = Date.parse(w.expiry);
      const level = String(w.level || "").toLowerCase();
      if (Number.isNaN(onset) || Number.isNaN(expiry) || !RANK[level]) {
        return unknown("A rain warning has a missing time or colour");
      }
      // In force at some point between now and 48 hours from now.
      if (expiry <= from || onset >= to) continue;

      // headline, description and times are passed through unaltered (Met Éireann condition).
      warnings.push({
        level,
        matchedCodes: matched,
        headline: w.headline,
        description: w.description,
        issued: w.issued,
        onset: w.onset,
        expiry: w.expiry,
      });
    }

    warnings.sort((a, b) => RANK[b.level] - RANK[a.level]);
    const highest = warnings.length ? warnings[0].level : null;
    // Yellow: mention only. Orange or red: raise one level, once, however many warnings apply.
    const levelChange = highest === "orange" || highest === "red" ? 1 : 0;
    return { checked: true, reason: null, levelChange, highest, warnings };
  }

  async function fetchFeed() {
    try {
      const response = await fetch(FEED_URL, { cache: "no-store" });
      return response.ok ? await response.json() : null;
    } catch {
      return null;
    }
  }

  const api = { FEED_URL, WINDOW_HOURS, parseCodes, checkTown, fetchFeed };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.RiverwatchWarnings = api;
})(typeof window !== "undefined" ? window : globalThis);
