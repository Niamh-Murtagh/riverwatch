// Local preview only: serves the website from this folder at http://localhost:8123
// Run with: node dev/serve.js
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const port = 8123;
const types = { ".html": "text/html", ".css": "text/css", ".js": "text/javascript", ".csv": "text/csv", ".json": "application/json" };

http.createServer((request, response) => {
  const url = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
  const file = path.resolve(root, "." + (url === "/" ? "/index.html" : url));
  const hidden = path.relative(root, file).split(path.sep).some((part) => part.startsWith("."));
  if (!file.startsWith(root + path.sep) || hidden || !types[path.extname(file)]) {
    response.writeHead(404).end("Not found");
    return;
  }
  fs.readFile(file, (error, content) => {
    if (error) {
      response.writeHead(404).end("Not found");
      return;
    }
    response.writeHead(200, { "Content-Type": `${types[path.extname(file)]}; charset=utf-8`, "Cache-Control": "no-store" }).end(content);
  });
}).listen(port, "127.0.0.1", () => console.log(`River Watch preview: http://localhost:${port}`));
