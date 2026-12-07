/* ==========================================================================
   aranyā — Site Builder (browser editor)

   Three ways to work, picked automatically:
   1. Server   — `node server.js`, open http://localhost:4321  → saves through the server.
   2. Folder   — open this page in Chrome/Edge and click "Connect folder", pick the
                 project folder (or its /site folder) → saves straight into the files.
   3. Offline  — no server, no folder: you can still edit and then download site.json /
                 content.js from the More menu.
   ========================================================================== */
(function () {
  "use strict";

  /* ------------------------------------------------------------------ tiny DOM kit */
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    if (attrs) for (const k in attrs) {
      const v = attrs[k];
      if (v == null || v === false) continue;
      if (k === "class") el.className = v;
      else if (k === "style") el.style.cssText = v;
      else if (k === "html") el.innerHTML = v;
      else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
      else if (k in el && typeof v !== "string") el[k] = v;
      else if (k === "value" || k === "checked") el[k] = v;
      else el.setAttribute(k, v === true ? "" : v);
    }
    for (const kid of kids.flat(Infinity)) {
      if (kid == null || kid === false) continue;
      el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
    }
    return el;
  }
  const uid = (p = "b") => p + "-" + Math.random().toString(36).slice(2, 8);
  const slugify = (s) => String(s || "").toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  const clone = (o) => JSON.parse(JSON.stringify(o));
  const timers = {};
  const later = (key, ms, fn) => { clearTimeout(timers[key]); timers[key] = setTimeout(fn, ms); };
  const PALETTE = ["#7d8f69", "#b08968", "#c9b79c", "#6b705c", "#a5a58d", "#cb997e", "#8d99ae", "#bc6c25", "#606c38", "#dda15e", "#94a89a", "#9c6644"];
  const randColor = () => PALETTE[Math.floor(Math.random() * PALETTE.length)];
  const phImg = (ratio) => ({ src: "", color: randColor(), ratio: ratio || "3:2" });
  const LOREM = "Lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do eiusmod tempor incididunt ut labore et dolore magna aliqua.";
  const isExt = (s) => /^(https?:|data:|blob:)/.test(s || "");

  /* ------------------------------------------------------------------ state */
  const E = {
    content: null, sel: { kind: "index" }, mode: "none", dir: null, dirName: "",
    dirty: false, savedJSON: "", blobs: {}, loading: {},
    undo: [], redo: [], lastSnap: null,
    open: new WeakSet(), closedCards: new Set(JSON.parse(localStorage.getItem("aranya-closed") || "[]")),
    hsSel: new WeakMap(), picked: null, search: "", device: "desktop",
    previewReady: false, pvRoute: "#/projects",
    modes: Object.assign({ grid: false, layout: false }, JSON.parse(localStorage.getItem("aranya-modes") || "{}")),
    prefs: Object.assign({ resize: true, max: 2400, quality: 0.86 }, JSON.parse(localStorage.getItem("aranya-prefs") || "{}"))
  };
  const C = () => E.content;
  const savePrefs = () => localStorage.setItem("aranya-prefs", JSON.stringify(E.prefs));

  /* ------------------------------------------------------------------ toast / dialog */
  function toast(msg, err) {
    const t = $("#toast");
    t.textContent = msg; t.className = "toast show" + (err ? " err" : "");
    later("toast", err ? 4200 : 2200, () => (t.className = "toast"));
  }
  function dialog(title, body, buttons) {
    return new Promise((res) => {
      const d = $("#dialog");
      d.innerHTML = "";
      const b = h("div", { class: "d-b" }, h("h3", null, title), typeof body === "string" ? h("div", { html: body }) : body);
      const f = h("div", { class: "d-f" }, (buttons || [["OK", "primary", true]]).map(([label, cls, val]) =>
        h("button", { class: "btn " + (cls || ""), onclick: () => { d.close(); res(val); } }, label)));
      d.append(b, f);
      d.onclose = () => res(undefined);
      d.showModal();
    });
  }
  const confirmBox = (title, msg, ok = "Delete") => dialog(title, "<p>" + msg + "</p>", [["Cancel", "", false], [ok, "primary", true]]);

  /* ------------------------------------------------------------------ normalise content */
  function normalize(c) {
    c.settings = c.settings || {};
    const s = c.settings;
    s.nav = s.nav || []; s.studio = s.studio || {}; s.studio.locations = s.studio.locations || [];
    s.studio.socials = s.studio.socials || {}; s.studio.socials.instagram = s.studio.socials.instagram || { handle: "", url: "" };
    s.logo = s.logo || { src: "" }; s.logoMark = s.logoMark || { src: "", color: "#e6e6e6", ratio: "1:1" };
    c.pages = c.pages || {};
    ["projects", "ethos", "services", "connect"].forEach((k) => (c.pages[k] = c.pages[k] || {}));
    c.pages.projects.filterGroups = c.pages.projects.filterGroups || [];
    c.pages.ethos.tabs = c.pages.ethos.tabs || [];
    c.pages.services.items = c.pages.services.items || [];
    c.projects = c.projects || [];
    const fixBlocks = (arr) => arr.forEach((b) => {
      if (!b.id) b.id = uid();
      if (b.type === "illustration") (b.hotspots = b.hotspots || []).forEach((h) => { if (!h.id) h.id = uid("h"); h.images = h.images || []; });
    });
    c.projects.forEach((p) => {
      p.id = p.id || uid("p"); p.blocks = p.blocks || []; p.meta = p.meta || []; p.tags = p.tags || {};
      p.thumb = p.thumb || { src: "" }; p.hero = p.hero || { src: "", ratio: "3:2" }; p.tile = p.tile || { w: 1, h: 1 };
      fixBlocks(p.blocks);
    });
    c.pages.ethos.tabs.forEach((t) => { t.blocks = t.blocks || []; fixBlocks(t.blocks); });
    return c;
  }

  /* ------------------------------------------------------------------ change tracking & history */
  function changed(structural) {
    E.dirty = true;
    updateSaveBtn();
    later("preview", 120, pushPreview);
    later("draft", 900, saveDraft);
    later("hist", 450, snapshot);
    later("side", 250, renderSide);
    if (structural) renderForm();
  }
  function snapshot() {
    const s = JSON.stringify(E.content);
    if (s === E.lastSnap) return;
    if (E.lastSnap != null) { E.undo.push(E.lastSnap); if (E.undo.length > 150) E.undo.shift(); }
    E.lastSnap = s; E.redo = [];
    E.dirty = s !== E.savedJSON;
    updateSaveBtn();
  }
  function restore(json) {
    E.content = normalize(JSON.parse(json));
    E.lastSnap = json;
    E.dirty = json !== E.savedJSON;
    validateSel();
    renderAll(); pushPreview();
  }
  function undo() { clearTimeout(timers.hist); snapshot(); if (!E.undo.length) return toast("Nothing to undo"); E.redo.push(E.lastSnap); restore(E.undo.pop()); }
  function redo() { if (!E.redo.length) return toast("Nothing to redo"); E.undo.push(E.lastSnap); restore(E.redo.pop()); }
  function saveDraft() {
    try { localStorage.setItem("aranya-draft", JSON.stringify({ t: Date.now(), json: JSON.stringify(E.content), base: hash(E.savedJSON) })); } catch (e) { /* storage full: ignore */ }
  }
  function hash(s) { let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return h; }
  function updateSaveBtn() {
    const b = $("#saveBtn");
    b.classList.toggle("dirty", E.dirty);
    b.textContent = E.dirty ? "Save changes" : "Saved";
    $("#undoBtn").disabled = !E.undo.length && E.lastSnap === JSON.stringify(E.content);
    $("#redoBtn").disabled = !E.redo.length;
  }

  /* ------------------------------------------------------------------ IndexedDB (remember the folder) */
  function idb(op, key, val) {
    return new Promise((res) => {
      if (!window.indexedDB) return res(null);
      const rq = indexedDB.open("aranya-editor", 1);
      rq.onupgradeneeded = () => rq.result.createObjectStore("kv");
      rq.onerror = () => res(null);
      rq.onsuccess = () => {
        try {
          const tx = rq.result.transaction("kv", op === "get" ? "readonly" : "readwrite");
          const st = tx.objectStore("kv");
          const r = op === "get" ? st.get(key) : op === "del" ? st.delete(key) : st.put(val, key);
          r.onsuccess = () => res(r.result); r.onerror = () => res(null);
        } catch (e) { res(null); }
      };
    });
  }

  /* ------------------------------------------------------------------ files: server / folder */
  async function findSiteDir(handle) {
    const has = async (dir, name, kind) => { try { return kind === "dir" ? await dir.getDirectoryHandle(name) : await dir.getFileHandle(name); } catch (e) { return null; } };
    if (await has(handle, "content", "dir") && await has(handle, "index.html")) return handle;
    const site = await has(handle, "site", "dir");
    if (site && await has(site, "content", "dir")) return site;
    return null;
  }
  async function readFolderContent(dir) {
    const cd = await dir.getDirectoryHandle("content");
    try { const f = await (await cd.getFileHandle("site.json")).getFile(); return JSON.parse(await f.text()); }
    catch (e) {
      const f = await (await cd.getFileHandle("content.js")).getFile();
      const t = await f.text();
      return JSON.parse(t.slice(t.indexOf("=") + 1).trim().replace(/;\s*$/, ""));
    }
  }
  async function writeFile(dir, path, data) {
    const parts = path.split("/");
    for (let i = 0; i < parts.length - 1; i++) dir = await dir.getDirectoryHandle(parts[i], { create: true });
    const fh = await dir.getFileHandle(parts[parts.length - 1], { create: true });
    const w = await fh.createWritable();
    await w.write(data); await w.close();
  }
  async function verifyPerm(handle, ask) {
    const o = { mode: "readwrite" };
    if ((await handle.queryPermission(o)) === "granted") return true;
    return ask ? (await handle.requestPermission(o)) === "granted" : false;
  }

  async function connectFolder(existing) {
    if (!window.showDirectoryPicker) {
      return dialog("Folder access isn't available in this browser",
        "<p>Connecting a folder needs <b>Chrome</b>, <b>Edge</b> or <b>Arc</b>. In Safari or Firefox, run the little server instead:</p><p><code>node server.js</code></p><p>then open <code>http://localhost:4321</code>.</p>");
    }
    let root = existing;
    try {
      if (!root) root = await window.showDirectoryPicker({ id: "aranya-site", mode: "readwrite" });
      if (!(await verifyPerm(root, true))) return toast("Permission to edit the folder was not given", true);
    } catch (e) { return; }
    const site = await findSiteDir(root);
    if (!site) return dialog("That folder doesn't look like the site", "<p>Pick the <b>ARANYA-SiteBuilder</b> folder (or the <code>site</code> folder inside it). It should contain <code>site/content/site.json</code>.</p>");
    let disk;
    try { disk = normalize(await readFolderContent(site)); } catch (e) { return toast("Couldn't read content/site.json: " + e.message, true); }
    const diskJSON = JSON.stringify(disk);
    let useDisk = true;
    if (E.dirty && diskJSON !== JSON.stringify(E.content)) {
      useDisk = await dialog("You have unsaved edits", "<p>The folder's content is different from what you're editing. Which version should the editor keep?</p>",
        [["Keep my edits", "", false], ["Load from folder", "primary", true]]);
    }
    E.dir = site; E.dirName = root.name + (site !== root ? "/site" : ""); E.mode = "folder";
    E.blobs = {}; E.loading = {};
    await idb("set", "root", root);
    if (useDisk !== false) {
      E.content = disk; E.savedJSON = diskJSON; E.lastSnap = diskJSON; E.undo = []; E.redo = []; E.dirty = false;
    } else E.savedJSON = diskJSON;
    validateSel(); renderAll(); reloadPreview();
    toast("Connected to " + E.dirName);
  }

  async function save() {
    clearTimeout(timers.hist); snapshot();
    if (E.mode === "none") {
      const go = await dialog("Where should I save?", "<p>Connect the project folder once and the editor will save straight into <code>site/content/</code>. (Or run <code>node server.js</code>.)</p>",
        [["Download files instead", "", "dl"], ["Connect folder…", "primary", "connect"]]);
      if (go === "connect") { await connectFolder(); if (E.mode !== "folder") return; }
      else if (go === "dl") { download("site.json", jsonText()); download("content.js", jsText()); return; }
      else return;
    }
    const json = jsonText();
    try {
      if (E.mode === "server") {
        const r = await fetch("/api/content", { method: "POST", headers: { "Content-Type": "application/json" }, body: json });
        if (!r.ok) throw new Error((await r.text()) || r.status);
      } else {
        if (!(await verifyPerm(E.dir, true))) throw new Error("no permission");
        await writeFile(E.dir, "content/site.json", json);
        await writeFile(E.dir, "content/content.js", jsText());
      }
      E.savedJSON = JSON.stringify(E.content); E.dirty = false;
      localStorage.removeItem("aranya-draft");
      updateSaveBtn(); toast("Saved");
    } catch (e) { toast("Save failed: " + e.message, true); }
  }
  const jsonText = () => JSON.stringify(E.content, null, 2) + "\n";
  const jsText = () => "/* Generated by the aranyā editor from site.json — edit with the editor, not by hand. */\nwindow.ARANYA_CONTENT = " + JSON.stringify(E.content, null, 2) + ";\n";
  function download(name, text) {
    const a = h("a", { href: URL.createObjectURL(new Blob([text], { type: "application/octet-stream" })), download: name });
    document.body.append(a); a.click(); a.remove();
  }

  /* ------------------------------------------------------------------ media */
  function mediaURL(src) {
    if (!src) return "";
    if (isExt(src)) return src;
    const b = E.blobs[src];
    if (b) return b.url || "";
    if (E.mode === "folder") { loadBlob(src); return ""; }
    return "../site/" + src;
  }
  async function loadBlob(src) {
    if (!src || isExt(src) || E.blobs[src] || E.loading[src] || !E.dir) return;
    E.loading[src] = true;
    try {
      let dir = E.dir; const parts = src.split("/");
      for (let i = 0; i < parts.length - 1; i++) dir = await dir.getDirectoryHandle(parts[i]);
      const f = await (await dir.getFileHandle(parts[parts.length - 1])).getFile();
      E.blobs[src] = { blob: f, url: URL.createObjectURL(f) };
    } catch (e) { E.blobs[src] = { missing: true, url: "" }; }
    delete E.loading[src];
    $$('[data-msrc="' + CSS.escape(src) + '"]').forEach((el) => { if (E.blobs[src].url) el.src = E.blobs[src].url; });
  }
  function collectSrcs(o, out = new Set()) {
    if (Array.isArray(o)) o.forEach((x) => collectSrcs(x, out));
    else if (o && typeof o === "object") for (const k in o) { if (k === "src" && typeof o[k] === "string" && o[k]) out.add(o[k]); else collectSrcs(o[k], out); }
    return [...out];
  }

  async function downscale(file) {
    if (!E.prefs.resize || !/^image\/(jpeg|png|webp)$/.test(file.type) || !window.createImageBitmap) return file;
    const bmp = await createImageBitmap(file);
    const max = +E.prefs.max || 2400;
    if (Math.max(bmp.width, bmp.height) <= max) { bmp.close && bmp.close(); return file; }
    const k = max / Math.max(bmp.width, bmp.height);
    const cv = document.createElement("canvas");
    cv.width = Math.round(bmp.width * k); cv.height = Math.round(bmp.height * k);
    cv.getContext("2d").drawImage(bmp, 0, 0, cv.width, cv.height);
    const type = file.type === "image/png" ? "image/png" : "image/jpeg";
    const blob = await new Promise((r) => cv.toBlob(r, type, E.prefs.quality));
    return blob && blob.size < file.size ? blob : file;
  }
  async function naturalOf(blob, kind) {
    try {
      if (kind === "image" && window.createImageBitmap && !/svg/.test(blob.type)) { const b = await createImageBitmap(blob); return b.width + ":" + b.height; }
      const url = URL.createObjectURL(blob);
      if (kind === "image") return await new Promise((r) => { const i = new Image(); i.onload = () => r(i.naturalWidth + ":" + i.naturalHeight); i.onerror = () => r(null); i.src = url; });
      if (kind === "video") return await new Promise((r) => { const v = document.createElement("video"); v.onloadedmetadata = () => r(v.videoWidth + ":" + v.videoHeight); v.onerror = () => r(null); v.src = url; });
    } catch (e) { /* ignore */ }
    return null;
  }
  async function upload(file, kind) {
    if (E.mode === "none") {
      const go = await dialog("Connect the folder to upload", "<p>Uploaded files are copied into <code>site/media/</code>, so the editor needs access to the project folder first.</p>", [["Cancel", "", false], ["Connect folder…", "primary", true]]);
      if (go) await connectFolder();
      if (E.mode === "none") throw new Error("Not connected");
    }
    const blob = kind === "image" ? await downscale(file) : file;
    let ext = (file.name.match(/\.[a-z0-9]+$/i) || [""])[0].toLowerCase();
    if (blob !== file && blob.type === "image/jpeg") ext = ".jpg";
    const name = (slugify(file.name.replace(/\.[^.]+$/, "")) || "file").slice(0, 48) + "-" + Math.random().toString(36).slice(2, 6) + ext;
    let path = "media/" + name;
    if (E.mode === "server") {
      const r = await fetch("/api/upload?name=" + encodeURIComponent(name), { method: "POST", body: blob });
      if (!r.ok) throw new Error("upload failed");
      path = (await r.json()).path;
    } else {
      await writeFile(E.dir, path, blob);
    }
    E.blobs[path] = { blob, url: URL.createObjectURL(blob) };
    return { path, natural: await naturalOf(blob, kind) };
  }

  /* ------------------------------------------------------------------ preview */
  const frame = () => $("#preview");
  async function pushPreview() {
    if (!E.previewReady) return;
    const media = {};
    if (E.mode === "folder") {
      const srcs = collectSrcs(E.content).filter((s) => !isExt(s));
      await Promise.all(srcs.map(loadBlob));
      srcs.forEach((s) => { if (E.blobs[s] && E.blobs[s].blob) media[s] = E.blobs[s].blob; });
    }
    try { frame().contentWindow.postMessage({ type: "aranya:content", content: E.content, media }, "*"); } catch (e) { /* frame gone */ }
  }
  function navPreview(route) {
    if (!route || !E.previewReady) return;
    const cur = E.pvRoute.split("/").slice(0, 3).join("/");
    if (cur === route.split("/").slice(0, 3).join("/")) return;
    frame().contentWindow.postMessage({ type: "aranya:navigate", route }, "*");
  }
  function focusPreviewBlock(id) { if (E.previewReady) frame().contentWindow.postMessage({ type: "aranya:focusBlock", id }, "*"); }
  function reloadPreview() { E.previewReady = false; frame().src = "../site/index.html?preview=1&r=" + Date.now() + (routeFor(E.sel) || E.pvRoute); }
  window.addEventListener("message", (e) => {
    if (!frame() || e.source !== frame().contentWindow) return;
    const d = e.data || {};
    if (d.type === "aranya:ready") { E.previewReady = true; pushPreview(); navPreview(routeFor(E.sel)); sendModes(); }
    if (d.type === "aranya:layout") applyLayout(d);
    if (d.type === "aranya:sizeSelect") onSizeSelect(d);
    if (d.type === "aranya:route") { E.pvRoute = d.route; $("#pvRoute").textContent = d.route; }
    if (d.type === "aranya:pick") pickBlock(d.id);
  });

  /* ------------------------------------------------------------------ resize & grid (handles live in the preview) */
  function sendModes() {
    $$("#modes button").forEach((b) => b.classList.toggle("on", !!E.modes[b.dataset.mode]));
    $("#pvHint").textContent = E.modes.layout ? "Click an element, drag its handles · Esc to deselect" : "Double-click any block in the preview to edit it";
    localStorage.setItem("aranya-modes", JSON.stringify(E.modes));
    if (E.previewReady) frame().contentWindow.postMessage(Object.assign({ type: "aranya:modes" }, E.modes), "*");
  }
  function toggleMode(m) {
    E.modes[m] = !E.modes[m];
    if (m === "layout" && E.modes.layout && !localStorage.getItem("aranya-grid-touched")) E.modes.grid = true;   // first time: show the grid too
    if (m === "grid") localStorage.setItem("aranya-grid-touched", "1");
    sendModes();
  }
  function findBlock(id) {
    for (const p of C().projects) for (const b of p.blocks) if (b.id === id) return { b, sel: { kind: "project", id: p.id } };
    for (const t of C().pages.ethos.tabs) for (const b of t.blocks) if (b.id === id) return { b, sel: { kind: "ethos", tab: t.id } };
    return null;
  }
  const projectBySlug = (slug) => C().projects.find((p) => p.slug === slug);
  function onSizeSelect(d) {
    // keep the form in step with what's selected in the preview, without stealing focus
    const f = findBlock(d.id);
    if (f && !E.open.has(f.b)) { E.open.add(f.b); if (E.sel.kind === f.sel.kind && (E.sel.id === f.sel.id || E.sel.tab === f.sel.tab)) { E.picked = f.b.id; renderForm(); const el = $('.blk[data-id="' + f.b.id + '"]'); if (el) el.scrollIntoView({ block: "nearest", behavior: "smooth" }); } }
  }
  function applyLayout(d) {
    const v = d.value || {}, reset = d.reset;
    const f = findBlock(d.id), b = f && f.b;
    const p = projectBySlug(d.id);
    const del = (o, ...ks) => ks.forEach((k) => delete o[k]);
    switch (d.kind) {
      case "block":
        if (!b) return;
        if (reset) { del(b, "box", "gapBefore"); if (b.type === "spacer") b.size = 40; }
        else { if (v.col) b.box = v.col; if ("gap" in v) b.gapBefore = v.gap; if ("size" in v) b.size = v.size; }
        break;
      case "side": case "main":
        if (!b) return;
        if (reset) del(b, "sideCol", "mainCol"); else { if (v.side) b.sideCol = v.side; if (v.main) b.mainCol = v.main; }
        break;
      case "text":
        if (!b) return;
        if (reset) { b.column = "left"; b.span = 6; del(b, "start"); } else { b.column = "custom"; b.start = v.col[0]; b.span = v.col[1]; }
        break;
      case "ill":
        if (!b) return;
        if (reset) del(b, "illCol"); else b.illCol = v.col;
        break;
      case "fig": {
        const img = b && (b.images || [])[+d.sub]; if (!img) return;
        img.ratio = reset ? "3:2" : v.ratio;
        break;
      }
      case "car":
        if (!b) return;
        if (reset) del(b, "height"); else b.height = v.height;
        break;
      case "tile":
        if (!p) return;
        p.tile = reset ? { w: 1, h: 1 } : { w: v.w, h: v.h };
        break;
      case "hero-media": case "hero-info":
        if (!p) return;
        p.heroCols = p.heroCols || {};
        if (reset) { delete p.heroCols[d.kind === "hero-media" ? "media" : "info"]; if (d.kind === "hero-media") p.hero.ratio = "3:2"; }
        else { if (v.col) p.heroCols[d.kind === "hero-media" ? "media" : "info"] = v.col; if (v.ratio) p.hero.ratio = v.ratio; }
        if (!Object.keys(p.heroCols).length) delete p.heroCols;
        break;
      case "svc-img": {
        const pg = C().pages.services;
        if (reset) delete pg.imageCols; else pg.imageCols = v.cols;
        break;
      }
      case "connect-form": case "connect-details": {
        const pg = C().pages.connect;
        if (reset) del(pg, "formCol", "detailsCol"); else { if (v["connect-form"]) pg.formCol = v["connect-form"]; if (v["connect-details"]) pg.detailsCol = v["connect-details"]; }
        break;
      }
      default: return;
    }
    changed(true);
    toast(reset ? "Size reset" : "Resized — ⌘Z to undo");
  }

  function fitPreview() {
    const st = $("#pvStage"), fr = frame();
    const W = st.clientWidth, H = st.clientHeight;
    const target = E.device === "desktop" ? Math.max(W, 1280) : E.device === "tablet" ? 834 : 390;
    const framed = E.device !== "desktop";
    const margin = framed ? 16 : 0;
    const scale = Math.min(1, (W - margin * 2) / target);
    fr.style.width = target + "px";
    fr.style.height = (H - margin * 2) / scale + "px";
    fr.style.transform = "scale(" + scale + ")";
    fr.style.left = Math.max(margin, (W - target * scale) / 2) + "px";
    fr.style.top = margin + "px";
    st.classList.toggle("framed", framed);
  }

  /* ------------------------------------------------------------------ selection */
  function routeFor(sel) {
    switch (sel.kind) {
      case "index": return "#/projects";
      case "ethos": return "#/ethos/" + (sel.tab || "");
      case "services": return "#/services";
      case "connect": return "#/connect";
      case "project": { const p = projectById(sel.id); return p ? "#/project/" + p.slug : null; }
      default: return null;
    }
  }
  const projectById = (id) => C().projects.find((p) => p.id === id);
  const tabById = (id) => C().pages.ethos.tabs.find((t) => t.id === id);
  function validateSel() {
    const s = E.sel;
    if (s.kind === "project" && !projectById(s.id)) E.sel = { kind: "index" };
    if (s.kind === "ethos" && !tabById(s.tab)) { const t = C().pages.ethos.tabs[0]; E.sel = t ? { kind: "ethos", tab: t.id } : { kind: "index" }; }
  }
  function select(sel) {
    E.sel = sel; E.picked = null;
    localStorage.setItem("aranya-sel", JSON.stringify(sel));
    renderSide(); renderForm(true);
    navPreview(routeFor(sel));
  }
  function pickBlock(id) {
    let where = null;
    C().projects.forEach((p) => p.blocks.forEach((b) => { if (b.id === id) where = { sel: { kind: "project", id: p.id }, b }; }));
    C().pages.ethos.tabs.forEach((t) => t.blocks.forEach((b) => { if (b.id === id) where = { sel: { kind: "ethos", tab: t.id }, b }; }));
    if (!where) return;
    E.open.add(where.b);
    if (E.sel.kind !== where.sel.kind || E.sel.id !== where.sel.id || E.sel.tab !== where.sel.tab) { E.sel = where.sel; renderSide(); }
    E.picked = id;
    renderForm();
    const el = $('.blk[data-id="' + id + '"]');
    if (el) el.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  /* ------------------------------------------------------------------ top bar */
  function renderTop() {
    const c = $("#conn"); c.innerHTML = "";
    if (E.mode === "server") c.append(h("span", { class: "pill ok", title: "Saving through node server.js" }, h("i"), "Server · saving to site/content"));
    else if (E.mode === "folder") c.append(h("span", { class: "pill ok", title: "Saving straight into the folder" }, h("i"), "Folder · " + E.dirName), h("button", { class: "btn sm ghost", onclick: () => connectFolder() }, "Change"));
    else c.append(h("span", { class: "pill warn" }, h("i"), "Not connected — edits stay in this browser"), h("button", { class: "btn sm", onclick: () => connectFolder() }, "Connect folder…"));
    updateSaveBtn();
  }

  /* ------------------------------------------------------------------ sidebar */
  function renderSide() {
    const s = $("#side"); const top = s.scrollTop; s.innerHTML = "";
    const item = (sel, icon, name, extra) => {
      const on = E.sel.kind === sel.kind && (sel.id ? E.sel.id === sel.id : true) && (sel.tab ? E.sel.tab === sel.tab : !E.sel.tab || sel.kind !== "ethos");
      return h("button", Object.assign({ class: "s-item" + (on ? " on" : ""), onclick: () => select(sel) }, extra || {}), icon, h("span", { class: "nm" }, name));
    };
    const ic = (t) => h("span", { class: "ic" }, t);
    s.append(h("div", { class: "s-group" }, h("div", { class: "s-title" }, "Site"), item({ kind: "settings" }, ic("⚙"), "Settings, nav & footer")));
    const tabs = C().pages.ethos.tabs;
    s.append(h("div", { class: "s-group" }, h("div", { class: "s-title" }, "Pages"),
      item({ kind: "index" }, ic("▦"), "Project index"),
      h("div", { class: "s-item", style: "cursor:default" }, ic("◐"), h("span", { class: "nm" }, "Ethos / About")),
      h("div", { class: "s-sub" }, tabs.map((t) => item({ kind: "ethos", tab: t.id }, ic("·"), t.label || t.id)),
        h("button", { class: "s-item", style: "color:var(--muted)", onclick: addTab }, ic("+"), h("span", { class: "nm" }, "Add tab"))),
      item({ kind: "services" }, ic("☰"), "Services"),
      item({ kind: "connect" }, ic("✉"), "Connect")));

    const projs = C().projects;
    const q = E.search.toLowerCase();
    const grp = h("div", { class: "s-group" }, h("div", { class: "s-title" }, "Projects (" + projs.length + ")", h("button", { class: "btn", onclick: addProject }, "+ New")));
    if (projs.length > 6) {
      const inp = h("input", { class: "s-search", type: "search", placeholder: "Search projects…", value: E.search, oninput: () => { E.search = inp.value; renderSide(); $(".s-search").focus(); } });
      grp.append(inp);
    }
    let dragIdx = -1;
    projs.forEach((p, i) => {
      if (q && !(p.title + " " + p.category + " " + p.location).toLowerCase().includes(q)) return;
      const t = p.thumb && (p.thumb.src || p.thumb.color) ? p.thumb : p.hero || {};
      const sw = h("span", { class: "sw", style: "background-color:" + (t.color || "#ccc") });
      if (t.src) { const u = mediaURL(t.src); if (u) sw.style.backgroundImage = "url(" + JSON.stringify(u) + ")"; else loadBlob(t.src).then(() => { if (E.blobs[t.src] && E.blobs[t.src].url) sw.style.backgroundImage = "url(" + JSON.stringify(E.blobs[t.src].url) + ")"; }); }
      const el = item({ kind: "project", id: p.id }, sw, p.title || "Untitled", { draggable: !q, title: "Drag to reorder" });
      if (p.hidden) el.classList.add("hid");
      el.addEventListener("dragstart", (e) => { dragIdx = i; e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", String(i)); });
      el.addEventListener("dragover", (e) => { e.preventDefault(); const r = el.getBoundingClientRect(); const below = e.clientY > r.top + r.height / 2; el.classList.toggle("drop-below", below); el.classList.toggle("drop-above", !below); });
      el.addEventListener("dragleave", () => el.classList.remove("drop-above", "drop-below"));
      el.addEventListener("drop", (e) => {
        e.preventDefault();
        const from = dragIdx >= 0 ? dragIdx : +e.dataTransfer.getData("text/plain");
        let to = i + (el.classList.contains("drop-below") ? 1 : 0);
        el.classList.remove("drop-above", "drop-below");
        if (from === to || from + 1 === to) return;
        const [m] = projs.splice(from, 1); if (from < to) to--; projs.splice(to, 0, m);
        changed(E.sel.kind === "index"); renderSide();
      });
      grp.append(el);
    });
    s.append(grp);
    s.scrollTop = top;
  }

  /* ------------------------------------------------------------------ field helpers */
  function field(label, control, hint) {
    return h("div", { class: "field" }, label ? h("label", null, label, hint ? h("span", { class: "hint" }, hint) : null) : null, control);
  }
  const row = (cols, ...kids) => h("div", { class: "row", style: "--c:" + cols }, kids);
  function fText(o, k, label, opt = {}) {
    const el = opt.multi ? h("textarea", { class: opt.tall ? "tall" : "", rows: opt.rows || 3 }) : h("input", { type: opt.type || "text" });
    el.value = o[k] == null ? "" : o[k];
    if (opt.ph) el.placeholder = opt.ph;
    el.addEventListener("input", () => {
      let v = el.value;
      if (opt.type === "number") v = v === "" ? "" : +v;
      const old = o[k]; o[k] = v;
      if (opt.onInput) opt.onInput(v, old);
      changed();
    });
    return field(label, el, opt.hint);
  }
  function fLines(o, k, label, opt = {}) {
    const el = h("textarea", { rows: opt.rows || 3 });
    el.value = (o[k] || []).join("\n");
    el.placeholder = opt.ph || "One per line";
    el.addEventListener("input", () => { o[k] = el.value.split("\n").map((x) => x.trim()).filter(Boolean); changed(); });
    return field(label, el, opt.hint || "one per line");
  }
  function fSelect(o, k, label, options, opt = {}) {
    const el = h("select", null, options.map((x) => {
      const [v, l] = Array.isArray(x) ? x : [x, x];
      return h("option", { value: String(v) }, l);
    }));
    const cur = o[k] == null ? (opt.def != null ? opt.def : "") : o[k];
    el.value = String(cur);
    if (el.value !== String(cur) && cur !== "") { el.append(h("option", { value: String(cur) }, String(cur))); el.value = String(cur); }
    el.addEventListener("change", () => {
      let v = el.value;
      if (opt.num) v = +v;
      if (opt.custom && v === "__custom") {
        const c = prompt(opt.custom, String(o[k] || ""));
        if (!c) { el.value = String(o[k] == null ? "" : o[k]); return; }
        v = c.trim();
      }
      o[k] = v; if (opt.onChange) opt.onChange(v);
      changed(opt.structural);
    });
    return field(label, el, opt.hint);
  }
  function fCheck(o, k, label, opt = {}) {
    const el = h("input", { type: "checkbox" });
    // opt.invert: the setting defaults to on, so only an explicit false unticks it
    el.checked = opt.invert ? o[k] !== false : !!o[k];
    el.addEventListener("change", () => { o[k] = el.checked; changed(opt.structural); });
    return h("label", { class: "check" }, el, label);
  }
  function fColor(o, k, label, def) {
    const v = o[k] || def || "#cccccc";
    const pick = h("input", { type: "color", value: /^#[0-9a-f]{6}$/i.test(v) ? v : "#cccccc" });
    const txt = h("input", { type: "text", value: o[k] || "", placeholder: def || "" });
    pick.addEventListener("input", () => { o[k] = pick.value; txt.value = pick.value; changed(); });
    txt.addEventListener("input", () => { o[k] = txt.value; if (/^#[0-9a-f]{6}$/i.test(txt.value)) pick.value = txt.value; changed(); });
    return field(label, h("div", { class: "color" }, pick, txt));
  }
  function fRange(o, k, label, min, max, step, unit, def) {
    const cur = o[k] == null || o[k] === "" ? def : o[k];
    const el = h("input", { type: "range", min, max, step: step || 1, value: cur });
    const out = h("output", null, cur + (unit || ""));
    el.addEventListener("input", () => { o[k] = +el.value; out.textContent = el.value + (unit || ""); changed(); });
    return field(label, h("div", { class: "range" }, el, out));
  }
  function card(key, title, ...kids) {
    const closed = E.closedCards.has(key);
    const c = h("div", { class: "card" + (closed ? " closed" : "") });
    const hd = h("div", { class: "c-h", onclick: () => {
      c.classList.toggle("closed");
      c.classList.contains("closed") ? E.closedCards.add(key) : E.closedCards.delete(key);
      localStorage.setItem("aranya-closed", JSON.stringify([...E.closedCards]));
    } }, h("span", { class: "chev" }, "▾"), title);
    c.append(hd, h("div", { class: "c-b" }, kids));
    return c;
  }
  const note = (html) => h("p", { class: "note", html });
  const subH = (t) => h("div", { class: "sub-h" }, t);

  /* ------------------------------------------------------------------ media field */
  const RATIOS = [["auto", "Original"], "1:1", "4:5", "3:4", "2:3", "4:3", "3:2", "5:3.5", "16:10", "16:9", "2:1", "7:2", "21:9", ["__custom", "Custom…"]];
  function ratioNum(m, fb) {
    let r = (m && m.ratio) || fb || "3:2";
    if (r === "auto") r = (m && m.natural) || fb || "3:2";
    const p = String(r).split(/[:/x]/); const n = parseFloat(p[0]) / (parseFloat(p[1]) || 1);
    return isFinite(n) && n > 0 ? n : 1.5;
  }
  function fMedia(m, label, opt = {}) {
    const kind = opt.kind || "image";
    const accept = kind === "image" ? "image/*" : kind === "video" ? "video/*" : "audio/*";
    const file = h("input", { type: "file", accept, hidden: true });
    const thumb = h("div", { class: "thumb" + (m.fit === "contain" || opt.contain ? " contain" : ""), title: "Click or drop a file to upload" });
    const fname = h("div", { class: "fname" });
    function paint() {
      thumb.innerHTML = "";
      const r = Math.max(0.6, Math.min(2.6, opt.fixedRatio || ratioNum(m, opt.defRatio)));
      thumb.style.aspectRatio = String(r);
      thumb.style.background = m.color || opt.defColor || "#dedbd3";
      if (m.src) {
        const u = mediaURL(m.src);
        if (kind === "image") thumb.append(h("img", { src: u, "data-msrc": m.src, alt: "" }));
        else if (kind === "video" && !/youtu|vimeo/.test(m.src)) thumb.append(h("video", { src: u, "data-msrc": m.src, muted: true }));
        else thumb.append(h("div", { style: "font-size:22px;color:#fff" }, kind === "audio" ? "♪" : "▶"));
      }
      thumb.append(h("div", { class: "up" }, m.src ? "Replace" : "Upload"));
      if (opt.ratio !== false && !opt.fixedRatio) thumb.append(h("span", { class: "tag" }, m.ratio === "auto" ? "original" : (m.ratio || opt.defRatio || "")));
      fname.textContent = m.src ? m.src.replace(/^media\//, "") : "Placeholder colour — no file yet";
    }
    async function doUpload(f) {
      thumb.classList.add("busy");
      try {
        const r = await upload(f, kind);
        m.src = r.path; if (r.natural) m.natural = r.natural;
        paint(); changed(opt.structural);
        if (opt.onUpload) opt.onUpload(r);
        toast("Uploaded " + r.path.replace("media/", ""));
      } catch (e) { if (e.message !== "Not connected") toast("Upload failed: " + e.message, true); }
      thumb.classList.remove("busy");
    }
    file.addEventListener("change", () => { if (file.files[0]) doUpload(file.files[0]); file.value = ""; });
    thumb.addEventListener("click", () => file.click());
    thumb.addEventListener("dragover", (e) => { e.preventDefault(); thumb.classList.add("dragover"); });
    thumb.addEventListener("dragleave", () => thumb.classList.remove("dragover"));
    thumb.addEventListener("drop", (e) => { e.preventDefault(); thumb.classList.remove("dragover"); const f = e.dataTransfer.files[0]; if (f) doUpload(f); });
    paint();
    const btns = h("div", { class: "btns" },
      h("button", { class: "btn sm", onclick: () => file.click() }, m.src ? "Replace" : "Upload"),
      opt.url ? h("button", { class: "btn sm", onclick: () => { const u = prompt(kind === "video" ? "Paste a YouTube / Vimeo link or a video URL" : "Paste a URL", isExt(m.src) ? m.src : ""); if (u != null) { m.src = u.trim(); paint(); changed(); } } }, "Link…") : null,
      h("button", { class: "btn sm ghost", onclick: () => { m.src = ""; delete m.natural; paint(); changed(); } }, "Clear"));
    const ctl = h("div", { class: "ctl" }, fname, btns);
    const r1 = [];
    if (opt.color !== false) r1.push(fColor(m, "color", "Placeholder colour", opt.defColor));
    if (opt.ratio !== false) r1.push(fSelect(m, "ratio", "Size / ratio", RATIOS, { def: opt.defRatio || "3:2", custom: "Ratio as width:height, e.g. 5:4", onChange: paint }));
    if (r1.length) ctl.append(row(r1.length, ...r1));
    const r2 = [];
    if (opt.fit) r2.push(fSelect(m, "fit", "Fit", [["cover", "Fill (crop)"], ["contain", "Fit whole image"]], { def: "cover", onChange: () => thumb.classList.toggle("contain", m.fit === "contain") }));
    if (opt.caption) r2.push(fText(m, "caption", "Caption"));
    if (r2.length) ctl.append(row(r2.length, ...r2));
    if (opt.alt) ctl.append(fText(m, "alt", "Alt text", { hint: "describes the image for screen readers" }));
    return h("div", { class: "field" }, label ? h("label", null, label) : null, h("div", { class: "media" + (opt.compact ? " compact" : "") }, thumb, ctl), file);
  }

  /* ------------------------------------------------------------------ list editor */
  function fList(arr, opt) {
    const wrap = h("div");
    const list = h("div", { class: "list" });
    arr.forEach((it, i) => {
      const open = E.open.has(it);
      const it_el = h("div", { class: "item" + (open ? "" : " closed") });
      const body = h("div", { class: "i-b" });
      let built = false;
      const build = () => { if (!built) { body.append(...[].concat(opt.body(it, i)).filter(Boolean)); built = true; } };
      if (open) build();
      const btn = (t, title, fn, dis, cls) => h("button", { class: "ib " + (cls || ""), title, disabled: !!dis, onclick: (e) => { e.stopPropagation(); fn(); } }, t);
      const hd = h("div", { class: "i-h", onclick: () => {
        const o = it_el.classList.toggle("closed");
        if (!o) { E.open.add(it); build(); } else E.open.delete(it);
      } },
        opt.thumb ? opt.thumb(it) : null,
        h("span", { class: "t" }, opt.label(it, i)),
        btn("↑", "Move up", () => { arr.splice(i - 1, 0, arr.splice(i, 1)[0]); changed(true); }, i === 0),
        btn("↓", "Move down", () => { arr.splice(i + 1, 0, arr.splice(i, 1)[0]); changed(true); }, i === arr.length - 1),
        opt.noDup ? null : btn("⧉", "Duplicate", () => { const c = clone(it); if (opt.onDup) opt.onDup(c); arr.splice(i + 1, 0, c); changed(true); }),
        btn("×", "Remove", async () => { if (opt.confirm && !(await confirmBox("Remove this?", opt.confirm))) return; arr.splice(i, 1); changed(true); }, false, "del"));
      it_el.append(hd, body);
      list.append(it_el);
    });
    wrap.append(list);
    const add = h("div", { class: "add-row" },
      opt.create ? h("button", { class: "btn sm", onclick: () => { const n = opt.create(); arr.push(n); if (opt.openNew !== false) E.open.add(n); changed(true); } }, opt.addLabel || "+ Add") : null,
      opt.extra || null);
    wrap.append(add);
    return wrap;
  }

  function mediaList(arr, opt = {}) {
    const multi = h("input", { type: "file", accept: "image/*", multiple: true, hidden: true });
    multi.addEventListener("change", async () => {
      const files = [...multi.files]; multi.value = "";
      for (const f of files) {
        try { const r = await upload(f, "image"); arr.push({ src: r.path, natural: r.natural, ratio: opt.autoRatio === false ? (opt.defRatio || "3:2") : "auto", color: randColor() }); }
        catch (e) { if (e.message !== "Not connected") toast("Upload failed: " + e.message, true); break; }
      }
      changed(true);
    });
    const thumb = (m) => {
      const t = h("span", { class: "sw", style: "width:26px;height:20px;border-radius:3px;flex:0 0 auto;background:" + (m.color || "#ccc") + " center/cover" });
      if (m.src) { const u = mediaURL(m.src); if (u) t.style.backgroundImage = "url(" + JSON.stringify(u) + ")"; }
      return t;
    };
    return fList(arr, {
      thumb,
      label: (m, i) => h("span", null, (opt.noun || "Image") + " " + (i + 1), h("small", null, (m.ratio === "auto" ? "original" : m.ratio || "") + (m.caption ? " · " + m.caption : ""))),
      body: (m) => fMedia(m, null, { ratio: opt.ratio !== false, fit: opt.fit, caption: opt.caption !== false, alt: true, defRatio: opt.defRatio, compact: true, structural: false }),
      create: () => phImg(opt.defRatio || "3:2"),
      addLabel: "+ Placeholder",
      extra: [h("button", { class: "btn sm", onclick: () => multi.click() }, "Upload images…"), multi]
    });
  }

  /* ------------------------------------------------------------------ block types */
  const BT = {
    text: { label: "Text", desc: "Heading and paragraphs", make: () => ({ heading: "Heading", body: LOREM, column: "left", span: 6, style: "normal" }) },
    images: { label: "Images", desc: "A row or grid of images, with side text", make: () => ({ heading: "Heading", body: LOREM, textPos: "left", textWidth: 4, layout: "row", gap: 10, images: [phImg("2:3"), phImg("2:3"), phImg("2:3")] }) },
    carousel: { label: "Carousel", desc: "Swipeable image strip", make: () => ({ heading: "", body: "", textPos: "top", height: 480, gap: 10, images: [phImg("4:5"), phImg("3:4"), phImg("4:3"), phImg("4:5")] }) },
    illustration: { label: "Interactive illustration", desc: "Hover areas open windows of images / text", make: () => ({ title: "", image: { src: "", color: "#f4f1ec", ratio: "7:2" }, illWidth: 52, background: "#d4d4d4", markers: "touch", popupScale: 84, maxPopupImages: 2, hotspots: [{ id: uid("h"), title: "Area 1", text: LOREM, x: 10, y: 15, w: 22, h: 70, side: "auto", action: "carousel", images: [phImg("4:5")] }] }) },
    video: { label: "Video", desc: "Upload a file or link YouTube / Vimeo", make: () => ({ heading: "", body: "", textPos: "left", textWidth: 4, video: { src: "", color: "#4a4a44", ratio: "16:9", controls: true } }) },
    audio: { label: "Audio", desc: "A sound recording with a cover", make: () => ({ heading: "", body: "", textPos: "left", textWidth: 4, audio: { src: "", title: "Untitled recording", subtitle: "", cover: { src: "", color: randColor() } } }) },
    drawing: { label: "Drawing", desc: "Plans & sections on a clean sheet", make: () => ({ heading: "", body: "", textPos: "none", textWidth: 3, image: { src: "", color: "#f4f2ee", ratio: "16:9" }, background: "#ffffff", frame: true, padding: 24, zoom: true }) },
    process: { label: "Process steps", desc: "Icons joined by arrows", make: () => ({ steps: [1, 2, 3, 4].map((n) => ({ label: "Step " + n, icon: { src: "", color: "#e3e6dc", ratio: "4:3" } })) }) },
    cards: { label: "Cards", desc: "Image cards with titles", make: () => ({ columns: 3, ratio: "4:5", cards: [1, 2, 3].map((n) => ({ image: phImg("4:5"), eyebrow: "0" + n, title: "Title", sub: "Subtitle" })) }) },
    spacer: { label: "Spacer", desc: "Extra vertical space", make: () => ({ size: 60 }) },
    divider: { label: "Divider", desc: "A thin line", make: () => ({}) }
  };
  function blockTitle(b) {
    if (b.type === "illustration") return b.title || (b.hotspots || []).length + " hover areas";
    if (b.type === "cards") return b.heading || (b.cards || []).length + " cards";
    if (b.type === "process") return (b.steps || []).length + " steps";
    if (b.type === "audio") return b.heading || (b.audio && b.audio.title) || "";
    if (b.type === "spacer") return (b.size || 40) + "px";
    if (b.type === "text") return b.heading || (b.body || "").slice(0, 40);
    const n = (b.images || []).length;
    return (b.heading || "") + (n ? (b.heading ? " · " : "") + n + " image" + (n > 1 ? "s" : "") : "");
  }

  async function chooseBlockType() {
    const grid = h("div", { class: "addmenu" });
    const p = dialog("Add a block", grid, [["Cancel", "", null]]);
    Object.keys(BT).forEach((k) => grid.append(h("button", { onclick: () => { $("#dialog").close(); resolveType(k); } }, h("b", null, BT[k].label), h("span", null, BT[k].desc))));
    let resolveType;
    const chosen = new Promise((r) => (resolveType = r));
    return Promise.race([chosen, p.then(() => null)]);
  }
  async function insertBlock(arr, at) {
    const t = await chooseBlockType();
    if (!t) return;
    const b = Object.assign({ id: uid(), type: t }, BT[t].make());
    arr.splice(at, 0, b);
    E.open.add(b); E.picked = b.id;
    changed(true);
    setTimeout(() => { const el = $('.blk[data-id="' + b.id + '"]'); if (el) el.scrollIntoView({ behavior: "smooth", block: "center" }); focusPreviewBlock(b.id); }, 200);
  }

  function blocksEditor(arr) {
    const wrap = h("div", { class: "blocks-list" });
    const ins = (i) => h("div", { class: "ins" }, h("button", { onclick: () => insertBlock(arr, i) }, "+ insert block here"));
    if (!arr.length) wrap.append(h("div", { class: "empty" }, "No blocks yet."));
    arr.forEach((b, i) => { wrap.append(i === 0 ? h("div", { style: "height:6px" }) : ins(i), blockCard(b, i, arr)); });
    wrap.append(h("div", { style: "margin-top:12px" }, h("button", { class: "btn primary", onclick: () => insertBlock(arr, arr.length) }, "+ Add block")));
    return wrap;
  }

  function blockCard(b, i, arr) {
    const open = E.open.has(b);
    const el = h("div", { class: "blk" + (open ? "" : " closed") + (b.hidden ? " hid" : "") + (E.picked === b.id ? " picked" : ""), "data-id": b.id, "data-type": b.type });
    const body = h("div", { class: "b-b" });
    let built = false;
    const build = () => { if (!built) { body.append(...blockForm(b, arr).filter(Boolean)); built = true; } };
    if (open) build();
    const btn = (t, title, fn, dis, cls) => h("button", { class: "ib " + (cls || ""), title, disabled: !!dis, onclick: (e) => { e.stopPropagation(); fn(); } }, t);
    const titleEl = h("span", { class: "t" }, blockTitle(b));
    const hd = h("div", { class: "b-h", onclick: () => {
      const closed = el.classList.toggle("closed");
      if (!closed) { E.open.add(b); build(); focusPreviewBlock(b.id); } else E.open.delete(b);
    } },
      h("span", { class: "ty" }, (BT[b.type] || { label: b.type }).label), titleEl,
      btn("↑", "Move up", () => { arr.splice(i - 1, 0, arr.splice(i, 1)[0]); changed(true); }, i === 0),
      btn("↓", "Move down", () => { arr.splice(i + 1, 0, arr.splice(i, 1)[0]); changed(true); }, i === arr.length - 1),
      btn("⧉", "Duplicate", () => { const c = clone(b); c.id = uid(); delete c.anchor; (c.hotspots || []).forEach((x) => (x.id = uid("h"))); arr.splice(i + 1, 0, c); changed(true); }),
      btn(b.hidden ? "◌" : "◉", b.hidden ? "Show on site" : "Hide on site", () => { b.hidden = !b.hidden; changed(true); }),
      btn("×", "Delete block", async () => { if (await confirmBox("Delete this block?", "This removes the " + (BT[b.type] || {}).label + " block. You can undo with ⌘Z.")) { arr.splice(i, 1); changed(true); } }, false, "del"));
    el.append(hd, body);
    el.addEventListener("input", () => later("bt" + b.id, 200, () => (titleEl.textContent = blockTitle(b))));
    return el;
  }

  function sideText(b, opt = {}) {
    const out = [
      fText(b, "heading", "Heading"),
      fText(b, "body", "Text", { multi: true, rows: 4, hint: "blank line = new paragraph · **bold** · *italic* · [link](url)" }),
      row(2,
        fSelect(b, "textPos", "Text position", [["left", "Left of media"], ["right", "Right of media"], ["top", "Above media"], ["none", "Hide text"]], { def: opt.defPos || "left", onChange: () => { delete b.sideCol; delete b.mainCol; } }),
        fRange(b, "textWidth", "Text width (of 12 columns)", 2, 8, 1, "", 4)),
      row(3,
        fSelect(b, "textGap", "Gap", [["0", "None"], ["1", "1 column"], ["2", "2 columns"]], { def: "1", num: true, onChange: () => { delete b.sideCol; delete b.mainCol; } }),
        fSelect(b, "valign", "Align", [["start", "Top"], ["center", "Middle"], ["end", "Bottom"]], { def: "start" }),
        fSelect(b, "align", "Paragraphs", [["justify", "Justified"], ["left", "Left"]], { def: "justify" }))
    ];
    return out;
  }

  function sizedNote(b) {
    const parts = [];
    if (b.box) parts.push("block: columns " + b.box[0] + "–" + (b.box[0] + b.box[1] - 1));
    if (b.sideCol) parts.push("text: columns " + b.sideCol[0] + "–" + (b.sideCol[0] + b.sideCol[1] - 1));
    if (b.mainCol) parts.push("media: columns " + b.mainCol[0] + "–" + (b.mainCol[0] + b.mainCol[1] - 1));
    if (b.illCol) parts.push("drawing: columns " + b.illCol[0] + "–" + (b.illCol[0] + b.illCol[1] - 1));
    if (b.type === "text" && b.column === "custom") parts.push("text: columns " + b.start + "–" + (+b.start + +b.span - 1));
    if (!parts.length) return null;
    return h("div", { class: "note", style: "display:flex;gap:8px;align-items:center;justify-content:space-between" },
      h("span", null, "Sized with handles — " + parts.join(" · ")),
      h("button", { class: "btn sm", onclick: () => { ["box", "sideCol", "mainCol", "illCol", "start"].forEach((k) => delete b[k]); if (b.column === "custom") b.column = "left"; changed(true); } }, "Reset"));
  }
  function advanced(b) {
    return [subH("Layout & link"), sizedNote(b),
      row(3,
        fSelect(b, "width", "Width", [["wide", "Content width"], ["narrow", "Narrow"], ["full", "Edge to edge"]], { def: b.type === "illustration" ? "full" : "wide" }),
        fText(b, "gapBefore", "Space above (px)", { type: "number", ph: "auto" }),
        fText(b, "anchor", "Anchor name", { ph: b.id })),
      note("Link straight to this block with <code>#/project/&lt;slug&gt;/" + (b.anchor ? slugify(b.anchor) : b.id) + "</code>. Hover areas can jump here too.")];
  }

  function blockForm(b, arr) {
    const F = [];
    switch (b.type) {
      case "text":
        F.push(fText(b, "heading", "Heading"), fText(b, "body", "Text", { multi: true, tall: true, hint: "blank line = new paragraph · **bold** · *italic* · [link](url)" }),
          row(2, fSelect(b, "style", "Style", [["normal", "Normal"], ["lead", "Large serif (intro)"]], { def: "normal" }), fSelect(b, "align", "Paragraphs", [["justify", "Justified"], ["left", "Left"]], { def: "justify" })),
          row(2, fSelect(b, "column", "Position", [["left", "Left"], ["center", "Centre"], ["right", "Right"], ["full", "Full width"], ["custom", "Custom (set with handles)"]], { def: "left" }), fRange(b, "span", "Width (columns)", 1, 12, 1, "", 6)));
        break;
      case "images":
        F.push(...sideText(b), subH("Images"),
          row(3, fSelect(b, "layout", "Layout", [["row", "Row (same height)"], ["grid", "Grid"], ["stack", "Stacked"]], { def: "row", structural: true }),
            fRange(b, "gap", "Gap", 0, 60, 1, "px", 10),
            b.layout === "grid" ? fSelect(b, "columns", "Columns", ["2", "3", "4", "5"], { def: "3", num: true }) : fSelect(b, "align", "Row align", [["start", "Start"], ["end", "End"]], { def: "start" })),
          b.layout === "grid" ? fSelect(b, "ratio", "Grid cell ratio", RATIOS.slice(1, -1), { def: "4:3" }) : note("In a row, every image keeps its ratio and they share one height — pick each image's ratio below to set its size."),
          mediaList(b.images = b.images || [], { fit: true, defRatio: "3:2" }),
          fText(b, "caption", "Caption under the set"));
        break;
      case "carousel":
        F.push(...sideText(b, { defPos: "top" }), subH("Images"),
          row(2, fRange(b, "height", "Height (desktop)", 200, 900, 10, "px", 480), fRange(b, "gap", "Gap", 0, 40, 1, "px", 10)),
          mediaList(b.images = b.images || [], { fit: false, defRatio: "4:3" }));
        break;
      case "video":
        b.video = b.video || {}; b.video.poster = b.video.poster || { src: "" };
        F.push(...sideText(b), subH("Video"),
          fMedia(b.video, null, { kind: "video", url: true, caption: true, defRatio: "16:9", defColor: "#4a4a44" }),
          h("div", null, fCheck(b.video, "autoplay", "Autoplay (muted)"), fCheck(b.video, "loop", "Loop"), fCheck(b.video, "muted", "Muted"), fCheck(b.video, "controls", "Show controls", { invert: true })),
          fMedia(b.video.poster, "Poster image (shown before playing)", { ratio: false, color: false }));
        break;
      case "audio":
        b.audio = b.audio || {}; b.audio.cover = b.audio.cover || { src: "" };
        F.push(...sideText(b), subH("Audio"),
          fMedia(b.audio, "Audio file", { kind: "audio", ratio: false, color: false, url: true, fixedRatio: 3 }),
          row(2, fText(b.audio, "title", "Title"), fText(b.audio, "subtitle", "Subtitle / duration")),
          fMedia(b.audio.cover, "Cover image", { ratio: false, fixedRatio: 1 }));
        break;
      case "drawing":
        b.image = b.image || { src: "" };
        F.push(...sideText(b, { defPos: "none" }), subH("Drawing"),
          fMedia(b.image, null, { caption: true, contain: true, defRatio: "16:9", defColor: "#f4f2ee" }),
          row(2, fColor(b, "background", "Sheet colour", "#ffffff"), fRange(b, "padding", "Padding", 0, 80, 2, "px", 0)),
          h("div", null, fCheck(b, "frame", "Thin frame"), fCheck(b, "zoom", "Click to enlarge", { invert: true })));
        break;
      case "illustration":
        b.image = b.image || { src: "" };
        F.push(fText(b, "title", "Small label", { ph: "e.g. Long section" }),
          fMedia(b.image, "Illustration", { defRatio: "7:2", defColor: "#f4f1ec", structural: true, fit: true }),
          row(2, fRange(b, "illWidth", "Drawing width", 25, 100, 1, "%", 52), fColor(b, "background", "Background", "#d4d4d4")),
          row(2, fRange(b, "popupScale", "Window size", 40, 100, 1, "%", 84), fSelect(b, "maxPopupImages", "Images per window", ["1", "2", "3", "4"], { def: "2", num: true })),
          row(2, fSelect(b, "markers", "Hint dots", [["touch", "On phones & tablets"], ["always", "Always"], ["never", "Never"]], { def: "touch" }), fText(b, "padding", "Stage padding (px)", { type: "number", ph: "auto" })),
          fCheck(b, "showAreas", "Outline the hover areas on the site"),
          subH("Hover areas"), hotspotEditor(b, arr));
        break;
      case "process":
        F.push(fList(b.steps = b.steps || [], {
          label: (s, i) => (i + 1) + ". " + String(s.label || "").replace(/\n/g, " "),
          body: (s) => [fText(s, "label", "Label", { multi: true, rows: 2, hint: "line break allowed" }), fMedia(s.icon = s.icon || { src: "" }, "Icon", { defRatio: "4:3", defColor: "#e3e6dc" })],
          create: () => ({ label: "New step", icon: { src: "", color: "#e3e6dc", ratio: "4:3" } }), addLabel: "+ Add step"
        }));
        break;
      case "cards":
        F.push(fText(b, "heading", "Heading (optional)"),
          row(2, fSelect(b, "columns", "Columns", ["2", "3", "4"], { def: "3", num: true }), fSelect(b, "ratio", "Image ratio", RATIOS.slice(1, -1).concat([["3:3.9", "Tall card"]]), { def: "4:5" })),
          fList(b.cards = b.cards || [], {
            label: (c, i) => (i + 1) + ". " + (c.title || "Card"),
            thumb: (c) => h("span", { class: "sw", style: "width:22px;height:22px;border-radius:3px;flex:0 0 auto;background:" + ((c.image || {}).color || "#ccc") }),
            body: (c) => [fMedia(c.image = c.image || { src: "" }, "Image", { ratio: false, fixedRatio: ratioNum({ ratio: b.ratio }, "4:5") }),
              row(2, fText(c, "eyebrow", "Small line above"), fText(c, "title", "Title")),
              fText(c, "sub", "Small line below"), fText(c, "body", "Text", { multi: true, rows: 2 }),
              fText(c, "link", "Link (optional)", { ph: "#/project/lohtse or https://…" })],
            create: () => ({ image: phImg("4:5"), eyebrow: "", title: "Title", sub: "" }), addLabel: "+ Add card"
          }));
        break;
      case "spacer": F.push(fRange(b, "size", "Height", 0, 300, 4, "px", 40)); break;
      case "divider": F.push(note("A thin horizontal line.")); break;
    }
    F.push(...advanced(b));
    return F;
  }

  /* ------------------------------------------------------------------ hotspot editor */
  function hotspotEditor(b, arr) {
    const root = h("div", { class: "hse" });
    const spots = (b.hotspots = b.hotspots || []);
    const actions = [["carousel", "Open images as a carousel"], ["scroll", "Jump to a block on this page"], ["link", "Open a link / page"], ["none", "Hover only"]];

    function draw() {
      root.innerHTML = "";
      let sel = E.hsSel.has(b) ? E.hsSel.get(b) : spots.length ? 0 : -1;
      if (sel >= spots.length) sel = spots.length - 1;
      const img = b.image || {};
      const canvas = h("div", { class: "hse-canvas", style: "aspect-ratio:" + ratioNum(img, "7:2") + ";background:" + (img.color || "#f4f1ec") });
      if (img.src) canvas.append(h("img", { src: mediaURL(img.src), "data-msrc": img.src, alt: "" }));
      spots.forEach((s, i) => {
        canvas.append(h("div", { class: "hr" + (i === sel ? " sel" : ""), "data-i": i, style: `left:${s.x}%;top:${s.y}%;width:${s.w}%;height:${s.h}%` },
          h("span", null, (i + 1) + (s.title ? " · " + s.title : "")), h("i", { class: "hdl", "data-h": "1" })));
      });
      root.append(h("div", { class: "hse-wrapper", style: "--stage:" + (b.background || "#d4d4d4") }, canvas),
        note("Drag on the drawing to add an area. Drag an area to move it; drag its corner to resize."));

      // pointer interactions
      let drag = null;
      const pct = (e) => { const r = canvas.getBoundingClientRect(); return { x: Math.max(0, Math.min(100, (e.clientX - r.left) / r.width * 100)), y: Math.max(0, Math.min(100, (e.clientY - r.top) / r.height * 100)) }; };
      canvas.addEventListener("pointerdown", (e) => {
        const p = pct(e);
        const rectEl = e.target.closest(".hr");
        canvas.setPointerCapture(e.pointerId);
        if (rectEl) {
          const i = +rectEl.dataset.i; const s = spots[i];
          if (i !== sel) { E.hsSel.set(b, i); }
          drag = { mode: e.target.dataset.h ? "resize" : "move", i, el: rectEl, p0: p, s0: { ...s } };
          $$(".hr", canvas).forEach((x) => x.classList.toggle("sel", x === rectEl));
        } else {
          const g = h("div", { class: "hr ghost sel" }); canvas.append(g);
          drag = { mode: "draw", p0: p, el: g };
        }
      });
      canvas.addEventListener("pointermove", (e) => {
        if (!drag) return;
        const p = pct(e), d = drag;
        let r;
        if (d.mode === "draw") r = { x: Math.min(p.x, d.p0.x), y: Math.min(p.y, d.p0.y), w: Math.abs(p.x - d.p0.x), h: Math.abs(p.y - d.p0.y) };
        else if (d.mode === "move") { const s0 = d.s0; r = { x: Math.max(0, Math.min(100 - s0.w, s0.x + p.x - d.p0.x)), y: Math.max(0, Math.min(100 - s0.h, s0.y + p.y - d.p0.y)), w: s0.w, h: s0.h }; }
        else { const s0 = d.s0; r = { x: s0.x, y: s0.y, w: Math.max(2, Math.min(100 - s0.x, s0.w + p.x - d.p0.x)), h: Math.max(2, Math.min(100 - s0.y, s0.h + p.y - d.p0.y)) }; }
        d.r = r;
        Object.assign(d.el.style, { left: r.x + "%", top: r.y + "%", width: r.w + "%", height: r.h + "%" });
      });
      const end = () => {
        const d = drag; drag = null;
        if (!d) return;
        const round = (v) => Math.round(v * 10) / 10;
        if (d.mode === "draw") {
          if (d.r && d.r.w > 1.5 && d.r.h > 1.5) {
            spots.push({ id: uid("h"), title: "Area " + (spots.length + 1), text: "", x: round(d.r.x), y: round(d.r.y), w: round(d.r.w), h: round(d.r.h), side: "auto", action: "carousel", images: [phImg("4:5")] });
            E.hsSel.set(b, spots.length - 1);
            changed();
          }
        } else if (d.r) {
          Object.assign(spots[d.i], { x: round(d.r.x), y: round(d.r.y), w: round(d.r.w), h: round(d.r.h) });
          changed();
        }
        draw();
      };
      canvas.addEventListener("pointerup", end);
      canvas.addEventListener("pointercancel", end);

      // chips
      const chips = h("div", { class: "hse-chips" }, spots.map((s, i) =>
        h("button", { class: "chip" + (i === sel ? " on" : ""), onclick: () => { E.hsSel.set(b, i); draw(); } }, (i + 1) + ". " + (s.title || "Area"))));
      root.append(chips);
      if (sel < 0) { root.append(note("No hover areas yet.")); return; }

      const s = spots[sel];
      s.images = s.images || [];
      const targets = arr.filter((x) => x !== b).map((x) => [x.id, (BT[x.type] || {}).label + " — " + (blockTitle(x) || x.id)]);
      const form = h("div", { class: "hse-form" },
        h("div", { style: "display:flex;justify-content:space-between;align-items:center;margin-bottom:8px" }, h("b", null, "Area " + (sel + 1)),
          h("span", null,
            h("button", { class: "btn sm ghost", onclick: () => { const c = clone(s); c.id = uid("h"); c.x = Math.min(90, c.x + 3); c.y = Math.min(90, c.y + 3); spots.splice(sel + 1, 0, c); E.hsSel.set(b, sel + 1); changed(); draw(); } }, "Duplicate"),
            h("button", { class: "btn sm danger", onclick: () => { spots.splice(sel, 1); E.hsSel.set(b, Math.max(0, sel - 1)); changed(); draw(); } }, "Delete"))),
        fText(s, "title", "Title", { onInput: () => { const c = $$(".chip", chips)[sel]; if (c) c.textContent = (sel + 1) + ". " + s.title; const l = $$(".hr span", canvas)[sel]; if (l) l.textContent = (sel + 1) + " · " + s.title; } }),
        fText(s, "text", "Text", { multi: true, rows: 3 }),
        row(2, fSelect(s, "action", "On click", actions, { def: "carousel", onChange: () => draw() }), fSelect(s, "side", "Text sits", [["auto", "Auto"], ["left", "Left of images"], ["right", "Right of images"]], { def: "auto" })),
        s.action === "scroll" ? fSelect(s, "target", "Jump to", [["", "— choose a block —"]].concat(targets)) : null,
        s.action === "carousel" ? fSelect(s, "target", "Carousel images", [["", "This area's images (below)"]].concat(arr.filter((x) => x !== b && (x.type === "images" || x.type === "carousel")).map((x) => [x.id, "Images from: " + (BT[x.type] || {}).label + " — " + (blockTitle(x) || x.id)]))) : null,
        s.action === "link" ? fText(s, "url", "Link", { ph: "#/project/mirabel-house or https://…" }) : null,
        fText(s, "cta", "Prompt text in the window", { ph: "auto, e.g. “View 3 images”" }),
        row(4, ...["x", "y", "w", "h"].map((k) => fText(s, k, { x: "Left %", y: "Top %", w: "Width %", h: "Height %" }[k], { type: "number", onInput: () => { const el = $$(".hr", canvas)[sel]; if (el) Object.assign(el.style, { left: s.x + "%", top: s.y + "%", width: s.w + "%", height: s.h + "%" }); } }))),
        subH("Window images"),
        note("The first " + (b.maxPopupImages || 2) + " appear in the hover window; all of them appear in the carousel."),
        mediaList(s.images, { defRatio: "4:5", fit: false }));
      root.append(form);
    }
    draw();
    return root;
  }

  /* ------------------------------------------------------------------ forms per section */
  function head(title, sub, ...actions) {
    return h("div", { class: "f-head" }, h("h2", null, title, sub ? h("span", { class: "sub" }, "  " + sub) : null), actions);
  }

  function formSettings() {
    const s = C().settings, st = s.studio, so = st.socials;
    return [head("Site settings"), h("div", { class: "f-body" },
      card("set-id", "Identity",
        row(2, fText(s, "siteTitle", "Browser tab title"), fText(s, "logoText", "Logo text")),
        fMedia(s.logo, "Header logo image (optional — replaces the logo text)", { ratio: false, color: false, contain: true, fixedRatio: 3 }),
        fMedia(s.logoMark, "Footer mark", { ratio: false, contain: true, fixedRatio: 1, defColor: "#e6e6e6" }),
        fSelect(s, "home", "Home page", [["projects", "Project index (until the landing page is designed)"], ["ethos", "Ethos / About"], ["services", "Services"]], { def: "projects" })),
      card("set-nav", "Navigation",
        fList(s.nav, {
          label: (n) => n.label + (n.url ? "  ↗" : ""),
          body: (n) => [fText(n, "label", "Label"),
            fSelect(n, "route", "Goes to", [["#/ethos", "Ethos / About"], ["#/services", "Services"], ["#/projects", "Projects"], ["#/connect", "Connect"], ["", "External link (below)"]], { def: n.url ? "" : "#/projects" }),
            fText(n, "url", "External link", { ph: "https://… (leave empty for a page)" })],
          create: () => ({ label: "New link", route: "#/projects" }), addLabel: "+ Add link"
        })),
      card("set-studio", "Studio & contact details",
        note("Used in the footer and on the Connect page."),
        fList(st.locations, {
          label: (l) => l.name || "Location",
          body: (l) => [fText(l, "name", "Name"), fText(l, "address", "Address", { multi: true, rows: 2 }), fText(l, "mapUrl", "Google Maps link")],
          create: () => ({ name: "New studio", address: "", mapUrl: "" }), addLabel: "+ Add location"
        }),
        h("div", { style: "height:10px" }),
        row(2, fText(st, "email", "Email"), fText(st, "whatsapp", "WhatsApp number")),
        row(2, fLines(st, "phones", "Phone numbers"), fLines(st, "hours", "Office hours")),
        row(2, fText(so.instagram, "handle", "Instagram handle"), fText(so.instagram, "url", "Instagram link")),
        row(2, fText(so, "linkedin", "LinkedIn link"), fText(so, "facebook", "Facebook link"))),
      card("set-foot", "Footer", fText(s, "copyright", "Copyright line")),
      card("set-up", "Uploads (this browser)",
        note("Large photos are scaled down before they're saved into <code>site/media/</code>, which keeps the site fast."),
        h("label", { class: "check" }, h("input", { type: "checkbox", checked: E.prefs.resize, onchange: (e) => { E.prefs.resize = e.target.checked; savePrefs(); } }), "Resize large images"),
        row(2, field("Longest side (px)", h("input", { type: "number", value: E.prefs.max, oninput: (e) => { E.prefs.max = +e.target.value || 2400; savePrefs(); } })),
          field("JPEG quality", h("input", { type: "number", step: "0.01", min: "0.5", max: "1", value: E.prefs.quality, oninput: (e) => { E.prefs.quality = +e.target.value || 0.86; savePrefs(); } })))))];
  }

  function formIndex() {
    const pg = C().pages.projects;
    const planner = h("div", { class: "planner" });
    let dragFrom = -1;
    C().projects.forEach((p, i) => {
      const t = p.thumb && (p.thumb.src || p.thumb.color) ? p.thumb : p.hero || {};
      const tile = p.tile = p.tile || { w: 1, h: 1 };
      const tw = Math.max(1, Math.min(3, +tile.w || 1)), th = Math.max(1, Math.min(3, +tile.h || 1));
      const el = h("div", { class: "pt" + (p.hidden ? " hid" : ""), draggable: true, title: p.title + " — drag to reorder, double-click to edit",
        style: "background-color:" + (t.color || "#bbb") + ";grid-column:span " + tw + ";grid-row:span " + th + ";aspect-ratio:" + tw + " / " + th },
        h("span", null, p.title),
        h("div", { class: "sz" }, [[1, 1], [2, 1], [1, 2], [2, 2], [3, 2]].map(([w, hh]) =>
          h("button", { class: tw === w && th === hh ? "on" : "", title: "Tile size", onclick: (e) => { e.stopPropagation(); p.tile = { w, h: hh }; changed(true); } }, w + "×" + hh))));
      if (t.src) { const u = mediaURL(t.src); if (u) el.style.backgroundImage = "url(" + JSON.stringify(u) + ")"; }
      el.addEventListener("dblclick", () => select({ kind: "project", id: p.id }));
      el.addEventListener("dragstart", () => (dragFrom = i));
      el.addEventListener("dragover", (e) => { e.preventDefault(); el.classList.add("over"); });
      el.addEventListener("dragleave", () => el.classList.remove("over"));
      el.addEventListener("drop", (e) => { e.preventDefault(); el.classList.remove("over"); if (dragFrom < 0 || dragFrom === i) return; const arr = C().projects; arr.splice(i, 0, arr.splice(dragFrom, 1)[0]); changed(true); renderSide(); });
      planner.append(el);
    });
    return [head("Project index", "#/projects"), h("div", { class: "f-body" },
      card("ix-text", "Page text", fText(pg, "title", "Title"), fText(pg, "subtitle", "Subtitle", { multi: true, rows: 2 }), fText(pg, "sortLabel", "Sort label")),
      card("ix-grid", "Grid — order & tile sizes",
        note("Drag tiles to reorder. Hover a tile for quick sizes, or turn on <b>Resize</b> and drag a tile's corner in the preview (up to 3×3). Double-click to edit the project."),
        planner),
      card("ix-filters", "Filters",
        note("Each group becomes a “Sort By” tab; its tags become the pill buttons. Tick tags on each project to place it."),
        fList(pg.filterGroups, {
          label: (g) => h("span", null, g.name || "Group", h("small", null, (g.tags || []).join(", "))),
          body: (g) => [fText(g, "name", "Group name", { onInput: (v, old) => { C().projects.forEach((p) => { if (p.tags && old in p.tags) { p.tags[v] = p.tags[old]; delete p.tags[old]; } }); } }), fLines(g, "tags", "Tags")],
          create: () => ({ name: "New group", tags: [] }), addLabel: "+ Add filter group"
        })))];
  }

  function addTab() {
    const tabs = C().pages.ethos.tabs;
    let id = "tab-" + (tabs.length + 1);
    while (tabById(id)) id += "x";
    tabs.push({ id, label: "New tab", blocks: [Object.assign({ id: uid(), type: "text" }, BT.text.make())] });
    changed(); select({ kind: "ethos", tab: id });
  }

  function formEthos() {
    const pg = C().pages.ethos;
    const tab = tabById(E.sel.tab);
    if (!tab) return [head("Ethos / About"), h("div", { class: "empty" }, "No tabs yet.")];
    const i = pg.tabs.indexOf(tab);
    return [head("Ethos — " + (tab.label || tab.id), "#/ethos/" + tab.id,
      h("button", { class: "btn sm", title: "Move tab left", disabled: i === 0, onclick: () => { pg.tabs.splice(i - 1, 0, pg.tabs.splice(i, 1)[0]); changed(true); } }, "←"),
      h("button", { class: "btn sm", title: "Move tab right", disabled: i === pg.tabs.length - 1, onclick: () => { pg.tabs.splice(i + 1, 0, pg.tabs.splice(i, 1)[0]); changed(true); } }, "→"),
      h("button", { class: "btn sm danger", onclick: async () => { if (await confirmBox("Delete this tab?", "“" + tab.label + "” and its blocks will be removed.")) { pg.tabs.splice(i, 1); changed(); validateSel(); select(E.sel); } } }, "Delete")),
      h("div", { class: "f-body" },
        card("et-tab", "Tab",
          row(2, fText(tab, "label", "Tab label"), fText(tab, "id", "Address", { hint: "#/ethos/…", onInput: (v) => { E.sel.tab = v; localStorage.setItem("aranya-sel", JSON.stringify(E.sel)); later("nav", 500, () => navPreview(routeFor(E.sel))); } })),
          h("label", { class: "check" }, h("input", { type: "checkbox", checked: pg.defaultTab === tab.id, onchange: (e) => { pg.defaultTab = e.target.checked ? tab.id : ""; changed(); } }), "Open this tab first when visiting Ethos")),
        subH("Blocks"), blocksEditor(tab.blocks))];
  }

  function formServices() {
    const pg = C().pages.services;
    return [head("Services", "#/services"), h("div", { class: "f-body" },
      card("sv-text", "Page text", fText(pg, "eyebrow", "Small line above"), fText(pg, "title", "Title"), fText(pg, "intro", "Intro", { multi: true, rows: 2 })),
      card("sv-layout", "Card layout", fRange(pg, "imageCols", "Image width (of 12 columns)", 2, 9, 1, "", 4)),
      card("sv-items", "Services",
        fList(pg.items, {
          label: (s, i) => (i < 9 ? "0" : "") + (i + 1) + " | " + (s.title || "Service"),
          thumb: (s) => h("span", { class: "sw", style: "width:30px;height:18px;border-radius:3px;flex:0 0 auto;background:" + ((s.image || {}).color || "#ccc") }),
          body: (s) => [fText(s, "title", "Title"), fText(s, "text", "Description", { multi: true, rows: 3 }), fMedia(s.image = s.image || { src: "" }, "Image", { ratio: false, fixedRatio: 16 / 9 }), fText(s, "link", "Link (optional)", { ph: "#/projects" })],
          create: () => ({ title: "New service", text: "", image: phImg("16:9") }), addLabel: "+ Add service"
        })))];
  }

  function formConnect() {
    const pg = C().pages.connect;
    return [head("Connect", "#/connect"), h("div", { class: "f-body" },
      card("cn-text", "Page text", fText(pg, "eyebrow", "Small line above"), fText(pg, "title", "Title"), fText(pg, "intro", "Intro", { multi: true, rows: 2 })),
      card("cn-form", "Enquiry form",
        row(2, fLines(pg, "reasons", "“Reason for reaching out” options", { rows: 5 }), fLines(pg, "projectTypes", "“Project type” options", { rows: 5 })),
        row(2, fText(pg, "submitLabel", "Button label"), fText(pg, "maxChars", "Message length limit", { type: "number" })),
        fText(pg, "formEndpoint", "Form endpoint (optional)", { ph: "https://formspree.io/f/xxxxxx" }),
        note("Leave the endpoint empty and the form opens the visitor's email app addressed to you. Paste a Formspree / Getform URL to receive enquiries directly."),
        row(2, fText(pg, "recipient", "Send to email", { ph: C().settings.studio.email || "" }), fText(pg, "successMessage", "Thank-you message"))),
      (pg.formCol || pg.detailsCol) ? card("cn-layout", "Layout", note("The form and details columns were sized with handles."), h("button", { class: "btn sm", onclick: () => { delete pg.formCol; delete pg.detailsCol; changed(true); } }, "Reset columns")) : null,
      card("cn-details", "Addresses, phone & socials", note("These live in <b>Site settings → Studio & contact details</b> so the footer and this page stay in sync."),
        h("button", { class: "btn sm", onclick: () => select({ kind: "settings" }) }, "Open site settings")))];
  }

  function addProject() {
    const n = C().projects.length + 1;
    let slug = "new-project", k = 2;
    while (C().projects.some((p) => p.slug === slug)) slug = "new-project-" + k++;
    const color = randColor();
    const p = {
      id: uid("p"), slug, title: "New project", category: "", location: "", year: String(new Date().getFullYear()), subtitle: "", hidden: false,
      tile: { w: 1, h: 1 }, thumb: { src: "", color }, hero: { src: "", color, ratio: "3:2" },
      meta: [{ label: "Location", value: "" }, { label: "Typology", value: "" }, { label: "Area", value: "" }], tags: {},
      blocks: [Object.assign({ id: uid(), type: "images" }, BT.images.make())]
    };
    C().projects.unshift(p);
    changed(); select({ kind: "project", id: p.id });
    toast("Project " + n + " added at the top of the grid");
  }

  function formProject() {
    const p = projectById(E.sel.id);
    const all = C().projects, i = all.indexOf(p);
    const uniqueSlug = (s) => { let base = slugify(s) || "project", out = base, k = 2; while (all.some((x) => x !== p && x.slug === out)) out = base + "-" + k++; return out; };
    const slugField = fText(p, "slug", "Address", { hint: "#/project/…", onInput: (v) => { p.slug = slugify(v); later("nav", 500, () => navPreview(routeFor(E.sel))); } });
    const groups = C().pages.projects.filterGroups || [];
    const tagsUI = groups.map((g) => {
      const cur = (p.tags[g.name] = p.tags[g.name] || []);
      return field(g.name, h("div", { class: "chips" }, (g.tags || []).map((t) => h("button", { class: "chip" + (cur.includes(t) ? " on" : ""), onclick: (e) => {
        const k = cur.indexOf(t); k > -1 ? cur.splice(k, 1) : cur.push(t);
        e.target.classList.toggle("on", k < 0); changed();
      } }, t))));
    });
    const tile = (p.tile = p.tile || { w: 1, h: 1 });
    return [head(p.title || "Untitled", "#/project/" + p.slug,
      h("button", { class: "btn sm", onclick: () => { const c = clone(p); c.id = uid("p"); c.title += " (copy)"; c.slug = uniqueSlug(c.title); c.blocks.forEach((b) => (b.id = uid())); all.splice(i + 1, 0, c); changed(); select({ kind: "project", id: c.id }); } }, "Duplicate"),
      h("button", { class: "btn sm danger", onclick: async () => { if (await confirmBox("Delete “" + p.title + "”?", "The project and its blocks will be removed (uploaded files stay in the media folder). You can undo with ⌘Z.")) { all.splice(i, 1); changed(); select({ kind: "index" }); } } }, "Delete")),
      h("div", { class: "f-body" },
        card("pr-basics", "Basics",
          fText(p, "title", "Title", { onInput: (v, old) => { if (!p.slug || p.slug === slugify(old) || /^new-project/.test(p.slug)) { p.slug = uniqueSlug(v); slugField.querySelector("input").value = p.slug; later("nav", 600, () => navPreview(routeFor(E.sel))); } $(".f-head h2").firstChild.textContent = v || "Untitled"; } }),
          row(2, slugField, fText(p, "year", "Year")),
          row(2, fText(p, "category", "Category", { hint: "small line on the tile" }), fText(p, "location", "Location")),
          fText(p, "subtitle", "Subtitle (optional)"),
          fCheck(p, "hidden", "Hide this project from the site (draft)")),
        card("pr-tile", "Index tile & filters",
          fMedia(p.thumb, "Thumbnail", { ratio: false, fixedRatio: tile.w / tile.h }),
          field("Tile size", h("div", { class: "chips" }, [[1, 1, "Square"], [2, 1, "Wide 2×1"], [1, 2, "Tall 1×2"], [2, 2, "Big 2×2"], [3, 2, "Huge 3×2"]].map(([w, hh, l]) =>
            h("button", { class: "chip" + (tile.w === w && tile.h === hh ? " on" : ""), onclick: () => { p.tile = { w, h: hh }; changed(true); } }, l))), "or drag its corner in Resize mode"),
          tagsUI.length ? tagsUI : note("Add filter groups on the Project index page.")),
        card("pr-hero", "Header",
          p.heroCols ? h("div", { class: "note", style: "display:flex;gap:8px;align-items:center;justify-content:space-between" }, h("span", null, "Header sized with handles"), h("button", { class: "btn sm", onclick: () => { delete p.heroCols; changed(true); } }, "Reset")) : null,
          fMedia(p.hero, "Main image", { defRatio: "3:2", alt: true }),
          subH("Details beside the title"),
          fList(p.meta, {
            label: (m) => h("span", null, m.label || "—", h("small", null, m.value || "")), noDup: true,
            body: (m) => row(2, fText(m, "label", "Label"), fText(m, "value", "Value")),
            create: () => ({ label: "Label", value: "" }), addLabel: "+ Add detail"
          })),
        subH("Page blocks"),
        blocksEditor(p.blocks))];
  }

  function renderForm(resetScroll) {
    const f = $("#form");
    const top = f.scrollTop;
    f.innerHTML = "";
    validateSel();
    const k = E.sel.kind;
    const parts = k === "settings" ? formSettings() : k === "index" ? formIndex() : k === "ethos" ? formEthos() : k === "services" ? formServices() : k === "connect" ? formConnect() : formProject();
    f.append(...parts);
    f.scrollTop = resetScroll ? 0 : top;
  }
  function renderAll() { renderTop(); renderSide(); renderForm(); }

  /* ------------------------------------------------------------------ boot */
  async function boot() {
    let content = null;
    if (/^https?:/.test(location.protocol)) {
      try {
        const st = await fetch("/api/status", { cache: "no-store" });
        if (st.ok && (await st.json()).app === "aranya") {
          content = await (await fetch("/api/content", { cache: "no-store" })).json();
          E.mode = "server";
        }
      } catch (e) { /* no server */ }
    }
    if (!content && window.ARANYA_CONTENT) content = clone(window.ARANYA_CONTENT);
    if (!content) content = { settings: {}, pages: {}, projects: [] };
    E.content = normalize(content);
    E.savedJSON = JSON.stringify(E.content);
    E.lastSnap = E.savedJSON;

    try { const s = JSON.parse(localStorage.getItem("aranya-sel") || "null"); if (s) E.sel = s; } catch (e) { /* ignore */ }
    validateSel();
    const fw = +localStorage.getItem("aranya-formw"); if (fw) document.documentElement.style.setProperty("--form-w", fw + "px");
    renderAll();
    frame().src = "../site/index.html?preview=1" + (routeFor(E.sel) || "#/projects");

    // a folder connected in an earlier session?
    if (E.mode === "none") {
      const root = await idb("get", "root");
      if (root && root.queryPermission) {
        if ((await root.queryPermission({ mode: "readwrite" })) === "granted") connectFolder(root);
        else showBanner(h("span", null, "Reconnect to your site folder “" + root.name + "” to save and upload."), h("button", { class: "btn", onclick: () => { hideBanner(); connectFolder(root); } }, "Reconnect"), h("button", { class: "btn ghost", onclick: hideBanner }, "Not now"));
      }
    }
    // unsaved work from last time?
    try {
      const d = JSON.parse(localStorage.getItem("aranya-draft") || "null");
      if (d && d.json && d.json !== E.savedJSON && d.base === hash(E.savedJSON)) {
        showBanner(h("span", null, "You have unsaved edits from " + new Date(d.t).toLocaleString() + "."),
          h("button", { class: "btn", onclick: () => { hideBanner(); E.undo.push(E.lastSnap); restore(d.json); toast("Edits restored — remember to save"); } }, "Restore them"),
          h("button", { class: "btn ghost", onclick: () => { hideBanner(); localStorage.removeItem("aranya-draft"); } }, "Discard"));
      }
    } catch (e) { /* ignore */ }
  }
  function showBanner(...kids) { const b = $("#banner"); b.innerHTML = ""; b.append(...kids); b.hidden = false; }
  function hideBanner() { $("#banner").hidden = true; }

  /* ------------------------------------------------------------------ chrome wiring */
  $("#saveBtn").onclick = save;
  $("#undoBtn").onclick = undo;
  $("#redoBtn").onclick = redo;
  $$("#modes button").forEach((b) => b.onclick = () => toggleMode(b.dataset.mode));
  sendModes();
  $$("#devices button").forEach((b) => b.onclick = () => { E.device = b.dataset.dev; $$("#devices button").forEach((x) => x.classList.toggle("on", x === b)); fitPreview(); });
  new ResizeObserver(fitPreview).observe($("#pvStage"));
  $("#moreBtn").onclick = (e) => { e.stopPropagation(); $("#moreMenu").hidden = !$("#moreMenu").hidden; };
  document.addEventListener("click", () => ($("#moreMenu").hidden = true));
  $("#moreMenu").onclick = async (e) => {
    const a = e.target.dataset.act; if (!a) return;
    $("#moreMenu").hidden = true;
    if (a === "open-site") window.open("../site/index.html" + (routeFor(E.sel) || ""), "_blank");
    if (a === "export-json") download("site.json", jsonText());
    if (a === "export-js") download("content.js", jsText());
    if (a === "import") $("#importInput").click();
    if (a === "reload") {
      if (E.dirty && !(await confirmBox("Reload from disk?", "Unsaved changes in the editor will be replaced.", "Reload"))) return;
      if (E.mode === "folder") { E.dirty = false; connectFolder(await idb("get", "root")); }
      else if (E.mode === "server") { const c = normalize(await (await fetch("/api/content", { cache: "no-store" })).json()); E.savedJSON = JSON.stringify(c); restore(E.savedJSON); }
      else toast("Connect a folder first", true);
    }
    if (a === "help") dialog("How saving works",
      "<p><b>Server</b> — run <code>node server.js</code> in the project folder and open <code>http://localhost:4321</code>. Save writes <code>site/content/site.json</code> and uploads go to <code>site/media/</code>. Works in every browser.</p>" +
      "<p><b>Folder</b> — open <code>editor/index.html</code> in Chrome or Edge, click <b>Connect folder</b> and pick the project folder. The editor then reads and writes the files directly; it remembers the folder next time.</p>" +
      "<p><b>Not connected</b> — you can still edit; your work is kept in this browser and can be downloaded from the More menu.</p>" +
      "<p>The finished site is everything inside <code>site/</code> — upload that folder to any static host (GitHub Pages, Netlify, your own server).</p>");
  };
  $("#importInput").addEventListener("change", async (e) => {
    const f = e.target.files[0]; e.target.value = ""; if (!f) return;
    try { const c = normalize(JSON.parse(await f.text())); E.undo.push(E.lastSnap); E.content = c; changed(); validateSel(); renderAll(); toast("Imported — save to keep it"); }
    catch (err) { toast("That file isn't valid site.json", true); }
  });
  document.addEventListener("keydown", (e) => {
    const mod = e.metaKey || e.ctrlKey;
    if (mod && e.key.toLowerCase() === "s") { e.preventDefault(); save(); }
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test((document.activeElement || {}).tagName || "");
    if (mod && e.key.toLowerCase() === "z" && !typing) { e.preventDefault(); e.shiftKey ? redo() : undo(); }
    if (!mod && !typing && !e.altKey && e.key.toLowerCase() === "g") toggleMode("grid");
    if (!mod && !typing && !e.altKey && e.key.toLowerCase() === "r") toggleMode("layout");
  });
  window.addEventListener("beforeunload", (e) => { if (E.dirty) { saveDraft(); e.preventDefault(); e.returnValue = ""; } });

  // resizable form column
  (function () {
    const g = $("#gutter"); let x0 = 0, w0 = 0;
    g.addEventListener("pointerdown", (e) => { x0 = e.clientX; w0 = $("#form").getBoundingClientRect().width; g.setPointerCapture(e.pointerId); g.classList.add("drag"); document.body.classList.add("resizing"); });
    g.addEventListener("pointermove", (e) => { if (!g.classList.contains("drag")) return; const w = Math.max(340, Math.min(820, w0 + e.clientX - x0)); document.documentElement.style.setProperty("--form-w", w + "px"); });
    g.addEventListener("pointerup", () => { g.classList.remove("drag"); document.body.classList.remove("resizing"); localStorage.setItem("aranya-formw", Math.round($("#form").getBoundingClientRect().width)); fitPreview(); });
  })();

  boot();
})();
