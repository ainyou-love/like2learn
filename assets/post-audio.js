/* Like2Learn audio mode — one file, two jobs.
 *
 * 1. l2lSayBlocks(doc): the readable blocks of a post, in reading order, with the text a
 *    narrator speaks for each. _tools/post_audio.py runs THIS function in Chrome to build the
 *    narration script, and the reader runs it again on the live page to know which element to
 *    highlight. One function on both sides is what keeps block N of the audio pointing at
 *    block N of the page — change it and every narration must be rebuilt.
 *
 * 2. l2lMountAudio(opts): the player the reader shows under a post that has a narration
 *    (resources/post_metadata.json → "audio": "<path of the .audio.json manifest>").
 *    It downloads the audio first (the play button is a progress ring until then). A mini bar
 *    sits under the page (reading mode); pressing play there plays in place, the page following
 *    the voice block by block (a page can take that over through the "l2l:say" event). The bar's
 *    text or expand button opens the full-screen "Đang nghe" view (audio mode) with the
 *    transcript, the current sentence lit, seek bar, sentence steps and speed 0.25×–2×. Page and transcript scroll with the voice until the
 *    reader scrolls by hand; a locate button brings them back to the sentence being read.
 */
(() => {
  "use strict";

  // ---------- 1. readable blocks ----------
  const OUTER_SKIP = "script,style,noscript,template,svg,canvas,nav,button,footer,aside,form,pre,iframe,[hidden],[aria-hidden=true],[data-say-skip],.toc,.toc-toggle,.backdrop";
  const INNER_SKIP = "script,style,noscript,template,svg,canvas,button,[aria-hidden=true],[data-say-skip]";
  const BLOCK_TAGS = new Set(["H1", "H2", "H3", "H4", "H5", "H6", "P", "LI", "BLOCKQUOTE", "DT", "DD", "FIGCAPTION", "TD", "TH", "SUMMARY"]);
  const SPEECH = [
    [/[→⇒➜➝⟶]/g, ", "],
    [/[←⇐]/g, ", "],
    [/≠/g, " khác "],
    [/≈/g, " khoảng "],
    [/~(?=\s*\d)/g, " khoảng "],
    [/\s&\s/g, " và "],
    [/×/g, " nhân "],
    [/₫/g, " đồng"],
    [/\s[·•|]\s/g, ", "],
    [/\s[—–]\s/g, ", "],
    [/[∎■□▪●○◆◇★☆✓✔✗✘]/g, " "],
    [/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}️]/gu, " "],
  ];

  function speakable(text) {
    let s = text.replace(/\s+/g, " ");
    for (const [re, to] of SPEECH) s = s.replace(re, to);
    return s.replace(/\s+([,.;:!?])/g, "$1").replace(/,\s*,/g, ",").replace(/\s+/g, " ").replace(/^[,.;:\s]+/, "").trim();
  }

  function blockText(el) {
    let out = "";
    const walk = (node) => {
      for (const child of node.childNodes) {
        if (child.nodeType === 3) {
          out += child.data;
        } else if (child.nodeType === 1 && !child.matches(INNER_SKIP)) {
          if (child.tagName === "BR") { out += " "; continue; }
          out += "\u0000";
          walk(child);
          out += "\u0000";
        }
      }
    };
    walk(el);
    // \0 marks an element boundary. Letters touching across one are a label glued to its text
    // (<span class="mono">Bài học</span>Thấu cảm) far more often than a word split, so they get
    // a space; everywhere else the marker just goes.
    out = out.replace(/([\p{L}\p{N}])\u0000+(?=[\p{L}\p{N}])/gu, "$1 ").replace(/\u0000/g, "");
    return speakable(out);
  }

  function sayRoot(doc) {
    return doc.querySelector("[data-say-root]") || doc.querySelector("main") || doc.querySelector("article") || doc.body;
  }

  function l2lSayBlocks(doc) {
    const out = [];
    const visit = (el) => {
      for (const child of el.children) {
        if (child.matches(OUTER_SKIP)) continue;
        const ownText = [...child.childNodes].some((n) => n.nodeType === 3 && n.data.trim());
        if (BLOCK_TAGS.has(child.tagName) || ownText) {
          const text = blockText(child);
          if (/[\p{L}\p{N}]/u.test(text)) out.push({ el: child, tag: child.tagName.toLowerCase(), text });
        } else {
          visit(child);
        }
      }
    };
    const root = sayRoot(doc);
    if (root) visit(root);
    return out;
  }

  function blockKey(text) {
    return text.normalize("NFC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim().slice(0, 40);
  }

  window.l2lSayBlocks = l2lSayBlocks;
  window.l2lBlockKey = blockKey;
  // What _tools/post_audio.py reads back from Chrome.
  window.l2lSayScript = (doc = document) => l2lSayBlocks(doc).map((b) => ({ tag: b.tag, text: b.text, key: blockKey(b.text) }));

  // ---------- 2. player ----------
  const ICONS = {
    play: '<path d="M8 5.5v13l11-6.5z" fill="currentColor"/>',
    pause: '<path d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z" fill="currentColor"/>',
    prev: '<path d="M6 5h2.4v14H6zM20 5v14L9.5 12z" fill="currentColor"/>',
    next: '<path d="M15.6 5H18v14h-2.4zM4 5v14l10.5-7z" fill="currentColor"/>',
    expand: '<path d="M6 15l6-6 6 6" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>',
    down: '<path d="M6 9l6 6 6-6" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>',
    page: '<path d="M6 3.5h8.5L19 8v12.5H6z M14 3.5V8h5 M9 12h7M9 15.5h7" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/>',
    locate: '<circle cx="12" cy="12" r="6.5" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="12" cy="12" r="2.4" fill="currentColor"/><path d="M12 1.5v3.5M12 19v3.5M1.5 12H5M19 12h3.5" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
    retry: '<path d="M19 12a7 7 0 1 1-2.05-4.95" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/><path d="M19.5 4v4.5H15" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>',
    toc: '<path d="M4 6.5h2M9 6.5h11M4 12h2M9 12h11M4 17.5h2M9 17.5h11" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>',
    download: '<path d="M12 4v11M7 10.5l5 5 5-5M5 19.5h14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>',
  };
  const SPEEDS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];

  const CSS = `
  .l2l-mini,.l2l-sheet,.l2l-mini *,.l2l-sheet *{box-sizing:border-box}
  .l2l-mini{--a-bg:#1d1715;--a-fg:#f6efe9;--a-dim:#b9aca4;--a-accent:#4f7cff;--a-line:#3a302c;
    flex:none;position:relative;display:flex;align-items:center;gap:6px;min-width:0;max-width:100%;overflow:hidden;
    padding:6px max(10px,env(safe-area-inset-right)) calc(6px + env(safe-area-inset-bottom)) max(10px,env(safe-area-inset-left));
    background:var(--a-bg);color:var(--a-fg);font:14px/1.35 system-ui,sans-serif}
  .l2l-mini .l2l-line{position:absolute;left:0;right:0;top:0;height:3px;background:var(--a-line)}
  .l2l-mini .l2l-line i{display:block;height:100%;width:0;background:var(--a-accent)}
  .l2l-mini button,.l2l-sheet button{position:relative;display:grid;place-items:center;flex:none;width:44px;height:44px;padding:0;border:0;border-radius:50%;background:transparent;color:inherit;cursor:pointer;-webkit-tap-highlight-color:transparent}
  .l2l-mini button svg,.l2l-sheet button svg{width:24px;height:24px}
  .l2l-mini button:disabled,.l2l-sheet button:disabled{cursor:default;opacity:.4}
  .l2l-mini .l2l-play{background:var(--a-fg);color:var(--a-bg)}
  .l2l-mini .l2l-info{display:block;flex:1 1 0;width:auto;min-width:0;height:auto;border-radius:6px;overflow:hidden;text-align:left;padding:4px 0}
  .l2l-mini .l2l-now,.l2l-mini .l2l-sub{display:block;max-width:100%}
  .l2l-mini .l2l-now{overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
  .l2l-mini .l2l-sub{font-size:12px;color:var(--a-dim);font-variant-numeric:tabular-nums;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
  .l2l-mini .l2l-locate[hidden],.l2l-mini .l2l-tocbtn[hidden]{display:none}
  .l2l-toc{position:fixed;left:max(8px,env(safe-area-inset-left));right:max(8px,env(safe-area-inset-right));z-index:40;max-width:32rem;margin:0 auto;
    max-height:min(60dvh,30rem);overflow:auto;overscroll-behavior:contain;padding:6px;border-radius:14px;background:#1d1715;color:#f6efe9;
    box-shadow:0 12px 32px rgba(0,0,0,.35);font:15px/1.35 system-ui,sans-serif}
  .l2l-toc[hidden]{display:none}
  .l2l-toc ol{list-style:none;margin:0;padding:0}
  .l2l-toc button{display:block;width:100%;min-height:44px;padding:10px 12px;border:0;border-radius:8px;background:none;color:inherit;font:inherit;text-align:left;cursor:pointer}
  .l2l-toc button.l2l-sub2{padding-left:28px;color:#b9aca4;font-size:14px}
  .l2l-toc button[aria-current=true]{background:rgba(255,255,255,.12);color:#f6efe9}
  .l2l-mini .l2l-locate.l2l-away{color:var(--a-accent)}
  /* download state: until the file is in, the play button is a progress ring */
  .l2l-play.l2l-loading{background:transparent!important;color:inherit!important}
  .l2l-ring{position:absolute;inset:0;width:100%!important;height:100%!important;transform:rotate(-90deg)}
  .l2l-ring circle{fill:none;stroke-width:3}
  .l2l-ring .l2l-track{stroke:rgba(255,255,255,.18)}
  .l2l-ring .l2l-bar{stroke:var(--a-accent,#4f7cff);stroke-linecap:round;transition:stroke-dashoffset .2s}
  .l2l-ring.l2l-spin{animation:l2l-spin 1s linear infinite}
  @keyframes l2l-spin{to{transform:rotate(270deg)}}
  .l2l-pct{position:relative;font:600 11px/1 system-ui,sans-serif;font-variant-numeric:tabular-nums}
  .l2l-ctrl .l2l-pct{font-size:15px}
  .l2l-sheet{--a-fg:#f6efe9;--a-dim:#a99c94;--a-accent:#4f7cff;
    position:fixed;inset:0;z-index:50;display:flex;flex-direction:column;width:100%;max-width:100vw;overflow:hidden;
    padding:env(safe-area-inset-top) max(16px,env(safe-area-inset-right)) env(safe-area-inset-bottom) max(16px,env(safe-area-inset-left));
    background:linear-gradient(180deg,#5a4840 0%,#2b221f 38%,#151110 100%);color:var(--a-fg);font:16px/1.6 system-ui,sans-serif;
    transform:translateY(100%);visibility:hidden;transition:transform .28s ease,visibility 0s linear .28s}
  .l2l-sheet.open{transform:none;visibility:visible;transition:transform .28s ease}
  @media (prefers-reduced-motion:reduce){.l2l-sheet,.l2l-sheet.open{transition:none}.l2l-ring.l2l-spin{animation:none}}
  .l2l-top{display:flex;align-items:center;gap:8px;padding-top:8px}
  .l2l-top .l2l-close{background:rgba(255,255,255,.12)}
  .l2l-top span{font-size:13px;letter-spacing:.08em;text-transform:uppercase;color:var(--a-dim)}
  .l2l-head{display:flex;flex-direction:column;align-items:center;text-align:center;gap:4px;padding:6px 0 8px}
  .l2l-cover{display:grid;place-items:center;width:84px;height:112px;border-radius:10px;overflow:hidden;
    background:linear-gradient(160deg,#2f5d4a,#9c7a2e);box-shadow:0 10px 28px rgba(0,0,0,.45);color:#fff;
    font:700 14px/1.25 Georgia,serif;padding:10px;margin-bottom:6px}
  .l2l-cover img{width:100%;height:100%;object-fit:cover}
  .l2l-cover:has(img){padding:0}
  .l2l-title{margin:0;font-size:19px;line-height:1.3;font-weight:700}
  .l2l-section{margin:0;font-size:14px;color:var(--a-dim);max-width:100%;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
  .l2l-textwrap{position:relative;flex:1 1 0;min-height:96px;min-width:0;overflow:hidden}
  .l2l-text{position:absolute;inset:0;overflow-y:auto;overscroll-behavior:contain;padding:8px 2px 0;
    -webkit-mask-image:linear-gradient(transparent,#000 24px,#000 calc(100% - 48px),transparent);mask-image:linear-gradient(transparent,#000 24px,#000 calc(100% - 48px),transparent)}
  .l2l-text::after{content:"";display:block;height:40vh}  /* room to bring the last sentence up */
  .l2l-text p{margin:0 0 .9em;font-size:17px;line-height:1.65;overflow-wrap:anywhere}
  .l2l-text p.l2l-h{font-weight:700;color:var(--a-fg)}
  .l2l-text span{color:var(--a-dim);cursor:pointer;border-radius:4px;transition:color .2s}
  .l2l-text span.on{color:var(--a-fg);background:rgba(255,255,255,.08);box-shadow:0 0 0 3px rgba(255,255,255,.08)}
  .l2l-sheet .l2l-back{position:absolute;left:50%;bottom:10px;transform:translateX(-50%);display:flex;align-items:center;gap:6px;
    width:auto;height:auto;min-height:40px;padding:0 16px;border:0;border-radius:20px;background:var(--a-fg);color:#1d1715;font:600 14px system-ui,sans-serif;
    box-shadow:0 6px 18px rgba(0,0,0,.4);cursor:pointer;white-space:nowrap}
  .l2l-sheet .l2l-back[hidden]{display:none}
  .l2l-sheet .l2l-back svg{width:18px;height:18px}
  .l2l-seek{display:grid;grid-template-columns:auto minmax(0,1fr) auto;align-items:center;gap:10px;padding-top:6px;font-size:12px;color:var(--a-dim);font-variant-numeric:tabular-nums}
  .l2l-seek input{width:100%;height:28px;margin:0;accent-color:var(--a-accent);background:transparent}
  .l2l-ctrl{display:flex;align-items:center;justify-content:space-between;gap:4px;padding:6px 0 10px}
  .l2l-ctrl .l2l-play{width:72px;height:72px;background:var(--a-fg);color:#1d1715}
  .l2l-ctrl .l2l-play svg{width:34px;height:34px}
  .l2l-ctrl .l2l-step svg{width:30px;height:30px}
  .l2l-ctrl .l2l-speed{width:auto;min-width:56px;padding:0 10px;border-radius:22px;background:rgba(255,255,255,.12);font:600 14px system-ui,sans-serif}
  .l2l-speeds{display:grid;grid-template-columns:repeat(4,1fr);gap:8px;margin:0 0 10px;padding:10px;border-radius:14px;background:rgba(255,255,255,.08)}
  .l2l-speeds[hidden]{display:none}
  .l2l-speeds button{width:auto;min-width:0;height:40px;border-radius:20px;background:rgba(255,255,255,.08);font:600 14px system-ui,sans-serif;font-variant-numeric:tabular-nums}
  .l2l-speeds button[aria-pressed=true]{background:var(--a-fg);color:#1d1715}
  .l2l-voice{text-align:center;font-size:12px;color:var(--a-dim);padding-bottom:8px}
  @media (min-width:720px){
    .l2l-sheet{padding-left:calc(50% - 320px);padding-right:calc(50% - 320px)}
    .l2l-cover{width:120px;height:160px}
  }
  @media (pointer:fine){ .l2l-mini button{width:36px;height:36px} }
  `;
  const FRAME_CSS = `.l2l-say-on{background:color-mix(in srgb,#f2c94c 30%,transparent)!important;border-radius:4px;box-shadow:0 0 0 4px color-mix(in srgb,#f2c94c 30%,transparent);transition:background .25s}`;

  // The outline's chapters: the narrated h2 blocks, with h3 under them, each with its first
  // sentence. Read from the manifest, so it needs no rebuild. Fewer than two gives none (a board
  // brings its own block bar).
  function outlineOf(blocks, sentences) {
    const first = new Map();
    sentences.forEach((s, i) => { if (!first.has(s.p)) first.set(s.p, i); });
    const out = [];
    blocks.forEach((b, i) => {
      if ((b.tag === "h2" || b.tag === "h3") && first.has(i)) {
        out.push({ block: i, sentence: first.get(i), level: b.tag === "h3" ? 2 : 1, text: b.text });
      }
    });
    return out.length >= 2 ? out : [];
  }
  window.l2lOutline = outlineOf;

  const icon = (name) => `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[name]}</svg>`;
  const RING_C = 2 * Math.PI * 20;
  const ring = (fraction) => {
    const known = fraction != null;
    const offset = known ? RING_C * (1 - Math.max(0, Math.min(1, fraction))) : RING_C * 0.7;
    return `<svg class="l2l-ring${known ? "" : " l2l-spin"}" viewBox="0 0 44 44" aria-hidden="true"><circle class="l2l-track" cx="22" cy="22" r="20"/>` +
      `<circle class="l2l-bar" cx="22" cy="22" r="20" stroke-dasharray="${RING_C}" stroke-dashoffset="${offset}"/></svg>` +
      (known ? `<span class="l2l-pct">${Math.floor(fraction * 100)}%</span>` : "");
  };
  const clock = (s) => {
    s = Math.max(0, Math.floor(s || 0));
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = String(s % 60).padStart(2, "0");
    return h ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${String(m).padStart(2, "0")}:${sec}`;
  };
  const mb = (bytes) => `${(bytes / 1e6).toFixed(1)} MB`;
  const el = (tag, props = {}, html) => {
    const node = Object.assign(document.createElement(tag), props);
    if (html != null) node.innerHTML = html;
    return node;
  };
  const store = {
    get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } },
  };
  const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

  // Nearest ancestor that scrolls on its own, or null for the document.
  function scrollerOf(node) {
    const doc = node.ownerDocument, win = doc.defaultView;
    for (let n = node.parentElement; n && n !== doc.body && n !== doc.documentElement; n = n.parentElement) {
      const o = win.getComputedStyle(n).overflowY;
      if ((o === "auto" || o === "scroll") && n.scrollHeight > n.clientHeight + 1) return n;
    }
    return null;
  }

  // Bring a point of `node` (frac 0 = its top, 1 = its bottom) to ~35% down the viewport.
  // Scrolls only the node's own scroller — never an outer page, which scrollIntoView does
  // from inside an iframe on iOS. Without `always`, it moves only when the point has left
  // the comfortable middle band, so reading along is not a constant jitter.
  function follow(node, frac = 0, always = false) {
    if (!node?.isConnected) return;
    const win = node.ownerDocument.defaultView;
    const box = scrollerOf(node);
    const r = node.getBoundingClientRect();
    const y = r.top + r.height * frac;
    const top = box ? box.getBoundingClientRect().top : 0;
    const view = box ? box.clientHeight : win.innerHeight;
    const rel = y - top;
    if (!always && rel > view * 0.15 && rel < view * 0.7) return;
    const from = box ? box.scrollTop : win.scrollY;
    const target = Math.max(0, from + rel - view * 0.35);
    // Glide for a sentence-to-sentence move; jump for anything longer. A long smooth scroll
    // that a new sentence interrupts is measured mid-flight and overshoots.
    const glide = !reducedMotion() && Math.abs(target - from) < view * 1.5;
    (box || win).scrollTo({ top: target, behavior: glide ? "smooth" : "auto" });
  }

  function inView(node) {
    if (!node?.isConnected) return true;
    const win = node.ownerDocument.defaultView;
    const box = scrollerOf(node);
    const r = node.getBoundingClientRect();
    const top = box ? box.getBoundingClientRect().top : 0;
    const bottom = box ? top + box.clientHeight : win.innerHeight;
    return r.bottom > top + 8 && r.top < bottom - 8;
  }

  async function l2lMountAudio({ manifestUrl, frame, host = document.body, subject = "", cover = "" }) {
    const res = await fetch(manifestUrl, { signal: AbortSignal.timeout(8000) });
    if (!res.ok) throw new Error(`audio manifest ${res.status}`);
    const m = await res.json();
    const sentences = m.sentences.map(([start, end, p, text]) => ({ start, end, p, text }));
    if (!sentences.length) return null;
    const blocks = m.blocks || [];
    const posKey = `l2l-audio:${manifestUrl}`;
    const audioUrl = new URL(m.audio, new URL(manifestUrl, location.href)).href;

    if (!document.getElementById("l2l-audio-css")) document.head.append(el("style", { id: "l2l-audio-css", textContent: CSS }));

    // The file is downloaded whole (fetch → Blob) before anything can play: the play button
    // only appears once it is in, seeking is then instant, and iOS — which ignores preload —
    // has nothing left to fetch when the listener taps play.
    const audio = el("audio", { preload: "auto" });
    audio.setAttribute("playsinline", "");

    // mini bar (reading mode)
    const mini = el("div", { className: "l2l-mini", role: "region" });
    mini.setAttribute("aria-label", "Nghe bài viết");
    const line = el("div", { className: "l2l-line" }, "<i></i>");
    const miniPlay = el("button", { className: "l2l-play", type: "button" });
    const info = el("button", { className: "l2l-info", type: "button", title: "Mở chế độ nghe" });
    const now = el("span", { className: "l2l-now", textContent: `Nghe bài · ${subject}` });
    const sub = el("span", { className: "l2l-sub" });
    info.append(now, sub);
    const locate = el("button", { className: "l2l-locate", type: "button", title: "Đến đoạn đang đọc", hidden: true }, icon("locate"));
    const expand = el("button", { type: "button", title: "Mở chế độ nghe" }, icon("expand"));
    const chapters = outlineOf(blocks, sentences);
    const tocBtn = el("button", { className: "l2l-tocbtn", type: "button", title: "Mục lục", hidden: !chapters.length }, icon("toc"));
    tocBtn.setAttribute("aria-haspopup", "true");
    tocBtn.setAttribute("aria-expanded", "false");
    for (const b of [locate, expand, tocBtn]) b.setAttribute("aria-label", b.title);
    mini.append(line, miniPlay, info, tocBtn, locate, expand);

    // outline: jump the page (and the voice) to a chapter without leaving reading mode
    const toc = el("nav", { className: "l2l-toc", hidden: true });
    toc.setAttribute("aria-label", "Mục lục");
    const tocList = el("ol");
    const tocButtons = chapters.map((c) => {
      const b = el("button", { type: "button", textContent: c.text, className: c.level === 2 ? "l2l-sub2" : "" });
      b.addEventListener("click", () => goChapter(c));
      const li = el("li");
      li.append(b);
      tocList.append(li);
      return b;
    });
    toc.append(tocList);

    // full-screen sheet (audio mode)
    const sheet = el("section", { className: "l2l-sheet" });
    sheet.setAttribute("aria-label", "Đang nghe");
    sheet.inert = true;
    const top = el("div", { className: "l2l-top" });
    const close = el("button", { className: "l2l-close", type: "button", title: "Về chế độ đọc" }, icon("down"));
    close.setAttribute("aria-label", close.title);
    top.append(close, el("span", { textContent: "Đang nghe" }));
    const head = el("div", { className: "l2l-head" });
    const coverBox = el("div", { className: "l2l-cover" });
    if (cover) {
      const img = el("img", { src: cover, alt: "" });
      img.addEventListener("error", () => { img.remove(); coverBox.textContent = subject; });
      coverBox.append(img);
    } else {
      coverBox.textContent = subject;
    }
    const title = el("h2", { className: "l2l-title", textContent: subject });
    const section = el("p", { className: "l2l-section" });
    head.append(coverBox, title, section);
    const textWrap = el("div", { className: "l2l-textwrap" });
    const text = el("div", { className: "l2l-text" });
    const back = el("button", { className: "l2l-back", type: "button", hidden: true }, `${icon("locate")}<span>Về câu đang đọc</span>`);
    textWrap.append(text, back);
    const seek = el("div", { className: "l2l-seek" });
    const tNow = el("span", { textContent: "00:00" });
    const range = el("input", { type: "range", min: 0, max: m.duration || 0, step: 0.1, value: 0 });
    range.setAttribute("aria-label", "Vị trí");
    const tEnd = el("span", { textContent: clock(m.duration) });
    seek.append(tNow, range, tEnd);
    const speeds = el("div", { className: "l2l-speeds", hidden: true, role: "group" });
    speeds.setAttribute("aria-label", "Tốc độ đọc");
    const speedButtons = SPEEDS.map((r) => {
      const b = el("button", { type: "button", textContent: `${r}×` });
      b.dataset.rate = r;
      speeds.append(b);
      return b;
    });
    const ctrl = el("div", { className: "l2l-ctrl" });
    const toPage = el("button", { type: "button", title: "Về chế độ đọc" }, icon("page"));
    const prev = el("button", { className: "l2l-step", type: "button", title: "Câu trước" }, icon("prev"));
    const play = el("button", { className: "l2l-play", type: "button" });
    const next = el("button", { className: "l2l-step", type: "button", title: "Câu sau" }, icon("next"));
    const speed = el("button", { className: "l2l-speed", type: "button", title: "Tốc độ đọc", textContent: "1×" });
    speed.setAttribute("aria-expanded", "false");
    for (const b of [toPage, prev, next, speed]) b.setAttribute("aria-label", b.title);
    ctrl.append(toPage, prev, play, next, speed);
    const voice = el("div", { className: "l2l-voice", textContent: m.voice ? `Giọng đọc: ${m.voice}` : "" });
    sheet.append(top, head, textWrap, seek, speeds, ctrl, voice);

    // transcript: one <p> per block, one <span> per sentence
    const spans = [];
    const posInBlock = [];  // [index within its block, sentences in that block]
    let para = null, paraIndex = -1;
    sentences.forEach((s, i) => {
      if (s.p !== paraIndex) {
        paraIndex = s.p;
        para = el("p");
        if (/^h[1-6]$/.test(blocks[s.p]?.tag || "")) para.className = "l2l-h";
        text.append(para);
      } else {
        para.append(" ");
      }
      const span = el("span", { textContent: s.text });
      span.dataset.i = i;
      para.append(span);
      spans.push(span);
    });
    sentences.forEach((s, i) => {
      let a = i, b = i;
      while (a > 0 && sentences[a - 1].p === s.p) a--;
      while (b < sentences.length - 1 && sentences[b + 1].p === s.p) b++;
      posInBlock[i] = [i - a, b - a + 1];
    });

    // section label: the latest heading block at or before the current block
    const headingFor = [];
    let lastHeading = "";
    blocks.forEach((b, i) => {
      if (/^h[1-3]$/.test(b.tag)) lastHeading = b.text;
      headingFor[i] = lastHeading;
    });

    // ---- state ----
    let pageBlocks = [];
    let current = -1, litEl = null, hasPlayed = false;
    let ready = false, loadState = "idle", loadFraction = null, blobUrl = "";
    // Following: the page (reading mode) and the transcript (audio mode) each scroll with the
    // voice until the reader scrolls them by hand; the locate buttons bring them back.
    let followPage = true, followText = true;

    const indexAt = (t) => {
      let lo = 0, hi = sentences.length - 1, ans = 0;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (sentences[mid].start <= t + 0.05) { ans = mid; lo = mid + 1; } else hi = mid - 1;
      }
      return ans;
    };
    const sheetOpen = () => sheet.classList.contains("open");
    const started = () => hasPlayed || !audio.paused;

    // A page that shows its blocks some other way than scrolling (a board that pans to a block)
    // takes this over: it gets a cancelable "l2l:say" on the element being read and calls
    // preventDefault. detail.always is true when the reader asked to be brought back.
    function followPageNow(always) {
      if (!litEl || current < 0) return;
      const win = litEl.ownerDocument.defaultView;
      const say = new win.CustomEvent("l2l:say", { bubbles: true, cancelable: true, detail: { always: Boolean(always) } });
      if (!litEl.dispatchEvent(say)) return;
      const [k, n] = posInBlock[current];
      follow(litEl, n > 1 ? k / n : 0, always);
    }
    function followTextNow(always) {
      if (current >= 0) follow(spans[current], 0, always);
    }
    // The locate button stays in the bar once listening starts and turns blue when the page
    // has been scrolled away from the voice; the transcript's pill shows only then.
    function updateLocators() {
      locate.hidden = !(started() && litEl);
      locate.classList.toggle("l2l-away", started() && !followPage && !inView(litEl));
      back.hidden = !(sheetOpen() && started() && !followText && !inView(spans[current]));
    }

    function render(force) {
      const t = audio.currentTime;
      const dur = (ready && audio.duration) || m.duration || 0;
      line.firstChild.style.width = dur ? `${(t / dur) * 100}%` : "0";
      if (!range.matches(":active")) range.value = t;
      tNow.textContent = clock(t);
      if (ready) sub.textContent = `${clock(t)} / ${clock(dur)}${audio.playbackRate !== 1 ? ` · ${audio.playbackRate}×` : ""}`;
      const i = indexAt(t);
      const s = sentences[i];
      const changed = i !== current;
      // Light the page block being read — only once listening has started, so opening a post
      // with audio does not paint its first heading.
      const want = (started() && !audio.ended && pageBlocks[s.p]) || null;
      if (want !== litEl) {
        litEl?.classList.remove("l2l-say-on");
        litEl = want;
        litEl?.classList.add("l2l-say-on");
      }
      if (changed || force) {
        spans[current]?.classList.remove("on");
        current = i;
        spans[i].classList.add("on");
        if (started()) now.textContent = s.text;
        const heading = headingFor[s.p];
        section.textContent = heading && heading !== s.text && heading !== subject ? heading : "";
        if (started() && !audio.ended) {
          if (followText && sheetOpen()) followTextNow(force);
          if (followPage && !sheetOpen()) followPageNow(false);
        }
      }
      updateLocators();
    }

    function setButtons() {
      const playing = !audio.paused;
      for (const b of [miniPlay, play]) {
        b.classList.toggle("l2l-loading", loadState === "loading");
        b.disabled = loadState === "loading";
        if (loadState === "loading") {
          b.innerHTML = ring(loadFraction);
          b.title = loadFraction != null ? `Đang tải audio ${Math.floor(loadFraction * 100)}%` : "Đang tải audio";
        } else if (loadState === "error") {
          b.innerHTML = icon("retry");
          b.title = "Tải lại audio";
        } else if (loadState === "idle") {
          b.innerHTML = icon("download");
          b.title = "Tải audio để nghe";
        } else {
          b.innerHTML = icon(playing ? "pause" : "play");
          b.title = playing ? "Tạm dừng" : "Nghe";
        }
        b.setAttribute("aria-label", b.title);
      }
      for (const b of [prev, next]) b.disabled = !ready;
      range.disabled = !ready;
      if (!ready) {
        sub.textContent = loadState === "loading"
          ? `Đang tải audio${loadFraction != null ? ` ${Math.floor(loadFraction * 100)}%` : "…"}${m.size ? ` · ${mb(m.size)}` : ""}`
          : loadState === "error" ? "Không tải được audio · chạm ↻ để thử lại"
          : `Chạm để tải audio · ${clock(m.duration)}${m.size ? ` · ${mb(m.size)}` : ""}`;
      }
      if ("mediaSession" in navigator) navigator.mediaSession.playbackState = playing ? "playing" : "paused";
    }

    async function download() {
      if (loadState === "loading" || ready) return;
      loadState = "loading";
      loadFraction = null;
      setButtons();
      try {
        const r = await fetch(audioUrl);
        if (!r.ok) throw new Error(`audio ${r.status}`);
        const total = Number(r.headers.get("content-length")) || m.size || 0;
        if (total) m.size = total;
        let blob;
        if (r.body && total) {
          const reader = r.body.getReader();
          const chunks = [];
          let got = 0, shown = -1;
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            chunks.push(value);
            got += value.length;
            loadFraction = Math.min(0.99, got / total);
            const pct = Math.floor(loadFraction * 100);
            if (pct !== shown) { shown = pct; setButtons(); }
          }
          blob = new Blob(chunks, { type: r.headers.get("content-type") || "audio/mp4" });
        } else {
          blob = await r.blob();
        }
        blobUrl = URL.createObjectURL(blob);
        audio.src = blobUrl;
        audio.load();
        ready = true;
        loadState = "ready";
      } catch (error) {
        console.warn("audio download failed:", error);
        loadState = "error";
      }
      setButtons();
      render(true);
    }

    function toggle() {
      if (!ready) return download();
      if (audio.paused) audio.play().catch(() => {}); else audio.pause();
    }
    function jump(i, autoplay) {
      if (!ready) return;
      i = Math.max(0, Math.min(sentences.length - 1, i));
      hasPlayed = true;
      followPage = followText = true;
      audio.currentTime = sentences[i].start;
      render(true);
      if (autoplay && audio.paused) audio.play().catch(() => {});
    }
    function step(d) {
      const t = audio.currentTime;
      // "previous" from deep inside a sentence restarts it, like a music player.
      if (d < 0 && t - sentences[current]?.start > 1.5) return jump(current);
      jump(current + d);
    }
    function showSpeeds(open) {
      speeds.hidden = !open;
      speed.setAttribute("aria-expanded", String(open));
      if (open) speedButtons.find((b) => Number(b.dataset.rate) === audio.playbackRate)?.focus({ preventScroll: true });
    }
    function setRate(r) {
      audio.playbackRate = audio.defaultPlaybackRate = r;
      store.set("l2l-audio:rate", r);
      showRate();
      render(true);
    }
    function showRate() {
      const r = audio.playbackRate;
      speed.textContent = `${r}×`;
      for (const b of speedButtons) b.setAttribute("aria-pressed", String(Number(b.dataset.rate) === r));
    }
    function chapterAt(block) {
      let k = -1;
      chapters.forEach((c, j) => { if (c.block <= block) k = j; });
      return k;
    }
    function showToc(open) {
      toc.hidden = !open;
      tocBtn.setAttribute("aria-expanded", String(open));
      if (!open) return;
      toc.style.bottom = `${Math.max(8, innerHeight - mini.getBoundingClientRect().top + 8)}px`;
      const k = chapterAt(current >= 0 ? sentences[current].p : -1);
      tocButtons.forEach((b, j) => b.setAttribute("aria-current", String(j === k)));
      const target = tocButtons[Math.max(k, 0)];
      target.scrollIntoView({ block: "nearest" });
      target.focus({ preventScroll: true });
    }
    function goChapter(c) {
      showToc(false);
      tocBtn.focus({ preventScroll: true });
      if (!ready) {
        if (pageBlocks[c.block]) follow(pageBlocks[c.block], 0, true);
        return;
      }
      jump(c.sentence, false);
      followPage = true;
      followPageNow(true);
      updateLocators();
    }

    function openSheet(open) {
      sheet.classList.toggle("open", open);
      sheet.inert = !open;
      if (open) {
        followText = true;
        render(true);
        followTextNow(true);
        play.focus({ preventScroll: true });
      } else {
        showSpeeds(false);
        followPage = true;
        expand.focus({ preventScroll: true });
        render(true);
        followPageNow(true);
      }
      updateLocators();
    }

    // Playing from the mini bar stays in reading mode: the page follows the voice block by block,
    // starting at the block being read. The listen view opens only from the bar's text or ⌃.
    miniPlay.addEventListener("click", () => {
      const willPlay = ready && audio.paused;
      toggle();
      if (willPlay) {
        hasPlayed = true;
        followPage = true;
        render(true);
        followPageNow(true);
        updateLocators();
      }
    });
    play.addEventListener("click", toggle);
    info.addEventListener("click", () => openSheet(true));
    tocBtn.addEventListener("click", () => showToc(toc.hidden));
    document.addEventListener("pointerdown", (e) => { if (!toc.hidden && !toc.contains(e.target) && !tocBtn.contains(e.target)) showToc(false); });
    document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !toc.hidden) { showToc(false); tocBtn.focus({ preventScroll: true }); } });
    expand.addEventListener("click", () => openSheet(true));
    close.addEventListener("click", () => openSheet(false));
    toPage.addEventListener("click", () => openSheet(false));
    locate.addEventListener("click", () => { followPage = true; followPageNow(true); updateLocators(); });
    back.addEventListener("click", () => { followText = true; followTextNow(true); updateLocators(); });
    prev.addEventListener("click", () => step(-1));
    next.addEventListener("click", () => step(1));
    speed.addEventListener("click", () => showSpeeds(speeds.hidden));
    speeds.addEventListener("click", (e) => {
      const b = e.target.closest("button[data-rate]");
      if (b) { setRate(Number(b.dataset.rate)); showSpeeds(false); }
    });
    text.addEventListener("click", (e) => {
      const span = e.target.closest("span[data-i]");
      if (span) jump(Number(span.dataset.i), true);
    });
    // A hand on the transcript stops it following; the "Về câu đang đọc" pill brings it back.
    const leaveText = () => { if (started()) { followText = false; updateLocators(); } };
    text.addEventListener("wheel", leaveText, { passive: true });
    text.addEventListener("touchmove", leaveText, { passive: true });
    text.addEventListener("scroll", () => { if (!back.hidden || !followText) updateLocators(); }, { passive: true });
    range.addEventListener("input", () => { audio.currentTime = Number(range.value); render(); });
    sheet.addEventListener("keydown", (e) => {
      if (e.key === "Escape") { if (!speeds.hidden) showSpeeds(false); else openSheet(false); }
      else if (e.key === " " && e.target.tagName !== "INPUT") { e.preventDefault(); toggle(); }
      else if (e.key === "ArrowLeft" && e.target.tagName !== "INPUT") step(-1);
      else if (e.key === "ArrowRight" && e.target.tagName !== "INPUT") step(1);
    });

    let lastSaved = 0;
    audio.addEventListener("timeupdate", () => {
      render();
      if (Math.abs(audio.currentTime - lastSaved) > 5) {
        lastSaved = audio.currentTime;
        store.set(posKey, audio.ended ? 0 : audio.currentTime);
      }
    });
    audio.addEventListener("seeked", () => render(true));
    audio.addEventListener("play", () => {
      hasPlayed = true;
      followPage = followText = true;  // pressing play again means "read along with me"
      setButtons();
      render(true);
    });
    audio.addEventListener("pause", () => { setButtons(); store.set(posKey, audio.currentTime); });
    audio.addEventListener("ended", () => { store.set(posKey, 0); setButtons(); render(true); });
    audio.addEventListener("loadedmetadata", () => {
      range.max = audio.duration;
      tEnd.textContent = clock(audio.duration);
      const saved = Number(store.get(posKey)) || 0;
      if (saved > 0 && saved < audio.duration - 2) audio.currentTime = saved;
      audio.playbackRate = audio.defaultPlaybackRate;
      showRate();
      render(true);
    });
    audio.addEventListener("ratechange", showRate);
    const rate = Number(store.get("l2l-audio:rate"));
    if (SPEEDS.includes(rate)) audio.playbackRate = audio.defaultPlaybackRate = rate;
    showRate();

    if ("mediaSession" in navigator) {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: subject, artist: m.voice ? `Like2Learn · ${m.voice}` : "Like2Learn", album: "Like2Learn",
        ...(cover ? { artwork: [{ src: cover }] } : {}),
      });
      const actions = {
        play: () => toggle(), pause: () => audio.pause(),
        previoustrack: () => step(-1), nexttrack: () => step(1),
        seekto: (d) => { audio.currentTime = d.seekTime; },
      };
      for (const [k, fn] of Object.entries(actions)) {
        try { navigator.mediaSession.setActionHandler(k, fn); } catch { /* unsupported action */ }
      }
    }

    // ---- page highlight: map manifest blocks onto the live page's blocks ----
    function bindFrame() {
      const doc = frame?.contentDocument;
      if (!doc?.body) return;
      if (!doc.getElementById("l2l-say-css")) {
        const style = doc.createElement("style");
        style.id = "l2l-say-css";
        style.textContent = FRAME_CSS;
        doc.head.append(style);
      }
      const live = l2lSayBlocks(doc);
      // Same function, same page → same list. If the page was edited after the narration was
      // built, match by key in order and leave unmatched blocks unhighlighted.
      pageBlocks = blocks.map(() => null);
      let j = 0;
      blocks.forEach((b, i) => {
        for (let k = j; k < Math.min(live.length, j + 12); k++) {
          if (blockKey(live[k].text) === b.key) { pageBlocks[i] = live[k].el; j = k + 1; return; }
        }
      });
      // A hand on the page stops it following; the locate button in the bar brings it back.
      const leavePage = () => { if (started()) { followPage = false; updateLocators(); } };
      doc.addEventListener("wheel", leavePage, { passive: true });
      doc.addEventListener("pointerdown", () => showToc(false));
      doc.addEventListener("touchmove", leavePage, { passive: true });
      doc.defaultView.addEventListener("scroll", () => { if (!followPage) updateLocators(); }, { passive: true });
      litEl = null;
      render(true);
    }

    setButtons();
    // On screen only once every control is wired: if anything above throws, the reader shows
    // no player rather than a bar whose buttons do nothing.
    host.append(audio, mini, toc, sheet);
    render(true);
    // Hook the page up last: bindFrame renders, and a cached post can already be loaded
    // when the player mounts, so everything render() uses must exist before this runs.
    if (frame) {
      frame.addEventListener("load", bindFrame);
      if (frame.contentDocument?.readyState === "complete") bindFrame();
    }
    // Download right away unless the reader asked the browser to save data — then the
    // button offers the download instead.
    if (!navigator.connection?.saveData) download();
    return { audio, mini, sheet, open: openSheet };
  }

  window.l2lMountAudio = l2lMountAudio;
})();
