#!/usr/bin/env python3
"""Offline checks for fetch_x.py's parsing:  python3 test_fetch_x.py"""
import unittest

import fetch_x as x


class Parse(unittest.TestCase):
    def test_post_id(self):
        for v in ("https://x.com/a_b/status/2129709935953076495?s=20",
                  "https://twitter.com/a_b/status/2129709935953076495/photo/1", "2129709935953076495"):
            self.assertEqual(x.post_id(v), "2129709935953076495")
        for v in ("https://x.com/a_b", "https://example.com/status/12345678", ""):
            with self.assertRaises(ValueError):
                x.post_id(v)

    def test_both_date_formats(self):
        self.assertEqual(x.iso_date("Sun Dec 06 22:49:51 +0000 2026"), "2026-12-06")
        self.assertEqual(x.iso_date("2026-12-06T22:49:51.000Z"), "2026-12-06")
        self.assertIsNone(x.iso_date(None))

    def test_thread_keeps_only_the_author(self):
        me, other = {"screen_name": "me", "name": "Me"}, {"screen_name": "other"}
        s = {"id": "12345", "url": "u", "author": me, "text": "one"}
        got = x.from_fx({"status": s, "thread": [s, {"author": other, "text": "reply"}, {"author": me, "text": "two"}]})
        self.assertEqual((got["text"], got["posts_in_thread"]), ("one\n\ntwo", 2))

    def test_article_body_replaces_its_bare_link(self):
        s = {"id": "12345", "url": "u", "author": {"screen_name": "me"}, "text": "https://x.com/i/article/1",
             "article": {"title": "T", "content": {"blocks": [{"text": "one"}, {"text": " "}, {"text": "two"}]}}}
        got = x.from_fx({"status": s})
        self.assertEqual((got["text"], got["truncated"]), ("T\n\none\n\ntwo", False))
        s["article"] = {"title": "T", "preview_text": "P"}
        got = x.from_fx({"status": s})
        self.assertEqual((got["text"], got["truncated"]), ("T\n\nP", True))

    def test_a_post_without_text_is_an_error(self):
        with self.assertRaises(KeyError):
            x.from_fx({"status": {"id": "12345", "url": "u", "author": {"screen_name": "me"}, "text": ""}})

    def test_embed_flags_a_cut_post_and_rejects_a_deleted_one(self):
        d = {"id_str": "12345", "text": "a &amp; b", "user": {"screen_name": "me"}, "note_tweet": {"id": "1"}}
        self.assertEqual((x.from_embed(d)["text"], x.from_embed(d)["truncated"]), ("a & b", True))
        with self.assertRaises(KeyError):
            x.from_embed({"__typename": "TweetTombstone"})

    def test_links_survive_hn_escaping(self):
        hit = {"comment_text": "see https:&#x2F;&#x2F;x.com&#x2F;me&#x2F;status&#x2F;12345678"}
        self.assertEqual(x.links_in(hit), {("me", "12345678")})


if __name__ == "__main__":
    unittest.main()
