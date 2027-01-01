import random
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import aggregate
import traits  # noqa: E402


class CenterSearchTests(unittest.TestCase):
    def test_finds_the_same_center_as_comparing_one_by_one(self):
        rng = random.Random(1)

        def lineup():
            return frozenset(rng.sample("ABCDEFGHIJKL", rng.randint(1, 10)))

        centers, searchable = [], aggregate.Centers()
        for _ in range(200):
            units = lineup()
            scores = [aggregate.similarity(units, c) for c in centers]
            best = max(scores, default=0)
            expected = ((scores.index(best), best) if best >= aggregate.SIMILARITY else (None, 0.0))
            self.assertEqual(searchable.nearest(units), expected)
            centers.append(lineup())
            searchable.add(centers[-1])


class VersionTests(unittest.TestCase):
    def boards(self, units, count, placement):
        return [{"placement": placement, "level": len(units), "traits": [],
                 "units": [{"id": u, "items": [], "stars": 1} for u in units]}] * count

    def sizes(self, boards):
        return sorted(len(group) for group in aggregate.cluster(boards))

    def test_a_comp_with_one_champion_more_is_the_same_comp(self):
        boards = self.boards("ABCDEFGH", 60, 5) + self.boards("ABCDEFGHI", 40, 2)
        self.assertEqual(self.sizes(boards), [100])

    def test_cores_that_differ_by_two_champions_stay_apart(self):
        cores = [frozenset("ABCDEFGH"), frozenset("ABCDEFXY")]
        groups = [self.boards(sorted(cores[0]), 60, 5), self.boards(sorted(cores[1]), 40, 2)]
        self.assertEqual([len(g) for g in aggregate.merge_versions(cores, groups)], [60, 40])

    def test_two_comps_with_the_same_core_get_their_own_ids(self):
        comps = aggregate.give_own_ids([{"id": "abc", "boards": 30, "trait": "Red"},
                                        {"id": "abc", "boards": 90, "trait": "Big"}])
        self.assertEqual(comps[1]["id"], "abc")
        self.assertNotEqual(comps[0]["id"], "abc")

    def test_the_order_of_the_games_does_not_matter(self):
        rng = random.Random(3)
        boards = []
        for _ in range(600):
            core = rng.choice(["ABCDEF", "UVWXYZ", "ABCUVW"])
            units = set(rng.sample(core, 5)) | set(rng.sample("123456", 2))
            boards += self.boards(sorted(units), 1, rng.randint(1, 8))
        expected = self.sizes(boards)
        for _ in range(3):
            rng.shuffle(boards)
            self.assertEqual(self.sizes(boards), expected)


class TraitLevelTests(unittest.TestCase):
    def boards(self, tier, count, boards):
        return [{"traits": [{"id": "T", "tier": tier, "count": count}]}] * boards

    def test_each_level_asks_for_the_fewest_champions_seen_at_it(self):
        found = traits.levels(self.boards(1, 2, 80) + self.boards(1, 3, 60) + self.boards(2, 4, 30))
        self.assertEqual(found, {"T": [2, 4]})

    def test_levels_sharing_a_count_are_listed_once_in_order(self):
        found = traits.levels(self.boards(1, 3, 20) + self.boards(2, 5, 20) + self.boards(3, 3, 20))
        self.assertEqual(found, {"T": [3, 5]})

    def test_a_one_off_does_not_lower_a_level(self):
        found = traits.levels(self.boards(1, 3, 200) + self.boards(1, 1, 1))
        self.assertEqual(found, {"T": [3]})


class RepeatTests(unittest.TestCase):
    def part(self, units, count):
        return [{"placement": 3, "level": 8, "traits": [], "units": [{"id": u} for u in units]}] * count

    def sizes(self, *parts):
        return [len(p) for p in aggregate.fold_repeats(list(parts))]

    def test_parts_with_the_same_champions_become_one(self):
        self.assertEqual(self.sizes(self.part("ABCD", 30), self.part("ABCD", 50)), [80])

    def test_a_smaller_part_one_champion_short_is_left_out(self):
        self.assertEqual(self.sizes(self.part("ABCD", 50), self.part("ABC", 30)), [50])

    def test_a_smaller_part_one_champion_over_is_left_out(self):
        self.assertEqual(self.sizes(self.part("ABCD", 30), self.part("ABC", 50)), [50])

    def test_a_two_short_part_stays_its_own_comp(self):
        self.assertEqual(self.sizes(self.part("ABCD", 50), self.part("AB", 30)), [50, 30])


class AverageTests(unittest.TestCase):
    def boards(self, units, count, placement, trait_tier=2):
        return [{"placement": placement, "level": len(units),
                 "traits": [{"id": "T", "tier": trait_tier, "count": 4, "total": 3}],
                 "units": [{"id": u, "items": [], "stars": 1} for u in units]}] * count

    def test_boards_that_missed_the_trait_count_in_the_average(self):
        boards = self.boards("ABCDEFGH", 60, 2) + self.boards("ABCDEFG", 15, 7, trait_tier=1)
        comp, = aggregate.describe_comps(boards)
        self.assertEqual((comp["boards"], comp["average"]), (75, 3.0))
        self.assertEqual((comp["finished"]["boards"], comp["finished"]["average"]), (60, 2))
        self.assertEqual(len(comp["units"]), 8)

    def test_unrelated_boards_do_not_count(self):
        boards = self.boards("ABCDEFGH", 60, 2) + self.boards("STUVWXYZ", 10, 8)
        comp, = aggregate.describe_comps(boards)
        self.assertEqual(comp["boards"], 60)


class LateVersionTests(unittest.TestCase):
    def part(self, units, count, carry="A", trait="T", placement=3):
        held = ["DA_InfinityEdge", "DA_LastWhisper"]
        return [{"placement": placement, "level": len(units),
                 "traits": [{"id": trait, "tier": 1, "count": 3, "total": 1}],
                 "units": [{"id": u, "items": held if u == carry else [], "stars": 2}
                           for u in units]}] * count

    def sizes(self, *parts):
        return [[len(p) for p in versions] for versions in aggregate.fold_versions(list(parts))]

    def test_a_late_version_with_more_champions_is_not_listed_apart(self):
        self.assertEqual(
            self.sizes(self.part("ABCDEFG", 90), self.part("ABCDEFXYZ", 30, trait="U")), [[90, 30]])

    def test_a_version_with_two_swapped_is_not_listed_apart(self):
        self.assertEqual(self.sizes(self.part("ABCDEFGH", 90), self.part("ABCDEFXY", 30)), [[90, 30]])

    def test_two_swapped_and_another_trait_is_its_own_comp(self):
        self.assertEqual(
            self.sizes(self.part("ABCDEFGH", 90), self.part("ABCDEFXY", 30, trait="U")), [[90], [30]])

    def test_a_different_carry_or_three_swapped_is_its_own_comp(self):
        self.assertEqual(
            self.sizes(self.part("ABCDEFG", 90), self.part("ABCDEFXYZ", 30, "B")), [[90], [30]])
        self.assertEqual(
            self.sizes(self.part("ABCDEFGH", 90), self.part("ABCDEXYZ", 30)), [[90], [30]])

    def test_every_version_counts_in_the_average_but_the_main_one_is_shown(self):
        boards = self.part("ABCDEFGH", 90, placement=5) + self.part("ABCDEFXY", 30, placement=1)
        comp, = aggregate.describe_comps(boards)
        self.assertEqual((comp["boards"], comp["average"]), (120, 4.0))
        self.assertEqual({u["id"] for u in comp["units"]}, set("ABCDEFGH"))


class SmallestCompTests(unittest.TestCase):
    def test_a_comp_needs_more_boards_only_when_there_are_very_many(self):
        self.assertEqual(aggregate.smallest_comp(range(1000)), 20)
        self.assertEqual(aggregate.smallest_comp(range(4_000_000)), 200)


class CarryTests(unittest.TestCase):
    def boards(self, count, **items):
        units = [{"id": u, "items": items.get(u, []), "stars": 2} for u in "ABC"]
        return [{"placement": 3, "level": 8, "traits": [], "units": units}] * count

    def test_the_damage_dealer_is_the_carry_even_if_the_tank_is_built_more_often(self):
        boards = (self.boards(60, A=["DA_WarmogsArmor", "DA_SpiritVisage"])
                  + self.boards(40, A=["DA_WarmogsArmor", "DA_GargoyleStoneplate_Radiant"],
                                B=["DA_InfinityEdge", "DA_LastWhisper"]))
        self.assertEqual(aggregate.pick_carry(frozenset("ABC"), boards), "B")

    def test_a_comp_with_no_regular_damage_dealer_keeps_its_most_built_champion(self):
        boards = (self.boards(90, A=["DA_WarmogsArmor", "DA_SpiritVisage"])
                  + self.boards(10, B=["DA_InfinityEdge", "DA_LastWhisper"]))
        self.assertEqual(aggregate.pick_carry(frozenset("ABC"), boards), "A")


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
