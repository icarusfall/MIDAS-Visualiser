import sys
import nbformat as nbf

nb = nbf.v4.new_notebook()
C = []
md = lambda s: C.append(nbf.v4.new_markdown_cell(s.strip()))
code = lambda s: C.append(nbf.v4.new_code_cell(s.strip()))

md(r"""
# Calibration, part 1: exploring the training runs

**The problem.** The MIDAS model has dials whose right settings nobody knows: how hard drought hits harvests, what it costs to feed a household, how town wages compare with farm income, and so on. *Calibrating* means finding the settings that make the model reproduce the real world.

**The plan for this series:**

1. **This notebook:** look at 4,000 runs of the model, each with different dial settings, and get a feel for what the dials do. We'll also try the simple method Roland's team uses: keep the runs that best match reality.
2. **Next:** train a neural network to *imitate* the model (an "emulator"), then use it to search for the best settings far faster than running the model.
3. **Then:** a test where we hide the "true" settings and see whether the network can find them.
4. **Finally:** a network that works backwards, from the real-world numbers to the settings, with error bars.

**How to use this notebook:** click a grey code cell and press **Shift+Enter** to run it and move to the next one. Run them in order from the top. You can change numbers and re-run a cell; nothing here can break the model.

The runs were made by `calibration/generate_runs.mjs`, which runs the visualiser's simulation from 1985 to 2018 on all your CPU cores.
""")

code(r"""
import json
import numpy as np
import pandas as pd
import matplotlib.pyplot as plt

plt.rcParams.update({"figure.dpi": 110, "axes.spines.top": False, "axes.spines.right": False})

runs = pd.read_csv("data/runs.csv")
targets = json.load(open("targets.json"))
print(f"{len(runs):,} runs, {runs.shape[1]} columns")
runs.head()
""")

md(r"""
## 1. What's in a run

Each row is one complete run of the model from 1985 to 2018. The columns come in two kinds:

* **`p_…` = the dials** (the *inputs*, or *parameters*). These were picked at random for each run, each from a sensible range.
* **`s_…` = what came out** (the *outputs*, or *summary statistics*), measured in 2018 so they can be compared with the 2018 census.

| Dial | Meaning |
|---|---|
| `p_droughtScale` | how much a drought shrinks the harvest |
| `p_subsistence` | what it costs a household to eat each quarter |
| `p_urbanMult` | town wages compared with farm income |
| `p_movingCost` | cost of moving a long way |
| `p_shareFraction` | share of income sent to family and friends |
| `p_decisionRate` | how often people reconsider how they make a living |

The outputs we have real-world figures for are:
* `s_urban_<region>`: share of adults with a town job in each of the 22 regions (the census reports urban share), and
* `s_fi_ag`: share of farming households whose savings fell over the year ("food-insecure"), averaged over 2010–2018.

The dials were spread out using **Latin hypercube sampling**: each dial's range is cut into 4,000 slices and every slice is used exactly once. That covers the space more evenly than plain random picks, which matters when every run costs seconds of computer time.
""")

code(r"""
dials = [c for c in runs.columns if c.startswith("p_")]
regions = list(targets["urban_share_2018"].keys())[1:]   # skip the "_source" note
urban_cols = ["s_urban_" + r for r in regions]

runs[dials].describe().loc[["min", "mean", "max"]].round(3)
""")

md(r"""
## 2. The real world we're aiming for

These are the numbers a well-calibrated model should reproduce. The capital region, **Analamanga** (Antananarivo), and the port regions **Boeny** (Mahajanga) and **Diana** (Antsiranana) are much more urban than the rural highlands and the south.
""")

code(r"""
urban_target = pd.Series({r: targets["urban_share_2018"][r] for r in regions})
fi = targets["food_insecurity"]

ax = urban_target.sort_values().plot.barh(figsize=(7, 6), color="#4d9fd6")
ax.set_xlabel("share of people living in towns, 2018 census")
ax.set_title("Target 1: urban share by region")
plt.show()
print(f"Target 2: farm households food-insecure about {fi['target']:.0%} of the time "
      f"(plausible range {fi['lower']:.0%}-{fi['upper']:.0%})")
""")

md(r"""
## 3. What does each dial do?

Each dot below is one run. The grey dots show how wildly runs vary; the dark line is the *average* outcome for runs with that dial setting. A steep line means the dial matters; a flat line means it barely does. The dashed line is the real-world target.

Look for:
* which dials push the **town-jobs share** up or down,
* which dials drive **food insecurity**,
* how much scatter there is around each line. That scatter comes from the *other* five dials, and from luck.
""")

code(r"""
def dial_effects(outcome, target=None, label=""):
    fig, axes = plt.subplots(2, 3, figsize=(12, 6.5), sharey=True)
    for ax, d in zip(axes.flat, dials):
        ax.scatter(runs[d], runs[outcome], s=3, alpha=0.15, color="grey")
        bins = pd.cut(runs[d], 12)
        m = runs.groupby(bins, observed=True)[outcome].mean()
        ax.plot([b.mid for b in m.index], m.values, color="black", lw=2.5)
        if target is not None:
            ax.axhline(target, color="#d9822b", ls="--", lw=1.5)
        ax.set_xlabel(d.replace("p_", ""))
    axes[0, 0].set_ylabel(label); axes[1, 0].set_ylabel(label)
    fig.suptitle(f"How each dial affects: {label}", y=1.0)
    plt.tight_layout(); plt.show()

dial_effects("s_urban_national", (urban_target * 1).mean(), "share of adults in town jobs (national)")
""")

code(r"""
dial_effects("s_fi_ag", fi["target"], "farm households food-insecure")
""")

md(r"""
**What to notice.** Town wages (`urbanMult`) and the cost of living (`subsistence`) do most of the work. Some dials hardly matter for these outcomes. That's useful to know: a dial that doesn't move anything we can measure **can't be calibrated** from this data, however clever the method. Statisticians call such a dial *not identifiable*.

Dials also **interact**. For example, high living costs might only cause hunger when drought is also severe. A one-dial-at-a-time picture like this can't show that. A neural network can learn it, which is one reason we'll use one.
""")

md(r"""
## 4. How much is luck?

The model is random: who meets whom, who is born, who dies, whether a person reconsiders this quarter. So the *same* settings give *different* answers each time. To measure this, `generate_runs.mjs --noise` ran 40 different settings 10 times each, with different random seeds.
""")

code(r"""
noise = pd.read_csv("data/noise.csv")
g = noise.groupby("set")
spread = pd.DataFrame({
    "mean urban": g["s_urban_national"].mean(), "luck (sd) urban": g["s_urban_national"].std(),
    "mean food-insecure": g["s_fi_ag"].mean(), "luck (sd) food-insecure": g["s_fi_ag"].std(),
})

fig, axes = plt.subplots(1, 2, figsize=(11, 4))
for ax, (m, s, name) in zip(axes, [("mean urban", "luck (sd) urban", "town-jobs share"),
                                   ("mean food-insecure", "luck (sd) food-insecure", "food-insecure share")]):
    ax.errorbar(spread[m], range(len(spread)), xerr=2 * spread[s], fmt="o", ms=3, color="black", ecolor="#d9822b")
    ax.set_xlabel(name); ax.set_yticks([]); ax.set_title(f"{name}: 40 settings, ±2 sd from luck")
plt.tight_layout(); plt.show()

print("Typical spread from luck alone (standard deviation):")
print(f"  national town-jobs share: {spread['luck (sd) urban'].median():.3f}")
print(f"  food-insecure share:      {spread['luck (sd) food-insecure'].median():.3f}")
print(f"  a single small region (Melaky) town-jobs share: {g['s_urban_Melaky'].std().median():.3f}")
""")

md(r"""
**What to notice.** National figures are fairly stable from seed to seed. Small regions are much noisier, because Melaky has only a few dozen simulated adults. This is why a single run can't be trusted to judge a setting, why Roland's team run each setting three times, and why a model that learns the *average* behaviour across thousands of runs (our neural network) is so useful: it irons out the luck.
""")

md(r"""
## 5. Scoring each run against reality

To pick the "best" runs we need one number per run that says how far it is from the real world. We'll use a common choice, the **mean squared error**: for each region, take the gap between the model's town-jobs share and the census, square it (so misses in either direction count, and big misses count extra), and average. Food insecurity gets its own squared gap, added with a weight. The **lower the score, the better the fit.**

The weight is a judgement call: how much do we care about hunger compared with the 22 urban shares? Try changing `FI_WEIGHT` and re-running.
""")

code(r"""
FI_WEIGHT = 1.0

def score(df):
    urban_err = ((df[urban_cols].values - urban_target.values) ** 2).mean(axis=1)
    fi_err = (df["s_fi_ag"].values - fi["target"]) ** 2
    return urban_err + FI_WEIGHT * fi_err

runs["score"] = score(runs)
ax = runs["score"].plot.hist(bins=60, figsize=(7, 3.5), color="grey", log=True)
ax.set_xlabel("score (lower = closer to reality)"); ax.set_title("How well 4,000 runs fit the real world")
plt.show()
runs.sort_values("score")[dials + ["s_urban_national", "s_fi_ag", "score"]].head(8).round(3)
""")

md(r"""
## 6. Roland's method: keep the best 5%

This is essentially what `buildNextRound.m` does: score every run, keep the best 5%, and look at which dial settings they used. If the kept runs bunch up in one part of a dial's range, the data are telling us something about that dial. If they're spread across the whole range, the data say nothing about it.

(In the full method you'd then narrow each dial's range to where the winners are and run another batch. That's the "rounds" in the calibration.)
""")

code(r"""
KEEP = 0.05
best = runs.nsmallest(int(len(runs) * KEEP), "score")

fig, axes = plt.subplots(2, 3, figsize=(12, 6))
for ax, d in zip(axes.flat, dials):
    ax.hist(runs[d], bins=25, color="lightgrey", label="all runs")
    ax.hist(best[d], bins=25, color="#4d9fd6", label=f"best {KEEP:.0%}", weights=np.full(len(best), len(runs) / len(best) / 4))
    ax.set_xlabel(d.replace("p_", "")); ax.set_yticks([])
axes[0, 0].legend(fontsize=8)
fig.suptitle("Where the best-fitting runs' dials sit (blue, rescaled) vs everything tried (grey)")
plt.tight_layout(); plt.show()
""")

md(r"""
Finally, how close does the *best* run get, region by region? If the dots sit on the diagonal, the model reproduces the census.
""")

code(r"""
top = runs.nsmallest(1, "score").iloc[0]
model = top[urban_cols].values.astype(float)

fig, ax = plt.subplots(figsize=(6, 6))
ax.scatter(urban_target.values, model, color="#4d9fd6")
for r, x, y in zip(regions, urban_target.values, model):
    ax.annotate(r, (x, y), fontsize=7, xytext=(3, 2), textcoords="offset points")
lim = max(urban_target.max(), model.max()) * 1.1
ax.plot([0, lim], [0, lim], color="grey", ls="--")
ax.set_xlabel("census 2018: urban share"); ax.set_ylabel("best model run: town-jobs share")
ax.set_title("Best run vs reality, by region")
plt.show()
print("Best run's dials:", {d.replace('p_', ''): round(float(top[d]), 3) for d in dials})
""")

md(r"""
**What to notice.** Even the best run probably can't make Analamanga, Boeny and Diana much more urban than everywhere else. Here's why: in this model (as in MIDAS's input table) a town job pays the same wherever you are. Regions differ only through their crops, droughts and crowding. **No setting of the dials can fix a missing mechanism.** Calibration finds the best version of the model you have; it can't tell you the model is complete. Spotting this kind of gap is one of the most valuable things a calibration exercise does.

### Where next

Scoring 4,000 runs took about an hour of computer time, and we only tried 4,000 points in a 6-dimensional space. In **part 2** we'll train a neural network on these runs so it can predict a run's outcome in a fraction of a millisecond. Then we can search millions of settings and find a better fit than any run we actually made.
""")

nb["cells"] = C
nb["metadata"]["kernelspec"] = {"name": "python3", "display_name": "Python 3", "language": "python"}
nbf.write(nb, sys.argv[1])
print("wrote", sys.argv[1])
