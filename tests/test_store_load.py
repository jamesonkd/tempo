import json
import pathlib
import sys
import tempfile
import unittest

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1] / "tools"))

import store


class LoadTests(unittest.TestCase):
    def test_repeated_champions_and_traits_are_held_once_and_read_back_unchanged(self):
        board = {"placement": 1, "level": 8, "gold": 0,
                 "units": [{"id": "A", "stars": 2, "items": ["x"]}, {"id": "A", "stars": 2, "items": []}],
                 "traits": [{"id": "T", "tier": 1, "count": 2, "style": 1, "total": 3}]}
        records = {i: {"id": i, "time": 1, "boards": [board]} for i in ("NA1_1", "NA1_2")}
        with tempfile.TemporaryDirectory() as folder:
            path = pathlib.Path(folder) / "matches.jsonl.gz"
            store.save(path, records)
            found = store.load(path)
        self.assertEqual(json.dumps(found), json.dumps(records))
        first, second = (found[i]["boards"][0] for i in records)
        self.assertIs(first["units"][0], second["units"][0])
        self.assertIs(first["traits"][0], second["traits"][0])
        self.assertIsNot(first["units"][0], first["units"][1])
