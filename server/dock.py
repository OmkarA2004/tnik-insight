
"""Prepare a selected PubChem structure and run the TNIK 6RA7 protocol."""
import json
import subprocess
import sys
from pathlib import Path
from tempfile import TemporaryDirectory

import numpy as np
from meeko import MoleculePreparation, PDBQTWriterLegacy
from rdkit import Chem
from rdkit.Chem import AllChem


# Presentation-friendly Vina settings
EXHAUSTIVENESS = 4
CPU_THREADS = 8
NUM_MODES = 3
VINA_TIMEOUT = 100


def coordinates(line):
    return [float(line[start:start + 8]) for start in (30, 38, 46)]


def heavy_atoms(lines):
    return [line for line in lines if line.startswith(("ATOM  ", "HETATM"))
            and line.split()[-1] not in {"H", "HD", "HS"}]


def analyze(pdbqt, receptor):
    first_pose = pdbqt.split("ENDMDL", 1)[0].splitlines()
    ligand_rows = heavy_atoms(first_pose)
    ligand_xyz = np.array([coordinates(line) for line in ligand_rows])
    protein_rows = heavy_atoms(receptor.splitlines())
    protein_xyz = np.array([coordinates(line) for line in protein_rows])

    distances = np.sqrt(
        np.sum((protein_xyz[:, None, :] - ligand_xyz[None, :, :]) ** 2, axis=2)
    )
    closest = distances.min(axis=1)
    residues = {}
    pocket = []

    for line, xyz, distance in zip(protein_rows, protein_xyz, closest):
        if distance > 4:
            continue
        residue = f"{line[17:20].strip()} {line[21:27].strip()}"
        residues[residue] = min(
            residues.get(residue, float("inf")), float(distance)
        )
        pocket.append(xyz.tolist())

    smiles = next(
        line[14:] for line in first_pose
        if line.startswith("REMARK SMILES ")
        and not line.startswith("REMARK SMILES IDX")
    )
    parser = Chem.SmilesParserParams()
    parser.removeHs = False
    ligand = Chem.MolFromSmiles(smiles, parser)

    serials = {}
    for line in first_pose:
        if line.startswith("REMARK SMILES IDX "):
            fields = list(map(int, line.split()[3:]))
            serials.update(zip(fields[::2], fields[1::2]))

    points = {
        int(line[6:11]): xyz.tolist()
        for line, xyz in zip(ligand_rows, ligand_xyz)
    }

    atoms = []
    viewer_indices = {}
    for atom in ligand.GetAtoms():
        index = atom.GetIdx()
        if atom.GetAtomicNum() == 1:
            continue
        viewer_indices[index] = len(atoms)
        atoms.append({
            "xyz": points[serials[index + 1]],
            "element": atom.GetSymbol()
        })

    bonds = [
        [viewer_indices[a], viewer_indices[b]]
        for bond in ligand.GetBonds()
        for a, b in [(bond.GetBeginAtomIdx(), bond.GetEndAtomIdx())]
        if a in viewer_indices and b in viewer_indices
    ]

    scores = [
        float(line.split()[3])
        for line in pdbqt.splitlines()
        if line.startswith("REMARK VINA RESULT:")
    ]

    return dict(
        score=scores[0],
        scores=scores,
        atoms=atoms,
        bonds=bonds,
        pocket=pocket,
        residues=sorted(residues.items(), key=lambda pair: pair[1]),
        closest=float(closest.min()),
        pdbqt=pdbqt
    )


def run():
    vina, receptor = sys.argv[1:]
    data = json.load(sys.stdin)

    molecule = Chem.MolFromSmiles(data["smiles"])
    if molecule is None or Chem.MolToInchiKey(molecule) != data["inchiKey"]:
        raise ValueError(
            "The prepared structure must match the selected PubChem record."
        )

    if len(Chem.GetMolFrags(molecule)) != 1 or molecule.GetNumHeavyAtoms() > 80:
        raise ValueError(
            "Docking supports single molecules with at most 80 heavy atoms."
        )

    if any(
        atom.GetAtomicNum() not in {
            1, 5, 6, 7, 8, 9, 14, 15, 16, 17, 35, 53
        }
        for atom in molecule.GetAtoms()
    ):
        raise ValueError(
            "This molecule contains an element outside the supported docking set."
        )

    molecule = Chem.AddHs(molecule)
    parameters = AllChem.ETKDGv3()
    parameters.randomSeed = 42
    parameters.timeout = 20

    if AllChem.EmbedMolecule(molecule, parameters) != 0:
        raise ValueError("3D conformer generation failed.")

    if AllChem.MMFFHasAllMoleculeParams(molecule):
        status = AllChem.MMFFOptimizeMolecule(molecule, maxIters=1000)
        force_field = "MMFF"
    elif AllChem.UFFHasAllMoleculeParams(molecule):
        status = AllChem.UFFOptimizeMolecule(molecule, maxIters=1000)
        force_field = "UFF"
    else:
        raise ValueError("The ligand is missing force field parameters.")

    if status != 0:
        raise ValueError("The geometry optimizer did not converge.")

    setup, = MoleculePreparation().prepare(molecule)
    ligand, success, _ = PDBQTWriterLegacy.write_string(setup)

    if not success:
        raise ValueError("Meeko could not prepare this molecule for docking.")

    with TemporaryDirectory(prefix="tnik-dock-") as directory:
        input_path = Path(directory) / "ligand.pdbqt"
        output_path = Path(directory) / "pose.pdbqt"
        input_path.write_text(ligand, encoding="ascii")

        vina_command = [
            vina,
            "--receptor", receptor,
            "--ligand", str(input_path),
            "--scoring", "vina",
            "--center_x", "10.794",
            "--center_y", "10.872",
            "--center_z", "6.540",
            "--size_x", "22",
            "--size_y", "22",
            "--size_z", "22",
            "--exhaustiveness", str(EXHAUSTIVENESS),
            "--seed", "42",
            "--cpu", str(CPU_THREADS),
            "--num_modes", str(NUM_MODES),
            "--out", str(output_path)
        ]

        completed = subprocess.run(
            vina_command,
            capture_output=True,
            text=True,
            timeout=VINA_TIMEOUT,
            check=True
        )

        version = completed.stdout.splitlines()[0]
        result = analyze(
            output_path.read_text(),
            Path(receptor).read_text()
        )

        return dict(
            result,
            engine=version,
            forceField=force_field,
            compound=data
        )


if __name__ == "__main__":
    try:
        print(json.dumps(run(), allow_nan=False))

    except subprocess.TimeoutExpired:
        print(json.dumps({
            "message": (
                "Quick presentation docking exceeded 100 seconds. "
                "Use the saved docking result or try another compound."
            )
        }))
        sys.exit(2)

    except ValueError as error:
        print(json.dumps({"message": str(error)}))
        sys.exit(2)
