'use strict';
// 130-B/C/D runtime: createTracker() -> {update({t,width,height,tiles}) -> {changed,tracks,predictions}, reset()}
// Causal: uses only current and past frames.
const path = require('path');
const FE = require('./features.cjs');
const { makePredict } = require('./model.cjs');

const DEFAULTS = Object.freeze({
  horizonMs: 100, detrail: false, predGain: 0.7, globalFrac: 0.35, holdMs: 300, maxMissMs: 900,
  alpha: 0.7, beta: 0.35, maneuverPx: 20, minGate: 48,
});
let cached = null;
const loadModel = () => (cached = cached || require(path.join(__dirname, 'model.json')));

function components(st, mask, tiles) {
  const { cols, rows, cell, cr } = st, seen = new Uint8Array(mask.length), out = [], stack = [];
  for (let s = 0; s < mask.length; s++) {
    if (!mask[s] || seen[s]) continue;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, cnt = 0;
    seen[s] = 1; stack.push(s);
    while (stack.length) {
      const i = stack.pop(), t = tiles[i]; cnt++;
      if (t.x < x0) x0 = t.x; if (t.y < y0) y0 = t.y; if (t.x + t.w > x1) x1 = t.x + t.w; if (t.y + t.h > y1) y1 = t.y + t.h;
      const c = cr[2 * i], r = cr[2 * i + 1];
      for (let dr = -2; dr <= 2; dr++) for (let dc = -2; dc <= 2; dc++) { // 1-tile gap bridges edge strips
        const cc = c + dc, rr = r + dr; if (cc < 0 || rr < 0 || cc >= cols || rr >= rows) continue;
        const j = cell[rr * cols + cc]; if (j >= 0 && mask[j] && !seen[j]) { seen[j] = 1; stack.push(j); }
      }
    }
    out.push({ x: x0, y: y0, w: x1 - x0, h: y1 - y0, tiles: cnt });
  }
  return out;
}

function createTracker(options = {}) {
  const o = { ...DEFAULTS, ...options };
  const m = options.model || loadModel();
  const predict = makePredict(m);
  let st, tracks, nextId, lastT;
  const reset = () => { st = FE.createState(); tracks = []; nextId = 1; lastT = null; };
  reset();

  function update(frame) {
    if (!frame || !Array.isArray(frame.tiles) || !frame.tiles.length) return { changed: false, tracks: [], predictions: [] };
    const t = frame.t;
    if (lastT != null && !(t > lastT)) reset(); // non-monotonic time: start over
    lastT = t;
    const { X, n } = FE.compute(st, frame);
    const mask = new Uint8Array(n);
    let pos = 0;
    for (let k = 0; k < n; k++) if (predict(X, k * FE.F) >= m.threshold) { mask[k] = 1; pos++; }
    const changed = pos > 0;
    const global = pos / n >= o.globalFrac;
    const dets = global ? [] : components(st, mask, frame.tiles);

    // predict existing tracks to t
    for (const tr of tracks) { const dt = (t - tr.tm) / 1000; tr.px = tr.cx + tr.vx * dt; tr.py = tr.cy + tr.vy * dt; tr.matched = false; tr.maneuver = false; }
    const pairs = [];
    tracks.forEach((tr, a) => dets.forEach((d, b) => {
      const dist = Math.hypot(d.x + d.w / 2 - tr.px, d.y + d.h / 2 - tr.py);
      const miss = (t - tr.tm) / 1000;
      const gate = Math.max(o.minGate, 0.75 * Math.max(tr.w, tr.h)) + Math.hypot(tr.vx, tr.vy) * miss * 0.5 + 200 * Math.max(0, miss - 0.1);
      if (dist <= gate) pairs.push([dist, a, b]);
    }));
    pairs.sort((p, q) => p[0] - q[0] || p[1] - q[1] || p[2] - q[2]);
    const usedD = new Set();
    for (const [, a, b] of pairs) {
      const tr = tracks[a];
      if (tr.matched || usedD.has(b)) continue;
      tr.matched = true; usedD.add(b);
      let { x, y, w, h } = dets[b];
      const dtf = (t - tr.tm) / 1000;
      // de-trail: delta region covers previous+current position; keep the leading part
      const dx = tr.vx * Math.min(dtf, 0.1), dy = tr.vy * Math.min(dtf, 0.1);
      if (o.detrail && tr.hits > 1 && Math.abs(dx) < 0.8 * w) { const nw = Math.max(16, w - Math.abs(dx)); if (dx > 0) x += w - nw; w = nw; }
      if (o.detrail && tr.hits > 1 && Math.abs(dy) < 0.8 * h) { const nh = Math.max(16, h - Math.abs(dy)); if (dy > 0) y += h - nh; h = nh; }
      const mx = x + w / 2, my = y + h / 2, rx = mx - tr.px, ry = my - tr.py, res = Math.hypot(rx, ry);
      if (dtf > 0) {
        if (tr.hits > 1 && res > o.maneuverPx + 0.3 * Math.hypot(tr.vx, tr.vy) * dtf) {
          tr.maneuver = true; tr.vx = (mx - tr.cx) / dtf; tr.vy = (my - tr.cy) / dtf; tr.cx = mx; tr.cy = my;
        } else {
          tr.cx = tr.px + o.alpha * rx; tr.cy = tr.py + o.alpha * ry;
          tr.vx += o.beta * rx / dtf; tr.vy += o.beta * ry / dtf;
        }
        if (tr.hits === 1) { tr.vx = (mx - tr.cx0) / dtf; tr.vy = (my - tr.cy0) / dtf; tr.cx = mx; tr.cy = my; }
      }
      tr.res = tr.hits > 1 ? 0.7 * tr.res + 0.3 * res : res;
      tr.w = 0.5 * tr.w + 0.5 * w; tr.h = 0.5 * tr.h + 0.5 * h;
      tr.mb = { x, y, w, h }; tr.hits++; tr.tm = t;
    }
    tracks = tracks.filter((tr) => tr.matched || t - tr.tm <= o.maxMissMs);
    dets.forEach((d, b) => {
      if (usedD.has(b)) return;
      const cx = d.x + d.w / 2, cy = d.y + d.h / 2;
      tracks.push({ id: nextId++, mb: { x: d.x, y: d.y, w: d.w, h: d.h }, cx, cy, cx0: cx, cy0: cy, vx: 0, vy: 0, w: d.w, h: d.h, hits: 1, tm: t, res: 0, matched: true, maneuver: false });
    });

    const W = frame.width, H = frame.height;
    const clipBox = (cx, cy, w, h) => {
      const x = Math.max(0, Math.min(W - 1, cx - w / 2)), y = Math.max(0, Math.min(H - 1, cy - h / 2));
      return { x: Math.round(x), y: Math.round(y), w: Math.round(Math.max(1, Math.min(w, W - x))), h: Math.round(Math.max(1, Math.min(h, H - y))) };
    };
    const outT = [], outP = [];
    for (const tr of tracks) {
      if (t - tr.tm > o.holdMs) continue;
      const b = tr.mb, bx = b.x + b.w / 2, by = b.y + b.h / 2;
      outT.push({ id: tr.id, ...clipBox(bx, by, b.w, b.h) }); // last measured box
      const live = tr.matched && !tr.maneuver && tr.hits >= 2;
      const hz = o.horizonMs / 1000;
      const conf = live ? Math.min(1, (tr.hits - 1) / 3) * Math.exp(-tr.res / 30) : 0.2 * Math.exp(-(t - tr.tm) / 200);
      const g = o.predGain * hz, px = live ? bx + tr.vx * g : bx, py = live ? by + tr.vy * g : by; // cancel on stop/maneuver
      outP.push({ id: tr.id, ...clipBox(px, py, b.w, b.h), confidence: Math.round(Math.max(0, Math.min(1, conf)) * 1000) / 1000 });
    }
    if (global) {
      let x0 = Infinity, y0 = Infinity, x1 = 0, y1 = 0;
      frame.tiles.forEach((tl, k) => { if (mask[k]) { x0 = Math.min(x0, tl.x); y0 = Math.min(y0, tl.y); x1 = Math.max(x1, tl.x + tl.w); y1 = Math.max(y1, tl.y + tl.h); } });
      outT.push({ id: 0, x: x0, y: y0, w: x1 - x0, h: y1 - y0 }); // id 0 = global change (scroll / page switch)
    }
    return { changed, tracks: outT, predictions: outP };
  }
  return { update, reset };
}

module.exports = { createTracker, DEFAULTS };
