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


    def test_the_lowest_level_of_a_long_trait_does_not_count(self):
        def board(tier):
            return {"placement": 4, "level": 9, "units": [{"id": "A", "items": [], "stars": 1}],
                    "traits": [{"id": "Jugg", "tier": tier, "total": 3, "count": 2}]}
        parts = aggregate.split_by_trait([board(2) for _ in range(30)] + [board(1) for _ in range(10)])
        self.assertEqual([len(p) for p in parts], [30])
