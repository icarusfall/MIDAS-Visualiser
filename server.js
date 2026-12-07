// Minimal static server for Railway (no dependencies).
// Serves ./public and exposes the Mapbox public token to the browser at
// /config.js. The token comes from the MAPBOX_TOKEN environment variable
// (set it in Railway's Variables tab), or from a local .env file.
const http = require("http");
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");

// load .env for local development (never committed: see .gitignore)
const envPath = path.join(__dirname, ".env");
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
}

const PUBLIC = path.join(__dirname, "public");
const PORT = process.env.PORT || 3000;
const TYPES = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".json": "application/json", ".svg": "image/svg+xml",
  ".png": "image/png", ".ico": "image/x-icon", ".md": "text/markdown; charset=utf-8",
};

function send(req, res, status, body, type, cache) {
  const headers = { "Content-Type": type, "Cache-Control": cache || "no-cache" };
  if (/\bgzip\b/.test(req.headers["accept-encoding"] || "") && body.length > 1024) {
    body = zlib.gzipSync(body);
    headers["Content-Encoding"] = "gzip";
  }
  res.writeHead(status, headers);
  res.end(body);
}

http.createServer((req, res) => {
  const url = new URL(req.url, "http://localhost");
  if (url.pathname === "/config.js") {
    const token = process.env.MAPBOX_TOKEN || "";
    return send(req, res, 200, Buffer.from(`window.MIDAS_CONFIG = ${JSON.stringify({ mapboxToken: token })};`), TYPES[".js"]);
  }
  if (url.pathname === "/health") return send(req, res, 200, Buffer.from("ok"), "text/plain");
  let file = path.normalize(path.join(PUBLIC, decodeURIComponent(url.pathname)));
  if (!file.startsWith(PUBLIC)) return send(req, res, 403, Buffer.from("forbidden"), "text/plain");
  if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, "index.html");
  fs.readFile(file, (err, body) => {
    if (err) return send(req, res, 404, Buffer.from("not found"), "text/plain");
    const type = TYPES[path.extname(file)] || "application/octet-stream";
    send(req, res, 200, body, type, file.endsWith(".json") ? "public, max-age=3600" : "no-cache");
  });
}).listen(PORT, () => console.log(`MIDAS visualiser on http://localhost:${PORT}`));
