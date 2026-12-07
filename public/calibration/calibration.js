// Calibration notes page: draws the charts from data.json and runs the trained
// emulator (a small neural network exported from calibration/emulator.pt) in the browser.

const DIAL_INFO = {
  droughtScale: { name: "Drought strength", help: "How hard a dry season cuts harvests.", fmt: (v) => v.toFixed(2) },
  subsistence: { name: "Cost of living", help: "What a household must spend each quarter to get by.", fmt: (v) => v.toFixed(2) },
  urbanMult: { name: "Town wage premium", help: "How much more town jobs pay than the model's default.", fmt: (v) => "×" + v.toFixed(2) },
  movingCost: { name: "Cost of moving", help: "What a long move between regions costs a family.", fmt: (v) => v.toFixed(0) },
  shareFraction: { name: "Money sent home", help: "Share of a migrant's income sent back to family.", fmt: (v) => Math.round(v * 100) + "%" },
  decisionRate: { name: "How often people reconsider", help: "Chance each quarter that an adult rethinks where to live and work.", fmt: (v) => Math.round(v * 100) + "%" },
};
const OUTCOMES = ["food insecurity", "town jobs, national", "town jobs, average region"];
const OUT_COLOURS = ["#e8923a", "#5fb0ea", "#a9d5f5"];
const NS = "http://www.w3.org/2000/svg";
const pct = (v, d = 0) => (v * 100).toFixed(d) + "%";

function svg(w, h) {
  const s = document.createElementNS(NS, "svg");
  s.setAttribute("viewBox", `0 0 ${w} ${h}`);
  return s;
}
function el(parent, tag, attrs = {}, text) {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (text !== undefined) e.textContent = text;
  parent.appendChild(e);
  return e;
}

// ---------------------------------------------------------------- the emulator
function makeEmulator(D) {
  const dials = Object.keys(D.dials);
  return (values) => {
    let x = dials.map((d) => (values[d] - D.dials[d][0]) / (D.dials[d][1] - D.dials[d][0]));
    D.layers.forEach((L, li) => {
      const y = L.b.slice();
      for (let i = 0; i < y.length; i++) {
        const w = L.W[i];
        let s = y[i];
        for (let j = 0; j < x.length; j++) s += w[j] * x[j];
        y[i] = li < D.layers.length - 1 ? s / (1 + Math.exp(-s)) : s; // SiLU between layers
      }
      x = y;
    });
    const out = {};
    D.outputs.forEach((name, i) => { out[name] = Math.min(1, Math.max(0, x[i] * D.y_std[i] + D.y_mean[i])); });
    return out;
  };
}

function strength(D, dial) {
  const m = Math.max(...OUTCOMES.map((o) => D.sensitivity[o][dial]));
  return m >= 0.5 ? ["strong", "matters a lot"] : m >= 0.05 ? ["some", "matters a little"] : ["weak", "barely matters"];
}

// ---------------------------------------------------------------- 1. sensitivity chart
function drawSensitivity(D) {
  const rows = [...Object.keys(D.dials), "(luck)"]
    .map((k) => ({ k, vals: OUTCOMES.map((o) => Math.max(0, Math.min(1, D.sensitivity[o][k]))) }))
    .sort((a, b) => (a.k === "(luck)") - (b.k === "(luck)") || Math.max(...b.vals) - Math.max(...a.vals));
  const W = 900, left = 230, right = 60, barH = 11, rowH = 3 * barH + 16, top = 34;
  const H = top + rows.length * rowH + 30;
  const s = svg(W, H), x = (v) => left + v * (W - left - right);
  OUTCOMES.forEach((o, i) => {
    el(s, "rect", { x: left + i * 200, y: 4, width: 12, height: 12, fill: OUT_COLOURS[i] });
    el(s, "text", { x: left + i * 200 + 18, y: 15 }, o);
  });
  [0, 0.25, 0.5, 0.75, 1].forEach((v) => {
    el(s, "line", { x1: x(v), x2: x(v), y1: top - 4, y2: H - 24, class: "axis", "stroke-dasharray": v ? "2 4" : "" });
    el(s, "text", { x: x(v), y: H - 6, "text-anchor": "middle", class: "dim" }, pct(v));
  });
  rows.forEach((r, ri) => {
    const y0 = top + ri * rowH;
    const label = r.k === "(luck)" ? "Luck (random seed)" : DIAL_INFO[r.k].name;
    el(s, "text", { x: left - 12, y: y0 + rowH / 2 - 2, "text-anchor": "end", "font-weight": 600 }, label);
    if (r.k !== "(luck)") el(s, "text", { x: left - 12, y: y0 + rowH / 2 + 15, "text-anchor": "end", class: "dim", "font-size": 12 }, strength(D, r.k)[1]);
    r.vals.forEach((v, i) => {
      const y = y0 + 4 + i * barH;
      el(s, "rect", { x: left, y, width: Math.max(1.5, x(v) - left), height: barH - 2, fill: OUT_COLOURS[i] });
      el(s, "text", { x: Math.max(x(v), left + 1.5) + 6, y: y + barH - 3, "font-size": 11, class: "dim" }, v < 0.005 ? "<1%" : pct(v));
    });
  });
  document.getElementById("sens-chart").appendChild(s);
}

// ---------------------------------------------------------------- 2. live emulator
function setupEmulator(D) {
  const emulate = makeEmulator(D);
  const dials = Object.keys(D.dials);
  const values = Object.fromEntries(dials.map((d) => [d, (D.dials[d][0] + D.dials[d][1]) / 2]));
  const box = document.getElementById("dials");
  const inputs = {};
  dials.forEach((d) => {
    const [lo, hi] = D.dials[d], info = DIAL_INFO[d], [cls, txt] = strength(D, d);
    const div = document.createElement("div");
    div.className = "dial " + cls;
    div.innerHTML = `<label><span>${info.name}</span><span class="val"></span></label>
      <div class="help">${info.help} <span class="tag ${cls}">${txt}</span></div>
      <input type="range" min="${lo}" max="${hi}" step="${(hi - lo) / 200}">`;
    box.appendChild(div);
    const input = div.querySelector("input");
    input.value = values[d];
    input.addEventListener("input", () => { values[d] = +input.value; update(); });
    inputs[d] = { input, val: div.querySelector(".val") };
  });

  const regions = Object.keys(D.targets.urban);
  const order = [...regions].sort((a, b) => D.targets.urban[b] - D.targets.urban[a]);
  const W = 640, left = 170, right = 50, rowH = 19, top = 8, H = top + order.length * rowH + 26;
  const s = svg(W, H), x = (v) => left + v * (W - left - right) / 0.7;
  [0, 0.2, 0.4, 0.6].forEach((v) => {
    el(s, "line", { x1: x(v), x2: x(v), y1: top, y2: H - 22, class: "axis", "stroke-dasharray": v ? "2 4" : "" });
    el(s, "text", { x: x(v), y: H - 6, "text-anchor": "middle", class: "dim", "font-size": 12 }, pct(v));
  });
  const bars = {};
  order.forEach((r, i) => {
    const y = top + i * rowH;
    el(s, "text", { x: left - 8, y: y + 13, "text-anchor": "end", "font-size": 12 }, r);
    bars[r] = el(s, "rect", { x: left, y: y + 3, height: rowH - 6, fill: "#5fb0ea" });
    const cx = x(D.targets.urban[r]);
    el(s, "line", { x1: cx, x2: cx, y1: y + 1, y2: y + rowH - 1, stroke: "#000", "stroke-width": 3 });
    el(s, "line", { x1: cx, x2: cx, y1: y + 1, y2: y + rowH - 1, stroke: "#ece7d8", "stroke-width": 1.2 });
  });
  document.getElementById("region-chart").appendChild(s);

  const gauges = document.getElementById("gauges");
  gauges.innerHTML = `
    <div class="gauge"><div class="lbl">Farm households going hungry</div><div class="big" id="g-fi"></div><div class="cmp">survey: <b>${pct(D.targets.food_insecurity)}</b></div></div>
    <div class="gauge"><div class="lbl">Adults in town jobs, national</div><div class="big" id="g-urban"></div><div class="cmp">average of regional census shares: <b>${pct(nationalCensus(D))}</b></div></div>
    <div class="gauge"><div class="lbl">Fit to the 22 regions</div><div class="big" id="g-fit"></div><div class="cmp">average gap to the census</div></div>`;

  function update() {
    dials.forEach((d) => { inputs[d].input.value = values[d]; inputs[d].val.textContent = DIAL_INFO[d].fmt(values[d]); });
    const out = emulate(values);
    let gap = 0;
    regions.forEach((r) => {
      const v = out["urban_" + r];
      bars[r].setAttribute("width", Math.max(1, x(Math.min(v, 0.7)) - left));
      gap += Math.abs(v - D.targets.urban[r]);
    });
    document.getElementById("g-fi").textContent = pct(out.fi_ag);
    document.getElementById("g-urban").textContent = pct(out.urban_national);
    document.getElementById("g-fit").textContent = (gap / regions.length * 100).toFixed(1) + " pts";
  }

  document.querySelectorAll(".presets button").forEach((b) => b.addEventListener("click", () => {
    dials.forEach((d) => {
      const [lo, hi] = D.dials[d];
      values[d] = b.dataset.preset === "calibrated" ? D.calibrated[d] : b.dataset.preset === "random" ? lo + Math.random() * (hi - lo) : (lo + hi) / 2;
    });
    update();
  }));
  update();
}

// simple average of the regional census shares, as a rough national comparison
function nationalCensus(D) {
  const v = Object.values(D.targets.urban);
  return v.reduce((a, b) => a + b, 0) / v.length;
}

// ---------------------------------------------------------------- 4. hidden-truth test
function drawTruths(D) {
  const dials = Object.keys(D.dials);
  const pw = 280, ph = 230, gap = 30, cols = 3, pad = { l: 44, r: 10, t: 34, b: 34 };
  const W = cols * pw + (cols - 1) * gap, H = 2 * ph + gap;
  const s = svg(W, H);
  dials.forEach((d, k) => {
    const [lo, hi] = D.dials[d], T = D.truths[d];
    const ox = (k % cols) * (pw + gap), oy = Math.floor(k / cols) * (ph + gap);
    const x = (v) => ox + pad.l + (v - lo) / (hi - lo) * (pw - pad.l - pad.r);
    const y = (v) => oy + ph - pad.b - (v - lo) / (hi - lo) * (ph - pad.t - pad.b);
    const inside = T.true.filter((t, i) => t >= T.low[i] && t <= T.high[i]).length / T.true.length;
    const [cls] = strength(D, d);
    el(s, "text", { x: ox + pad.l, y: oy + 14, "font-weight": 600, fill: cls === "weak" ? "#a59fb4" : "#ece7d8" }, DIAL_INFO[d].name);
    el(s, "text", { x: ox + pad.l, y: oy + 28, class: "dim", "font-size": 11 }, `bar width ${pct(D.recovery.census["census: range width"][d])} of range · truth inside ${pct(inside)}`);
    el(s, "rect", { x: x(lo), y: y(hi), width: x(hi) - x(lo), height: y(lo) - y(hi), fill: "none", class: "axis" });
    el(s, "line", { x1: x(lo), y1: y(lo), x2: x(hi), y2: y(hi), stroke: "#6b6676", "stroke-dasharray": "4 4" });
    T.true.forEach((t, i) => {
      const mid = (T.low[i] + T.high[i]) / 2;
      el(s, "line", { x1: x(t), x2: x(t), y1: y(T.low[i]), y2: y(T.high[i]), stroke: cls === "weak" ? "#6b6676" : "#5fb0ea", "stroke-width": 1.5, opacity: 0.75 });
      el(s, "circle", { cx: x(t), cy: y(mid), r: 2.5, fill: cls === "weak" ? "#a59fb4" : "#a9d5f5" });
    });
    el(s, "text", { x: ox + pad.l + (pw - pad.l - pad.r) / 2, y: oy + ph - 10, "text-anchor": "middle", class: "dim", "font-size": 11 }, "hidden truth →");
    el(s, "text", { x: ox + 14, y: oy + (ph + pad.t - pad.b) / 2, "text-anchor": "middle", class: "dim", "font-size": 11,
      transform: `rotate(-90 ${ox + 14} ${oy + (ph + pad.t - pad.b) / 2})` }, "recovered →");
  });
  document.getElementById("truth-chart").appendChild(s);

  const c = D.recovery.census, m = D.recovery.with_move_rate;
  const rows = dials.map((d) => {
    const [cls, txt] = strength(D, d);
    return `<tr><td>${DIAL_INFO[d].name} <span class="tag ${cls}">${txt}</span></td>
      <td class="${c["census: range width"][d] > 0.75 ? "weakcell" : ""}">${pct(c["census: range width"][d])}</td>
      <td class="${m["+ move rate: range width"][d] > 0.75 ? "weakcell" : ""}">${pct(m["+ move rate: range width"][d])}</td>
      <td>${c["census: correlation"][d].toFixed(2)}</td></tr>`;
  }).join("");
  document.getElementById("width-table").innerHTML = `<table>
    <tr><th>Dial</th><th>Bar width,<br>census + survey</th><th>Bar width,<br>with move rate</th><th>Recovered vs truth<br>(correlation)</th></tr>${rows}</table>`;
}

// ---------------------------------------------------------------- 5. backwards network
function drawBackward(D) {
  const box = document.getElementById("backward-table");
  if (!box || !D.backward) return;
  const v = D.backward.vs_part3, dials = Object.keys(D.dials), names = Object.keys(v["part 4: width"]);
  const rows = dials.map((d, i) => {
    const n = names[i], [cls, txt] = strength(D, d);
    const w3 = v["part 3: width"][n], w4 = v["part 4: width"][n];
    return `<tr><td>${DIAL_INFO[d].name} <span class="tag ${cls}">${txt}</span></td>
      <td class="${w3 > 0.75 ? "weakcell" : ""}">${pct(w3)}</td><td class="${w4 > 0.75 ? "weakcell" : ""}">${pct(w4)}</td>
      <td>${pct(v["part 4: truth inside"][n])}</td></tr>`;
  }).join("");
  box.innerHTML = `<table><tr><th>Dial</th><th>Bar width,<br>tolerance bands</th><th>Bar width,<br>backwards network</th><th>Truth inside<br>(40 hidden truths)</th></tr>${rows}</table>`;
}

// no-cache: results change whenever the notebooks are re-run
fetch("/calibration/data.json", { cache: "no-cache" }).then((r) => r.json()).then((D) => {
  drawSensitivity(D);
  setupEmulator(D);
  drawTruths(D);
  drawBackward(D);
});
