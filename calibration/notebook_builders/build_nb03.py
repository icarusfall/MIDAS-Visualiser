import sys
import nbformat as nbf

nb = nbf.v4.new_notebook()
C = []
md = lambda s: C.append(nbf.v4.new_markdown_cell(s.strip()))
code = lambda s: C.append(nbf.v4.new_code_cell(s.strip()))

md(r"""
# Calibration, part 3: the hidden-truth test

Part 2 found dial settings that fit the census better than any of the 4,000 real runs. But fitting well is not the same as *finding the right answer*. Two worries:

* **Several settings might fit equally well** (we saw a whole line of drought/living-cost combinations giving the same hunger rate). Then "the best setting" is partly an accident of where the search wandered.
* **Some dials might not matter** to what we can observe, so the data can't tell us anything about them, however clever the method.

The standard check is a **hidden-truth test** (also called a *synthetic-data* or *twin* experiment):

1. pick some dial settings ourselves and keep them secret: the **hidden truths**;
2. run the real model with them, once each, and pretend the result is "the census";
3. run our calibration on that fake census, and see whether it gets the hidden settings back.

Because we know the answer, we can mark the method. We did this for 40 hidden truths (`data/truths.csv`, made with `generate_runs.mjs`, about 20 seconds on 11 cores).

**Shift+Enter** runs a cell; cells marked 🔧 are good ones to experiment with.
""")

code(r"""
import json, time
import numpy as np
import pandas as pd
import matplotlib.pyplot as plt
import torch
import torch.nn as nn

plt.rcParams.update({"figure.dpi": 110, "axes.spines.top": False, "axes.spines.right": False})
torch.manual_seed(0); np.random.seed(0)
device = "cuda" if torch.cuda.is_available() else "cpu"
print("using:", torch.cuda.get_device_name(0) if device == "cuda" else "CPU")

runs = pd.read_csv("data/runs.csv")
truths = pd.read_csv("data/truths.csv")
targets = json.load(open("targets.json"))

# reload the part 2 emulator: the network's weights, plus how it scaled things
saved = torch.load("emulator.pt", weights_only=False)
DIALS, OUTPUTS = saved["dials"], saved["outputs"]
dials = list(DIALS)
lo = np.array([DIALS[d][0] for d in dials]); hi = np.array([DIALS[d][1] for d in dials])

class Emulator(nn.Module):                       # same shape as in part 2
    def __init__(self, n_in, n_out, hidden=128, layers=3):
        super().__init__()
        blocks, width = [], n_in
        for _ in range(layers):
            blocks += [nn.Linear(width, hidden), nn.SiLU()]
            width = hidden
        blocks.append(nn.Linear(width, n_out))
        self.net = nn.Sequential(*blocks)
    def forward(self, x):
        return self.net(x)

emu = Emulator(len(dials), len(OUTPUTS), saved["hidden"], saved["layers"]).to(device)
emu.load_state_dict(saved["state_dict"]); emu.eval()
T = lambda a: torch.tensor(np.asarray(a), dtype=torch.float32, device=device)
print(f"emulator loaded: {len(dials)} dials -> {len(OUTPUTS)} outcomes; {len(truths)} hidden truths")
""")

md(r"""
## 0. First: which dials actually matter?

Before testing calibration, a blunt question: **if you turn a dial from one end of its range to the other, do the results change much?** If not, no amount of data can calibrate that dial, and it doesn't need calibrating anyway.

The emulator makes this cheap to measure. For each dial: take 100,000 random settings, re-draw *just that dial* while holding the others fixed, and see how much the outcome moves. Divide by how much the outcome varies over all settings, and you get the dial's **share of the variation** (statisticians call this a *total-effect sensitivity index*, or *Sobol index*). 100% means that dial is the whole story; 0% means it makes no difference.

We also show **luck** on the same scale: how much of the variation is just the random seed (from part 1's noise runs).
""")

code(r"""
noise = pd.read_csv("data/noise.csv")
M = 100_000
A = np.random.rand(M, len(dials)); B = np.random.rand(M, len(dials))
with torch.no_grad():
    yA = (emu(T(A)) * T(saved["y_std"]) + T(saved["y_mean"])).cpu().numpy()
    total_var = runs[OUTPUTS].values.var(0)
    effect = []
    for i in range(len(dials)):
        AB = A.copy(); AB[:, i] = B[:, i]                    # change only dial i
        yAB = (emu(T(AB)) * T(saved["y_std"]) + T(saved["y_mean"])).cpu().numpy()
        effect.append(0.5 * ((yA - yAB) ** 2).mean(0) / total_var)
effect = np.array(effect)                                     # dials x outcomes
luck = noise.groupby("set")[OUTPUTS].var().mean().values / total_var

regional = [OUTPUTS.index("s_urban_" + r) for r in [k for k in targets["urban_share_2018"] if not k.startswith("_")]]
show = {"food insecurity": OUTPUTS.index("s_fi_ag"), "town jobs, national": OUTPUTS.index("s_urban_national")}
sens = pd.DataFrame({name: effect[:, j] for name, j in show.items()}, index=dials)
sens["town jobs, average region"] = effect[:, regional].mean(1)
sens.loc["(luck)"] = [luck[show["food insecurity"]], luck[show["town jobs, national"]], luck[regional].mean()]

ax = sens.clip(0, 1).plot.barh(figsize=(8, 4.5), width=0.8, color=["#d9822b", "#4d9fd6", "#9cc9e8"])
ax.invert_yaxis(); ax.set_xlabel("share of the variation in the outcome caused by this dial")
ax.set_title("How much does each dial move the results?"); plt.tight_layout(); plt.show()
sens.style.format("{:.1%}")
""")

md(r"""
**This is the headline finding of the whole calibration project.** Two dials do nearly all the work:
* **subsistence** (cost of living) drives food insecurity;
* **urbanMult** (how much more town jobs pay) drives how many people work in towns;
* **droughtScale** (drought strength) matters a little, to town jobs rather than hunger: about a tenth of the variation in how many people work in towns.

The other three, **movingCost**, **shareFraction** (how much income migrants send home) and **decisionRate** (how often people reconsider moving), make **almost no difference** to these results, often less difference than luck does. Turn them from one end of their range to the other and the 2018 picture barely changes.

That has three consequences, which the rest of this notebook checks:
1. Calibration **can't** find their true values from this data: there's no signal to find (section 4).
2. Whatever values part 2 reported for them were essentially arbitrary: the search drifted to the edges because nothing pulled it anywhere.
3. It's worth asking whether they matter to anything *else* (like how often people move) before spending effort calibrating them (section 5).
""")

md(r"""
## 1. How close is "close enough"?

When we compare the emulator's prediction to one real run, they never match exactly, for two reasons: **luck** (the run's random seed) and the **emulator's own error**. We need a fair yardstick for both, or we'll reject the right answer for being a bit off.

The test runs from part 2 give us one directly. They were never used in training, so the gap between the emulator and each of those real runs is exactly the kind of gap we'll see at the hidden truth: luck plus emulator error, lumped together.

So for each of the 23 observed numbers we measure a **tolerance band**: how far the emulator can be from a real run, at the right settings, in all but a few rare cases. Then the rule is simple:

> a setting **can't be ruled out** if *every one* of its 23 predicted numbers lands within its band of the observed number.

We widen the bands together until 95% of the unseen test runs pass this rule at their own (correct) settings. So the right answer gets ruled out only 5% of the time.

Why "every number" rather than an average gap? An average lets one number be badly wrong as long as the rest are fine. Food insecurity is one number of 23, so averaging would let it drift a long way.
""")

code(r"""
def emulate_scaled(d01, model, y_mean, y_std):
    # dials scaled 0..1 -> predicted outcomes (as real shares), in batches to spare memory
    out = []
    with torch.no_grad():
        for i in range(0, len(d01), 500_000):
            out.append(model(T(d01[i:i + 500_000])) * T(y_std) + T(y_mean))
    return torch.cat(out)

def split_like_part2(n):
    # the same random split as part 2 (same seed, same first draw), so "test" runs really are unseen
    rng = np.random.RandomState(0); idx = rng.permutation(n)
    return idx[:int(0.70 * n)], idx[int(0.70 * n):int(0.85 * n)], idx[int(0.85 * n):]

tr, va, te = split_like_part2(len(runs))
X_all = (runs[["p_" + d for d in dials]].values - lo) / (hi - lo)
pred_te = emulate_scaled(X_all[te], emu, saved["y_mean"], saved["y_std"]).cpu().numpy()
gap_te = runs[OUTPUTS].values[te] - pred_te
regions = [k for k in targets["urban_share_2018"] if not k.startswith("_")]
MIG_OBS = (["s_move_rate"] + ["s_net_" + r for r in regions]) if "migration_2018" in targets else []   # census migration (v2)
MIG_TARGET = ([targets["migration_2018"]["move_rate"]["target"]] + [targets["migration_2018"]["net_lifetime"][r] for r in regions]) if "migration_2018" in targets else []
OBSERVED = ["s_urban_" + r for r in regions] + (["s_pop_" + r for r in targets["population_share_2018"].get("_use", regions)] if "population_share_2018" in targets else []) + ["s_fi_ag"] + MIG_OBS    # what a census + survey would show us
obs_idx = [OUTPUTS.index(c) for c in OBSERVED]

def tolerance_bands(gaps, cols, want=0.95):
    # widen every outcome's band together (same percentile) until `want` of test runs pass on all of them
    A = np.abs(gaps[:, cols])
    for q in np.linspace(0.95, 0.9999, 400):
        band = np.quantile(A, q, axis=0)
        if (A <= band).all(1).mean() >= want:
            break
    full = np.full(gaps.shape[1], np.inf); full[cols] = band
    return full, q

band, q = tolerance_bands(gap_te, obs_idx)
passed = (np.abs(gap_te[:, obs_idx]) <= band[obs_idx]).all(1).mean()
print(f"bands set at the {q:.1%} point of each outcome's gaps; {passed:.0%} of unseen runs pass on all 23")
for c in ["s_fi_ag", "s_urban_national", "s_urban_Analamanga", "s_urban_Melaky"]:
    print(f"  {c[2:]:<20} band ±{band[OUTPUTS.index(c)]:.3f}")
""")

md(r"""
## 2. One hidden truth, step by step

Take hidden truth number 0. We hand the method only its 23 observed numbers (22 urban shares and food insecurity), never the dials.

**First, the part 2 approach:** search for the single best setting by turning the dials downhill.
""")

code(r"""
ym, ys = T(saved["y_mean"]), T(saved["y_std"]); sg = T(np.where(np.isfinite(band), band, 1.0))
oi = torch.tensor(obs_idx, device=device)

def best_fit(observed, model=emu, ym=ym, ys=ys, sg=sg, oi=oi, starts=64, steps=600):
    # gradient descent on the dials (part 2's method b); score = squared gaps measured in band-widths
    obs = T(observed)
    z = torch.randn(starts, len(dials), device=device, requires_grad=True)
    opt = torch.optim.Adam([z], lr=0.05)
    for _ in range(steps):
        out = model(torch.sigmoid(z)) * ys + ym
        s = (((out[:, oi] - obs) / sg[oi]) ** 2).mean(1)
        opt.zero_grad(); s.sum().backward(); opt.step()
    best = torch.sigmoid(z[s.argmin()]).detach()
    with torch.no_grad():
        worst = ((model(best[None]) * ys + ym)[0, oi] - obs).abs().div(sg[oi]).max().item()
    return best.cpu().numpy(), worst          # worst = biggest gap in band-widths (<= 1 means within all bands)

to_real = lambda d01: lo + np.asarray(d01) * (hi - lo)
k = 0
truth = truths.loc[k, ["p_" + d for d in dials]].values.astype(float)
fake_census = truths.loc[k, OBSERVED].values.astype(float)
found, s = best_fit(fake_census)
pd.DataFrame({"hidden truth": truth, "best fit found": to_real(found).round(3),
              "range of dial": [f"{a:g} to {b:g}" for a, b in zip(lo, hi)]}, index=dials)
""")

md(r"""
Some dials should come back close and others miles off. That doesn't mean the search failed: it found a setting that fits the fake census *just as well* as the truth does. A single "best" answer hides this.

**Better: find every setting that can't be ruled out.** The emulator is fast enough to score two million random settings and keep all those that land within every band. What's left is a cloud of plausible settings. Where the cloud is narrow, the data pins the dial down; where it fills the whole range, the data says nothing about that dial.

(This is a simple form of **approximate Bayesian computation**: guess at random, keep the guesses whose results look like the data.)
""")

code(r"""
N = 2_000_000
cloud01 = np.random.rand(N, len(dials))
t0 = time.time()
cloud_out = emulate_scaled(cloud01, emu, saved["y_mean"], saved["y_std"])[:, oi]      # stays on the GPU
print(f"emulated {N:,} settings in {time.time() - t0:.1f}s")

def plausible(observed, cloud_out=cloud_out, band_obs=sg[oi], min_keep=200):
    worst = ((cloud_out - T(observed)).abs() / band_obs).max(1).values     # biggest gap, in band-widths
    keep = (worst <= 1).nonzero().flatten()
    if len(keep) < min_keep:                       # (almost) nothing passes: keep the closest few instead
        keep = worst.topk(min_keep, largest=False).indices
    return keep.cpu().numpy(), worst.min().item()

keep, _ = plausible(fake_census)
print(f"{len(keep):,} of {N:,} settings can't be ruled out ({len(keep) / N:.2%})")

ncol = (len(dials) + 1) // 2            # 2 x 3 for six dials
fig, axes = plt.subplots(2, ncol, figsize=(11 * ncol / 3, 5.5))
for ax in axes.ravel()[len(dials):]: ax.axis("off")
for i, (ax, d) in enumerate(zip(axes.ravel(), dials)):
    ax.hist(to_real(cloud01[keep])[:, i], bins=40, range=(lo[i], hi[i]), color="#4d9fd6")
    ax.axvline(truth[i], color="black", lw=2, label="hidden truth")
    ax.axvline(to_real(found)[i], color="#d9822b", lw=2, ls="--", label="single best fit")
    ax.set_title(d); ax.set_yticks([])
axes[0, 0].legend(fontsize=8)
plt.suptitle("Settings that can't be ruled out, for hidden truth 0 (whole x-axis = dial's full range)")
plt.tight_layout(); plt.show()
""")

md(r"""
**Reading the picture.** A tall narrow spike around the black line: the dial is **identifiable**, the data pins it down. A flat spread over the whole axis: **not identifiable**, any value fits. The orange dashed line (part 2's single best fit) can sit anywhere inside the blue, which is why a lone best answer can mislead.
""")

md(r"""
## 3. Trading dials off against each other

Looking at dials one at a time can hide something. Plot two dials against each other for the plausible settings:
""")

code(r"""
pairs = [("droughtScale", "urbanMult"), ("urbanMult", "subsistence")]
fig, axes = plt.subplots(1, 2, figsize=(10, 4.2))
c_real = to_real(cloud01[keep])
for ax, (a, b) in zip(axes, pairs):
    ia, ib = dials.index(a), dials.index(b)
    ax.scatter(c_real[:, ia], c_real[:, ib], s=2, alpha=0.2, color="#4d9fd6")
    ax.scatter(truth[ia], truth[ib], marker="*", s=250, color="black", label="hidden truth")
    ax.set_xlim(lo[ia], hi[ia]); ax.set_ylim(lo[ib], hi[ib]); ax.set_xlabel(a); ax.set_ylabel(b)
axes[0].legend()
plt.suptitle("Plausible settings for hidden truth 0, two dials at a time"); plt.tight_layout(); plt.show()
""")

md(r"""
If the cloud is a tilted band rather than a round blob, the two dials are **traded off**: a bit more of one can be made up for by a bit less of the other. Each dial alone then looks uncertain, but the *combination* is known well. Part 4's backwards network will learn this shape directly.
""")

md(r"""
## 4. All 40 hidden truths

Now the real test: run the same thing for every hidden truth, and for each dial plot what we recovered against what we hid. The dot is the middle of the plausible cloud and the bar covers its middle 90%. (For a dial we learn nothing about, the bar covers 90% of the whole range.)
""")

code(r"""
def recover_all(observed_cols_frame, plausible_fn, cloud01=cloud01):
    rec = []
    for k in range(len(truths)):
        keep, best = plausible_fn(observed_cols_frame.iloc[k].values.astype(float))
        c = to_real(cloud01[keep])
        rec.append({"n": len(keep), "best": best, "mid": np.median(c, 0), "low": np.percentile(c, 5, 0), "high": np.percentile(c, 95, 0)})
    return rec

t0 = time.time()
rec = recover_all(truths[OBSERVED], plausible)
print(f"done in {time.time() - t0:.0f}s")
TRUE = truths[["p_" + d for d in dials]].values

def recovery_plot(rec, title):
    mid = np.array([r["mid"] for r in rec]); low = np.array([r["low"] for r in rec]); high = np.array([r["high"] for r in rec])
    ncol = (len(dials) + 1) // 2            # 2 x 3 for six dials
    fig, axes = plt.subplots(2, ncol, figsize=(11 * ncol / 3, 6.5))
    for ax in axes.ravel()[len(dials):]: ax.axis("off")
    for i, (ax, d) in enumerate(zip(axes.ravel(), dials)):
        inside = (TRUE[:, i] >= low[:, i]) & (TRUE[:, i] <= high[:, i])
        ax.errorbar(TRUE[:, i], mid[:, i], yerr=[mid[:, i] - low[:, i], high[:, i] - mid[:, i]],
                    fmt="o", ms=3, lw=0.8, alpha=0.6, color="#4d9fd6")
        ax.plot([lo[i], hi[i]], [lo[i], hi[i]], color="grey", ls="--")
        ax.set_title(f"{d}\n(truth inside the bar {inside.mean():.0%} of the time)", fontsize=9)
        ax.set_xlabel("hidden truth", fontsize=8); ax.set_ylabel("recovered", fontsize=8)
    plt.suptitle(title); plt.tight_layout(); plt.show()
    return mid, low, high

mid, low, high = recovery_plot(rec, "Recovered vs hidden, census + food survey only (on the diagonal = right)")
""")

md(r"""
**How to read each panel.**
* Dots hugging the diagonal with **short bars**: the dial is recovered well.
* Dots in a flat line across the middle with bars spanning the **whole** range: the method just shrugs, because the data doesn't depend on that dial.
* The **"truth inside the bar"** percentage is the honesty check. The bars cover the middle 90% of plausible values, so the truth should be inside about 90% of the time. Much less would mean the method is **overconfident**: it rules out the right answer.

Let's boil it down to one number per dial: how wide the bar is, as a share of the dial's full range. **90% means we learnt nothing** (the bar is as wide as it would be with no data at all).
""")

code(r"""
def summary_table(low, high, mid, label):
    width = ((high - low) / (hi - lo)).mean(0)
    inside = ((TRUE >= low) & (TRUE <= high)).mean(0)
    corr = [np.corrcoef(TRUE[:, i], mid[:, i])[0, 1] for i in range(len(dials))]
    return pd.DataFrame({f"{label}: range width": width, f"{label}: truth inside": inside,
                         f"{label}: correlation": corr}, index=dials)

tab_census = summary_table(low, high, mid, "census")
tab_census.style.format("{:.0%}", subset=tab_census.columns[:2]).format("{:.2f}", subset=tab_census.columns[2:])
""")

md(r"""
This matches what parts 1 and 2 suspected, now measured properly:
* **subsistence** (cost of living) and **urbanMult** (town wages) are the dials the census and food survey can actually see;
* **droughtScale** is only weakly pinned down, through its smaller effect on town jobs;
* **movingCost**, **shareFraction** and **decisionRate** stay near 90%: nothing learnt. That's exactly what section 0 predicted: they barely change the results, so the results can't tell us their values. Any value we "calibrate" for them is a guess.

Why aren't even the important dials pinned down tightly? Mostly the **emulator's own error**: its tolerance band for food insecurity is far wider than the luck in a real run. A better emulator (more training runs, especially where hunger switches on sharply) would narrow these bars. Calibration can only be as sharp as the emulator.

That's an important result in its own right: **it tells you what data you'd need to collect, and where more model runs would help.**
""")

md(r"""
## 5. 🔧 What if we also had migration data?

Movement dials should show up in how often people *move*. MIDAS's real calibration also uses census migration tables, which aren't public. We can test what they'd be worth without having them: pretend we also observed the **move rate** (share of people moving each year) and see if the unidentifiable dials become identifiable.

The part 2 emulator doesn't predict move rate, so we train a slightly bigger one that does (about a minute; same recipe as part 2, condensed).
""")

code(r"""
OUTPUTS2 = OUTPUTS + [c for c in ["s_move_rate"] if c not in OUTPUTS]
Y2 = runs[OUTPUTS2].values
y2_mean, y2_std = Y2.mean(0), Y2.std(0) + 1e-6
Ys2 = (Y2 - y2_mean) / y2_std

def train(model, Xtr, Ytr, Xva, Yva, epochs=300, lr=3e-3, batch=128):
    opt = torch.optim.Adam(model.parameters(), lr=lr, weight_decay=1e-5)
    sched = torch.optim.lr_scheduler.CosineAnnealingLR(opt, epochs)
    best, best_state = float("inf"), None
    for _ in range(epochs):
        model.train(); order = torch.randperm(len(Xtr), device=device)
        for i in range(0, len(Xtr), batch):
            b = order[i:i + batch]
            loss = ((model(Xtr[b]) - Ytr[b]) ** 2).mean()
            opt.zero_grad(); loss.backward(); opt.step()
        sched.step(); model.eval()
        with torch.no_grad():
            v = ((model(Xva) - Yva) ** 2).mean().item()
        if v < best: best, best_state = v, {k: t.clone() for k, t in model.state_dict().items()}
    model.load_state_dict(best_state); model.eval()

torch.manual_seed(0)
emu2 = Emulator(len(dials), len(OUTPUTS2)).to(device)
t0 = time.time(); train(emu2, T(X_all[tr]), T(Ys2[tr]), T(X_all[va]), T(Ys2[va])); print(f"trained in {time.time() - t0:.0f}s")

pred2 = emulate_scaled(X_all[te], emu2, y2_mean, y2_std).cpu().numpy()
gap2 = runs[OUTPUTS2].values[te] - pred2
mv = OUTPUTS2.index("s_move_rate")
r2_move = 1 - (gap2[:, mv] ** 2).mean() / runs["s_move_rate"].values[te].var()
print(f"move rate: emulator R² on unseen runs {r2_move:.2f}")

OBSERVED2 = OBSERVED + [c for c in ["s_move_rate"] if c not in OBSERVED]
oi2 = [OUTPUTS2.index(c) for c in OBSERVED2]
band2, _ = tolerance_bands(gap2, oi2)
cloud_out2 = emulate_scaled(cloud01, emu2, y2_mean, y2_std)[:, oi2]
plaus2 = lambda obs: plausible(obs, cloud_out=cloud_out2, band_obs=T(band2[oi2]))

rec2 = recover_all(truths[OBSERVED2], plaus2)
mid2, low2, high2 = recovery_plot(rec2, "Recovered vs hidden, census + food survey + move rate")
""")

code(r"""
tab_move = summary_table(low2, high2, mid2, "+ move rate")
both = pd.concat([tab_census.iloc[:, [0]], tab_move.iloc[:, [0]], tab_census.iloc[:, [1]], tab_move.iloc[:, [1]]], axis=1)
both.style.format("{:.0%}")
""")

md(r"""
Compare the range widths. Any dial whose range shrinks a lot when move rate is added is one that **migration data could calibrate**. A dial that stays near 100% even then needs some other kind of evidence (or it may genuinely not matter to the model's behaviour, in which case it doesn't need calibrating at all).

This is the practical payoff of a hidden-truth test: before spending money collecting data, you can check whether that data would actually settle the question.
""")

md(r"""
## 6. Back to the real census

Finally, the same test on the **real** 2018 figures. For each hidden truth we can count how many settings land within every band. What about the real census?
""")

code(r"""
real_obs = np.array([targets["urban_share_2018"][r] for r in regions] + [targets["population_share_2018"][r] for r in (targets["population_share_2018"].get("_use", regions) if "population_share_2018" in targets else [])] + [targets["food_insecurity"]["target"]] + MIG_TARGET)
best01, _ = best_fit(real_obs)
keep_real, closest_real = plausible(real_obs)
n_real = int(((cloud_out - T(real_obs)).abs() / sg[oi]).max(1).values.le(1).sum())
fake_n = np.array([r["n"] for r in rec]); fake_best = np.array([r["best"] for r in rec])
print(f"hidden truths: median {int(np.median(fake_n)):,} of {N:,} settings fit within every band (fewest: {fake_n.min():,})")
print(f"real census:   {n_real:,} settings fit within every band")
print(f"  the closest misses its worst number by {closest_real:.1f}x the band")
""")

code(r"""
pred_best = emulate_scaled(best01[None, :], emu, saved["y_mean"], saved["y_std"]).cpu().numpy()[0]
z = (real_obs - pred_best[obs_idx]) / band[obs_idx]
names = [c[2:].replace("urban_", "town: ").replace("pop_", "people: ").replace("net_", "net moves in: ").replace("fi_ag", "FOOD INSECURITY") for c in OBSERVED]
order = np.argsort(z)
plt.figure(figsize=(7, max(6, len(z) * 0.2)))
plt.barh(np.arange(len(z)), z[order], color=["#d9822b" if abs(v) > 1 else "#4d9fd6" for v in z[order]])
plt.axvline(-1, color="grey", ls=":"); plt.axvline(1, color="grey", ls=":")
plt.yticks(np.arange(len(z)), [names[i] for i in order], fontsize=8)
plt.xlabel("census minus best-fit model, in band-widths  (outside ±1 = more than luck + emulator error)")
plt.title("Where the best-fitting model misses the real census"); plt.tight_layout(); plt.show()
print("outside the band:", ", ".join(f"{names[i]} ({'census higher' if z[i] > 0 else 'census lower'}, {abs(z[i]):.1f}x)" for i in np.argsort(-abs(z)) if abs(z[i]) > 1) or "none")
""")

md(r"""
**The second big finding of part 3.** The hidden truths, which the model really did produce, always have settings that fit every number. The real census has **none**: even the best setting misses some numbers by more than luck and emulator error can explain. The miss is modest (the bands are generous), but look at *where* it is: the orange bars, listed under the chart, are regions where the census is more urban than the model can make them.

When a method works on fake data but can't fit real data, the problem isn't the method or the dials: it's the **model**. Something real is missing. Here it's the one parts 1 and 2 suspected: in this simulation town jobs pay the same everywhere, so nothing makes the capital or the ports special. Statisticians call this **model misspecification**, and a hidden-truth test is one of the clearest ways to detect it.

### Summary of part 3

| Question | Answer |
|---|---|
| Do all the dials matter? | **No.** Living costs and town wages do almost everything; three of the six dials barely change the results |
| Does the method find the right answer when one exists? | Yes, for the dials the data can see, with honest error bars |
| Which dials can the census + food survey calibrate? | living costs and town wages well; drought strength partly |
| Which can't they? | moving cost, income sharing, how often people reconsider |
| Would migration data help? | see section 5's table |
| Can the model match the real census? | No: the regional pattern needs a mechanism the model lacks |

### Where next

The cloud of plausible settings took two million emulated runs per question. **Part 4** trains a network that works **backwards**: give it the observed outcomes and it directly outputs the cloud of plausible dials, in a fraction of a second. That's *simulation-based inference*, and this notebook's results are the answer key to check it against.
""")

code(r"""
pd.DataFrame({"run_id": truths.run_id, **{f"true_{d}": TRUE[:, i] for i, d in enumerate(dials)},
              **{f"low_{d}": low[:, i] for i, d in enumerate(dials)}, **{f"high_{d}": high[:, i] for i, d in enumerate(dials)},
              "n_plausible": fake_n, "closest_worst_gap": fake_best}).to_csv("data/truth_recovery.csv", index=False)
json.dump({"sensitivity": sens.round(4).to_dict(), "band": {c: float(band[OUTPUTS.index(c)]) for c in OBSERVED},
           "census": tab_census.round(3).to_dict(), "with_move_rate": tab_move.round(3).to_dict(),
           "real_settings_within_bands": n_real, "real_closest_worst_gap": closest_real,
           "real_best_params": dict(zip(dials, map(float, to_real(best01).round(4)))),
           "fake_settings_within_bands_median": int(np.median(fake_n))},
          open("hidden_truth_summary.json", "w"), indent=2)
print("saved data/truth_recovery.csv and hidden_truth_summary.json")
""")

nb["cells"] = C
nb["metadata"]["kernelspec"] = {"name": "python3", "display_name": "Python 3", "language": "python"}
nbf.write(nb, sys.argv[1])
print("wrote", sys.argv[1])
