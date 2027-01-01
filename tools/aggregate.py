"""Group final boards into comps and build unit, item and trait tier lists.

Augments are deliberately not computed (Riot's TFT policy).
"""
import collections
import itertools
import hashlib

SIMILARITY = 0.6     # Jaccard overlap of unit sets for two boards to be the same comp
CORE_SHARE = 0.5     # a unit is core if at least this share of a comp's boards run it
VERSION_SPARE = 1    # champions the smaller of two cores may have of its own and still be one comp
SWAP_SPARE = 2       # the same, when both also share their carry and headline trait
REFINE_ROUNDS = 2    # times the cores are worked out again from the boards they gathered
MIN_COMP_BOARDS = 20
BOARDS_PER_COMP_BOARD = 20000  # with very many boards, a comp needs more of them than that
MIN_ENTRY_BOARDS = 10
MIN_SET_BOARDS = 5  # three-item sets; the site marks any under its FEW (20) as small samples
EARLY_MATCHES = 500  # below this, results are labelled early data
EMBLEM_SHARE = 0.1   # emblems on fewer of a comp's boards than this aren't listed
MOST_USED, BEST = 15, 10  # item sets kept per champion: the most played and the best placed
MIN_ITEM_BOARDS = 5  # artifacts and radiant items are rare, and the site shows the sample size


def units_of(board):
    return frozenset(u["id"] for u in board["units"])


def similarity(a, b):
    return len(a & b) / len(a | b) if a | b else 0.0


class Centers:
    """Comp centers that can be searched all at once.

    Comparing a board with thousands of centers one by one took hours. Instead each champion
    keeps a number whose bits say which centers run it; adding those up counts, for every center
    together, how many champions it shares with the board.
    """

    def __init__(self):
        self.count = 0
        self.running = collections.defaultdict(int)  # champion: bits of the centers running it
        self.sized = collections.defaultdict(int)    # champions in a center: bits of those centers

    def add(self, units):
        bit = 1 << self.count
        for unit in units:
            self.running[unit] |= bit
        self.sized[len(units)] |= bit
        self.count += 1

    def nearest(self, units):
        """The first of the most similar centers, as (number, similarity), if it is similar
        enough to be the same comp; otherwise (None, 0)."""
        digits = []  # the shared count of every center, in binary, one number per digit
        for unit in units:
            carry = self.running.get(unit, 0)
            for place, digit in enumerate(digits):
                digits[place], carry = digit ^ carry, digit & carry
                if not carry:
                    break
            if carry:
                digits.append(carry)
        best, found = 0.0, 0
        for shared in range(min(len(units), (1 << len(digits)) - 1), 0, -1):
            if shared / len(units) < max(best, SIMILARITY):
                break  # sharing this few can no longer win
            exact = (1 << self.count) - 1
            for place, digit in enumerate(digits):
                exact &= digit if shared >> place & 1 else ~digit
            if not exact:
                continue
            for size, centers in self.sized.items():
                value = shared / (len(units) + size - shared)
                if value >= SIMILARITY and value >= best and exact & centers:
                    found = exact & centers | (found if value == best else 0)
                    best = value
        if not found:
            return None, 0.0
        return (found & -found).bit_length() - 1, best


def core_units(boards):
    counts = collections.Counter(unit for board in boards for unit in units_of(board))
    return frozenset(u for u, n in counts.items() if n >= CORE_SHARE * len(boards))


def leaders(boards):
    """First grouping: the most common lineups lead, so the result doesn't depend on which
    matches happened to come first."""
    lineups = [units_of(board) for board in boards]
    seen = collections.Counter(lineups)
    order = sorted(range(len(boards)), key=lambda i: (-seen[lineups[i]], sorted(lineups[i])))
    centers, groups = Centers(), []
    for i in order:
        if not lineups[i]:
            continue
        index, _ = centers.nearest(lineups[i])
        if index is None:
            centers.add(lineups[i])
            groups.append([boards[i]])
        else:
            groups[index].append(boards[i])
    return groups


def assign(boards, cores):
    """Each board goes to the most similar core, if any is similar enough."""
    centers = Centers()
    for core in cores:
        centers.add(core)
    groups = [[] for _ in cores]
    for board in boards:
        index, _ = centers.nearest(units_of(board))
        if index is not None:
            groups[index].append(board)
    return groups


def smallest_comp(boards):
    """The fewest boards worth calling a comp. It grows with the data: at a fixed 20, millions of
    boards would list thousands of one-off lineups and make the site's files huge."""
    return max(MIN_COMP_BOARDS, len(boards) // BOARDS_PER_COMP_BOARD)


def merge_versions(cores, groups, fewest=MIN_COMP_BOARDS):
    """Join the groups that are the same comp with a champion more or less.

    Listed apart, the version with the extra champion looks far stronger only because reaching
    it takes surviving longer, and which versions got their own entry changed from run to run.
    The biggest groups are kept and smaller ones join them.
    """
    ordered = sorted(zip(cores, groups), key=lambda pair: (-len(pair[1]), sorted(pair[0])))
    kept = []
    for core, group in ordered:
        if len(group) < fewest:
            continue
        home = next((merged for other, merged in kept
                     if len(core & other) >= min(len(core), len(other)) - VERSION_SPARE), None)
        if home is None:
            kept.append((core, list(group)))
        else:
            home.extend(group)
    return [group for _, group in kept]


def cluster(boards):
    """The boards that finished each comp."""
    return [versions[0] for versions in families(boards)]


def families(boards):
    """Group boards into comps: find the common lineups, then let each comp's core units gather
    its boards, merging versions of the same comp, a few times over. Each comp is a list of its
    versions, the most played first."""
    fewest = smallest_comp(boards)
    groups = sorted((g for g in leaders(boards) if len(g) >= fewest), key=len, reverse=True)
    for _ in range(REFINE_ROUNDS + 1):
        cores = list(dict.fromkeys(core_units(g) for g in groups))
        groups = merge_versions(cores, assign(boards, cores), fewest)
    parts = [part for g in groups for part in split_by_trait(g)]
    return fold_versions(fold_repeats(parts))


def fold_repeats(parts):
    """Stop one comp being listed twice.

    Parts running the very same champions are one comp. A smaller part one champion short of a
    bigger part, or one champion over it, is that comp left unfinished or taken further: listed
    apart, it reads as a second, much weaker or much stronger comp. Its boards still count in
    the comp's placements (see summarize).
    """
    kept = {}  # core champions: boards, biggest first
    for part in sorted(parts, key=len, reverse=True):
        core = core_units(part)
        if core in kept:
            kept[core] = kept[core] + part
        elif not any((core < other or other < core) and len(core ^ other) == 1 for other in kept):
            kept[core] = part
    return list(kept.values())


def headline_trait(boards):
    """The trait that gives a group of boards its name: the highest total of active tiers."""
    traits = collections.Counter()
    for board in boards:
        for trait in board["traits"]:
            traits[trait["id"]] += trait["tier"]
    return max(sorted(traits), key=traits.get, default=None)


def runs_trait(board, trait):
    """True if the board plays the trait properly: at least half way up its levels.

    A trait with three or more levels (Juggernaut at 2, 4, 6 units) is only the board's
    plan from its second level up; the first is usually a by-product of other units.
    """
    for t in board["traits"]:
        if t["id"] == trait:
            needed = max(1, -(-(t.get("total") or 1) // 2))
            return t["tier"] >= needed
    return False


def split_by_trait(boards, depth=0):
    """Keep only boards that really run the trait the comp is named after.

    A group of similar units can hold boards that never reached the headline trait (for example
    Jhin without Classical). Those would drag the named comp's average down, so they are set
    apart and grouped on their own, or left out of the comp list when there are too few.
    """
    if len(boards) < MIN_COMP_BOARDS:
        return []
    trait = headline_trait(boards)
    if trait is None:
        return [boards]
    has = [b for b in boards if runs_trait(b, trait)]
    rest = [b for b in boards if not runs_trait(b, trait)]
    kept = [has] if len(has) >= MIN_COMP_BOARDS else []
    if rest and depth < 3 and len(has) >= MIN_COMP_BOARDS:
        kept += split_by_trait(rest, depth + 1)
    return kept


def placement_stats(placements):
    count = len(placements)
    return {
        "boards": count,
        "average": round(sum(placements) / count, 2),
        "top4": round(sum(p <= 4 for p in placements) / count, 3),
        "win": round(sum(p == 1 for p in placements) / count, 3),
    }


def is_emblem(item):
    return "Emblem" in item  # one is still under a placeholder ID, TFT_Emblem_CHANGEME


def held_items(unit):
    """What a champion really holds. Thief's Gloves take every slot and the match data also lists
    the random items they hold that round, which can't be built, so only the gloves count."""
    gloves = [item for item in unit["items"] if "ThiefsGloves" in item]
    return gloves[:1] or unit["items"]


def is_finished(item):
    """False for the parts that items are built from."""
    return "Component" not in item


def comp_emblems(boards):
    """Emblems this comp's boards often run, with who usually holds each."""
    placements = collections.defaultdict(list)
    holders = collections.defaultdict(collections.Counter)
    for board in boards:
        seen = set()
        for unit in board["units"]:
            for item in filter(is_emblem, held_items(unit)):
                holders[item][unit["id"]] += 1
                seen.add(item)
        for item in seen:
            placements[item].append(board["placement"])
    rows = [
        {"id": item, "share": round(len(values) / len(boards), 2), **placement_stats(values),
         "holder": max(sorted(holders[item]), key=holders[item].get)}
        for item, values in placements.items()
        if len(values) >= EMBLEM_SHARE * len(boards)
    ]
    return sorted(rows, key=lambda r: (-r["boards"], r["id"]))


def trait_colors(boards):
    """{(trait, units): color} as the game draws it, from the records that carry a style.

    Riot documents styles 0 to 4 (none, bronze, silver, gold, chromatic), but real Set 19 games
    send five values: 1 bronze, 2 silver, 3 unique (traits with a single level), 4 gold and
    5 chromatic. Which one a set uses is read from the games themselves: a 3 on a trait that has
    several levels means gold, so the older reading; otherwise a 4 on one means gold, the newer.
    """
    seen = collections.defaultdict(collections.Counter)
    for board in boards:
        for t in board["traits"]:
            if t.get("style"):
                seen[t["id"], t.get("count", 0)][t["style"], t.get("total")] += 1
    found_styles = [(style, total) for found in seen.values() for style, total in found]
    gold_is_three = any(style == 3 and (total or 0) > 1 for style, total in found_styles)
    five = any(style >= 5 for style, _ in found_styles) or (
        not gold_is_three and any(style == 4 and (total or 0) > 1 for style, total in found_styles))
    names = (("bronze", "silver", "unique", "gold", "prismatic") if five
             else ("bronze", "silver", "gold", "prismatic"))
    colors = {}
    for (trait, count), found in seen.items():
        style, total = found.most_common(1)[0][0]
        lone = total == 1 and count == 1  # a one-champion trait
        colors[trait, count] = "unique" if lone else names[min(style, len(names)) - 1]
    return colors


def style_counts(boards):
    """How often each style number appears, to check the color reading against the game."""
    counts = collections.Counter(
        f"{t['style']}/{t.get('total')}" for b in boards for t in b["traits"] if t.get("style"))
    return dict(sorted(counts.items()))


def comp_traits(boards, colors=None):
    """Traits active on at least half of a comp's boards, with the usual unit count."""
    seen = collections.defaultdict(list)
    for board in boards:
        for trait in board["traits"]:
            seen[trait["id"]].append((trait.get("count", 0), trait["tier"]))
    rows = []
    for key, values in seen.items():
        if len(values) >= CORE_SHARE * len(boards):
            count, tier = collections.Counter(values).most_common(1)[0][0]
            row = {"id": key, "count": count, "tier": tier,
                   "share": round(len(values) / len(boards), 2)}
            if (key, count) in (colors or {}):
                row["color"] = colors[key, count]
            rows.append(row)
    return sorted(rows, key=lambda r: (-r["tier"], -r["count"], r["id"]))


def build_rows(placements, minimum):
    """{items: placements} to rows, most played first."""
    rows = [
        {"items": list(items), **placement_stats(values)}
        for items, values in placements.items()
        if len(values) >= minimum
    ]
    return sorted(rows, key=lambda r: (-r["boards"], r["items"]))


def most_used_and_best(rows):
    best = sorted(rows, key=lambda r: (r["average"], r["items"]))[:BEST]
    return rows[:MOST_USED] + [r for r in best if r not in rows[:MOST_USED]]


MIN_EXPECTED_TOGETHER = 6  # a pair is only judged when this many boards would hold both by chance
APART_RATIO = 0.25         # ...and it is "kept apart" when fewer than this share of those do
APART_PER_UNIT = 4
MIN_PAIR_BOARDS = 8   # item pairs: a champion's two most used items matter more than the third
PAIRS_PER_UNIT = 12


def kept_apart(held):
    """Item pairs a champion rarely holds together though each is common on it.

    held: the finished items of each board where the champion held two or more. If two items were
    chosen independently, a pair would turn up about count(a) * count(b) / boards times. A pair
    far under that is probably impossible, redundant or just bad together: a list for people to
    check, not a rule the site applies by itself.
    """
    total = len(held)
    counts = collections.Counter(item for items in held for item in set(items))
    pairs = collections.Counter(
        pair for items in held for pair in itertools.combinations(sorted(set(items)), 2))
    rows = []
    for (first, second), both in pairs.items():
        expected = counts[first] * counts[second] / total
        if expected >= MIN_EXPECTED_TOGETHER and both < APART_RATIO * expected:
            rows.append({"items": [first, second], "both": both, "expected": round(expected, 1)})
    # Also pairs that never appeared at all.
    common = [item for item, count in counts.items() if count >= 2]
    for first, second in itertools.combinations(sorted(common), 2):
        if (first, second) in pairs:
            continue
        expected = counts[first] * counts[second] / total
        if expected >= MIN_EXPECTED_TOGETHER:
            rows.append({"items": [first, second], "both": 0, "expected": round(expected, 1)})
    return sorted(rows, key=lambda r: (-r["expected"], r["items"]))[:APART_PER_UNIT]


def unit_builds(boards):
    """For each champion: single items, three-item sets and emblems, by how they placed.

    Every single item is kept, so the site can also list the best champions for an item.
    """
    kinds = ("items", "sets", "emblems")
    found = collections.defaultdict(lambda: {k: collections.defaultdict(list) for k in kinds})
    held = collections.defaultdict(list)  # placements of boards where the champion held items
    together = collections.defaultdict(list)  # items of each board where it held two or more
    pair_places = collections.defaultdict(lambda: collections.defaultdict(list))
    for board in boards:
        best = {}  # a board counts once per champion: the copy with the most items
        for unit in board["units"]:
            items = sorted(filter(is_finished, held_items(unit)))
            if len(items) > len(best.get(unit["id"], [])):
                best[unit["id"]] = items
        for unit, items in best.items():
            held[unit].append(board["placement"])
            if len(items) >= 2:
                together[unit].append([i for i in items if not is_emblem(i)])
                plain = [i for i in items if not is_emblem(i)]
                for pair in set(itertools.combinations(plain, 2)):
                    pair_places[unit][pair].append(board["placement"])
            for item in set(items):
                found[unit]["emblems" if is_emblem(item) else "items"][item,].append(board["placement"])
            if len(items) == 3:
                found[unit]["sets"][tuple(items)].append(board["placement"])
    builds = {}
    for unit in sorted(found):
        rows = {
            "items": build_rows(found[unit]["items"], MIN_ITEM_BOARDS),
            "sets": most_used_and_best(build_rows(found[unit]["sets"], MIN_SET_BOARDS)),
            "emblems": build_rows(found[unit]["emblems"], MIN_ITEM_BOARDS),
        }
        if any(rows.values()):
            builds[unit] = {**placement_stats(held[unit]), **rows}
            pairs = build_rows(pair_places[unit], MIN_PAIR_BOARDS)[:PAIRS_PER_UNIT]
            if pairs:
                builds[unit]["pairs"] = pairs
            apart = kept_apart(together[unit])
            if apart:
                builds[unit]["apart"] = apart
    return builds


# Items bought to survive. A champion built mostly with these is holding the front line, not
# carrying the damage. Radiant versions count the same.
DEFENSIVE_ITEMS = (
    "GargoyleStoneplate", "WarmogsArmor", "SpiritVisage", "BrambleVest", "DragonsClaw",
    "SunfireCape", "ProtectorsVow", "Evenshroud", "SteadfastHeart", "Crownguard",
    "AdaptiveHelm", "IonicSpark",
)
CARRY_SHARE = 0.25  # a damage dealer built up on fewer of a comp's boards than this isn't its carry


def is_defensive(item):
    return item.removeprefix("DA_").removesuffix("Radiant").removesuffix("_") in DEFENSIVE_ITEMS


def pick_carry(core, boards):
    """The core champion most often holding two or more damage items. Only if nobody does that
    often (a comp of tanks and support) is it whoever most often holds two items at all."""
    damage, any_items = collections.Counter(), collections.Counter()
    for board in boards:
        dealers, holders = set(), set()
        for unit in board["units"]:
            items = [i for i in held_items(unit) if is_finished(i)]
            if len(items) >= 2:
                holders.add(unit["id"])
            if sum(not is_defensive(i) for i in items) >= 2:
                dealers.add(unit["id"])
        damage.update(dealers)
        any_items.update(holders)
    best = max(sorted(core), key=lambda u: damage[u], default=None)
    if best is not None and damage[best] >= CARRY_SHARE * len(boards):
        return best
    return max(sorted(core), key=lambda u: any_items[u], default=None)


def same_comp(one, other):
    """Whether two (core, carry, trait) are versions of one comp: the same carry, and nearly the
    same champions. Two may be swapped if the headline trait is also the same."""
    if one[1] != other[1]:
        return False
    shared, smaller = len(one[0] & other[0]), min(len(one[0]), len(other[0]))
    return shared >= smaller - VERSION_SPARE or (
        one[2] == other[2] and shared >= max(smaller - SWAP_SPARE, SIMILARITY * smaller))


def fold_versions(parts):
    """Gather the versions of each comp, the most played first.

    A version with champions swapped or added is mostly the comp as played by those who lived
    long enough to change it. Listed apart it looked far stronger than the comp really is.
    """
    kept = []  # ((core, carry, trait), versions), most played first
    for part in sorted(parts, key=len, reverse=True):
        core = core_units(part)
        about = core, pick_carry(core, part), headline_trait(part)
        home = next((versions for other, versions in kept if same_comp(about, other)), None)
        if home is None:
            kept.append((about, [part]))
        else:
            home.append(part)
    return [versions for _, versions in kept]


def describe_comps(boards, colors=None):
    """Each comp is described by the boards that finished its most played version, and placed by
    every board closest to any of its versions, finished or not: counting only finished boards
    made comps look far too good."""
    comps = families(boards)
    cores = [core_units(part) for versions in comps for part in versions]
    similar = iter(assign(boards, cores))
    rows = []
    for versions in comps:
        every = [board for _ in versions for board in next(similar)]
        rows.append(describe_comp(versions[0], colors, every or versions[0]))
    return rows


def describe_comp(boards, colors=None, every=None):
    """`boards` finished the comp; `every` is all the boards its placements come from."""
    core = core_units(boards)
    item_counts = collections.defaultdict(collections.Counter)
    traits = collections.Counter()
    unit_counts = collections.Counter()
    for board in boards:
        unit_counts.update(units_of(board))
        for unit in board["units"]:
            item_counts[unit["id"]].update(filter(is_finished, held_items(unit)))
        for trait in board["traits"]:
            traits[trait["id"]] += trait["tier"]
    carry = pick_carry(core, boards)
    # Item suggestions come from high-placing (top 4) boards only, with sample sizes.
    high_items = collections.defaultdict(collections.Counter)
    high_boards = collections.Counter()
    # Final level and 3-star units on those boards show how the comp is usually played.
    levels = collections.Counter()
    three_star = collections.Counter()
    for board in boards:
        if board["placement"] > 4:
            continue
        high_boards.update(units_of(board))
        levels[board["level"]] += 1
        three_star.update({u["id"] for u in board["units"] if u["stars"] >= 3})
        for unit in board["units"]:
            high_items[unit["id"]].update(set(filter(is_finished, held_items(unit))))
    return {
        "id": hashlib.sha1("|".join(sorted(core)).encode()).hexdigest()[:10],
        "carry": carry,
        "trait": max(sorted(traits), key=traits.get, default=None),
        **placement_stats([b["placement"] for b in (every or boards)]),
        "finished": placement_stats([b["placement"] for b in boards]),
        "levels": {str(level): count for level, count in sorted(levels.items())},
        "emblems": comp_emblems(boards),
        "traits": comp_traits(boards, colors),
        "units": [
            {
                "id": unit,
                "share": round(unit_counts[unit] / len(boards), 2),
                "items": [item for item, _ in item_counts[unit].most_common(3)],
                "highBoards": high_boards[unit],
                "threeStar": three_star[unit],
                "topItems": [
                    {"id": item, "boards": count}
                    for item, count in sorted(high_items[unit].items(), key=lambda e: (-e[1], e[0]))[:6]
                ],
            }
            for unit in sorted(core, key=lambda u: (-unit_counts[u], u))
        ],
    }


def give_own_ids(comps):
    """A comp's ID comes from its core units, and splitting by trait can leave two comps with
    the same core. The biggest keeps the plain ID, so links still find it; the others add their
    trait to it."""
    taken = set()
    for comp in sorted(comps, key=lambda c: -c["boards"]):
        number = 0
        plain = comp["id"]
        while comp["id"] in taken:
            number += 1
            comp["id"] = hashlib.sha1(f"{plain}|{comp['trait']}|{number}".encode()).hexdigest()[:10]
        taken.add(comp["id"])
    return comps


def tier_list(boards, ids_on_board):
    placements = collections.defaultdict(list)
    for board in boards:
        for key in ids_on_board(board):
            placements[key].append(board["placement"])
    rows = [
        {"id": key, **placement_stats(values)}
        for key, values in placements.items()
        if len(values) >= MIN_ENTRY_BOARDS
    ]
    return sorted(rows, key=lambda r: (r["average"], r["id"]))


def summarize(matches):
    """Stats for one patch and rank slice."""
    boards = [b for m in sorted(matches, key=lambda m: m["id"]) for b in m["boards"]]
    colors = trait_colors(boards)  # from every board, so each comp benefits
    return {
        "matches": len(matches),
        "boards": len(boards),
        "early": len(matches) < EARLY_MATCHES,
        "comps": sorted(give_own_ids(describe_comps(boards, colors)),
                        key=lambda c: c["average"]),
        "units": tier_list(boards, units_of),
        "items": tier_list(boards, lambda b: {i for u in b["units"] for i in held_items(u)}),
        "traits": tier_list(boards, lambda b: {t["id"] for t in b["traits"]}),
        "builds": unit_builds(boards),
        "traitStyles": style_counts(boards),
    }
