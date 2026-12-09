# Phase A: bringing the sim closer to Roland's MATLAB model

What we copied from `rolsmith/MIDAS-Madagascar`, branch `Livestock_implementation` (commit 60da5a9, 2026-11-13), what looked doubtful, and what we did about it. File and line references are to that commit.

Every change is a switch in `public/js/sim.js`, and the defaults keep the website's old behaviour. A test confirms that the default settings give results identical to the pre-phase-A sim, number for number. `ROLAND_2026` in `sim.js` turns all of phase A on at once: the MATLAB-faithful choice of every switch. `ROLAND_2026_FIXED` is the same with our fixes for D1, D12, D13/D14 and D15. It has since been superseded by `INTENDED` (see `intended_model.md`), which replaces those fixes with the model's intended mechanisms and is the one the v2 calibration uses.

## What phase A copies

| # | Mechanism | MATLAB | Switch |
|---|---|---|---|
| 1 | Job table from his current `utility_layers_v1.csv` | `Data/utility_layers_v1.csv` | `jobTable: "roland2026"` |
| 2 | Regional cap on town jobs, from the 2018 census | `Data/nonag_capacity_by_region.csv`, `midasMainLoop.m` 440–530, `choosePortfolio.m` 1070–1100 | `townCaps: true` |
| 3 | A move or new job is blocked only if it would leave you in debt | `choosePortfolio.m` 585–640 | `afford: "liquidity"` |
| 4 | Expectations weight recent years most, plus a shock from a recent year | `formExpectation.m`, arm 4 | `expect: "decay"` |
| 5 | School is valued by the skilled job it leads to | `choosePortfolio.m` 516–537 ("aspirational chunk") | `aspire: "matlab"` |

## Doubts found, and what we did

**D1. Full jobs are only checked after the choice is made.** In `choosePortfolio.m` (around line 1090) the agent chooses where to go and what to do, valuing every job as if it had a place free. It then pays the moving and entry costs and moves. Only then are the full jobs removed from its portfolio. The original comment says "this could be an unlucky agent that shows up and doesn't get what they dreamed of". That can be read as people moving to town to look for work. But it also means a full town keeps attracting migrants, who arrive and find no job.
*We offer both:* `slotCheck: "after"` copies MATLAB, and `slotCheck: "before"` only lets agents choose jobs that have a place free. `ROLAND_2026` uses `"after"`. First jobs at age 15 always go to open places only: MATLAB hands out first jobs by a different, partly random rule, so there is nothing exact to copy.

**D2. The starting population ignores the caps.** `buildWorld.m` sets every job to full (`hasOpenSlots` all false) before the first jobs are handed out. So `assignInitialLayers` is called without the cap for the 1985 population, and only newborns are capped. Because people keep jobs they already hold (the incumbency exemption), any 1985 overflow is never removed except by death or moving.
*We cap the 1985 population too.* Copying this looked like copying a side effect, not a decision.

**D3. Town places add up to 4/3 of the census share.** `createUtilityLayers.m` (lines 1140–1146) adds `unskilled2`'s capacity to `unskilled1`'s, because `unskilled2` requires `unskilled1`. The comment says this is because "an agent occupying layer X is also counted against all X's prerequisites". But the counting code (`midasMainLoop.m` line 1055) counts an agent only in the jobs it currently holds. So with the equal-thirds split, the places are: `unskilled1` 2/3, `unskilled2` 1/3 and `skilled` 1/3 of the census share. That is 4/3 in total. Separately, one person can hold two town jobs (two 0.5-time jobs), so places are not the same as people.
*We offer both:* `capPrereqSum: true` copies MATLAB. `ROLAND_2026` leaves it `false`, so each job gets its census third. This needs Roland's view.

**D4. Migrants bring their own jobs.** With `dynamicNExpected = true`, a region's town places are recalculated every quarter as its census share times its *current* working-age population. Every arrival in Analamanga adds 0.4 of a town place there. This pulls people towards regions that are already busy. In an earlier test in our sim, this concentrated people in the high-capacity regions (correlation +0.69).
*We offer both:* `capBase: "regional"` copies MATLAB and is what `ROLAND_2026` uses. `capBase: "fixed"` (the website's behaviour) uses each region's 1985 working-age population, scaled up as the whole country grows. *Seen in testing:* raising the town wage from 1.07 to 4 drew people into the high-capacity regions, and the total number of `unskilled1` places grew by 80% (202 to 364).
*Confirmed by the first v2 calibration (2026-12-09):* the calibration found dials (town wage ×1.9, town jobs ×2.6, decisions 26% of quarters, near-free moves) that fit the regional town-job shares well (RMSE 0.056, correlation 0.85) **by moving 86% of the population into Analamanga** (12.5% in 1985). Every arrival adds town places, so the capital grows without limit. The score never looked at where people live, so the calibration exploited the runaway. With `capBase: "fixed"` the same dials put 24% there. **That v2 result was not usable** (archived in `v2/fixed_attempt/`). Done since: `INTENDED` uses `capBase: "fixed"`, and the v2 calibration adds each region's share of the 2018 population to its targets.

**D5. The capacity data and the calibration target measure different things.** Town places come from the share of people in *non-farming households* (census thematic report 16). The calibration target is the census *urban* share. Roland's own note in `readParameters.m` says 46% of urban households farm. So even a perfect model shouldn't match the urban-share target exactly. The two sets of numbers are close in some regions and far apart in others: Analamanga is 40.7% non-farming against 37.8% urban, Androy 2.7% against 9.6%, and Melaky 3.2% against 10.9%.
*Not changed yet.* It affects how we score the calibration, not the sim. We should consider calibrating against the non-farming share instead, or as well.

**D6. Skilled jobs get a third of all town places.** Roland states the equal three-way split as an assumption. It gives `skilled` 13.6% of Analamanga's working-age population.
*Copied as is.* It is flagged in Roland's own file.

**D7. The expectation decay is per year in the code but per quarter in the comment.** `readParameters.m` line 463 says `expectationDecayRate = 0.05` gives a half-life of "ln(2)/lambda quarters (~14 q)". But `formExpectation.m` applies the decay to the age of each *year* (`cycleAges`), so the half-life is about 14 *years*. Agents therefore remember most of the period since 1985 almost equally.
*We copy the code* (decay per year), because that is what produced Roland's results, and use the parameter `expectDecay`. Setting it to 0.2 (about the 14-quarter half-life the comment describes) is a single change to test.

**D8. The industrial crop changed a lot.** It went from income 25 with the large-farm entry cost to income 5 with no entry cost and a hard cap (6% of the population in every region). It is now the worst-paying job and the only farming job with a cap. Roland's backup files (`.preindustrial`, `.preindustrial2`) show this was a deliberate step.
*Copied as is.*

**D9. Places go to whoever happens to decide first.** Roland states this plainly (`midasMainLoop.m` 505–515). Agents decide in a random order each quarter, so it works as a lottery, not a labour market.
*Copied.* Our agents already decide in a random order each quarter.

**D10. Different drought data (not in phase A).** His observed-period drought uses ERA5 SPEI-6 at each crop's harvest month (`observed_spei_harvest.csv`). Ours uses CEDA SPEI-6 read at the harvest month. The formula is the same (`GRMA + droughtScale × SPEI`, clipped to `[min yield, 1]`), and so are the harvest months once the job table is synced. The SPEI values may differ.
*Left for later.*

**D11. MATLAB's capacity scale multiplies every job, not just town jobs.** `nonAgCapacityScale` is described as setting "the national LEVEL" of off-farm work. But `midasMainLoop.m` multiplies the whole capacity matrix by it, so farm jobs get more or less crowded too. Lowering it squeezes farm incomes as well as town places.
*Ours (`capScale`) scales the census town places only,* which is what the description says it should do.

**D12. Checking after the choice interacts with how often people decide.** In MATLAB agents reconsider often (`pChoose`, sampled between 0.2 and 0.9 per quarter), so an agent who arrives to find no job soon decides again. Ours reconsider rarely (calibrated `decisionRate` is 0.02 a quarter). *Seen in testing:* `"after"` tripled the move rate (0.023 against 0.008 for `"before"`) and left 0.4% of adults with no job at all; once school is valued (D13), 7–47%.
*Our first fix* (`ROLAND_2026_FIXED`): `slotCheck: "before"`, and `jobSearch: true`: with caps on, an adult with no job reconsiders every quarter instead of 2% of quarters. *Superseded* in `INTENDED` by a fallback job in every region plus the chance of a place in the decision (V1, V2 in `intended_model.md`).

**D13. Our agents never chose school (our gap, not MATLAB's).** School pays nothing while you are in it, and our agents didn't value what it leads to. MATLAB does: a portfolio has a near-term chunk (school, for its duration) and then an "aspirational chunk", valued at the average income of the job it leads to for the rest of the planning horizon (`choosePortfolio.m` 516–537, `aspirationalPortfolio.m`). *Seen in testing:* nobody was in school in 2018, only about 50 of 4,200 adults had finished it, and only 21% of skilled places were taken.
*Fixed, two ways:* `aspire: "matlab"` adds the skilled income for the discounted years after school ends, as MATLAB does. That ignores whether a skilled place will be free, and **over half of all adults then go to school** (2,300 of 4,200 had finished by 2018, for 230 skilled places). `aspire: "chance"` multiplies it by the chance of a place, places ÷ (holders + students) in that region, so school fills up only as far as there's a future in it. *Seen in testing:* 14% of adults have finished school, skilled places are 93% full, and about 200 are in school. `ROLAND_2026_FIXED` uses `"chance"`.

**D14. Nothing makes an agent leave school when it ends (MATLAB too).** In MATLAB the portfolio stays at its first row until the agent next decides (`midasMainLoop.m` 860, 1028); finishing school doesn't trigger a decision. With our calibrated decision rate (2% a quarter), graduates stayed "in school", earning nothing, for decades: we found 35-year-olds with 20 years of school.
*Fixed whenever `aspire` is on:* finishing school, or turning 23 while in it, triggers a decision. That one is in both presets.

**D15. Children inherit nothing.** A graduate who finds the skilled jobs full has been four years without income, is in debt, and under the liquidity rule can't pay a farm's entry cost, even if their family farms.
*We offer* `familyPlot: true`: a child inherits its mother's small-farm access (the family plot). It helps a little (jobless 4.2% to 2.1% with `"before"`); `jobSearch` does the rest. In `ROLAND_2026_FIXED`; *superseded* in `INTENDED` by the fallback job (V1).

**D16. A bug in our own sim: agents whose job is no longer open to them could never change.** When none of an agent's current jobs is still allowed (school past 22, or no job at all), its current value was minus infinity, which made the "need a 25% gain" margin infinite, so it never accepted anything. Fixed for all settings: such an agent takes the best option it can afford. This doesn't change the default sim's results (checked: identical), because there nobody was ever in that position.

## Test results

Run at the calibrated dials from step 2, 4 seeds each, 2018. Gaps are model minus census urban share.

| Switches | National urban | Food insecure | Moves / yr | Correlation with census (22 regions) | Analamanga | Diana | Boeny | Atsimo-Andrefana | Menabe |
|---|---|---|---|---|---|---|---|---|---|
| Old sim (default) | 0.143 | 0.33 | 0.007 | **0.08** | −0.20 | −0.31 | −0.26 | +0.30 | +0.04 |
| Job table only | 0.207 | 0.36 | 0.009 | 0.13 | −0.14 | −0.28 | −0.14 | +0.41 | +0.18 |
| Liquidity only | 0.144 | 0.33 | 0.007 | 0.09 | −0.20 | −0.30 | −0.24 | +0.29 | +0.01 |
| Decay expectations only | 0.136 | 0.33 | 0.007 | 0.09 | −0.21 | −0.33 | −0.25 | +0.28 | +0.02 |
| Job table + caps, after | 0.052 | 0.40 | 0.023 | 0.76 | −0.21 | −0.32 | −0.29 | −0.10 | −0.16 |
| Job table + caps, before | 0.044 | 0.40 | 0.010 | 0.88 | −0.21 | −0.27 | −0.28 | −0.09 | −0.16 |
| **All of ROLAND_2026** | 0.048 | 0.40 | 0.023 | **0.83** | −0.22 | −0.29 | −0.29 | −0.09 | −0.16 |
| ROLAND_2026, check before | 0.041 | 0.41 | 0.008 | 0.88 | −0.21 | −0.26 | −0.28 | −0.09 | −0.16 |
| ROLAND_2026, fixed capacity base | 0.042 | 0.41 | 0.023 | 0.83 | −0.25 | −0.25 | −0.26 | −0.05 | −0.16 |
| ROLAND_2026, prerequisite sum | 0.071 | 0.40 | 0.022 | 0.84 | −0.16 | −0.27 | −0.24 | −0.05 | −0.16 |

After the school fixes (D13–D16). "Jobless" is the share of adults with no job in 2018.

| Switches | National urban | Food insecure | Moves / yr | Jobless | Correlation | Analamanga | Diana | Boeny | Atsimo-Andrefana | Menabe |
|---|---|---|---|---|---|---|---|---|---|---|
| ROLAND_2026 without school value | 0.047 | 0.40 | 0.023 | 0.4% | 0.83 | −0.22 | −0.28 | −0.30 | −0.09 | −0.16 |
| ROLAND_2026 (school valued as MATLAB) | 0.103 | 0.62 | 0.010 | **47%** | 0.84 | −0.18 | −0.21 | −0.24 | −0.07 | −0.10 |
| ROLAND_2026, school by chance of a place | 0.090 | 0.43 | 0.020 | 7.8% | 0.70 | −0.17 | −0.18 | −0.26 | −0.06 | −0.10 |
| **ROLAND_2026_FIXED** | 0.065 | 0.43 | 0.009 | 0.5% | 0.81 | −0.14 | −0.23 | −0.27 | −0.07 | −0.12 |
| FIXED, town wage ×2 | 0.082 | 0.43 | 0.011 | 3.0% | 0.84 | −0.10 | −0.20 | −0.22 | −0.06 | −0.12 |
| FIXED, town jobs ×2 | 0.133 | 0.39 | 0.011 | 0.4% | **0.91** | 0.00 | −0.07 | −0.14 | −0.01 | −0.10 |
| FIXED, both ×2 | 0.188 | 0.35 | 0.014 | 2.5% | 0.91 | +0.05 | −0.05 | −0.10 | +0.02 | −0.10 |

The number of town jobs (`capScale`) moves the national level a lot, and the regional pattern stays right. The town wage on its own does little once the places are full. So the v2 calibration (`calibration/v2/`) adds `capScale` as a dial, range 0.5–4.

What this shows:
- **The census caps fix the regional pattern.** Correlation with the census rises from 0.08 to about 0.85, and Atsimo-Andrefana's big excess (+0.30) disappears.
- **The national level is now far too low,** but these dials were tuned for the old sim. Part of the shortfall is D13 (skilled places can't be filled), and part is that town jobs aren't attractive enough at this town wage: `unskilled1` is full in only 4 of 22 regions.
- **Run time is unchanged:** about 3.4 seconds per run on one core. With 11 runs in parallel each takes about 6.7 s, so 4,000 runs take about 40 minutes.

## Cross-check with the 8 December code review

A separate read-only review of the decision code ("MIDAS-Madagascar: how an agent decides", 8 December 2026, private copy in `docs/`) logged faults E008–E014 and improvements I1–I12 against Jack's `dev` branch, which is essentially the code read here. How the two line up:

| Here | There | |
|---|---|---|
| D7 decay per year, not quarter | E010 | Same finding |
| D13 "chance" valuation of school | E012: the chance of a place is computed (`expectedProbOpening`) but never used | Same problem, found independently; our `aspire: "chance"` is one way to use it |
| D1, D12, D15 movers lose full jobs and sit jobless | I12: a fallback layer, always open, paying little | Same problem. Their fix (a fallback job everywhere) is cleaner than ours (check first + job search + family plot) |
| D14 nothing makes you leave school | I5: pChoose ignores circumstances | Same root: decisions don't respond to events |
| Moving costs don't matter (calibration part 3) | E013, I10: a median neighbouring move costs under a third of a quarter's food | Agree; explains why movingCost is unidentifiable |
| Three dials barely matter (part 3) | Open item 4: earlier calibrations sampled inert or mis-scaled parameters | Agree in spirit |
| Rural/urban switch within a region (user's idea) | I4: a rural and urban node per region | Same idea |
| `paid` flags valid everywhere | I7: land access paid once is valid everywhere | Same feature in our sim |
| D2, D3, D4, D5, D11 (capacity: 1985 uncapped, 4/3 sum, migrants bring jobs, non-farm vs urban, scale hits farms) | — | Not in that review, which covers the decision, not capacity. D4 is the one that broke our first v2 calibration |
| — | E005, E007, E014: the prospect-theory score flips sign or gives NaN when rValue > 1 (13–88% of agents at calibrated bounds) | Not in our sim (we value income linearly). Do not copy that score without a fix |
| — | E002, E008, E009, E011: wrong portfolio's costs, wrong place's history, random learning clipped, gap fill across seasons | Not applicable: our agents don't keep per-agent knowledge |
| — | I9: regional living costs, also in the decision | Not in our sim; a candidate dial alongside regional town wages |
| — | I11: no margin for moving, so forecast noise becomes churn | Ours has a 25% margin (`inertia`), a simplification that already does this |

## Already fine in our sim

- **Affordability:** MATLAB's old credit test was a cash reserve requirement that, as Roland notes, scaled the wrong way. Ours was already the borrowing-allowance version Roland says was intended. Phase A swaps it for his newer rule: you can't go into debt to move.
- **Rural to urban switching within a region:** already happens, with no moving cost.
