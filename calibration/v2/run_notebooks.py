"""Build notebooks 2-4 into this folder and run them here, so they calibrate
the v2 model (model.json) from v2's own data/ without touching the published
v1 files one level up.

    py -3.10 -I calibration/v2/run_notebooks.py [parts]  (needs data/runs.csv, noise.csv, truths.csv)

The notebooks' text was written for v1; their numbers and charts are v2's.
"""
import os, subprocess, sys, time
import nbformat
from nbclient import NotebookClient

HERE = os.path.dirname(os.path.abspath(__file__))
BUILDERS = os.path.join(HERE, "..", "notebook_builders")
# without model.json the notebooks quietly fall back to v1's six dials
if not os.path.exists(os.path.join(HERE, "model.json")):
    sys.exit("model.json is missing from " + HERE)

ONLY = [int(a) for a in sys.argv[1:]] or [2, 3, 4]      # e.g. "4" reruns part 4 only
for n, name in [(2, "02_emulator"), (3, "03_hidden_truth"), (4, "04_backwards_network")]:
    if n not in ONLY: continue
    path = os.path.join(HERE, name + ".ipynb")
    subprocess.run([sys.executable, "-I", os.path.join(BUILDERS, f"build_nb0{n}.py"), path], check=True)
    nb = nbformat.read(path, as_version=4)
    t0 = time.time()
    NotebookClient(nb, timeout=3600, kernel_name="python3", resources={"metadata": {"path": HERE}}).execute()
    nbformat.write(nb, path)
    print(f"ran {name} in {time.time() - t0:.0f}s")
