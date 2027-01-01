import datetime
import itertools
import json
import sys
import tempfile
import threading
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import aggregate  # noqa: E402
import collect  # noqa: E402
import gamedata  # noqa: E402
import lp  # noqa: E402
import store  # noqa: E402
import traits  # noqa: E402
from fetch_test_match import RiotError  # noqa: E402
from riot import RateLimiter, Riot  # noqa: E402

COMP_A = ["TFT9_A", "TFT9_B", "TFT9_C", "TFT9_D", "TFT9_E"]
COMP_B = ["TFT9_V", "TFT9_W", "TFT9_X", "TFT9_Y", "TFT9_Z"]


def participant(placement):
    names = COMP_A if placement <= 4 else COMP_B
    return {
        "placement": placement,
        "level": 8,
        "gold_left": 1,
        "puuid": "secret-puuid",
        "units": [
            {"character_id": n, "tier": 2, "itemNames": ["Sword", "Bow"] if n == names[0] else []}
            for n in names
        ],
        "traits": [{"name": f"Trait_{names[0]}", "tier_current": 2, "num_units": 4}],
    }


def match(match_id, queue=1100, version="Version 16.3.1.2", time=1):
    return {
        "metadata": {"match_id": match_id},
        "info": {
            "queue_id": queue,
            "game_version": version,
            "game_datetime": time,
            "tft_set_number": 9,
            "participants": [participant(p) for p in range(1, 9)],
        },
    }


class FakeRiot:
    def __init__(self, ids, fail=None):
        self.ids, self.fail, self.fetched = ids, fail, []

    def ladder(self, tier):
        return [f"p-{tier}"]

    def entries(self, tier, division):
        return []

    def match_ids(self, puuid, start_time):
        return self.ids

    def match(self, match_id):
        if self.fail:
            raise self.fail
        self.fetched.append(match_id)
        return match(match_id)


class StoreTests(unittest.TestCase):
    def test_compact_drops_identities_and_unranked(self):
        self.assertNotIn("secret-puuid", json.dumps(store.compact(match("M"), "master")))
        self.assertNotIn("boards", store.compact(match("N", queue=1090), "master"))

    def test_prune_keeps_two_newest_patches_numerically(self):
        records = {
            v: store.compact(match(v, version=f"Version {v}.1.1"), "master")
            for v in ("16.2", "16.9", "16.10")
        }
        self.assertEqual(set(store.prune(records)), {"16.9", "16.10"})

    def test_a_full_cache_drops_platinum_first_but_never_keeps_an_old_patch_over_a_new_one(self):
        def record(name, rank, patch="16.3", time=1):
            game = match(name, version=f"Version {patch}.1.1", time=time)
            return name, store.compact(game, rank)

        records = dict([record("plat-new", "platinum", time=9), record("emerald", "emerald", time=5),
                        record("diamond", "diamond", time=2), record("master", "master", time=1),
                        record("old-master", "master", patch="16.2", time=8)])
        with mock.patch.object(store, "MAX_MATCHES", 3):
            self.assertEqual(set(store.prune(records)), {"diamond", "master", "emerald"})
        with mock.patch.object(store, "MAX_MATCHES", 4):
            self.assertEqual(set(store.prune(records)),
                             {"diamond", "master", "emerald", "plat-new"})

    def test_a_full_player_pool_keeps_confirmed_diamond_and_up(self):
        players = {"confirmed": {"t": "diamond", "v": 5, "f": 1},
                   "guess": {"t": "diamond", "f": 2}, "plat": {"t": "platinum", "v": 5, "f": 3}}
        with mock.patch.object(store, "MAX_PLAYERS", 2):
            self.assertEqual(set(store.prune_players(players)), {"confirmed", "plat"})

    def test_round_trip(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "m.jsonl.gz"
            records = {"M": store.compact(match("M"), "master")}
            store.save(path, records)
            self.assertEqual(store.load(path), records)


class UnrealVersionTests(unittest.TestCase):
    def unreal(self, day):
        game = match("u", version="TFT Unreal Version ?.?.?.?")
        when = datetime.datetime.fromisoformat(day + "+00:00")
        game["info"].update(tft_set_number=19, game_datetime=int(when.timestamp() * 1000))
        return game

    def test_patch_comes_from_the_date_played(self):
        for day, patch in (("2026-12-05T12:00", "19.1"), ("2026-12-15T10:00", "19.1"),
                           ("2026-12-16T12:00", "19.2")):
            self.assertEqual(store.compact(self.unreal(day), "master")["patch"], patch, day)

    def test_engine_number_is_not_a_patch(self):
        self.assertIsNone(store.patch_of("TFT Unreal Version 5.4.1"))

    def test_field_names_hold_no_values(self):
        text = store.field_names({"participants": [{"puuid": "secret", "units": [{"x": "y"}]}]})
        self.assertIn("puuid", text)
        self.assertNotIn("secret", text)


class DataDragonTests(unittest.TestCase):
    files = {
        "champion": {"DA_Ann19": {"name": "Ann", "cost": 2,
                                  "image": {"full": "a_Splash.png", "icon": "a.png"}}},
        "trait": {"DA_Band19": {"name": "Band", "image": {"full": "b.png"}}},
        "item": {"DA_Gauntlet": {"name": "Gauntlet", "image": {"full": "g.png"}}},
    }
    community = {"setData": [], "items": [
        {"apiName": "DA_Gauntlet", "name": "Old name", "composition": ["DA_Rod"]},
        {"apiName": "DA_Rod", "name": "Rod", "icon": "ASSETS/Rod.tex"},
    ]}

    def build(self, set_number=19, community=None):
        return gamedata.build(set_number, community or (lambda: self.community),
                              lambda: ("16.23.1", self.files))

    def test_used_when_community_dragon_lacks_the_set(self):
        data = self.build()
        champion = data["champions"]["DA_Ann19"]
        self.assertEqual((champion["name"], champion["cost"]), ("Ann", 2))
        self.assertTrue(champion["icon"].endswith("/16.23.1/img/tft-champion/a.png"))
        self.assertTrue(champion["splash"].endswith("a_Splash.png"))
        self.assertEqual(data["items"]["DA_Gauntlet"]["name"], "Gauntlet")
        self.assertEqual(data["items"]["DA_Gauntlet"]["recipe"], ["DA_Rod"])
        self.assertEqual(data["items"]["DA_Rod"]["name"], "Rod")

    def test_works_when_community_dragon_is_down(self):
        def down():
            raise OSError("offline")
        self.assertEqual(self.build(community=down)["traits"]["DA_Band19"]["name"], "Band")

    def test_augments_leave_out_other_sets(self):
        entry = {"name": "A", "description": "d", "image": {"full": "a.png"}}
        self.files = {**self.files, "augments": {k: entry for k in
                                                 ("DA_19_New", "DA_18_Old", "DA_General")}}
        found = self.build()["augments"]
        self.assertEqual(set(found), {"DA_19_New", "DA_General"})
        self.assertTrue(found["DA_19_New"]["icon"].endswith("/img/tft-augment/a.png"))

    def test_refuses_another_sets_data(self):
        with self.assertRaises(ValueError):
            self.build(set_number=20)


class PlaystyleStatsTests(unittest.TestCase):
    def test_levels_and_three_stars_come_from_top_four_boards(self):
        boards = [
            {"placement": place, "level": 7 if place <= 4 else 9, "gold": 0, "traits": [],
             "units": [{"id": "A", "stars": 3 if place <= 2 else 2, "items": []},
                       {"id": "B", "stars": 3 if place > 4 else 1, "items": []}]}
            for place in range(1, 9)
        ]
        comp = aggregate.describe_comp(boards)
        self.assertEqual(comp["levels"], {"7": 4})
        stars = {u["id"]: u["threeStar"] for u in comp["units"]}
        self.assertEqual(stars, {"A": 2, "B": 0})


class BuildTests(unittest.TestCase):
    def boards(self, count, placement, items):
        return [{"placement": placement, "level": 8, "gold": 0, "traits": [],
                 "units": [{"id": "A", "stars": 2, "items": items},
                           {"id": "A", "stars": 1, "items": []}]} for _ in range(count)]

    def test_item_sets_singles_and_emblems_per_champion(self):
        boards = (self.boards(10, 1, ["X", "Y", "T_X_Emblem"]) +
                  self.boards(10, 5, ["X", "DA_Component_Z"]))
        build = aggregate.unit_builds(boards)["A"]
        self.assertEqual((build["boards"], build["average"]), (20, 3.0))
        self.assertEqual({r["items"][0]: (r["boards"], r["average"]) for r in build["items"]},
                         {"X": (20, 3.0), "Y": (10, 1.0)})
        self.assertEqual([r["items"] for r in build["sets"]], [["T_X_Emblem", "X", "Y"]])
        self.assertEqual([r["items"] for r in build["emblems"]], [["T_X_Emblem"]])

    def test_rare_single_items_are_kept_but_rare_sets_are_not(self):
        boards = self.boards(30, 4, ["X"]) + self.boards(4, 1, ["R", "S", "T"])
        build = aggregate.unit_builds(boards)["A"]
        self.assertEqual(build["sets"], [])

    def test_sets_with_five_boards_are_kept_for_the_site_to_mark(self):
        boards = self.boards(30, 4, ["X"]) + self.boards(5, 1, ["R", "S", "T"])
        build = aggregate.unit_builds(boards)["A"]
        self.assertEqual([r["items"] for r in build["sets"]], [["R", "S", "T"]])

    def test_thiefs_gloves_count_alone_not_with_the_random_items_they_hold(self):
        boards = self.boards(6, 2, ["DA_ThiefsGloves", "Gargoyle", "Sunfire"])
        build = aggregate.unit_builds(boards)["A"]
        self.assertEqual([r["items"] for r in build["items"]], [["DA_ThiefsGloves"]])
        self.assertEqual(build["sets"], [])

    def test_items_a_champion_never_holds_together_are_listed_for_review(self):
        boards = (self.boards(20, 2, ["X", "Y", "Z"]) + self.boards(20, 3, ["P", "Q", "Z"])
                  + self.boards(10, 4, ["X", "P", "Z"]))
        apart = aggregate.unit_builds(boards)["A"]["apart"]
        self.assertIn(["Q", "Y"], [r["items"] for r in apart])
        self.assertNotIn(["X", "Z"], [r["items"] for r in apart])

    def test_a_champions_most_used_item_pairs_are_kept_whatever_the_third_item(self):
        boards = (self.boards(6, 2, ["X", "Y", "P"]) + self.boards(6, 3, ["X", "Y", "Q"])
                  + self.boards(3, 4, ["X", "Z", "Q"]))
        pairs = aggregate.unit_builds(boards)["A"]["pairs"]
        self.assertEqual(pairs[0]["items"], ["X", "Y"])
        self.assertEqual(pairs[0]["boards"], 12)

    def test_comp_emblems_show_share_and_usual_holder(self):
        boards = self.boards(3, 2, ["T_X_Emblem"]) + self.boards(7, 6, [])
        row = aggregate.comp_emblems(boards)[0]
        self.assertEqual((row["id"], row["share"], row["average"], row["holder"]),
                         ("T_X_Emblem", 0.3, 2.0, "A"))
        self.assertEqual(aggregate.comp_emblems(boards + self.boards(40, 4, [])), [])


class CompDetailTests(unittest.TestCase):
    def test_traits_active_on_half_the_boards_with_usual_count(self):
        def board(*traits):
            return {"traits": [{"id": i, "count": c, "tier": t} for i, c, t in traits]}

        boards = [board(("Big", 4, 2), ("Solo", 1, 1)), board(("Big", 4, 2)),
                  board(("Big", 6, 3), ("Rare", 2, 1)), board(("Solo", 1, 1))]
        self.assertEqual(
            [(r["id"], r["count"], r["share"]) for r in aggregate.comp_traits(boards)],
            [("Big", 4, 0.75), ("Solo", 1, 0.5)])

    def test_trait_colors_follow_the_style_and_fill_in_older_records(self):
        def board(style, count, total, trait="T"):
            return {"traits": [{"id": trait, "count": count, "tier": 1, "style": style,
                                "total": total}]}

        old = {"traits": [{"id": "T", "count": 2, "tier": 1}]}
        colors = aggregate.trait_colors(
            [old, board(1, 2, 3), board(3, 6, 3), board(3, 1, 1, "Solo")])
        self.assertEqual(colors, {("T", 2): "bronze", ("T", 6): "gold", ("Solo", 1): "unique"})
        self.assertEqual(aggregate.comp_traits([old], colors)[0]["color"], "bronze")
        self.assertEqual(aggregate.trait_colors([board(4, 6, 4), board(5, 8, 4)]),
                         {("T", 6): "gold", ("T", 8): "prismatic"})

    def test_trait_colors_recognize_the_five_style_scheme_without_a_chromatic_trait(self):
        def board(style, count, total, trait="T"):
            return {"traits": [{"id": trait, "count": count, "tier": 1, "style": style,
                                "total": total}]}

        # What Set 19 sends: a 3 only on single-level traits, and 4 for gold.
        colors = aggregate.trait_colors(
            [board(1, 2, 3), board(2, 4, 3), board(4, 6, 3), board(3, 1, 1, "Solo")])
        self.assertEqual(colors, {("T", 2): "bronze", ("T", 4): "silver", ("T", 6): "gold",
                                  ("Solo", 1): "unique"})

    def test_item_suggestions_skip_item_parts(self):
        boards = [{"placement": 1, "level": 8, "traits": [], "units": [
            {"id": "A", "stars": 2, "items": ["DA_Component_RecurveBow", "DA_Sword",
                                              "TFT_Emblem_CHANGEME"]}]}] * 3
        unit = aggregate.describe_comp(boards)["units"][0]
        self.assertEqual([i["id"] for i in unit["topItems"]], ["DA_Sword", "TFT_Emblem_CHANGEME"])
        self.assertNotIn("DA_Component_RecurveBow", unit["items"])


class ChampionTraitTests(unittest.TestCase):
    truth = {"A": {"Red"}, "B": {"Red", "Big"}, "C": {"Big"}, "D": {"Solo"}, "E": set()}

    def boards(self):
        need = {"Red": 2, "Big": 2, "Solo": 1}
        boards = []
        for lineup in itertools.combinations("ABCDE", 3):
            counts = {t: sum(t in self.truth[c] for c in lineup) for t in need}
            boards += [{"units": [{"id": c, "items": []} for c in lineup],
                        "traits": [{"id": t, "count": n} for t, n in counts.items()
                                   if n >= need[t]]}] * 20
        return boards

    def test_recovers_each_champions_traits_from_board_counts(self):
        found = traits.champion_traits(self.boards())
        self.assertEqual({c: set(found.get(c, [])) for c in self.truth}, self.truth)

    def test_leaves_out_a_trait_it_cannot_explain(self):
        boards = self.boards()
        for number, board in enumerate(boards):
            if number % 3 == 0:
                board_traits = board["traits"] + [{"id": "Noise", "count": 2}]
                boards[number] = {**board, "traits": board_traits}
        found = traits.champion_traits(boards)
        self.assertNotIn("Noise", {t for values in found.values() for t in values})

    def test_a_written_list_that_still_fits_is_kept(self):
        written = {c: sorted(t) for c, t in self.truth.items() if t}
        self.assertEqual(traits.champion_traits(self.boards(), written), written)

    def test_a_champion_moved_to_another_trait_by_a_patch_is_noticed(self):
        written = {c: sorted(t) for c, t in self.truth.items() if t}
        written["B"] = ["Red"]  # the games now count B as Big too
        written["E"] = ["Big"]  # and E no longer is
        found = traits.champion_traits(self.boards(), written)
        self.assertEqual({c: set(found.get(c, [])) for c in self.truth}, self.truth)


class KnownTraitTests(unittest.TestCase):
    def test_written_down_traits_are_read_and_a_missing_set_gives_none(self):
        with tempfile.TemporaryDirectory() as folder:
            Path(folder, "known_traits_7.json").write_text(
                json.dumps({"set": 7, "champions": {"A": ["Red"]}}), encoding="utf-8")
            self.assertEqual(traits.known_traits(7, folder), {"A": ["Red"]})
            self.assertEqual(traits.known_traits(8, folder), {})

    def test_the_set_19_table_covers_every_champion_with_real_traits(self):
        table = traits.known_traits(19)
        self.assertEqual(len(table), 94)
        self.assertEqual(sorted(table["DA_Sona19"]),
                         sorted(["DA_Sona19_UniqueTrait", "DA_Collab19"]))


class RejectionTests(unittest.TestCase):
    def test_either_queue_spelling_counts(self):
        game = match("M")
        game["info"]["queueId"] = game["info"].pop("queue_id")
        self.assertIn("boards", store.compact(game, "master"))

    def test_run_with_nothing_ranked_says_why_without_player_data(self):
        class Normals(FakeRiot):
            def match(self, match_id):
                return match(match_id, queue=1090)

        with tempfile.TemporaryDirectory() as folder, mock.patch.object(collect, "log"):
            output = Path(folder) / "public"
            collect.run({}, 1, Normals(["M1", "M2"]), Path(folder) / "m.gz", output)
            error = json.loads((output / "status.json").read_text(encoding="utf-8"))["error"]
        self.assertIn("2 x [queue_id=1090", error)
        self.assertIn("Version 16.3.1.2", error)
        self.assertNotIn("secret-puuid", error)


class AggregateTests(unittest.TestCase):
    def test_groups_two_comps_with_correct_numbers(self):
        records = [store.compact(match(f"M{i}"), "master") for i in range(10)]
        summary = aggregate.summarize(records)
        self.assertEqual([c["average"] for c in summary["comps"]], [2.5, 6.5])
        best = summary["comps"][0]
        self.assertEqual((best["boards"], best["top4"], best["win"]), (40, 1.0, 0.25))
        self.assertEqual(best["carry"], "TFT9_A")
        self.assertTrue(summary["early"])
        self.assertEqual(summary["items"][0]["boards"], 80)
        self.assertNotIn("augments", summary)

    def test_item_suggestions_use_only_top_four_boards(self):
        records = [store.compact(match(f"M{i}"), "master") for i in range(10)]
        best, worst = aggregate.summarize(records)["comps"]
        carry = next(u for u in best["units"] if u["id"] == "TFT9_A")
        self.assertEqual(carry["highBoards"], 40)
        self.assertEqual(carry["topItems"], [{"id": "Bow", "boards": 40}, {"id": "Sword", "boards": 40}])
        self.assertTrue(all(u["topItems"] == [] and u["highBoards"] == 0 for u in worst["units"]))

    def test_small_groups_are_left_out(self):
        self.assertEqual(aggregate.summarize([store.compact(match("M"), "master")])["comps"], [])


class RunTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.cache = Path(folder.name) / "m.jsonl.gz"
        self.output = Path(folder.name) / "public"
        # Sample messages would show up as real warnings on the GitHub run.
        quiet = mock.patch.object(collect, "log")
        quiet.start()
        self.addCleanup(quiet.stop)

    def run_with(self, riot):
        def no_gamedata(set_number):
            raise OSError("offline")

        return collect.run({}, 1, riot, self.cache, self.output, no_gamedata)

    def read(self, name):
        return json.loads((self.output / name).read_text(encoding="utf-8"))

    def test_publishes_and_never_refetches(self):
        riot = FakeRiot(["M1", "M2"])
        self.assertEqual(self.run_with(riot), 0)
        self.assertEqual(riot.fetched, ["M1", "M2"])
        self.assertEqual(self.read("index.json")["slices"][0]["patch"], "16.3")
        self.assertTrue(self.read("status.json")["ok"])
        again = FakeRiot(["M1", "M2"])
        self.run_with(again)
        self.assertEqual(again.fetched, [])

    def test_fetching_and_building_can_run_apart(self):
        status = self.output / "status.json"
        with mock.patch.object(collect, "log"):
            collect.run({}, 1, FakeRiot(["M1"]), self.cache, self.output, stage="fetch")
            self.assertIn("M1", store.load(self.cache))
            self.assertFalse(status.exists())
            collect.run({}, 1, None, self.cache, self.output, lambda set_number: {}, stage="build")
        self.assertTrue(self.read("status.json")["ok"])
        self.assertEqual(self.read("index.json")["slices"][0]["matches"], 1)

    def test_failure_keeps_last_good_stats(self):
        self.run_with(FakeRiot(["M1"]))
        before = self.read("index.json")
        self.assertEqual(self.run_with(FakeRiot(["M2"], RiotError("expired", 403))), 1)
        self.assertEqual(self.read("index.json"), before)
        self.assertFalse(self.read("status.json")["ok"])


class RiotTests(unittest.TestCase):
    def test_limiter_respects_both_windows(self):
        now, sent = [0.0], []

        def sleep(seconds):
            now[0] += seconds

        limiter = RateLimiter(clock=lambda: now[0], sleep=sleep)
        for _ in range(250):
            limiter.wait()
            sent.append(now[0])
        for count, window in ((20, 1), (100, 120)):
            for first, later in zip(sent, sent[count:]):
                self.assertGreaterEqual(later - first, window)

    def test_server_errors_retry_but_missing_does_not(self):
        calls = []

        def get(url):
            calls.append(url)
            raise RiotError("x", 503 if "grandmaster" in url else 404)

        riot = Riot("k", "americas", get=get, sleep=lambda s: None)
        for tier, expected in (("grandmaster", 3), ("master", 1)):
            calls.clear()
            with self.assertRaises(RiotError):
                riot.ladder(tier)
            self.assertEqual(len(calls), expected)
            self.assertIn("https://na1.", calls[0])


class LadderTests(unittest.TestCase):
    def test_empty_ladder_error_explains_without_values(self):
        def get(url):
            if "/entries/" in url:
                return []
            return {"entries": [{"summonerId": "private"}] if "master" in url else []}

        riot = Riot("k", "americas", get=get)
        with mock.patch.object(collect, "log"), self.assertRaises(RiotError) as caught:
            collect.crawl(riot, {}, 0)
        message = str(caught.exception)
        self.assertIn("na1 challenger: 0 entries", message)
        self.assertIn("summonerId", message)
        self.assertNotIn("private", message)


    def test_falls_back_to_lower_ranks_only_when_needed(self):
        urls = []

        def get(url):
            urls.append(url)
            if "/entries/" in url:
                return [{"puuid": f"{url}-{i}"} for i in range(20)]
            return {"entries": []}

        with mock.patch.object(collect, "log"):
            players = collect.find_players(Riot("k", "americas", get=get, limiter=mock.Mock()))
        self.assertEqual({tier for _, tier in players}, {"diamond"})
        self.assertEqual(len(players), 80)
        self.assertEqual(len(urls), 7)  # nothing below Diamond once there are enough
        self.assertIn("/entries/DIAMOND/I?", urls[3])

        full = {"entries": [{"puuid": str(i)} for i in range(60)]}
        urls.clear()
        collect.find_players(Riot("k", "americas", get=lambda u: urls.append(u) or ([] if "/entries/" in u else full),
                                  limiter=mock.Mock()))
        self.assertEqual(len(urls), 7)  # Diamond is read even when the top ladders are full
        self.assertFalse([u for u in urls if "EMERALD" in u or "PLATINUM" in u])


class OtherTests(unittest.TestCase):
    def test_lp_id_changes_only_with_standing(self):
        written = {}

        class Accounts:
            def puuid(self, riot_id):
                return riot_id

            def ranked_entry(self, puuid):
                return {"tier": "GOLD", "rank": "II", "leaguePoints": points, "wins": 1, "losses": 2}

        for points in (10, 10, 30):
            lp.record(Accounts(), ["a#b"], written.__setitem__)
        self.assertEqual(len(written), 2)

    def test_gamedata_picks_standard_mode(self):
        raw = {
            "setData": [
                {"number": 9, "mutator": "TFTSet9_PVE", "champions": []},
                {"number": 9, "mutator": "TFTSet9", "champions": [
                    {"apiName": "TFT9_A", "name": "Ahri", "cost": 4, "squareIcon": "ASSETS/A.tex"}]},
            ],
            "items": [{"apiName": "TFT_Item_X", "name": "X", "composition": ["a", "b"]},
                      {"apiName": "TFT9_Augment_Y", "name": "Y"}],
        }
        data = gamedata.trim(raw, 9)
        self.assertTrue(data["champions"]["TFT9_A"]["icon"].endswith("assets/a.png"))
        self.assertEqual(list(data["items"]), ["TFT_Item_X"])
        with self.assertRaises(ValueError):
            gamedata.trim(raw, 10)


class OurRiotIdsTests(unittest.TestCase):
    def test_joins_secrets_and_joined_accounts_without_repeats(self):
        env = {"RIOT_ID": "Me#1", "FRIEND_RIOT_ID": " "}
        ids = collect.our_riot_ids(env, ["me#1", "Pal#2", "pal#2", "Third#3"])
        self.assertEqual(ids, ["Me#1", "Pal#2", "Third#3"])


class FillTraitTests(unittest.TestCase):
    def test_traits_missing_from_the_game_data_come_from_the_games(self):
        game = {"champions": {"A": {"traits": []}, "B": {"traits": ["Listed"]}},
                "traits": {"T": {"name": "Jazz", "breakpoints": []}}}
        stats = {"championTraits": {"A": ["T"], "B": ["T"]}, "traitLevels": {"T": [2, 3]}}
        filled = collect.fill_traits(game, stats)
        self.assertEqual(filled["champions"]["A"]["traits"], ["Jazz"])
        self.assertEqual(filled["champions"]["B"]["traits"], ["Listed"])
        self.assertEqual(filled["traits"]["T"]["breakpoints"], [2, 3])


if __name__ == "__main__":
    unittest.main()


class RegionTests(unittest.TestCase):
    def setUp(self):
        quiet = mock.patch.object(collect, "log")
        quiet.start()
        self.addCleanup(quiet.stop)

    def test_region_comes_from_the_start_of_the_match_id(self):
        self.assertEqual(store.region_of("NA1_123"), "americas")
        self.assertEqual(store.region_of("EUW1_9"), "europe")
        self.assertEqual(store.region_of("KR_77"), "asia")
        self.assertIsNone(store.region_of("MYSTERY_1"))

    def test_patch_day_arrives_earlier_in_korea(self):
        five_am = datetime.datetime(2026, 12, 15, 5, tzinfo=datetime.timezone.utc).timestamp() * 1000
        self.assertEqual(store.scheduled_patch(19, five_am, "asia"), "19.2")
        self.assertEqual(store.scheduled_patch(19, five_am, "americas"), "19.1")

    def test_regions_list_puts_home_first_without_repeats(self):
        env = {"RIOT_REGION": "americas", "RIOT_REGIONS": "europe, asia,americas"}
        self.assertEqual(collect.regions_of(env), ["americas", "europe", "asia"])
        self.assertEqual(collect.regions_of({"RIOT_REGION": "europe"}), ["europe"])

    def test_one_region_publishes_only_global(self):
        records = {r["id"]: r for r in (store.compact(match(f"NA1_{i}"), "master") for i in range(3))}
        _, slices = collect.build_slices(records, "americas")
        self.assertEqual({region for _, region, _ in slices}, {"global"})

    def test_several_regions_publish_each_and_global(self):
        records = {r["id"]: r for r in (
            store.compact(match(f"{prefix}_{i}"), "master")
            for prefix in ("NA1", "KR") for i in range(3))}
        _, slices = collect.build_slices(records, "americas")
        self.assertEqual({region for _, region, _ in slices}, {"global", "americas", "asia"})
        self.assertEqual(slices["16.3", "global", "all"]["matches"], 6)
        self.assertEqual(slices["16.3", "asia", "all"]["matches"], 3)

    def test_diamond_and_up_are_published_together(self):
        records = {f"NA1_{n}": store.compact(match(f"NA1_{n}"), rank)
                   for n, rank in enumerate(("master", "diamond", "emerald"))}
        _, slices = collect.build_slices(records, "americas")
        self.assertEqual(slices["16.3", "global", "diamondplus"]["matches"], 2)
        self.assertEqual(slices["16.3", "global", "all"]["matches"], 3)

    def test_a_failing_region_does_not_stop_the_others(self):
        class Region(FakeRiot):
            def __init__(self, region, ids, fail=None):
                super().__init__(ids, fail)
                self.region = region

        working = Region("asia", ["KR_1"])
        records = {}
        added = collect.crawl_regions(
            [Region("americas", ["NA1_1"], RiotError("down", 500)), working], records, 1, [])
        self.assertEqual(added, 1)
        self.assertIn("KR_1", records)

    def test_regions_are_collected_at_the_same_time_and_share_one_player_pool(self):
        together = threading.Barrier(2, timeout=5)  # breaks if the regions take turns

        class Region(FakeRiot):
            def __init__(self, region, ids):
                super().__init__(ids)
                self.region = region

            def ladder(self, tier):
                if tier == "challenger":
                    together.wait()
                return [f"{self.region}-{tier}"]

            def match(self, match_id):
                found = super().match(match_id)
                found["metadata"]["participants"] = [f"{self.region}-opponent"]
                return found

        players = {"elsewhere": {"t": "master", "r": "sea", "q": 0, "f": 1}}
        records = {}
        added = collect.crawl_regions(
            [Region("americas", ["NA1_1"]), Region("asia", ["KR_1"])], records, 1, [], players)
        self.assertEqual(added, 2)
        self.assertEqual(set(records), {"NA1_1", "KR_1"})
        self.assertEqual(players["americas-opponent"]["r"], "americas")
        self.assertEqual(players["asia-opponent"]["r"], "asia")
        self.assertIn("elsewhere", players)

    def test_a_key_error_stops_every_region(self):
        class Region(FakeRiot):
            region = "americas"

        with self.assertRaises(RiotError):
            collect.crawl_regions([Region(["NA1_1"], RiotError("expired", 403)), Region(["NA1_2"])],
                                  {}, 1, [])


class AccountTests(unittest.TestCase):
    def test_one_bad_riot_id_does_not_stop_the_others_or_show_in_the_log(self):
        def action(riot_id):
            if riot_id == "Bad#1":
                raise RiotError("HTTP 404: not found", 404)
            return 1

        env = {"RIOT_ID": "Bad#1", "FRIEND_RIOT_ID": "Good#2"}
        with mock.patch.object(collect, "log") as log:
            done = collect.each_account(env, ["Bad#1", "Good#2"], "Saving games", action)
        self.assertEqual(done, [1])
        message = log.call_args.args[0]
        self.assertIn("the RIOT_ID secret", message)
        self.assertNotIn("Bad#1", message)


class PlayerPoolTests(unittest.TestCase):
    class Riot(FakeRiot):
        region = "americas"

        def __init__(self, ids, others=(), tiers=None):
            super().__init__(ids)
            self.others, self.asked, self.tiers, self.looked_up = others, [], tiers or {}, []

        def ranked_entry(self, puuid):
            self.looked_up.append(puuid)
            tier = self.tiers.get(puuid, "MASTER")
            if tier is None:
                raise RiotError("not found", 404)
            return {"tier": tier}

        def match_ids(self, puuid, start_time):
            self.asked.append((puuid, start_time))
            return self.ids

        def match(self, match_id):
            found = super().match(match_id)
            found["metadata"]["participants"] = ["p-master", *self.others]
            return found

    def crawl(self, riot, players, now=1_000_000, deadline=10**9):
        return collect.crawl(riot, {}, deadline, clock=lambda: 0, now=lambda: now,
                             shuffle=lambda items: None, players=players)

    def test_ids_from_another_accounts_key_are_forgotten(self):
        class Switched(self.Riot):
            def match_ids(self, puuid, start_time):
                if puuid.startswith("old"):
                    raise RiotError("HTTP 400: request failed", 400)
                return super().match_ids(puuid, start_time)

        players = {f"old-{i}": {"t": "master", "r": "americas", "q": 0, "f": 1, "v": 999_999}
                   for i in range(50)}
        players["old-elsewhere"] = {"t": "master", "r": "europe", "q": 0, "f": 1}
        with mock.patch.object(collect, "log"):
            added = self.crawl(Switched(["NA1_1"]), players)
        self.assertEqual(added, 1)
        self.assertEqual([p for p in players if p.startswith("old")], ["old-elsewhere"])

    def test_a_run_where_every_region_fails_is_a_failure(self):
        class Down(FakeRiot):
            region = "americas"

            def ladder(self, tier):
                raise RiotError("down", 500)

        with mock.patch.object(collect, "log"), self.assertRaises(RiotError):
            collect.crawl_regions([Down([]), Down([])], {}, 1, [])

    def test_each_region_reports_its_numbers(self):
        players = {}
        with mock.patch.object(collect, "log") as log:
            self.crawl(self.Riot(["NA1_1"], others=["opp-1"]), players)
        line = log.call_args.args[0]
        self.assertIn("americas: 1 new ranked matches.", line)
        self.assertIn(f"{len(players)} players known", line)
        self.assertIn("ran out of players", line)
        with mock.patch.object(collect, "log") as log:
            self.crawl(self.Riot(["NA1_1"]), {}, deadline=0)
        self.assertIn(" 0 tried, ran out of time", log.call_args.args[0])

    def test_opponents_join_the_pool_with_the_rank_of_the_game(self):
        players = {}
        self.crawl(self.Riot(["NA1_1"], others=["opp-1", "opp-2"]), players)
        self.assertIn(players["opp-1"]["t"], ("challenger", "grandmaster", "master"))
        self.assertEqual((players["opp-1"]["r"], players["opp-1"]["q"]), ("americas", 0))
        self.assertIn("opp-2", players)

    def test_a_player_is_asked_only_for_games_since_last_time(self):
        players = {}
        self.crawl(self.Riot(["NA1_1"]), players, now=1_000_000)
        later = self.Riot([])
        self.crawl(later, players, now=1_000_000 + collect.RECHECK_SECONDS + 5)
        start = dict(later.asked)["p-master"]
        self.assertEqual(start, 1_000_000 - collect.OVERLAP_SECONDS)

    def test_someone_asked_a_moment_ago_is_skipped(self):
        players = {}
        self.crawl(self.Riot(["NA1_1"]), players, now=1_000_000)
        again = self.Riot([])
        self.crawl(again, players, now=1_000_060)
        self.assertEqual(again.asked, [])

    def test_players_never_asked_come_before_those_asked_long_ago(self):
        players = {"old": {"t": "master", "r": "americas", "q": 5, "f": 0},
                   "new": {"t": "master", "r": "americas", "q": 0, "f": 9}}
        riot = self.Riot([])
        self.crawl(riot, players, now=1_000_000)
        order = [p for p, _ in riot.asked]
        self.assertLess(order.index("new"), order.index("old"))

    def test_diamond_and_up_are_asked_first(self):
        players = {"plat": {"t": "platinum", "r": "americas", "q": 0, "f": 1, "v": 999_999},
                   "dia": {"t": "diamond", "r": "americas", "q": 5, "f": 1, "v": 999_999}}
        riot = self.Riot([])
        self.crawl(riot, players)
        order = [p for p, _ in riot.asked]
        self.assertLess(order.index("dia"), order.index("plat"))

    def test_a_guess_that_turns_out_lower_waits_behind_diamond_and_up(self):
        players = {"guess": {"t": "diamond", "r": "americas", "q": 0, "f": 1, "v": 0},
                   "dia": {"t": "diamond", "r": "americas", "q": 5, "f": 1, "v": 999_999}}
        riot = self.Riot([], tiers={"guess": "EMERALD"})
        self.crawl(riot, players)
        order = [p for p, _ in riot.asked]
        self.assertLess(order.index("dia"), order.index("guess"))
        self.assertEqual(order.count("guess"), 1)

    def test_running_out_of_time_leaves_a_player_to_be_asked_again(self):
        players = {}
        ticks = iter([0, 0, 0, 0, 100, 100, 100, 100, 100, 100])
        collect.crawl(self.Riot(["NA1_1", "NA1_2"]), {}, 50, clock=lambda: next(ticks),
                      now=lambda: 1_000_000, shuffle=lambda items: None, players=players)
        self.assertTrue(any(v["q"] == 0 for v in players.values()))

    def test_damaged_player_file_is_ignored(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "p.gz"
            path.write_bytes(b"not gzip")
            self.assertEqual(store.load_players(path), {})
            store.save_players(path, {"a": {"q": 1}})
            self.assertEqual(store.load_players(path), {"a": {"q": 1}})

    def test_an_opponents_real_rank_replaces_the_guess(self):
        players = {"opp": {"t": "master", "r": "americas", "q": 0, "f": 1, "v": 0}}
        riot = self.Riot(["NA1_1"], tiers={"opp": "DIAMOND"})
        records = {}
        collect.crawl(riot, records, 10**9, clock=lambda: 0, now=lambda: 1_000_000,
                      shuffle=lambda items: None, players=players)
        self.assertEqual(players["opp"]["t"], "diamond")
        self.assertIn("opp", riot.looked_up)

    def test_players_below_the_sampled_ranks_or_unranked_are_set_aside(self):
        players = {"gold": {"t": "master", "r": "americas", "q": 0, "f": 1, "v": 0},
                   "none": {"t": "master", "r": "americas", "q": 0, "f": 1, "v": 0}}
        riot = self.Riot(["NA1_1"], tiers={"gold": "GOLD", "none": None})
        collect.crawl(riot, {}, 10**9, clock=lambda: 0, now=lambda: 1_000_000,
                      shuffle=lambda items: None, players=players)
        self.assertEqual((players["gold"]["t"], players["none"]["t"]), ("low", "low"))
        asked = [p for p, _ in riot.asked]
        self.assertNotIn("gold", asked)
        self.assertNotIn("none", asked)

    def test_a_looked_up_rank_is_trusted_for_a_week(self):
        players = {"opp": {"t": "diamond", "r": "americas", "q": 0, "f": 1, "v": 999_000}}
        riot = self.Riot([])
        collect.crawl(riot, {}, 10**9, clock=lambda: 0, now=lambda: 1_000_000,
                      shuffle=lambda items: None, players=players)
        self.assertNotIn("opp", riot.looked_up)
