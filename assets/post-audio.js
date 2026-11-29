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
 *    A mini bar sits under the page; it expands to a full-screen "Đang nghe" view with the
 *    transcript, the current sentence lit, seek bar and sentence-step controls.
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
    headphones: '<path d="M4 15v-3a8 8 0 0 1 16 0v3" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><rect x="3" y="14" width="5" height="7" rx="2" fill="currentColor"/><rect x="16" y="14" width="5" height="7" rx="2" fill="currentColor"/>',
  };
  const SPEEDS = [1, 1.25, 1.5, 1.75, 2, 0.75];

  const CSS = `
  .l2l-mini{--a-bg:#1d1715;--a-fg:#f6efe9;--a-dim:#b9aca4;--a-accent:#4f7cff;--a-line:#3a302c;
    flex:none;position:relative;display:flex;align-items:center;gap:8px;min-width:0;max-width:100%;overflow:hidden;
    padding:6px max(10px,env(safe-area-inset-right)) calc(6px + env(safe-area-inset-bottom)) max(10px,env(safe-area-inset-left));
    background:var(--a-bg);color:var(--a-fg);font:14px/1.35 system-ui,sans-serif}
  .l2l-mini .l2l-line{position:absolute;left:0;right:0;top:0;height:3px;background:var(--a-line)}
  .l2l-mini .l2l-line i{display:block;height:100%;width:0;background:var(--a-accent)}
  .l2l-mini button,.l2l-sheet button{display:grid;place-items:center;flex:none;width:44px;height:44px;padding:0;border:0;border-radius:50%;background:transparent;color:inherit;cursor:pointer;-webkit-tap-highlight-color:transparent}
  .l2l-mini button svg,.l2l-sheet button svg{width:24px;height:24px}
  .l2l-mini .l2l-play{background:var(--a-fg);color:var(--a-bg)}
  .l2l-mini .l2l-info{display:block;flex:1 1 0;width:auto;min-width:0;height:auto;border-radius:6px;overflow:hidden;text-align:left;padding:4px 0}
  .l2l-mini .l2l-now,.l2l-mini .l2l-sub{display:block;max-width:100%}
  .l2l-mini .l2l-now{overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
  .l2l-mini .l2l-sub{font-size:12px;color:var(--a-dim);font-variant-numeric:tabular-nums;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
  .l2l-mini *,.l2l-sheet *{box-sizing:border-box}
  .l2l-sheet{--a-fg:#f6efe9;--a-dim:#a99c94;--a-accent:#4f7cff;--a-track:#4a3f3a;
    position:fixed;inset:0;z-index:50;display:flex;flex-direction:column;box-sizing:border-box;width:100%;max-width:100vw;overflow:hidden;
    padding:env(safe-area-inset-top) max(16px,env(safe-area-inset-right)) env(safe-area-inset-bottom) max(16px,env(safe-area-inset-left));
    background:linear-gradient(180deg,#5a4840 0%,#2b221f 38%,#151110 100%);color:var(--a-fg);font:16px/1.6 system-ui,sans-serif;
    transform:translateY(100%);visibility:hidden;transition:transform .28s ease,visibility 0s linear .28s}
  .l2l-sheet.open{transform:none;visibility:visible;transition:transform .28s ease}
  @media (prefers-reduced-motion:reduce){.l2l-sheet,.l2l-sheet.open{transition:none}}
  .l2l-top{display:flex;align-items:center;gap:8px;padding-top:8px}
  .l2l-top .l2l-close{background:rgba(255,255,255,.12)}
  .l2l-top span{font-size:13px;letter-spacing:.08em;text-transform:uppercase;color:var(--a-dim)}
  .l2l-head{display:flex;flex-direction:column;align-items:center;text-align:center;gap:4px;padding:8px 0 10px}
  .l2l-cover{display:grid;place-items:center;width:96px;height:128px;border-radius:10px;overflow:hidden;
    background:linear-gradient(160deg,#2f5d4a,#9c7a2e);box-shadow:0 10px 28px rgba(0,0,0,.45);color:#fff;
    font:700 15px/1.25 Georgia,serif;padding:10px;margin-bottom:6px}
  .l2l-cover img{width:100%;height:100%;object-fit:cover}
  .l2l-cover:has(img){padding:0}
  .l2l-title{margin:0;font-size:19px;line-height:1.3;font-weight:700}
  .l2l-section{margin:0;font-size:14px;color:var(--a-dim);max-width:100%;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
  .l2l-text{flex:1;min-height:0;overflow-y:auto;overscroll-behavior:contain;padding:8px 2px 40vh;
    -webkit-mask-image:linear-gradient(transparent,#000 24px,#000 calc(100% - 48px),transparent);mask-image:linear-gradient(transparent,#000 24px,#000 calc(100% - 48px),transparent)}
  .l2l-text p{margin:0 0 .9em;font-size:17px;line-height:1.65;overflow-wrap:anywhere}
  .l2l-text p.l2l-h{font-weight:700;color:var(--a-fg)}
  .l2l-text span{color:var(--a-dim);cursor:pointer;border-radius:4px;transition:color .2s}
  .l2l-text span.on{color:var(--a-fg);background:rgba(255,255,255,.08);box-shadow:0 0 0 3px rgba(255,255,255,.08)}
  .l2l-seek{display:grid;grid-template-columns:auto minmax(0,1fr) auto;align-items:center;gap:10px;padding-top:6px;font-size:12px;color:var(--a-dim);font-variant-numeric:tabular-nums}
  .l2l-seek input{width:100%;height:28px;margin:0;accent-color:var(--a-accent);background:transparent}
  .l2l-ctrl{display:flex;align-items:center;justify-content:space-between;gap:4px;padding:6px 0 14px}
  .l2l-ctrl .l2l-play{width:72px;height:72px;background:var(--a-fg);color:#1d1715}
  .l2l-ctrl .l2l-play svg{width:34px;height:34px}
  .l2l-ctrl .l2l-step svg{width:30px;height:30px}
  .l2l-ctrl .l2l-speed{width:auto;min-width:52px;padding:0 10px;border-radius:22px;background:rgba(255,255,255,.12);font:600 14px system-ui,sans-serif}
  .l2l-voice{text-align:center;font-size:12px;color:var(--a-dim);padding-bottom:8px}
  @media (min-width:720px){
    .l2l-sheet{padding-left:calc(50% - 320px);padding-right:calc(50% - 320px)}
    .l2l-cover{width:120px;height:160px}
  }
  @media (pointer:fine){ .l2l-mini button{width:36px;height:36px} }
  `;
  const FRAME_CSS = `.l2l-say-on{background:color-mix(in srgb,#f2c94c 30%,transparent)!important;border-radius:4px;box-shadow:0 0 0 4px color-mix(in srgb,#f2c94c 30%,transparent);transition:background .25s}`;

  const icon = (name) => `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[name]}</svg>`;
  const clock = (s) => {
    s = Math.max(0, Math.floor(s || 0));
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = String(s % 60).padStart(2, "0");
    return h ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${String(m).padStart(2, "0")}:${sec}`;
  };
  const el = (tag, props = {}, html) => {
    const node = Object.assign(document.createElement(tag), props);
    if (html != null) node.innerHTML = html;
    return node;
  };
  const store = {
    get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } },
  };

  async function l2lMountAudio({ manifestUrl, frame, host = document.body, subject = "", cover = "" }) {
    const res = await fetch(manifestUrl, { signal: AbortSignal.timeout(8000) });
    if (!res.ok) throw new Error(`audio manifest ${res.status}`);
    const m = await res.json();
    const sentences = m.sentences.map(([start, end, p, text]) => ({ start, end, p, text }));
    if (!sentences.length) return null;
    const blocks = m.blocks || [];
    const posKey = `l2l-audio:${manifestUrl}`;

    if (!document.getElementById("l2l-audio-css")) document.head.append(el("style", { id: "l2l-audio-css", textContent: CSS }));

    const audio = el("audio", { preload: "metadata", src: new URL(m.audio, new URL(manifestUrl, location.href)).href });
    audio.setAttribute("playsinline", "");

    // mini bar
    const mini = el("div", { className: "l2l-mini", role: "region" });
    mini.setAttribute("aria-label", "Nghe bài viết");
    const line = el("div", { className: "l2l-line" }, "<i></i>");
    const miniPlay = el("button", { className: "l2l-play", type: "button" }, icon("play"));
    const info = el("button", { className: "l2l-info", type: "button", title: "Mở chế độ nghe" });
    const now = el("span", { className: "l2l-now", textContent: `Nghe bài · ${subject}` });
    const sub = el("span", { className: "l2l-sub" });
    info.append(now, sub);
    const expand = el("button", { type: "button", title: "Mở chế độ nghe" }, icon("expand"));
    expand.setAttribute("aria-label", expand.title);
    mini.append(line, miniPlay, info, expand);

    // full-screen sheet
    const sheet = el("section", { className: "l2l-sheet" });
    sheet.setAttribute("aria-label", "Đang nghe");
    sheet.inert = true;
    const top = el("div", { className: "l2l-top" });
    const close = el("button", { className: "l2l-close", type: "button", title: "Thu nhỏ" }, icon("down"));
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
    const text = el("div", { className: "l2l-text" });
    const seek = el("div", { className: "l2l-seek" });
    const tNow = el("span", { textContent: "00:00" });
    const range = el("input", { type: "range", min: 0, max: m.duration || 0, step: 0.1, value: 0 });
    range.setAttribute("aria-label", "Vị trí");
    const tEnd = el("span", { textContent: clock(m.duration) });
    seek.append(tNow, range, tEnd);
    const ctrl = el("div", { className: "l2l-ctrl" });
    const toPage = el("button", { type: "button", title: "Xem trên trang" }, icon("page"));
    const prev = el("button", { className: "l2l-step", type: "button", title: "Câu trước" }, icon("prev"));
    const play = el("button", { className: "l2l-play", type: "button" }, icon("play"));
    const next = el("button", { className: "l2l-step", type: "button", title: "Câu sau" }, icon("next"));
    const speed = el("button", { className: "l2l-speed", type: "button", title: "Tốc độ đọc", textContent: "1×" });
    for (const b of [toPage, prev, next, speed]) b.setAttribute("aria-label", b.title);
    ctrl.append(toPage, prev, play, next, speed);
    const voice = el("div", { className: "l2l-voice", textContent: m.voice ? `Giọng đọc: ${m.voice}` : "" });
    sheet.append(top, head, text, seek, ctrl, voice);

    // transcript: one <p> per block, one <span> per sentence
    const spans = [];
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
    text.addEventListener("click", (e) => {
      const span = e.target.closest("span[data-i]");
      if (span) jump(Number(span.dataset.i), true);
    });

    // section label: the latest heading block at or before the current block
    const headingFor = [];
    let lastHeading = "";
    blocks.forEach((b, i) => {
      if (/^h[1-3]$/.test(b.tag)) lastHeading = b.text;
      headingFor[i] = lastHeading;
    });


    // ---- page highlight: map manifest blocks onto the live page's blocks ----
    let pageBlocks = [];
    let followPausedUntil = 0;
    let current = -1, litEl = null, hasPlayed = false;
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
      const pause = () => { followPausedUntil = Date.now() + 6000; };
      doc.addEventListener("wheel", pause, { passive: true });
      doc.addEventListener("touchmove", pause, { passive: true });
      litEl = null;
      render(true);
    }

    // ---- state ----
    const indexAt = (t) => {
      let lo = 0, hi = sentences.length - 1, ans = 0;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (sentences[mid].start <= t + 0.05) { ans = mid; lo = mid + 1; } else hi = mid - 1;
      }
      return ans;
    };
    function render(force) {
      const t = audio.currentTime;
      const dur = audio.duration || m.duration || 0;
      line.firstChild.style.width = dur ? `${(t / dur) * 100}%` : "0";
      if (!range.matches(":active")) range.value = t;
      tNow.textContent = clock(t);
      sub.textContent = `${clock(t)} / ${clock(dur)}${audio.playbackRate !== 1 ? ` · ${audio.playbackRate}×` : ""}`;
      const i = indexAt(t);
      const s = sentences[i];
      const started = hasPlayed || !audio.paused;
      // Light the page block being read — only once listening has started, so opening a post
      // with audio does not paint its first heading.
      const want = (started && !audio.ended && pageBlocks[s.p]) || null;
      if (want !== litEl) {
        litEl?.classList.remove("l2l-say-on");
        litEl = want;
        if (litEl) {
          litEl.classList.add("l2l-say-on");
          if (Date.now() > followPausedUntil && !sheet.classList.contains("open")) {
            litEl.scrollIntoView({ block: "center", behavior: "smooth" });
          }
        }
      }
      if (i === current && !force) return;
      spans[current]?.classList.remove("on");
      current = i;
      spans[i].classList.add("on");
      if (sheet.classList.contains("open")) spans[i].scrollIntoView({ block: "center", behavior: force ? "auto" : "smooth" });
      if (started) now.textContent = s.text;
      const heading = headingFor[s.p];
      section.textContent = heading && heading !== s.text && heading !== subject ? heading : "";
    }
    function setPlaying() {
      const playing = !audio.paused;
      for (const b of [miniPlay, play]) {
        b.innerHTML = icon(playing ? "pause" : "play");
        b.title = playing ? "Tạm dừng" : "Nghe";
        b.setAttribute("aria-label", b.title);
      }
      if ("mediaSession" in navigator) navigator.mediaSession.playbackState = playing ? "playing" : "paused";
    }
    function toggle() {
      if (audio.paused) audio.play().catch(() => {}); else audio.pause();
    }
    function jump(i, autoplay) {
      i = Math.max(0, Math.min(sentences.length - 1, i));
      hasPlayed = true;
      audio.currentTime = sentences[i].start;
      followPausedUntil = 0;
      render(true);
      if (autoplay && audio.paused) audio.play().catch(() => {});
    }
    function step(d) {
      const t = audio.currentTime;
      // "previous" from deep inside a sentence restarts it, like a music player.
      if (d < 0 && t - sentences[current]?.start > 1.5) return jump(current);
      jump(current + d);
    }
    function openSheet(open) {
      sheet.classList.toggle("open", open);
      sheet.inert = !open;
      if (open) {
        render(true);
        spans[current]?.scrollIntoView({ block: "center" });
        play.focus({ preventScroll: true });
      } else {
        expand.focus({ preventScroll: true });
        followPausedUntil = 0;
        if (litEl) litEl.scrollIntoView({ block: "center" });
      }
    }

    miniPlay.addEventListener("click", toggle);
    play.addEventListener("click", toggle);
    info.addEventListener("click", () => openSheet(true));
    expand.addEventListener("click", () => openSheet(true));
    close.addEventListener("click", () => openSheet(false));
    toPage.addEventListener("click", () => openSheet(false));
    prev.addEventListener("click", () => step(-1));
    next.addEventListener("click", () => step(1));
    speed.addEventListener("click", () => {
      const r = SPEEDS[(SPEEDS.indexOf(audio.playbackRate) + 1) % SPEEDS.length];
      audio.playbackRate = r;
      speed.textContent = `${r}×`;
      store.set("l2l-audio:rate", r);
      render(true);
    });
    range.addEventListener("input", () => { audio.currentTime = Number(range.value); render(); });
    sheet.addEventListener("keydown", (e) => {
      if (e.key === "Escape") openSheet(false);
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
    audio.addEventListener("play", () => { hasPlayed = true; setPlaying(); render(true); });
    audio.addEventListener("pause", () => { setPlaying(); store.set(posKey, audio.currentTime); });
    audio.addEventListener("ended", () => { store.set(posKey, 0); render(true); });
    audio.addEventListener("loadedmetadata", () => {
      range.max = audio.duration;
      tEnd.textContent = clock(audio.duration);
      const saved = Number(store.get(posKey)) || 0;
      if (saved > 0 && saved < audio.duration - 2) audio.currentTime = saved;
      render(true);
    });
    const rate = Number(store.get("l2l-audio:rate"));
    if (SPEEDS.includes(rate)) { audio.playbackRate = audio.defaultPlaybackRate = rate; speed.textContent = `${rate}×`; }
    audio.addEventListener("ratechange", () => { speed.textContent = `${audio.playbackRate}×`; });

    if ("mediaSession" in navigator) {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: subject, artist: m.voice ? `Like2Learn · ${m.voice}` : "Like2Learn", album: "Like2Learn",
        ...(cover ? { artwork: [{ src: cover }] } : {}),
      });
      const actions = {
        play: () => audio.play(), pause: () => audio.pause(),
        previoustrack: () => step(-1), nexttrack: () => step(1),
        seekto: (d) => { audio.currentTime = d.seekTime; },
      };
      for (const [k, fn] of Object.entries(actions)) {
        try { navigator.mediaSession.setActionHandler(k, fn); } catch { /* unsupported action */ }
      }
    }

    sub.textContent = `${clock(0)} / ${clock(m.duration)}`;
    // On screen only once every control is wired: if anything above throws, the reader shows
    // no player rather than a bar whose buttons do nothing.
    host.append(audio, mini, sheet);
    render(true);
    // Hook the page up last: bindFrame renders, and a cached post can already be loaded
    // when the player mounts, so everything render() uses must exist before this runs.
    if (frame) {
      frame.addEventListener("load", bindFrame);
      if (frame.contentDocument?.readyState === "complete") bindFrame();
    }
    return { audio, mini, sheet, open: openSheet };
  }

  window.l2lMountAudio = l2lMountAudio;
})();
