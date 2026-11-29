#!/usr/bin/env python3
"""Give a post an audio mode: a Vietnamese narration the reader plays under the page.

Usage:
  python3 _tools/post_audio.py script <post>              # print the narration text, change nothing
  python3 _tools/post_audio.py build  <post> [--voice V]  # narrate with phantinh, attach, register
  python3 _tools/post_audio.py build  <post> --from-job <job id or dir> [...]
                                                          # attach audio the phantinh MCP already made
  python3 _tools/post_audio.py remove <post>              # drop the audio, back to a plain post

<post> is a path under resources/ ("Custom-Post/01-tam-ly-hoc-ve-tien.html"), the full path, or a
/post/ name ("01-tam-ly-hoc-ve-tien.html").

What build does:
1. Opens the post in Chrome (Playwright, channel "chrome") and runs l2lSayScript() from
   assets/post-audio.js — the same function the reader runs to find what to highlight — to get
   one text block per readable element. Blocks are joined with blank lines, so phantinh's
   splitter numbers its paragraphs exactly as the page's blocks.
2. Narrates that text with phantinh's vn_text_to_audio module (vsay-nam, offline) through the
   phantinh api — the same backend the phantinh-tts MCP tool `tts_generate` drives. Texts over
   the module's character limit go as several jobs and are joined.
   With --from-job, step 2 is skipped and the given job's audio.wav + timeline.json are used.
3. Checks every timeline paragraph against its block, encodes the audio to mono AAC
   (<post>.m4a) and writes <post>.audio.json beside the post: voice, duration, the blocks and
   every sentence as [start, end, block, text].
4. Sets the post's "audio" field in resources/post_metadata.json (via sync_post_metadata.py).

Default voice: "Thùy Dung" — nữ, giọng miền Nam (vsay-nam). Other southern female voices:
"Thục Đoan" (kể chuyện), "Mỹ Duyên", "Kim Thanh" (đọc truyện).

Env: PHANTINH_API_URL (default http://localhost:8888), PHANTINH_TTS_MODULE (vn_text_to_audio).
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
import unicodedata
import urllib.error
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
RESOURCES = REPO / "resources"
POST_INDEX = REPO / "_data" / "post_index.json"
PLAYER_JS = REPO / "assets" / "post-audio.js"
SYNC = REPO / "_tools" / "sync_post_metadata.py"
API_URL = os.environ.get("PHANTINH_API_URL", "http://localhost:8888").rstrip("/")
MODULE = os.environ.get("PHANTINH_TTS_MODULE", "vn_text_to_audio")
DEFAULT_VOICE = "Thùy Dung"
PART_CHARS = 45000          # under the module's max_chars (50000)
BITRATE = "48k"             # mono speech: ~21 MB/hour


def die(msg: str) -> None:
    sys.exit(f"ERROR {msg}")


def nfc(s: str) -> str:
    return unicodedata.normalize("NFC", s)


def resolve_post(arg: str) -> tuple[Path, str]:
    arg = nfc(arg.strip())
    candidates = [Path(arg), RESOURCES / arg]
    if POST_INDEX.exists():
        index = {nfc(k): nfc(v) for k, v in json.loads(POST_INDEX.read_text(encoding="utf-8")).items()}
        name = arg.rsplit("/", 1)[-1]
        if name in index:
            candidates.append(RESOURCES / index[name])
    for c in candidates:
        c = c.resolve()
        if c.is_file() and c.suffix == ".html" and RESOURCES in c.parents:
            return c, nfc(c.relative_to(RESOURCES).as_posix())
    die(f"no post for {arg!r} under resources/")


# ---------- 1. narration script ----------
def say_script(post: Path) -> list[dict]:
    try:
        from playwright.sync_api import sync_playwright
    except ImportError:
        die("needs Playwright: pip install playwright (uses the installed Google Chrome)")
    with sync_playwright() as p:
        try:
            browser = p.chromium.launch(channel="chrome")
        except Exception:
            browser = p.chromium.launch()
        page = browser.new_page()
        page.goto(post.as_uri(), wait_until="load")
        page.add_script_tag(path=str(PLAYER_JS))
        blocks = page.evaluate("l2lSayScript()")
        browser.close()
    if not blocks:
        die(f"{post.name}: no readable text found")
    return blocks


def narration_text(blocks: list[dict]) -> str:
    return "\n\n".join(b["text"] for b in blocks)


# ---------- 2. phantinh ----------
JOB_FIELDS = "id status error total done failed stalled duration audioPath timelinePath"


def gql(query: str, variables: dict, timeout: float = 60) -> dict:
    req = urllib.request.Request(
        f"{API_URL}/graphql/", data=json.dumps({"query": query, "variables": variables}).encode(),
        headers={"Content-Type": "application/json"},
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            body = json.loads(r.read())
    except (urllib.error.URLError, TimeoutError, OSError) as e:
        die(f"phantinh api not answering at {API_URL} ({e}); start phantinh, or narrate with the "
            f"phantinh-tts MCP tool and pass --from-job")
    if body.get("errors"):
        die("phantinh: " + "; ".join(e.get("message", "?") for e in body["errors"]))
    return body["data"]


def tts_job(text: str, voice: str, title: str, timeout_s: int) -> dict:
    job = gql(
        f"mutation($m:String!,$t:String!,$v:String,$n:String){{createTtsJob(moduleId:$m,text:$t,voice:$v,title:$n){{{JOB_FIELDS}}}}}",
        {"m": MODULE, "t": text, "v": voice, "n": title},
    )["createTtsJob"]
    print(f"  phantinh job {job['id']}: {job['total']} sentences", flush=True)
    deadline = time.monotonic() + timeout_s
    shown = -1
    while job["status"] not in ("done", "failed") and not job["stalled"]:
        if time.monotonic() > deadline:
            die(f"job {job['id']} still {job['status']} after {timeout_s}s; attach it later with --from-job {job['id']}")
        time.sleep(2)
        job = gql(f"query($i:String!){{ttsJob(id:$i){{{JOB_FIELDS}}}}}", {"i": job["id"]})["ttsJob"]
        if job["done"] // 25 != shown:
            shown = job["done"] // 25
            print(f"  … {job['done']}/{job['total']}", flush=True)
    if job["status"] != "done":
        die(f"job {job['id']} {job['status']}{' (stalled)' if job['stalled'] else ''}: {job['error']} — "
            f"resume it from phantinh (tts_job retry=True), then --from-job {job['id']}")
    return job


def job_files(ref: str) -> tuple[Path, Path, str]:
    """(audio.wav, timeline.json, job id) from a job id, a job dir or a timeline.json path."""
    p = Path(os.path.expanduser(ref))
    if p.is_file() and p.suffix == ".json":
        p = p.parent
    if not p.is_dir():
        job = gql(f"query($i:String!){{ttsJob(id:$i){{{JOB_FIELDS}}}}}", {"i": ref})["ttsJob"]
        if not job or job["status"] != "done":
            die(f"phantinh job {ref} is not done")
        return Path(job["audioPath"]), Path(job["timelinePath"]), job["id"]
    wav, tl = p / "audio.wav", p / "timeline.json"
    if not (wav.is_file() and tl.is_file()):
        die(f"{p}: needs audio.wav and timeline.json")
    return wav, tl, json.loads(tl.read_text(encoding="utf-8")).get("job_id", p.name)


def parts_of(blocks: list[dict]) -> list[list[int]]:
    parts, cur, size = [], [], 0
    for i, b in enumerate(blocks):
        n = len(b["text"]) + 2
        if cur and size + n > PART_CHARS:
            parts.append(cur)
            cur, size = [], 0
        cur.append(i)
        size += n
    return parts + [cur] if cur else parts


# ---------- 3. attach ----------
def squash(s: str) -> str:
    return re.sub(r"\s+", "", nfc(s))


def wav_seconds(path: Path) -> float:
    out = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(path)],
                         capture_output=True, text=True).stdout.strip()
    return float(out)


def merge(blocks: list[dict], pieces: list[tuple[Path, Path, list[int]]]) -> tuple[list, float, list[Path], str]:
    """Sentences [start, end, block, text] over all pieces, checked block by block."""
    sentences, offset, wavs, voice = [], 0.0, [], ""
    for wav, tl, idx in pieces:
        t = json.loads(tl.read_text(encoding="utf-8"))
        voice = voice or t.get("voice", "")
        by_par: dict[int, list[str]] = {}
        for s in t["sentences"]:
            if s["paragraph"] >= len(idx):
                die(f"{tl}: paragraph {s['paragraph']} past the {len(idx)} blocks it was made from — "
                    f"was it narrated from this post's script?")
            block = idx[s["paragraph"]]
            by_par.setdefault(block, []).append(s["text"])
            sentences.append([round(s["start"] + offset, 2), round(s["end"] + offset, 2), block, s["text"]])
        for block in idx:
            if squash("".join(by_par.get(block, []))) != squash(blocks[block]["text"]):
                die(f"{tl}: block {block} does not match the page ({blocks[block]['text'][:60]!r}) — "
                    f"the post changed since narration; rebuild without --from-job")
        offset += wav_seconds(wav)
        wavs.append(wav)
    return sentences, round(offset, 2), wavs, voice


def encode(wavs: list[Path], out: Path) -> None:
    if not shutil.which("ffmpeg"):
        die("needs ffmpeg (brew install ffmpeg)")
    with tempfile.TemporaryDirectory() as tmp:
        src = wavs[0]
        if len(wavs) > 1:
            lst = Path(tmp) / "list.txt"
            lst.write_text("".join(f"file '{w}'\n" for w in wavs), encoding="utf-8")
            src = Path(tmp) / "joined.wav"
            subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "concat", "-safe", "0", "-i", str(lst), "-c", "copy", str(src)], check=True)
        subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", str(src), "-ac", "1", "-c:a", "aac", "-b:a", BITRATE,
                        "-movflags", "+faststart", str(out)], check=True)


def set_audio(key: str, manifest_key: str) -> None:
    subprocess.run([sys.executable, str(SYNC), "--set-audio", key, manifest_key], cwd=REPO, check=True)


def build(args) -> None:
    post, key = resolve_post(args.post)
    print(f"post: resources/{key}")
    blocks = say_script(post)
    text = narration_text(blocks)
    print(f"script: {len(blocks)} blocks, {len(text)} chars")
    pieces = []
    if args.from_job:
        if len(args.from_job) != len(parts_of(blocks)):
            die(f"{len(args.from_job)} job(s) given, but this post narrates as {len(parts_of(blocks))} part(s)")
        for ref, idx in zip(args.from_job, parts_of(blocks)):
            wav, tl, _ = job_files(ref)
            pieces.append((wav, tl, idx))
    else:
        title = re.sub(r"\.html$", "", post.name)
        parts = parts_of(blocks)
        for n, idx in enumerate(parts, 1):
            part_text = narration_text([blocks[i] for i in idx])
            print(f"narrating part {n}/{len(parts)} ({len(part_text)} chars, voice {args.voice}) …", flush=True)
            job = tts_job(part_text, args.voice, title if len(parts) == 1 else f"{title} ({n}/{len(parts)})", args.timeout)
            pieces.append((Path(job["audioPath"]), Path(job["timelinePath"]), idx))
    sentences, duration, wavs, voice = merge(blocks, pieces)

    base = post.with_suffix("")
    audio_out, manifest_out = base.with_suffix(".m4a"), Path(f"{base}.audio.json")
    encode(wavs, audio_out)
    manifest = {
        "version": 1,
        "post": key,
        "post_sha256": hashlib.sha256(post.read_bytes()).hexdigest(),
        "audio": audio_out.name,
        "size": audio_out.stat().st_size,
        "voice": voice or args.voice,
        "duration": duration,
        "engine": f"phantinh {MODULE} (vsay-nam)",
        "generated_at": datetime.now(timezone.utc).astimezone().isoformat(timespec="seconds"),
        "blocks": [{"tag": b["tag"], "key": b["key"], "text": b["text"]} for b in blocks],
        "sentences": sentences,
    }
    manifest_out.write_text(json.dumps(manifest, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    manifest_key = nfc(manifest_out.relative_to(RESOURCES).as_posix())
    set_audio(key, manifest_key)
    mb = audio_out.stat().st_size / 1e6
    print(f"OK audio: resources/{nfc(audio_out.relative_to(RESOURCES).as_posix())} ({mb:.1f} MB, {duration/60:.1f} min, "
          f"{len(sentences)} sentences) + resources/{manifest_key}")


def script(args) -> None:
    post, key = resolve_post(args.post)
    blocks = say_script(post)
    text = narration_text(blocks)
    if args.out:
        Path(args.out).write_text(text + "\n", encoding="utf-8")
        print(f"wrote {args.out}: {len(blocks)} blocks, {len(text)} chars, {len(parts_of(blocks))} part(s)")
    else:
        print(text)


def remove(args) -> None:
    post, key = resolve_post(args.post)
    base = post.with_suffix("")
    for f in (base.with_suffix(".m4a"), Path(f"{base}.audio.json")):
        if f.exists():
            f.unlink()
            print(f"removed resources/{nfc(f.relative_to(RESOURCES).as_posix())}")
    set_audio(key, "")


def main() -> None:
    ap = argparse.ArgumentParser(description="Give a like2learn post an audio mode (phantinh vn_text_to_audio).")
    sub = ap.add_subparsers(dest="cmd", required=True)
    s = sub.add_parser("script", help="print the narration text the post would get")
    s.add_argument("post")
    s.add_argument("--out", help="write it to this file instead (to narrate with the phantinh-tts MCP tool)")
    s.set_defaults(fn=script)
    b = sub.add_parser("build", help="narrate the post and attach the audio")
    b.add_argument("post")
    b.add_argument("--voice", default=DEFAULT_VOICE, help=f'vsay-nam voice id (default "{DEFAULT_VOICE}", nữ miền Nam)')
    b.add_argument("--from-job", nargs="+", metavar="JOB", help="use finished phantinh job(s) — id, output dir or timeline.json — one per part")
    b.add_argument("--timeout", type=int, default=3600, help="seconds to wait per part (default 3600)")
    b.set_defaults(fn=build)
    r = sub.add_parser("remove", help="delete the post's audio and clear its audio field")
    r.add_argument("post")
    r.set_defaults(fn=remove)
    args = ap.parse_args()
    args.fn(args)


if __name__ == "__main__":
    main()
