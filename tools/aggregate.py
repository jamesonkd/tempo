"""Group final boards into comps and build unit, item and trait tier lists.

Augments are deliberately not computed (Riot's TFT policy).
"""
import collections
import hashlib

SIMILARITY = 0.6     # Jaccard overlap of unit sets for two boards to be the same comp
CORE_SHARE = 0.5     # a unit is core if at least this share of a comp's boards run it
MIN_COMP_BOARDS = 20
MIN_ENTRY_BOARDS = 10
EARLY_MATCHES = 500  # below this, results are labelled early data


def units_of(board):
    return frozenset(u["id"] for u in board["units"])


def similarity(a, b):
    return len(a & b) / len(a | b) if a | b else 0.0


def nearest(units, centers):
    best, score = None, 0.0
    for index, center in enumerate(centers):
        value = similarity(units, center)
        if value > score:
            best, score = index, value
    return best, score


def core_units(boards):
    counts = collections.Counter(unit for board in boards for unit in units_of(board))
    return frozenset(u for u, n in counts.items() if n >= CORE_SHARE * len(boards))


def cluster(boards):
    """Two passes: find leaders, then reassign every board to the nearest core."""
    centers, groups = [], []
    for board in boards:
        units = units_of(board)
        if not units:
            continue
        index, score = nearest(units, centers)
        if score >= SIMILARITY:
            groups[index].append(board)
        else:
            centers.append(units)
            groups.append([board])

    cores = list(dict.fromkeys(core_units(g) for g in groups if len(g) >= MIN_COMP_BOARDS))
    final = [[] for _ in cores]
    for board in boards:
        index, score = nearest(units_of(board), cores)
        if score >= SIMILARITY:
            final[index].append(board)
    return [g for g in final if len(g) >= MIN_COMP_BOARDS]


def placement_stats(placements):
    count = len(placements)
    return {
        "boards": count,
        "average": round(sum(placements) / count, 2),
        "top4": round(sum(p <= 4 for p in placements) / count, 3),
        "win": round(sum(p == 1 for p in placements) / count, 3),
    }


def describe_comp(boards):
    core = core_units(boards)
    item_counts = collections.defaultdict(collections.Counter)
    holders = collections.Counter()  # boards on which the unit holds two or more items
    traits = collections.Counter()
    unit_counts = collections.Counter()
    for board in boards:
        unit_counts.update(units_of(board))
        for unit in board["units"]:
            item_counts[unit["id"]].update(unit["items"])
            if len(unit["items"]) >= 2:
                holders[unit["id"]] += 1
        for trait in board["traits"]:
            traits[trait["id"]] += trait["tier"]
    carry = max(sorted(core), key=lambda u: holders[u], default=None)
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
            high_items[unit["id"]].update(set(unit["items"]))
    return {
        "id": hashlib.sha1("|".join(sorted(core)).encode()).hexdigest()[:10],
        "carry": carry,
        "trait": max(sorted(traits), key=traits.get, default=None),
        **placement_stats([b["placement"] for b in boards]),
        "levels": {str(level): count for level, count in sorted(levels.items())},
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
    return {
        "matches": len(matches),
        "boards": len(boards),
        "early": len(matches) < EARLY_MATCHES,
        "comps": sorted((describe_comp(g) for g in cluster(boards)), key=lambda c: c["average"]),
        "units": tier_list(boards, units_of),
        "items": tier_list(boards, lambda b: {i for u in b["units"] for i in u["items"]}),
        "traits": tier_list(boards, lambda b: {t["id"] for t in b["traits"]}),
    }
