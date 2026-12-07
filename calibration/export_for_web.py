"""export_for_web.py: pack the calibration results for the website's /calibration page.

Reads emulator.pt (part 2), hidden_truth_summary.json and data/truth_recovery.csv (part 3),
backward_summary.json (part 4, if present),
calibrated_settings.json and targets.json, and writes public/calibration/data.json.
The page runs the emulator itself in the browser, so the network's weights go in too.

    python -I calibration/export_for_web.py
"""
import json
import os

import numpy as np
import pandas as pd
import torch

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "..", "public", "calibration", "data.json")
r5 = lambda a: np.round(np.asarray(a, dtype=float), 5).tolist()

saved = torch.load(os.path.join(HERE, "emulator.pt"), weights_only=False)
sd = saved["state_dict"]
layers = []
for k in sorted({k.rsplit(".", 1)[0] for k in sd}, key=lambda s: int(s.split(".")[1])):
    layers.append({"W": r5(sd[k + ".weight"].numpy()), "b": r5(sd[k + ".bias"].numpy())})

targets = json.load(open(os.path.join(HERE, "targets.json")))
summary = json.load(open(os.path.join(HERE, "hidden_truth_summary.json")))
calibrated = json.load(open(os.path.join(HERE, "calibrated_settings.json")))
recovery = pd.read_csv(os.path.join(HERE, "data", "truth_recovery.csv"))
dials = list(saved["dials"])

data = {
    "dials": {d: list(r) for d, r in saved["dials"].items()},
    "outputs": [c[2:] for c in saved["outputs"]],
    "y_mean": r5(saved["y_mean"]), "y_std": r5(saved["y_std"]),
    "layers": layers,                                    # Linear -> SiLU -> ... -> Linear
    "targets": {"urban": {k: v for k, v in targets["urban_share_2018"].items() if not k.startswith("_")},
                "food_insecurity": targets["food_insecurity"]["target"]},
    "sensitivity": summary["sensitivity"],
    "recovery": {"census": summary["census"], "with_move_rate": summary["with_move_rate"]},
    "truths": {d: {"true": r5(recovery[f"true_{d}"]), "low": r5(recovery[f"low_{d}"]), "high": r5(recovery[f"high_{d}"])} for d in dials},
    "band": {k[2:]: round(v, 4) for k, v in summary["band"].items()},
    "real": {"settings_within_bands": summary["real_settings_within_bands"],
             "closest_worst_gap": round(summary["real_closest_worst_gap"], 3),
             "truths_within_bands_median": summary["fake_settings_within_bands_median"]},
    "calibrated": calibrated["params"],
}
# part 4: the backwards network, if its notebook has been run
bpath = os.path.join(HERE, "backward_summary.json")
if os.path.exists(bpath):
    b = json.load(open(bpath))
    data["backward"] = {"vs_part3": b["truths_vs_part3"], "real_census": b["real_census"],
                        "test_inside": b["test_check"]["emulator-boosted: truth inside"]}
os.makedirs(os.path.dirname(OUT), exist_ok=True)
json.dump(data, open(OUT, "w"), separators=(",", ":"))
print(f"wrote {os.path.relpath(OUT)} ({os.path.getsize(OUT) / 1024:.0f} KB)")
