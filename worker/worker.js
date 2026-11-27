// Cloudflare Worker for River Watch: holds the Claude API key, answers chat questions,
// passes on OPW gauge readings (they never change a level) and limits how many questions are asked.
//   ANTHROPIC_API_KEY  secret, set with:  npx wrangler secret put ANTHROPIC_API_KEY
//   MODEL, DAILY_LIMIT, PER_MINUTE_LIMIT, ALLOWED_ORIGINS  set in wrangler.toml
import Anthropic from "@anthropic-ai/sdk";
import { DurableObject } from "cloudflare:workers";
import Rules from "../rules.js";
import Data from "../data.js";
import historyCsv from "./history-data.js";
import { handle } from "./chat.js";

// One counter shared by everyone: questions today, and per visitor per minute.
export class DailyLimit extends DurableObject {
  minute = 0;
  recent = new Map();

  async take(visitor, day, dailyLimit, perMinute) {
    const minute = Math.floor(Date.now() / 60000);
    if (minute !== this.minute) {
      this.minute = minute;
      this.recent = new Map();
    }
    const mine = this.recent.get(visitor) || 0;
    if (mine >= perMinute) return { ok: false, reason: "minute" };
    const used = (await this.ctx.storage.get(day)) || 0;
    if (used >= dailyLimit) return { ok: false, reason: "day" };
    await this.ctx.storage.put(day, used + 1);
    this.recent.set(visitor, mine + 1);
    return { ok: true };
  }
}

// The saved history never changes, so it is read and sorted once, when the Worker starts.
// That keeps each question's processing time low.
const history = Rules.prepareHistory(Data.parseHistory(historyCsv));

function dependencies(env) {
  return {
    now: () => new Date(),
    loadData: () => Data.loadAll(history),
    takeQuota: (visitor) =>
      env.LIMIT.getByName("chat").take(
        visitor,
        Rules.todayInIreland(new Date()),
        Number(env.DAILY_LIMIT) || 100,
        Number(env.PER_MINUTE_LIMIT) || 6,
      ),
    createClient: () => new Anthropic({ apiKey: env.ANTHROPIC_API_KEY, timeout: 60000, maxRetries: 1 }),
    describeError: (error) => {
      if (error instanceof Anthropic.AuthenticationError) return "the Claude API key was not accepted";
      if (error instanceof Anthropic.PermissionDeniedError) return "the Claude API key may not use this model";
      if (error instanceof Anthropic.RateLimitError) return "Claude is busy or the account limit was reached";
      if (error instanceof Anthropic.APIConnectionError) return "Claude could not be reached";
      if (error instanceof Anthropic.APIError) return `Claude returned an error (${error.status})`;
      return "no complete answer was produced";
    },
    // Cached for 15 minutes: OPW asks for no more frequent collection.
    stationCsv: async (station, sensor) => {
      const response = await fetch(`https://waterlevel.ie/data/day/${station}_${sensor}.csv`, {
        cf: { cacheTtl: 900, cacheEverything: true },
      });
      return response.ok ? response.text() : "";
    },
  };
}

export default {
  fetch(request, env) {
    return handle(request, env, dependencies(env));
  },
};
