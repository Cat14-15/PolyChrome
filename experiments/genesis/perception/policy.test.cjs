'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { detectChange, selectRegions, selectFrames, alignEvidence } = require('./policy.cjs');

// 8x6 grid on 1280x720, tile 160x120. deltas: map index -> value, rest = base.
function grid(base, set = {}, cols = 8, rows = 6, tw = 160, th = 120) {
  const out = [];
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    const i = r * cols + c;
    out.push({ x: c * tw, y: r * th, w: tw, h: th, delta: i in set ? set[i] : (typeof base === 'function' ? base(i) : base) });
  }
  return out;
}
const frozen = (v) => JSON.parse(JSON.stringify(v));

// ---------------------------------------------------------------- 126
test('126 empty / invalid input', () => {
  assert.deepEqual(detectChange([]), { changed: false, score: 0, indices: [] });
  assert.deepEqual(detectChange(null), { changed: false, score: 0, indices: [] });
  assert.equal(detectChange([{ x: 0, y: 0, w: 0, h: 1, delta: 1 }]).changed, false);
});
test('126 fine noise suppressed', () => {
  const r = detectChange(grid((i) => (i * 7 % 5) / 100)); // 0..0.04
  assert.equal(r.changed, false);
});
test('126 uniform mild shift (compression/brightness) suppressed by adaptive floor', () => {
  assert.equal(detectChange(grid(0.09)).changed, false);
});
test('126 small high-contrast change kept', () => {
  const r = detectChange(grid(0.02, { 13: 0.6 }));
  assert.deepEqual(r.indices, [13]);
  assert.ok(r.changed && r.score > 0.4);
});
test('126 moderate adjacent cluster kept, isolated moderate dropped', () => {
  assert.deepEqual(detectChange(grid(0.02, { 9: 0.08, 10: 0.08 })).indices, [9, 10]);
  assert.equal(detectChange(grid(0.02, { 30: 0.08 })).changed, false);
});
test('126 deterministic and does not mutate input', () => {
  const g = grid(0.02, { 5: 0.5 }); const before = frozen(g);
  assert.deepEqual(detectChange(g), detectChange(g));
  assert.deepEqual(g, before);
});

// ---------------------------------------------------------------- 127
const SCREEN = { width: 1280, height: 720 };
test('127 adjacent tiles merge into one region', () => {
  const g = grid(0, { 9: 0.3, 10: 0.3, 17: 0.3 });
  assert.deepEqual(selectRegions(g, [9, 10, 17], SCREEN).map(({ x, y, w, h }) => ({ x, y, w, h })),
    [{ x: 160, y: 120, w: 320, h: 240 }]);
});
test('127 separated regions stay apart, sorted by importance', () => {
  const g = grid(0, { 0: 0.2, 47: 0.9 });
  const r = selectRegions(g, [0, 47], SCREEN);
  assert.equal(r.length, 2);
  assert.equal(r[0].x, 1120); assert.equal(r[1].x, 0);
});
test('127 clipped to screen edges', () => {
  const tiles = [{ x: -40, y: 680, w: 100, h: 100, delta: 0.5 }, { x: 1250, y: -10, w: 80, h: 50, delta: 0.5 }];
  const r = selectRegions(tiles, [0, 1], SCREEN);
  assert.ok(r.every((q) => q.x >= 0 && q.y >= 0 && q.x + q.w <= 1280 && q.y + q.h <= 720));
  assert.ok(r.some((q) => q.x === 0 && q.w === 60 && q.h === 40));
});
test('127 small popup ranks above large faint area', () => {
  const tiles = [
    { x: 0, y: 0, w: 640, h: 720, delta: 0.1 },
    { x: 900, y: 300, w: 120, h: 60, delta: 0.95 },
  ];
  const r = selectRegions(tiles, [0, 1], SCREEN);
  assert.equal(r[0].x, 900);
});
test('127 maxRegions limit, 0 and bad indices', () => {
  const g = grid(0, { 0: 0.3, 2: 0.4, 4: 0.5, 6: 0.6, 32: 0.7 });
  assert.equal(selectRegions(g, [0, 2, 4, 6, 32], { ...SCREEN, maxRegions: 2 }).length, 2);
  assert.deepEqual(selectRegions(g, [0], { ...SCREEN, maxRegions: 0 }), []);
  assert.deepEqual(selectRegions(g, [999, -1], SCREEN), []);
});

// ---------------------------------------------------------------- 128
const sig = (v, n = 8) => Array.from({ length: n }, () => v);
test('128 empty input and limit 0', () => {
  assert.deepEqual(selectFrames([], 3), []);
  assert.deepEqual(selectFrames([{ t: 0, score: 1, signature: sig(0) }], 0), []);
});
test('128 still video -> one frame', () => {
  const f = Array.from({ length: 20 }, (_, i) => ({ t: i * 100, score: i === 7 ? 0.5 : 0.1, signature: sig(0.4 + (i % 2) * 0.01) }));
  assert.deepEqual(selectFrames(f, 5), [7]);
});
test('128 cut kept, duplicates suppressed, short scene kept, time order', () => {
  const f = [
    ...[0, 1, 2, 3].map((i) => ({ t: i * 100, score: 0.1, signature: sig(0.2) })),
    { t: 400, score: 0.3, signature: sig(0.9) },            // 1-frame flash
    ...[5, 6, 7].map((i) => ({ t: i * 100, score: 0.2, signature: sig(0.5) })),
  ];
  assert.deepEqual(selectFrames(f, 10), [0, 4, 5]);
});
test('128 limit 1 keeps most important scene', () => {
  const f = [{ t: 0, score: 0.1, signature: sig(0.2) }, { t: 100, score: 0.9, signature: sig(0.8) }, { t: 200, score: 0.1, signature: sig(0.8) }];
  assert.deepEqual(selectFrames(f, 1), [1]);
});
test('128 slow drift still opens new scenes', () => {
  const f = Array.from({ length: 30 }, (_, i) => ({ t: i * 100, score: 0, signature: sig(i * 0.02) }));
  assert.ok(selectFrames(f, 10).length >= 3);
});

// ---------------------------------------------------------------- 129
test('129 boundaries inclusive, overlap, gap, tolerance', () => {
  const caps = [{ start: 0, end: 1000, text: 'a' }, { start: 1000, end: 2000, text: 'b' }, { start: 1500, end: 1800, text: 'c' }];
  const sp = [{ start: 3000, end: 3500, text: 's' }];
  const r = alignEvidence([{ t: 1000 }, { t: 1600 }, { t: 2600 }, { t: 2950 }], caps, sp, 100);
  assert.deepEqual(r.map((x) => x.captionIndices), [[0, 1], [1, 2], [], []]);
  assert.deepEqual(r.map((x) => x.speechIndices), [[], [], [], [0]]);
  assert.deepEqual(r.map((x) => x.t), [1000, 1600, 2600, 2950]);
});
test('129 missing inputs / bad items create no evidence', () => {
  const r = alignEvidence([{ t: 50 }, {}], null, [{ start: 'x', end: 9 }, { start: 90, end: 10 }], 0);
  assert.deepEqual(r, [{ t: 50, captionIndices: [], speechIndices: [] }, { t: undefined, captionIndices: [], speechIndices: [] }]);
  assert.deepEqual(alignEvidence([], [], [], 0), []);
});

// ---------------------------------------------------------------- 130 holdout
// Separate seeded generator, never used for tuning. Reports metrics; gates only on sanity.
function rng(seed) { return () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

test('130 independent holdout report', () => {
  const R = rng(130130);
  const report = {};
  // change + region: 10x8 grid of 128x90 on 1280x720
  const C = 10, Rw = 8, TW = 128, TH = 90;
  let negN = 0, fp = 0, posN = 0, fn = 0, regionHit = 0; const fails = [];
  for (let k = 0; k < 200; k++) {
    const noise = R() * 0.05;
    const tiles = []; for (let i = 0; i < C * Rw; i++) tiles.push({ x: (i % C) * TW, y: Math.floor(i / C) * TH, w: TW, h: TH, delta: R() * noise });
    const kind = k % 4; // 0 none, 1 popup, 2 window, 3 faint
    let gt = null;
    if (kind) {
      const c0 = Math.floor(R() * (C - 2)), r0 = Math.floor(R() * (Rw - 2));
      const sz = kind === 2 ? 2 : 1;
      const d = kind === 1 ? 0.3 + R() * 0.6 : kind === 2 ? 0.1 + R() * 0.1 : 0.06 + R() * 0.04;
      for (let dr = 0; dr < sz; dr++) for (let dc = 0; dc < sz; dc++) tiles[(r0 + dr) * C + c0 + dc].delta = d;
      gt = { x: c0 * TW, y: r0 * TH, w: sz * TW, h: sz * TH };
    }
    const res = detectChange(tiles);
    if (!gt) { negN++; if (res.changed) { fp++; fails.push({ k, kind, why: 'FP', score: res.score }); } continue; }
    posN++;
    if (!res.changed) { fn++; fails.push({ k, kind, why: 'FN' }); continue; }
    const regs = selectRegions(tiles, res.indices, { width: 1280, height: 720, maxRegions: 4 });
    const iou = (a, b) => { const ix = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)); const iy = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y)); const I = ix * iy; return I / (a.w * a.h + b.w * b.h - I); };
    if (regs.some((q) => iou(q, gt) >= 0.5)) regionHit++; else fails.push({ k, kind, why: 'region' });
  }
  report.change = { fp: `${fp}/${negN}`, fn: `${fn}/${posN}`, regionHit: `${regionHit}/${posN - fn}`, failKinds: fails.reduce((m, f) => (m[`${f.why}:k${f.kind}`] = (m[`${f.why}:k${f.kind}`] || 0) + 1, m), {}) };

  // key frames: 50 clips, each 3-7 scenes of 1-6 frames, sig len 16
  let sceneN = 0, sceneMiss = 0, dup = 0, picked = 0;
  for (let k = 0; k < 50; k++) {
    const frames = [], sceneOf = []; const nS = 3 + Math.floor(R() * 5);
    let base = Array.from({ length: 16 }, () => R());
    for (let s = 0; s < nS; s++) {
      if (s) base = base.map((v) => Math.min(1, Math.max(0, v + (R() < 0.5 ? -1 : 1) * (0.2 + R() * 0.3))));
      const len = 1 + Math.floor(R() * 6);
      for (let j = 0; j < len; j++) { frames.push({ t: frames.length * 200, score: R() * 0.5, signature: base.map((v) => Math.min(1, Math.max(0, v + (R() - 0.5) * 0.04))) }); sceneOf.push(s); }
    }
    const sel = selectFrames(frames, nS);
    picked += sel.length; sceneN += nS;
    const hit = new Set(sel.map((i) => sceneOf[i]));
    sceneMiss += nS - hit.size; dup += sel.length - hit.size;
  }
  report.frames = { sceneMiss: `${sceneMiss}/${sceneN}`, duplicatePicks: `${dup}/${picked}` };

  // alignment: ground truth from generator intervals, frames incl. gaps and tolerance band
  let linkN = 0, wrong = 0, missed = 0;
  for (let k = 0; k < 50; k++) {
    const caps = []; let t = 0;
    for (let i = 0; i < 6; i++) { t += Math.floor(R() * 800); const len = 300 + Math.floor(R() * 1500); caps.push({ start: t, end: t + len, text: `c${i}` }); t += len - Math.floor(R() * 200); }
    const tol = 150; const fr = Array.from({ length: 20 }, () => ({ t: Math.floor(R() * (t + 500)) }));
    const res = alignEvidence(fr, caps, [], tol);
    res.forEach((r, j) => caps.forEach((c, i) => {
      const truth = fr[j].t >= c.start - tol && fr[j].t <= c.end + tol, got = r.captionIndices.includes(i);
      if (truth) linkN++; if (truth && !got) missed++; if (!truth && got) wrong++;
    }));
  }
  report.align = { missed: `${missed}/${linkN}`, wrongLinks: wrong };

  console.log('HOLDOUT', JSON.stringify(report));
  assert.ok(posN && negN && sceneN && linkN);
});
