# TNIK Insight

An online research workspace for looking up compounds, screening them against TNIK and comparing computational evidence.

## Run the demo offline

Open the standalone HTML file delivered alongside this source folder in a browser. It includes the four project profiles, the evidence matrix, candidate comparison, and all local artwork. Select **Print / Save as PDF** on a profile or comparison, then select your browser's **Save as PDF** destination.

## Run with live lookup

On the original Windows workspace, open `Start-TNIK-Insight.cmd`, then visit http://127.0.0.1:4173. Keep the server window open. The site queries PubChem online. Search for a drug, select the compound record, and choose **Run TNIK docking** or **Add to comparison**. Use **Print / Save as PDF** on a profile or comparison. When docking finishes, drag the pose or use the arrow keys to rotate it.

On another machine, use Node.js 20 or later, Python 3.12 with `server/requirements.txt` installed, and the AutoDock Vina 1.2.7 executable. Set `TNIK_PYTHON` and `TNIK_VINA` to their executable paths, then run `npm start`. The prepared 6RA7 receptor is included. The server can run on a host that supports native processes. Set `TNIK_HOST` and `PORT` as needed. An internet connection is required for PubChem. For a public deployment, put the compute server behind HTTPS with access and request controls. In-progress jobs use memory. Completed runs are saved to `server/.docking-cache` (overridable with `TNIK_DOCKING_CACHE`) and can be reopened after a restart if the compound identity and docking protocol match.

Run `npm test` to check API behavior and project data. Run `npm run build` to build the lookup-only Sites Worker at `dist/server/index.js`. To regenerate the offline demo, run `node tools/build.mjs ../TNIK-Insight-Offline.html`. The Windows or Node compute server is required for live docking.

## Data and model scope

The website includes the supplied structural results, redocking summary, model evaluation, selected PLIP annotations, and analogue screening totals. The archived screen links 1,358 Vina scores to InChIKeys by joining the project's screening table and valid structures table on e-Drug3D ID. Live docking is a separate calculation using the chosen PubChem structure. It provides Vina pose scores and geometric contacts. The website does not run model inference or molecular dynamics.

Candidate depictions were rendered offline by RDKit from the PubChem-derived SMILES after confirming the reported molecular formula and InChIKey. PubChem is the source of chemical identifiers and computed descriptors. See **TNIK & IPF Research** for the structure record, publications, and source links.

The lung art in `public/assets/lung-hero.webp` was generated with the built-in image tool as a conceptual illustration. The brief was a bright, mint clinical editorial illustration of a translucent pair of adult lungs with fine teal bronchial branching and subtle cloudy texture near one lung base, on a near-white mint background without labels.
