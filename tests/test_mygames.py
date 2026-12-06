import hashlib
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import mygames  # noqa: E402


def tag(match_id, riot_id):
    return f"{match_id}_{hashlib.sha256(riot_id.lower().encode()).hexdigest()[:8]}"


def match(match_id, queue=1100):
    people = [
        {"puuid": f"p{n}", "placement": n, "level": 6 + n % 3, "gold_left": n, "last_round": 30 + n,
         "time_eliminated": 1500.4,
         "augments": ["A1"],
         "units": [{"character_id": "TFT_X", "tier": 2, "itemNames": ["Sword"]}],
         "traits": [{"name": "T", "tier_current": 2, "num_units": 4, "style": 2, "tier_total": 6},
                    {"name": "Off", "tier_current": 0, "num_units": 1}]}
        for n in range(1, 9)
    ]
    return {"metadata": {"match_id": match_id},
            "info": {"queue_id": queue, "game_version": "Version 19.1.1", "game_datetime": 5000,
                     "tft_set_number": 19, "participants": people}}


class Riot:
    def __init__(self, matches):
        self.matches, self.fetched = matches, []

    def puuid(self, riot_id):
        return {"me#1": "p3", "pal#2": "p5"}[riot_id]

    def match_ids(self, puuid, start_time, count=20):
        return list(self.matches)

    def match(self, match_id):
        self.fetched.append(match_id)
        return self.matches[match_id]


class MyGamesTests(unittest.TestCase):
    def test_body_is_the_accounts_own_result(self):
        body = mygames.game_body(match("M"), "p3", "me#1")
        self.assertEqual((body["placement"], body["riotId"], body["queue"], body["patch"]),
                         (3, "me#1", 1100, "19.1"))
        self.assertEqual(body["units"], [{"id": "TFT_X", "stars": 2, "items": ["Sword"]}])
        # Inactive traits are left out.
        self.assertEqual([t["id"] for t in body["traits"]], ["T"])
        self.assertEqual(body["duration"], 1500)
        self.assertIsNone(mygames.game_body(match("M"), "nobody", "x#1"))

    def test_saves_each_game_once_and_both_accounts_in_one_match(self):
        saved = {}
        riot = Riot({"M1": match("M1"), "M2": match("M2", queue=1090)})
        added = mygames.record(riot, ["me#1", "pal#2"], saved.__contains__, saved.__setitem__)
        self.assertEqual(added, 4)
        self.assertEqual(saved[tag("M1", "me#1")]["placement"], 3)
        self.assertEqual(saved[tag("M1", "pal#2")]["placement"], 5)
        self.assertEqual(saved[tag("M2", "me#1")]["queue"], 1090)
        # A second run asks Riot for nothing it already has.
        again = Riot({"M1": match("M1"), "M2": match("M2")})
        self.assertEqual(mygames.record(again, ["me#1", "pal#2"], saved.__contains__,
                                        saved.__setitem__), 0)
        self.assertEqual(again.fetched, [])


if __name__ == "__main__":
    unittest.main()
