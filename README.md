# River Watch

An AI chatbot and web page that recommends tonight's flood response for eight towns, against a
(fictional) Flood Plan 2026/27, and shows its working.

**It only recommends. It can be wrong. The Duty Officer makes and records every final decision.**

Live site: https://niamh-murtagh.github.io/riverwatch/

## What it does

- Tonight's level for each town (Normal, Standby, Barriers), with the reasons
- Where each of the three crews goes, and what to flag to the Area Manager
- "What if" questions that never change the sheet
- Which town should be first in line for a flood-defence study, and what that count cannot tell
- Refuses coastal and tidal flooding, road closures, insurance and individual homes

## How it works

The JavaScript rules (`rules.js`, `warnings.js`) work out every level, crew and count.
Claude only explains those results. If a source cannot be read, the town is shown as
"not checked" or "may be higher", never as safe.

| File | Purpose |
|---|---|
| `index.html`, `style.css`, `app.js`, `config.js` | The website (GitHub Pages) |
| `rules.js`, `warnings.js` | The Flood Plan rules |
| `data.js` | Reads the Google Sheet, the river forecast and the saved history |
| `answers.js` | Built-in answers when the AI chat is not connected |
| `worker/` | Cloudflare Worker: holds the Claude API key, runs the chat, caps questions |
| `data/` | Ten years of modelled daily flow (1 Nov 2015 to 31 Oct 2025) and thresholds |
| `tests/` | Automated checks |

## Changing the advice

Edit the sheet, then press **Refresh** on the page. The columns the rules act on include
`flow_override_m3s` and `warning_override` (rehearsals), `barrier_sets`, `crew_only_in`,
`staff_on_call`, `pumps`, `sandbags`, and the thresholds on the `Flow_thresholds` tab.
Clear `crew_only_in` when a crew restriction ends.

## Run and test locally

```
node --test
node dev/serve.js        # then open http://localhost:8123
```

## Deploy the chat service

```
cd worker
npm install
npx wrangler login
npm run deploy
npx wrangler secret put ANTHROPIC_API_KEY    # type or paste the key only at this prompt
```

Then put the printed `https://riverwatch-chat.<name>.workers.dev` address in `config.js`.
Set `ALLOWED_ORIGINS` in `wrangler.toml` to your GitHub Pages address, and set a monthly
spend limit in the Claude Console. **The API key never goes in this repository.**

## Limits

- **Normal does not mean a river is safe.** Against OPW gauge records, 2016/17 to 2024/25, the model
  stayed below even Standby for 8 of 47 large river peaks (past estimates, not forecasts).
- Flows are **modelled** (Open-Meteo / GloFAS), not gauge readings. Published OPW gauge
  percentiles differ widely from the model's (see `data/opw_gauge_vs_model_percentiles.csv`),
  so never compare a gauge figure with these thresholds.
- The flow point for Ennis is the least certain.
- Thresholds depend on the ten years chosen.
- Warnings are matched by county. The study count says nothing about damage, duration or defences.
- The chat is open to anyone with the link, limited to 100 questions a day.

## Checking the accuracy figures

[`data/opw_annual_peaks_vs_model.csv`](data/opw_annual_peaks_vs_model.csv) has one row per gauge
per year (October to September), 2016/17 to 2024/25: the gauge's highest flow, the model's highest
flow within two days of it, and the level that model figure gives against
`data/flow_thresholds_summary.csv`. Two zero values for Jamestown are left out.

- **All peaks:** 70 rows. Standby or higher 49, Barriers 21, Normal 21.
- **Large peaks:** rows where `gauge_peak_m3s` is at or above the station's `opw_p99_m3s` in
  `data/opw_gauge_vs_model_percentiles.csv` (six gauges publish it). 47 rows. Standby or higher
  39, Barriers 19, Normal 8.

Some gauges are upstream or downstream of their town (see the `gauge` column). The check uses the
model's past estimates, not its forecasts, leaves out rain warnings and does not measure false alarms.

Gauge figures: Contains Irish Public Sector Information licensed under a Creative Commons
Attribution 4.0 International (CC BY 4.0) licence (source https://waterlevel.ie/hydro-data/,
provided by the Office of Public Works), subject to the disclaimer on waterlevel.ie.

## Data and attribution

- River flow: [Open-Meteo](https://open-meteo.com/) flood API, CC BY 4.0
- Warnings: Met Éireann, shown unaltered
- Water levels: Contains Irish Public Sector Information licensed under a Creative Commons
  Attribution 4.0 International (CC BY 4.0) licence (source http://waterlevel.ie, provided by
  the Office of Public Works). Information only.
