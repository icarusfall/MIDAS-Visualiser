# Towards the intended model

Written 9 December 2026. It draws on three sources:
- our own review, `matlab_review.md` (D1–D16), with test runs in the visualiser;
- the 8 December decision-process review ("MIDAS-Madagascar: how an agent decides", faults E002–E014, improvements I1–I12);
- Roland's discussion of that review, where he decided several points himself (both are private copies in `docs/`).

Part 1 is what we change in the visualiser so that it follows what the model is *meant* to do, not what the MATLAB currently does. Part 2 is a set of changes Roland could make to the MATLAB, grouped so that each group can be done and tested on its own.

## What the discussion settled

Roland's decisions in the discussion, which we take as the intended model:

| Topic | Decision | Ref |
|---|---|---|
| Fallback work | Every place should have a basic livelihood that is always open and pays less as more people take it: subsistence farming in the countryside, informal work in towns. A mover who finds the chosen job full falls back on it. | I12 |
| Distress moves | A household forced out goes to the cheapest move among places it *knows* (family networks can carry people far), does fallback work for one quarter, then makes a normal decision. It still doesn't need to afford the move. | I6 |
| Who reviews their options | Hardship and repeated shocks should raise the chance of reviewing your options (the aspiration side of distress), not only force a move. | I5 |
| Recency | Expectations should respond to recent years: a half-life of about 14 *quarters*, as the comment says, not the 14 years the code gives. | E010 |
| The chance of getting a job place | Comments in the MATLAB say agents weigh expected income by their chance of getting a place. The code computes that chance but never uses it. | E012 |
| Land and education | Land access should belong to a place; education can stay national. | I7 |
| Livelihood attachment | Sensible, and keep it. Its strength should be expressed in income, not as a share of the score. | E014 |
| Town and country | A rural and an urban node in each region (44 places), to be weighed properly. | I4, (viii) |
| Living costs | Should enter the decision, and eventually vary by region and between town and country. | I9 |

Two things the discussion confirms about how close our visualiser already is:
- **The scoring formula:** we never copied the prospect-theory formula, which flips sign or breaks when the risk-aversion value is above 1 (E005, E007). Our agents value income at face value, which is the "always well-defined" end of Roland's options. That stays.
- **Moving needs a clear gain:** the MATLAB moves for any gain at all, so forecast noise becomes churn (I11). Ours requires a 25% gain (`inertia`), which is the margin the review recommends.

One difference to bear in mind: MATLAB agents review their options 20–85% of quarters (calibrated pChoose). Our calibration puts that at 2%, the bottom of our range. Our 25% margin does part of the job that frequent reviews plus attachment do there.

## Part 1: changes to the visualiser

Each change is a switch, as in phase A, and the defaults keep the website's current behaviour (checked: identical results). Together they make the `INTENDED` preset in `sim.js`, the model the v2 calibration uses. All seven were built on 9 December.

| # | Change | Replaces or fixes | As built |
|---|---|---|---|
| V1 | **Fallback work in every region** (`fallback`): open to everyone, no entry cost, no cap, pay falling as more people do it | `jobSearch`, `familyPlot` (D12, D15); I12 | Pays 0.9 of a year's food need at normal crowding (`fallbackShare`). It's never combined with other work and counts as farming in the food-security figures. A first version paid a fixed 4 a year, under half the food need, which trapped people in repeated distress moves. |
| V2 | **Chance of a place** (`placeOdds: "informed"`): the expected income from a capped job is multiplied by the chance of getting a place | `slotCheck` (D1); E012 | The MATLAB's intended rule (`expectedProbOpening`): 1 if a place is open, otherwise a guess between 0 and 0.4. Nobody is barred from trying; the unlucky do fallback work. School keeps its own rule (places ÷ holders plus students, D13). |
| V3 | **Distress moves as Roland specified** (`distressMode: "nearest"`): nearest known region, fallback work, a normal decision the next quarter | the old distress rule (best option elsewhere) | Needed Roland's trigger too (`distressRule: "shortfall"`, his Variant F): forced out when, after using up its savings, the household still can't cover more than half the year's food. Our old trigger, three years of losing money, sent 14% of people moving every year. |
| V4 | **Hardship raises the chance of reviewing options** (`hardshipReview`) | I5 | After a food-insecure year the chance is multiplied by this. It's a calibration dial, ×1 to ×5. |
| V5 | **Recency at the intended speed** | E010, D7 | `expectDecay` 0.2 a year, a half-life of about 14 quarters. |
| V6 | **Land belongs to a region** (`landTied`) | I7 | Farm entry costs are paid again in a new region; education counts everywhere. |
| V7 | **Town jobs don't grow with arrivals** | D4 | `capBase: "fixed"`, and the 2018 population share of each region (RGPH Tableau 2.2) is a calibration target, compared on a log scale with weight 0.25. |

Also in `INTENDED`, from phase A:
- the census caps on town jobs;
- the liquidity rule for affording a move;
- decay expectations;
- school valued by the skilled job it leads to;
- finishing school triggering a decision (D14).

At the old calibrated dials, `INTENDED` gives:
- nobody jobless;
- 18% of adults on fallback work;
- 5.5% of people moving a year, mostly distress moves;
- food insecurity 0.55;
- a regional correlation of 0.78 with the census.

With twice the town jobs, the correlation is 0.91 and Analamanga holds 17.6% of the population (census 14.1%). The recalibration retunes all of these.

**Not changed, and why:**
- **Living costs in the decision (I9):** with income valued at face value and one national cost, subtracting the cost changes no ranking. It starts to matter only once costs differ by place (V8).
- **Knowledge rules (I1, I2, E008, E009, E011):** our agents don't keep individual memories of incomes; they see region-level averages. There is nothing to fix.
- **Livelihood attachment (E014):** our 25% switching margin plays this role. An attachment to the *current trade* could be added later, valued in income terms as Roland prefers.
- **Households (I8):** later, as agreed.

## Next steps for the visualiser

1. **Done (9 December): the v2 calibration of `INTENDED`** (superseded by step 2; its outputs are in `v2/ghspop_attempt/`). It has 8 dials: the six old ones, plus `capScale` (number of town jobs, 0.5–4) and `hardshipReview` (1–5). 4,000 runs took 70 minutes.
   - **First scoring, all 22 population shares: not usable.** The sim's 1985 starting population (GHS-POP) is up to 3 times off the 2018 census in small regions (Ihorombe, Melaky, Androy, Menabe), and migration can't close that. The calibration gave up on towns instead (national town jobs 1%). Archived in `v2/allpop_attempt/`.
   - **Rescored with only Analamanga's population share** (`_use` in `v2/targets.json`), the runaway guard. No new runs were needed.
   - **Best settings:**
     - town wage ×1.34;
     - town jobs ×2.3;
     - subsistence 2.66;
     - drought 0.10;
     - money sent home 0.24;
     - moving cost 197, decisions 2.1% a quarter and hardship ×1.06, which are at or near the walls of their ranges.
   - **The real model at those settings** (6 seeds):

     | Measure | Model | Census or target |
     |---|---|---|
     | Correlation of regional town-job shares | 0.91 | |
     | RMSE of regional town-job shares | 0.069 | |
     | National town-job share | 0.144 | |
     | Analamanga's population share | 13.6% | 14.1% |
     | Food insecurity | 0.23 | 0.317 |

     The emulator predicted 0.317 for food insecurity: it's off at this corner of the dials. Everyone has work, 12% of adults are on fallback work, and 4% of people move a year, 84% of them distress moves (unchecked).
   - **Sensitivity:** town jobs depend on the number of jobs (67% national) and the wage (35%); food insecurity on subsistence (97%). Moving cost, decisions and hardship review have no effect on any target, as with v1. They can only be pinned down by a migration target.
   - **Still outside the tolerance bands:** Vakinankaratra and Itasy (census more urban than the model), and Analamanga's population (the model's is a little high).
2. **Done (9 December): census data and a rerun with migration targets.** Roland sent the RGPH-3 volumes rather than spreadsheets. They are extracted into `calibration/census/` (see its README); the PDFs stay in the private `docs/`.
   - **Starting population:** a new `startPop` switch. `"census"` (used by `INTENDED`) takes the 1993 census back to 1985 at each province's 1975–93 growth rate. `"ghs"` keeps GHS-POP, as the MATLAB does. GHS-POP is up to 2× too low in Melaky, Ihorombe, Androy and Menabe. With the census start, all 22 population shares are scored again; the GHS-POP rescoring is archived in `v2/ghspop_attempt/`.
   - **Migration targets** (`migration_2018` in `v2/targets.json`): moves between regions in the 12 months before the census (0.87% of people), and each region's lifetime net migration as a share of its 2018 population. `summaries.mjs` now records net moves per region since 1985.
   - **What the census says:** people leave the highlands (Vakinankaratra, Haute Matsiatra, Amoron'i Mania, Itasy) and Androy. They go to Analamanga, but also to the western and southern frontier (Bongolava, Ihorombe, Boeny, Betsiboka, Menabe) and the port regions (Diana, Atsinanana). Analamanga takes only about 30% of moves between regions.
   - **Result: the national dials can't fit this.** Checked in the real model, 3 seeds:

     | Measure | Old best settings | New best settings | Census |
     |---|---|---|---|
     | Moves between regions a year | 4.1% | 0.4% | 0.87% |
     | Net migration: correlation with census | −0.36 | 0.00 | |
     | Population shares: RMSE | 0.014 | 0.011 | |
     | Town-job shares: correlation | 0.92 | 0.47 | |
     | Analamanga town jobs | 41% | 16% | |
     | Food insecurity | 0.23 | 0.17 | 0.317 |

     The new best settings (town wage ×0.67, moving cost 101) mostly switch movement off. The old ones move people in the wrong direction: they fill the highlands and empty the west (Menabe −31%, Melaky −30%, Boeny −27%).
   - **Measure changed (10 December).** Net migration was divided by the region's own 2018 population, which blew up when a run nearly emptied a small region: tolerance bands up to ±52. It is now divided by the population of an average region (national population ÷ 22), for both the model and the census. Bands are now 0.09–0.3, and 0.75–1.7 for the big highland regions. The stored runs were converted (`s_net × s_pop × 22`), so no new runs were needed; `summaries.mjs` now computes it this way directly.
   - **Rerun with the new measure** (real model, 3 seeds). Best settings: town wage ×1.0, town jobs ×2.2, subsistence 2.75, drought 0.09, money sent home 0.48, moving cost 31, decisions 2.2% a quarter, hardship ×1.01.

     | Measure | Model | Census |
     |---|---|---|
     | Moves between regions a year | 0.64% | 0.87% |
     | Food insecurity | 0.314 | 0.317 |
     | Town-job shares: correlation | 0.94 | |
     | Population shares: RMSE | 0.013 | |
     | Net migration: correlation | +0.63 | |
     | … leaving out Analamanga | −0.20 | |
     | Analamanga net migration | +0.57 | +0.30 |

     Everything fits well except direction. The +0.63 comes only from Analamanga, which the model overfills (twice the census figure). For the other 21 regions the model still has it backwards: Vakinankaratra gains slightly (census −0.23), and Boeny, Bongolava, Menabe and Ihorombe lose (census: they all gain). The census's other receivers lose people to the capital. The emulator-based notebook 4 claimed +0.76, so check its answers in the real model.
   - **What's missing from the model** (doubts, not yet decided):
     - land pressure: farm returns don't fall as a region fills, and empty land doesn't pull;
     - pull from other cities: town wages are the same everywhere (V9);
     - distress moves go to the nearest region rather than towards work, and they are 84% of moves.
   - **Still not received:** regional birth and death rates, and Roland's calibration outputs.
3. **Settle the fixed assumptions,** each either backed by data or turned into a dial:
   - the fallback pay (0.9 of food need);
   - the distress line (half the food need, Roland's fixed value);
   - the weight on population targets (0.25);
   - the range for reviewing options (ours is 2–30% a quarter, MATLAB's calibration 21–86%).
4. **Speed:** a run now takes about 16 s, against 6.7 s before. The chance-of-a-place calculation is the likely cost, and could be cached once per region per quarter.
5. **The website:** decide whether `INTENDED` becomes a preset in the Rules tab or the default, and whether the /calibration page shows v2 alongside v1. Both need a commit and an OK to push.
6. **V8, town and country per region (I4).** We have half of this already: agents switch between farm and town jobs within a region at no moving cost. A small switching cost and a town living-cost premium would make it the 44-node idea without doubling the map. Now testable against the migration target.
7. **V9, town wages that differ by region.** Proposal, for discussion with Roland (written up 10 December).
   - **Now:** a town job pays the same everywhere: the job's national value (unskilled 10 or 20, skilled 30) × `urbanMult`. Regions differ only in how many town places they have (the census caps). So Mahajanga, Toamasina and Antsiranana pull no harder than a small market town, although the census has Boeny, Atsinanana and Diana as receivers.
   - **Proposed switch `townWage`:**
     - `"flat"` (today, and the MATLAB): no change.
     - `"citySize"`: town pay in region *r* × (urban population of *r* ÷ the average region's)^*e*. Bigger cities pay more, the standard pattern behind urban wage premiums. One new dial: the elasticity *e*, range 0–0.15. Studies elsewhere mostly find 0.02–0.10. The urban population comes from the 2018 census, which we already have. That is one dial in place of 22 regional wages, so it can be calibrated.
     - `"data"`: a wage index per region from a survey (EPM 2010 or ENEMPSI 2012 earnings by region), if Roland can get one. No dial, but it needs the data.
   - **What it should fix:** port regions become receivers, and Analamanga's pull is partly explained by size rather than only by the national `urbanMult`.
   - **What it won't fix:** moves to the rural frontier (Bongolava, Ihorombe, Menabe), which are about land, not wages.
8. **Land pressure.** Proposal, for discussion with Roland (written up 10 December).
   - **Now:** farm income already falls with crowding, but only partly and against the wrong yardstick:
     - only the market part of a crop is affected (25–35% for rice, maize and cassava; all of vanilla);
     - "crowded" means more farmers than the region's 1985 adults × national growth;
     - so the highlands, already crowded in 1985, count as normal, and empty western land pays no more than anywhere else. Nothing pushes people off small highland plots or pulls them to the frontier.
   - **Proposed switch `farmLand`:**
     - `"start"` (today, and the MATLAB): no change.
     - `"land"`: each region's expected number of farmers is set by its share of the country's cropland, not by its 1985 share of adults. The national total stays the same. The highlands then start above their expected number (lower farm income, a push), and the west below (a pull, as long as the frontier fills more slowly than it attracts).
     - With `"land"`, a second dial `landShare` (0–1): how much of the subsistence part also falls with crowding. At 0 only the market part is affected, as now. Above 0, a smaller plot also means less food grown for the family, which is the push the literature describes in Vakinankaratra and Amoron'i Mania.
   - **Data needed:** cultivated or cultivable land by region. Candidates: the 2004–05 agricultural census (Recensement de l'Agriculture), FAO/GAEZ, or a cropland map (ESA WorldCover or Copernicus land cover) summed over our region boundaries. The last we can do ourselves. The first is the most defensible, if Roland has it.
   - **What it should fix:** the highland-to-frontier stream (Bongolava, Ihorombe, Menabe, Boeny, Betsiboka), and the model's current habit of emptying the west.
   - **Order:** test it before V9. It targets the larger mismatch (net migration correlation 0.00), and the cropland map needs no help from anyone.
9. **Distress moves to the nearest region** (84% of moves at the old best settings) swamp both signals above. Once 7 or 8 exists, test a distress rule that weighs the same incomes as a normal move, not just distance.

## Part 2: suggested changes for the MATLAB

These are grouped so that each group can be done, tested and calibrated on its own, in this order. Where our visualiser has tested something, the result is given as evidence. Those runs use a simplified model, so read them as direction, not size.

### Group A: mechanical faults (no modelling decisions)
1. **E002:** take access costs from `portfolioSubSet`, not `portfolioSet` (`choosePortfolio.m` dev 572).
2. **E008:** use `locationList(indexL)` for the income history passed to `createPortfolio` (dev 322).
3. **E009:** count random facts with `max(0, round(...))`, without the `min(1, ...)` cap (`initializeAgent.m` 20).
4. **E011:** fill only same-season cells, treat a missing season as unknown, and protect cells already filled.
5. **E013:** rename `movingCostPerMile` to `maxMovingCost`.
6. **E010:** decide the unit (the comment's quarters, by Roland's account), then fix the code or the comment and the calibration bounds to match.

After group A, rerun the reference run and the calibration: four sampled parameters were inert or mis-scaled before (E009, E010, E012, E013).

### Group B: the value of zero and negative years
7. **A fallback livelihood in every place (I12):** subsistence farming in rural places, informal work in towns, with no cap and pay falling with numbers. This gives every household an income floor, so zero years largely disappear. That removes most E005 cases at the source.
8. **The formula, for what remains (E005, E007):** either value income plus a floor (subsistence or stores), or restrict `rValue` below 1. *Our evidence:* the visualiser has always valued income at face value, which avoids both problems, and its calibration still matches food insecurity closely.
9. **Attachment in income terms (E014):** a penalty worth a share of expected annual income, not a share of the transformed score.

### Group C: jobs, places and who gets them
10. **Wire in the chance of a place (E012):** multiply each capped layer's expected income by `expectedProbOpening`, or remove that calculation and its four parameters. *Our evidence (D13):*
    - valuing school by the skilled job it leads to, ignoring the chance of a place, sent over half of all adults to school, for about 230 skilled places, and left 47% of adults jobless;
    - weighting by the chance of a place gave 14% with finished school and 93% of skilled places filled.
11. **Check job places before paying, or catch movers with the fallback (D1, I12):** today movers pay, move, then lose full jobs. *Our evidence (D12):* checking after choosing tripled the move rate, from 0.008 to 0.023 a year.
12. **Leaving school triggers a decision (D14):** with pChoose low, graduates stay "in school" earning nothing. *Our evidence:* at a 2% chance of review, 35-year-olds had 20 years of school.
13. **Land access tied to a place (I7).**

### Group D: town-job capacity (from our review; not covered by the decision review)
14. **Capacity shouldn't follow whoever arrives (D4, `dynamicNExpected`):** every arrival adds town places, so busy regions attract more people without limit. *Our evidence:* the first v2 calibration (town wage ×1.9, town jobs ×2.6, cheap moves, frequent reviews) put 86% of people in Analamanga. Tying capacity to national growth instead gave 24%.
15. **Cap the 1985 population too (D2):** `buildWorld.m` marks every job full before the first jobs are handed out, so the founders are never capped.
16. **Prerequisite summing (D3):** the code gives 4/3 of the census share in town places, unlike what its comment says. Decide which is intended.
17. **Capacity versus target (D5):** caps come from non-farming households, but the target is the urban share. Calibrate against one consistently.
18. **The capacity scale (D11):** `nonAgCapacityScale` multiplies farm capacity too; it should scale town places only.

### Group E: distress and reviewing options
19. **Distress moves (I6):** cheapest move among known places, fallback work for a quarter, then a forced normal decision. Settle what happens to an agent that knows no other place.
20. **Hardship raises the chance of reviewing options (I5),** in addition to the forced route.
21. **For cyclones, tie the trigger to the hazard event (I6).**

### Group F: structure (larger, later)
22. **Rural and urban node per region (I4, (viii)).** The decision barely costs more, because agents only look at a few places, but each agent's knowledge table and network sharing double. *Our evidence:* the visualiser has always let agents switch between farm and town jobs within a region. That gets much of the benefit at no cost; what's missing is a cost of switching and different living costs.
23. **Living costs by place, and in the decision (I9):** the hook in `midasMainLoop.m` exists, plus buffer sizes scaled to local need.
24. **Knowledge:** a rule for stale knowledge (I1), recent news shared more readily (I2), and a live `distancePolynomial` (I3).

Groups A–C are mostly independent of each other, so they could be split between coders. B and C both affect zero-income years, so calibrate after both. D can be done at any time. E needs B's fallback livelihood.
