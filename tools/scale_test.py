"""Temporary: can the collector's machine build 500,000 matches? Copies the stored matches under new
IDs up to that number, then runs the real build on them. Publishes and saves nothing.
"""
import gzip
import json
import pathlib
import resource
import time

import collect
import gamedata
import store


def main():
    big = pathlib.Path("/tmp/big.jsonl.gz")
    lines = gzip.open(collect.CACHE, "rt", encoding="utf-8").read().splitlines()
    written = copy = 0
    with gzip.open(big, "wt", encoding="utf-8", compresslevel=1) as file:
        while written < store.MAX_MATCHES:
            for line in lines[:store.MAX_MATCHES - written]:
                record = json.loads(line)
                record["id"] = f"{record['id']}x{copy}"
                file.write(json.dumps(record, separators=(",", ":")) + "\n")
                written += 1
            copy += 1
    start = time.time()

    def report(step):
        peak = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 1024 / 1024
        print(f"SCALE {step}: {(time.time() - start) / 60:.1f} minutes, peak {peak:.1f} GB", flush=True)

    records = store.load(big)
    report(f"loaded {len(records)}")
    store.save(pathlib.Path("/tmp/saved.jsonl.gz"), store.prune(records))
    report("pruned and saved")
    del records
    output = pathlib.Path("/tmp/out")
    collect.build("americas", big, output, gamedata.build)
    report("built")
    for path in sorted(output.glob("*diamondplus.json")):
        print("SCALE", path.name, path.stat().st_size // 1024, "KB,",
              len(json.loads(path.read_text(encoding="utf-8"))["comps"]), "comps")


if __name__ == "__main__":
    main()
