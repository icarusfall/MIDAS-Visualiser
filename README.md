# MIDAS Visualiser

An interactive, god-game-style explainer for **[MIDAS-Madagascar](https://github.com/rolsmith/MIDAS-Madagascar)**: an agent-based model of climate-driven migration in Madagascar (Cornell's MIDAS model, adapted by a University of East Anglia team).

Thousands of simulated people live across Madagascar's 22 regions from 1985 to 2085. They farm or take town jobs, share money with family and friends, have children, and move when it looks worth it, or when hunger forces them to. Drought, crop yields, births and deaths come from the real input data in the MIDAS repo.

**This is an illustrative re-implementation, not the research model.** It follows the MIDAS rules in simplified form and is not calibrated, so its numbers are a story, not a forecast.

## What's in it

- A Mapbox map (satellite + 3D terrain, or a dark vector basemap) with every simulated person as a dot, coloured by how they earn a living. Moves are drawn as arcs, with red arcs for moves forced by hunger.
- **Map lenses:** rain vs normal (SPEI-6), harvest, hunger, population growth, wealth.
- **Advisor:** a 10-step guided tour of how the model works.
- **Region and person inspector:** click a region or a dot.
- **Charts:** jobs, moves per year, hunger and trapped people over the century.
- **Rules:** the model's main unknowns as sliders, plus presets for "tuned for this demo" and "MIDAS defaults".
- **Two looks:** *Retro* (1990s god game) and *Modern*. Toggle with the ◐ button.

## Run locally

```bash
npm start            # serves on http://localhost:3000
```

Put a Mapbox **public** token (starting `pk.`) in a `.env` file:

```
MAPBOX_TOKEN=pk.xxxxx
```

Without a token the site falls back to MapLibre with a plain basemap. `.env` is git-ignored.

## Deploy on Railway

1. In Railway: **New Project → Deploy from GitHub repo →** this repo. Railway detects Node and runs `npm start`.
2. In the service's **Variables** tab add `MAPBOX_TOKEN` = your public token.
3. In **Settings → Networking**, click **Generate Domain**.
4. In your Mapbox account, restrict the token to that domain (Mapbox public tokens are visible in the browser by design; a URL restriction stops others reusing it).

No dependencies, no build step. The server (`server.js`) is a ~60-line static file server that also serves `/config.js` with the token.

## Data

`public/data/midas.json` is built from the `Data/` folder of a local clone of MIDAS-Madagascar:

```bash
python -I scripts/build_data.py ../MIDAS-Madagascar
```

It bundles region outlines (simplified), 1985 population (GHS-POP), SPEI-6 monthly 1981–2085 (measured to 2022, SSP2/SSP5 projections after), GRMA crop yield factors, the table of ways to earn a living (`utility_layers_v1.csv`), and WCDE national survival and fertility rates.

## How the browser model maps onto MIDAS

| Here (`public/js/sim.js`) | MIDAS file |
|---|---|
| Jobs, time budget, prerequisites, entry costs, regional limits | `createUtilityLayers.m`, `utility_layers_v1.csv` |
| Crowding lowers income (subsistence share protected) | `createUtilityLayers.m`, section 2 |
| Harvest = GRMA yield + drought scale × SPEI at harvest month | `createUtilityLayers.m` |
| Births and deaths from national SSP rates | `buildDemography.m`, `midasMainLoop.m` |
| Social network, income sharing | `midasMainLoop.m`, `createNetwork.m` |
| Compare regions known via contacts; moving + access costs; credit limit; trapped | `choosePortfolio.m`, `createMovingCosts.m` |
| Year-end food insecurity; distress overlay (variant A) | `midasMainLoop.m`, `checkDistressTrigger.m` |

**Simplifications:**
- Expectations are a rolling two-year average (MIDAS samples past cycles).
- Portfolios have at most three jobs.
- Each decision considers home, contacts' regions and one random region.
- Job capacity grows with national population (MIDAS keeps it fixed).
- Children don't work or pay living costs.
- Young people get a free starting job at 15 (MIDAS assigns one at birth).
- A 25% improvement is needed before someone switches.

Defaults for drought strength, living costs and town wages are picked from inside the real calibration ranges so that hunger and moves are visible. The "MIDAS defaults" preset restores Roland's pre-calibration values.
