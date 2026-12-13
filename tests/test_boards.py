import json
import sys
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


if __name__ == "__main__":
    unittest.main()
