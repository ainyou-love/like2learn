---
name: generate-learning-doc
description: "Turn a raw Vietnamese YouTube transcript (pasted text, a .txt/.md/.docx/.pdf file, or just the YouTube link — the transcript is fetched automatically) into a numbered 'Sổ ghi chép · No.NN' learning notebook HTML page in a resources/ subfolder, using the fixed sổ tiết kiệm passbook template. Runs two sequential subagents: Fable summarizes the script part by part, keeping verbatim quotes, numbers, names and concrete actions; then Opus writes the sections and line-art SVGs and builds the page. Use whenever the user pastes a transcript/script/sub/phụ đề, a lecture/podcast/book-talk text, or a YouTube URL of one, and asks to ghi chú, tóm tắt thành sổ, tạo file html ghi chú, làm entry/số tiếp theo, or 'gen learning doc' — even if they only say 'đây là script, số 13' without mentioning HTML. Do NOT use for editing CSS/JS of an existing entry, the Jekyll index.html, or a plain one-paragraph summary in chat."
argument-hint: "<raw text | file path | YouTube URL> [số thứ tự]"
---

# Generate learning doc

Raw Vietnamese transcript (or a YouTube link to one) → `resources/<folder>/NN-<slug>.html` (or `YYYY-MM-DD-<slug>.html` in a dated folder), a notebook entry that looks the same as No.12.

This is a pipeline you coordinate. It runs in two stages, one after the other, with a check after each. You don't write the notes or the HTML yourself: separate subagents keep the summary faithful to the script, and keep the page faithful to the summary.

```
raw script ──► [1] Fable: sectioned notes ──► quote check ──► [2] Opus: meta.json + sections.html ──► build_doc.py ──► resources/<folder>/NN-slug.html
```

| File | Used by | Contains |
|------|---------|----------|
| `references/summary-rules.md` | step 1 subagent | Vietnamese context-keeping rules, notes format |
| `references/page-content.md` | step 2 subagent | meta.json + section markup, callout/quote rules, SVG rules |
| `assets/template.html` | build script | Fixed CSS/JS/layout copied from entry No.12 |
| `scripts/fetch_transcript.py` | you | Downloads a YouTube video's transcript as plain text into `raw.txt` |
| `scripts/check_quotes.py` | you | Flags quoted phrases in the notes that aren't word-for-word from the script |
| `scripts/build_doc.py` | step 2 subagent | Fills template, generates TOC, validates, writes the file |

`<skill-dir>` below = `.claude/skills/generate-learning-doc`.

## 0. Gather inputs

1. **Raw content.** YouTube URL: fetch it in item 6 (below). Pasted text: use it as is. File path: `.txt`/`.md` → Read it; `.pdf` → Read with `pages`; `.docx` → load the `anthropic-skills:docx` skill to extract the text. Nothing given → ask for it.
2. **Folder.** `index.html` shows `resources/` as a folder tree, so pick where the entry belongs:
   - one chapter (or a few) of a book → `resources/ebooks/<Author>/<Book>/`, e.g. `ebooks/Donald-Trump/Nghe-thuat-dam-phan/`, and note the chapter number for step 2
   - a standalone video or talk → `resources/Custom-Post/`
   - anything else → an existing folder under `resources/topics/`, or a new one

   If the source doesn't make the folder obvious, ask with AskUserQuestion and list the existing folders (`find resources -type d`). Folder names use ASCII with hyphens, like the existing ones.
3. **Entry number or date.** Only `resources/topics/ai/summary-posts/` is dated: its entries take the source's publish date instead of a number (`YYYY-MM-DD-<slug>.html`) — for a YouTube URL the `PUBLISHED:` line the fetch script prints in item 6, otherwise ask. Two entries may share a date; their slugs keep them apart. Every other folder — `Custom-Post`, book chapters, other topics — stays numbered. For a numbered folder: use the number the user gave. If they gave none, take the highest `NN` in the chosen folder (`ls resources/<folder>/[0-9][0-9]-*.html`), add 1 (a new folder starts at 01), and confirm it with AskUserQuestion (gaps like a missing No.10 may be deliberate, so don't fill them silently). Each folder keeps its own sequence; only `Custom-Post` notes get `/NN` short links. If `resources/<folder>/NN-*.html` already exists, ask before overwriting — that's a published entry.
4. **Time.** Run `date +%Y%m%d%H%M%S` and `date +%Y` in Bash. Don't trust your own sense of today's date.
5. **Source URL.** Keep the original link (the YouTube URL, or a link the user gave with pasted text). Step 2 puts it in `meta.json` as `source_url`: the footer links to it and a YouTube URL is embedded as a player under the hero. Pasted text with no link → `none`; ask only if the user mentioned a source they can link.
6. **Work dir.** `tmp/learning-notes/<NN or date>-<timestamp>/`. Write the raw content to `raw.txt` there, unchanged. Subagents read the file instead of getting the script pasted into their prompt, so nothing gets lost when the prompt is copied.

   For a YouTube URL, let the script write `raw.txt`. It needs `uv`, which installs the library on first run:

   ```bash
   uv run <skill-dir>/scripts/fetch_transcript.py "<url>" -l vi -o <work>/raw.txt
   ```

   On success it prints `SOURCE: <title> · <channel>`, `PUBLISHED: <YYYY-MM-DD>` (Vietnam time, the date a dated entry takes) and then `OK`. `-l vi` already matches regional tracks like `vi-VN` and prefers uploaded captions over auto-generated ones. Use the `SOURCE` line plus the URL as the source context for step 1: the title and author are what let the notes fix misheard names. If it says `SOURCE: unknown`, ask the user for the title and author before step 1.

   On failure it exits with `ERROR: <ErrorType>: <reason>`:
   - `NoTranscriptFound`: the video has no Vietnamese track; the error lists the languages it does have. Ask the user whether to translate one (`-l <code> --translate vi`). Machine-translated text is weaker, so don't pick it silently.
   - `IpBlocked` / `RequestBlocked`: YouTube is rate-limiting this IP. Don't loop on retries; ask the user to wait and retry, or to paste the text from downsub.com instead.
   - Anything else (`TranscriptsDisabled`, `VideoUnavailable`, `AgeRestricted`, a network or timeout error, …): tell the user the reason and ask them to paste the transcript text instead.

   Auto-generated captions have no punctuation and break lines mid-phrase. That's expected; step 1 handles it.

## 1. Notes — Fable subagent

Spawn with the Agent tool, `model: "fable"`, `subagent_type: "general-purpose"`:

```
Read <skill-dir>/references/summary-rules.md — it is your full instruction set.
Raw script: <work>/raw.txt
Source context: <title / author / URL the user gave or the fetch script's SOURCE line, or "unknown">
Entry number: No.<NN>
Write the notes to: <work>/notes.md
Do not write HTML and do not touch any file outside <work>/.
```

Wait for it to finish before doing anything else. Step 2 depends on this output, so the two steps can't run in parallel.

Then check its work:

```bash
python3 <skill-dir>/scripts/check_quotes.py <work>/notes.md <work>/raw.txt
```

- `NOT VERBATIM` lines mean a quote was reworded, which breaks the main rule. First rule out the name/unit corrections listed under `## Sửa lỗi phiên âm`; those are expected. For each remaining one, find the real sentence in `raw.txt` and fix it in `notes.md` yourself: cut words to shorten it, never reword. If more than a third of the quotes fail, the summary is untrustworthy: send it back to the same agent (SendMessage) with the list.
- Skim `notes.md` against the script's structure. Parts should be in document order, and characters shouldn't be merged together. Don't rewrite the style; only fix things that are missing or wrong.

## 2. Page — Opus subagent

Spawn with the Agent tool, `model: "opus"`, `subagent_type: "general-purpose"`:

```
Read <skill-dir>/references/page-content.md — it is your full instruction set.
Notes (only content source): <work>/notes.md
Entry number: <NN>  or  Entry date: <YYYY-MM-DD>   Year: <YYYY>
Book chapter: <e.g. 4–5, or "none">
Source URL: <the YouTube/original link, or "none">
Write meta.json and sections.html into: <work>/
Build into: resources/<folder>
Do not edit assets/template.html, do not read raw.txt, do not pass --force.
```

(Add `--force is allowed` only if the user approved overwriting in step 0.)

## 3. Verify and report

- Confirm the output file exists and `build_doc.py` finished with `OK`. If the subagent stopped at `ERROR`, run the build again yourself after fixing the reported spot in `sections.html`.
- Register the page on the site index. The `page-structure` skill is the contract for this — where the file sits, what its `<head>` must carry, and how it gets recorded. Follow it rather than working from memory:

  ```bash
  python3 _tools/sync_post_metadata.py
  python3 _tools/sync_post_metadata.py --set-category "<folder>/<NN-slug>.html" "<category>"
  ```

  A `WARN` about the head means the page is missing its `<title>` or `<meta name="description">`; fix the page, not the JSON. Pick the one existing category that fits (a book chapter takes its earlier chapters'), and only invent a new one when none does — say so in the report if you do.

  A notebook can also carry a lead image shown above it in the reader. It is optional and most have none; add one only when the user supplies an image, following the `feature_img` convention in `page-structure`.

  When the user asks for the notebook *with audio* (có audio, bản nghe, chế độ nghe), finish the registration first, then follow the `post-audio` skill: `python3 _tools/post_audio.py build <NN-slug>.html` narrates the finished page (default voice "Thùy Dung", nữ miền Nam) and attaches the player. Without that ask, leave it out — audio is opt-in per post.
- Tell the user:
  - the output path
  - the section titles
  - any WARN lines
  - the quote-check result (e.g. "18/18 quotes verbatim", or which ones you fixed)
  - where `notes.md` is, so they can proofread the summary

Don't start a dev server or open a browser; the user previews the page themselves.
