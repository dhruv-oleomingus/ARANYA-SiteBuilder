/* ==========================================================================
   aranyā — site renderer
   Reads window.ARANYA_CONTENT (content/content.js) and renders every page
   client-side with hash routes, so the folder works on any static host or
   straight from disk.

   Routes
     #/                     → home (for now: the project index)
     #/projects             → project index
     #/project/<slug>[/<block>] → project page (optionally scrolled to a block)
     #/ethos[/<tab>]        → ethos / about
     #/services             → services
     #/connect              → contact

   In the editor's preview frame (?preview) the page listens for postMessage
   updates and re-renders live.
   ========================================================================== */
(function () {
  "use strict";

  var PREVIEW = /[?&]preview\b/.test(location.search);
  var C = window.ARANYA_CONTENT || null;
  var MEDIA = {};          // src → blob url (editor folder mode)
  var BLOBS = {};
  var lastRoute = "";
  var indexState = { group: 0, on: {} };

  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };

  /* ---------------------------------------------------------------- utils */
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function inline(s) {
    return esc(s)
      .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
      .replace(/(^|[^*])\*(?!\s)(.+?)\*/g, "$1<em>$2</em>")
      .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, function (_, t, u) {
        var ext = /^https?:/.test(u);
        return '<a href="' + u + '"' + (ext ? ' target="_blank" rel="noopener"' : "") + ">" + t + "</a>";
      });
  }
  function rich(s) {
    if (!s) return "";
    return String(s).split(/\n\s*\n/).map(function (p) {
      return "<p>" + inline(p.trim()).replace(/\n/g, "<br>") + "</p>";
    }).join("");
  }
  /* [start, span] on a 12-column grid → inline style */
  function colStyle(c) { return c && c.length === 2 ? "grid-column:" + (+c[0]) + " / span " + (+c[1]) + ";" : ""; }
  function slugify(s) { return String(s || "").toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, ""); }
  function src(u) { if (!u) return ""; return MEDIA[u] || u; }

  var PALETTE = ["#7d8f69", "#b08968", "#c9b79c", "#6b705c", "#a5a58d", "#cb997e", "#8d99ae", "#bc6c25", "#606c38", "#dda15e", "#94a89a", "#9c6644"];
  function autoColor(seed) {
    var h = 0, s = String(seed || "x");
    for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
    return PALETTE[h % PALETTE.length];
  }
  function ratioNum(m, fallback) {
    var r = (m && m.ratio) || fallback || "3:2";
    if (r === "auto" || r === "original") r = (m && m.natural) || fallback || "3:2";
    if (typeof r === "number") return r;
    var p = String(r).split(/[:/x]/);
    var n = parseFloat(p[0]) / (parseFloat(p[1]) || 1);
    return isFinite(n) && n > 0 ? n : 1.5;
  }

  /* Media / placeholder. m = {src, color, ratio, fit, alt, caption, natural, bg} */
  function ph(m, opt) {
    m = m || {}; opt = opt || {};
    var r = ratioNum(m, opt.ratio);
    var color = m.color || opt.color || autoColor(opt.seed || m.src || m.alt);
    var fit = m.fit || opt.fit || "cover";
    var style = "--ph:" + color + ";aspect-ratio:" + r.toFixed(4) + ";--fit:" + fit + ";--arn:" + r.toFixed(4) + ";";
    if (m.bg) style += "--ph-bg:" + m.bg + ";";
    if (opt.style) style += opt.style;
    var cls = "ph" + (fit === "contain" ? " is-contain" : "") + (m.src ? " has-img" : "") + (opt.cls ? " " + opt.cls : "");
    var inner = "";
    if (m.src) {
      inner = '<img src="' + esc(src(m.src)) + '" alt="' + esc(m.alt || "") + '" loading="' + (opt.eager ? "eager" : "lazy") + '" decoding="async" draggable="false">';
      if (fit === "contain") style = style.replace("--ph:" + color, "--ph:" + (m.bg || "transparent"));
    } else if (opt.icon) {
      inner = '<span class="ph-icon">' + ICON[opt.icon] + "</span>";
    }
    return '<div class="' + cls + '" style="' + style + '">' + inner + "</div>";
  }

  var ICON = {
    ext: '<svg viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M3.5 8.5l5-5M4.5 3.5h4v4"/></svg>',
    arrowR: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M5 12h14M13 6l6 6-6 6"/></svg>',
    arrowL: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M19 12H5M11 6l-6 6 6 6"/></svg>',
    close: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M5 5l14 14M19 5L5 19"/></svg>',
    play: '<svg viewBox="0 0 48 48"><circle cx="24" cy="24" r="23" fill="rgba(0,0,0,.28)" stroke="#fff" stroke-width="1.5"/><path d="M19 15l14 9-14 9z" fill="#fff"/></svg>',
    mail: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M2 5h20v14H2z" opacity="0"/><path d="M2 5.5A1.5 1.5 0 013.5 4h17A1.5 1.5 0 0122 5.5v13a1.5 1.5 0 01-1.5 1.5h-17A1.5 1.5 0 012 18.5zm2.2.5l7.8 6.2L19.8 6zM20 7.6l-8 6.4-8-6.4V18h16z"/></svg>',
    mailSolid: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M2 4h20v16H2z"/><path d="M2 5l10 8 10-8" fill="none" stroke="#fff" stroke-width="1.6"/></svg>',
    phone: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M6.6 2.3l3 .4 1.3 4.6-2.2 1.6a12 12 0 006.4 6.4l1.6-2.2 4.6 1.3.4 3A2.6 2.6 0 0119 20C10.7 20 4 13.3 4 5a2.6 2.6 0 012.6-2.7z"/></svg>',
    whatsapp: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M4 20l1.2-3.8A8.5 8.5 0 1112 20.5a8.4 8.4 0 01-4.2-1.1z"/><path d="M9 8.5c0 3 3 6 6 6l1-1.4-1.9-1-1 .9a4.5 4.5 0 01-2.6-2.6l.9-1-1-1.9z" fill="currentColor" stroke="none"/></svg>',
    pin: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M12 21s-7-6.2-7-11.5a7 7 0 0114 0C19 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.6"/></svg>',
    clock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
    share: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><circle cx="18" cy="5" r="2.5"/><circle cx="6" cy="12" r="2.5"/><circle cx="18" cy="19" r="2.5"/><path d="M8.2 10.8l7.6-4.4M8.2 13.2l7.6 4.4"/></svg>',
    instagram: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="3" y="3" width="18" height="18" rx="5"/><circle cx="12" cy="12" r="4"/><circle cx="17.5" cy="6.5" r="1" fill="currentColor"/></svg>',
    linkedin: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M4 9h3.6v11H4zM5.8 3.5a2 2 0 110 4 2 2 0 010-4zM10 9h3.4v1.6c.5-.9 1.7-1.9 3.5-1.9 3.7 0 4.1 2.4 4.1 5.5V20h-3.6v-5c0-1.3 0-2.9-1.8-2.9s-2 1.4-2 2.8V20H10z"/></svg>',
    facebook: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 2a10 10 0 00-1.6 19.9V14.9H7.9V12h2.5V9.8c0-2.5 1.5-3.9 3.8-3.9 1.1 0 2.2.2 2.2.2v2.5h-1.3c-1.2 0-1.6.8-1.6 1.6V12h2.8l-.4 2.9h-2.4v7A10 10 0 0012 2z"/></svg>',
    extCircle: '<svg viewBox="0 0 16 16"><circle cx="8" cy="8" r="7.3" fill="none" stroke="currentColor" stroke-width="1.2"/><path d="M5.5 10.5l5-5M6.5 5.5h4v4" fill="none" stroke="currentColor" stroke-width="1.2"/></svg>'
  };

  /* ---------------------------------------------------------------- data */
  function S() { return (C && C.settings) || {}; }
  function P(name) { return (C && C.pages && C.pages[name]) || {}; }
  function projects() { return ((C && C.projects) || []).filter(function (p) { return PREVIEW || !p.hidden; }); }
  function projectBySlug(slug) { return projects().filter(function (p) { return p.slug === slug; })[0]; }

  /* ---------------------------------------------------------------- routing */
  function route() {
    var h = location.hash.replace(/^#\/?/, "");
    var parts = h.split("/").filter(Boolean).map(decodeURIComponent);
    if (!parts.length) parts = [S().home || "projects"];
    return parts;
  }

  function render(keepScroll) {
    if (!C) {
      $("#main").innerHTML = '<div class="wrap notfound">Content not found. Make sure <code>content/content.js</code> exists.</div>';
      return;
    }
    var r = route();
    var key = r.join("/");
    var y = window.scrollY;
    document.body.classList.remove("menu-open");
    renderHeader(r);
    renderFooter();
    var main = $("#main");
    var html;
    switch (r[0]) {
      case "projects": html = pageIndex(); break;
      case "project": html = pageProject(r[1]); break;
      case "ethos": case "about": html = pageEthos(r[1]); break;
      case "services": html = pageServices(); break;
      case "connect": case "contact": html = pageConnect(); break;
      default: html = '<div class="wrap notfound"><p>Page not found.</p><p><a href="#/projects">See all projects</a></p></div>';
    }
    main.innerHTML = html;
    hydrate(main, r);
    var title = S().siteTitle || "aranyā";
    var t = $("[data-title]", main);
    document.title = t ? t.getAttribute("data-title") + " — " + title : title;

    var sameRoute = keepScroll || (lastRoute && lastRoute.split("/").slice(0, 2).join("/") === r.slice(0, 2).join("/") && r[0] !== "project");
    if (keepScroll) window.scrollTo(0, y);
    else if (r[0] === "project" && r[2]) setTimeout(function () { scrollToBlock(r[2], true); }, 60);
    else if (!sameRoute) { window.scrollTo(0, 0); main.classList.remove("fade-in"); void main.offsetWidth; main.classList.add("fade-in"); }
    lastRoute = key;
    if (PREVIEW) { post({ type: "aranya:route", route: "#/" + r.join("/") }); Sizer.afterRender(r); }
  }

  /* ---------------------------------------------------------------- header / footer */
  function renderHeader(r) {
    var s = S();
    var logo = s.logo && s.logo.src
      ? '<img src="' + esc(src(s.logo.src)) + '" alt="' + esc(s.logoText || "aranyā") + '">'
      : esc(s.logoText || "aranyā");
    var cur = r[0] === "project" ? "projects" : r[0] === "about" ? "ethos" : r[0] === "contact" ? "connect" : r[0];
    var nav = (s.nav || []).map(function (n) {
      if (n.url) {
        return '<a href="' + esc(n.url) + '" target="_blank" rel="noopener">' + esc(n.label) +
          (n.external !== false ? ' <span class="ext-dot">' + ICON.ext + "</span>" : "") + "</a>";
      }
      var target = (n.route || "").replace(/^#\/?/, "").split("/")[0];
      return '<a href="#/' + esc(target) + '"' + (target === cur ? ' class="is-active" aria-current="page"' : "") + ">" + esc(n.label) + "</a>";
    }).join("");
    $("#siteHeader").innerHTML =
      '<div class="wrap bar"><a class="logo" href="#/" aria-label="Home">' + logo + "</a>" +
      '<nav class="nav" aria-label="Main">' + nav + "</nav>" +
      '<button class="menu-btn" aria-label="Menu" aria-expanded="false"><span></span><span></span><span></span></button></div>';
    $(".menu-btn").onclick = function () {
      var open = document.body.classList.toggle("menu-open");
      this.setAttribute("aria-expanded", open);
    };
  }

  function renderFooter() {
    var s = S(), st = s.studio || {};
    var locs = (st.locations || []).map(function (l) {
      return '<div class="foot-col"><div class="fl">Studio location – ' + esc(l.name) + '</div><div class="fv">' + esc(l.address) + "</div>" +
        (l.mapUrl ? '<a class="maps" href="' + esc(l.mapUrl) + '" target="_blank" rel="noopener">Google maps directions ' + ICON.extCircle.replace("<svg", '<svg width="11" height="11"') + "</a>" : "") + "</div>";
    }).join("");
    var so = st.socials || {};
    var links = "";
    if (so.instagram && so.instagram.url) links += '<a href="' + esc(so.instagram.url) + '" target="_blank" rel="noopener">' + ICON.instagram + " Instagram</a>";
    if (so.linkedin) links += '<a href="' + esc(so.linkedin) + '" target="_blank" rel="noopener">' + ICON.linkedin + " LinkedIn</a>";
    if (st.email) links += '<a href="mailto:' + esc(st.email) + '">' + ICON.mailSolid + " Mail</a>";
    var phones = (st.phones || []).map(function (p) { return '<a href="tel:' + esc(p.replace(/\s/g, "")) + '" style="text-transform:none;font-size:11.5px;margin:0">' + esc(p) + "</a>"; }).join("");
    var mark = s.logoMark || {};
    $("#siteFooter").innerHTML =
      '<div class="wrap"><div class="foot">' +
      '<div class="foot-mark"><a class="mark" href="#/">' + ph(mark, { ratio: "1:1", color: "#e6e6e6", fit: "contain" }) + "</a></div>" +
      '<div class="foot-cols">' + locs +
      '<div class="foot-col"><div class="fl">Connect</div><div class="fv">' + links + "</div></div>" +
      (phones ? '<div class="foot-col"><div class="fl">' + ICON.whatsapp + ' Phone no :</div><div class="fv" style="padding-left:16px">' + phones + "</div></div>" : "") +
      "</div></div></div>" +
      '<div class="copy">' + esc(s.copyright || ("© " + new Date().getFullYear() + " aranyā . All rights reserved.")) + "</div>";
  }

  /* ---------------------------------------------------------------- project index */
  function pageIndex() {
    var pg = P("projects");
    var groups = pg.filterGroups || [];
    var g = groups[indexState.group] || groups[0];
    var on = indexState.on[indexState.group] || {};
    var sorter = groups.length ? '<div class="sorter"><span class="label">' + esc(pg.sortLabel || "Sort By :") + "</span>" +
      groups.map(function (gr, i) { return '<button data-group="' + i + '" class="' + (i === indexState.group ? "is-active" : "") + '">' + esc(gr.name) + "</button>"; }).join("") + "</div>" : "";
    var anyOn = Object.keys(on).some(function (k) { return on[k]; });
    var pills = g ? '<div class="pills" role="group" aria-label="Filter">' + (g.tags || []).map(function (t) {
      return '<button class="pill' + (on[t] ? " is-on" : "") + '" data-tag="' + esc(t) + '" aria-pressed="' + !!on[t] + '">' + esc(t) + "</button>";
    }).join("") + (anyOn ? '<button class="pill pill--clear" data-clear>Show all</button>' : "") + "</div>" : "";

    var tiles = projects().map(function (p) {
      var thumb = (p.thumb && (p.thumb.src || p.thumb.color)) ? p.thumb : (p.hero || {});
      var t = p.tile || {};
      var tw = Math.max(1, Math.min(3, +t.w || 1)), th = Math.max(1, Math.min(3, +t.h || 1));
      var cls = "tile tw" + tw + " th" + th;
      return '<a class="' + cls + '" style="--tw:' + tw + ";--th:" + th + '" href="#/project/' + esc(p.slug) + '" data-slug="' + esc(p.slug) + '" data-sz="tile" data-sz-id="' + esc(p.slug) + '" data-sz-h="se">' +
        ph({ src: thumb.src, color: thumb.color || autoColor(p.slug), fit: "cover", ratio: "1:1", alt: p.title }, { cls: "" }) +
        '<div class="tile-info">' +
        (p.category ? '<div class="cat">' + esc(p.category) + "</div>" : "") +
        '<div class="ttl">' + esc(p.title) + "</div>" +
        (p.location ? '<div class="loc">' + esc(p.location) + "</div>" : "") +
        (p.year ? '<div class="yr">' + esc(p.year) + "</div>" : "") +
        "</div></a>";
    }).join("");

    return '<div data-title="' + esc(pg.title || "Projects") + '">' +
      '<section class="wrap index-head"><h1 class="display">' + esc(pg.title || "Projects") + "</h1>" +
      (pg.subtitle ? '<p class="lede">' + esc(pg.subtitle) + "</p>" : "") + sorter + pills + "</section>" +
      '<section class="tiles" id="tiles">' + tiles + '</section><p class="tiles-empty" hidden>No projects match these filters yet.</p></div>';
  }

  function applyFilter(root) {
    var pg = P("projects"), groups = pg.filterGroups || [];
    var g = groups[indexState.group];
    var on = indexState.on[indexState.group] || {};
    var active = Object.keys(on).filter(function (k) { return on[k]; });
    var shown = 0;
    $$(".tile", root).forEach(function (el) {
      var p = projectBySlug(el.getAttribute("data-slug"));
      var tags = (p && p.tags && g && p.tags[g.name]) || [];
      var ok = !active.length || active.some(function (a) { return tags.indexOf(a) > -1; });
      el.classList.toggle("is-hidden", !ok);
      if (ok) shown++;
    });
    var e = $(".tiles-empty", root); if (e) e.hidden = shown > 0;
  }

  function hydrateIndex(root) {
    $$(".sorter button", root).forEach(function (b) {
      b.onclick = function () { indexState.group = +b.getAttribute("data-group"); render(true); };
    });
    $$(".pill[data-tag]", root).forEach(function (b) {
      b.onclick = function () {
        var g = indexState.group, t = b.getAttribute("data-tag");
        indexState.on[g] = indexState.on[g] || {};
        indexState.on[g][t] = !indexState.on[g][t];
        render(true);
      };
    });
    var clr = $("[data-clear]", root); if (clr) clr.onclick = function () { indexState.on[indexState.group] = {}; render(true); };
    applyFilter(root);
    // Touch screens have no hover: colour the tiles that sit in the middle of the viewport.
    if (window.matchMedia("(hover: none)").matches && "IntersectionObserver" in window) {
      var io = new IntersectionObserver(function (es) {
        es.forEach(function (e) { e.target.classList.toggle("is-lit", e.isIntersecting); });
      }, { rootMargin: "-38% 0px -38% 0px" });
      $$(".tile", root).forEach(function (t) { io.observe(t); });
    }
  }

  /* ---------------------------------------------------------------- project page */
  function pageProject(slug) {
    var p = projectBySlug(slug);
    if (!p) return '<div class="wrap notfound"><p>That project could not be found.</p><p><a href="#/projects">Back to all projects</a></p></div>';
    var meta = (p.meta || []).filter(function (m) { return m.label || m.value; });
    var hero = p.hero || {};
    var hc = p.heroCols || {};
    var heroHtml = '<section class="wrap proj-hero"><div class="grid12">' +
      '<div class="hero-media' + (hero.src ? " zoomable" : "") + '" data-zoom-src="hero" data-sz="hero-media" data-sz-id="' + esc(p.slug) + '" data-sz-h="w e s" style="' + colStyle(hc.media) + '">' + ph(hero, { ratio: "16:10.4", seed: p.slug, eager: true }) + "</div>" +
      '<div class="hero-info" data-sz="hero-info" data-sz-id="' + esc(p.slug) + '" data-sz-h="w e" style="' + colStyle(hc.info) + '"><h1 class="proj-title">' + esc(p.title) + "</h1>" +
      (p.subtitle ? '<p class="proj-sub">' + esc(p.subtitle) + "</p>" : "") +
      (meta.length ? '<dl class="meta" style="--meta-cols:' + Math.min(3, meta.length) + '">' + meta.map(function (m) {
        return "<div><dt>" + esc(m.label) + "</dt><dd>" + esc(m.value) + "</dd></div>";
      }).join("") + "</dl>" : "") + "</div></div></section>";

    var list = projects();
    var i = list.indexOf(p);
    var next = list[(i + 1) % list.length];
    var foot = '<section class="wrap" style="padding-bottom:20px"><div style="display:flex;justify-content:space-between;align-items:center;border-top:1px solid var(--line);padding-top:22px;font-size:13px;text-transform:uppercase;letter-spacing:.06em">' +
      '<a href="#/projects">← All projects</a>' + (next && next !== p ? '<a href="#/project/' + esc(next.slug) + '">Next — ' + esc(next.title) + " →</a>" : "") + "</div></section>";

    return '<article data-title="' + esc(p.title) + '">' + heroHtml + '<div class="blocks">' + renderBlocks(p.blocks || [], p.slug) + "</div>" + foot + "</article>";
  }

  /* ---------------------------------------------------------------- blocks */
  function blockId(b) { return b.anchor ? slugify(b.anchor) : b.id; }

  function renderBlocks(blocks, seed) {
    return blocks.filter(function (b) { return !b.hidden; }).map(function (b) {
      var fn = BLOCKS[b.type];
      if (!fn) return "";
      var w = b.width || (b.type === "illustration" ? "full" : "wide");
      var style = b.gapBefore != null && b.gapBefore !== "" ? ' style="--gap:' + (+b.gapBefore) + 'px"' : "";
      var inner = fn(b, seed);
      if (b.type !== "illustration") {
        // every block sits in a box on the page grid, so it can be narrowed / shifted with handles
        inner = '<div class="wrap bx-wrap"><div class="grid12"><div class="bx" data-sz="block" data-sz-id="' + esc(b.id) + '" data-sz-h="' + (b.type === "spacer" ? "n w e s" : "n w e") + '" style="' + colStyle(b.box) + '">' + inner + "</div></div></div>";
      }
      return '<section class="block b-' + b.type + " w-" + w + '" id="' + esc(blockId(b)) + '" data-block="' + esc(b.id) + '"' + style + ">" + inner + "</section>";
    }).join("");
  }

  function sideText(b) {
    if (!b.heading && !b.body) return "";
    return (b.heading ? '<h3 class="b-heading">' + esc(b.heading) + "</h3>" : "") +
      (b.body ? '<div class="b-body' + (b.align === "left" ? " is-left" : "") + '">' + rich(b.body) + "</div>" : "");
  }

  function mediaRow(b, mainHtml) {
    var txt = sideText(b);
    var pos = txt ? (b.textPos || "left") : "none";
    var tw = Math.max(2, Math.min(8, +b.textWidth || 4));
    var tg = b.textGap != null ? +b.textGap : 1;
    var cls = "grid12 media-row text-" + pos + (b.valign ? " v-" + b.valign : "");
    var pin = (b.sideCol || b.mainCol) && (pos === "left" || pos === "right") ? "grid-row:1;" : "";
    return '<div class="wrap"><div class="' + cls + '" style="--tw:' + tw + ";--tg:" + tg + '">' +
      (txt ? '<div class="side" data-sz="side" data-sz-id="' + esc(b.id) + '" data-sz-h="w e" style="' + pin + colStyle(b.sideCol) + '">' + txt + "</div>" : "") +
      '<div class="main" data-sz="main" data-sz-id="' + esc(b.id) + '" data-sz-h="w e" style="' + (txt ? pin : "") + colStyle(b.mainCol) + '">' + mainHtml + "</div></div></div>";
  }

  function figure(m, i, group, seed, opt) {
    opt = opt || {};
    var r = ratioNum(m, opt.ratio);
    return '<figure class="zoomable" data-group="' + group + '" data-idx="' + i + '" data-sz="fig" data-sz-id="' + esc(group) + '" data-sz-sub="' + i + '" data-sz-h="s" style="--r:' + r.toFixed(4) + '">' +
      ph(m, { ratio: opt.ratio, seed: seed + i }) + (m.caption && opt.captions !== false ? '<figcaption class="caption">' + esc(m.caption) + "</figcaption>" : "") + "</figure>";
  }

  var BLOCKS = {
    text: function (b) {
      var span = Math.max(3, Math.min(12, +b.span || 6));
      var col = b.column || "left";
      var start = col === "left" ? 1 : col === "right" ? 13 - span : col === "center" ? Math.floor((12 - span) / 2) + 1 : col === "custom" ? Math.max(1, Math.min(13 - span, +b.start || 1)) : 1;
      if (col === "full") span = 12;
      return '<div class="wrap"><div class="grid12 b-text' + (b.style === "lead" ? " is-lead" : "") + '">' +
        '<div class="text-col" data-sz="text" data-sz-id="' + esc(b.id) + '" data-sz-h="w e" style="--tc:' + start + " / span " + span + '">' + sideText(b) + "</div></div></div>";
    },

    images: function (b, seed) {
      var imgs = b.images || [];
      var gap = b.gap != null ? +b.gap : 10;
      var layout = b.layout || "row";
      var grp = b.id;
      var inner;
      if (layout === "grid") {
        inner = '<div class="img-grid" style="--gc:' + (+b.columns || 3) + ";--img-gap:" + gap + 'px">' +
          imgs.map(function (m, i) { return figure(m, i, grp, seed, { ratio: b.ratio || "4:3" }); }).join("") + "</div>";
      } else if (layout === "stack") {
        inner = '<div class="stack" style="--img-gap:' + gap + 'px">' + imgs.map(function (m, i) { return figure(m, i, grp, seed); }).join("") + "</div>";
      } else {
        inner = '<div class="justified m-scroll' + (b.align === "end" ? " align-end" : "") + '" style="--img-gap:' + gap + 'px">' +
          imgs.map(function (m, i) { return figure(m, i, grp, seed); }).join("") + "</div>";
      }
      if (b.caption) inner += '<p class="caption">' + esc(b.caption) + "</p>";
      return mediaRow(b, inner);
    },

    carousel: function (b, seed) {
      var imgs = b.images || [];
      var track = imgs.map(function (m, i) {
        var r = ratioNum(m, "4:3");
        return '<figure class="zoomable" data-group="' + b.id + '" data-idx="' + i + '" style="--ar:' + r.toFixed(4) + '">' + ph(m, { seed: seed + i, ratio: "4:3", style: "height:100%;width:auto;" }) + "</figure>";
      }).join("");
      var inner = '<div class="car" data-sz="car" data-sz-id="' + esc(b.id) + '" data-sz-h="s" style="--car-h:' + (+b.height || 520) + "px;--car-h-m:" + Math.round((+b.height || 520) * 0.58) + 'px;--img-gap:' + (b.gap != null ? +b.gap : 10) + 'px">' +
        '<div class="car-track">' + track + "</div>" +
        '<div class="car-nav"><span class="car-count">' + imgs.length + " images</span>" +
        '<span class="arrows"><button class="car-prev" aria-label="Previous">' + ICON.arrowL + '</button><button class="car-next" aria-label="Next">' + ICON.arrowR + "</button></span></div></div>";
      return mediaRow(b, inner);
    },

    video: function (b, seed) {
      var v = b.video || {};
      var r = ratioNum(v, "16:9");
      var inner;
      var u = v.src || "";
      var yt = u.match(/(?:youtube\.com\/(?:watch\?v=|embed\/|shorts\/)|youtu\.be\/)([\w-]{6,})/);
      var vm = u.match(/vimeo\.com\/(?:video\/)?(\d+)/);
      var auto = v.autoplay ? 1 : 0;
      if (yt) {
        inner = '<div class="ph" style="aspect-ratio:' + r + ';--ph:#000"><iframe src="https://www.youtube-nocookie.com/embed/' + yt[1] + "?rel=0&autoplay=" + auto + "&mute=" + auto + "&loop=" + (v.loop ? 1 : 0) + "&playlist=" + yt[1] + '" allow="autoplay; fullscreen; picture-in-picture" allowfullscreen loading="lazy" title="' + esc(b.heading || "Video") + '"></iframe></div>';
      } else if (vm) {
        inner = '<div class="ph" style="aspect-ratio:' + r + ';--ph:#000"><iframe src="https://player.vimeo.com/video/' + vm[1] + "?autoplay=" + auto + "&muted=" + auto + "&loop=" + (v.loop ? 1 : 0) + '" allow="autoplay; fullscreen; picture-in-picture" allowfullscreen loading="lazy" title="' + esc(b.heading || "Video") + '"></iframe></div>';
      } else if (u) {
        var poster = v.poster && v.poster.src ? ' poster="' + esc(src(v.poster.src)) + '"' : "";
        var attrs = (v.controls !== false ? " controls" : "") + (v.autoplay ? " autoplay muted" : (v.muted ? " muted" : "")) + (v.loop ? " loop" : "") + " playsinline preload=\"metadata\"";
        inner = '<div class="ph" style="aspect-ratio:' + r + ";--ph:" + (v.color || "#111") + ";--fit:" + (v.fit || "cover") + '"><video src="' + esc(src(u)) + '"' + poster + attrs + "></video></div>";
      } else {
        inner = ph({ color: v.color || autoColor(seed + "v"), ratio: v.ratio || "16:9" }, { icon: "play" });
      }
      if (v.caption) inner += '<p class="caption">' + esc(v.caption) + "</p>";
      return mediaRow(b, inner);
    },

    audio: function (b, seed) {
      var a = b.audio || {};
      var cover = a.cover || {};
      var inner = '<div class="audio-card"><div class="cover">' + ph({ src: cover.src, color: cover.color || autoColor(seed + "a") }, { ratio: "1:1" }) + "</div><div>" +
        '<div class="a-title">' + esc(a.title || "Untitled recording") + "</div>" + (a.subtitle ? '<div class="a-sub">' + esc(a.subtitle) + "</div>" : "") +
        (a.src ? '<audio controls preload="metadata" src="' + esc(src(a.src)) + '"></audio>' : '<div class="audio-empty">No audio uploaded</div>') + "</div></div>";
      return mediaRow(b, inner);
    },

    drawing: function (b, seed) {
      var d = b.image || {};
      var m = { src: d.src, color: d.color || "#f4f2ee", ratio: d.ratio || "3:2", fit: "contain", natural: d.natural, bg: b.background || "#fff", alt: d.alt };
      var inner = '<div class="sheet" style="--sheet:' + esc(b.background || "#fff") + ";--pad:" + (+b.padding || 0) + 'px">' +
        '<figure class="' + (b.zoom !== false ? "zoomable" : "") + '" data-group="' + b.id + '" data-idx="0" style="margin:0">' + ph(m) + "</figure></div>" +
        (d.caption ? '<p class="caption">' + esc(d.caption) + "</p>" : "");
      return mediaRow(b, inner).replace('class="wrap"', 'class="wrap' + (b.frame ? " has-frame" : "") + '"');
    },

    illustration: function (b, seed) {
      var img = b.image || {};
      var spots = (b.hotspots || []).map(function (h, i) {
        return '<button class="hs" data-hs="' + i + '" style="left:' + h.x + "%;top:" + h.y + "%;width:" + h.w + "%;height:" + h.h + '%" aria-label="' + esc(h.title || "Detail " + (i + 1)) + '"><span class="dot"></span></button>';
      }).join("");
      var cls = " markers-" + (b.markers || "touch") + (b.showAreas || !img.src ? " show-areas" : "");
      return '<div class="ill-stage' + cls + '" data-sz="block" data-sz-id="' + esc(b.id) + '" data-sz-h="n" style="--stage-bg:' + esc(b.background || "#d4d4d4") + ";--ill-w:" + (+b.illWidth || 52) + "%;" + (b.padding != null && b.padding !== "" ? "--stage-pad:" + (+b.padding) + "px;" : "") + '">' +
        (b.title ? '<div class="ill-title">' + esc(b.title) + "</div>" : "") +
        '<div class="wrap ill-grid"><div class="grid12"><div class="ill-wrap' + (b.illCol ? " is-placed" : "") + '" data-sz="ill" data-sz-id="' + esc(b.id) + '" data-sz-h="w e" style="' + colStyle(b.illCol) + '">' + ph({ src: img.src, color: img.color || "#f5f3ef", ratio: img.ratio || "7:2", natural: img.natural, fit: img.fit || "cover", alt: img.alt }, { eager: true }) + spots + "</div></div></div>" +
        '<div class="ill-pop" aria-hidden="true"></div>' +
        '<div class="ill-sheet"><div class="hint">Tap a part of the drawing to explore</div></div></div>';
    },

    process: function (b, seed) {
      var steps = b.steps || [];
      var iconR = ratioNum((steps[0] && steps[0].icon) || {}, "4:3");
      return '<div class="wrap"><div class="process" style="--n:' + Math.max(1, steps.length) + ";--ar:" + iconR.toFixed(3) + '">' + steps.map(function (s, i) {
        var ic = s.icon || {};
        return '<div class="step"><div class="icon">' + ph({ src: ic.src, color: ic.color || "#e3e6dc", ratio: ic.ratio || "4:3", fit: "contain" }, { seed: seed + i }) + '</div><div class="lbl">' + esc(s.label).replace(/\n/g, "<br>") + "</div></div>";
      }).join("") + "</div></div>";
    },

    cards: function (b, seed) {
      var cards = b.cards || [];
      return '<div class="wrap">' + (b.heading ? '<h3 class="b-heading" style="margin-bottom:18px">' + esc(b.heading) + "</h3>" : "") +
        '<div class="cards" style="--cc:' + (+b.columns || 3) + '">' + cards.map(function (c, i) {
          var tag = c.link ? "a" : "div";
          var href = c.link ? ' href="' + esc(c.link) + '"' + (/^https?:/.test(c.link) ? ' target="_blank" rel="noopener"' : "") : "";
          return "<" + tag + ' class="card"' + href + ">" + ph(c.image || {}, { ratio: b.ratio || "3:3.9", seed: seed + "c" + i }) +
            (c.eyebrow ? '<div class="c-eyebrow">' + esc(c.eyebrow) + "</div>" : "") +
            (c.title ? '<div class="c-title">' + esc(c.title) + "</div>" : "") +
            (c.sub ? '<div class="c-sub">' + esc(c.sub) + "</div>" : "") +
            (c.body ? '<div class="c-body">' + rich(c.body) + "</div>" : "") + "</" + tag + ">";
        }).join("") + "</div></div>";
    },

    spacer: function (b) { return '<div style="height:' + (+b.size || 40) + 'px"></div>'; },
    divider: function () { return '<div class="wrap"><hr></div>'; }
  };

  /* ---------------------------------------------------------------- hydrate */
  function hydrate(root, r) {
    if (r[0] === "projects") hydrateIndex(root);
    if (r[0] === "connect" || r[0] === "contact") hydrateConnect(root);

    var groups = collectGroups(r);
    $$(".zoomable", root).forEach(function (f) {
      f.addEventListener("click", function () {
        var g = f.getAttribute("data-group") || f.getAttribute("data-zoom-src");
        var items = groups[g];
        if (items && items.length) openLightbox(items, +f.getAttribute("data-idx") || 0);
      });
    });
    $$(".car", root).forEach(function (car) {
      var tr = $(".car-track", car);
      $(".car-prev", car).onclick = function () { tr.scrollBy({ left: -tr.clientWidth * 0.8 }); };
      $(".car-next", car).onclick = function () { tr.scrollBy({ left: tr.clientWidth * 0.8 }); };
    });
    $$(".b-illustration", root).forEach(function (el) { initIllustration(el, r, groups); });
    if (PREVIEW) {
      $$("[data-block]", root).forEach(function (el) {
        el.addEventListener("dblclick", function (e) { e.preventDefault(); post({ type: "aranya:pick", id: el.getAttribute("data-block"), route: location.hash }); });
      });
    }
  }

  function currentBlocks(r) {
    if (r[0] === "project") { var p = projectBySlug(r[1]); return p ? (p.blocks || []) : []; }
    if (r[0] === "ethos" || r[0] === "about") { var t = ethosTab(r[1]); return t ? (t.blocks || []) : []; }
    return [];
  }

  function collectGroups(r) {
    var g = {};
    currentBlocks(r).forEach(function (b) {
      if (b.type === "images" || b.type === "carousel") g[b.id] = (b.images || []).map(function (m) { return { m: m, caption: m.caption, title: b.heading }; });
      if (b.type === "drawing") g[b.id] = [{ m: Object.assign({}, b.image, { fit: "contain", bg: b.background || "#fff" }), caption: (b.image || {}).caption, title: b.heading }];
    });
    if (r[0] === "project") {
      var p = projectBySlug(r[1]);
      if (p) g.hero = [{ m: p.hero || {}, title: p.title }];
    }
    return g;
  }

  function blockById(r, id) { return currentBlocks(r).filter(function (b) { return b.id === id || blockId(b) === id; })[0]; }

  function scrollToBlock(id, instant) {
    var el = document.getElementById(id) || $('[data-block="' + id + '"]');
    if (!el) return;
    var y = el.getBoundingClientRect().top + window.scrollY - (parseInt(getComputedStyle(document.documentElement).getPropertyValue("--header-h")) || 100) - 16;
    window.scrollTo({ top: y, behavior: instant ? "auto" : "smooth" });
  }

  /* ---------------------------------------------------------------- illustration */
  function initIllustration(el, r, groups) {
    var b = blockById(r, el.getAttribute("data-block"));
    if (!b) return;
    var stage = $(".ill-stage", el), wrap = $(".ill-wrap", el), pop = $(".ill-pop", el), sheet = $(".ill-sheet", el);
    var spots = b.hotspots || [];
    var closeT = null, current = -1;

    function touchMode() { return window.matchMedia("(max-width: 800px), (hover: none)").matches; }
    function syncMode() { el.classList.toggle("touch-mode", touchMode()); }
    syncMode();
    window.addEventListener("resize", syncMode);

    function itemsFor(h) {
      if (h.images && h.images.length) return h.images.map(function (m) { return { m: m, caption: m.caption, title: h.title }; });
      if (h.target && groups[h.target]) return groups[h.target];
      var tb = h.target && blockById(r, h.target);
      if (tb && groups[tb.id]) return groups[tb.id];
      return [];
    }

    function act(h) {
      var a = h.action || (h.images && h.images.length ? "carousel" : h.target ? "scroll" : "none");
      if (a === "scroll" && h.target) {
        var tb = blockById(r, h.target);
        scrollToBlock(tb ? blockId(tb) : h.target);
      } else if (a === "carousel") {
        var items = itemsFor(h);
        if (items.length) openLightbox(items, 0, h.title);
      } else if (a === "link" && h.url) {
        if (/^https?:/.test(h.url)) window.open(h.url, "_blank", "noopener"); else location.hash = h.url.replace(/^#?/, "#");
      }
    }
    function ctaLabel(h) {
      var a = h.action || (h.images && h.images.length ? "carousel" : h.target ? "scroll" : "none");
      if (h.cta) return h.cta;
      if (a === "carousel") { var n = itemsFor(h).length; return n ? "View " + n + " image" + (n > 1 ? "s" : "") : ""; }
      if (a === "scroll") return "Go to section";
      if (a === "link") return "Open";
      return "";
    }

    function open(i) {
      if (document.documentElement.classList.contains("layout-mode")) return;
      clearTimeout(closeT);
      if (i === current && pop.classList.contains("is-open")) return;
      current = i;
      var h = spots[i];
      var imgs = (h.images || []).slice(0, +b.maxPopupImages || 3);
      var hasText = h.title || h.text;
      var stageW = stage.clientWidth, stageH = stage.clientHeight;
      var pad = Math.max(16, parseFloat(getComputedStyle(stage).paddingLeft) * 0.6);
      var gap = 22, textW = hasText ? Math.min(240, Math.max(180, stageW * 0.18)) : 0;
      var popH = stageH * ((+b.popupScale || 84) / 100);
      var ratios = imgs.map(function (m) { return ratioNum(m, "4:3"); });
      var sumR = ratios.reduce(function (a, c) { return a + c; }, 0);
      var maxImgW = stageW - pad * 2 - (hasText ? textW + gap : 0);
      var imgsW = sumR * popH + (imgs.length - 1) * 8;
      if (imgsW > maxImgW) { popH = (maxImgW - (imgs.length - 1) * 8) / sumR; imgsW = maxImgW; }

      var cta = ctaLabel(h);
      pop.innerHTML =
        (imgs.length ? '<div class="pop-imgs" style="--pop-h:' + popH + 'px">' + imgs.map(function (m, k) { return ph(m, { seed: (b.id || "") + i + k, ratio: "4:3", style: "height:" + popH + "px;width:" + (popH * ratios[k]) + "px" }); }).join("") + "</div>" : "") +
        (hasText ? '<div class="pop-text">' + (h.title ? '<h4 class="b-heading">' + esc(h.title) + "</h4>" : "") + (h.text ? '<div class="b-body">' + rich(h.text) + "</div>" : "") +
          (cta ? '<div class="pop-cta">' + esc(cta) + " " + ICON.arrowR.replace("<svg", '<svg width="14" height="14"') + "</div>" : "") + "</div>" : "");
      pop.classList.toggle("text-only", !imgs.length);

      // place the window so its images sit over the hovered area, text on the roomier side
      var sr = stage.getBoundingClientRect(), wr = wrap.getBoundingClientRect();
      var cx = wr.left - sr.left + (h.x + h.w / 2) / 100 * wr.width;
      var cy = wr.top - sr.top + (h.y + h.h / 2) / 100 * wr.height;
      var left, textFirst = false, top;
      if (imgs.length) {
        left = Math.max(pad, Math.min(stageW - pad - imgsW, cx - imgsW / 2));
        var roomR = stageW - pad - (left + imgsW), roomL = left - pad;
        var side = h.side || "auto";
        if (hasText) {
          if (side === "left" || (side === "auto" && roomR < textW + gap && roomL >= roomR)) {
            textFirst = true;
            if (roomL < textW + gap) left = pad + textW + gap;
          } else if (roomR < textW + gap) left = stageW - pad - textW - gap - imgsW;
        }
        top = (stageH - popH) / 2;
        pop.style.left = (textFirst ? left - textW - gap : left) + "px";
      } else {
        var w = textW + 36;
        left = cx > stageW / 2 ? cx - (h.w / 200) * wr.width - w - 12 : cx + (h.w / 200) * wr.width + 12;
        left = Math.max(pad, Math.min(stageW - pad - w, left));
        top = Math.max(16, Math.min(stageH - 200, cy - 60));
        pop.style.left = left + "px";
      }
      pop.style.top = top + "px";
      $$(".pop-text", pop).forEach(function (t) { t.style.width = textW + "px"; });
      pop.classList.toggle("text-first", textFirst);
      pop.classList.add("is-open");
    }
    function close() { closeT = setTimeout(function () { pop.classList.remove("is-open"); current = -1; }, 140); }

    function fillSheet(i) {
      var h = spots[i];
      $$(".hs", wrap).forEach(function (s, k) { s.classList.toggle("is-active", k === i); });
      var imgs = h.images || [];
      var cta = ctaLabel(h);
      sheet.innerHTML =
        (imgs.length ? '<div class="sheet-imgs">' + imgs.map(function (m, k) { return '<div class="zoomish" data-k="' + k + '">' + ph(m, { seed: (b.id || "") + i + k, ratio: "4:3", style: "height:220px;width:" + (220 * ratioNum(m, "4:3")) + "px" }) + "</div>"; }).join("") + "</div>" : "") +
        (h.title ? '<h4 class="b-heading">' + esc(h.title) + "</h4>" : "") + (h.text ? '<div class="b-body">' + rich(h.text) + "</div>" : "") +
        (cta ? '<button class="pop-cta">' + esc(cta) + " →</button>" : "");
      var btn = $(".pop-cta", sheet); if (btn) btn.onclick = function () { act(h); };
      $$(".zoomish", sheet).forEach(function (z) { z.onclick = function () { openLightbox(itemsFor(h), +z.getAttribute("data-k")); }; });
    }

    $$(".hs", wrap).forEach(function (btn) {
      var i = +btn.getAttribute("data-hs");
      btn.addEventListener("mouseenter", function () { if (!el.classList.contains("touch-mode")) open(i); });
      btn.addEventListener("mouseleave", function () { if (!el.classList.contains("touch-mode")) close(); });
      btn.addEventListener("focus", function () { if (!el.classList.contains("touch-mode")) open(i); });
      btn.addEventListener("blur", close);
      btn.addEventListener("click", function (e) {
        e.preventDefault();
        if (el.classList.contains("touch-mode")) fillSheet(i); else act(spots[i]);
      });
    });
  }

  /* ---------------------------------------------------------------- lightbox */
  var LB = { items: [], i: 0 };
  function openLightbox(items, i, title) {
    LB.items = items; LB.i = i || 0; LB.title = title;
    var el = $("#lightbox");
    el.innerHTML = '<div class="lb-top"><span class="lb-count"></span><button class="lb-close" aria-label="Close">' + ICON.close + "</button></div>" +
      '<div class="lb-stage"><div class="lb-slide"></div>' +
      (items.length > 1 ? '<button class="lb-arrow lb-prev" aria-label="Previous">' + ICON.arrowL + '</button><button class="lb-arrow lb-next" aria-label="Next">' + ICON.arrowR + "</button>" : "") + "</div>" +
      '<div class="lb-bottom"><div class="lb-cap"></div>' + (items.length > 1 ? '<div class="lb-thumbs">' + items.map(function (_, k) { return '<button data-k="' + k + '" aria-label="Image ' + (k + 1) + '"></button>'; }).join("") + "</div>" : "") + "</div>";
    el.hidden = false;
    document.body.classList.add("lb-lock");
    requestAnimationFrame(function () { el.classList.add("is-open"); });
    $(".lb-close", el).onclick = closeLightbox;
    var pv = $(".lb-prev", el), nx = $(".lb-next", el);
    if (pv) pv.onclick = function () { lbGo(-1); };
    if (nx) nx.onclick = function () { lbGo(1); };
    $$(".lb-thumbs button", el).forEach(function (b) { b.onclick = function () { LB.i = +b.getAttribute("data-k"); lbShow(); }; });
    $(".lb-stage", el).addEventListener("click", function (e) { if (e.target.classList.contains("lb-stage") || e.target.classList.contains("lb-slide")) closeLightbox(); });
    var sx = null;
    el.ontouchstart = function (e) { sx = e.touches[0].clientX; };
    el.ontouchend = function (e) { if (sx == null) return; var dx = e.changedTouches[0].clientX - sx; if (Math.abs(dx) > 40) lbGo(dx < 0 ? 1 : -1); sx = null; };
    lbShow();
  }
  function lbGo(d) { LB.i = (LB.i + d + LB.items.length) % LB.items.length; lbShow(); }
  function lbShow() {
    var el = $("#lightbox"), it = LB.items[LB.i];
    if (!it) return;
    var m = Object.assign({}, it.m, { fit: "contain" });
    $(".lb-slide", el).innerHTML = ph(m, { ratio: "3:2", eager: true });
    $(".lb-count", el).textContent = (LB.items.length > 1 ? (LB.i + 1) + " / " + LB.items.length : "") + (it.title || LB.title ? "  ·  " + (it.title || LB.title) : "");
    $(".lb-cap", el).innerHTML = it.caption ? esc(it.caption) : "";
    $$(".lb-thumbs button", el).forEach(function (b, k) { b.classList.toggle("is-on", k === LB.i); });
  }
  function closeLightbox() {
    var el = $("#lightbox");
    el.classList.remove("is-open");
    document.body.classList.remove("lb-lock");
    setTimeout(function () { el.hidden = true; el.innerHTML = ""; }, 220);
  }
  document.addEventListener("keydown", function (e) {
    if ($("#lightbox").hidden) return;
    if (e.key === "Escape") closeLightbox();
    if (e.key === "ArrowRight") lbGo(1);
    if (e.key === "ArrowLeft") lbGo(-1);
  });

  /* ---------------------------------------------------------------- ethos */
  function ethosTab(id) {
    var tabs = P("ethos").tabs || [];
    return tabs.filter(function (t) { return t.id === id; })[0] || tabs.filter(function (t) { return t.id === P("ethos").defaultTab; })[0] || tabs[0];
  }
  function pageEthos(id) {
    var pg = P("ethos"), tabs = pg.tabs || [], tab = ethosTab(id);
    if (!tab) return '<div class="wrap notfound">No tabs yet.</div>';
    return '<div class="page wrap wrap--narrow" data-title="' + esc(tab.label) + '">' +
      '<nav class="tabs" aria-label="About sections">' + tabs.map(function (t) {
        return '<a href="#/ethos/' + esc(t.id) + '" class="' + (t === tab ? "is-active" : "") + '">' + esc(t.label) + "</a>";
      }).join("") + "</nav>" +
      '<div class="ethos-body"><div class="blocks" style="padding-bottom:0">' + renderBlocks(tab.blocks || [], "ethos-" + tab.id) + "</div>" +
      '<hr class="ethos-end"></div></div>';
  }

  /* ---------------------------------------------------------------- services */
  function pageServices() {
    var pg = P("services");
    var items = pg.items || [];
    return '<div class="page wrap wrap--narrow" data-title="' + esc(pg.title || "Services") + '">' +
      '<header class="svc-head">' + (pg.eyebrow ? '<div class="eyebrow">' + esc(pg.eyebrow) + "</div>" : "") +
      '<h1 class="display-sans">' + esc(pg.title || "Services") + "</h1>" + (pg.intro ? '<p class="svc-intro">' + esc(pg.intro) + "</p>" : "") + "</header>" +
      '<div class="svc-list">' + items.map(function (s, i) {
        var n = (i + 1 < 10 ? "0" : "") + (i + 1);
        var tag = s.link ? "a" : "div";
        return "<" + tag + ' class="svc"' + (s.link ? ' href="' + esc(s.link) + '"' : "") + (pg.imageCols ? ' style="--img-cols:' + (+pg.imageCols) + '"' : "") + ">" +
          ph(s.image || {}, { ratio: "16:9", seed: "svc" + i }).replace('<div class="ph', '<div data-sz="svc-img" data-sz-id="services" data-sz-sub="' + i + '" data-sz-h="e" class="ph') +
          '<div class="svc-txt"><h2 class="svc-title"><span class="svc-num">' + n + "</span><span>" + esc(s.title) + "</span></h2>" +
          '<div class="svc-desc">' + rich(s.text) + "</div></div></" + tag + ">";
      }).join("") + "</div></div>";
  }

  /* ---------------------------------------------------------------- connect */
  function pageConnect() {
    var pg = P("connect"), st = S().studio || {}, so = st.socials || {};
    var opts = function (arr) { return '<option value="">Select</option>' + (arr || []).map(function (o) { return "<option>" + esc(o) + "</option>"; }).join(""); };
    var locs = (st.locations || []).map(function (l) {
      return '<div class="detail">' + ICON.pin + "<h4>" + esc(l.name) + ' Studio Address</h4><div class="dbody">' + esc(l.address) +
        (l.mapUrl ? '<br><a class="up" href="' + esc(l.mapUrl) + '" target="_blank" rel="noopener">Google maps directions ↗</a>' : "") + "</div></div>";
    }).join("");
    var wa = st.whatsapp ? "https://wa.me/" + String(st.whatsapp).replace(/[^\d]/g, "") : "";
    var details = locs +
      (st.email ? '<div class="detail">' + ICON.mailSolid + '<h4>Email</h4><div class="dbody"><a href="mailto:' + esc(st.email) + '">' + esc(st.email) + "</a></div></div>" : "") +
      ((st.phones || []).length ? '<div class="detail">' + ICON.whatsapp + '<h4>Phone &amp; Whatsapp</h4><div class="dbody">' + st.phones.map(function (p) { return '<a href="tel:' + esc(p.replace(/\s/g, "")) + '">' + esc(p) + "</a>"; }).join("<br>") +
        (wa ? '<br><a class="up" href="' + wa + '" target="_blank" rel="noopener">Link to Whatsapp</a>' : "") + "</div></div>" : "") +
      ((st.hours || []).length ? '<div class="detail">' + ICON.clock + '<h4>Office Hours</h4><div class="dbody up">' + st.hours.map(esc).join("<br>") + "</div></div>" : "") +
      '<div class="detail">' + ICON.share + '<h4>Socials</h4><div class="dbody"><div class="socials">' +
        (so.instagram && so.instagram.url ? '<a href="' + esc(so.instagram.url) + '" target="_blank" rel="noopener">' + ICON.instagram + esc(so.instagram.handle || "Instagram") + "</a>" : "") +
        (so.linkedin ? '<a href="' + esc(so.linkedin) + '" target="_blank" rel="noopener">' + ICON.linkedin + "LinkedIn</a>" : "") +
        (so.facebook ? '<a href="' + esc(so.facebook) + '" target="_blank" rel="noopener">' + ICON.facebook + "Facebook</a>" : "") + "</div></div></div>";
    var max = +pg.maxChars || 400;
    return '<div class="page wrap wrap--narrow connect" data-title="' + esc(pg.title || "Connect") + '">' +
      (pg.eyebrow ? '<div class="eyebrow eyebrow--serif">' + esc(pg.eyebrow) + "</div>" : "") +
      '<h1 class="display">' + esc(pg.title || "Start a Conversation") + "</h1>" + (pg.intro ? '<p class="lede">' + esc(pg.intro) + "</p>" : "") +
      '<div class="connect-grid grid12"><form class="enquiry" novalidate data-sz="connect-form" data-sz-id="connect" data-sz-h="w e" style="' + colStyle(pg.formCol) + '">' +
      '<div class="form-field"><label for="f-name">Full name *</label><input id="f-name" name="name" required placeholder="' + esc(pg.namePlaceholder || "e.g. Varun Shirvaikar") + '" autocomplete="name"></div>' +
      '<div class="form-field"><span class="flabel">Preferred mode of contact :</span><div class="modes" role="radiogroup">' +
        '<button type="button" data-mode="email" class="is-on" aria-label="Email">' + ICON.mailSolid + '</button><button type="button" data-mode="phone" aria-label="Phone">' + ICON.phone + '</button><button type="button" data-mode="whatsapp" aria-label="Whatsapp">' + ICON.whatsapp + "</button></div>" +
        '<input name="contact" id="f-contact" type="email" placeholder="e.g. varun.shirvaikar@gmail.com" autocomplete="email" aria-label="Your email"></div>' +
      '<div class="form-field"><label for="f-reason">Reason for reaching out:</label><select id="f-reason" name="reason">' + opts(pg.reasons) + "</select></div>" +
      '<div class="form-field"><label for="f-type">Project type:</label><select id="f-type" name="type">' + opts(pg.projectTypes) + "</select></div>" +
      '<div class="form-field"><label for="f-loc">Project location</label><input id="f-loc" name="location" placeholder="e.g. Mumbai, Maharashtra"></div>' +
      '<div class="form-field"><label for="f-msg">Tell us about your project <span class="count">0/' + max + '</span></label><textarea id="f-msg" name="message" maxlength="' + max + '" placeholder="e.g. Tell us about your plot location , site area , and vision....."></textarea></div>' +
      '<button class="btn-dark" type="submit">' + esc(pg.submitLabel || "Send Enquiry") + '</button><p class="form-note" role="status"></p>' +
      '</form><aside class="details" data-sz="connect-details" data-sz-id="connect" data-sz-h="w e" style="' + colStyle(pg.detailsCol) + '">' + details + "</aside></div></div>";
  }

  function hydrateConnect(root) {
    var form = $("form.enquiry", root); if (!form) return;
    var pg = P("connect"), st = S().studio || {};
    var contact = $("#f-contact", form), mode = "email";
    var ph = { email: ["email", "e.g. varun.shirvaikar@gmail.com", "Your email"], phone: ["tel", "e.g. +91 98765 43210", "Your phone number"], whatsapp: ["tel", "e.g. +91 98765 43210 (Whatsapp)", "Your Whatsapp number"] };
    $$(".modes button", form).forEach(function (b) {
      b.onclick = function () {
        mode = b.getAttribute("data-mode");
        $$(".modes button", form).forEach(function (x) { x.classList.toggle("is-on", x === b); });
        contact.type = ph[mode][0]; contact.placeholder = ph[mode][1]; contact.setAttribute("aria-label", ph[mode][2]);
      };
    });
    var msg = $("#f-msg", form), cnt = $(".count", form), max = +pg.maxChars || 400;
    msg.oninput = function () { cnt.textContent = msg.value.length + "/" + max; };
    form.onsubmit = function (e) {
      e.preventDefault();
      var note = $(".form-note", form);
      var data = { name: form.name.value.trim(), preferredContact: mode, contact: contact.value.trim(), reason: form.reason.value, projectType: form.type.value, location: form.location.value.trim(), message: msg.value.trim() };
      if (!data.name || !data.contact) { note.className = "form-note is-err"; note.textContent = "Please add your name and a way to reach you."; return; }
      if (PREVIEW) { note.className = "form-note"; note.textContent = "Preview: the form would be sent now."; return; }
      var endpoint = pg.formEndpoint;
      if (endpoint) {
        note.className = "form-note"; note.textContent = "Sending…";
        fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" }, body: JSON.stringify(data) })
          .then(function (r) { if (!r.ok) throw 0; form.reset(); cnt.textContent = "0/" + max; note.textContent = pg.successMessage || "Thank you — we will be in touch soon."; })
          .catch(function () { note.className = "form-note is-err"; note.textContent = "Something went wrong. Please email us directly."; });
      } else {
        var body = Object.keys(data).map(function (k) { return k + ": " + data[k]; }).join("\n");
        location.href = "mailto:" + (pg.recipient || st.email || "") + "?subject=" + encodeURIComponent("Enquiry — " + data.name) + "&body=" + encodeURIComponent(body);
        note.className = "form-note"; note.textContent = "Opening your email app…";
      }
    };
  }


  /* ---------------------------------------------------------------- resize mode (editor preview only)
     Elements marked data-sz can be selected and resized with handles.
       data-sz     kind of element (block, side, main, text, ill, fig, car, tile, hero-media, …)
       data-sz-id  block id / project slug the size is saved on
       data-sz-sub index inside the block (images)
       data-sz-h   which handles it has: n (space above), s (height), w / e (columns), es (tile corner)
     Widths snap to the 12-column grid of the element's container, heights and spacing to 8px,
     tiles to the index grid. The result is posted to the editor, which stores it in the content. */
  var Sizer = (function () {
    var S = { layout: false, grid: false, el: null, key: null, drag: null };
    var STEP = 8;
    var NAMES = { block: "Block", side: "Text column", main: "Media", text: "Text", ill: "Illustration", fig: "Image", car: "Carousel", tile: "Tile",
      "hero-media": "Header image", "hero-info": "Header text", "svc-img": "Service image", "connect-form": "Form", "connect-details": "Details" };
    var frame, tagLbl, ctxEl, overlay;

    function build() {
      frame = document.createElement("div");
      frame.className = "sz-frame";
      frame.innerHTML = '<div class="sz-tag"><span></span><button data-act="parent" title="Select the element around this one">↑ Parent</button><button data-act="reset" title="Back to the default size">Reset</button></div>' +
        ["n", "s", "w", "e", "se"].map(function (h) { return '<i data-h="' + h + '"></i>'; }).join("");
      document.body.appendChild(frame);
      tagLbl = frame.querySelector(".sz-tag span");
      ctxEl = document.createElement("div"); ctxEl.className = "gov-ctx"; document.body.appendChild(ctxEl);
      overlay = document.createElement("div"); overlay.className = "gov"; overlay.setAttribute("aria-hidden", "true"); document.body.appendChild(overlay);

      frame.querySelector("[data-act=parent]").onclick = function (e) {
        e.stopPropagation();
        var p = S.el && S.el.parentElement && S.el.parentElement.closest("[data-sz]");
        if (p) select(p);
      };
      frame.querySelector("[data-act=reset]").onclick = function (e) {
        e.stopPropagation();
        if (S.el) post(msgFor(S.el, null, true));
      };
      $$("i", frame).forEach(function (hd) { hd.addEventListener("pointerdown", startDrag); });

      document.addEventListener("click", function (e) {
        if (!S.layout || e.target.closest(".sz-frame")) return;
        e.preventDefault(); e.stopPropagation();
        select(e.target.closest("[data-sz]"));
      }, true);
      document.addEventListener("submit", function (e) { if (S.layout) e.preventDefault(); }, true);
      document.addEventListener("mouseover", function (e) {
        if (!S.layout) return;
        var t = e.target.closest("[data-sz]");
        $$(".sz-hover").forEach(function (x) { if (x !== t) x.classList.remove("sz-hover"); });
        if (t && t !== S.el) t.classList.add("sz-hover");
      });
      document.addEventListener("keydown", function (e) { if (e.key === "Escape" && S.layout) select(null); });
      window.addEventListener("resize", function () { place(); drawOverlay(); });
      window.addEventListener("scroll", function () { if (S.el) drawCtx(); }, { passive: true });
    }

    function keyOf(el) { return [el.getAttribute("data-sz"), el.getAttribute("data-sz-id") || "", el.getAttribute("data-sz-sub") || ""].join("|"); }
    function byKey(k) {
      var p = k.split("|");
      return $$('[data-sz="' + p[0] + '"]').filter(function (e) { return (e.getAttribute("data-sz-id") || "") === p[1] && (e.getAttribute("data-sz-sub") || "") === p[2]; })[0];
    }

    function select(el) {
      $$(".sz-hover").forEach(function (x) { x.classList.remove("sz-hover"); });
      S.el = el || null; S.key = el ? keyOf(el) : null;
      place();
      if (el && el.getAttribute("data-sz-id")) post({ type: "aranya:sizeSelect", kind: el.getAttribute("data-sz"), id: el.getAttribute("data-sz-id"), sub: el.getAttribute("data-sz-sub") });
    }

    /* the 12-column grid an element snaps to: its parent grid, or the page column it sits in */
    function gridOf(el) {
      var kind = el.getAttribute("data-sz");
      if (kind === "tile") {
        var tl = el.parentElement, cs0 = getComputedStyle(tl), cols = cs0.gridTemplateColumns.split(" ").length, r0 = tl.getBoundingClientRect();
        return { tiles: true, cols: cols, cell: r0.width / cols };
      }
      var ctx = el.parentElement;
      if (kind === "svc-img") ctx = el.closest(".wrap");
      else if (!ctx.classList.contains("grid12")) ctx = el.closest(".grid12") || el.closest(".wrap");
      var cs = getComputedStyle(ctx), r = ctx.getBoundingClientRect();
      var left = r.left + parseFloat(cs.paddingLeft) + parseFloat(cs.borderLeftWidth);
      var w = r.width - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - parseFloat(cs.borderLeftWidth) - parseFloat(cs.borderRightWidth);
      var g = parseFloat(cs.columnGap);
      if (!isFinite(g) || !ctx.classList.contains("grid12")) g = gapPx();
      var colW = (w - 11 * g) / 12;
      return { ctx: ctx, left: left, width: w, gap: g, colW: colW, pitch: colW + g, top: r.top, height: r.height };
    }
    var _gap = null;
    function gapPx() {
      if (_gap != null) return _gap;
      var pr = document.createElement("div"); pr.className = "grid12"; pr.style.cssText = "position:absolute;visibility:hidden;width:600px";
      document.body.appendChild(pr); _gap = parseFloat(getComputedStyle(pr).columnGap) || 20; pr.remove();
      setTimeout(function () { _gap = null; }, 1000);
      return _gap;
    }
    function snapCols(G, left, right) {
      var i = Math.round((left - G.left) / G.pitch); i = Math.max(0, Math.min(11, i));
      var j = Math.round((right - G.left - G.colW) / G.pitch); j = Math.max(i, Math.min(11, j));
      return [i + 1, j - i + 1];
    }
    function colsOf(el, G) { var r = el.getBoundingClientRect(); return snapCols(G, r.left, r.right); }
    function snap(v) { return Math.max(0, Math.round(v / STEP) * STEP); }

    function label(el) {
      var k = el.getAttribute("data-sz"), r = el.getBoundingClientRect(), txt = NAMES[k] || k;
      if (k === "tile") { var cs = getComputedStyle(el); return txt + " · " + (cs.getPropertyValue("--tw").trim() || 1) + "×" + (cs.getPropertyValue("--th").trim() || 1); }
      if (k === "fig" || (k === "hero-media" && S.drag && S.drag.h === "s")) return txt + " · " + Math.round(r.width) + "×" + Math.round(r.height) + "px";
      if (k === "car") return txt + " · " + Math.round(($(".car-track", el) || el).getBoundingClientRect().height) + "px tall";
      if (k === "block" && S.drag && S.drag.h === "n") return txt + " · " + S.drag.gap + "px above";
      if (k === "block" && S.drag && S.drag.h === "s") return txt + " · " + Math.round(r.height) + "px";
      var c = colsOf(el, gridOf(el));
      if (k === "svc-img") return txt + " · " + c[1] + " of 12 columns";
      return txt + " · columns " + c[0] + "–" + (c[0] + c[1] - 1) + " (" + c[1] + ")";
    }

    function place() {
      if (!frame) return;
      var el = S.el;
      if (!S.layout || !el || !document.contains(el)) { frame.classList.remove("on"); ctxEl.classList.remove("on"); return; }
      var r = el.getBoundingClientRect();
      frame.style.left = r.left + window.scrollX + "px"; frame.style.top = r.top + window.scrollY + "px";
      frame.style.width = r.width + "px"; frame.style.height = r.height + "px";
      var hs = el.getAttribute("data-sz-h") || "";   // space-separated handle names
      var first = el.closest(".blocks") && el.getAttribute("data-sz") === "block" && !el.closest(".block").previousElementSibling;
      $$("i", frame).forEach(function (i) {
        var h = i.getAttribute("data-h");
        var on = hs.split(/\s+/).indexOf(h) > -1;
        if (h === "n" && first) on = false;        // the first block has nothing above it to space from
        i.classList.toggle("on", on);
      });
      frame.classList.toggle("flip", r.top < 90);
      tagLbl.textContent = label(el);
      frame.classList.add("on");
      drawCtx();
    }

    function drawCtx() {
      if (!S.el || !S.grid) { ctxEl.classList.remove("on"); return; }
      var G = gridOf(S.el);
      if (G.tiles) { ctxEl.classList.remove("on"); return; }
      ctxEl.style.left = G.left + window.scrollX + "px"; ctxEl.style.top = G.top + window.scrollY + "px";
      ctxEl.style.width = G.width + "px"; ctxEl.style.height = G.height + "px";
      var html = "";
      for (var i = 0; i < 12; i++) html += '<i style="left:' + (i * G.pitch) + "px;width:" + G.colW + 'px"></i>';
      ctxEl.innerHTML = html;
      ctxEl.classList.add("on");
    }

    function drawOverlay() {
      if (!overlay) return;
      var r0 = route()[0], cells = "";
      if (r0 === "projects") { for (var t = 0; t < 6; t++) cells += "<i></i>"; overlay.innerHTML = '<div class="tiles">' + cells + "</div>"; return; }
      for (var i = 0; i < 12; i++) cells += "<i></i>";
      var narrow = /^(ethos|about|services|connect|contact)$/.test(r0);
      overlay.innerHTML = '<div class="wrap' + (narrow ? " wrap--narrow" : "") + '"><div class="grid12">' + cells + "</div></div>";
    }

    /* ---- dragging */
    function startDrag(e) {
      e.preventDefault(); e.stopPropagation();
      var el = S.el; if (!el) return;
      var h = e.currentTarget.getAttribute("data-h");
      var kind = el.getAttribute("data-sz");
      var sec = el.closest(".block");
      S.drag = {
        h: h, kind: kind, x: e.clientX, y: e.clientY, r0: el.getBoundingClientRect(), G: gridOf(el), hd: e.currentTarget,
        gap0: sec ? parseFloat(getComputedStyle(sec).marginTop) || 0 : 0, gap: 0,
        track0: kind === "car" ? ($(".car-track", el) || el).getBoundingClientRect().height : 0,
        ph0: ($(".ph", el) || el).getBoundingClientRect()
      };
      S.drag.gap = S.drag.gap0;
      var PAIR = { side: "main", main: "side", "connect-form": "connect-details", "connect-details": "connect-form" };
      if (PAIR[kind]) {
        var other = $$('[data-sz="' + PAIR[kind] + '"]').filter(function (x) { return x.getAttribute("data-sz-id") === el.getAttribute("data-sz-id"); })[0];
        var ro = other && other.getBoundingClientRect(), r = S.drag.r0;
        if (other && ro.top < r.bottom && r.top < ro.bottom) {     // side by side, not stacked
          S.drag.other = other; S.drag.otherKind = PAIR[kind];
          S.drag.c0 = colsOf(el, S.drag.G); S.drag.oc0 = colsOf(other, S.drag.G);
        }
      }
      e.currentTarget.classList.add("drag");
      document.documentElement.classList.add("sz-dragging");
      e.currentTarget.setPointerCapture(e.pointerId);
      e.currentTarget.addEventListener("pointermove", moveDrag);
      e.currentTarget.addEventListener("pointerup", endDrag);
      e.currentTarget.addEventListener("pointercancel", endDrag);
    }

    function moveDrag(e) {
      var d = S.drag, el = S.el; if (!d || !el) return;
      var dx = e.clientX - d.x, dy = e.clientY - d.y, r0 = d.r0, G = d.G;
      if (d.kind === "tile") {
        var W = Math.max(1, Math.min(Math.min(3, G.cols), Math.round((r0.width + (d.h !== "s" ? dx : 0)) / G.cell)));
        var H = Math.max(1, Math.min(3, Math.round((r0.height + (d.h !== "e" ? dy : 0)) / G.cell)));
        el.style.setProperty("--tw", W); el.style.setProperty("--th", H);
        d.val = { w: W, h: H };
      } else if (d.h === "w" || d.h === "e") {
        var c = snapCols(G, r0.left + (d.h === "w" ? dx : 0), r0.right + (d.h === "e" ? dx : 0));
        if (d.kind === "svc-img") {
          var n = Math.max(2, Math.min(9, c[0] + c[1] - 1));
          $$(".svc").forEach(function (sv) { sv.style.setProperty("--img-cols", n); });
          d.val = { cols: n };
        } else {
          d.val = { col: c };
          if (d.other) {
            // push the neighbour aside instead of overlapping it
            var a = [c[0], c[0] + c[1] - 1], o = [d.oc0[0], d.oc0[0] + d.oc0[1] - 1];
            if (d.oc0[0] > d.c0[0]) { if (a[1] > 11) a[1] = 11; if (a[1] >= o[0]) o[0] = a[1] + 1; if (o[1] < o[0]) o[1] = o[0]; }
            else { if (a[0] < 2) a[0] = 2; if (a[0] <= o[1]) o[1] = a[0] - 1; if (o[0] > o[1]) o[0] = o[1]; }
            if (a[1] < a[0]) a[1] = a[0];
            c = [a[0], a[1] - a[0] + 1];
            var oc = [o[0], o[1] - o[0] + 1];
            d.other.style.gridColumn = oc[0] + " / span " + oc[1]; d.other.style.gridRow = "1";
            el.style.gridRow = "1";
            d.val = { col: c, otherCol: oc, otherKind: d.otherKind };
          }
          el.style.gridColumn = c[0] + " / span " + c[1];
          if (d.kind === "ill") el.classList.add("is-placed");
        }
      } else if (d.h === "n") {
        d.gap = snap(d.gap0 + dy);
        el.closest(".block").style.setProperty("--gap", d.gap + "px");
        d.val = { gap: d.gap };
      } else if (d.h === "s") {
        if (d.kind === "car") {
          var hh = Math.max(120, snap(d.track0 + dy));
          el.style.setProperty("--car-h", hh + "px");
          d.val = { height: hh };
        } else if (d.kind === "block") {
          var sz = snap(r0.height + dy);
          var sp = el.firstElementChild; if (sp) sp.style.height = sz + "px";
          d.val = { size: sz };
        } else {   // image height → new ratio
          var ph0 = $(".ph", el) || el;
          var w0 = d.ph0.width;
          var nh = Math.max(STEP * 3, snap(d.ph0.height + dy));
          ph0.style.aspectRatio = w0 + " / " + nh;
          if (d.kind === "fig") el.style.setProperty("--r", (w0 / nh).toFixed(4));
          d.val = { ratio: Math.round(w0) + ":" + nh };
        }
      }
      place();
    }

    function endDrag(e) {
      var d = S.drag; if (!d) return;
      d.hd.classList.remove("drag");
      d.hd.removeEventListener("pointermove", moveDrag);
      d.hd.removeEventListener("pointerup", endDrag);
      d.hd.removeEventListener("pointercancel", endDrag);
      document.documentElement.classList.remove("sz-dragging");
      S.drag = null;
      if (d.val && S.el) post(msgFor(S.el, d.val, false));
    }

    function msgFor(el, val, reset) {
      var kind = el.getAttribute("data-sz"), m = { type: "aranya:layout", kind: kind, id: el.getAttribute("data-sz-id"), sub: el.getAttribute("data-sz-sub"), reset: !!reset, value: val || {} };
      // side & main / form & details are saved under their own names (and as a pair when side by side)
      if (!reset && val && val.col && (kind === "side" || kind === "main" || kind === "connect-form" || kind === "connect-details")) {
        m.value = {}; m.value[kind] = val.col;
        if (val.otherKind) m.value[val.otherKind] = val.otherCol;
      }
      return m;
    }

    return {
      setModes: function (o) {
        if (!frame) build();
        S.layout = !!o.layout; S.grid = !!o.grid;
        document.documentElement.classList.toggle("layout-mode", S.layout);
        document.documentElement.classList.toggle("show-grid", S.grid);
        if (!S.layout) { S.el = null; S.key = null; $$(".sz-hover").forEach(function (x) { x.classList.remove("sz-hover"); }); }
        drawOverlay(); place();
      },
      afterRender: function () {
        if (!frame) return;
        drawOverlay();
        S.el = S.key ? byKey(S.key) || null : null;
        if (!S.el) S.key = null;
        setTimeout(place, 30);
      }
    };
  })();

  /* ---------------------------------------------------------------- preview bridge */
  function post(msg) { try { window.parent.postMessage(msg, "*"); } catch (e) { /* ignore */ } }
  if (PREVIEW) {
    document.documentElement.classList.add("is-preview");
    window.addEventListener("message", function (e) {
      var d = e.data || {};
      if (d.type === "aranya:content") {
        C = d.content;
        // the editor sends uploaded files as Blobs; turn them into URLs inside this frame
        var next = {}, m = d.media || {};
        Object.keys(m).forEach(function (k) {
          var v = m[k];
          if (typeof v === "string") next[k] = v;
          else if (v) {
            var sig = v.size + "|" + v.type;   // posted Blobs are copies, so compare by signature
            if (!BLOBS[k] || BLOBS[k].sig !== sig) BLOBS[k] = { sig: sig, u: URL.createObjectURL(v) };
            next[k] = BLOBS[k].u;
          }
        });
        MEDIA = next;
        render(true);
      } else if (d.type === "aranya:navigate") {
        if (location.hash !== d.route) location.hash = d.route; else render(false);
      } else if (d.type === "aranya:modes") {
        Sizer.setModes(d);
      } else if (d.type === "aranya:focusBlock") {
        $$(".is-picked").forEach(function (x) { x.classList.remove("is-picked"); });
        var el = $('[data-block="' + d.id + '"]');
        if (el) { el.classList.add("is-picked"); scrollToBlock(el.id); }
      }
    });
    // Links to other sites would navigate the preview frame away; open them in a tab instead.
    document.addEventListener("click", function (e) {
      var a = e.target.closest && e.target.closest("a[href]");
      if (a && /^(https?:|mailto:|tel:)/.test(a.getAttribute("href"))) { e.preventDefault(); }
    }, true);
  }

  window.addEventListener("hashchange", function () { render(false); });
  render(false);
  if (PREVIEW) post({ type: "aranya:ready" });
})();
