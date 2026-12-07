// generate_runs.mjs — step 1 of the calibration: make training data.
//
// Runs the browser simulation (public/js/sim.js) many times, 1985 to 2018,
// each time with different settings for the model's unknown "dials", and
// records what each run produced in 2018. A neural network later learns the
// link between dials and outcomes from this table.
//
// Usage (from the repo root):
//   node calibration/generate_runs.mjs                       5,000 runs -> calibration/data/runs.csv
//   node calibration/generate_runs.mjs --n 200 --out calibration/data/test.csv
//   node calibration/generate_runs.mjs --noise               40 settings x 10 seeds -> noise.csv
//
// Runs in parallel on all but one CPU core, and appends each finished run to
// the CSV straight away, so a half-finished batch is still usable.

import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";
import { fileURLToPath, pathToFileURL } from "node:url";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..");

// The dials we calibrate, and the range each is drawn from. Ranges follow
// Roland's calibration ranges (runMIDASExperiment_parallel.m) where the dial
// exists there; the others are this re-implementation's own.
export const DIALS = {
  droughtScale: [0.05, 0.40],   // MIDAS droughtScaleFactor: 0.05-0.40
  subsistence:  [0.3, 6.0],     // MIDAS subsistence_costs: 0.1-10 (per quarter)
  urbanMult:    [0.5, 2.0],     // MIDAS urbanIncomeMultiplier: 0.5-1.5 (widened)
  movingCost:   [0, 200],       // cost of a long move (MIDAS movingCostPerMile: 0-5000, different units)
  shareFraction:[0.01, 0.6],    // MIDAS incomeShareFractionMean: 0.01-0.6
  decisionRate: [0.02, 0.30],   // chance per quarter an adult reconsiders
};
const LAST_YEAR = 2018;          // the census year we compare against
const FI_YEARS = [2010, 2018];   // average food insecurity over these years

// ------------------------------------------------------------------ worker
if (!isMainThread) {
  const { Simulation } = await import(pathToFileURL(path.join(ROOT, "public/js/sim.js")));
  const data = JSON.parse(fs.readFileSync(path.join(ROOT, "public/data/midas.json"), "utf8"));
  const names = data.regions.map((r) => r.name);
  parentPort.on("message", (job) => {
    if (job === "stop") process.exit(0);
    const t0 = Date.now();
    const sim = new Simulation(data, { ...job.params, seed: job.seed, agentsStart: workerData.agents, scenario: "SSP2" });
    while (sim.year <= LAST_YEAR) sim.step();
    const snap = sim.liveSnapshot();
    const out = {};
    // 1. share of adults with a town job, by region (the 2018 census target)
    names.forEach((n, r) => { out["urban_" + n] = snap.adults[r] ? snap.town[r] / snap.adults[r] : 0; });
    const adults = snap.adults.reduce((a, b) => a + b, 0);
    out.urban_national = snap.town.reduce((a, b) => a + b, 0) / adults;
    // 2. food insecurity among farming households, averaged over 2010-2018
    const yrs = sim.history.filter((h) => h.year >= FI_YEARS[0] && h.year <= FI_YEARS[1]);
    out.fi_ag = yrs.reduce((s, h) => s + h.fiAg.reduce((a, b) => a + b, 0) / Math.max(1, h.nAg.reduce((a, b) => a + b, 0)), 0) / yrs.length;
    // 3. other things worth watching (no real target for these)
    out.move_rate = yrs.reduce((s, h) => s + h.moves / h.pop.reduce((a, b) => a + b, 0), 0) / yrs.length;
    out.trapped_share = yrs.reduce((s, h) => s + h.trapped / Math.max(1, h.adults), 0) / yrs.length;
    out.capital_pop_share = snap.pop[0] / snap.pop.reduce((a, b) => a + b, 0);
    out.mean_wealth = yrs.at(-1).meanWealth;
    parentPort.postMessage({ id: job.id, seed: job.seed, params: job.params, out, ms: Date.now() - t0 });
  });
}

// ------------------------------------------------------------------ main
if (isMainThread) {
  const args = process.argv.slice(2);
  const opt = (k, d) => { const i = args.indexOf("--" + k); return i >= 0 ? args[i + 1] : d; };
  const noise = args.includes("--noise");
  const n = +opt("n", 5000);
  const agents = +opt("agents", 2500);
  const workers = +opt("workers", Math.max(1, os.cpus().length - 1));
  const outFile = path.resolve(ROOT, opt("out", noise ? "calibration/data/noise.csv" : "calibration/data/runs.csv"));
  const masterSeed = +opt("seed", 2018);

  // small seeded random number generator, so the batch is reproducible
  let s = masterSeed >>> 0;
  const rand = () => { s = (s + 0x6D2B79F5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

  // Latin hypercube sampling: split each dial's range into n equal slices and
  // use every slice exactly once, shuffled. Covers the space more evenly than
  // plain random draws, which matters when each run is expensive.
  function latinHypercube(count) {
    const keys = Object.keys(DIALS);
    const cols = keys.map(() => {
      const idx = [...Array(count).keys()];
      for (let i = count - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [idx[i], idx[j]] = [idx[j], idx[i]]; }
      return idx.map((k) => (k + rand()) / count);
    });
    return [...Array(count).keys()].map((i) => Object.fromEntries(keys.map((k, c) => {
      const [lo, hi] = DIALS[k];
      return [k, +(lo + cols[c][i] * (hi - lo)).toFixed(4)];
    })));
  }

  const jobs = [];
  if (noise) {
    // the same settings run with 10 different random seeds: shows how much
    // of a run's outcome is luck rather than settings
    const sets = latinHypercube(+opt("sets", 40));
    sets.forEach((p, k) => { for (let r = 0; r < +opt("seeds", 10); r++) jobs.push({ id: jobs.length, set: k, params: p, seed: 1000 + k * 100 + r }); });
  } else {
    latinHypercube(n).forEach((p, i) => jobs.push({ id: i, params: p, seed: 10000 + i }));
  }

  // resume: skip runs already in the output file
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  const done = new Set();
  let header = null;
  if (fs.existsSync(outFile)) {
    const lines = fs.readFileSync(outFile, "utf8").trim().split("\n");
    header = lines[0];
    for (const l of lines.slice(1)) done.add(+l.split(",")[0]);
  }
  const todo = jobs.filter((j) => !done.has(j.id));
  console.log(`${jobs.length} runs planned, ${done.size} already done, ${todo.length} to go, on ${workers} workers (${agents} agents each).`);
  if (!todo.length) process.exit(0);

  const stream = fs.createWriteStream(outFile, { flags: "a" });
  let finished = 0, next = 0, totalMs = 0;
  const started = Date.now();
  const pool = [...Array(Math.min(workers, todo.length))].map(() => new Worker(fileURLToPath(import.meta.url), { workerData: { agents } }));

  const write = (msg) => {
    const job = jobs[msg.id];
    const cols = { run_id: msg.id, ...(noise ? { set: job.set } : {}), seed: msg.seed,
      ...Object.fromEntries(Object.entries(msg.params).map(([k, v]) => ["p_" + k, v])),
      ...Object.fromEntries(Object.entries(msg.out).map(([k, v]) => ["s_" + k, +v.toFixed(5)])), ms: msg.ms };
    if (!header) { header = Object.keys(cols).map((k) => (/[,"' ]/.test(k) ? `"${k}"` : k)).join(","); stream.write(header + "\n"); }
    stream.write(Object.values(cols).join(",") + "\n");
  };

  pool.forEach((w) => {
    const feed = () => { if (next < todo.length) w.postMessage(todo[next++]); else w.postMessage("stop"); };
    w.on("message", (msg) => {
      write(msg); finished++; totalMs += msg.ms;
      if (finished % 50 === 0 || finished === todo.length) {
        const el = (Date.now() - started) / 1000, rate = finished / el;
        console.log(`${finished}/${todo.length} runs  |  ${el.toFixed(0)}s elapsed  |  ~${((todo.length - finished) / rate / 60).toFixed(1)} min left  |  ${(totalMs / finished / 1000).toFixed(2)}s per run per core`);
      }
      feed();
    });
    w.on("error", (e) => console.error("worker error:", e));
    feed();
  });
  let alive = pool.length;
  pool.forEach((w) => w.on("exit", () => { if (--alive === 0) { stream.end(); console.log("Done ->", path.relative(ROOT, outFile)); } }));
}
