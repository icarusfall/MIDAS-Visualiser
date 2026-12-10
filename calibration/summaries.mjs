// summaries.mjs — run the simulation 1985-2018 for one setting of the dials and
// measure what came out. Shared by generate_runs.mjs and run_one.mjs so both
// measure things the same way.

export const LAST_YEAR = 2018;          // the census year we compare against
export const FI_YEARS = [2010, 2018];   // average food insecurity over these years

export function runAndSummarise(Simulation, data, params, seed, agents = 2500) {
  const sim = new Simulation(data, { ...params, seed, agentsStart: agents, scenario: "SSP2" });
  while (sim.year <= LAST_YEAR) sim.step();
  const snap = sim.liveSnapshot();
  const out = {};
  // 1. share of adults with a town job, by region (the 2018 census target)
  data.regions.forEach((reg, r) => { out["urban_" + reg.name] = snap.adults[r] ? snap.town[r] / snap.adults[r] : 0; });
  const adults = snap.adults.reduce((a, b) => a + b, 0);
  out.urban_national = snap.town.reduce((a, b) => a + b, 0) / adults;
  // 2. food insecurity among farming households, averaged over 2010-2018
  const yrs = sim.history.filter((h) => h.year >= FI_YEARS[0] && h.year <= FI_YEARS[1]);
  out.fi_ag = yrs.reduce((s, h) => s + h.fiAg.reduce((a, b) => a + b, 0) / Math.max(1, h.nAg.reduce((a, b) => a + b, 0)), 0) / yrs.length;
  // 3. other things worth watching (no real target for these)
  out.move_rate = yrs.reduce((s, h) => s + h.moves / h.pop.reduce((a, b) => a + b, 0), 0) / yrs.length;
  out.trapped_share = yrs.reduce((s, h) => s + h.trapped / Math.max(1, h.adults), 0) / yrs.length;
  out.capital_pop_share = snap.pop[0] / snap.pop.reduce((a, b) => a + b, 0);
  // 4. where people live: each region's share of the population (a target for model v2)
  const popTotal = snap.pop.reduce((a, b) => a + b, 0);
  data.regions.forEach((reg, r) => { out["pop_" + reg.name] = snap.pop[r] / popTotal; });
  // 5. net migration 1985-2018 into each region, per head of an average region's 2018
  //    population (national / 22). Not per head of the region itself: a run that nearly
  //    empties a small region would make that ratio explode. Compared with the census's
  //    lifetime migration (born elsewhere minus born here and gone), measured the same way.
  data.regions.forEach((reg, r) => {
    let net = 0;
    for (const h of sim.history) for (let o = 0; o < data.regions.length; o++) net += h.flows[o][r] - h.flows[r][o];
    out["net_" + reg.name] = net / (popTotal / data.regions.length);
  });
  out.mean_wealth = yrs.at(-1).meanWealth;
  return out;
}
