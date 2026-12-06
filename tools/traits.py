"""Work out which traits each champion has, from final boards.

No allowed data file lists this for the newest set yet. But every board says which champions it
ran and how many of them count towards each active trait, so the answer can be solved for: find
the champions whose presence explains those counts. A trait that can't be explained well is
left out rather than guessed.
"""
import collections
import json
from pathlib import Path

KNOWN = Path(__file__).with_name("known_traits_{}.json")
MIN_CHAMPION_BOARDS = 30  # rarer champions can't be judged
MIN_ACTIVE_BOARDS = 20
MAX_WRONG = 0.04          # share of a trait's boards the answer may fail to explain
RIDGE = 1.0


def known_traits(set_number, folder=None):
    """Traits written down from the game files for a set, or {} if we have none. These win over
    the solved ones: the solver can miss a trait that few boards reach, or pick up a wrong one."""
    path = Path(str(KNOWN).format(set_number)) if folder is None else Path(folder) / f"known_traits_{set_number}.json"
    try:
        return json.loads(path.read_text(encoding="utf-8")).get("champions", {})
    except (OSError, ValueError):
        return {}


def solve(matrix, vector):
    """Gaussian elimination; the ridge term keeps the matrix well behaved."""
    size = len(vector)
    rows = [matrix[i][:] + [vector[i]] for i in range(size)]
    for column in range(size):
        pivot = rows[column]
        for row in rows[column + 1:]:
            factor = row[column] / pivot[column]
            if factor:
                for k in range(column, size + 1):
                    row[k] -= factor * pivot[k]
    answer = [0.0] * size
    for i in range(size - 1, -1, -1):
        rest = sum(rows[i][k] * answer[k] for k in range(i + 1, size))
        answer[i] = (rows[i][size] - rest) / rows[i][i]
    return answer


def champion_traits(boards):
    """{champion: [trait, ...]}"""
    lineups = [sorted({u["id"] for u in b["units"]}) for b in boards]
    seen = collections.Counter(c for lineup in lineups for c in lineup)
    champions = sorted(c for c, n in seen.items() if n >= MIN_CHAMPION_BOARDS)
    if not champions:
        return {}
    index = {c: i for i, c in enumerate(champions)}
    lineups = [[index[c] for c in lineup if c in index] for lineup in lineups]
    on = [set() for _ in champions]  # boards each champion is on
    gram = [[0.0] * len(champions) for _ in champions]
    for number, lineup in enumerate(lineups):
        for i in lineup:
            on[i].add(number)
            for j in lineup:
                gram[i][j] += 1
    for i in range(len(champions)):
        gram[i][i] += RIDGE

    counts = collections.defaultdict(dict)  # trait: {board: champions counted}
    boosted = collections.defaultdict(set)  # trait: boards where an emblem muddies the count
    for number, board in enumerate(boards):
        for trait in board["traits"]:
            counts[trait["id"]][number] = trait.get("count", 0)
        for unit in board["units"]:
            for item in unit["items"]:
                if "Emblem" in item:
                    boosted[item].add(number)

    found = collections.defaultdict(list)
    for trait, active in sorted(counts.items()):
        # Emblem IDs hold the trait's ID: DA_Band19_Emblem goes with DA_Band19.
        skip = set().union(*(n for item, n in boosted.items() if item.startswith(f"{trait}_")))
        active = {n: c for n, c in active.items() if n not in skip and c}
        if len(active) < MIN_ACTIVE_BOARDS:
            continue
        members = explain(active, skip, lineups, on, gram)
        for i in members or ():
            found[champions[i]].append(trait)
    return dict(sorted(found.items()))


def explain(active, skip, lineups, on, gram):
    """The champion numbers that make up one trait, or None if no good answer turns up."""
    smallest = min(active.values())  # below this the trait isn't listed on a board
    totals = [0.0] * len(on)
    for number, count in active.items():
        for i in lineups[number]:
            totals[i] += count
    weights = solve(gram, totals)

    members = {i for i, w in enumerate(weights) if w > 0.5}
    have = [0] * len(lineups)
    for i in members:
        for number in on[i]:
            have[number] += 1

    def wrong(number, units):
        return (units if units >= smallest else 0) != active.get(number, 0)

    # Add or drop one champion at a time while it explains more boards.
    for _ in range(40):
        best, gain = None, 0
        for i in range(len(on)):
            step = -1 if i in members else 1
            change = sum(wrong(n, have[n]) - wrong(n, have[n] + step)
                         for n in on[i] if n not in skip)
            if change > gain:
                best, gain = i, change
        if best is None:
            break
        step = -1 if best in members else 1
        members ^= {best}
        for number in on[best]:
            have[number] += step

    relevant = [n for n in range(len(lineups))
                if n not in skip and (n in active or have[n] >= smallest)]
    misses = sum(wrong(n, have[n]) for n in relevant)
    return members if members and misses <= MAX_WRONG * len(relevant) else None
