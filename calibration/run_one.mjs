// run_one.mjs — run the simulation for one setting of the dials, with several
// random seeds, and print the averaged 2018 summaries as JSON. Used by the
// notebooks to check a neural network's answer against the real model.
//
//   node calibration/run_one.mjs '{"subsistence":3,"urbanMult":1.2}' 5
//   node calibration/run_one.mjs '{...}' 5 ROLAND_2026_FIXED     (a preset from sim.js underneath)
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { runAndSummarise } from "./summaries.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const sim = await import(pathToFileURL(path.join(ROOT, "public/js/sim.js")));
const Simulation = sim.Simulation;
const data = JSON.parse(fs.readFileSync(path.join(ROOT, "public/data/midas.json"), "utf8"));
const preset = process.argv[4] ? sim[process.argv[4]] : {};
if (!preset) throw new Error("no preset called " + process.argv[4] + " in sim.js");
const params = { ...preset, ...JSON.parse(process.argv[2] || "{}") };
const seeds = +(process.argv[3] || 3);

const outs = [];
for (let k = 0; k < seeds; k++) outs.push(runAndSummarise(Simulation, data, params, 777 + k));
const mean = Object.fromEntries(Object.keys(outs[0]).map((key) => [key, outs.reduce((s, o) => s + o[key], 0) / outs.length]));
console.log(JSON.stringify({ params, seeds, mean, runs: outs }));
