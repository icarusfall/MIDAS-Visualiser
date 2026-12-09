import sys
import nbformat as nbf

nb = nbf.v4.new_notebook()
C = []
md = lambda s: C.append(nbf.v4.new_markdown_cell(s.strip()))
code = lambda s: C.append(nbf.v4.new_code_cell(s.strip()))

md(r"""
# Calibration, part 4: a network that works backwards

So far every network has gone **forwards**: dials in, outcomes out. Calibration is the **backwards** question: *given what we observed, which dial settings could have produced it?*

Part 3 answered it the slow way: emulate two million random settings and keep the ones that land close enough. That works, but it costs millions of emulator calls **every time** you ask about a new set of observations.

This notebook trains a network to answer the backwards question directly:

> observed outcomes (23 numbers) → **a cloud of plausible dial settings**

Not a single answer, because part 3 showed there often isn't one: three of the six dials barely matter, and some dials trade off against each other. So the network outputs a whole probability distribution over the six dials. This idea is called **neural posterior estimation**, part of a field called **simulation-based inference**.

Then we mark it against part 3's answer key: the 40 hidden truths.

**Shift+Enter** runs a cell; cells marked 🔧 are good ones to experiment with.
""")

code(r"""
import json, time, math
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
recovery3 = pd.read_csv("data/truth_recovery.csv")          # part 3's answers, for comparison
targets = json.load(open("targets.json"))
saved = torch.load("emulator.pt", weights_only=False)        # part 2's forward network
DIALS, OUTPUTS = saved["dials"], saved["outputs"]
dials = list(DIALS)
lo = np.array([DIALS[d][0] for d in dials]); hi = np.array([DIALS[d][1] for d in dials])
regions = [k for k in targets["urban_share_2018"] if not k.startswith("_")]
MIG_OBS = (["s_move_rate"] + ["s_net_" + r for r in regions]) if "migration_2018" in targets else []   # census migration (v2)
MIG_TARGET = ([targets["migration_2018"]["move_rate"]["target"]] + [targets["migration_2018"]["net_lifetime"][r] for r in regions]) if "migration_2018" in targets else []
OBSERVED = ["s_urban_" + r for r in regions] + (["s_pop_" + r for r in targets["population_share_2018"].get("_use", regions)] if "population_share_2018" in targets else []) + ["s_fi_ag"] + MIG_OBS   # what a census + survey shows
T = lambda a: torch.tensor(np.asarray(a), dtype=torch.float32, device=device)
NAMES = {"droughtScale": "drought strength", "subsistence": "cost of living", "urbanMult": "town wage premium",
         "movingCost": "cost of moving", "shareFraction": "money sent home", "decisionRate": "how often people reconsider", "capScale": "number of town jobs", "hardshipReview": "hardship raises reviews"}
print(f"{len(runs):,} training runs; {len(OBSERVED)} observed numbers in, {len(dials)} dials out")
""")

md(r"""
## 1. How can a network output a *cloud*?

A normal network outputs numbers. To output a probability distribution, we make it output the **recipe** for one.

The recipe we'll use is a **mixture of blobs** (a *mixture density network*). For a given set of observations, the network outputs:
* 8 blobs, each a bell curve in six dimensions (one per dial), with a **centre** and a **width** in each dimension;
* a **weight** for each blob, saying how much of the probability it holds.

One blob can only describe "somewhere around here". Several blobs together can describe a band, a curve, or two separate islands of good settings, which is exactly what trade-offs between dials look like.

**How it learns.** For each training run we know both the observations and the true dials. We ask the network for its cloud given the observations, then measure **how much probability the cloud put on the true dials** (the *likelihood*). Training nudges the weights to raise that, averaged over thousands of runs. A network that puts its cloud in the wrong place scores badly; one that spreads a vague cloud everywhere scores only moderately; one that is **tight where the data is informative and wide where it isn't** scores best. Nobody tells it which dials matter: it has to discover that.

One technical step: dials live inside fixed ranges, but bell curves stretch forever. So the network works with a stretched version of each dial (the *logit*: 0 → −∞, 0.5 → 0, 1 → +∞) and we squash its answers back at the end.
""")

code(r"""
class MixtureDensityNet(nn.Module):
    def __init__(self, n_obs, n_dials, n_blobs=8, hidden=128):
        super().__init__()
        self.K, self.D = n_blobs, n_dials
        self.body = nn.Sequential(nn.Linear(n_obs, hidden), nn.SiLU(),
                                  nn.Linear(hidden, hidden), nn.SiLU(),
                                  nn.Linear(hidden, hidden), nn.SiLU())
        self.weights = nn.Linear(hidden, n_blobs)                # how much each blob holds
        self.centres = nn.Linear(hidden, n_blobs * n_dials)      # where each blob sits
        self.widths = nn.Linear(hidden, n_blobs * n_dials)       # how wide (as a log)

    def forward(self, obs):
        h = self.body(obs)
        logw = torch.log_softmax(self.weights(h), -1)
        mu = self.centres(h).view(-1, self.K, self.D)
        logs = self.widths(h).view(-1, self.K, self.D).clamp(-6, 3)
        return logw, mu, logs

    def log_prob(self, obs, z):
        # log of the probability the cloud puts on the true (stretched) dials z
        logw, mu, logs = self(obs)
        zz = z[:, None, :]
        per_blob = (-0.5 * ((zz - mu) / logs.exp()) ** 2 - logs - 0.5 * math.log(2 * math.pi)).sum(-1)
        return torch.logsumexp(logw + per_blob, -1)

    @torch.no_grad()
    def sample(self, obs, n):
        # draw n dial settings (scaled 0..1) from the cloud for ONE set of observations
        logw, mu, logs = self(obs[None])
        k = torch.multinomial(logw[0].exp(), n, replacement=True)
        z = mu[0, k] + logs[0, k].exp() * torch.randn(n, self.D, device=obs.device)
        return torch.sigmoid(z).cpu().numpy()

stretch = lambda d01: np.log(np.clip(d01, 1e-3, 1 - 1e-3) / (1 - np.clip(d01, 1e-3, 1 - 1e-3)))
""")

md(r"""
## 2. Training data: the 4,000 real runs

Same runs as part 2, but turned around: the **observations are the inputs** and the **dials are the answers**. Same 70/15/15 split as part 2, so the test runs are still unseen.
""")

code(r"""
obs_all = runs[OBSERVED].values
o_mean, o_std = obs_all.mean(0), obs_all.std(0) + 1e-6
scale_obs = lambda o: (np.asarray(o) - o_mean) / o_std
D01 = (runs[["p_" + d for d in dials]].values - lo) / (hi - lo)

rng = np.random.RandomState(0); idx = rng.permutation(len(runs))           # part 2's split
tr, va, te = idx[:int(0.7 * len(idx))], idx[int(0.7 * len(idx)):int(0.85 * len(idx))], idx[int(0.85 * len(idx)):]

def train_mdn(Otr, Ztr, Ova, Zva, epochs, batch, lr=1e-3, label=""):
    torch.manual_seed(0)
    net = MixtureDensityNet(Otr.shape[1], Ztr.shape[1]).to(device)
    opt = torch.optim.Adam(net.parameters(), lr=lr, weight_decay=1e-5)
    sched = torch.optim.lr_scheduler.CosineAnnealingLR(opt, epochs)
    hist, best, best_state = [], float("inf"), None
    for ep in range(epochs):
        net.train(); order = torch.randperm(len(Otr), device=device)
        for i in range(0, len(Otr), batch):
            b = order[i:i + batch]
            loss = -net.log_prob(Otr[b], Ztr[b]).mean()       # raise the probability of the true dials
            opt.zero_grad(); loss.backward(); opt.step()
        sched.step(); net.eval()
        with torch.no_grad():
            tl = -net.log_prob(Otr[:5000], Ztr[:5000]).mean().item(); vl = -net.log_prob(Ova, Zva).mean().item()
        hist.append((tl, vl))
        if vl < best: best, best_state = vl, {k: v.clone() for k, v in net.state_dict().items()}
    net.load_state_dict(best_state); net.eval()
    return net, np.array(hist)

t0 = time.time()
net_real, hist_real = train_mdn(T(scale_obs(obs_all[tr])), T(stretch(D01[tr])), T(scale_obs(obs_all[va])), T(stretch(D01[va])),
                                epochs=400, batch=128)
print(f"trained on {len(tr):,} real runs in {time.time() - t0:.0f}s")
plt.figure(figsize=(7, 3.3))
plt.plot(hist_real[:, 0], label="training runs"); plt.plot(hist_real[:, 1], label="validation runs")
plt.xlabel("epoch"); plt.ylabel("loss (lower = more probability on the truth)"); plt.legend()
plt.ylim(hist_real.min() - 1, hist_real[:, 1].min() + 12)          # the validation line shoots off the top
plt.title("Learning curve, backwards network, 2,800 real runs"); plt.show()
b = hist_real[:, 1].argmin()
print(f"validation loss was lowest at epoch {b} of {len(hist_real)}; by the end it was {hist_real[-1, 1] - hist_real[b, 1]:+.2f} from that best, "
      f"while training loss fell a further {hist_real[b, 0] - hist_real[-1, 0]:.2f}")
""")

md(r"""
Watch the gap between the lines, and the printout. Going backwards is **harder** than going forwards: the network must learn not just where the answer is but how unsure to be, everywhere. Here it happens dramatically: the validation loss bottoms out early and then shoots off the top of the chart, while the training loss keeps falling. The network has learnt to shrink its blobs into tight little points around each of its 2,800 training runs, which scores brilliantly on those runs and terribly on any new one (a confident cloud in the wrong place costs a lot). Early stopping keeps the version from before that point. Backwards networks are data-hungry.
""")

md(r"""
## 3. More training data, for free, from the emulator

We can't afford many more real runs (6 seconds each). But we *have* a fast imitation of the model: part 2's emulator. It predicts the **average** outcome for any dial setting, and part 3 measured how far real runs scatter around that average (luck plus emulator error).

So we can manufacture realistic fake runs in bulk:
1. pick random dials;
2. ask the emulator for the average outcome;
3. add a scatter borrowed from a real run: take one of part 2's unseen test runs, see how far it landed from the emulator's prediction, and add that same gap.

Borrowing whole real gaps (rather than inventing noise) keeps their realistic shape: big in small regions, small nationally, and linked across regions. 🔧 Try changing `N_FAKE`.
""")

code(r"""
class Emulator(nn.Module):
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
oi = [OUTPUTS.index(c) for c in OBSERVED]
def emulate(d01):
    with torch.no_grad():
        return (emu(T(d01)) * T(saved["y_std"]) + T(saved["y_mean"])).cpu().numpy()[:, oi]

gaps = obs_all[te] - emulate(D01[te])                       # 600 real "luck + emulator error" gaps

N_FAKE = 300_000
fake_d01 = np.random.rand(N_FAKE, len(dials))
fake_obs = np.clip(emulate(fake_d01) + gaps[np.random.randint(len(gaps), size=N_FAKE)], 0, 1)
print(f"made {N_FAKE:,} fake runs (the real model would need ~{N_FAKE * 6 / 3600 / 11:.0f} hours on 11 cores)")

t0 = time.time()
net_fake, hist_fake = train_mdn(T(scale_obs(fake_obs)), T(stretch(fake_d01)), T(scale_obs(obs_all[va])), T(stretch(D01[va])),
                                epochs=40, batch=1024)
print(f"trained in {time.time() - t0:.0f}s, checked against REAL validation runs")
plt.figure(figsize=(7, 3.3))
plt.plot(hist_real[:, 1], label="trained on 2,800 real runs")
plt.plot(np.linspace(0, len(hist_real), len(hist_fake)), hist_fake[:, 1], label=f"trained on {N_FAKE:,} emulated runs")
plt.ylim(min(hist_fake[:, 1].min(), hist_real[:, 1].min()) - 0.5, hist_real[:, 1].min() + 4)
plt.xlabel("training progress"); plt.ylabel("validation loss (real runs)"); plt.legend(); plt.title("More data helps"); plt.show()
print(f"best validation loss: real-only {hist_real[:, 1].min():.2f}, emulator-boosted {hist_fake[:, 1].min():.2f} (lower is better)")
""")

md(r"""
The validation runs are **real** runs, so this is a fair comparison: if the emulator-boosted network does better on them, the fake runs taught it something true. The catch is that it can only be as good as the emulator: anything the emulator gets wrong, the backwards network inherits.
""")

md(r"""
## 4. Is it honest? Checking the error bars

A backwards network can be confidently wrong. The standard check: on runs it never saw, does the truth fall inside its **90% range** about 90% of the time?
* much less than 90%: **overconfident** (bars too narrow);
* much more: **underconfident** (bars too wide, wasting information).
""")

code(r"""
def ranges(net, observed, n=4000):
    # middle 90% of the cloud for each dial, plus its middle, for each row of observations
    lo_, mid_, hi_ = [], [], []
    O = T(scale_obs(observed))
    for k in range(len(O)):
        s = net.sample(O[k], n)
        lo_.append(np.percentile(s, 5, 0)); mid_.append(np.median(s, 0)); hi_.append(np.percentile(s, 95, 0))
    return np.array(lo_), np.array(mid_), np.array(hi_)

rows = []
for name, net in [("real runs only", net_real), ("emulator-boosted", net_fake)]:
    l, m, h = ranges(net, obs_all[te])
    inside = ((D01[te] >= l) & (D01[te] <= h)).mean(0); width = (h - l).mean(0)
    rows.append(pd.Series(inside, index=dials, name=f"{name}: truth inside"))
    rows.append(pd.Series(width, index=dials, name=f"{name}: width"))
check = pd.concat(rows, axis=1)
check.style.format("{:.0%}")
""")

md(r"""
**Width** is the 90% range as a share of the dial's full range: **90% means "learnt nothing"** (it's what you'd write down with no data at all). "Truth inside" should be near 90%.
""")

md(r"""
## 5. The answer key: the 40 hidden truths

Now the backwards network gets the same 40 fake censuses part 3 used. For each one we draw 4,000 settings from its cloud and take the middle 90%. Grey bars are part 3's answers; blue bars are the backwards network's.
""")

code(r"""
TRUE = truths[["p_" + d for d in dials]].values
obs_truths = truths[OBSERVED].values
t0 = time.time(); l4, m4, h4 = ranges(net_fake, obs_truths); dt = time.time() - t0
L4, M4, H4 = [lo + a * (hi - lo) for a in (l4, m4, h4)]
L3 = recovery3[[f"low_{d}" for d in dials]].values; H3 = recovery3[[f"high_{d}" for d in dials]].values
print(f"answered all 40 in {dt:.1f}s ({dt / 40 * 1000:.0f} ms each, almost all of it drawing samples); "
      f"part 3 needed 2,000,000 emulator calls per question")

ncol = (len(dials) + 1) // 2            # 2 x 3 for six dials
fig, axes = plt.subplots(2, ncol, figsize=(11.5 * ncol / 3, 6.8))
for ax in axes.ravel()[len(dials):]: ax.axis("off")
for i, (ax, d) in enumerate(zip(axes.ravel(), dials)):
    off = (hi[i] - lo[i]) * 0.008
    ax.vlines(TRUE[:, i] - off, L3[:, i], H3[:, i], color="lightgrey", lw=2, label="part 3 (2M emulator calls)")
    ax.vlines(TRUE[:, i] + off, L4[:, i], H4[:, i], color="#4d9fd6", lw=1.3, label="backwards network")
    ax.scatter(TRUE[:, i] + off, M4[:, i], s=6, color="#1f5f8f", zorder=3)
    ax.plot([lo[i], hi[i]], [lo[i], hi[i]], color="grey", ls="--", lw=0.8)
    inside = ((TRUE[:, i] >= L4[:, i]) & (TRUE[:, i] <= H4[:, i])).mean()
    ax.set_title(f"{NAMES[d]}\nwidth {((H4[:, i] - L4[:, i]) / (hi[i] - lo[i])).mean():.0%} · truth inside {inside:.0%}", fontsize=9)
    ax.set_xlabel("hidden truth", fontsize=8); ax.set_ylabel("recovered", fontsize=8)
axes[0, 0].legend(fontsize=7)
plt.suptitle("Recovered vs hidden: backwards network (blue) against part 3 (grey)"); plt.tight_layout(); plt.show()
""")

code(r"""
cmp = pd.DataFrame({
    "part 3: width": ((H3 - L3) / (hi - lo)).mean(0),
    "part 4: width": ((H4 - L4) / (hi - lo)).mean(0),
    "part 3: truth inside": ((TRUE >= L3) & (TRUE <= H3)).mean(0),
    "part 4: truth inside": ((TRUE >= L4) & (TRUE <= H4)).mean(0),
}, index=[NAMES[d] for d in dials])
cmp.style.format("{:.0%}")
""")

md(r"""
**What to look for.**
* **The same headline as part 3, found independently.** Cost of living and the town wage premium get the narrowest bars. Cost of moving and money sent home get bars covering nearly their whole range (remember 90% = learnt nothing). The network was never told which dials matter: it worked it out, because the observations carry almost no information about them.
* **Sharper than part 3.** Part 3 accepted anything inside a fixed tolerance band, a blunt test; the backwards network weighs *how likely* each setting is, and squeezes more out of the same 23 numbers. The biggest gain is drought strength, which part 3 could barely place. The "truth inside" column should stay near 90%; with only 40 hidden truths, a few points either way is chance (part 4 above checked 600 test runs too).
* **"Barely matters" isn't quite "no information".** How often people reconsider moves the results by only 1–2%, yet the network narrows it somewhat, by picking up its faint fingerprint across all 22 regions once the big dials are pinned down. Its bar is still wide: we know a little, not a lot. Cost of moving and money sent home stay unknowable.
* **Speed.** Part 3 needed two million emulator calls per question; this answers in milliseconds. That's what makes it practical to calibrate against many datasets, or to re-calibrate every time the model changes.
""")

md(r"""
## 6. Trade-offs, seen by the network

Part 3 showed that some dials trade off against each other: the cloud of good settings is a tilted band, not a blob. Does the backwards network's cloud have the same shape? Here's hidden truth 0, two dials at a time.
""")

code(r"""
k = 0
s = lo + net_fake.sample(T(scale_obs(obs_truths[k])), 6000) * (hi - lo)
pairs = [("droughtScale", "urbanMult"), ("urbanMult", "subsistence"), ("movingCost", "decisionRate")]
fig, axes = plt.subplots(1, 3, figsize=(12, 3.8))
for ax, (a, b) in zip(axes, pairs):
    ia, ib = dials.index(a), dials.index(b)
    ax.scatter(s[:, ia], s[:, ib], s=2, alpha=0.15, color="#4d9fd6")
    ax.scatter(TRUE[k, ia], TRUE[k, ib], marker="*", s=250, color="black", label="hidden truth")
    ax.set_xlim(lo[ia], hi[ia]); ax.set_ylim(lo[ib], hi[ib]); ax.set_xlabel(NAMES[a]); ax.set_ylabel(NAMES[b])
axes[0].legend(fontsize=8)
plt.suptitle("The backwards network's cloud for hidden truth 0"); plt.tight_layout(); plt.show()
""")

md(r"""
A tilted band means the network has learnt the trade-off: either dial alone is uncertain, but their combination is known. The right-hand panel pairs two of the dials that barely matter: the cloud should simply fill the square.
""")

md(r"""
## 7. The real census, and a warning

Finally, the real 2018 figures. The backwards network will **always** give an answer, even when the question makes no sense for the model. Part 3 found that no setting fits the real census, because the model lacks a mechanism (town wages are the same everywhere). A backwards network can't detect that by itself: it has only ever seen outcomes the model can produce, and it will map anything else onto the nearest thing it knows.

So we do a **posterior predictive check**: take settings from its cloud, push them back through the emulator, and see whether the predictions look like the census.
""")

code(r"""
real_obs = np.array([targets["urban_share_2018"][r] for r in regions] + [targets["population_share_2018"][r] for r in (targets["population_share_2018"].get("_use", regions) if "population_share_2018" in targets else [])] + [targets["food_insecurity"]["target"]] + MIG_TARGET)
post = net_fake.sample(T(scale_obs(real_obs)), 4000)
post_real = lo + post * (hi - lo)
summary = pd.DataFrame({"5%": np.percentile(post_real, 5, 0), "median": np.median(post_real, 0), "95%": np.percentile(post_real, 95, 0),
                        "range of dial": [f"{a:g} to {b:g}" for a, b in zip(lo, hi)]}, index=[NAMES[d] for d in dials])
display(summary.round(3))

pred = emulate(post)
R = len(regions)   # the first R observed numbers are the urban shares
fig, ax = plt.subplots(figsize=(6.2, 6))
ax.errorbar(real_obs[:R], np.median(pred[:, :R], 0),
            yerr=[np.median(pred[:, :R], 0) - np.percentile(pred[:, :R], 5, 0), np.percentile(pred[:, :R], 95, 0) - np.median(pred[:, :R], 0)],
            fmt="o", color="#4d9fd6", label="model at the network's settings (middle 90%)")
for r, x, y in zip(regions, real_obs[:R], np.median(pred[:, :R], 0)):
    ax.annotate(r, (x, y), fontsize=7, xytext=(3, 2), textcoords="offset points")
m = real_obs[:R].max() * 1.15
ax.plot([0, m], [0, m], color="grey", ls="--"); ax.set_xlabel("census 2018 urban share"); ax.set_ylabel("model town-jobs share")
ax.legend(fontsize=8); ax.set_title("Posterior predictive check"); plt.show()
fi = OBSERVED.index("s_fi_ag")
print(f"food insecurity: census {real_obs[fi]:.3f}, model at the network's settings {np.median(pred[:, fi]):.3f}")
if MIG_OBS:
    mv = OBSERVED.index("s_move_rate"); nets = [OBSERVED.index("s_net_" + r) for r in regions]
    print(f"move rate: census {real_obs[mv]:.4f}, model {np.median(pred[:, mv]):.4f}")
    print(f"net migration: correlation with census {np.corrcoef(real_obs[nets], np.median(pred[:, nets], 0))[0, 1]:+.2f}")
gap = real_obs[:R] - np.median(pred[:, :R], 0)
print("biggest misses (census minus model):", ", ".join(f"{regions[i]} {gap[i]:+.2f}" for i in np.argsort(-np.abs(gap))[:4]))
""")

md(r"""
The network's answer for cost of living and the town wage premium is tight, and food insecurity comes back close to the survey. Two warning signs, though:
* **Dials piled against a wall.** Drought strength sits at the very top of its range and how often people reconsider at the very bottom, the same walls part 2's search hit. When the data pushes dials to the edge of what's allowed, the model is being stretched to fit something it can't naturally produce.
* **The regional picture fails as in part 3.** The biggest misses (printed above) are regions that are more urban in reality than any setting can make them, the capital and port regions.

**The dials are tuned as well as they can be; the model itself is missing something.**

The general lesson: always push a backwards network's answer forwards again and compare with the data. A tight cloud says the network is *sure*, not that the model is *right*.
""")

md(r"""
## Summary of the whole project

| Part | Method | What it told us |
|---|---|---|
| 1 | 4,000 random runs, keep the best | Some dials matter, some don't; luck is large in small regions |
| 2 | Forward network (emulator) | Millions of runs in seconds; best fit beats every real run |
| 3 | Hidden truths + emulator search | Only cost of living and town wages can be calibrated from the census; the model can't match the real regional pattern |
| 4 | Backwards network | Same conclusions, found by the network itself, in milliseconds per question, with honest error bars |

**The headline throughout:** two dials do almost all the work, and three of the six make almost no difference to anything we can compare with real data. Their calibrated values are guesses, and the evidence for that is now independent and consistent.
""")

code(r"""
torch.save({"state_dict": {k: v.cpu() for k, v in net_fake.state_dict().items()}, "dials": DIALS, "observed": OBSERVED,
            "o_mean": o_mean, "o_std": o_std, "n_blobs": 8, "hidden": 128}, "backward.pt")
json.dump({"test_check": check.round(3).to_dict(), "truths_vs_part3": cmp.round(3).to_dict(),
           "truth_ranges": {d: {"low": L4[:, i].round(4).tolist(), "mid": M4[:, i].round(4).tolist(), "high": H4[:, i].round(4).tolist()} for i, d in enumerate(dials)},
           "real_census": summary.drop(columns="range of dial").round(4).to_dict(), "best_val_loss": {"real": float(hist_real[:, 1].min()), "boosted": float(hist_fake[:, 1].min())}},
          open("backward_summary.json", "w"), indent=2)
print("saved backward.pt and backward_summary.json")
""")

nb["cells"] = C
nb["metadata"]["kernelspec"] = {"name": "python3", "display_name": "Python 3", "language": "python"}
nbf.write(nb, sys.argv[1])
print("wrote", sys.argv[1])
