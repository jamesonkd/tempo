"""Temporary: comp averages the old way and the new, from the collector's stored matches.

Run by a test workflow. Prints comp numbers only and writes nothing.
"""
import importlib.util
import json
import subprocess

import aggregate
import store
from collect import CACHE, HIGH_SLICE


def old_aggregate():
    source = subprocess.run(["git", "show", "origin/main:tools/aggregate.py"], check=True,
                            capture_output=True, text=True).stdout
    module = importlib.util.module_from_spec(importlib.util.spec_from_loader("old", loader=None))
    exec(source, module.__dict__)
    return module


def main():
    records = [r for r in store.load(CACHE).values() if r.get("boards")]
    newest = max((r["patch"] for r in records), key=store.patch_key)
    old = old_aggregate()
    for rank in (HIGH_SLICE, "all"):
        chosen = [r for r in records if r["patch"] == newest
                  and (rank == "all" or r["rank"] in store.HIGH_TIERS)]
        chosen.sort(key=lambda r: r["id"])
        boards = [b for r in chosen for b in r["boards"]]
        for label, module in (("old", old), ("new", aggregate)):
            comps = [module.describe_comp(g) for g in module.cluster(boards)] \
                if label == "old" else module.describe_comps(boards)
            rows = [{"c": c["carry"], "u": [u["id"] for u in c["units"]], "n": c["boards"],
                     "a": c["average"], "f": c.get("finished", {}).get("average")} for c in comps]
            print("RESULT", json.dumps({"rank": rank, "way": label, "boards": len(boards),
                                        "comps": rows}, separators=(",", ":")))


if __name__ == "__main__":
    main()
