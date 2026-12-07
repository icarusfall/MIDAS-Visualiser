# Calibration with neural networks

A learning project: calibrate the visualiser's simulation (`public/js/sim.js`) against real 2018 figures for Madagascar, first the traditional way and then with neural networks.

| Step | File | What it does |
|---|---|---|
| 1 | `generate_runs.mjs` | Runs the simulation 1985–2018 thousands of times with random dial settings, on all CPU cores |
| 1 | `01_explore_runs.ipynb` | Looks at what the dials do, how much is luck, and tries "keep the best 5%" |
| 2 | `02_emulator.ipynb` | A neural-network **emulator** (dials → outcomes), checked against the luck ceiling, then searched for the best fit and verified with the real model (`run_one.mjs`). Saves `emulator.pt` and `calibrated_settings.json` |
| 3 | `03_hidden_truth.ipynb` | Which dials matter at all (sensitivity), then a **hidden-truth test**: 40 settings we chose ourselves (`data/truths.csv`), run through the real model, then recovered from their results. Also asks what migration data would add, and shows the real census can't be fitted. Saves `hidden_truth_summary.json` and `data/truth_recovery.csv` |
| 4 | `04_backwards_network.ipynb` | A network that works **backwards** (neural posterior estimation): 23 observed numbers → a cloud of plausible dials, as a mixture of 8 bell-shaped blobs. Trained on 300,000 emulator runs with real-run scatter added, checked for honest error bars, marked against part 3's hidden truths, and applied to the real census. Saves `backward.pt` and `backward_summary.json` |

## Headline result

**Two dials do almost all the work.** Cost of living (`subsistence`) causes 99% of the variation in food insecurity, and the town wage premium (`urbanMult`) 82–91% of the variation in town jobs. Drought strength adds about a tenth to town jobs. **Moving cost, money sent home (`shareFraction`) and how often people reconsider (`decisionRate`) each cause under 2% of the variation** in anything we can compare with real data, so the data can't set them, and the hidden-truth test confirms it.

## On the website

`public/calibration/` is a write-up of these results at `/calibration` on the visualiser site, with the emulator running live in the browser. After re-running the notebooks, refresh its data with:

```bash
python -I calibration/export_for_web.py      # -> public/calibration/data.json
```

## Targets

`targets.json` holds the real-world numbers, copied from Roland's `Calibration Testing/buildNextRound.m`:
- urban share in each of the 22 regions (2018 census)
- food insecurity among farming households (Harvey et al. 2014)

The census migration tables MIDAS also calibrates against are not public, so they aren't used here.

## Making the data

```bash
node calibration/generate_runs.mjs --noise     # 40 settings x 10 seeds -> data/noise.csv  (~4 min)
node calibration/generate_runs.mjs --n 4000    # 4,000 random settings -> data/runs.csv   (~50 min on 11 cores)
node calibration/generate_runs.mjs --n 40 --seed 333 --seedbase 90000 --out calibration/data/truths.csv   # part 3's hidden truths (~20 s)
```

Each finished run is appended to the CSV straight away. If you stop the script and start it again, it skips runs that are already done.

## Running the notebooks

Open a `.ipynb` file in VS Code, pick the Python 3.10 kernel when asked, and press **Shift+Enter** to run each cell in turn. They need `numpy`, `pandas`, `matplotlib` and (from step 2) `torch`, which are already installed on this machine.
