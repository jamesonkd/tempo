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
STALE = 0.005             # a written trait wrong on more of its boards than this is checked again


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


def champion_traits(boards, known=None):
    """{champion: [trait, ...]}

    With a written table (`known`), each trait in it is checked against the boards and only
    solved for when it no longer fits, as when a patch moves a champion to another trait.
    """
    known = known or {}
    lineups = [sorted({u["id"] for u in b["units"]}) for b in boards]
    seen = collections.Counter(c for lineup in lineups for c in lineup)
    champions = sorted(c for c, n in seen.items() if n >= MIN_CHAMPION_BOARDS)
    if not champions:
        return dict(known)
    # Rare champions are numbered after the others: the written table still counts them.
    judged = len(champions)
    champions += sorted((set(seen) | set(known)) - set(champions))
    index = {c: i for i, c in enumerate(champions)}
    lineups = [[index[c] for c in lineup] for lineup in lineups]
    on = [set() for _ in champions]  # boards each champion is on
    for number, lineup in enumerate(lineups):
        for i in lineup:
            on[i].add(number)
    solving = None  # (lineups, on, gram) of the champions that can be judged, made when needed

    counts = collections.defaultdict(dict)  # trait: {board: champions counted}
    boosted = collections.defaultdict(set)  # trait: boards where an emblem muddies the count
    for number, board in enumerate(boards):
        for trait in board["traits"]:
            counts[trait["id"]][number] = trait.get("count", 0)
        for unit in board["units"]:
            for item in unit["items"]:
                if "Emblem" in item:
                    boosted[item].add(number)

    written = collections.defaultdict(set)
    for champion, listed in known.items():
        for trait in listed:
            written[trait].add(index[champion])

    found = collections.defaultdict(set)
    for trait, members in written.items():
        for i in members:
            found[champions[i]].add(trait)
    for trait, active in sorted(counts.items()):
        # Emblem IDs hold the trait's ID: DA_Band19_Emblem goes with DA_Band19.
        skip = set().union(*(n for item, n in boosted.items() if item.startswith(f"{trait}_")))
        active = {n: c for n, c in active.items() if n not in skip and c}
        if len(active) < MIN_ACTIVE_BOARDS:
            continue
        smallest = min(active.values())
        before = written.get(trait)
        if before is not None:
            wrong_before, relevant = misses(before, active, skip, on, smallest)
            if wrong_before <= STALE * relevant:
                continue
        if solving is None:
            solving = prepare(lineups, judged)
        members = explain(active, skip, *solving)
        if members is None:
            continue
        if before is not None:
            members |= {i for i in before if i >= judged}  # too rare to judge: leave as written
            if misses(members, active, skip, on, smallest)[0] * 2 >= wrong_before:
                continue  # not clearly better than the written list
        for i in (before or set()) - members:
            found[champions[i]].discard(trait)
        for i in members:
            found[champions[i]].add(trait)
    return {c: sorted(listed) for c, listed in sorted(found.items()) if listed}


# A count seen on fewer of a level's boards than this is a one-off (an augment that bends the
# rules, say), not the number of champions the level really asks for.
LEVEL_SHARE = 0.02


def levels(boards):
    """{trait: champions needed for each of its levels}, read from the traits games reported."""
    seen = collections.defaultdict(collections.Counter)  # (trait, level): units: boards
    for board in boards:
        for t in board["traits"]:
            if t.get("count"):
                seen[t["id"], t["tier"]][t["count"]] += 1
    found = collections.defaultdict(list)
    for (trait, _), counts in sorted(seen.items()):
        needed = LEVEL_SHARE * sum(counts.values())
        found[trait].append(min((n for n, c in counts.items() if c >= needed), default=min(counts)))
    # Some traits have two sides with the same counts (True Damage): list each count once.
    return {trait: sorted(set(needed)) for trait, needed in found.items()}


def prepare(lineups, judged):
    lineups = [[i for i in lineup if i < judged] for lineup in lineups]
    on = [set() for _ in range(judged)]
    gram = [[0.0] * judged for _ in range(judged)]
    for number, lineup in enumerate(lineups):
        for i in lineup:
            on[i].add(number)
            for j in lineup:
                gram[i][j] += 1
    for i in range(judged):
        gram[i][i] += RIDGE
    return lineups, on, gram


def misses(members, active, skip, on, smallest):
    """(boards these champions fail to explain, boards that say anything about the trait)."""
    have = collections.Counter(number for i in members for number in on[i])
    relevant = (set(active) | {n for n, units in have.items() if units >= smallest}) - skip
    wrong = sum((have[n] if have[n] >= smallest else 0) != active.get(n, 0) for n in relevant)
    return wrong, len(relevant)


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
