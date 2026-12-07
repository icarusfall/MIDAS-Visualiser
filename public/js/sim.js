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
  vanilla: "vanilla", industrial_crop: "cash",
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
    this.layers = data.layers;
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
    const fits = (combo) => {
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
    const totalPop = this.regions.reduce((a, r) => a + r.pop1985, 0);
    this.peoplePerAgent = totalPop / this.p.agentsStart;
    this.agents = [];
    this.nExpectedBase = [];
    for (let r = 0; r < this.R; r++) {
      const n = Math.max(3, Math.round(this.regions[r].pop1985 / this.peoplePerAgent));
      for (let k = 0; k < n; k++) {
        // Madagascar 1985: very young population
        const age = Math.min(80, -Math.log(1 - this.rand() * 0.97) * 20);
        this.addAgent(r, age, this.rand() < 0.5, null);
      }
    }
    this.startAdults = this.countAdultsByRegion();
    this.capacityScale = 1;
    // initial network: 2 contacts, mostly local, some further away
    for (const a of this.agents) {
      for (let k = 0; k < 2; k++) this.link(a, this.pickNewContact(a));
    }
    // initial jobs: adults choose greedily, one at a time, so crowding
    // spreads people across jobs (stand-in for assignInitialLayers.m)
    this.counts = this.emptyCounts();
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
  }

  // Starting jobs are free, like assignInitialLayers.m, which MIDAS also
  // runs for every newborn: young people inherit access to the family plot
  // instead of having to buy it. Greedy choice given current crowding.
  startingJob(a) {
    const annual = this.layers.map((_, l) => this.annualBase(a.region, l));
    let best = [], bestV = -Infinity;
    for (const p of this.regionPortfolios[a.region]) {
      if (!this.prereqOK(a, p)) continue;
      let v = 0;
      for (const l of p) v += this.congested(l, annual[l], this.counts[a.region][l] + 1, this.nExpected(a.region, l));
      v *= 0.85 + this.rand() * 0.3;
      if (v > bestV) { bestV = v; best = p; }
    }
    a.port = best;
    for (const l of best) {
      this.counts[a.region][l]++;
      const k = this.layers[l].accessCost;
      if (k) a.paid[k] = true;
    }
    Object.assign(a, this.homePoint(a.region, a.port));
  }

  addAgent(region, age, female, mother) {
    const a = {
      id: this.agents.length, alive: true, region, age, female,
      wealth: 0, port: [], exp: new Float32Array(this.L), schoolDone: false,
      paid: {}, contacts: [], fiYears: 0, yearStartWealth: 0, trapped: false,
      lon: 0, lat: 0, born: this.t,
    };
    this.agents.push(a);
    if (mother) {
      a.lon = mother.lon; a.lat = mother.lat;
      this.link(a, mother);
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
  nExpected(r, l) {
    return Math.max(1, Math.floor(this.startAdults[r] * this.capacityScale * this.layers[l].nExpectedFrac));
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
    for (const a of this.agents) if (a.alive) for (const l of a.port) this.counts[a.region][l]++;

    // 2. this quarter's income per person in each region x job
    this.income = this.regions.map((_, r) => this.layers.map((_, l) =>
      this.congested(l, this.quarterBase(r, l), this.counts[r][l], this.nExpected(r, l))));
    for (let r = 0; r < this.R; r++) for (let l = 0; l < this.L; l++) {
      const m = this.memory[r][l]; m.shift(); m.push(this.income[r][l]);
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
      if (a.port.includes(this.layerIndex.school) && a.exp[this.layerIndex.school] >= 16) {
        a.schoolDone = true;
      }
      if (a.age < AGE_DECISION) continue;

      if (!a.startedWork) { a.startedWork = true; if (a.port.length === 0) { this.startingJob(a); continue; } }
      const distress = p.distress && a.fiYears >= p.distressYears;
      if (distress || this.rand() < p.decisionRate) this.decide(a, distress);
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

    if (q === 3) this.endYear();
    this.t++;
    if (!this.done && this.t % 4 === 0) this.newYear();
  }

  // ---------------------------------------------------------- decisions
  // Simplified choosePortfolio.m: look at a handful of regions the agent
  // knows about (home, where contacts live, one random), find the best
  // affordable mix of jobs in each, and move if it is clearly better.
  decide(a, distress) {
    const p = this.p;
    const cands = new Set([a.region]);
    for (const id of a.contacts) { const c = this.agents[id]; if (c.alive) cands.add(c.region); }
    cands.add(Math.floor(this.rand() * this.R));
    if (distress) cands.delete(a.region);
    if (cands.size === 0) cands.add((a.region + 1) % this.R);

    const annuity = (1 - Math.pow(1 + p.discountRate, -p.horizonYears)) / p.discountRate;
    const credit = p.creditMultiplier * Object.keys(a.paid).reduce((s, k) => s + (p[k] ?? 0), 0);
    const contactsIn = new Set(a.contacts.map((id) => this.agents[id]).filter((c) => c.alive).map((c) => c.region));

    let best = null, bestAny = null, currentValue = -Infinity;
    for (const r of cands) {
      // expected yearly income per job here = last 2 years' average x 4
      const known = r === a.region || contactsIn.has(r);
      const noise = 1 + (this.rand() - 0.5) * p.perceptionNoise * (known ? 1 : 2);
      const expAnnual = this.memory[r].map((m) => (m.reduce((s, v) => s + v, 0) / m.length) * 4 * noise);
      const moveCost = r === a.region ? 0 : p.movingCost * this.moveCostShape[a.region][r];
      for (const port of this.regionPortfolios[r]) {
        if (!this.prereqOK(a, port)) continue;
        let annual = 0, access = 0;
        const newPaid = {};
        for (const l of port) {
          annual += expAnnual[l];
          const k = this.layers[l].accessCost;
          if (k && !a.paid[k] && !newPaid[k]) { access += p[k] ?? 0; newPaid[k] = true; }
        }
        const cost = moveCost + access;
        const value = annual * annuity - cost;
        const isCurrent = r === a.region && port.length === a.port.length && port.every((l) => a.port.includes(l));
        if (isCurrent) currentValue = value;
        const affordable = isCurrent || distress || cost <= 0 || a.wealth - cost >= -credit;
        const option = { r, port, value, cost, newPaid };
        if (!bestAny || value > bestAny.value) bestAny = option;
        if (affordable && (!best || value > best.value)) best = option;
      }
    }

    // trapped: the best option is somewhere else, but out of reach
    const margin = Math.abs(currentValue) * p.inertia + 1;
    a.trapped = !!(bestAny && bestAny.r !== a.region && (!best || bestAny.value > best.value + margin) &&
      bestAny.value > currentValue + margin);

    if (!best) return;
    const gain = best.value - (currentValue === -Infinity ? -1e9 : currentValue);
    if (!distress && gain <= margin) return;

    // commit
    a.wealth -= best.cost;
    Object.assign(a.paid, best.newPaid);
    const from = a.region;
    const oldPort = a.port;
    a.port = best.port;
    if (best.r !== from) {
      a.region = best.r;
      const pt = this.homePoint(best.r, best.port);
      this.recentMoves.push({ from, to: best.r, fromLon: a.lon, fromLat: a.lat, toLon: pt.lon, toLat: pt.lat, distress, t: this.t, id: a.id });
      a.lon = pt.lon; a.lat = pt.lat;
      a.trapped = false;
      if (distress) a.fiYears = 0;
      this.yearStats.moves++;
      if (distress) this.yearStats.distressMoves++;
      this.yearStats.flows[from][best.r]++;
    } else {
      const wasUrban = oldPort.some((l) => !this.layers[l].agricultural);
      const isUrban = a.port.some((l) => !this.layers[l].agricultural);
      if (wasUrban !== isUrban || (a.lon === 0 && a.lat === 0)) Object.assign(a, this.homePoint(a.region, a.port));
    }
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
