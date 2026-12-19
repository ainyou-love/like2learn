---
name: post-audio
description: Give a like2learn post an audio mode — a Vietnamese narration (phantinh's vn_text_to_audio module, vsay-nam, default voice "Thùy Dung", nữ giọng miền Nam) that the /post/ reader plays under the page with a mobile "Đang nghe" view, synced sentence transcript and the current paragraph lit on the page. Use whenever someone wants a post read aloud, "có audio", "bản nghe", "chế độ nghe", "audio mode", "đọc bài này thành giọng nói", "thêm audio cho bài", or asks to create a new post *with* audio, update an existing post to support audio, change a post's narration voice, rebuild a narration after the post was edited, or remove a post's audio. Also use when the reader's player is missing, out of sync, or highlights the wrong paragraph, or when sync_post_metadata.py warns about an audio manifest. Not for writing the post itself (generate-learning-doc, gen-tech-doc-html, tech-doc-report, create-technical-single-html write it; this skill runs after them) and not for filing it (page-structure).
---

# Post audio mode

A post has an audio mode when its entry in `resources/post_metadata.json` names a narration
manifest:

```json
"Custom-Post/01-tam-ly-hoc-ve-tien.html": { ..., "audio": "Custom-Post/01-tam-ly-hoc-ve-tien.audio.json" }
```

`"audio": ""` (the default) means no audio, and such a post behaves exactly as before — the
reader never even loads the player script. So audio is strictly additive: adding it to one post
cannot break another.

## The pieces

| File | Role |
|---|---|
| `resources/<post>.m4a` | The narration, mono AAC 48 kbps (~21 MB/hour), beside the post and named after it. |
| `resources/<post>.audio.json` | The manifest: `audio` (file name), `size` (bytes, shown while it downloads), `voice`, `duration`, `post_sha256`, `blocks` (one per readable element: `tag`, `key`, `text`) and `sentences` as `[start, end, block, text]`. |
| `assets/post-audio.js` | Both `l2lSayBlocks()` — which elements of a page are read, and what is said for each — and the player. |
| `_tools/post_audio.py` | Builds, attaches and removes narrations. |
| `_includes/post-reader.html` | Loads the player when the post's metadata has `audio`. |
| `_tools/sync_post_metadata.py` | Keeps the `audio` field across runs, `--set-audio` sets it, warns when files are missing or the post changed since narration. |

The one idea to hold on to: **`l2lSayBlocks()` runs twice** — once in Chrome when the narration is
built, once in the reader on the live page. Block N of the audio is block N of the page because
it is the same function on the same HTML. Each block becomes one paragraph (blank-line
separated) of the text phantinh narrates, and phantinh numbers sentences by paragraph, so the
timeline maps straight back to page elements. If you change `l2lSayBlocks`, the speech
replacements in `SPEECH`, or a narrated post, rebuild that post's narration.

## Before you start

- **phantinh is running** — the api at `http://localhost:8888` (`PHANTINH_API_URL`) and the
  vsay-nam daemon behind it. Check with
  `curl -s localhost:8888/graphql/ -H 'Content-Type: application/json' -d '{"query":"{ttsVoices(moduleId:\"vn_text_to_audio\"){defaultVoice}}"}'`.
- **Playwright for Python** with Google Chrome installed (the build opens the post in Chrome),
  and **ffmpeg**.

## Add audio to a post (new or existing)

A new post is written and filed first — its own skill, then `page-structure` (file it, map its
`/post/` name, sync). Audio comes last, because the narration is built from the finished page.

```bash
python3 _tools/post_audio.py script <post>            # optional: read what will be spoken
python3 _tools/post_audio.py build  <post>            # narrate, encode, write manifest, register
```

`<post>` can be the `/post/` name (`01-tam-ly-hoc-ve-tien.html`), the path under `resources/`, or
a full path. Build prints one line per 25 sentences; a typical 30k-character post is ~200
sentences and takes a few minutes.

Then:

1. `python3 _tools/sync_post_metadata.py` runs clean for that post (no `WARN … audio`).
2. Open `/post/<name>` at phone width (390px) and check: the mini player shows under the page
   with a download ring, which turns into ▶ once the audio is in; ▶ starts playback and stays
   on the page, which jumps to the block being read and follows it block by block (lit as it
   goes); the locate button in the bar turns blue when you scroll away and brings you back;
   tapping the bar's text or ⌃ opens the "Đang nghe" view (audio mode) with the transcript
   following the voice; scrolling the transcript by hand shows "Về câu đang đọc", which brings
   it back; ⏮ / ⏭ step by sentence; the speed button opens 0.25×–2×.
3. Stage the `.m4a` and `.audio.json` with the metadata change. An unstaged `.m4a` deploys as a
   player that cannot load.

### Voice

The default is `"Thùy Dung"` — nữ, giọng miền Nam, the module's default and starred voice. Pass
`--voice` for another; ids are exact, with diacritics. Southern female alternatives:
`"Thục Đoan"` (kể chuyện), `"Mỹ Duyên"`, `"Kim Thanh"` (đọc truyện). The full list comes from the
MCP tool `tts_voices` or `apps/api/phantinh/modules/vn_text_to_audio.yaml` in phantinh. Keep
one voice across a series (all Custom-Post entries, all chapters of a book).

### Through the phantinh-tts MCP server

When the session has phantinh's MCP server (`tts_generate`, `tts_job`, `tts_voices`,
`tts_split_sentences`; install with
`claude mcp add phantinh-tts -- uv run --script <phantinh>/mcp/tts_server.py`), you can narrate
through it and let the tool only attach the result — the same jobs, same output:

```bash
python3 _tools/post_audio.py script <post> --out /tmp/<name>.txt
```
then `tts_generate(path="/tmp/<name>.txt", voice="Thùy Dung", title="<name>")`, then
```bash
python3 _tools/post_audio.py build <post> --from-job <job id>
```

`script --out` reports how many parts the post needs; a post over ~45,000 characters is
narrated as several jobs (the module caps a job at 50,000), and `--from-job` then takes one job
per part, in order. `tts_split_sentences(path=…)` previews the sentence split for free.

`build` refuses a job whose paragraphs do not match the page block by block — the usual cause is
a job narrated from an older version of the post. Rebuild without `--from-job`.

A failed or stalled job: `tts_job(job_id, retry=True, wait=True)` resumes from the segments
already made, then `build <post> --from-job <job id>`.

## Update or remove

- **Post edited** → `sync_post_metadata.py` warns `post changed since its narration was built`.
  Rebuild with `build <post>`; it overwrites the `.m4a` and manifest in place. A pure CSS change
  does not alter what is read, but rebuilding is the only check.
- **Remove** → `python3 _tools/post_audio.py remove <post>` deletes both files and clears the field.
- **Turn the player off site-wide** → set `"audio_enabled": false` at the top of
  `post_metadata.json`; per-post `audio` values are kept.

## What gets read

`l2lSayBlocks` reads `[data-say-root]`, else `<main>`, else `<article>`, else `<body>`, and takes
headings, paragraphs, list items, blockquotes, table cells, captions, and any `<div>`/`<span>`
holding its own text (kickers, callouts, section labels). It skips `nav`, `aside`, `footer`,
`button`, `form`, `pre`, `svg`, anything `aria-hidden="true"` or `hidden`, and `.toc`. To keep
something on the page but out of the narration, give it `data-say-skip`. Symbols are turned into
speech (`→` becomes a pause, `≠` "khác", `~5` "khoảng 5", `&` "và", `₫` "đồng"); extend `SPEECH`
in `assets/post-audio.js` when a post reads a symbol badly — then rebuild the narrated posts.

A post made of blocks you move between rather than scroll (a pan-and-zoom board, a canvas
export, a deck), or one whose narration is in another language than the page, carries its
narration beside the blocks and answers the player's `l2l:say` event to move to the block being
read: see `references/block-visuals.md` for the contract and a template.

When writing a new post meant to be listened to, keep that in mind: put the reading content in
`<main>`, decorative text in `aria-hidden` SVG, and navigation in `<nav>`.

## How the player behaves

- **Download first.** The reader fetches the whole `.m4a` as soon as the post opens (a progress
  ring with % sits where ▶ will be) and plays it from memory, so seeking is instant and iOS —
  which ignores `preload` — has nothing left to fetch on tap. With the browser's Save-Data on,
  it waits for a tap on the download button instead. A failed download shows ↻ to retry.
- **Two modes.** Reading mode is the page plus the mini bar; audio mode is the full-screen
  "Đang nghe" view. Pressing ▶ in the mini bar plays in reading mode: the page follows the
  voice block by block. The bar's text or ⌃ opens audio mode; ⌄ or the page button goes back,
  scrolled to the paragraph being read.
- **Following.** The page and the transcript each scroll with the voice until the reader
  scrolls them by hand. Then the transcript shows a "Về câu đang đọc" pill and the mini bar's
  locate button turns blue; either brings the view back and resumes following, as do ▶, ⏮ / ⏭
  and tapping a sentence.
- **Outline.** When the narration has two or more h2 chapters (h3 nested under them), the mini
  bar shows ≡: a list of chapters, the current one marked; picking one moves the page and the
  voice there and keeps playing or paused as it was. Built from the manifest's `blocks`, so it
  needs no rebuild. A board has none; it brings its own block bar (`references/block-visuals.md`).
- **Speed** 0.25× to 2×, remembered across posts; position is remembered per post.

## When the reader misbehaves

- **No player** — the post's metadata has no `audio`, `audio_enabled` is false, or the manifest
  404s (unstaged / wrong path). The console logs `audio mode unavailable: …`.
- **Ring never finishes / ↻** — the `.m4a` did not download (404, or offline). The console logs
  `audio download failed: …`.
- **Plays, but nothing lights on the page** — the page's blocks no longer match the manifest's
  `key`s (post edited after narration). The transcript in the "Đang nghe" view still works;
  rebuild to restore the page highlight.
- **Wrong word spoken** — fix the text in the post or the `SPEECH` table, then rebuild.
