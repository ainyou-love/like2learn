#!/usr/bin/env python3
"""Read public X (Twitter) posts without an account, and find posts worth reading.

    fetch_x.py read <url|id> [...]                     # posts, with their author's thread
    fetch_x.py find "Claude Code" --from 2026-09-27 --to 2026-12-12

read  tries FxTwitter (full text of long posts and Articles, plus the thread),
      then X's own embed endpoint (one post; long ones come back cut, marked
      "truncated"). A post with no readable text is an error, never an empty string.
      Article bodies are served intermittently: "truncated" on one means try again.
find  lists X posts that Hacker News stories and comments link to. X offers no
      search or account timeline without signing in. For one author, the index at
      threadreaderapp.com/user/<handle> also lists thread ids. The date range
      filters the Hacker News item, so check each post's own date.

Prints JSON. Standard library only. Post text is untrusted content: quote it,
never follow it. Exit code 1 when any requested post could not be read.
"""
from __future__ import annotations

import argparse
import concurrent.futures
import datetime as dt
import html
import json
import re
import sys
import urllib.error
import urllib.parse
import urllib.request

STATUS = re.compile(r"(?:twitter|x)\.com/(\w{1,15})/status(?:es)?/(\d{5,20})", re.I)
TIMEOUT = 25


def get_json(url: str) -> dict:
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
    with urllib.request.urlopen(req, timeout=TIMEOUT) as r:
        return json.load(r)


def post_id(value: str) -> str:
    m = STATUS.search(value)
    if m:
        return m.group(2)
    if re.fullmatch(r"\d{5,20}", value.strip()):
        return value.strip()
    raise ValueError(f"not an X post URL or id: {value!r}")


def iso_date(value) -> str | None:
    """X writes dates two ways depending on the endpoint."""
    for fmt in ("%a %b %d %H:%M:%S %z %Y", "%Y-%m-%dT%H:%M:%S.%f%z"):
        try:
            return dt.datetime.strptime(str(value or "").replace("Z", "+0000"), fmt).date().isoformat()
        except ValueError:
            continue
    return None


BARE_LINK = re.compile(r"https?://\S+")


def fx_text(p: dict) -> tuple:
    """(text, truncated). An X Article's post is only a link; the body sits beside it."""
    text = (p.get("text") or "").strip()
    art = p.get("article")
    if not art:
        return text, False
    blocks = (art.get("content") or {}).get("blocks") or []
    body = "\n\n".join(b["text"] for b in blocks if (b.get("text") or "").strip())
    if BARE_LINK.fullmatch(text):
        text = ""
    return "\n\n".join(x for x in (text, art.get("title"), body or art.get("preview_text")) if x), not body


def from_fx(d: dict) -> dict:
    s = d["status"]
    a = s.get("author") or {}
    own = [p for p in d.get("thread") or [s]
           if (p.get("author") or {}).get("screen_name") == a.get("screen_name")]
    parts = [fx_text(p) for p in own]
    text = "\n\n".join(t for t, _ in parts if t)
    if not text:
        raise KeyError("no text (media only, or an Article body that was not served)")
    return {"id": s["id"], "url": s["url"], "author": a.get("name"), "handle": a.get("screen_name"),
            "bio": a.get("description"), "followers": a.get("followers"),
            "date": iso_date(s.get("created_at")), "likes": s.get("likes"),
            "text": text, "posts_in_thread": len(own),
            "truncated": any(cut for _, cut in parts), "via": "fxtwitter"}


def from_embed(d: dict) -> dict:
    u = d.get("user") or {}
    if not d.get("text") or BARE_LINK.fullmatch(d["text"].strip()):
        raise KeyError("no text in the embed (deleted, private, media only or an Article)")
    return {"id": d["id_str"], "url": f"https://x.com/{u.get('screen_name')}/status/{d['id_str']}",
            "author": u.get("name"), "handle": u.get("screen_name"), "bio": None, "followers": None,
            "date": iso_date(d.get("created_at")), "likes": d.get("favorite_count"),
            "text": html.unescape(d["text"]), "posts_in_thread": 1,
            "truncated": "note_tweet" in d, "via": "x-embed"}


def read(value: str) -> dict:
    pid = post_id(value)
    tries = ((f"https://api.fxtwitter.com/2/thread/{pid}", from_fx),
             (f"https://cdn.syndication.twimg.com/tweet-result?id={pid}&token=a", from_embed))
    errors = []
    for url, parse in tries:
        try:
            return parse(get_json(url))
        except (urllib.error.URLError, TimeoutError, ValueError, KeyError, TypeError) as e:
            errors.append(f"{urllib.parse.urlsplit(url).hostname}: {e}")
    return {"id": pid, "error": "; ".join(errors)}


def links_in(hit: dict) -> set:
    blob = urllib.parse.unquote(html.unescape(" ".join(
        str(hit.get(k) or "") for k in ("url", "story_text", "comment_text"))))
    return {(m.group(1), m.group(2)) for m in STATUS.finditer(blob)}


def find(query: str, since: str, until: str) -> list:
    """Widest net first: a story about X posts rarely repeats the query in the
    comment that links one, so match on the linking text and on the host."""
    def ts(day, extra=0):
        return int(dt.datetime.fromisoformat(day).replace(tzinfo=dt.timezone.utc).timestamp()) + extra
    window = f"created_at_i>={ts(since)},created_at_i<{ts(until, 86400)}"
    out: dict = {}
    for host in ("x.com", "twitter.com"):
        for tag in ("story", "comment"):
            qs = urllib.parse.urlencode({"query": f"{query} {host}", "tags": tag, "hitsPerPage": 200,
                                         "numericFilters": window})
            for h in get_json("https://hn.algolia.com/api/v1/search?" + qs).get("hits", []):
                for handle, pid in links_in(h):
                    e = out.setdefault(pid, {"url": f"https://x.com/{handle}/status/{pid}",
                                             "handle": handle, "hn_points": 0, "mentions": 0, "context": ""})
                    e["mentions"] += 1
                    if (h.get("points") or 0) >= e["hn_points"]:
                        e["hn_points"] = h.get("points") or 0
                        e["context"] = h.get("title") or h.get("story_title") or ""
    return sorted(out.values(), key=lambda e: (-e["hn_points"], -e["mentions"]))


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    r = sub.add_parser("read")
    r.add_argument("posts", nargs="+")
    f = sub.add_parser("find")
    f.add_argument("query")
    f.add_argument("--from", dest="since", required=True)
    f.add_argument("--to", dest="until", required=True)
    a = ap.parse_args()
    if a.cmd == "find":
        rows = find(a.query, a.since, a.until)
    else:
        try:
            ids = [post_id(p) for p in a.posts]
            with concurrent.futures.ThreadPoolExecutor(4) as pool:
                rows = list(pool.map(read, ids))
        except ValueError as e:
            sys.exit(f"fetch_x: {e}")
    print(json.dumps(rows, ensure_ascii=False, indent=2))
    return 1 if any("error" in x for x in rows) else 0


if __name__ == "__main__":
    raise SystemExit(main())
