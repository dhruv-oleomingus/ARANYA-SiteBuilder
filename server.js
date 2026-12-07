#!/usr/bin/env node
/* ==========================================================================
   aranyā — local editing server (no dependencies, just Node 18+)

     node server.js            → http://localhost:4321  (editor)  ·  /site/ (the site)
     node server.js --lan      → also reachable from your phone on the same Wi-Fi
     node server.js --port 8080 --no-open

   The editor saves to site/content/site.json (+ content.js) and uploads into
   site/media/. Every save keeps a backup in site/content/.backups/.
   ========================================================================== */
"use strict";
const http = require("http");
const fs = require("fs");
const path = require("path");
const os = require("os");
const { exec } = require("child_process");

const args = process.argv.slice(2);
const flag = (n) => args.includes(n);
const opt = (n, d) => { const i = args.indexOf(n); return i > -1 && args[i + 1] ? args[i + 1] : d; };
const PORT = +opt("--port", process.env.PORT || 4321);
const HOST = flag("--lan") ? "0.0.0.0" : "127.0.0.1";
const ROOT = __dirname;
const SITE = path.join(ROOT, "site");
const CONTENT = path.join(SITE, "content");
const MEDIA = path.join(SITE, "media");
const BACKUPS = path.join(CONTENT, ".backups");
const MAX_UPLOAD = 300 * 1024 * 1024;

const TYPES = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".avif": "image/avif", ".ico": "image/x-icon",
  ".mp4": "video/mp4", ".webm": "video/webm", ".mov": "video/quicktime", ".m4v": "video/mp4",
  ".mp3": "audio/mpeg", ".wav": "audio/wav", ".m4a": "audio/mp4", ".ogg": "audio/ogg", ".aac": "audio/aac",
  ".woff2": "font/woff2", ".woff": "font/woff", ".pdf": "application/pdf", ".txt": "text/plain; charset=utf-8", ".md": "text/plain; charset=utf-8"
};

function send(res, code, body, type) {
  res.writeHead(code, { "Content-Type": type || "application/json; charset=utf-8", "Cache-Control": "no-store" });
  res.end(typeof body === "string" || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}
function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = []; let size = 0;
    req.on("data", (c) => { size += c.length; if (size > limit) { reject(new Error("too large")); req.destroy(); } else chunks.push(c); });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}
function safeName(name) {
  const ext = (path.extname(name) || "").toLowerCase().replace(/[^.a-z0-9]/g, "");
  const base = path.basename(name, path.extname(name)).toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "file";
  return base + ext;
}
function backup() {
  const cur = path.join(CONTENT, "site.json");
  if (!fs.existsSync(cur)) return;
  fs.mkdirSync(BACKUPS, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  fs.copyFileSync(cur, path.join(BACKUPS, "site-" + stamp + ".json"));
  const old = fs.readdirSync(BACKUPS).filter((f) => f.endsWith(".json")).sort();
  old.slice(0, Math.max(0, old.length - 30)).forEach((f) => fs.unlinkSync(path.join(BACKUPS, f)));
}

function serveStatic(req, res, urlPath) {
  let rel = decodeURIComponent(urlPath);
  if (rel.endsWith("/")) rel += "index.html";
  const file = path.normalize(path.join(ROOT, rel));
  if (!file.startsWith(ROOT + path.sep) || /[\\/]\.(git|backups)([\\/]|$)/.test(file)) return send(res, 403, "Forbidden", "text/plain");
  fs.stat(file, (err, st) => {
    if (err) return send(res, 404, "Not found", "text/plain");
    if (st.isDirectory()) { res.writeHead(301, { Location: urlPath + "/" }); return res.end(); }
    const type = TYPES[path.extname(file).toLowerCase()] || "application/octet-stream";
    const range = req.headers.range;
    if (range && /^(video|audio)\//.test(type)) {   // let video/audio seek
      const m = /bytes=(\d*)-(\d*)/.exec(range);
      const start = m[1] ? +m[1] : 0, end = m[2] ? +m[2] : st.size - 1;
      res.writeHead(206, { "Content-Type": type, "Content-Range": `bytes ${start}-${end}/${st.size}`, "Accept-Ranges": "bytes", "Content-Length": end - start + 1 });
      return fs.createReadStream(file, { start, end }).pipe(res);
    }
    res.writeHead(200, { "Content-Type": type, "Content-Length": st.size, "Cache-Control": "no-cache" });
    fs.createReadStream(file).pipe(res);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://x");
  const p = url.pathname;
  try {
    if (p === "/" || p === "/editor") { res.writeHead(302, { Location: "/editor/" }); return res.end(); }
    if (p === "/api/status") return send(res, 200, { app: "aranya", ok: true });

    if (p === "/api/content" && req.method === "GET") {
      return send(res, 200, fs.readFileSync(path.join(CONTENT, "site.json"), "utf8"));
    }
    if (p === "/api/content" && req.method === "POST") {
      const raw = (await readBody(req, 20 * 1024 * 1024)).toString("utf8");
      const data = JSON.parse(raw);                       // throws on bad JSON → 400 below
      if (!data || typeof data !== "object" || !Array.isArray(data.projects)) return send(res, 400, { error: "That doesn't look like site content" });
      backup();
      const json = JSON.stringify(data, null, 2) + "\n";
      fs.writeFileSync(path.join(CONTENT, "site.json"), json);
      fs.writeFileSync(path.join(CONTENT, "content.js"), "/* Generated by the aranyā editor from site.json — edit with the editor, not by hand. */\nwindow.ARANYA_CONTENT = " + json.trimEnd() + ";\n");
      console.log("  saved  site/content/site.json  (" + data.projects.length + " projects)");
      return send(res, 200, { ok: true });
    }
    if (p === "/api/upload" && req.method === "POST") {
      fs.mkdirSync(MEDIA, { recursive: true });
      let name = safeName(url.searchParams.get("name") || "upload.bin");
      const ext = path.extname(name), base = name.slice(0, name.length - ext.length);
      for (let k = 2; fs.existsSync(path.join(MEDIA, name)); k++) name = base + "-" + k + ext;
      const buf = await readBody(req, MAX_UPLOAD);
      fs.writeFileSync(path.join(MEDIA, name), buf);
      console.log("  upload site/media/" + name + "  (" + Math.round(buf.length / 1024) + " KB)");
      return send(res, 200, { path: "media/" + name });
    }
    if (p.startsWith("/api/")) return send(res, 404, { error: "unknown endpoint" });
    if (req.method !== "GET" && req.method !== "HEAD") return send(res, 405, "Method not allowed", "text/plain");
    serveStatic(req, res, p);
  } catch (e) {
    send(res, e instanceof SyntaxError ? 400 : 500, { error: e.message });
  }
});

server.listen(PORT, HOST, () => {
  const local = "http://localhost:" + PORT;
  console.log("\n  aranyā site builder\n");
  console.log("  Editor   " + local + "/editor/");
  console.log("  Site     " + local + "/site/");
  if (HOST === "0.0.0.0") {
    Object.values(os.networkInterfaces()).flat().filter((i) => i && i.family === "IPv4" && !i.internal)
      .forEach((i) => console.log("  Phone    http://" + i.address + ":" + PORT + "/site/   (same Wi-Fi)"));
    console.log("\n  Note: with --lan anyone on this network can also reach the editor.");
  }
  console.log("\n  Press Ctrl+C to stop.\n");
  if (!flag("--no-open")) {
    const cmd = process.platform === "darwin" ? "open" : process.platform === "win32" ? "start \"\"" : "xdg-open";
    exec(cmd + " " + local + "/editor/", () => {});
  }
});
server.on("error", (e) => {
  if (e.code === "EADDRINUSE") console.error("\n  Port " + PORT + " is busy. Try: node server.js --port 4322\n");
  else console.error(e);
  process.exit(1);
});
