// Copies the saved ten-year flow history into the Worker.
// Run again only if the CSV changes:  node dev/make-history.js
const fs = require("node:fs");
const path = require("node:path");
const { HISTORY_FILE } = require("../data.js");

const root = path.resolve(__dirname, "..");
const csv = fs.readFileSync(path.join(root, HISTORY_FILE), "utf8").replace(/^﻿/, "");
fs.writeFileSync(
  path.join(root, "worker", "history-data.js"),
  `// Generated from ${HISTORY_FILE} by dev/make-history.js. Do not edit.\nexport default ${JSON.stringify(csv)};\n`,
);
console.log("worker/history-data.js written");
