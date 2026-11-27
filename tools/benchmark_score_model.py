"""Measure how well structure-only models reproduce archived Vina scores."""
import argparse
import csv
import json
from pathlib import Path

import numpy as np
from rdkit import Chem, DataStructs, RDLogger
from rdkit.Chem import Descriptors, rdFingerprintGenerator, rdMolDescriptors
from rdkit.Chem.Scaffolds import MurckoScaffold
from scipy.stats import spearmanr
from sklearn.dummy import DummyRegressor
from sklearn.ensemble import ExtraTreesRegressor, HistGradientBoostingRegressor
from sklearn.metrics import mean_absolute_error, r2_score
from sklearn.model_selection import GroupKFold
from threadpoolctl import threadpool_limits


def read_csv(path):
    with path.open(encoding="utf-8-sig", newline="") as handle:
        return list(csv.DictReader(handle))


def summarize(actual, predicted):
    error = np.abs(actual - predicted)
    rank = spearmanr(actual, predicted).statistic
    return {
        "mae_kcal_mol": float(mean_absolute_error(actual, predicted)),
        "rmse_kcal_mol": float(np.sqrt(np.mean(error ** 2))),
        "median_error_kcal_mol": float(np.median(error)),
        "within_1_kcal_mol_pct": float(np.mean(error <= 1) * 100),
        "within_2_kcal_mol_pct": float(np.mean(error <= 2) * 100),
        "r2": float(r2_score(actual, predicted)),
        "spearman_rho": float(rank) if np.isfinite(rank) else None,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("structures", type=Path)
    parser.add_argument("scores", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()

    RDLogger.DisableLog("rdApp.warning")
    descriptors = [
        Descriptors.MolWt, Descriptors.HeavyAtomCount, Descriptors.MolLogP,
        rdMolDescriptors.CalcTPSA, rdMolDescriptors.CalcNumHBA,
        rdMolDescriptors.CalcNumHBD, rdMolDescriptors.CalcNumRotatableBonds,
        rdMolDescriptors.CalcNumRings, rdMolDescriptors.CalcNumAromaticRings,
        rdMolDescriptors.CalcFractionCSP3, Chem.GetFormalCharge,
    ]
    structures = {row["ID"]: row["SMILES"] for row in read_csv(args.structures)}
    generator = rdFingerprintGenerator.GetMorganGenerator(radius=2, fpSize=1024)
    identities, families, fingerprints, values, properties = [], [], [], [], []
    scoring_rows = read_csv(args.scores)
    for row in scoring_rows:
        identifier = row["ID"]
        molecule = Chem.MolFromSmiles(structures[identifier])
        if molecule is None or not molecule.GetNumAtoms():
            raise ValueError(f"Invalid structure for e-Drug3D ID {identifier}")
        scaffold = MurckoScaffold.GetScaffoldForMol(molecule)
        try:
            generic = MurckoScaffold.MakeScaffoldGeneric(scaffold)
        except ValueError:
            # Some hypervalent centers cannot be converted to carbon.
            generic = scaffold
        families.append(Chem.MolToSmiles(generic) or "acyclic")
        identities.append(identifier)
        fingerprints.append(generator.GetFingerprint(molecule))
        values.append(float(row["Best_Affinity_kcal_mol"]))
        properties.append([float(calc(molecule)) for calc in descriptors])

    descriptors_matrix = np.asarray(properties)
    features = np.column_stack((descriptors_matrix, [list(fp) for fp in fingerprints]))
    actual = np.asarray(values)
    estimators = {
        "training_median": (DummyRegressor(strategy="median"), descriptors_matrix),
        "descriptors_only": (HistGradientBoostingRegressor(max_iter=140, l2_regularization=1, random_state=42), descriptors_matrix),
        "fingerprints_plus_descriptors": (ExtraTreesRegressor(n_estimators=160, min_samples_leaf=2, max_features=0.45,
                                                           n_jobs=4, random_state=42), features),
    }
    splitter = GroupKFold(n_splits=5)
    predictions = {name: np.empty(actual.size) for name in estimators}
    nearest = np.empty(actual.size)
    with threadpool_limits(limits=4):
        for fold, (train, test) in enumerate(splitter.split(features, actual, families), 1):
            train_fp = [fingerprints[index] for index in train]
            for index in test:
                nearest[index] = max(DataStructs.BulkTanimotoSimilarity(fingerprints[index], train_fp))
            for name, (estimator, matrix) in estimators.items():
                estimator.fit(matrix[train], actual[train])
                predictions[name][test] = estimator.predict(matrix[test])
            print(f"Completed fold {fold}: {len(train)} train, {len(test)} unseen scaffold holdout", flush=True)

    showcase = {"Tepotinib": "2015", "Ponatinib": "1593", "Entrectinib": "1969", "Nilotinib": "1310"}
    examples = {}
    for name, identifier in showcase.items():
        index = identities.index(identifier)
        examples[name] = {
            "archived_screen_kcal_mol": values[index],
            "predicted_kcal_mol": {key: float(items[index]) for key, items in predictions.items()},
            "closest_training_tanimoto": float(nearest[index]),
        }
    out = {
        "records": len(identities), "scaffold_groups": len(set(families)), "folds": 5,
        "split": "Five-fold GroupKFold on generic Bemis–Murcko scaffolds; exact scaffold for hypervalent structures; all acyclic molecules grouped together",
        "scores": {name: summarize(actual, items) for name, items in predictions.items()},
        "examples": examples,
    }
    args.output.write_text(json.dumps(out, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(out, indent=2))


if __name__ == "__main__":
    main()
