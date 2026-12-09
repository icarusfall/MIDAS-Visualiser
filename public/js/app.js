// app.js — map, panels and the guided tour around the Simulation engine.
import { Simulation, DEFAULT_PARAMS, MIDAS_DEFAULTS, CATEGORY, START_YEAR, END_YEAR } from "./sim.js";

const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];

const COLORS = {
  rice: "#7cd34a", maize: "#f2c94c", cassava: "#c58b4b", vanilla: "#c38cff", cash: "#ff8f3f",
  urban: "#7fd0ff", skilled: "#ffffff", school: "#ff7ab8", fallback: "#b8a88a", none: "#8a8496",
};
const CAT_LABEL = {
  rice: "Rice farmer", maize: "Maize farmer", cassava: "Cassava farmer", vanilla: "Vanilla grower",
  cash: "Cash-crop farmer", urban: "Town worker", skilled: "Skilled worker", school: "At school", fallback: "Odd jobs / subsistence", none: "Child / no work",
};
const SHORT = { rice: "Rice", maize: "Maize", cassava: "Cassava", vanilla: "Vanilla", cash: "Cash crop", urban: "Town", skilled: "Skilled", school: "School", fallback: "Odd jobs", none: "Child" };
const LAYER_LABEL = {
  unskilled1: "Town job (unskilled)", unskilled2: "Town job (experienced)", skilled: "Skilled job", school: "School",
  rice_north: "Rice (north)", rice_south: "Rice (south)", maize: "Maize", cassava: "Cassava",
  vanilla: "Vanilla", industrial_crop: "Cash crops", fallback: "Odd jobs / subsistence",
};

const LENSES = {
  spei: {
    title: "Rain vs normal (SPEI-6)", stops: [-2, "#7a3108", -1, "#d9822b", -0.25, "#e9dcb0", 0.25, "#d7e7ee", 1, "#4d9fd6", 2, "#173f86"],
    lo: "much drier", hi: "much wetter", fmt: (v) => (v > 0 ? "+" : "") + v.toFixed(2),
  },
  yield: {
    title: "Harvest (share of normal)", stops: [0.3, "#8f1d1d", 0.6, "#e0782f", 0.8, "#e9d36b", 1, "#3f9f3f"],
    lo: "30%", hi: "100%", fmt: (v) => Math.round(v * 100) + "%",
  },
  hunger: {
    title: "Farm households going hungry", stops: [0, "#2f8f46", 0.3, "#e9d36b", 0.6, "#e0682f", 0.9, "#8f1d1d"],
    lo: "0%", hi: "90%", fmt: (v) => Math.round(v * 100) + "%",
  },
  growth: {
    title: "Population vs 1985", stops: [0.5, "#3b4b8f", 1, "#e9e3d0", 3, "#d16bd6", 6, "#5b1166"],
    lo: "×0.5", hi: "×6", fmt: (v) => "×" + v.toFixed(1),
  },
  wealth: {
    title: "Average savings", stops: [-50, "#8f1d1d", 0, "#e9e3d0", 150, "#e9c34a", 400, "#8a5a00"],
    lo: "debt", hi: "400", fmt: (v) => v.toFixed(0),
  },
  none: { title: "The land", stops: null },
};

let data, sim, map, gl, usingMapbox = false;
let params = { ...DEFAULT_PARAMS };
let lens = "spei", speed = 2, paused = true, selected = null, selectedAgent = null;
let pop1985 = null, lastAgentsUpdate = 0, movers = [], tourStep = 0;
const fmt = (n) => (Math.abs(n) >= 1e6 ? (n / 1e6).toFixed(1) + "M" : Math.abs(n) >= 1e3 ? Math.round(n / 1e3) + "k" : Math.round(n) + "");

// ------------------------------------------------------------------ boot
function loadScript(src) {
  return new Promise((ok, fail) => { const s = document.createElement("script"); s.src = src; s.onload = ok; s.onerror = fail; document.head.appendChild(s); });
}
function loadCss(href) { const l = document.createElement("link"); l.rel = "stylesheet"; l.href = href; document.head.appendChild(l); }

async function boot() {
  data = await (await fetch("data/midas.json")).json();
  const token = (window.MIDAS_CONFIG || {}).mapboxToken;
  if (token) {
    loadCss("https://api.mapbox.com/mapbox-gl-js/v3.9.0/mapbox-gl.css");
    await loadScript("https://api.mapbox.com/mapbox-gl-js/v3.9.0/mapbox-gl.js");
    gl = window.mapboxgl; gl.accessToken = token; usingMapbox = true;
  } else {
    loadCss("https://unpkg.com/maplibre-gl@4.7.1/dist/maplibre-gl.css");
    await loadScript("https://unpkg.com/maplibre-gl@4.7.1/dist/maplibre-gl.js");
    gl = window.maplibregl;
  }
  newSim();
  applyTheme(theme, false);
  buildMap();
  buildRules();
  renderAdvisor();
  bindUi();
  setLens("spei");
  loop();
  requestAnimationFrame(animate);
  showTitle();
}

function newSim() {
  sim = new Simulation(data, params);
  pop1985 = sim.liveSnapshot().pop;
  movers = [];
  $("#ticker").innerHTML = `<span>Welcome to Madagascar, 1985. ${fmt(sim.agents.length * sim.peoplePerAgent)} people, shown as ${sim.agents.length.toLocaleString()} dots (one dot ≈ ${fmt(sim.peoplePerAgent)} people).</span>`;
  lastTicker = 0;
}

// ------------------------------------------------------------------ map
// Two looks: "retro" (satellite + terrain, 90s god-game chrome) and
// "modern" (dark vector basemap, glassy panels). Switching swaps the
// basemap, which wipes our layers, so addLayers() runs on every style load.
const THEMES = {
  retro: {
    mapbox: "mapbox://styles/mapbox/satellite-streets-v12", terrain: 1.8, bg: "#0f2b40", land: "#3e5b38",
    shade: 0.85, shadow: "rgba(10,6,0,0.9)", highlight: "rgba(255,240,200,0.35)",
    fog: { color: "#1a2433", "high-color": "#0b1020", "horizon-blend": 0.08, "space-color": "#05060c", "star-intensity": 0.4 },
    outline: "#ffffff", outlineOpacity: 0.55, selected: "#f2c94c", village: "#6b4a2b", villageStroke: "#000",
    move: "#ffffff", forced: "#ff4d3d", money: "#f2c94c", stroke: "#000", lensOpacity: 0.5,
  },
  modern: {
    mapbox: "mapbox://styles/mapbox/dark-v11", terrain: 1.6, bg: "#0b0f17", land: "#1c2330",
    shade: 0.9, shadow: "rgba(0,0,0,0.95)", highlight: "rgba(203,213,225,0.3)",
    fog: { color: "#0b0f17", "high-color": "#111827", "horizon-blend": 0.05, "space-color": "#05070b", "star-intensity": 0.15 },
    outline: "#cbd5e1", outlineOpacity: 0.35, selected: "#38bdf8", village: "#64748b", villageStroke: "#0b0f17",
    move: "#5eead4", forced: "#fb7185", money: "#fbbf24", stroke: "#0b0f17", lensOpacity: 0.55,
  },
};
let theme = localStorage.getItem("midas-theme") === "modern" ? "modern" : "retro";

function styleFor(name) {
  const T = THEMES[name];
  return usingMapbox ? T.mapbox : {
    version: 8, sources: {}, glyphs: "https://demotiles.maplibre.org/font/{fontstack}/{range}.pbf",
    layers: [{ id: "bg", type: "background", paint: { "background-color": T.bg } }],
  };
}

function buildMap() {
  map = new gl.Map({
    container: "map", style: styleFor(theme), center: [46.6, -19.3], zoom: 5.1, pitch: usingMapbox ? 52 : 0, bearing: usingMapbox ? -12 : 0,
    maxBounds: [[36, -30], [58, -9]], attributionControl: true,
  });
  map.addControl(new gl.NavigationControl({ visualizePitch: true }), "top-right");

  // things done once, which survive a basemap swap
  let once = false;
  const setupOnce = () => {
    if (once) return;
    once = true;
    data.regions.forEach((r) => {
      const el = document.createElement("div");
      el.className = "region-label"; el.textContent = r.name;
      new gl.Marker({ element: el, anchor: "center" }).setLngLat([r.lon, r.lat + 0.12]).addTo(map);
    });
    const zoomClass = () => document.body.classList.toggle("zoomed-out", map.getZoom() < 5.7);
    map.on("zoom", zoomClass); zoomClass();
    map.on("mousemove", "lens", (e) => {
      const f = e.features[0]; if (!f) return;
      const r = f.id, v = lensValue(r), tip = $("#tooltip");
      tip.style.display = "block"; tip.style.left = e.point.x + 14 + "px"; tip.style.top = e.point.y + 14 + "px";
      tip.innerHTML = `<b>${data.regions[r].name}</b>${LENSES[lens].stops && v != null ? " · " + LENSES[lens].fmt(v) : ""}`;
      map.getCanvas().style.cursor = "pointer";
    });
    map.on("mouseleave", "lens", () => { $("#tooltip").style.display = "none"; map.getCanvas().style.cursor = ""; });
    map.on("click", (e) => {
      const ag = map.queryRenderedFeatures(e.point, { layers: ["agents"] })[0];
      if (ag) { selectAgent(ag.properties.id); return; }
      const reg = map.queryRenderedFeatures(e.point, { layers: ["lens"] })[0];
      if (reg) selectRegion(reg.id);
    });
    map.on("mouseenter", "agents", () => (map.getCanvas().style.cursor = "pointer"));
    $("#loading")?.remove();
  };

  // Start as soon as the style is ready ("load" waits for every tile,
  // which can take a long time for satellite imagery).
  const addLayers = () => {
    if (map.getSource("regions")) return;
    const T = THEMES[theme];
    if (usingMapbox) {
      if (!map.getSource("dem")) map.addSource("dem", { type: "raster-dem", url: "mapbox://mapbox.mapbox-terrain-dem-v1", tileSize: 512, maxzoom: 14 });
      // Exaggerate height more when zoomed out: the highlands are ~1.5 km
      // high on an island ~1,500 km long, so true scale looks flat.
      map.setTerrain({ source: "dem", exaggeration: ["interpolate", ["linear"], ["zoom"], 4.5, T.terrain * 3, 7, T.terrain * 2, 10, T.terrain * 1.2] });
      map.setFog(T.fog);
    }
    map.addSource("regions", { type: "geojson", data: data.boundaries });
    if (!usingMapbox) map.addLayer({ id: "land", type: "fill", source: "regions", paint: { "fill-color": T.land } });
    map.addLayer({ id: "lens", type: "fill", source: "regions", paint: { "fill-color": "rgba(0,0,0,0)", "fill-opacity": usingMapbox ? T.lensOpacity : 0.8 } });
    // Hill shading drawn over the lens colours so ridges and valleys show
    // through. Mapbox DEM with a token; free AWS Terrarium tiles otherwise.
    if (!map.getSource("dem-shade")) map.addSource("dem-shade", usingMapbox
      ? { type: "raster-dem", url: "mapbox://mapbox.mapbox-terrain-dem-v1", tileSize: 512, maxzoom: 14 }
      : { type: "raster-dem", tiles: ["https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png"], encoding: "terrarium", tileSize: 256, maxzoom: 13,
          attribution: "Terrain: Mapzen / AWS Terrain Tiles" });
    map.addLayer({ id: "hillshade", type: "hillshade", source: "dem-shade", paint: {
      "hillshade-exaggeration": T.shade, "hillshade-shadow-color": T.shadow, "hillshade-highlight-color": T.highlight,
      "hillshade-accent-color": T.shadow, "hillshade-illumination-direction": 315 } });
    map.addLayer({ id: "outline", type: "line", source: "regions", paint: {
      "line-color": ["case", ["boolean", ["feature-state", "sel"], false], T.selected, T.outline],
      "line-width": ["case", ["boolean", ["feature-state", "sel"], false], 3.5, 0.8],
      "line-opacity": ["case", ["boolean", ["feature-state", "sel"], false], 1, T.outlineOpacity] } });

    map.addSource("settlements", { type: "geojson", data: settlementsGeo() });
    map.addLayer({ id: "villages", type: "circle", source: "settlements", filter: ["!", ["get", "town"]],
      layout: { visibility: $("#show-people").checked ? "visible" : "none" }, paint: {
      "circle-radius": ["interpolate", ["linear"], ["zoom"], 5, 2, 9, 6], "circle-color": T.village, "circle-stroke-color": T.villageStroke, "circle-stroke-width": 1 } });

    map.addSource("money", { type: "geojson", data: empty() });
    map.addLayer({ id: "money", type: "line", source: "money", layout: { "line-cap": "round", visibility: $("#show-money").checked ? "visible" : "none" }, paint: {
      "line-color": T.money, "line-width": ["get", "w"], "line-opacity": 0.75, "line-dasharray": [1, 1.5] } });

    map.addSource("agents", { type: "geojson", data: empty() });
    map.addLayer({ id: "agents", type: "circle", source: "agents", layout: { visibility: $("#show-people").checked ? "visible" : "none" }, paint: {
      "circle-radius": ["interpolate", ["linear"], ["zoom"], 4.5, 1.6, 7, 2.6, 10, 5],
      "circle-color": ["match", ["get", "c"], ...Object.entries(COLORS).flat(), "#888"],
      "circle-stroke-color": ["case", ["get", "t"], "#ff3b30", ["get", "h"], "#ffb36e", T.stroke],
      "circle-stroke-width": ["case", ["get", "t"], 1.6, ["get", "h"], 1, 0.4] } });

    map.addSource("trails", { type: "geojson", data: empty() });
    map.addLayer({ id: "trails", type: "line", source: "trails", layout: { "line-cap": "round" }, paint: {
      "line-color": ["case", ["get", "d"], T.forced, T.move], "line-width": 1.6, "line-opacity": ["get", "o"] } });
    map.addSource("heads", { type: "geojson", data: empty() });
    map.addLayer({ id: "heads", type: "circle", source: "heads", paint: {
      "circle-radius": 3.2, "circle-color": ["case", ["get", "d"], T.forced, T.move], "circle-opacity": ["get", "o"],
      "circle-stroke-color": T.stroke, "circle-stroke-width": 1 } });

    setupOnce();
    setLens(lens);
    if (selected != null) map.setFeatureState({ source: "regions", id: selected }, { sel: true });
    if ($("#show-money").checked) updateMoney();
    updateAll(true);
  };
  map.on("style.load", addLayers);
  map.on("load", addLayers);
  window.__midasMap = map; // handy for debugging in the console
}

function applyTheme(name, swapMap) {
  theme = name;
  localStorage.setItem("midas-theme", name);
  document.body.classList.toggle("modern", name === "modern");
  $("#btn-theme").textContent = name === "modern" ? "◐ RETRO" : "◐ MODERN";
  $("#btn-theme").title = name === "modern" ? "Switch to the retro god-game look" : "Switch to a modern, minimal look";
  if (swapMap && map) map.setStyle(styleFor(name));
  if ($("#tab-charts").classList.contains("active")) renderCharts();
  if ($("#tab-region").classList.contains("active")) { lastRegionRender = 0; renderRegion(); }
}

const chartFont = () => (theme === "modern" ? "11px Inter, system-ui, sans-serif" : "14px VT323");
const empty = () => ({ type: "FeatureCollection", features: [] });

function settlementsGeo() {
  const feats = [];
  sim.settlements.forEach((list, r) => list.forEach((s) => feats.push({
    type: "Feature", properties: { town: s.town, r }, geometry: { type: "Point", coordinates: [s.lon, s.lat] } })));
  return { type: "FeatureCollection", features: feats };
}

function mapReady() { return map && map.getSource && map.getSource("agents"); }

// ------------------------------------------------------------------ lens
function lensValue(r) {
  const y = sim.year;
  if (lens === "spei") return sim.speiAt(r, Math.min(y, END_YEAR), sim.quarter * 3);
  if (lens === "yield") {
    const vals = sim.layers.map((l, i) => (l.crop && sim.allowed[r][i] ? sim.yieldFactors[r][i] : null)).filter((v) => v != null);
    return vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null;
  }
  const h = sim.history.at(-1);
  if (lens === "hunger") return h && h.nAg[r] ? h.fiAg[r] / h.nAg[r] : null;
  const snap = currentSnap;
  if (lens === "growth") return snap.pop[r] / pop1985[r];
  if (lens === "wealth") return snap.adults[r] ? snap.wealth[r] / snap.adults[r] : null;
  return null;
}
let currentSnap = null;

function setLens(name) {
  lens = name;
  $$("#lenses [data-lens]").forEach((b) => b.classList.toggle("active", b.dataset.lens === name));
  const L = LENSES[name];
  if (mapReady()) {
    map.setPaintProperty("lens", "fill-color", L.stops
      ? ["case", ["==", ["feature-state", "v"], null], "rgba(0,0,0,0)", ["interpolate", ["linear"], ["feature-state", "v"], ...L.stops]]
      : "rgba(0,0,0,0)");
  }
  renderLegend();
  paintLens();
}

function paintLens() {
  if (!mapReady()) return;
  for (let r = 0; r < sim.R; r++) {
    const v = lensValue(r);
    map.setFeatureState({ source: "regions", id: r }, { v: v == null || Number.isNaN(v) ? null : v });
  }
}

function renderLegend() {
  const L = LENSES[lens];
  let html = "";
  if (L.stops) {
    const cols = L.stops.filter((_, i) => i % 2);
    html += `<div class="tb-title">${L.title.toUpperCase()}</div><div class="ramp" style="background:linear-gradient(90deg,${cols.join(",")})"></div>
      <div class="ramp-labels"><span>${L.lo}</span><span>${L.hi}</span></div>`;
  }
  html += `<div class="tb-title">PEOPLE</div><div class="swatches">${Object.entries(CAT_LABEL).map(([k, v]) =>
    `<span><i class="sw" style="background:${COLORS[k]}"></i>${SHORT[k]}</span>`).join("")}</div>
    <div class="note" style="margin-top:6px"><i class="sw" style="background:#222;border:2px solid #ff3b30"></i>trapped<br><i class="sw" style="background:#222;border:2px solid #ffb36e"></i>hungry 2+ yrs<br><span style="color:#fff">━</span> move &nbsp;<span style="color:#ff4d3d">━</span> forced move</div>`;
  $("#legend").innerHTML = html;
}

// ------------------------------------------------------------------ updates
function updateAgents() {
  const feats = [];
  for (const a of sim.agents) {
    if (!a.alive) continue;
    const cat = a.port.length ? CATEGORY[sim.layers[a.port[0]].name] : "none";
    feats.push({ type: "Feature", properties: { id: a.id, c: cat, t: a.trapped, h: a.fiYears >= 2 }, geometry: { type: "Point", coordinates: [a.lon, a.lat] } });
  }
  map.getSource("agents").setData({ type: "FeatureCollection", features: feats });
}

function updateMoney() {
  const h = sim.history.at(-1);
  if (!h) return map.getSource("money").setData(empty());
  const pairs = [];
  for (let i = 0; i < sim.R; i++) for (let j = 0; j < sim.R; j++) if (h.remit[i][j] > 0) pairs.push([h.remit[i][j], i, j]);
  pairs.sort((a, b) => b[0] - a[0]);
  const top = pairs.slice(0, 40), max = top.length ? top[0][0] : 1;
  map.getSource("money").setData({ type: "FeatureCollection", features: top.map(([v, i, j]) => ({
    type: "Feature", properties: { w: 1 + 7 * (v / max) },
    geometry: { type: "LineString", coordinates: arc(data.regions[i], data.regions[j], 0.18) } })) });
}

function arc(a, b, lift, n = 16) {
  const ax = a.lon, ay = a.lat, bx = b.lon, by = b.lat;
  const mx = (ax + bx) / 2, my = (ay + by) / 2, dx = bx - ax, dy = by - ay;
  const cx = mx - dy * lift, cy = my + dx * lift;
  const pts = [];
  for (let k = 0; k <= n; k++) {
    const t = k / n;
    pts.push([(1 - t) ** 2 * ax + 2 * (1 - t) * t * cx + t * t * bx, (1 - t) ** 2 * ay + 2 * (1 - t) * t * cy + t * t * by]);
  }
  return pts;
}

function updateTopbar() {
  const ppa = sim.peoplePerAgent, snap = currentSnap;
  const alive = snap.pop.reduce((a, b) => a + b, 0);
  $("#s-pop").textContent = fmt(alive * ppa);
  $("#s-moves").textContent = fmt(sim.yearStats.moves * ppa);
  const h = sim.history.at(-1);
  const nAg = h ? h.nAg.reduce((a, b) => a + b, 0) : 0;
  $("#s-hungry").textContent = h && nAg ? Math.round((100 * h.fiAg.reduce((a, b) => a + b, 0)) / nAg) + "%" : "–";
  $("#s-trapped").textContent = fmt(snap.trapped.reduce((a, b) => a + b, 0) * ppa);
  const town = snap.town.reduce((x, y) => x + y, 0), adults = snap.adults.reduce((x, y) => x + y, 0);
  $("#s-urban").textContent = adults ? Math.round((100 * town) / adults) + "%" : "–";
  const y = Math.min(sim.year, END_YEAR);
  $("#d-year").textContent = y;
  $("#d-quarter").textContent = "Q" + sim.quarter;
  const proj = y > 2022;
  $("#d-phase").textContent = proj ? params.scenario + " FUTURE" : "OBSERVED";
  $("#d-phase").classList.toggle("proj", proj);
  $("#tl-fill").style.width = (100 * sim.t) / sim.totalSteps + "%";
}

let lastTicker = 0;
function updateTicker() {
  const ev = sim.events.slice(lastTicker);
  if (!ev.length) return;
  lastTicker = sim.events.length;
  const e = ev.at(-1);
  $("#ticker").innerHTML = `<span class="${e.kind}">${e.text}</span>`;
}

function updateAll(force) {
  if (!mapReady()) return;
  currentSnap = sim.liveSnapshot();
  const now = performance.now();
  if (force || now - lastAgentsUpdate > (speed === 3 ? 250 : 90)) {
    if ($("#show-people").checked) updateAgents();
    lastAgentsUpdate = now;
  }
  paintLens();
  updateTopbar();
  updateTicker();
  if ($("#tab-region").classList.contains("active")) renderRegion();
}

// ------------------------------------------------------------------ main loop
const DELAY = { 1: 700, 2: 260, 3: 70 };
let lastYearSeen = START_YEAR;
function loop() {
  const t0 = performance.now();
  if (!paused && !sim.done && mapReady()) {
    sim.step();
    // hand new moves to the animator
    if ($("#show-moves").checked) {
      const dur = speed === 3 ? 900 : speed === 2 ? 1500 : 2200;
      for (const m of sim.recentMoves) movers.push({ ...m, start: performance.now() + Math.random() * 300, dur });
      if (movers.length > 300) movers.splice(0, movers.length - 300);
    }
    if (sim.recentMoves.some((m) => m.distress)) {
      const m = sim.recentMoves.find((m) => m.distress);
      sim.event(`${sim.year}: hunger forces a family from ${data.regions[m.from].name} to ${data.regions[m.to].name}`, "move", m.from);
    }
    sim.recentMoves.length = 0;
    updateAll(false);
    if (sim.year !== lastYearSeen) {
      lastYearSeen = sim.year;
      if ($("#show-money").checked) updateMoney();
      if ($("#tab-charts").classList.contains("active")) renderCharts();
    }
    if (sim.done) { paused = true; syncTransport(); showEnd(); }
  }
  setTimeout(loop, Math.max(0, (paused ? 150 : DELAY[speed]) - (performance.now() - t0)));
}

function animate(now) {
  if (mapReady()) {
    const trails = [], heads = [];
    movers = movers.filter((m) => now < m.start + m.dur + 700);
    for (const m of movers) {
      if (now < m.start) continue;
      const p = Math.min(1, (now - m.start) / m.dur);
      const fade = p < 1 ? 1 : 1 - (now - m.start - m.dur) / 700;
      const path = arc({ lon: m.fromLon, lat: m.fromLat }, { lon: m.toLon, lat: m.toLat }, 0.22, 24);
      const k = Math.max(1, Math.round(p * 24));
      trails.push({ type: "Feature", properties: { d: m.distress, o: 0.8 * fade }, geometry: { type: "LineString", coordinates: path.slice(0, k + 1) } });
      heads.push({ type: "Feature", properties: { d: m.distress, o: fade }, geometry: { type: "Point", coordinates: path[k] } });
    }
    map.getSource("trails").setData({ type: "FeatureCollection", features: trails });
    map.getSource("heads").setData({ type: "FeatureCollection", features: heads });
  }
  requestAnimationFrame(animate);
}

// ------------------------------------------------------------------ UI wiring
function syncTransport() {
  $("#btn-pause").classList.toggle("active", paused);
  $$("[data-speed]").forEach((b) => b.classList.toggle("active", !paused && +b.dataset.speed === speed));
}

function bindUi() {
  $$("#lenses [data-lens]").forEach((b) => b.addEventListener("click", () => setLens(b.dataset.lens)));
  $("#btn-pause").addEventListener("click", () => { paused = !paused; syncTransport(); });
  $$("[data-speed]").forEach((b) => b.addEventListener("click", () => { speed = +b.dataset.speed; paused = false; syncTransport(); }));
  $("#btn-restart").addEventListener("click", () => restart());
  $("#btn-theme").addEventListener("click", () => applyTheme(theme === "modern" ? "retro" : "modern", true));
  $$(".tabs button").forEach((b) => b.addEventListener("click", () => showTab(b.dataset.tab)));
  $("#show-people").addEventListener("change", (e) => {
    map.setLayoutProperty("agents", "visibility", e.target.checked ? "visible" : "none");
    map.setLayoutProperty("villages", "visibility", e.target.checked ? "visible" : "none");
    if (e.target.checked) updateAgents();
  });
  $("#show-moves").addEventListener("change", (e) => { if (!e.target.checked) movers = []; });
  $("#show-money").addEventListener("change", (e) => {
    map.setLayoutProperty("money", "visibility", e.target.checked ? "visible" : "none");
    if (e.target.checked) updateMoney();
  });
  document.addEventListener("keydown", (e) => {
    if (e.target.tagName === "INPUT" || e.target.tagName === "SELECT") return;
    if (e.code === "Space") { paused = !paused; syncTransport(); e.preventDefault(); }
  });
  syncTransport();
}

function showTab(name) {
  $$(".tabs button").forEach((b) => b.classList.toggle("active", b.dataset.tab === name));
  $$(".tab").forEach((t) => t.classList.toggle("active", t.id === "tab-" + name));
  if (name === "charts") renderCharts();
  if (name === "region") renderRegion();
}

function restart() {
  if (selected != null && mapReady()) map.setFeatureState({ source: "regions", id: selected }, { sel: false });
  selected = null; selectedAgent = null;
  newSim();
  lastYearSeen = START_YEAR;
  if (mapReady()) {
    map.getSource("settlements").setData(settlementsGeo());
    map.getSource("money").setData(empty());
  }
  updateAll(true);
  renderCharts();
  renderRegion();
}

// ------------------------------------------------------------------ region + person
function selectRegion(r) {
  if (selected != null) map.setFeatureState({ source: "regions", id: selected }, { sel: false });
  selected = r; selectedAgent = null;
  map.setFeatureState({ source: "regions", id: r }, { sel: true });
  showTab("region");
}

function selectAgent(id) {
  selectedAgent = id;
  const a = sim.agents[id];
  if (selected != null) map.setFeatureState({ source: "regions", id: selected }, { sel: false });
  selected = a.region;
  map.setFeatureState({ source: "regions", id: selected }, { sel: true });
  showTab("region");
}

let lastRegionRender = 0;
function renderRegion() {
  const el = $("#tab-region");
  if (selected == null) { el.innerHTML = `<p class="hint">Click a region on the map to inspect it, or click a dot to meet one person.</p>`; return; }
  const now = performance.now();
  if (now - lastRegionRender < 300) return;
  lastRegionRender = now;
  const r = selected, reg = data.regions[r], snap = currentSnap || sim.liveSnapshot(), ppa = sim.peoplePerAgent;
  const h = sim.history.at(-1);
  let html = "";

  if (selectedAgent != null) {
    const a = sim.agents[selectedAgent];
    const job = a.port.length ? a.port.map((l) => LAYER_LABEL[sim.layers[l].name]).join(" + ") : "none yet";
    const friends = a.contacts.map((i) => sim.agents[i]).filter((c) => c.alive);
    const away = friends.filter((c) => c.region !== a.region).map((c) => data.regions[c.region].name);
    html += `<h2>MEET ONE PERSON</h2>
      <p><span class="kbd">${a.female ? "Woman" : "Man"}, ${Math.floor(a.age)}</span> ${a.alive ? "" : "<span style='color:#ff5a4e'>(died)</span>"} living in <b>${data.regions[a.region].name}</b>.</p>
      <p>Earns a living from: <span class="kbd">${job}</span></p>
      <p>Savings: <span class="kbd">${a.wealth.toFixed(1)}</span> · bad years in a row: <span class="kbd">${a.fiYears}</span>${a.trapped ? " · <span style='color:#ff5a4e'>TRAPPED: wants to move, can't afford it</span>" : ""}</p>
      <p>Knows ${friends.length} people${away.length ? `, including some in ${[...new Set(away)].join(", ")}` : ", all close to home"}. That's where they'd think of moving.</p>
      <p class="note">Each dot stands for about ${fmt(ppa)} real people.</p>`;
  }

  const pop = snap.pop[r] * ppa;
  // moves since 1985: finished years in history plus the year in progress
  let cumIn = 0, cumOut = 0;
  for (const ys of [...sim.history, sim.yearStats]) {
    for (let i = 0; i < ys.flows.length; i++) cumIn += ys.flows[i][r];
    cumOut += ys.flows[r].reduce((s, v) => s + v, 0);
  }
  const net = (cumIn - cumOut) * ppa;
  const netText = Math.abs(net) < 0.5 * ppa ? "about even"
    : `<span style="color:${net > 0 ? "#7cd34a" : "#ff9d6e"}">${net > 0 ? "+" : "−"}${fmt(Math.abs(net))} (${net > 0 ? "receiving" : "sending"})</span>`;
  html += `<h2>${reg.name.toUpperCase()}</h2>
    <p class="note">${reg.province} province</p>
    <table><tr><td>People now</td><td class="n">${fmt(pop)}</td></tr>
    <tr><td>People in 1985</td><td class="n">${fmt(pop1985[r] * ppa)}</td></tr>
    <tr><td>Hungry farm households (last year)</td><td class="n">${h && h.nAg[r] ? Math.round((100 * h.fiAg[r]) / h.nAg[r]) + "%" : "–"}</td></tr>
    <tr><td>Trapped</td><td class="n">${fmt(snap.trapped[r] * ppa)}</td></tr>
    <tr><td>Moved in / out this year</td><td class="n">${fmt(sim.yearStats.flows.reduce((s, row) => s + row[r], 0) * ppa)} / ${fmt(sim.yearStats.flows[r].reduce((s, v) => s + v, 0) * ppa)}</td></tr>
    <tr><td>Moved in / out since 1985</td><td class="n">${fmt(cumIn * ppa)} / ${fmt(cumOut * ppa)}</td></tr>
    <tr><td>Net migration since 1985</td><td class="n">${netText}</td></tr></table>
    <p class="note">One year's moves swing a lot, and moves in and out largely cancel: the net figure since 1985 shows whether a region is really sending or receiving people.</p>`;

  // jobs
  const jobs = Object.entries(snap.jobs[r]).sort((a, b) => b[1] - a[1]);
  const total = jobs.reduce((s, [, v]) => s + v, 0) || 1;
  html += `<h3>HOW PEOPLE EARN A LIVING</h3><table>` + jobs.map(([k, v]) => {
    const l = sim.layerIndex[k], inc = sim.income ? sim.income[r][l] * 4 : 0;
    return `<tr><td><i class="sw" style="background:${COLORS[CATEGORY[k]]}"></i>${LAYER_LABEL[k]}</td><td class="n">${Math.round((100 * v) / total)}%</td></tr>`;
  }).join("") + `</table>`;

  // harvest
  const crops = sim.layers.map((l, i) => ({ l, i })).filter(({ l, i }) => l.crop && sim.allowed[r][i]);
  html += `<h3>THIS YEAR'S HARVEST (VS NORMAL)</h3><table>` + crops.map(({ l, i }) => {
    const v = sim.yieldFactors[r][i];
    const col = v < 0.6 ? "#ff5a4e" : v < 0.8 ? "#f2c94c" : "#7cd34a";
    return `<tr><td>${LAYER_LABEL[l.name]}</td><td style="width:45%"><div class="bar"><i style="width:${v * 100}%;background:${col}"></i></div></td><td class="n">${Math.round(v * 100)}%</td></tr>`;
  }).join("") + `</table>`;

  html += `<h3>RAIN VS NORMAL, 1981–2085</h3><canvas id="c-spei" width="360" height="110"></canvas>
    <p class="note">Brown = drier than normal, blue = wetter. Left of the dashed line is measured; right is the ${params.scenario} projection. The gold line is today.</p>`;

  // destinations
  const outs = [];
  for (const yh of sim.history) yh.flows[r].forEach((v, j) => { if (v) outs[j] = (outs[j] || 0) + v; });
  const top = outs.map((v, j) => [v || 0, j]).filter(([v]) => v).sort((a, b) => b[0] - a[0]).slice(0, 5);
  if (top.length) html += `<h3>WHERE LEAVERS WENT (SINCE 1985)</h3><table>${top.map(([v, j]) => `<tr><td>${data.regions[j].name}</td><td class="n">${fmt(v * ppa)}</td></tr>`).join("")}</table>`;
  el.innerHTML = html;
  drawSpei($("#c-spei"), r);
}

function drawSpei(c, r) {
  const ctx = c.getContext("2d"), W = c.width, H = c.height, S = data.spei[params.scenario][r];
  ctx.clearRect(0, 0, W, H);
  const n = S.length, mid = H / 2, sc = H / 6;
  // yearly means for legibility
  for (let y = 0; y < n / 12; y++) {
    const vals = S.slice(y * 12, y * 12 + 12).filter((v) => v != null);
    if (!vals.length) continue;
    const v = vals.reduce((a, b) => a + b, 0) / vals.length;
    const x = (y / (n / 12)) * W, w = W / (n / 12) + 0.5;
    ctx.fillStyle = v < 0 ? "#d9822b" : "#4d9fd6";
    ctx.fillRect(x, v < 0 ? mid : mid - v * sc, w, Math.abs(v) * sc);
  }
  ctx.strokeStyle = "#555"; ctx.beginPath(); ctx.moveTo(0, mid); ctx.lineTo(W, mid); ctx.stroke();
  const xObs = ((2023 - 1981) / (n / 12)) * W;
  ctx.setLineDash([3, 3]); ctx.strokeStyle = "#aaa"; ctx.beginPath(); ctx.moveTo(xObs, 0); ctx.lineTo(xObs, H); ctx.stroke(); ctx.setLineDash([]);
  const xNow = ((sim.year - 1981 + sim.quarter / 4) / (n / 12)) * W;
  ctx.strokeStyle = "#f2c94c"; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(xNow, 0); ctx.lineTo(xNow, H); ctx.stroke(); ctx.lineWidth = 1;
  ctx.fillStyle = "#a59fb4"; ctx.font = chartFont();
  ctx.fillText("1981", 2, H - 3); ctx.fillText("2022", xObs - 14, H - 3); ctx.fillText("2085", W - 26, H - 3);
}

// ------------------------------------------------------------------ charts
function renderCharts() {
  const el = $("#tab-charts");
  if (!sim.history.length) { el.innerHTML = `<p class="hint">Charts appear after the first simulated year. Press ▶.</p>`; return; }
  el.innerHTML = `<h2>THE STORY SO FAR</h2>
    <h3>HOW PEOPLE EARN A LIVING</h3><canvas id="c-jobs" width="360" height="150"></canvas>
    <div class="swatches">${["rice", "maize", "cassava", "vanilla", "cash", "urban", "skilled", "school"].map((k) => `<span><i class="sw" style="background:${COLORS[k]}"></i>${CAT_LABEL[k]}</span>`).join("")}</div>
    <h3>PEOPLE MOVING REGION EACH YEAR</h3><canvas id="c-moves" width="360" height="120"></canvas>
    <p class="note"><span style="color:#fff">■</span> chose to move &nbsp; <span style="color:#ff4d3d">■</span> forced by hunger</p>
    <h3>HUNGRY FARMS AND TRAPPED PEOPLE</h3><canvas id="c-fi" width="360" height="120"></canvas>
    <p class="note"><span style="color:#ffb36e">━</span> % farm households hungry &nbsp; <span style="color:#ff3b30">━</span> people trapped (% of adults)</p>`;
  const H = sim.history, ppa = sim.peoplePerAgent;
  const cats = ["rice", "maize", "cassava", "vanilla", "cash", "school", "skilled", "urban"];
  stacked($("#c-jobs"), H.map((h) => cats.map((k) => h.jobs[k] || 0)), cats.map((k) => COLORS[k]));
  bars($("#c-moves"), H.map((h) => [(h.moves - h.distressMoves) * ppa, h.distressMoves * ppa]), ["#ffffff", "#ff4d3d"]);
  lines($("#c-fi"), [H.map((h) => { const n = h.nAg.reduce((a, b) => a + b, 0); return n ? (100 * h.fiAg.reduce((a, b) => a + b, 0)) / n : 0; }),
    H.map((h) => (h.adults ? (100 * h.trapped) / h.adults : 0))], ["#ffb36e", "#ff3b30"]);
}

function axes(ctx, W, H, maxV, label) {
  ctx.fillStyle = "#a59fb4"; ctx.font = chartFont();
  ctx.fillText(label(maxV), 2, 11);
  const years = END_YEAR - START_YEAR + 1;
  for (const y of [1985, 2022, 2050, 2085]) {
    const x = ((y - START_YEAR) / years) * W;
    ctx.fillText(y, Math.min(W - 26, x + 2), H - 2);
    if (y === 2022) { ctx.setLineDash([3, 3]); ctx.strokeStyle = "#666"; ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke(); ctx.setLineDash([]); }
  }
}

function stacked(c, rows, cols) {
  const ctx = c.getContext("2d"), W = c.width, H = c.height - 12, years = END_YEAR - START_YEAR + 1;
  ctx.clearRect(0, 0, c.width, c.height);
  rows.forEach((row, i) => {
    const tot = row.reduce((a, b) => a + b, 0) || 1;
    let y = H;
    row.forEach((v, k) => { const h = (v / tot) * H; ctx.fillStyle = cols[k]; ctx.fillRect((i / years) * W, y - h, W / years + 0.6, h); y -= h; });
  });
  axes(ctx, W, c.height, 100, () => "share of adults");
}

function bars(c, rows, cols) {
  const ctx = c.getContext("2d"), W = c.width, H = c.height - 14, years = END_YEAR - START_YEAR + 1;
  ctx.clearRect(0, 0, c.width, c.height);
  const max = Math.max(1, ...rows.map((r) => r[0] + r[1]));
  rows.forEach((row, i) => {
    let y = H;
    row.forEach((v, k) => { const h = (v / max) * (H - 12); ctx.fillStyle = cols[k]; ctx.fillRect((i / years) * W, y - h, Math.max(1, W / years - 0.6), h); y -= h; });
  });
  axes(ctx, W, c.height, max, (m) => fmt(m) + " / yr");
}

function lines(c, series, cols) {
  const ctx = c.getContext("2d"), W = c.width, H = c.height - 14, years = END_YEAR - START_YEAR + 1;
  ctx.clearRect(0, 0, c.width, c.height);
  const max = Math.max(10, ...series.flat());
  series.forEach((s, k) => {
    ctx.strokeStyle = cols[k]; ctx.lineWidth = 2; ctx.beginPath();
    s.forEach((v, i) => { const x = ((i + 0.5) / years) * W, y = H - (v / max) * (H - 12); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); });
    ctx.stroke();
  });
  ctx.lineWidth = 1;
  axes(ctx, W, c.height, max, (m) => Math.round(m) + "%");
}

// ------------------------------------------------------------------ rules
const RULES = [
  { key: "scenario", label: "Climate future after 2022", type: "select", options: [["SSP2", "SSP2: middle of the road"], ["SSP5", "SSP5: high emissions"]],
    help: "Picks the projected drought, crop-loss and birth/death data for 2023–2085." },
  { key: "droughtScale", label: "How hard drought hits harvests", min: 0, max: 0.6, step: 0.01, midas: 0.10,
    help: "Yield change per unit of SPEI at harvest time. A bad drought (SPEI −2) with 0.30 cuts the harvest by 60 points. Calibrated range 0.05–0.40." },
  { key: "subsistence", label: "Cost of feeding a household (per quarter)", min: 0.1, max: 6, step: 0.1, midas: 0.3,
    help: "What each adult must spend to live. Calibrated range 0.1–10." },
  { key: "urbanMult", label: "Town wages vs farm income", min: 0.5, max: 2.5, step: 0.05, midas: 1.0,
    help: "Multiplies all town-job incomes. The repo notes this ratio has no empirical basis, so it is calibrated (0.5–1.5)." },
  { key: "movingCost", label: "Cost of a long-distance move", min: 0, max: 300, step: 5, midas: 0,
    help: "Rises with distance (free under 50 miles, full price beyond 400)." },
  { key: "smallFarmCost", label: "Cost to start a small farm", min: 0, max: 400, step: 10, midas: 100 },
  { key: "largeFarmCost", label: "Cost to start vanilla / cash crops", min: 0, max: 1000, step: 10, midas: 400 },
  { key: "shareFraction", label: "Share of income sent to family & friends", min: 0, max: 0.8, step: 0.05, midas: 0.4 },
  { key: "distress", label: "Hunger forces moves (distress overlay)", type: "check", midas: false,
    help: "Roland's newest addition: after several hungry years a family must leave, selling assets if needed. Off by default in MIDAS." },
  { key: "distressYears", label: "…after this many hungry years", min: 1, max: 6, step: 1, midas: 3 },
  { key: "seed", label: "Random seed", min: 1, max: 9999, step: 1, help: "Same seed + same rules = same history. Change it to see how much is luck." },
];

function buildRules() {
  const el = $("#tab-rules");
  el.innerHTML = `<h2>RULES OF THE WORLD</h2>
    <p>These dials are the model's unknowns. The real project tunes about 65 of them by running the model thousands of times and keeping the settings that best match the 2018 census.</p>` +
    RULES.map((r) => {
      if (r.type === "select") return `<div class="rule"><label>${r.label}</label><select data-k="${r.key}">${r.options.map(([v, t]) => `<option value="${v}">${t}</option>`).join("")}</select><small>${r.help || ""}</small></div>`;
      if (r.type === "check") return `<div class="rule"><label class="chk"><input type="checkbox" data-k="${r.key}"> ${r.label}</label><small>${r.help || ""}</small></div>`;
      return `<div class="rule"><label>${r.label}<b data-v="${r.key}"></b></label><input type="range" data-k="${r.key}" min="${r.min}" max="${r.max}" step="${r.step}"><small>${r.midas != null ? "MIDAS default: " + r.midas + ". " : ""}${r.help || ""}</small></div>`;
    }).join("") +
    `<div class="step-nav"><button id="apply-rules">APPLY & RESTART</button><button id="preset-illus">TUNED FOR THIS DEMO</button><button id="preset-midas">MIDAS DEFAULTS</button></div>
     <p class="note">“Tuned for this demo” uses values inside the real calibration ranges that make hunger and moves visible. “MIDAS defaults” are the values in Roland's readParameters.m: with those, almost nobody goes hungry, which is exactly why the model needs calibrating.</p>`;
  syncRules();
  el.addEventListener("input", (e) => {
    const k = e.target.dataset.k; if (!k) return;
    const v = e.target.type === "checkbox" ? e.target.checked : e.target.tagName === "SELECT" ? e.target.value : +e.target.value;
    params[k] = v; syncRules();
  });
  $("#apply-rules").addEventListener("click", () => restart());
  $("#preset-illus").addEventListener("click", () => { params = { ...DEFAULT_PARAMS, scenario: params.scenario, distress: params.distress }; syncRules(); restart(); });
  $("#preset-midas").addEventListener("click", () => { params = { ...DEFAULT_PARAMS, ...MIDAS_DEFAULTS, scenario: params.scenario, distress: false }; syncRules(); restart(); });
}

function syncRules() {
  $$("#tab-rules [data-k]").forEach((i) => {
    const v = params[i.dataset.k];
    if (i.type === "checkbox") i.checked = !!v; else i.value = v;
  });
  $$("#tab-rules [data-v]").forEach((b) => { b.textContent = params[b.dataset.v]; });
}

// ------------------------------------------------------------------ advisor / tour
const flyTo = (lon, lat, zoom, pitch) => map.flyTo({ center: [lon, lat], zoom, pitch: usingMapbox ? Math.max(50, pitch ?? 50) : 0, duration: 2500, essential: true });
const regionByName = (n) => data.regions.findIndex((r) => r.name === n);

const TOUR = [
  {
    face: "🧭", title: "WELCOME TO MIDAS",
    html: () => `<p>This is Madagascar as Roland's computer model sees it: <b>22 regions</b>, and people living in them from <b>1985 to 2085</b>.</p>
      <p>Each dot is a person, standing in for about <span class="kbd">${fmt(sim.peoplePerAgent)}</span> real ones. Its colour is how they earn a living. Time moves one quarter-year at a time.</p>
      <p>Nobody tells the dots where to go. Each follows a few simple rules, and migration <i>emerges</i> from millions of small decisions. This tour explains those rules one at a time.</p>`,
    go: () => { setLens("none"); flyTo(46.6, -19.3, 5.1, 40); },
  },
  {
    face: "☂", title: "1. THE RAIN",
    html: () => `<p>The colours now show whether each region has been <b>wetter or drier than normal</b> over the last 6 months, an index called <b>SPEI-6</b>.</p>
      <p>Up to 2022 these are <b>real measurements</b>. After that they are a <b>projection</b> for the climate future you pick in RULES: SSP2 (middle of the road) or SSP5 (high emissions).</p>
      <p>The south (Androy, Anosy, Atsimo-Andrefana) is the driest, poorest corner. Watch it brown out in the late 2010s.</p>`,
    go: () => { setLens("spei"); flyTo(45.3, -23.6, 6.2, 55); },
  },
  {
    face: "🌾", title: "2. THE HARVEST",
    html: () => `<p>Farms pay out once a year, at harvest: rice in Q2, maize in Q1, cassava and vanilla in Q4.</p>
      <p>How big the harvest is depends on two things:</p>
      <p>• a <b>long-run expected loss</b> from drought for each crop and region, from an expert climate-risk study (GRMA), which gets worse after 2025;</p>
      <p>• a <b>this-year kick</b>: drier than normal at harvest time means a smaller crop, wetter means a bigger one.</p>
      <p>Cassava copes with drought best; maize worst.</p>`,
    go: () => { setLens("yield"); flyTo(46.6, -20.5, 5.4, 45); },
  },
  {
    face: "⚒", title: "3. WAYS TO EARN A LIVING",
    html: () => `<p>Everyone picks a <b>portfolio</b> of up to three jobs from ten options:</p>
      <table>${sim.layers.map((l) => `<tr><td><i class="sw" style="background:${COLORS[CATEGORY[l.name]]}"></i>${LAYER_LABEL[l.name]}</td><td class="n">${l.meanUtility}/yr</td></tr>`).join("")}</table>
      <p>But there are limits: <b>time</b> (you can't farm full-time and commute to town), <b>skills</b> (skilled work needs school first) and <b>money</b> (a new farm costs ${params.smallFarmCost}, a vanilla plantation ${params.largeFarmCost}, many years of income). Rice grows only in some regions, and vanilla only in Sava and Analanjirofo.</p>`,
    go: () => { setLens("none"); flyTo(49.6, -14.8, 6.6, 50); },
  },
  {
    face: "⚖", title: "4. CROWDING",
    html: () => `<p>Jobs don't pay a fixed wage. <b>The more people in a region doing the same thing, the less each one earns</b>: more maize on the same market, more workers chasing the same town jobs.</p>
      <p>Farmers are partly protected: most of a crop is <b>eaten at home</b> (75% of rice, 85% of cassava) and only the surplus is sold. Town jobs have no such cushion.</p>
      <p>This is what stops everyone piling into the best-paid job, and it's why a growing population makes life harder.</p>`,
    go: () => { setLens("growth"); flyTo(47.4, -18.9, 7.5, 55); },
  },
  {
    face: "💌", title: "5. FAMILY & FRIENDS",
    html: () => `<p>Everyone has a small <b>social network</b>: family, neighbours and a few contacts further away. Babies are linked to their mothers, and people slowly meet friends of friends.</p>
      <p>The network does two jobs. It <b>shares money</b>: people send part of their income to contacts (the gold lines show money sent between regions). And it <b>spreads information</b>: you mostly consider moving to places where you know someone.</p>
      <p>So migration snowballs along old paths: <b>chain migration</b>.</p>`,
    go: () => { setLens("none"); $("#show-money").checked = true; map.setLayoutProperty("money", "visibility", "visible"); updateMoney(); flyTo(46.6, -19.3, 5.1, 35); },
  },
  {
    face: "🤔", title: "6. DECIDING TO MOVE",
    html: () => `<p>Every so often a person reconsiders. They look at home, the regions their contacts live in, and one random place, and ask: <b>which portfolio, where, gives me the best income over the next 10 years</b>, after paying to move and to start any new job?</p>
      <p>Expectations come from what those jobs <b>actually paid recently</b>, so a run of droughts makes farming look worse.</p>
      <p>If the best option is elsewhere but they <b>can't afford the move</b>, they're <span style="color:#ff5a4e">TRAPPED</span> (red outline). Poverty can stop people leaving exactly when they most need to.</p>`,
    go: () => { setLens("wealth"); flyTo(46.6, -19.3, 5.1, 40); },
  },
  {
    face: "🍚", title: "7. HUNGER & FORCED MOVES",
    html: () => `<p>At the end of each year, anyone whose savings <b>fell</b> counts as <b>food-insecure</b>: the year's income didn't cover the year's food.</p>
      <p>Roland's newest rule (off in MIDAS by default; switch it on in RULES) is the <b>distress overlay</b>: after <b>${params.distressYears} hungry years</b> a family must leave, selling livestock and grain if needed, even when the numbers say stay. Those moves are drawn in <span style="color:#ff4d3d">red</span>.</p>
      <p>This captures something the standard "move for better income" logic misses: in a drought, people often leave <i>because</i> they're poor, not because they've saved up.</p>`,
    go: () => { setLens("hunger"); flyTo(45.4, -23.8, 6.3, 55); },
  },
  {
    face: "👶", title: "8. BIRTHS & DEATHS",
    html: () => `<p>Each quarter people age, and may have a baby or die, using <b>Madagascar's national birth and death rates</b> for that year from the Wittgenstein Centre projections (matched to SSP2 or SSP5).</p>
      <p>The population roughly <b>triples by 2025</b> and keeps growing, so crowding keeps rising even without any drought.</p>
      <p>Young people get a starting job where they grew up, like inheriting the family plot.</p>`,
    go: () => { setLens("growth"); flyTo(46.6, -19.3, 5.1, 30); showTab("charts"); showTab("advisor"); },
  },
  {
    face: "🔬", title: "9. WHAT'S REAL HERE?",
    html: () => `<p><b>Real data:</b> region outlines, 1985 population, measured rainfall 1981–2022, projected rainfall and crop losses, birth and death rates, and the list of jobs, all straight from Roland's repo.</p>
      <p><b>Real rules:</b> crowding, harvest seasons, drought kicks, networks, sharing money, moving costs, credit limits, trapped people and the distress overlay all follow the MIDAS code, simplified to run in your browser.</p>
      <p><b>Not real:</b> the dial settings. The actual model is <b>calibrated</b>: run thousands of times on a computing cluster to find settings that reproduce the 2018 census migration. This demo is not, so treat its numbers as a story, not a forecast. Try the RULES tab to see how much the dials matter.</p>`,
    go: () => { setLens("spei"); flyTo(46.6, -19.3, 5.1, 40); },
  },
];

function renderAdvisor() {
  const s = TOUR[tourStep];
  $("#tab-advisor").innerHTML = `<div class="advisor-face">${s.face}</div><h2>${s.title}</h2>${s.html()}
    <div class="step-nav">
      <button id="tour-prev" ${tourStep === 0 ? "disabled" : ""}>◀ BACK</button>
      <button id="tour-next">${tourStep === TOUR.length - 1 ? "START AGAIN" : "NEXT ▶"}</button>
      <button id="tour-play">${paused ? "▶ RUN TIME" : "❚❚ PAUSE"}</button>
    </div>
    <p class="note" style="margin-top:10px">Step ${tourStep + 1} of ${TOUR.length}. Space bar pauses. Click a region or a dot to inspect it.</p>`;
  $("#tour-prev").onclick = () => { tourStep = Math.max(0, tourStep - 1); goStep(); };
  $("#tour-next").onclick = () => { tourStep = (tourStep + 1) % TOUR.length; goStep(); };
  $("#tour-play").onclick = () => { paused = !paused; syncTransport(); renderAdvisor(); };
}

function goStep() { renderAdvisor(); if (mapReady()) TOUR[tourStep].go(); }

// ------------------------------------------------------------------ modals
function modal(html) { $("#modal-box").innerHTML = html; $("#modal").classList.remove("hidden"); }
function closeModal() { $("#modal").classList.add("hidden"); }

function showTitle() {
  modal(`<h1>MIDAS: MADAGASCAR</h1>
    <p>Why do people leave home? Here's a world of <b>${sim.agents.length.toLocaleString()} simulated people</b> living through a century of Madagascar's rains, harvests, booms and droughts, built on the data and rules of the <b>MIDAS</b> migration model.</p>
    <p>Nobody scripts where they go. Each person just tries to make a living, and you watch migration emerge.</p>
    <div class="row"><button id="m-tour">TAKE THE TOUR</button><button id="m-play">JUST PLAY</button></div>
    <p class="note" style="margin-top:14px">Based on rolsmith/MIDAS-Madagascar (Cornell's MIDAS model adapted by a University of East Anglia team). An illustrative, uncalibrated re-implementation; not the research model itself.</p>`);
  $("#m-tour").onclick = () => { closeModal(); tourStep = 0; showTab("advisor"); goStep(); };
  $("#m-play").onclick = () => { closeModal(); paused = false; syncTransport(); };
}

function showEnd() {
  const H = sim.history, first = H[0], last = H.at(-1), ppa = sim.peoplePerAgent;
  const moved = H.reduce((s, h) => s + h.moves, 0) * ppa, forced = H.reduce((s, h) => s + h.distressMoves, 0) * ppa;
  modal(`<h1>2085: THE CENTURY IN REVIEW</h1>
    <p>Population grew from <b>${fmt(first.pop.reduce((a, b) => a + b) * ppa)}</b> to <b>${fmt(last.pop.reduce((a, b) => a + b) * ppa)}</b>.</p>
    <p><b>${fmt(moved)}</b> moves between regions${forced ? `, <b>${fmt(forced)}</b> of them forced by hunger` : ""}.</p>
    <p>Climate future: <b>${params.scenario}</b>. Try the other one, or switch the hunger rule on, in the RULES tab and compare.</p>
    <div class="row"><button id="m-again">RUN AGAIN</button><button id="m-close">LOOK AROUND</button></div>`);
  $("#m-again").onclick = () => { closeModal(); restart(); paused = false; syncTransport(); };
  $("#m-close").onclick = () => { closeModal(); showTab("charts"); };
}

boot().catch((e) => { console.error(e); $("#loading").textContent = "Could not load: " + e.message; });
