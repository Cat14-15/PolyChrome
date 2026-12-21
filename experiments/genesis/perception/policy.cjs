'use strict';
// Genesis 126~129 perception policy: pure, deterministic, inputs never mutated.
// Time in ms, rectangles in source pixels.

const DEFAULTS = Object.freeze({
  noiseFloor: 0.05,     // 126: deltas below this are noise
  medianMargin: 0.05,   // 126: adaptive floor = max(noiseFloor, median + margin)
  strongDelta: 0.25,    // 126: kept even when small and isolated
  isolatedFactor: 2,    // 126: isolated tile needs floor * factor
  maxRegions: 4,        // 127
  mergeGap: 0,          // 127: px gap still treated as adjacent
  cutThreshold: 0.15,   // 128: mean |signature diff| that opens a new scene
});

const num = (v) => typeof v === 'number' && Number.isFinite(v);
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const r4 = (v) => Math.round(v * 1e4) / 1e4;
const validRect = (t) => t && num(t.x) && num(t.y) && num(t.w) && num(t.h) && t.w > 0 && t.h > 0;

function median(values) {
  if (!values.length) return 0;
  const s = values.slice().sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

function near(a, b, gap) {
  return a.x <= b.x + b.w + gap && b.x <= a.x + a.w + gap &&
         a.y <= b.y + b.h + gap && b.y <= a.y + a.h + gap;
}

// 126 ------------------------------------------------------------------------
function detectChange(tiles, options = {}) {
  const o = { ...DEFAULTS, ...options };
  const list = Array.isArray(tiles) ? tiles : [];
  const valid = [];
  list.forEach((t, i) => { if (validRect(t) && num(t.delta)) valid.push({ i, t, d: clamp01(t.delta) }); });
  if (!valid.length) return { changed: false, score: 0, indices: [] };

  const floor = Math.max(o.noiseFloor, median(valid.map((v) => v.d)) + o.medianMargin);
  const above = valid.filter((v) => v.d >= floor);
  const picked = above.filter((v) => v.d >= o.strongDelta || v.d >= floor * o.isolatedFactor ||
    above.some((u) => u !== v && near(u.t, v.t, 1)));

  const indices = picked.map((v) => v.i).sort((a, b) => a - b);
  if (!indices.length) return { changed: false, score: 0, indices };
  const total = valid.reduce((s, v) => s + v.t.w * v.t.h, 0);
  const area = picked.reduce((s, v) => s + v.t.w * v.t.h, 0);
  const maxD = Math.max(...picked.map((v) => v.d));
  return { changed: true, score: r4(clamp01(0.7 * maxD + 0.3 * Math.sqrt(area / total))), indices };
}

// 127 ------------------------------------------------------------------------
function selectRegions(tiles, indices, opts = {}) {
  const list = Array.isArray(tiles) ? tiles : [];
  const W = num(opts.width) ? opts.width : Infinity;
  const H = num(opts.height) ? opts.height : Infinity;
  const max = num(opts.maxRegions) ? Math.max(0, Math.floor(opts.maxRegions)) : DEFAULTS.maxRegions;
  const gap = num(opts.mergeGap) ? Math.max(0, opts.mergeGap) : DEFAULTS.mergeGap;
  if (!max || !Array.isArray(indices)) return [];

  let groups = [];
  for (const i of [...new Set(indices)].sort((a, b) => a - b)) {
    const t = list[i];
    if (!validRect(t)) continue;
    const x0 = Math.max(0, t.x), y0 = Math.max(0, t.y);
    const x1 = Math.min(W, t.x + t.w), y1 = Math.min(H, t.y + t.h);
    if (x1 <= x0 || y1 <= y0) continue;
    groups.push({ x: x0, y: y0, w: x1 - x0, h: y1 - y0, maxD: clamp01(num(t.delta) ? t.delta : 0) });
  }
  // Merge touching groups until stable (bounding boxes may grow into others).
  for (let merged = true; merged;) {
    merged = false;
    for (let a = 0; a < groups.length && !merged; a++) {
      for (let b = a + 1; b < groups.length; b++) {
        const A = groups[a], B = groups[b];
        if (!near(A, B, gap)) continue;
        const x = Math.min(A.x, B.x), y = Math.min(A.y, B.y);
        groups[a] = { x, y, w: Math.max(A.x + A.w, B.x + B.w) - x, h: Math.max(A.y + A.h, B.y + B.h) - y,
          maxD: Math.max(A.maxD, B.maxD) };
        groups.splice(b, 1);
        merged = true;
        break;
      }
    }
  }
  const screen = W !== Infinity && H !== Infinity ? W * H : groups.reduce((s, g) => s + g.w * g.h, 0);
  return groups
    .map((g) => ({ x: g.x, y: g.y, w: g.w, h: g.h,
      score: r4(clamp01(0.7 * g.maxD + 0.3 * Math.sqrt((g.w * g.h) / screen))) }))
    .sort((a, b) => b.score - a.score || b.w * b.h - a.w * a.h || a.y - b.y || a.x - b.x)
    .slice(0, max);
}

// 128 ------------------------------------------------------------------------
function sigDist(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || !a.length || a.length !== b.length) return 1;
  let s = 0;
  for (let k = 0; k < a.length; k++) s += Math.abs((num(a[k]) ? a[k] : 0) - (num(b[k]) ? b[k] : 0));
  return s / a.length;
}

function selectFrames(frames, limit, options = {}) {
  const cut = num(options.cutThreshold) ? options.cutThreshold : DEFAULTS.cutThreshold;
  const lim = num(limit) ? Math.floor(limit) : 0;
  if (!Array.isArray(frames) || !frames.length || lim <= 0) return [];

  const scenes = []; // {start, best, sig}
  frames.forEach((f, i) => {
    const sig = f && f.signature;
    const s = num(f && f.score) ? f.score : 0;
    const cur = scenes[scenes.length - 1];
    const prevSig = i > 0 ? frames[i - 1] && frames[i - 1].signature : null;
    if (!cur || sigDist(sig, prevSig) >= cut || sigDist(sig, cur.sig) >= cut) {
      scenes.push({ start: i, best: i, bestScore: s, sig });
    } else if (s > cur.bestScore) { cur.best = i; cur.bestScore = s; }
  });
  scenes.forEach((sc, k) => {
    const novelty = k ? sigDist(frames[sc.best] && frames[sc.best].signature,
      frames[scenes[k - 1].best] && frames[scenes[k - 1].best].signature) : 0;
    sc.rank = 0.5 * clamp01(sc.bestScore) + 0.5 * clamp01(novelty);
  });
  return scenes
    .slice()
    .sort((a, b) => b.rank - a.rank || a.best - b.best)
    .slice(0, lim)
    .map((sc) => sc.best)
    .sort((a, b) => a - b);
}

// 129 ------------------------------------------------------------------------
function alignEvidence(frames, captions, speech, toleranceMs = 0) {
  const tol = num(toleranceMs) && toleranceMs > 0 ? toleranceMs : 0;
  const hits = (items, t) => {
    const out = [];
    if (!num(t) || !Array.isArray(items)) return out;
    items.forEach((it, i) => {
      if (it && num(it.start) && num(it.end) && it.end >= it.start &&
          t >= it.start - tol && t <= it.end + tol) out.push(i);
    });
    return out;
  };
  return (Array.isArray(frames) ? frames : []).map((f) => {
    const t = f && f.t;
    return { t, captionIndices: hits(captions, t), speechIndices: hits(speech, t) };
  });
}

module.exports = { detectChange, selectRegions, selectFrames, alignEvidence, DEFAULTS };
