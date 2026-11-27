import {execFile} from "node:child_process";
import {createHash, randomUUID} from "node:crypto";
import {mkdirSync, readFileSync, renameSync, writeFileSync} from "node:fs";
import {fileURLToPath} from "node:url";
import {resolve} from "node:path";
import {externalCompound} from "../public/api.js";

const script = fileURLToPath(new URL("./dock.py", import.meta.url));
const expiresAfter = 2 * 60 * 60 * 1000;
const jobs = new Map();
const queue = [];
let busy = false;
let lastConfiguration;

function configuration() {
  const {TNIK_PYTHON: python, TNIK_VINA: vina, TNIK_RECEPTOR: receptor} = process.env;
  if (!python || !vina) return null;
  const bundled = fileURLToPath(new URL("./data/TNIK_6RA7_rigid.pdbqt", import.meta.url));
  const receptorFile = receptor ? resolve(receptor) : bundled;
  const key = JSON.stringify([python, vina, receptorFile, process.env.TNIK_DOCKING_CACHE]);
  if (lastConfiguration?.key !== key) {
    let cacheDir;
    try {
      const protocol = createHash("sha256");
      for (const file of [script, receptorFile, vina]) protocol.update(readFileSync(file));
      const path = process.env.TNIK_DOCKING_CACHE || fileURLToPath(new URL("./.docking-cache", import.meta.url));
      cacheDir = resolve(path, protocol.digest("hex"));
    } catch {}
    lastConfiguration = {key, python, vina, receptor: receptorFile, cacheDir};
  }
  return lastConfiguration;
}

function savedDocking(config, cid, identity) {
  if (!config.cacheDir || !identity) return null;
  try {
    const job = JSON.parse(readFileSync(resolve(config.cacheDir, cid + ".json"), "utf8"));
    return job.cid === cid && job.status === "completed" && job.result?.compound?.inchiKey === identity
      && Number.isFinite(job.result.score) && job.result.atoms?.length ? {...job, reused: true} : null;
  } catch { return null; }
}

function saveDocking(config, job) {
  if (!config.cacheDir) return;
  try {
    mkdirSync(config.cacheDir, {recursive:true});
    const temp = resolve(config.cacheDir, randomUUID() + ".tmp");
    writeFileSync(temp, JSON.stringify(job), {flag:"wx"});
    renameSync(temp, resolve(config.cacheDir, job.cid + ".json"));
  } catch (error) {
    console.warn("Could not save completed docking result:", error.code || error.message);
  }
}

function runDocking(config, compound) {
  return new Promise((resolve, reject) => {
    const child = execFile(config.python, [script, config.vina, config.receptor], {
      windowsHide: true, timeout: 650_000, maxBuffer: 2_000_000,
    }, (error, stdout, stderr) => {
      if (error) {
        if (error.code === 2) {
          try { reject(new Error(JSON.parse(stdout).message)); return; } catch {}
        }
        console.error("TNIK docking worker:", stderr.trim() || error.message);
        reject(new Error("Docking could not finish for this structure. Try again or choose a different compound."));
        return;
      }
      try { resolve(JSON.parse(stdout)); } catch (parseError) { reject(parseError); }
    });
    child.stdin.on("error", () => {});
    child.stdin.end(JSON.stringify(compound));
  });
}

async function processQueue() {
  if (busy || !queue.length) return;
  busy = true;
  const {job, fetcher, config} = queue.shift();
  job.status = "running";
  job.startedAt = Date.now();
  job.stage = "lookup";
  try {
    const {compound} = await externalCompound(job.cid, "cid", fetcher);
    const {cid, name, smiles, inchiKey} = compound;
    if (String(cid) !== job.cid || !smiles || !inchiKey) throw new Error("PubChem did not return a usable structure for this CID.");
    const previous = savedDocking(config, job.cid, inchiKey);
    if (previous?.result.compound.smiles === smiles) {
      job.result = previous.result;
      job.reused = true;
    } else {
      job.stage = "docking";
      job.result = await runDocking(config, {cid, name, smiles, inchiKey});
    }
    job.status = "completed";
  } catch (error) {
    job.status = "failed";
    job.message = error.message;
  } finally {
    job.finishedAt = Date.now();
    if (job.status === "completed" && !job.reused) saveDocking(config, job);
    busy = false;
    void processQueue();
  }
}

const json = (body, status = 200) => Response.json(body, {
  status, headers: {"Cache-Control": "no-store", "X-Content-Type-Options": "nosniff"},
});

export function dockingResponse(request, fetcher) {
  const {pathname, searchParams} = new URL(request.url);
  if (pathname !== "/api/docking") return null;
  const config = configuration();
  if (!config) return json({message: "Live docking is unavailable on this server."}, 503);
  if (!["GET", "POST"].includes(request.method)) return json({message: "Use GET or POST."}, 405);
  if (request.method === "POST" && request.headers.get("Sec-Fetch-Site") === "cross-site") return json({message: "Start docking from this website."}, 403);
  const cid = searchParams.get("cid");
  if (!/^[1-9]\d{0,11}$/.test(cid || "")) return json({message: "Choose a valid PubChem CID."}, 400);
  for (const [id, job] of jobs) {
    if (job.finishedAt && Date.now() - job.finishedAt > expiresAfter) jobs.delete(id);
  }
  let job = jobs.get(cid);
  const inchiKey = searchParams.get("inchiKey");
  if (request.method === "GET") {
    job ||= savedDocking(config, cid, inchiKey);
    return job ? json(job) : json({message: "No docking job for this compound."}, 404);
  }
  if (job && job.status !== "failed") return json(job, job.status === "completed" ? 200 : 202);
  if (queue.length >= 3) return json({message: "The docking queue is full. Try again after a job finishes."}, 429);
  if (jobs.size >= 32) {
    const oldest = [...jobs].find(([, item]) => item.finishedAt);
    if (oldest) jobs.delete(oldest[0]);
  }
  job = {cid, status: "queued"};
  jobs.set(cid, job);
  queue.push({job, config, fetcher});
  void processQueue();
  return json(job, 202);
}
