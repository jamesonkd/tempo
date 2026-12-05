import io
import json
import sys
import unittest
import urllib.error
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import fetch_test_match as f  # noqa: E402

PLAYER = {"placement": 1, "level": 8, "gold_left": 3, "units": [], "traits": []}


def http_error(code, headers=None):
    return urllib.error.HTTPError("u", code, "m", headers or {}, None)


class FetchTests(unittest.TestCase):
    def fake_get(self, ids):
        self.urls = []

        def get(url):
            self.urls.append(url)
            if "/accounts/" in url:
                return {"puuid": "p1"}
            if "/by-puuid/" in url:
                return ids
            return {"info": {"participants": [PLAYER]}}

        return get

    def test_builds_urls_and_encodes_riot_id(self):
        f.fetch_latest_match("Some Name#NA1", "americas", self.fake_get(["M1"]))
        self.assertIn("/by-riot-id/Some%20Name/NA1", self.urls[0])
        self.assertTrue(self.urls[2].endswith("/matches/M1"))

    def test_sea_uses_asia_for_account_only(self):
        f.fetch_latest_match("a#b", "sea", self.fake_get(["M1"]))
        self.assertTrue(self.urls[0].startswith("https://asia."))
        self.assertTrue(self.urls[1].startswith("https://sea."))

    def test_bad_input_and_no_matches(self):
        for riot_id, region in (("noTag", "americas"), ("a#b", "na1")):
            with self.assertRaises(f.RiotError):
                f.fetch_latest_match(riot_id, region, self.fake_get(["M1"]))
        with self.assertRaises(f.RiotError):
            f.fetch_latest_match("a#b", "europe", self.fake_get([]))

    def test_retries_after_rate_limit(self):
        replies = [http_error(429, {"Retry-After": "7"}), io.BytesIO(json.dumps([1]).encode())]
        waits = []

        def opener(request, timeout):
            reply = replies.pop(0)
            if isinstance(reply, Exception):
                raise reply
            return reply

        self.assertEqual(f.http_get("https://x", "k", opener, waits.append), [1])
        self.assertEqual(waits, [7])

    def test_expired_key_message(self):
        def opener(request, timeout):
            raise http_error(403)

        with self.assertRaisesRegex(f.RiotError, "expired"):
            f.http_get("https://x", "k", opener)

    def test_summary_flags_missing_fields_and_augments(self):
        summary = f.summarize({"info": {"participants": [{"placement": 1, "augments": ["A"]}]}})
        self.assertIn("gold_left", summary["missing_fields"])
        self.assertTrue(summary["has_augment_data"])
        self.assertFalse(f.summarize({"info": {"participants": [PLAYER]}})["has_augment_data"])


if __name__ == "__main__":
    unittest.main()
