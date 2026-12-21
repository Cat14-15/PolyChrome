'use strict';
// 130-C: node experiments/genesis/perception/stream/train.cjs  -> writes model.json (train split only; threshold from val)
const fs = require('fs'), path = require('path');
const G = require('./gen.cjs'), FE = require('./features.cjs'), M = require('./model.cjs');
const { detectChange } = require('../policy.cjs');

const FAINT_W = +process.env.FAINT_W || 6; // rare faint-fade positives upweighted
function collect(split, R) {
  const X = [], y = [], w = [];
  for (let i = 0; i < G.SPLITS[split].count; i++) {
    const sc = G.makeScene(split, i), st = FE.createState();
    const scroll = sc.kind.includes('scroll');
    for (const f of G.frames(sc)) {
      const { X: fx, n } = FE.compute(st, f);
      for (let k = 0; k < n; k++) {
        const pos = f.gt.labels[k];
        const p = pos ? (scroll ? 0.1 : 1) : 0.015;
        if (R() >= p) continue;
        for (let q = 0; q < FE.F; q++) X.push(fx[k * FE.F + q]);
        y.push(pos); w.push((pos && sc.kind === 'faint' ? FAINT_W : 1) / p);
      }
    }
  }
  return { X: Float32Array.from(X), y: Uint8Array.from(y), w: Float32Array.from(w) };
}

// Tile + frame confusion on a split for a scorer(frame, feats) -> Uint8Array mask
function confusion(split, scorer) {
  const c = { tp: 0, fp: 0, fn: 0, tn: 0, fTP: 0, fFP: 0, fFN: 0, fTN: 0 };
  for (let i = 0; i < G.SPLITS[split].count; i++) {
    const sc = G.makeScene(split, i), st = FE.createState();
    for (const f of G.frames(sc)) {
      const mask = scorer(f, FE.compute(st, f));
      let any = 0;
      for (let k = 0; k < mask.length; k++) {
        const p = mask[k], g = f.gt.labels[k]; any |= p;
        if (p && g) c.tp++; else if (p) c.fp++; else if (g) c.fn++; else c.tn++;
      }
      if (any && f.gt.changed) c.fTP++; else if (any) c.fFP++; else if (f.gt.changed) c.fFN++; else c.fTN++;
    }
  }
  c.f1 = 2 * c.tp / (2 * c.tp + c.fp + c.fn || 1);
  return c;
}
const baselineMask = (f) => { const m = new Uint8Array(f.tiles.length); for (const i of detectChange(f.tiles).indices) m[i] = 1; return m; };

function main() {
  const t0 = Date.now(), R = G.rng(424242);
  const data = collect('train', R);
  const out = { samples: data.y.length, positives: data.y.reduce((a, b) => a + b, 0), models: {} };
  let best = null;
  for (const H of [0, 12]) {
    const m = M.train(M.init(H, G.rng(7 + H)), data, { epochs: H ? 8 : 6, lr: H ? 0.005 : 0.02, R: G.rng(99) });
    const pred = M.makePredict(m);
    // threshold search on val (cache probabilities)
    const probs = [];
    for (let i = 0; i < G.SPLITS.val.count; i++) {
      const sc = G.makeScene('val', i), st = FE.createState();
      for (const f of G.frames(sc)) { const { X, n } = FE.compute(st, f); const p = new Float32Array(n); for (let k = 0; k < n; k++) p[k] = pred(X, k * FE.F); probs.push(p); }
    }
    let bt = 0.5, bf = -1;
    for (const th of [0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9]) {
      let j = 0;
      const c = confusion('val', () => { const p = probs[j++], m2 = new Uint8Array(p.length); for (let k = 0; k < p.length; k++) m2[k] = p[k] >= th; return m2; });
      // objective: tile F1 minus penalty for frame-level false alarms
      const score = c.f1 - 2 * c.fFP / (c.fFP + c.fTN || 1);
      if (score > bf) { bf = score; bt = th; out.models[H ? 'mlp12' : 'logistic'] = { threshold: th, val: c }; }
    }
    if (!best || bf > best.score) best = { score: bf, model: { ...m, threshold: bt, kind: H ? 'mlp12' : 'logistic' } };
  }
  out.models.rule_policy_cjs = { val: confusion('val', baselineMask) };
  out.chosen = best.model.kind;
  out.seconds = (Date.now() - t0) / 1000;
  fs.writeFileSync(path.join(__dirname, 'model.json'), JSON.stringify({ features: FE.NAMES, ...best.model, trainedOn: 'train seeds 1000-1159', thresholdFrom: 'val seeds 2000-2047' }));
  fs.writeFileSync(path.join(__dirname, 'train-report.json'), JSON.stringify(out, null, 1));
  console.log(JSON.stringify(out, null, 1));
}
if (require.main === module) main();
module.exports = { confusion, baselineMask };
