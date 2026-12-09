// sim.js — a simplified, browser-sized re-implementation of the rules in
// rolsmith/MIDAS-Madagascar (MATLAB). No DOM code here: the engine is a
// plain object that app.js steps forward one quarter at a time.
//
// What is kept from MIDAS (file names refer to the original repo):
//   * 22 regions, 1985 population (GHS-POP) -> agents      buildWorld.m
//   * 10 "utility layers" (ways to earn a living) read from utility_layers_v1.csv,
//     with per-quarter time use, per-quarter income share, prerequisites,
//     access costs, regional restrictions                  createUtilityLayers.m
//   * congestion: income falls when more people in a region do the same job,
//     except the subsistence share of a crop               createUtilityLayers.m s.2
//   * crop income scaled by GRMA yield factor + drought (SPEI-6 at harvest
//     month) * droughtScaleFactor, clipped to [minYield, 1] createUtilityLayers.m
//   * national survival / fertility by year (WCDE SSP)      buildDemography.m
//   * social network, income sharing (remittances)          midasMainLoop.m
//   * agents compare candidate regions they hear about via their network,
//     paying moving + access costs, limited by credit     choosePortfolio.m
//   * annual food insecurity = wealth fell over the year    midasMainLoop.m
//   * optional distress overlay: forced move after N bad years
//                                                          checkDistressTrigger.m (Variant A)
//
// What is simplified (see README for the full list): expectations are a
// rolling 2-year average instead of sampled histories; portfolios are at most
// 3 jobs; no learning of random far-away incomes beyond 1 random region per
// decision; congestion capacity grows with national population.

export const CATEGORY = {
  unskilled1: "urban", unskilled2: "urban", skilled: "skilled", school: "school",
  rice_north: "rice", rice_south: "rice", maize: "maize", cassava: "cassava",
  vanilla: "vanilla", industrial_crop: "cash", fallback: "fallback",
};

// Values Roland's readParameters.m uses before calibration. The defaults
// below differ on three of them, picked from inside the calibration ranges
// in runMIDASExperiment_parallel.m so the toy shows hunger, drought and
// moves; the app offers both sets.
export const MIDAS_DEFAULTS = { droughtScale: 0.10, urbanMult: 1.0, subsistence: 0.3, movingCost: 0 };

export const DEFAULT_PARAMS = {
  scenario: "SSP2",
  seed: 1985,
  agentsStart: 2500,
  droughtScale: 0.30,        // modelParameters.droughtScaleFactor (MIDAS default 0.10; calibrated 0.05-0.40)
  distress: false,           // modelParameters.distressMigrationEnabled
  distressYears: 3,          // modelParameters.distressN
  urbanMult: 1.5,            // modelParameters.urbanIncomeMultiplier (MIDAS default 1.0; calibrated 0.5-1.5)
  movingCost: 60,            // illustrative: max cost of a long move (MIDAS default is 0)
  smallFarmCost: 100,        // modelParameters.smallFarmCost
  largeFarmCost: 400,        // modelParameters.largeFarmCost
  educationCost: 0,          // modelParameters.educationCost
  creditMultiplier: 0.3,     // modelParameters.creditMultiplier
  subsistence: 3,            // agentParameters.subsistence_costs per quarter (MIDAS default 0.3; calibrated 0.1-10)
  shareFraction: 0.4,        // agentParameters.incomeShareFractionMean
  remitCost: 0.05,           // illustrative cross-region transfer fee
  utilityK: 4, utilityM: 1,  // modelParameters.utility_k / utility_m
  ruralUrbanTime: 0.2,       // modelParameters.ruralUrbanTime
  decisionRate: 0.08,        // chance per quarter an adult reconsiders
  inertia: 0.25,             // need >25% gain to change (simplification)
  horizonYears: 10,          // agentParameters.numPeriodsEvaluate = 40 quarters
  discountRate: 0.04,        // agentParameters.discountRateMean
  meetNew: 0.08,             // agentParameters.meetNewMean (scaled)
  maxContacts: 8,
  perceptionNoise: 0.10,     // modelParameters.utility_noise (scaled up)

  // Phase A switches: closer to Roland's 2026 MATLAB (Livestock_implementation
  // branch). The defaults keep the visualiser's original behaviour; see
  // ROLAND_2026 below and calibration/matlab_review.md for the reasoning.
  jobTable: "main",          // "main" | "roland2026": which utility_layers_v1.csv
  townCaps: false,           // hard regional cap on town jobs from the 2018 census
  capScale: 1,               // modelParameters.nonAgCapacityScale (town caps only, see review D11)
  capBase: "fixed",          // "fixed": 1985 adults x national growth | "regional": current adults (dynamicNExpected)
  capPrereqSum: false,       // add unskilled2's places to unskilled1's, as createUtilityLayers.m does (review D3)
  slotCheck: "after",        // "after": full jobs stripped after choosing (MATLAB) | "before": only open jobs offered (review D1)
  afford: "credit",          // "credit": borrow up to creditMultiplier x costs paid | "liquidity": no debt (MATLAB 2026)
  expect: "rolling",         // "rolling": 2-year average | "decay": formExpectation.m arm 4
  expectDecay: 0.05,         // modelParameters.expectationDecayRate, per YEAR as the code applies it (review D7)
  expectShockYears: 3,       // modelParameters.expectationShockWindow (12 quarters)
  aspire: "off",             // value school by the skilled job it leads to, for the years after it ends
                             // (choosePortfolio.m's "aspirational chunk"; review D13).
                             // "matlab": at the full skilled income, as MATLAB does |
                             // "chance": x the chance of a skilled place (places / (holders + students)).
                             // Either way, leaving school (done, or 23) triggers a decision (review D14).
  jobSearch: false,          // with town caps: an adult with no job reconsiders every quarter (review D12)
  // Towards the intended model (calibration/intended_model.md, V1-V6)
  fallback: false,           // V1: a basic job in every region, always open, no entry cost, pay falls with
                             // numbers (subsistence farming / informal work; I12). Movers whose chosen
                             // job is full fall back on it.
  fallbackShare: 0.9,        // its income at normal crowding, as a share of a year's food need
                             // (4 x subsistence): enough to scrape by, not to get ahead
  placeOdds: "certain",      // V2: "certain": capped jobs valued as if a place were sure (MATLAB code) |
                             // "informed": open place -> 1, full -> a guess up to placeGuess (expectedProbOpening; E012)
  placeGuess: 0.4,           // agentParameters.uninformedMaxExpectedProbJoinLayerMean
  distressMode: "best",      // V3: "best": best option elsewhere (MATLAB) | "nearest": nearest known region,
                             // fallback job for a quarter, then a normal decision (I6; needs fallback)
  distressRule: "years",     // "years": distressYears food-insecure years in a row (Variant A) |
                             // "shortfall": after using up its savings, the household still can't cover
                             // more than half the year's food (Variant F, with wealth standing in for stores)
  distressShortfall: 0.5,    // modelParameters.distressShortfallFrac
  hardshipReview: 1,         // V4: chance of reviewing options is multiplied by this after a food-insecure year (I5)
  landTied: false,           // V6: farm entry costs belong to a region; education counts everywhere (I7)
  startPop: "ghs",           // 1985 people per region: "ghs" (GHS-POP satellite estimate, as MATLAB) |
                             // "census": the 1993 census taken back to 1985 (calibration/census)
  familyPlot: false,         // children inherit their mother's small-farm access, so a graduate who
                             // finds no town job can go back to the family farm (review D15)
};

// Everything phase A copies from Roland's 2026 model, in one preset.
// ROLAND_2026_FIXED below changes the four places where we think the MATLAB
// logic goes wrong (review D1, D12, D13/D14, D15); it is what we calibrate.
export const ROLAND_2026 = {
  jobTable: "roland2026", townCaps: true, capBase: "regional",
  slotCheck: "after", afford: "liquidity", expect: "decay", aspire: "matlab",
};
export const ROLAND_2026_FIXED = {
  ...ROLAND_2026, slotCheck: "before", aspire: "chance", familyPlot: true, jobSearch: true,
};
// The intended model: what the code's comments and the 8 December review say
// the model should do (calibration/intended_model.md, V1-V7).
export const INTENDED = {
  ...ROLAND_2026,
  aspire: "chance",          // school valued by the chance of a skilled place (D13, D14)
  fallback: true,            // V1
  placeOdds: "informed",     // V2
  slotCheck: "after",        //   ... nobody is barred from trying; the unlucky fall back (V1)
  distress: true, distressMode: "nearest", distressRule: "shortfall",  // V3
  hardshipReview: 3,         // V4 (a dial in calibration)
  expectDecay: 0.2,          // V5: a half-life of about 14 quarters, as intended (E010)
  landTied: true,            // V6
  capBase: "fixed",          // V7: town jobs don't grow with arrivals (D4)
  startPop: "census",        // GHS-POP is up to 2x off the 1993 census in small regions
};

const START_YEAR = 1985;
const END_YEAR = 2085;
const AGE_DECISION = 15;

// ---------------------------------------------------------------- helpers
function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function haversineMiles(a, b) {
  const R = 3958.8, toR = Math.PI / 180;
  const dLat = (b.lat - a.lat) * toR, dLon = (b.lon - a.lon) * toR;
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * toR) * Math.cos(b.lat * toR) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
}

function pointInRing(x, y, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function inMultiPolygon(x, y, coords) {
  return coords.some((poly) => pointInRing(x, y, poly[0]));
}

// ---------------------------------------------------------------- engine
export class Simulation {
  constructor(data, params = {}) {
    this.data = data;
    this.p = { ...DEFAULT_PARAMS, ...params };
    this.rand = mulberry32(this.p.seed);
    this.layers = this.p.jobTable === "roland2026" ? data.layersRoland2026 : data.layers;
    if (this.p.fallback) this.layers = [...this.layers, {
      name: "fallback", meanUtility: this.p.fallbackShare * 4 * this.p.subsistence, agricultural: true, time: [1, 1, 1, 1],
      durationMin: 0, accessCost: null, prereq: null, nExpectedFrac: 0.1, hardSlot: false, restrictTo: null,
      droughtMinYield: null, harvestMonth: null, crop: null, subsistenceFraction: 0, income: [1, 1, 1, 1],
    }];
    this.L = this.layers.length;
    this.regions = data.regions;
    this.R = this.regions.length;
    this.layerIndex = Object.fromEntries(this.layers.map((l, i) => [l.name, i]));
    this.t = 0;                         // quarters since 1985 Q1
    this.totalSteps = (END_YEAR - START_YEAR + 1) * 4;
    this.prepareGeography();
    this.preparePortfolios();
    this.prepareDemography();
    this.createAgents();
    this.history = [];                  // one entry per year
    this.events = [];                   // news ticker
    this.recentMoves = [];              // for animation (cleared by the UI)
    this.newYear();
  }

  get year() { return START_YEAR + Math.floor(this.t / 4); }
  get quarter() { return (this.t % 4) + 1; }
  get done() { return this.t >= this.totalSteps; }

  // ---------------------------------------------------------- set-up
  prepareGeography() {
    const feats = this.data.boundaries.features;
    this.bbox = feats.map((f) => {
      let minX = 180, minY = 90, maxX = -180, maxY = -90;
      for (const poly of f.geometry.coordinates) for (const [x, y] of poly[0]) {
        minX = Math.min(minX, x); maxX = Math.max(maxX, x);
        minY = Math.min(minY, y); maxY = Math.max(maxY, y);
      }
      return [minX, minY, maxX, maxY];
    });
    // distance and moving cost matrices (createMovingCosts.m: beta CDF of distance)
    const minD = 50, maxD = 400;
    this.dist = [];
    this.moveCostShape = [];
    for (let i = 0; i < this.R; i++) {
      this.dist.push([]); this.moveCostShape.push([]);
      for (let j = 0; j < this.R; j++) {
        const d = haversineMiles(this.regions[i], this.regions[j]);
        this.dist[i].push(d);
        const x = Math.min(1, Math.max(0, (d - minD) / (maxD - minD)));
        // regularised incomplete beta I_x(5, 2) = x^5 (6 - 5x)
        this.moveCostShape[i].push(i === j ? 0 : x ** 5 * (6 - 5 * x));
      }
    }
    // settlements: region "town" at the listed centroid, plus a few villages
    this.settlements = this.regions.map((reg, r) => {
      const list = [{ lon: reg.lon, lat: reg.lat, town: true }];
      const nVillages = 4 + Math.round(Math.log10(reg.pop1985) - 4);
      for (let k = 0; k < nVillages; k++) list.push({ ...this.randomPointIn(r), town: false });
      return list;
    });
  }

  randomPointIn(r) {
    const [x0, y0, x1, y1] = this.bbox[r];
    const coords = this.data.boundaries.features[r].geometry.coordinates;
    for (let k = 0; k < 500; k++) {
      const x = x0 + this.rand() * (x1 - x0), y = y0 + this.rand() * (y1 - y0);
      if (inMultiPolygon(x, y, coords)) return { lon: x, lat: y };
    }
    return { lon: this.regions[r].lon, lat: this.regions[r].lat };
  }

  // A point for an agent: urban workers near the town, others near a village.
  homePoint(r, port) {
    const urban = port.some((l) => !this.layers[l].agricultural);
    const s = this.settlements[r];
    const base = urban || port.length === 0 && this.rand() < 0.3 ? s[0] : s[1 + Math.floor(this.rand() * (s.length - 1))];
    for (let k = 0; k < 20; k++) {
      const spread = base.town ? 0.06 : 0.09;
      const g = () => (this.rand() + this.rand() + this.rand() - 1.5) * spread * 1.6;
      const x = base.lon + g(), y = base.lat + g();
      if (inMultiPolygon(x, y, this.data.boundaries.features[r].geometry.coordinates)) return { lon: x, lat: y };
    }
    return { lon: base.lon, lat: base.lat };
  }

  preparePortfolios() {
    // all combinations of up to 3 layers that fit the per-quarter time budget
    const L = this.L, out = [[]];
    const fb = this.layers.findIndex((l) => l.name === "fallback");
    const fits = (combo) => {
      if (combo.length > 1 && combo.includes(fb)) return false;
      const mixes = combo.some((l) => this.layers[l].agricultural) && combo.some((l) => !this.layers[l].agricultural);
      for (let q = 0; q < 4; q++) {
        let t = mixes ? this.p.ruralUrbanTime : 0;
        for (const l of combo) t += this.layers[l].time[q];
        if (t > 1 + 1e-9) return false;
      }
      return true;
    };
    for (let a = 0; a < L; a++) {
      if (fits([a])) out.push([a]);
      for (let b = a + 1; b < L; b++) {
        if (fits([a, b])) out.push([a, b]);
        for (let c = b + 1; c < L; c++) if (fits([a, b, c])) out.push([a, b, c]);
      }
    }
    this.portfolios = out;
    // which portfolios are physically available in each region
    this.allowed = this.regions.map((reg) => this.layers.map((l) => !l.restrictTo || l.restrictTo.includes(reg.name)));
    this.regionPortfolios = this.regions.map((_, r) => out.filter((p) => p.every((l) => this.allowed[r][l])));
    this.accessCostOf = (l) => {
      const k = this.layers[l].accessCost;
      return k ? this.p[k] ?? 0 : 0;
    };
    const share = this.layers.map((l) => {
      const s = l.income.reduce((a, b) => a + b, 0);
      return l.income.map((v) => (s > 0 ? v / s : 0));
    });
    this.quarterShare = share;
  }

  prepareDemography() {
    const d = this.data.demography[this.p.scenario];
    this.mort = d.mortality;
    this.fert = d.fertility;
  }

  mortalityQuarter(age, female) {
    const m = this.mort;
    let yi = m.years.findIndex((y) => y > this.year) - 1;
    if (yi < 0) yi = m.years.length - 1;
    let ai = m.maxAge.findIndex((a) => a >= age);
    if (ai < 0) ai = m.maxAge.length - 1;
    const annual = (female ? m.female : m.male)[yi][ai];
    return 1 - Math.pow(1 - Math.min(0.999, annual), 0.25);
  }

  fertilityQuarter(age) {
    const f = this.fert;
    let yi = f.years.findIndex((y) => y > this.year) - 1;
    if (yi < 0) yi = f.years.length - 1;
    const gi = f.groups.findIndex(([lo, hi]) => age >= lo && age < hi + 1);
    if (gi < 0) return 0;
    return f.birthsPer1000[yi][gi] / 1000 / 4;
  }

  createAgents() {
    const pop0 = (reg) => (this.p.startPop === "census" ? reg.pop1985Census : reg.pop1985);
    const totalPop = this.regions.reduce((a, r) => a + pop0(r), 0);
    this.peoplePerAgent = totalPop / this.p.agentsStart;
    this.agents = [];
    this.nExpectedBase = [];
    for (let r = 0; r < this.R; r++) {
      const n = Math.max(3, Math.round(pop0(this.regions[r]) / this.peoplePerAgent));
      for (let k = 0; k < n; k++) {
        // Madagascar 1985: very young population
        const age = Math.min(80, -Math.log(1 - this.rand() * 0.97) * 20);
        this.addAgent(r, age, this.rand() < 0.5, null);
      }
    }
    this.startAdults = this.countAdultsByRegion();
    this.capacityScale = 1;
    this.refreshCapacity(this.startAdults);
    // initial network: 2 contacts, mostly local, some further away
    for (const a of this.agents) {
      for (let k = 0; k < 2; k++) this.link(a, this.pickNewContact(a));
    }
    // initial jobs: adults choose greedily, one at a time, so crowding
    // spreads people across jobs (stand-in for assignInitialLayers.m)
    this.counts = this.emptyCounts();
    this.live = this.counts;            // same array during set-up
    this.yieldFactors = this.computeYields(START_YEAR);
    const order = this.shuffled(this.agents.filter((a) => a.age >= AGE_DECISION));
    for (const a of order) {
      if (this.rand() < 0.3) a.exp[this.layerIndex.unskilled1] = 8;
      if (this.rand() < 0.08) a.schoolDone = true;
      this.startingJob(a);
    }
    // seed income memory with the base yearly income
    this.memory = this.regions.map((_, r) => this.layers.map((_, l) => {
      const v = this.congested(l, this.annualBase(r, l), this.counts[r][l], this.nExpected(r, l));
      return [v / 4, v / 4, v / 4, v / 4, v / 4, v / 4, v / 4, v / 4];
    }));
    if (this.p.expect === "decay") this.initDecayExpectations();
  }

  // ---------------------------------------------------------- expectations
  // formExpectation.m arm 4: a recency-weighted mean of each quarter of the
  // year (weight exp(-decay x age in years), over complete past years only),
  // plus, for each future year, the deviation of one of the last few complete
  // years drawn at random (the same year for every job). Region-level here;
  // MATLAB keeps a history per agent of the places it has observed.
  initDecayExpectations() {
    this.decS = []; this.decW = []; this.yearRows = [];
    for (let r = 0; r < this.R; r++) {
      this.decS.push([]); this.decW.push([]);
      for (let l = 0; l < this.L; l++) {
        const v = this.memory[r][l][0];      // the seed year, as in memory
        this.decS[r].push([v, v, v, v]); this.decW[r].push([1, 1, 1, 1]);
      }
    }
    this.thisYear = this.regions.map(() => this.layers.map(() => [0, 0, 0, 0]));
    this.recomputeDecaySummary();
  }

  // After a year completes: fold it into the weighted means, remember it for
  // shocks, then cache per region x job the mean annual income M and the
  // annual deviation of each recent year R[k].
  foldYear() {
    const f = Math.exp(-this.p.expectDecay);
    for (let r = 0; r < this.R; r++) for (let l = 0; l < this.L; l++) {
      const S = this.decS[r][l], W = this.decW[r][l], x = this.thisYear[r][l];
      for (let q = 0; q < 4; q++) { S[q] = S[q] * f + x[q]; W[q] = W[q] * f + 1; }
    }
    this.yearRows.push(this.thisYear);
    if (this.yearRows.length > this.p.expectShockYears) this.yearRows.shift();
    this.thisYear = this.regions.map(() => this.layers.map(() => [0, 0, 0, 0]));
    this.recomputeDecaySummary();
  }

  recomputeDecaySummary() {
    this.decM = []; this.decR = [];
    for (let r = 0; r < this.R; r++) {
      this.decM.push([]); this.decR.push([]);
      for (let l = 0; l < this.L; l++) {
        const S = this.decS[r][l], W = this.decW[r][l];
        const m = [0, 1, 2, 3].map((q) => S[q] / W[q]);
        this.decM[r].push(m[0] + m[1] + m[2] + m[3]);
        this.decR[r].push(this.yearRows.map((yr) => yr[r][l].reduce((s, v, q) => s + v - m[q], 0)));
      }
    }
  }

  // Starting jobs are free, like assignInitialLayers.m, which MIDAS also
  // runs for every newborn: young people inherit access to the family plot
  // instead of having to buy it. Greedy choice given current crowding.
  startingJob(a) {
    const annual = this.layers.map((_, l) => this.annualBase(a.region, l));
    const aspire = this.aspireShare(a), sc = this.layerIndex.school, sk = this.layerIndex.skilled;
    let best = [], bestV = -Infinity;
    for (const p of this.regionPortfolios[a.region]) {
      if (!this.prereqOK(a, p)) continue;
      // first jobs only go to open places (MATLAB caps births; it leaves the
      // 1985 population uncapped, which we don't copy: review D2)
      if (this.p.townCaps && !p.every((l) => this.hasPlace(a, a.region, l))) continue;
      let v = 0;
      for (const l of p) v += this.congested(l, annual[l], this.live[a.region][l] + 1, this.nExpected(a.region, l));
      if (aspire && p.includes(sc)) v += annual[sk] * aspire * this.placeChance(a.region);
      v *= 0.85 + this.rand() * 0.3;
      if (v > bestV) { bestV = v; best = p; }
    }
    a.port = best;
    for (const l of best) {
      this.live[a.region][l]++;
      const k = this.layers[l].accessCost;
      if (k) a.paid[this.payKey(k, a.region)] = true;
    }
    Object.assign(a, this.homePoint(a.region, a.port));
  }

  addAgent(region, age, female, mother) {
    const a = {
      id: this.agents.length, alive: true, region, age, female,
      wealth: 0, port: [], exp: new Float32Array(this.L), schoolDone: false,
      paid: {}, contacts: [], fiYears: 0, shortfall: 0, yearStartWealth: 0, trapped: false,
      lon: 0, lat: 0, born: this.t,
    };
    this.agents.push(a);
    if (mother) {
      a.lon = mother.lon; a.lat = mother.lat;
      this.link(a, mother);
      const plot = this.payKey("smallFarmCost", mother.region);
      if (this.p.familyPlot && mother.paid[plot]) a.paid[plot] = true;
    }
    return a;
  }

  link(a, b) {
    if (!b || a === b || a.contacts.includes(b.id)) return;
    if (a.contacts.length >= this.p.maxContacts) a.contacts.shift();
    if (b.contacts.length >= this.p.maxContacts) b.contacts.shift();
    a.contacts.push(b.id); b.contacts.push(a.id);
  }

  pickNewContact(a) {
    const u = this.rand();
    if (u < 0.35 && a.contacts.length) {
      // friend of a friend
      const c = this.agents[a.contacts[Math.floor(this.rand() * a.contacts.length)]];
      if (c.contacts.length) {
        const f = this.agents[c.contacts[Math.floor(this.rand() * c.contacts.length)]];
        if (f.alive) return f;
      }
    }
    // someone nearby, with distance decay (createNetwork.m / chooseNewLink.m)
    for (let k = 0; k < 30; k++) {
      const b = this.agents[Math.floor(this.rand() * this.agents.length)];
      if (!b.alive || b === a) continue;
      const d = this.dist[a.region][b.region];
      if (this.rand() < Math.exp(-d / 120)) return b;
    }
    return null;
  }

  shuffled(arr) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(this.rand() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  emptyCounts() { return this.regions.map(() => new Float64Array(this.L)); }

  countAdultsByRegion() {
    const c = new Float64Array(this.R);
    for (const a of this.agents) if (a.alive && a.age >= AGE_DECISION) c[a.region]++;
    return c;
  }

  // ---------------------------------------------------------- economics
  nExpected(r, l) { return this.nExp[r][l]; }

  // Is layer l hard-capped (a fixed number of places per region)?
  capped(l) {
    if (!this.p.townCaps) return false;
    const L = this.layers[l];
    return !!L.hardSlot || !L.agricultural && L.name !== "school";
  }

  // Places in each region x job, recomputed every quarter (midasMainLoop.m
  // capacity block). Also the crowding reference for incomes.
  refreshCapacity(adultsNow) {
    const p = this.p, cap = this.data.townCapacity?.byRegion;
    const base = (r) => p.capBase === "regional" ? adultsNow[r] : this.startAdults[r] * this.capacityScale;
    const raw = this.regions.map((reg, r) => this.layers.map((L, l) => {
      let frac = L.nExpectedFrac;
      if (p.townCaps && cap && cap[reg.name] && cap[reg.name][L.name] != null) frac = cap[reg.name][L.name] * p.capScale;
      return Math.floor(base(r) * frac);
    }));
    this.nExp = raw.map((row) => row.map((v, l) => {
      let n = v;
      if (p.capPrereqSum) for (let k = 0; k < this.L; k++) if (this.layers[k].prereq === this.layers[l].name) n += row[k];
      return Math.max(1, n);
    }));
  }

  // Is there a free place in job l in region r? Keeping a job you already
  // hold in the region you are in is always allowed (incumbency exemption).
  hasPlace(a, r, l) {
    if (!this.capped(l)) return true;
    if (r === a.region && a.port.includes(l)) return true;
    return this.live[r][l] < this.nExp[r][l];
  }

  takeJobs(a, r, port, sign) {
    if (!this.p.townCaps) return;     // keeps the original sim bit-for-bit
    for (const l of port) this.live[r][l] += sign;
  }

  // Congestion formula from createUtilityLayers.m (mixed subsistence/market)
  congested(l, base, n, nExp) {
    const { utilityK: k, utilityM: m } = this.p;
    const sf = this.layers[l].subsistenceFraction || 0;
    const market = (m * nExp) / (Math.max(1, n - m * nExp) * k + m * nExp);
    return base * sf + base * (1 - sf) * market;
  }

  // Yield factor for each region x layer for a given year
  computeYields(year) {
    const Y = this.data.yields, S = this.data.spei[this.p.scenario];
    const yIdx = Math.min(Math.max(0, year - Y.firstYear), Y[this.p.scenario].rice[0].length - 1);
    return this.regions.map((_, r) => this.layers.map((l) => {
      if (!l.crop) return 1;
      const grma = Y[this.p.scenario][l.crop][r][yIdx] ?? 1;
      const mi = (year - 1981) * 12 + (l.harvestMonth - 1);
      const spei = S[r][mi] ?? 0;
      return Math.min(1, Math.max(l.droughtMinYield ?? 0, grma + this.p.droughtScale * spei));
    }));
  }

  speiAt(r, year, month) {
    const S = this.data.spei[this.p.scenario];
    return S[r][(year - 1981) * 12 + (month - 1)];
  }

  annualBase(r, l) {
    const layer = this.layers[l];
    if (!this.allowed[r][l]) return 0;
    const mult = layer.agricultural ? 1 : this.p.urbanMult;
    return layer.meanUtility * mult * this.yieldFactors[r][l];
  }

  quarterBase(r, l) {
    return this.annualBase(r, l) * this.quarterShare[l][this.t % 4];
  }

  // Share of the planning horizon's value that the skilled job adds to a
  // portfolio containing school: the discounted years after school ends,
  // over the annuity. 0 when the switch is off or school is already done.
  // MATLAB values the "aspirational chunk" at an average skilled income and
  // ignores whether a skilled place will be free; so do we.
  aspireShare(a) {
    const p = this.p;
    if (p.aspire === "off" || a.schoolDone) return 0;
    const sc = this.layerIndex.school;
    const left = Math.max(0, this.layers[sc].durationMin - a.exp[sc]);
    let tail = 0, all = 0;
    for (let y = 1; y <= p.horizonYears; y++) {
      const w = Math.pow(1 + p.discountRate, -y);
      all += w;
      if (y > Math.ceil(left / 4)) tail += w;
    }
    return tail / all;
  }

  // How likely a student in region r is to find a skilled place, as the
  // "chance" aspiration sees it: places over holders plus students.
  placeChance(r) {
    if (this.p.aspire !== "chance" || !this.p.townCaps) return 1;
    const sk = this.layerIndex.skilled, sc = this.layerIndex.school;
    const want = this.live[r][sk] + this.live[r][sc];
    return want > 0 ? Math.min(1, this.nExp[r][sk] / want) : 1;
  }

  // The key under which an access cost is recorded as paid: land belongs to
  // the region it was bought in when landTied is on (V6, I7).
  payKey(k, r) {
    return this.p.landTied && (k === "smallFarmCost" || k === "largeFarmCost") ? k + "@" + r : k;
  }

  prereqOK(a, p) {
    for (const l of p) {
      const L = this.layers[l];
      if (L.name === "school" && a.age > 22) return false;
      if (L.name === "skilled" && !a.schoolDone) return false;
      if (L.prereq && L.name !== "skilled") {
        const pi = this.layerIndex[L.prereq];
        if (a.exp[pi] < this.layers[pi].durationMin && !a.port.includes(pi)) return false;
      }
    }
    return true;
  }

  // ---------------------------------------------------------- yearly
  newYear() {
    this.yieldFactors = this.computeYields(this.year);
    const adults = this.countAdultsByRegion();
    const total = adults.reduce((a, b) => a + b, 0);
    const startTotal = this.startAdults.reduce((a, b) => a + b, 0);
    this.capacityScale = total / startTotal;
    this.yearStats = {
      year: this.year,
      moves: 0, distressMoves: 0,
      flows: this.regions.map(() => new Float64Array(this.R)),
      remit: this.regions.map(() => new Float64Array(this.R)),
      fiAg: new Float64Array(this.R), nAg: new Float64Array(this.R),
      fiAll: new Float64Array(this.R), nAll: new Float64Array(this.R),
      births: 0, deaths: 0,
    };
    for (const a of this.agents) if (a.alive) a.yearStartWealth = a.wealth;
    // drought headlines for the ticker
    for (let r = 0; r < this.R; r++) {
      const s = this.speiAt(r, this.year, 3);
      if (s != null && s <= -1.5) this.event(`${this.year}: severe drought in ${this.regions[r].name} (SPEI ${s.toFixed(1)})`, "drought", r);
      else if (s != null && s >= 1.8) this.event(`${this.year}: exceptionally wet season in ${this.regions[r].name}`, "wet", r);
    }
  }

  endYear() {
    const ys = this.yearStats;
    const pop = new Float64Array(this.R), jobs = {};
    let trapped = 0, adults = 0, wealthSum = 0;
    for (const a of this.agents) {
      if (!a.alive) continue;
      pop[a.region]++;
      if (a.age >= AGE_DECISION) {
        adults++; wealthSum += a.wealth;
        if (a.trapped) trapped++;
        const isAg = a.port.some((l) => this.layers[l].agricultural);
        const fi = a.wealth < a.yearStartWealth;
        ys.nAll[a.region]++; if (fi) ys.fiAll[a.region]++;
        if (isAg) { ys.nAg[a.region]++; if (fi) ys.fiAg[a.region]++; }
        a.fiYears = fi ? a.fiYears + 1 : Math.max(0, a.fiYears - 1);
        // the year's food need left uncovered after income and any savings held at the start
        const need = 4 * this.p.subsistence;
        const covered = a.wealth - a.yearStartWealth + need + Math.max(0, a.yearStartWealth);
        a.shortfall = Math.max(0, need - covered) / need;
        const cat = a.port.length ? CATEGORY[this.layers[a.port[0]].name] : "none";
        jobs[cat] = (jobs[cat] || 0) + 1;
      }
    }
    ys.pop = pop; ys.jobs = jobs; ys.trapped = trapped; ys.adults = adults;
    ys.meanWealth = adults ? wealthSum / adults : 0;
    ys.yields = this.yieldFactors;
    this.history.push(ys);
  }

  event(text, kind, region) {
    this.events.push({ text, kind, region, t: this.t });
    if (this.events.length > 200) this.events.shift();
  }

  // ---------------------------------------------------------- the quarter
  step() {
    if (this.done) return;
    const q = this.t % 4;
    const p = this.p;

    // 1. who does what, where (counts drive congestion)
    this.counts = this.emptyCounts();
    const adultsNow = new Float64Array(this.R);
    for (const a of this.agents) {
      if (!a.alive) continue;
      for (const l of a.port) this.counts[a.region][l]++;
      if (a.age >= AGE_DECISION) adultsNow[a.region]++;
    }
    this.refreshCapacity(adultsNow);
    // live place counts: start from this census, change as agents commit
    this.live = this.counts.map((row) => Float64Array.from(row));

    // 2. this quarter's income per person in each region x job
    this.income = this.regions.map((_, r) => this.layers.map((_, l) =>
      this.congested(l, this.quarterBase(r, l), this.counts[r][l], this.nExpected(r, l))));
    for (let r = 0; r < this.R; r++) for (let l = 0; l < this.L; l++) {
      const m = this.memory[r][l]; m.shift(); m.push(this.income[r][l]);
    }
    if (this.p.expect === "decay") {
      for (let r = 0; r < this.R; r++) for (let l = 0; l < this.L; l++) this.thisYear[r][l][q] = this.income[r][l];
    }

    // 3. agents live their quarter, in random order
    const living = this.shuffled(this.agents.filter((a) => a.alive));
    for (const a of living) {
      a.age += 0.25;
      if (this.rand() < this.mortalityQuarter(a.age, a.female)) {
        a.alive = false; this.yearStats.deaths++;
        continue;
      }
      if (a.female && a.age >= 15 && a.age < 50 && this.rand() < this.fertilityQuarter(a.age)) {
        this.addAgent(a.region, 0, this.rand() < 0.5, a);
        this.yearStats.births++;
      }
      if (this.rand() < p.meetNew) this.link(a, this.pickNewContact(a));
      for (const l of a.port) a.exp[l]++;
      let leftSchool = false;
      if (a.port.includes(this.layerIndex.school)) {
        if (!a.schoolDone && a.exp[this.layerIndex.school] >= 16) { a.schoolDone = true; leftSchool = true; }
        if (a.age > 22 && a.age <= 22.25) leftSchool = true;
      }
      if (a.age < AGE_DECISION) continue;

      if (!a.startedWork) { a.startedWork = true; if (a.port.length === 0) { this.startingJob(a); continue; } }
      const distress = p.distress && (p.distressRule === "shortfall" ? a.shortfall > p.distressShortfall : a.fiYears >= p.distressYears);
      // with town caps, someone left with no job looks for one every quarter
      const looking = (leftSchool && p.aspire !== "off") || (p.townCaps && p.jobSearch && !a.port.length) || a.mustDecide;
      const rate = a.fiYears > 0 ? p.decisionRate * p.hardshipReview : p.decisionRate;   // V4
      if (distress || looking || this.rand() < rate) this.decide(a, distress);
    }

    // 4. get paid, share with the network, pay for food
    for (const a of living) {
      if (!a.alive || a.age < AGE_DECISION) continue;
      let inc = 0;
      for (const l of a.port) inc += this.income[a.region][l];
      const friends = a.contacts.map((id) => this.agents[id]).filter((c) => c.alive);
      let shared = 0;
      if (inc > 0 && friends.length) {
        const each = (inc * p.shareFraction) / friends.length;
        for (const c of friends) {
          const fee = c.region === a.region ? 0 : p.remitCost;
          c.wealth += each * (1 - fee);
          shared += each;
          if (c.region !== a.region) this.yearStats.remit[a.region][c.region] += each;
        }
      }
      a.wealth += inc - shared - p.subsistence;
    }

    if (q === 3) {
      this.endYear();
      if (p.expect === "decay") this.foldYear();
    }
    this.t++;
    if (!this.done && this.t % 4 === 0) this.newYear();
  }

  // ---------------------------------------------------------- decisions
  // Expected worth of each job in region r over the planning horizon, in the
  // same units as costs. "rolling": the last 2 years' average x 4 x annuity.
  // "decay": recency-weighted mean year plus, for each future year, the
  // deviation of a randomly drawn recent year (formExpectation.m arm 4).
  expectedValues(r, annuity, noise) {
    const p = this.p;
    if (p.expect !== "decay") {
      // per year; the caller multiplies the sum by the annuity (keeps the
      // original arithmetic order, so results are identical)
      return this.memory[r].map((m) => (m.reduce((s, v) => s + v, 0) / m.length) * 4 * noise);
    }
    const nK = this.yearRows.length;
    const c = new Float64Array(nK);
    if (nK) for (let y = 1; y <= p.horizonYears; y++) c[Math.floor(this.rand() * nK)] += Math.pow(1 + p.discountRate, -y);
    const M = this.decM[r], R = this.decR[r];
    return M.map((m, l) => {
      let v = m * annuity;
      for (let k = 0; k < nK; k++) v += c[k] * R[l][k];
      return v * noise;
    });
  }

  // ---------------------------------------------------------- choosing
  // Simplified choosePortfolio.m: look at a handful of regions the agent
  // knows about (home, where contacts live, one random), find the best
  // affordable mix of jobs in each, and move if it is clearly better.
  decide(a, distress) {
    const p = this.p;
    a.mustDecide = false;
    if (distress && p.distressMode === "nearest" && p.fallback) return this.distressMove(a);
    const cands = new Set([a.region]);
    for (const id of a.contacts) { const c = this.agents[id]; if (c.alive) cands.add(c.region); }
    cands.add(Math.floor(this.rand() * this.R));
    if (distress) cands.delete(a.region);
    if (cands.size === 0) cands.add((a.region + 1) % this.R);

    const annuity = (1 - Math.pow(1 + p.discountRate, -p.horizonYears)) / p.discountRate;
    const credit = p.creditMultiplier * Object.keys(a.paid).reduce((s, k) => s + (p[k.split("@")[0]] ?? 0), 0);
    const contactsIn = new Set(a.contacts.map((id) => this.agents[id]).filter((c) => c.alive).map((c) => c.region));

    const floor = p.afford === "liquidity" ? 0 : -credit;
    const aspire = this.aspireShare(a), sc = this.layerIndex.school, sk = this.layerIndex.skilled;
    let best = null, bestAny = null, currentValue = -Infinity;
    for (const r of cands) {
      const known = r === a.region || contactsIn.has(r);
      const noise = 1 + (this.rand() - 0.5) * p.perceptionNoise * (known ? 1 : 2);
      const expValue = this.expectedValues(r, annuity, noise);
      const moveCost = r === a.region ? 0 : p.movingCost * this.moveCostShape[a.region][r];
      // V2: the chance of getting a place in each capped job here: sure if
      // one is open, otherwise a guess (one per job and region per decision)
      const odds = p.townCaps && p.placeOdds === "informed"
        ? this.layers.map((_, l) => (this.hasPlace(a, r, l) ? 1 : this.rand() * p.placeGuess)) : null;
      for (const port of this.regionPortfolios[r]) {
        if (!this.prereqOK(a, port)) continue;
        if (p.townCaps && p.slotCheck === "before" && !port.every((l) => this.hasPlace(a, r, l))) continue;
        let worth = 0, access = 0;
        const newPaid = {};
        for (const l of port) {
          worth += odds ? expValue[l] * odds[l] : expValue[l];
          const k = this.layers[l].accessCost, key = k && this.payKey(k, r);
          if (k && !a.paid[key] && !newPaid[key]) { access += p[k] ?? 0; newPaid[key] = true; }
        }
        if (aspire && port.includes(sc)) worth += expValue[sk] * aspire * this.placeChance(r);
        const cost = moveCost + access;
        const value = (p.expect === "decay" ? worth : worth * annuity) - cost;
        const isCurrent = r === a.region && port.length === a.port.length && port.every((l) => a.port.includes(l));
        if (isCurrent) currentValue = value;
        const affordable = isCurrent || distress || cost <= 0 || a.wealth - cost >= floor;
        const option = { r, port, value, cost, newPaid };
        if (!bestAny || value > bestAny.value) bestAny = option;
        if (affordable && (!best || value > best.value)) best = option;
      }
    }

    // trapped: the best option is somewhere else, but out of reach
    // (an agent whose current jobs are no longer open to it -- school past 22,
    // or no job at all -- has no current value: any gain will do. Before this
    // fix the margin was infinite and such agents could never change again.)
    const margin = Number.isFinite(currentValue) ? Math.abs(currentValue) * p.inertia + 1 : 1;
    a.trapped = !!(bestAny && bestAny.r !== a.region && (!best || bestAny.value > best.value + margin) &&
      bestAny.value > currentValue + margin);

    if (!best) return;
    const gain = best.value - (currentValue === -Infinity ? -1e9 : currentValue);
    if (!distress && gain <= margin) return;

    // commit: pay first, as choosePortfolio.m does
    a.wealth -= best.cost;
    Object.assign(a.paid, best.newPaid);
    const from = a.region;
    const oldPort = a.port;
    let port = best.port;
    // MATLAB checks for free places only now, after paying: a job that is
    // full is simply not given (review D1). Jobs already held in the same
    // region are kept.
    if (p.townCaps && p.slotCheck === "after") port = port.filter((l) => this.hasPlace(a, best.r, l));
    // V1: nothing left -> the fallback job (I12)
    if (!port.length && best.port.length && p.fallback) port = [this.layerIndex.fallback];
    this.takeJobs(a, from, oldPort, -1);
    this.takeJobs(a, best.r, port, +1);
    a.port = port;
    if (best.r !== from) {
      a.region = best.r;
      const pt = this.homePoint(best.r, best.port);
      this.recentMoves.push({ from, to: best.r, fromLon: a.lon, fromLat: a.lat, toLon: pt.lon, toLat: pt.lat, distress, t: this.t, id: a.id });
      a.lon = pt.lon; a.lat = pt.lat;
      a.trapped = false;
      if (distress) { a.fiYears = 0; a.shortfall = 0; }
      this.yearStats.moves++;
      if (distress) this.yearStats.distressMoves++;
      this.yearStats.flows[from][best.r]++;
    } else {
      const wasUrban = oldPort.some((l) => !this.layers[l].agricultural);
      const isUrban = a.port.some((l) => !this.layers[l].agricultural);
      if (wasUrban !== isUrban || (a.lon === 0 && a.lat === 0)) Object.assign(a, this.homePoint(a.region, a.port));
    }
  }

  // V3 (I6): a household forced out goes to the nearest region it knows
  // (where its contacts live; any region if it knows none), takes the fallback
  // job, and makes a normal decision next quarter. It doesn't need to afford
  // the move: most can find the fare.
  distressMove(a) {
    const p = this.p, from = a.region;
    let known = [...new Set(a.contacts.map((id) => this.agents[id]).filter((c) => c.alive).map((c) => c.region))].filter((r) => r !== from);
    if (!known.length) known = [...Array(this.R).keys()].filter((r) => r !== from);
    const to = known.reduce((b, r) => (this.dist[from][r] < this.dist[from][b] ? r : b), known[0]);
    a.wealth -= p.movingCost * this.moveCostShape[from][to];
    const port = [this.layerIndex.fallback];
    this.takeJobs(a, from, a.port, -1);
    this.takeJobs(a, to, port, +1);
    a.port = port;
    a.region = to;
    const pt = this.homePoint(to, port);
    this.recentMoves.push({ from, to, fromLon: a.lon, fromLat: a.lat, toLon: pt.lon, toLat: pt.lat, distress: true, t: this.t, id: a.id });
    a.lon = pt.lon; a.lat = pt.lat;
    a.trapped = false; a.fiYears = 0; a.shortfall = 0; a.mustDecide = true;
    this.yearStats.moves++; this.yearStats.distressMoves++;
    this.yearStats.flows[from][to]++;
  }

  // ---------------------------------------------------------- read-outs
  liveSnapshot() {
    const pop = new Float64Array(this.R), jobs = this.regions.map(() => ({}));
    const wealth = new Float64Array(this.R), adults = new Float64Array(this.R), trapped = new Float64Array(this.R), town = new Float64Array(this.R);
    for (const a of this.agents) {
      if (!a.alive) continue;
      pop[a.region]++;
      if (a.age >= AGE_DECISION) {
        adults[a.region]++;
        wealth[a.region] += a.wealth;
        if (a.trapped) trapped[a.region]++;
        if (a.port.some((l) => !this.layers[l].agricultural && this.layers[l].name !== "school")) town[a.region]++;
        for (const l of a.port) jobs[a.region][this.layers[l].name] = (jobs[a.region][this.layers[l].name] || 0) + 1;
      }
    }
    return { pop, jobs, wealth, adults, trapped, town };
  }
}

export { START_YEAR, END_YEAR, AGE_DECISION };
