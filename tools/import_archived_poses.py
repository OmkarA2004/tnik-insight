"""Convert the project's original PDBQT archive to on-demand viewer data."""
import argparse
import csv
import json
import sys
from collections import defaultdict
from pathlib import Path
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "server"))
from dock import analyze


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("scores", type=Path)
    parser.add_argument("poses", type=Path)
    args = parser.parse_args()

    with args.scores.open(encoding="utf-8-sig", newline="") as handle:
        scores = {int(row["ID"]): float(row["Best_Affinity_kcal_mol"]) for row in csv.DictReader(handle)}
    receptor = (ROOT / "server/data/TNIK_6RA7_rigid.pdbqt").read_text()
    shards = defaultdict(dict)
    mismatches = 0
    invalid = []
    with ZipFile(args.poses) as archive:
        for identifier, score in sorted(scores.items()):
            name = f"06_docking/virtual_screen/poses/drug_{identifier}_out.pdbqt"
            try:
                result = analyze(archive.read(name).decode("ascii"), receptor)
            except (KeyError, ValueError, StopIteration, AttributeError) as error:
                invalid.append((identifier, str(error)))
                continue
            mismatches += abs(result["score"] - score) > 0.001
            shards[identifier % 64][identifier] = {
                field: result[field] for field in ("score", "atoms", "bonds", "pocket")
            }

    output = ROOT / "public/assets/archive-poses"
    output.mkdir(parents=True, exist_ok=True)
    for shard, records in sorted(shards.items()):
        (output / f"{shard}.json").write_text(json.dumps(records, separators=(",", ":")), encoding="utf-8")
    print(f"Imported {len(scores) - len(invalid)} of {len(scores)} archived poses in {len(shards)} files.")
    print(f"Pose header score differs from the summary CSV for {mismatches} imported entries.")
    if invalid:
        print(f"Unable to build viewer data: {invalid}")


if __name__ == "__main__":
    main()
