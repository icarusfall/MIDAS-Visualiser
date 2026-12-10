import sys
import nbformat as nbf

nb = nbf.v4.new_notebook()
C = []
md = lambda s: C.append(nbf.v4.new_markdown_cell(s.strip()))
code = lambda s: C.append(nbf.v4.new_code_cell(s.strip()))

md(r"""
# Calibration, part 2: a neural network that imitates the model

In part 1 each run of the model took about 6 seconds, so 4,000 runs cost over six hours of computer time, and that only tried 4,000 points in a six-dial space.

The idea of an **emulator** (also called a *surrogate model*) is simple: train a neural network on those 4,000 runs so it learns to predict *dials → outcomes*. Once trained, it answers in microseconds instead of seconds. Then we can:

1. check it's actually accurate, on runs it has never seen;
2. ask it about **millions** of dial settings to find the best fit to the census;
3. use a neat trick neural networks allow: **ask it which way to turn each dial** to get closer;
4. **verify** its answer by running the real simulation at the settings it picked.

As before: **Shift+Enter** runs a cell. The cells marked 🔧 are good ones to experiment with.
""")

md(r"""
## A neural network in five sentences

1. A **neuron** takes some numbers, multiplies each by a *weight*, adds them up with a *bias*, and passes the total through a simple bend (here a smooth version of "if it's negative, make it about zero").
2. A **layer** is a row of neurons all looking at the same inputs; stacking layers lets the network build complicated shapes out of simple bends.
3. Our network has **6 inputs** (the dials), three hidden layers of 128 neurons, and **24 outputs** (town-jobs share in 22 regions, nationally, and food insecurity). That's about 35,000 weights.
4. **Training** means: show it a batch of runs, measure how wrong its predictions are (the **loss**), work out which direction to nudge every weight to be a little less wrong (**backpropagation**, which PyTorch does for us), take a small step, and repeat thousands of times.
5. We keep some runs **hidden from training** to check it has learnt the real pattern rather than memorising the examples.
""")

code(r"""
import json, os, subprocess, time, copy
import numpy as np
import pandas as pd
import matplotlib.pyplot as plt
import torch
import torch.nn as nn

plt.rcParams.update({"figure.dpi": 110, "axes.spines.top": False, "axes.spines.right": False})
torch.manual_seed(0); np.random.seed(0)
device = "cuda" if torch.cuda.is_available() else "cpu"
print("training on:", torch.cuda.get_device_name(0) if device == "cuda" else "CPU")

runs = pd.read_csv("data/runs.csv")
noise = pd.read_csv("data/noise.csv")
targets = json.load(open("targets.json"))

# the dials and the ranges they were drawn from (same as generate_runs.mjs);
# a model version in its own folder (calibration/v2) lists its dials in dials.json
DIALS = {"droughtScale": (0.05, 0.40), "subsistence": (0.3, 6.0), "urbanMult": (0.5, 2.0),
         "movingCost": (0, 200), "shareFraction": (0.01, 0.6), "decisionRate": (0.02, 0.30)}
MODEL = json.load(open("model.json")) if os.path.exists("model.json") else {"preset": ""}
if "dials" in MODEL: DIALS = {k: tuple(v) for k, v in MODEL["dials"].items()}
dials = list(DIALS)
regions = [k for k in targets["urban_share_2018"] if not k.startswith("_")]
urban_cols = ["s_urban_" + r for r in regions]
# a model version may also be scored on each region's share of the population
pop_cols = ["s_pop_" + r for r in regions] if "population_share_2018" in targets else []
# and on census migration: the move rate and net moves into each region (v2)
mig_cols = (["s_move_rate"] + ["s_net_" + r for r in regions]) if "migration_2018" in targets else []
OUTPUTS = urban_cols + pop_cols + ["s_urban_national", "s_fi_ag"] + mig_cols
print(f"{len(runs):,} runs; {len(dials)} dials in; {len(OUTPUTS)} outcomes out")
""")

md(r"""
## 1. Preparing the data

Neural networks learn best when every number is on a similar scale.
* **Dials:** rescale each to run from 0 (bottom of its range) to 1 (top). Moving cost goes up to 200 and drought strength only to 0.4, and without this the network would think moving cost matters 500 times more.
* **Outcomes:** *standardise* each one (subtract its average, divide by its spread), so a small region's numbers count as much as the national ones while training.

Then split the runs three ways, at random:
* **training (70%):** the network learns from these;
* **validation (15%):** checked during training, to decide when to stop;
* **test (15%):** locked away until the very end, for an honest final mark.
""")

code(r"""
lo = np.array([DIALS[d][0] for d in dials]); hi = np.array([DIALS[d][1] for d in dials])
X = (runs[["p_" + d for d in dials]].values - lo) / (hi - lo)       # dials, 0..1
Y = runs[OUTPUTS].values                                              # outcomes, as shares
y_mean, y_std = Y.mean(0), Y.std(0) + 1e-6
Ys = (Y - y_mean) / y_std                                             # standardised outcomes

idx = np.random.permutation(len(X))
n_tr, n_va = int(0.70 * len(X)), int(0.15 * len(X))
tr, va, te = idx[:n_tr], idx[n_tr:n_tr + n_va], idx[n_tr + n_va:]
T = lambda a: torch.tensor(a, dtype=torch.float32, device=device)
Xtr, Xva, Xte = T(X[tr]), T(X[va]), T(X[te])
Ytr, Yva, Yte = T(Ys[tr]), T(Ys[va]), T(Ys[te])
print(f"train {len(tr)}, validation {len(va)}, test {len(te)}")
""")

md(r"""
## 2. A baseline first: straight-line regression

Before anything clever, try the simplest model: each outcome = a weighted sum of the dials plus a constant (linear regression). This is what you'd do if the world were simple. If a neural network can't beat this, it isn't earning its keep.

We'll mark both with **R²**: 1 means perfect predictions, 0 means no better than always guessing the average.
""")

def_r2 = r"""
def r2(pred, true):
    # R-squared for each outcome column
    return 1 - ((pred - true) ** 2).sum(0) / ((true - true.mean(0)) ** 2).sum(0)
"""
code(def_r2.strip() + r"""

A = np.c_[X[tr], np.ones(len(tr))]                  # dials plus a constant column
coef, *_ = np.linalg.lstsq(A, Ys[tr], rcond=None)
lin_pred = np.c_[X[te], np.ones(len(te))] @ coef
r2_linear = r2(lin_pred, Ys[te])
print(f"Linear regression, test R²: median over outcomes {np.median(r2_linear):.2f}")
print(f"  food insecurity: {r2_linear[-1]:.2f}   national town jobs: {r2_linear[-2]:.2f}")
""")

md(r"""
## 3. The neural network

Here's the whole network. `nn.Linear` is a layer of neurons and `nn.SiLU` is the bend. 🔧 Try changing `hidden` (neurons per layer) or `layers`.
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

model = Emulator(len(dials), len(OUTPUTS)).to(device)
print(model)
print(f"{sum(p.numel() for p in model.parameters()):,} weights to learn")
""")

md(r"""
And here's training, written out in full rather than hidden in a library. Each pass through all the training runs is an **epoch**. Within an epoch we take small **batches** of 128 runs: predict, measure the loss (mean squared error), backpropagate, step. The **Adam** optimiser decides how big a step each weight takes, and the learning rate shrinks gradually so training settles down at the end.

We remember the version of the network that did best on the **validation** runs. That's called *early stopping*, and it's the simplest defence against overfitting.
""")

code(r"""
def train(model, Xtr, Ytr, Xva, Yva, epochs=300, lr=3e-3, batch=128, weight_decay=1e-5, keep_best=True):
    opt = torch.optim.Adam(model.parameters(), lr=lr, weight_decay=weight_decay)
    sched = torch.optim.lr_scheduler.CosineAnnealingLR(opt, epochs)
    history, best_loss, best_state = [], float("inf"), None
    for epoch in range(epochs):
        model.train()
        order = torch.randperm(len(Xtr), device=Xtr.device)
        for i in range(0, len(Xtr), batch):
            b = order[i:i + batch]
            loss = ((model(Xtr[b]) - Ytr[b]) ** 2).mean()   # how wrong are we?
            opt.zero_grad()
            loss.backward()                                  # which way to nudge each weight
            opt.step()                                       # nudge them
        sched.step()
        model.eval()
        with torch.no_grad():
            tl = ((model(Xtr) - Ytr) ** 2).mean().item()
            vl = ((model(Xva) - Yva) ** 2).mean().item()
        history.append((tl, vl))
        if keep_best and vl < best_loss:
            best_loss, best_state = vl, copy.deepcopy(model.state_dict())
    if keep_best:
        model.load_state_dict(best_state)
    return np.array(history)

t0 = time.time()
hist = train(model, Xtr, Ytr, Xva, Yva)
print(f"trained in {time.time() - t0:.0f}s")

plt.figure(figsize=(7, 3.5))
plt.plot(hist[:, 0], label="training runs"); plt.plot(hist[:, 1], label="validation runs (unseen)")
plt.yscale("log"); plt.xlabel("epoch"); plt.ylabel("loss (lower = better)"); plt.legend()
plt.title("Learning curve"); plt.show()
""")

md(r"""
**Reading the learning curve.** Both lines fall quickly, then level off. They level off *above zero* for a good reason: part of every outcome is luck (part 1 measured it), and no network can predict luck. If the validation line started rising while the training line kept falling, the network would be **overfitting**: memorising the training runs instead of learning the pattern. There's a demonstration of that further down.
""")

md(r"""
## 🔧 CPU or GPU?

Graphics cards are built to do thousands of multiplications at once, which is exactly what neural networks are made of. But moving data to the card and launching work on it has a fixed cost each step. For a *small* network like ours, with batches of 128, that overhead can eat the gain. This cell times 30 epochs on each so you can see for yourself, then tries a bigger network with bigger batches, where the GPU should pull ahead. (On this laptop's RTX 2080: a tie for our small network, roughly 10x faster for the big one.)
""")

code(r"""
def time_training(dev, hidden, batch, epochs=30):
    global T
    T_saved = T
    T = lambda a: torch.tensor(a, dtype=torch.float32, device=dev)
    m = Emulator(len(dials), len(OUTPUTS), hidden=hidden).to(dev)
    xs, ys = T(X[tr]), T(Ys[tr]); xv, yv = T(X[va]), T(Ys[va])
    if dev == "cuda": torch.cuda.synchronize()
    t0 = time.time(); train(m, xs, ys, xv, yv, epochs=epochs, batch=batch)
    if dev == "cuda": torch.cuda.synchronize()
    T = T_saved
    return time.time() - t0

if torch.cuda.is_available():
    for hidden, batch in [(128, 128), (1024, 512)]:
        c, g = time_training("cpu", hidden, batch), time_training("cuda", hidden, batch)
        r = c / g
        verdict = "about the same" if 0.85 < r < 1.15 else (f"GPU {r:.1f}x faster" if r > 1 else f"GPU {1 / r:.1f}x slower")
        print(f"{hidden:>5} neurons/layer, batches of {batch}: CPU {c:.1f}s, GPU {g:.1f}s  -> {verdict}")
else:
    print("No CUDA GPU found: everything runs on the CPU, which is fine for networks this size.")
""")

md(r"""
## 4. How good is it? The honest test

Now we unlock the test runs. Two comparisons for each outcome:
* **neural network vs straight line:** is the network worth it?
* **vs the luck ceiling:** using part 1's noise runs, we can estimate how much of each outcome is luck. That's the best R² *any* model could reach, because nobody can predict which random seed a run used.
""")

code(r"""
model.eval()
with torch.no_grad():
    nn_pred = model(Xte).cpu().numpy()
r2_nn = r2(nn_pred, Ys[te])

# the luck ceiling: 1 - (variance within the same settings) / (total variance)
within = noise.groupby("set")[OUTPUTS].var().mean().values
ceiling = 1 - within / runs[OUTPUTS].var().values

names = [c.replace("s_urban_", "").replace("s_fi_ag", "FOOD INSECURITY").replace("national", "NATIONAL") for c in OUTPUTS]
order = np.argsort(r2_nn)
fig, ax = plt.subplots(figsize=(8, 7))
yy = np.arange(len(OUTPUTS))
ax.barh(yy - 0.2, np.clip(r2_linear[order], 0, 1), 0.4, label="straight line", color="lightgrey")
ax.barh(yy + 0.2, np.clip(r2_nn[order], 0, 1), 0.4, label="neural network", color="#4d9fd6")
ax.scatter(np.clip(ceiling[order], 0, 1), yy, marker="|", s=200, color="#d9822b", label="luck ceiling", zorder=3)
ax.set_yticks(yy); ax.set_yticklabels([names[i] for i in order], fontsize=8)
ax.set_xlabel("R² on unseen test runs (1 = perfect)"); ax.legend(loc="lower right")
plt.tight_layout(); plt.show()
print(f"median R²: straight line {np.median(r2_linear):.2f}, neural network {np.median(r2_nn):.2f}, luck ceiling {np.median(ceiling):.2f}")
for name, j in [("food insecurity", -1), ("national town jobs", -2)]:
    print(f"  {name}: straight line {r2_linear[j]:.2f}, neural network {r2_nn[j]:.2f}, ceiling {ceiling[j]:.2f}")
""")

code(r"""
def unscale(ys): return ys * y_std + y_mean
P, A_ = unscale(nn_pred), unscale(Ys[te])
fig, axes = plt.subplots(1, 3, figsize=(12, 3.8))
for ax, col in zip(axes, ["s_fi_ag", "s_urban_national", "s_urban_Melaky"]):
    j = OUTPUTS.index(col)
    ax.scatter(A_[:, j], P[:, j], s=5, alpha=0.4)
    m = max(A_[:, j].max(), P[:, j].max())
    ax.plot([0, m], [0, m], color="grey", ls="--")
    ax.set_xlabel("real model"); ax.set_ylabel("emulator"); ax.set_title(col.replace("s_", ""))
plt.suptitle("Emulator vs the real model on runs it never saw (on the diagonal = right)")
plt.tight_layout(); plt.show()
""")

md(r"""
**What to notice.** The network predicts the national figures and food insecurity almost perfectly, far better than a straight line, because those outcomes have bends and thresholds (hunger switches on fairly suddenly as living costs rise). Small regions like Melaky are fuzzier, mostly because of luck. Notice how close the network gets to the luck ceiling: there's little left for any model to learn.
""")

md(r"""
## 🔧 Seeing overfitting happen

To see what goes wrong without enough data, train a big network on only **150 runs**, for a long time, without early stopping. Watch the validation line.
""")

code(r"""
torch.manual_seed(1)
small = np.random.choice(len(Xtr), 150, replace=False)
big = Emulator(len(dials), len(OUTPUTS), hidden=256, layers=4).to(device)
h_small = train(big, Xtr[small], Ytr[small], Xva, Yva, epochs=600, lr=2e-3, batch=32, weight_decay=0, keep_best=False)
plt.figure(figsize=(7, 3.5))
plt.plot(h_small[:, 0], label="training runs (150)"); plt.plot(h_small[:, 1], label="validation runs")
plt.yscale("log"); plt.xlabel("epoch"); plt.legend(); plt.title("Overfitting: memorising 150 runs")
plt.show()
print(f"validation loss: best {h_small[:, 1].min():.3f} (epoch {h_small[:, 1].argmin()}), at the end {h_small[-1, 1]:.3f}; "
      f"training loss at the end {h_small[-1, 0]:.4f}")
""")

md(r"""
The training loss keeps diving: the network is memorising those 150 runs, luck and all. The validation loss stops improving and drifts back **up**. That's why more runs, a validation set and early stopping all matter, and why calibrating Roland's real model would need its own few thousand runs to train on.
""")

md(r"""
## 5. What the emulator buys us: speed

One real run takes seconds. How long does the emulator take to answer for a **million** different settings?
""")

code(r"""
def emulate(dial01):
    # dial01: array of dials scaled 0..1 -> outcomes as real shares
    with torch.no_grad():
        return unscale(model(T(dial01)).cpu().numpy())

million = np.random.rand(1_000_000, len(dials))
t0 = time.time(); preds = emulate(million); dt = time.time() - t0
print(f"1,000,000 emulated runs in {dt:.1f} seconds")
print(f"The real model would need about {1_000_000 * 6 / 3600 / 24 / 11:.0f} days on 11 cores.")
""")

md(r"""
Speed also lets us see **interactions** that one-dial-at-a-time plots in part 1 couldn't. Below: food insecurity as drought strength and living costs change together, with the other dials held in the middle of their ranges.
""")

code(r"""
g = 80
dg, sg = np.meshgrid(np.linspace(0, 1, g), np.linspace(0, 1, g))
grid = np.full((g * g, len(dials)), 0.5)
grid[:, dials.index("droughtScale")] = dg.ravel()
grid[:, dials.index("subsistence")] = sg.ravel()
fi_grid = emulate(grid)[:, OUTPUTS.index("s_fi_ag")].reshape(g, g)
d_lo, d_hi = DIALS["droughtScale"]; s_lo, s_hi = DIALS["subsistence"]
plt.figure(figsize=(6.5, 5))
im = plt.imshow(fi_grid, origin="lower", aspect="auto", cmap="RdYlGn_r", extent=[d_lo, d_hi, s_lo, s_hi], vmin=0, vmax=1)
cs = plt.contour(np.linspace(d_lo, d_hi, g), np.linspace(s_lo, s_hi, g), fi_grid, levels=[targets["food_insecurity"]["target"]], colors="black")
plt.clabel(cs, fmt="target %.2f")
plt.colorbar(im, label="farm households food-insecure")
plt.xlabel("drought strength"); plt.ylabel("cost of living per quarter")
plt.title("Hunger depends on both dials together"); plt.show()
""")

md(r"""
The black line is every combination that hits the real-world hunger rate. A whole **line** of settings fits, not a single point: harsher droughts can be traded against lower living costs. That's *equifinality* from earlier: the data can't separate the two dials along that line. Part 4's backwards network will put error bars on exactly this.
""")

md(r"""
## 6. Finding the best settings

Same score as part 1 (squared gaps to the 22 census urban shares, plus food insecurity). Two ways to search with the emulator:

**(a) Brute force:** score the million random settings above and keep the best.

**(b) Turning the dials downhill:** because a neural network is built from smooth pieces, PyTorch can work out how the score changes as each dial moves (the **gradient**), just as it did for the weights during training. So we start somewhere, turn every dial a little in the direction that lowers the score, and repeat: *gradient descent* on the dials instead of the weights. We start from 64 random places at once and keep the best.
""")

code(r"""
urban_target = np.array([targets["urban_share_2018"][r] for r in regions])
fi_target = targets["food_insecurity"]["target"]
FI_WEIGHT = 1.0
ui = [OUTPUTS.index(c) for c in urban_cols]; fj = OUTPUTS.index("s_fi_ag")
# population shares (v2 only), compared on a log scale so small regions count too
# only the regions listed under "_use" are scored: the others start (1985) too far from the census to judge migration by
pop_scored = targets.get("population_share_2018", {}).get("_use", regions)
pj = [OUTPUTS.index("s_pop_" + r) for r in pop_scored] if pop_cols else []
pop_target = np.array([targets["population_share_2018"][r] for r in pop_scored]) if pop_cols else np.ones(1)
POP_WEIGHT = 0.25 if pop_cols else 0.0

def pop_term(out):
    if not pj: return 0
    return POP_WEIGHT * ((np.log(np.clip(out[:, pj], 1e-4, None)) - np.log(pop_target)) ** 2).mean(1)

# census migration (v2): the move rate on a log scale (the model was ~5x too mobile), net moves per head of an average region (national population / 22) as they are
MOVE_WEIGHT, NET_WEIGHT = (0.25, 1.0) if mig_cols else (0.0, 0.0)
if mig_cols:
    mvj = OUTPUTS.index("s_move_rate"); nj = [OUTPUTS.index("s_net_" + r) for r in regions]
    move_target = targets["migration_2018"]["move_rate"]["target"]
    net_target = np.array([targets["migration_2018"]["net_lifetime"][r] for r in regions])

def mig_term(out):
    if not mig_cols: return 0
    return (MOVE_WEIGHT * (np.log(np.clip(out[:, mvj], 1e-5, None)) - np.log(move_target)) ** 2
            + NET_WEIGHT * ((out[:, nj] - net_target) ** 2).mean(1))

def score_np(out):
    return ((out[:, ui] - urban_target) ** 2).mean(1) + FI_WEIGHT * (out[:, fj] - fi_target) ** 2 + pop_term(out) + mig_term(out)

# (a) brute force over the million
s = score_np(preds)
best_a = million[s.argmin()]

# (b) gradient descent on the dials, from 64 starting points
ym, ys_ = T(y_mean), T(y_std); ut = T(urban_target)
z = torch.randn(64, len(dials), device=device, requires_grad=True)          # sigmoid(z) keeps dials inside 0..1
opt = torch.optim.Adam([z], lr=0.05)
for step in range(600):
    out = model(torch.sigmoid(z)) * ys_ + ym
    loss_each = ((out[:, ui] - ut) ** 2).mean(1) + FI_WEIGHT * (out[:, fj] - fi_target) ** 2
    if mig_cols: loss_each = loss_each + MOVE_WEIGHT * (torch.log(out[:, mvj].clamp(min=1e-5)) - np.log(move_target)) ** 2 + NET_WEIGHT * ((out[:, nj] - T(net_target)) ** 2).mean(1)
    if pj: loss_each = loss_each + POP_WEIGHT * ((torch.log(out[:, pj].clamp(min=1e-4)) - T(np.log(pop_target))) ** 2).mean(1)
    opt.zero_grad(); loss_each.sum().backward(); opt.step()
best_b = torch.sigmoid(z[loss_each.argmin()]).detach().cpu().numpy()

to_dials = lambda d01: {d: round(float(lo[i] + d01[i] * (hi[i] - lo[i])), 3) for i, d in enumerate(dials)}
runs["score"] = score_np(runs[OUTPUTS].values)
table = pd.DataFrame({
    "best of 4,000 real runs": {**{d: runs.loc[runs.score.idxmin(), "p_" + d] for d in dials}, "score": runs.score.min()},
    "(a) emulator, 1M random": {**to_dials(best_a), "score": s.min()},
    "(b) emulator, gradient": {**to_dials(best_b), "score": loss_each.min().item()},
}).round(4)
table
""")

md(r"""
## 7. Trust, but verify

The emulator *claims* those settings fit well, but it's only an imitation. So now we run the **real simulation** at the gradient-search settings, 5 times with different seeds, and compare. (This takes about half a minute.)
""")

code(r"""
best_params = to_dials(best_b)
res = subprocess.run(["node", MODEL.get("run_one", "run_one.mjs"), json.dumps(best_params), "5"] + ([MODEL["preset"]] if MODEL["preset"] else []),
                     capture_output=True, text=True, check=True)
real = json.loads(res.stdout)["mean"]
real_vec = np.array([real[c[2:]] for c in OUTPUTS])
emu_vec = emulate(best_b[None, :])[0]
real_score = score_np(real_vec[None, :])[0]
print(f"score predicted by emulator: {score_np(emu_vec[None, :])[0]:.4f}")
print(f"score of the real model:     {real_score:.4f}   (best of the 4,000 real runs: {runs.score.min():.4f})")
print(f"food insecurity: emulator {emu_vec[fj]:.3f}, real {real_vec[fj]:.3f}, target {fi_target}")

fig, ax = plt.subplots(figsize=(6, 6))
ax.scatter(urban_target, real_vec[ui], label="real model at these settings", color="#4d9fd6")
ax.scatter(urban_target, emu_vec[ui], label="emulator's prediction", marker="x", color="#d9822b")
for r, x, y in zip(regions, urban_target, real_vec[ui]):
    ax.annotate(r, (x, y), fontsize=7, xytext=(3, 2), textcoords="offset points")
m = max(urban_target.max(), real_vec[ui].max()) * 1.1
ax.plot([0, m], [0, m], color="grey", ls="--"); ax.legend(fontsize=8)
ax.set_xlabel("census 2018 urban share"); ax.set_ylabel("model town-jobs share"); ax.set_title("Calibrated model vs census")
plt.show()
""")

md(r"""
**What to notice.**
* The emulator's prediction and the real model should agree closely. If they didn't, we'd need more training runs near this spot: a standard next round, and the idea behind *Bayesian optimisation*.
* The calibrated score should be at least as good as the best of the 4,000 real runs, found in seconds rather than hours.
* Look at the dials it chose: several sit at the very **edge** of their range (drought strength at its maximum, moving cost at its maximum, how often people reconsider at its minimum). That can mean two different things. Either the best answer really lies outside the range we sampled (worth widening it next round), or the dial barely affects the score, so the search drifts to a wall without much gain. Part 1 found moving cost and reconsidering hardly matter, so for those it's the second. Part 3 will make this distinction rigorous.
* The regional pattern still can't match the census: the capital and port regions stay too rural. As part 1 found, that's a **missing mechanism** (town jobs pay the same everywhere), not a calibration failure. A good next experiment would be giving each region its own town-wage multiplier, which adds 22 dials. Brute force would collapse at that size; an emulator could cope.
""")

code(r"""
torch.save({"state_dict": {k: v.cpu() for k, v in model.state_dict().items()}, "dials": DIALS, "outputs": OUTPUTS,
            "y_mean": y_mean, "y_std": y_std, "hidden": 128, "layers": 3}, "emulator.pt")
json.dump({"params": best_params, "score_real": float(real_score)}, open("calibrated_settings.json", "w"), indent=2)
print("saved emulator.pt and calibrated_settings.json:", best_params)
""")

md(r"""
### Where next

**Part 3** is the honesty check: we'll secretly pick dial settings, run the real model with them, pretend the result is "the census", and see whether this pipeline recovers the settings we hid. It's the standard way to find out which dials calibration can and can't pin down, before trusting it on real data.
""")

nb["cells"] = C
nb["metadata"]["kernelspec"] = {"name": "python3", "display_name": "Python 3", "language": "python"}
nbf.write(nb, sys.argv[1])
print("wrote", sys.argv[1])
