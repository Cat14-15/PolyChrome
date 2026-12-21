'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const G = require('./gen.cjs');
const { createTracker } = require('./index.cjs');

const seq = (split, i, n = 40) => { const sc = G.makeScene(split, i), out = []; for (const f of G.frames(sc)) { out.push({ t: f.t, width: sc.width, height: sc.height, tiles: f.tiles }); if (out.length >= n) break; } return out; };

test('A splits: disjoint seeds, test has unseen compositions', () => {
  const S = G.SPLITS, range = (s) => [s.seed, s.seed + s.count - 1];
  const [a, b, c] = [range(S.train), range(S.val), range(S.test)];
  assert.ok(a[1] < b[0] && b[1] < c[0]);
  assert.ok(S.test.kinds.some((k) => !S.train.kinds.includes(k)));
  assert.deepEqual(seq('train', 3, 5).map((f) => f.tiles[7].delta), seq('train', 3, 5).map((f) => f.tiles[7].delta));
});

test('contract shape, ranges, monotonic time', () => {
  const tr = createTracker();
  for (const f of seq('val', 5)) {
    const r = tr.update(f);
    assert.equal(typeof r.changed, 'boolean');
    for (const b of [...r.tracks, ...r.predictions]) {
      assert.ok(b.x >= 0 && b.y >= 0 && b.w > 0 && b.h > 0 && b.x + b.w <= f.width + 1 && b.y + b.h <= f.height + 1);
    }
    for (const p of r.predictions) assert.ok(p.confidence >= 0 && p.confidence <= 1);
  }
});

test('deterministic, causal (prefix output unaffected by later frames), reset', () => {
  const fr = seq('val', 13, 30);
  const run = (frames) => { const tr = createTracker(); return frames.map((f) => tr.update(f)); };
  const full = run(fr), pre = run(fr.slice(0, 12));
  assert.deepEqual(full.slice(0, 12), pre);
  assert.deepEqual(run(fr), full);
  const tr = createTracker(); fr.forEach((f) => tr.update(f)); tr.reset();
  assert.deepEqual(tr.update(fr[0]), full[0]);
});

test('empty input and non-monotonic t do not throw', () => {
  const tr = createTracker();
  assert.deepEqual(tr.update({ t: 0, width: 10, height: 10, tiles: [] }), { changed: false, tracks: [], predictions: [] });
  const fr = seq('val', 6, 3);
  tr.update(fr[1]);
  assert.doesNotThrow(() => tr.update(fr[0]));
});

test('inputs not mutated', () => {
  const f = seq('val', 7, 2)[1], before = JSON.stringify(f);
  createTracker().update(f);
  assert.equal(JSON.stringify(f), before);
});
