import datetime
import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "tools"))
import boards  # noqa: E402


def guide(slug, **over):
    units = [{"apiName": "DA_Taric19", "boardIndex": 1, "items": []},
             {"apiName": "DA_Vayne19", "boardIndex": 27, "items": ["DA_LastWhisper"]},
             {"apiName": "DA_Olaf19", "items": []}]
    return {"compSlug": slug, "isPublic": True, "displayIndex": 0, "title": slug,
            "mainChampion": {"apiName": "DA_Vayne19"}, "updated": "2026-12-10 21:06:29.495Z",
            "finalComp": units, **over}


def page(guides):
    data = json.dumps({"status": 200, "body": json.dumps({"guides": guides})})
    return ('<html><script type="application/json" data-sveltekit-fetched '
            f'data-url="/api/tierlist/comps?set=19" data-ttl="300">{data}</script></html>')


class BoardsTest(unittest.TestCase):
    def test_reads_units_and_their_hexes(self):
        board, = boards.parse(page([guide("a")]))
        self.assertEqual(board["carry"], "DA_Vayne19")
        self.assertEqual([(u["id"], u["hex"]) for u in board["units"]],
                         [("DA_Taric19", 1), ("DA_Vayne19", 27)])

    def test_reads_augments_with_the_main_one_first_and_without_disabled_ones(self):
        names = [{"apiName": "DA_X"}, {"apiName": "DA_Hero"}, {"apiName": "DA_Off", "disabled": True}]
        plain, hero = boards.parse(page([
            guide("a"), guide("b", augments=names, mainAugment={"apiName": "DA_Hero"})]))
        self.assertEqual((plain["augments"], plain["main"]), ([], None))
        self.assertEqual((hero["augments"], hero["main"]), (["DA_Hero", "DA_X"], "DA_Hero"))

    def test_only_comps_built_around_an_augment_keep_items_and_stars(self):
        units = [{"apiName": "DA_Olaf19", "boardIndex": 27, "items": ["DA_LastWhisper"], "stars": 3},
                 {"apiName": "DA_Zac19", "boardIndex": 1, "items": [], "stars": 2}]
        plain, hero = map(boards.saved_board, boards.parse(page([
            guide("a"), guide("b", finalComp=units, mainAugment={"apiName": "DA_Hero"})])))
        self.assertNotIn("held", plain)
        self.assertEqual(hero["slug"], "b")
        self.assertEqual(hero["held"], {"DA_Olaf19": ["DA_LastWhisper"]})
        self.assertEqual(hero["three"], ["DA_Olaf19"])

    def test_skips_private_and_retired_comps(self):
        found = boards.parse(page([guide("a"), guide("b", isPublic=False),
                                   guide("c", displayIndex=1001)]))
        self.assertEqual([b["slug"] for b in found], ["a"])

    def test_page_without_the_data_is_an_error(self):
        with self.assertRaises(ValueError):
            boards.parse("<html></html>")

    def test_problems_names_bad_reads(self):
        good = boards.parse(page([guide(f"c{i}") for i in range(20)]))
        self.assertEqual(boards.problems(good), [])
        self.assertTrue(boards.problems(good[:4]))
        good[0]["units"][1]["hex"] = good[0]["units"][0]["hex"]
        self.assertEqual(boards.problems(good), ["c0: two units on one hex"])

    def test_meta_comp_counts_hexes_from_the_front(self):
        positions = [{"cell": "cell_2", "count": 3}, {"cell": "cell_22", "count": 9}]
        comp = boards.meta_comp("DA_A, DA_B", {"units": {"DA_A": {"positions": positions}}})
        self.assertEqual(comp["units"], ["DA_A", "DA_B"])
        # their cell 22 is the left end of the front row (hex 0), cell 2 is in the back row
        self.assertEqual(comp["spots"]["DA_A"], [9, 0, 22])

    def test_refresh_keeps_what_it_cannot_read_and_waits_a_day(self):
        def broken():
            raise ValueError("gone")

        start = datetime.datetime(2026, 12, 14, tzinfo=datetime.timezone.utc)
        later = start + datetime.timedelta(hours=21)
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "boards.json"
            self.assertEqual(boards.refresh(path, start, {"academy": lambda: [1]}), [])
            self.assertEqual(boards.refresh(path, start, {"academy": broken}), [])
            self.assertEqual(boards.refresh(path, later, {"academy": broken}), ["academy: gone"])
            self.assertEqual(json.loads(path.read_text())["academy"], [1])

    def test_boards_saved_in_an_older_format_are_read_again_at_once(self):
        now = datetime.datetime(2026, 12, 14, tzinfo=datetime.timezone.utc)
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "boards.json"
            path.write_text(json.dumps({"academy": [1], "tried": now.isoformat()}))
            boards.refresh(path, now, {"academy": lambda: [2]})
            self.assertEqual(json.loads(path.read_text())["academy"], [2])


if __name__ == "__main__":
    unittest.main()
