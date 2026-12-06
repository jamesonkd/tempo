import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import aggregate  # noqa: E402


class TraitSplitTests(unittest.TestCase):
    def board(self, placement, traits):
        return {"placement": placement, "level": 9, "units": [{"id": "A", "items": [], "stars": 1}],
                "traits": [{"id": t, "tier": 1, "count": 3} for t in traits]}

    def test_boards_without_the_headline_trait_are_set_apart(self):
        with_trait = [self.board(2, ["Classical"]) for _ in range(30)]
        without = [self.board(7, ["Other"]) for _ in range(5)]
        parts = aggregate.split_by_trait(with_trait + without)
        self.assertEqual(len(parts), 1)
        self.assertEqual(len(parts[0]), 30)

    def test_a_large_leftover_group_becomes_its_own_comp(self):
        parts = aggregate.split_by_trait(
            [self.board(2, ["Classical"]) for _ in range(40)] + [self.board(6, ["Other"]) for _ in range(25)])
        self.assertEqual(sorted(len(p) for p in parts), [25, 40])
