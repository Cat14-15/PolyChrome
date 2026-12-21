'use strict';
// Per-tile features using only current + past frames (causal). Shared by train and runtime.
const F = 9;
const NAMES = ['z', 'nbrMaxZ', 'pool3Z', 'accZ', 'runMs', 'activeFrac', 'delta', 'emaZ', 'bias'];
const ACC_TAU = 400, EMA_TAU = 150, RUN_CAP = 400;

function createState() { return { key: '', cols: 0, rows: 0, cell: null, inv: null, acc: null, ema: null, run: null, t: null }; }

function layout(state, tiles) {
  const n = tiles.length, tw = tiles[0].w, th = tiles[0].h;
  let cols = 0, rows = 0;
  const cr = new Int32Array(n * 2);
  for (let i = 0; i < n; i++) {
    const c = Math.round(tiles[i].x / tw), r = Math.round(tiles[i].y / th);
    cr[2 * i] = c; cr[2 * i + 1] = r; if (c + 1 > cols) cols = c + 1; if (r + 1 > rows) rows = r + 1;
  }
  const cell = new Int32Array(cols * rows).fill(-1);
  for (let i = 0; i < n; i++) cell[cr[2 * i + 1] * cols + cr[2 * i]] = i;
  Object.assign(state, { cols, rows, cell, cr, acc: new Float32Array(n), ema: new Float32Array(n), run: new Float32Array(n), t: null });
}

function quantile(sorted, q) { return sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))]; }

// Returns {X, n, e, s, active} ; X row-major n*F.
function compute(state, frame) {
  const tiles = frame.tiles, n = tiles.length;
  const key = frame.width + 'x' + frame.height + ':' + n;
  if (state.key !== key) { state.key = key; layout(state, tiles); }
  const dt = state.t == null ? 0 : Math.max(0, frame.t - state.t);
  state.t = frame.t;
  const d = new Float32Array(n);
  for (let i = 0; i < n; i++) { const v = tiles[i].delta; d[i] = v > 0 ? (v < 1 ? v : 1) : 0; }
  const sorted = Float32Array.from(d).sort();
  const med = quantile(sorted, 0.5);
  const dev = new Float32Array(n);
  for (let i = 0; i < n; i++) dev[i] = Math.abs(d[i] - med);
  dev.sort();
  const s = 1.4826 * quantile(dev, 0.5) + 0.002;
  let sum = 0, cnt = 0;
  for (let i = 0; i < n; i++) if (d[i] < med + 5 * s) { sum += d[i]; cnt++; }
  const ref = cnt ? sum / cnt : med;
  const e = new Float32Array(n);
  let active = 0;
  for (let i = 0; i < n; i++) { e[i] = d[i] - ref; if (e[i] > 3 * s) active++; }
  active /= n;
  const { cols, rows, cell, cr, acc, ema, run } = state;
  const kAcc = dt ? Math.exp(-dt / ACC_TAU) : 0, kEma = dt ? Math.exp(-dt / EMA_TAU) : 0;
  const X = new Float32Array(n * F);
  const clip = (v, a, b) => (v < a ? a : v > b ? b : v);
  for (let i = 0; i < n; i++) {
    const c = cr[2 * i], r = cr[2 * i + 1];
    let mx = -1, ps = 0, pc = 0;
    for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) {
      const cc = c + dc, rr = r + dr;
      if (cc < 0 || rr < 0 || cc >= cols || rr >= rows) continue;
      const j = cell[rr * cols + cc]; if (j < 0) continue;
      ps += e[j]; pc++;
      if ((dr || dc) && e[j] > mx) mx = e[j];
    }
    const pool = ps / pc;
    acc[i] = acc[i] * kAcc + pool;
    ema[i] = ema[i] * kEma + (1 - kEma || 1) * e[i] / s;
    run[i] = pool > s / 3 ? Math.min(RUN_CAP, run[i] + (dt || 0)) : 0;
    const o = i * F;
    X[o] = clip(e[i] / s, -3, 30) / 10;
    X[o + 1] = clip(mx / s, -3, 30) / 10;
    X[o + 2] = clip(pool / s, -3, 30) / 5;
    X[o + 3] = clip(acc[i] / s, -10, 60) / 20;
    X[o + 4] = run[i] / RUN_CAP;
    X[o + 5] = active;
    X[o + 6] = d[i];
    X[o + 7] = clip(ema[i], -3, 30) / 10;
    X[o + 8] = 1;
  }
  return { X, n, e, s, active };
}

module.exports = { F, NAMES, createState, compute };
