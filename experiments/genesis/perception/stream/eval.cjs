'use strict';
// 130-B/D/E: node experiments/genesis/perception/stream/eval.cjs [val|test] [json-options]
// Compares stream path (createTracker) vs existing rule path (policy.cjs detectChange+selectRegions, stationary).
const G = require('./gen.cjs');
const { createTracker } = require('./index.cjs');
const { detectChange, selectRegions } = require('../policy.cjs');

const iou = (a, b) => { const I = G.overlap(a, b); return I / (a.w * a.h + b.w * b.h - I || 1); };
const ctr = (b) => [b.x + b.w / 2, b.y + b.h / 2];
const dist = (a, b) => { const p = ctr(a), q = ctr(b); return Math.hypot(p[0] - q[0], p[1] - q[1]); };
const q = (arr, p) => { if (!arr.length) return null; const s = arr.slice().sort((a, b) => a - b); return Math.round(s[Math.min(s.length - 1, Math.floor(p * s.length))] * 100) / 100; };
const vel = (keys, t, dt) => { const a = G.posAt(keys, t - dt), b = G.posAt(keys, t); return [(b.x - a.x) / dt, (b.y - a.y) / dt]; };

function evaluate(split, opts = {}) {
  const R = {
    frames: 0,
    stream: { fTP: 0, fFP: 0, fFN: 0, fTN: 0, ms: [], objHit: 0, err: [], idSw: 0, idSwGap: 0, trans: 0, transGap: 0, predErr: [], statErr: [], manPred: [], manStat: [], confHi: [], confLo: [] },
    rule: { fTP: 0, fFP: 0, fFN: 0, fTN: 0, ms: [], objHit: 0, err: [], statErr: [], manStat: [] },
    objFrames: 0, notes: { faint: [0, 0, 0], popup: [0, 0, 0] }, // [events, streamHit, ruleHit]
    failures: [],
  };
  for (let i = 0; i < G.SPLITS[split].count; i++) {
    const sc = G.makeScene(split, i), tr = createTracker(opts);
    const last = {}, gap = {};
    const noteHit = sc.notes.map(() => [false, false]);
    for (const f of G.frames(sc)) {
      R.frames++;
      let t0 = process.hrtime.bigint();
      const out = tr.update({ t: f.t, width: sc.width, height: sc.height, tiles: f.tiles });
      R.stream.ms.push(Number(process.hrtime.bigint() - t0) / 1e6);
      t0 = process.hrtime.bigint();
      const dc = detectChange(f.tiles);
      const regs = dc.changed ? selectRegions(f.tiles, dc.indices, { width: sc.width, height: sc.height, maxRegions: 4 }) : [];
      R.rule.ms.push(Number(process.hrtime.bigint() - t0) / 1e6);
      for (const [k, ch] of [['stream', out.changed], ['rule', dc.changed]]) {
        const c = R[k]; if (ch && f.gt.changed) c.fTP++; else if (ch) c.fFP++; else if (f.gt.changed) c.fFN++; else c.fTN++;
      }
      if (!f.gt.changed && out.changed && R.failures.length < 12) R.failures.push({ split, i, kind: sc.kind, t: f.t, why: 'stream false alarm' });
      sc.notes.forEach((nt, k) => {
        if (f.t < nt.start || f.t > nt.start + nt.fade + 200) return;
        if (out.tracks.some((b) => G.overlap(b, nt) > 0)) noteHit[k][0] = true;
        if (regs.some((b) => G.overlap(b, nt) > 0)) noteHit[k][1] = true;
      });
      const objTracks = out.tracks.filter((b) => b.id !== 0);
      for (const o of f.gt.objects) {
        if (!o.moving || o.visible < 0.5) { if (o.visible < 0.5) gap[o.id] = true; continue; }
        R.objFrames++;
        const keys = sc.movers[o.id].keys, fut = G.posAt(keys, f.t + 100), fb = { x: fut.x, y: fut.y, w: o.w, h: o.h };
        const v0 = vel(keys, f.t, 50), v1 = vel(keys, f.t + 100, 100);
        const man = Math.hypot(v1[0] - v0[0], v1[1] - v0[1]) > 0.5 * Math.max(Math.hypot(...v0), 0.05);
        // stream
        let best = null, bi = 0.2;
        for (const b of objTracks) { const v = iou(b, o); if (v >= bi) { bi = v; best = b; } }
        const S = R.stream;
        if (best) {
          S.objHit++; S.err.push(dist(best, o));
          if (last[o.id] != null) { const g = !!gap[o.id]; S.trans++; if (g) S.transGap++; if (last[o.id] !== best.id) { S.idSw++; if (g) S.idSwGap++; if (R.failures.length < 24) R.failures.push({ split, i, kind: sc.kind, t: f.t, why: 'id switch' + (g ? ' after gap' : '') }); } }
          last[o.id] = best.id; gap[o.id] = false;
          const p = out.predictions.find((x) => x.id === best.id);
          const pe = dist(p, fb), se = dist(best, fb);
          S.predErr.push(pe); S.statErr.push(se);
          if (man) { S.manPred.push(pe); S.manStat.push(se); }
          (p.confidence >= 0.5 ? S.confHi : S.confLo).push(pe);
        } else gap[o.id] = true;
        // rule
        let rb = null, ri = 0.2;
        for (const b of regs) { const v = iou(b, o); if (v >= ri) { ri = v; rb = b; } }
        if (rb) { R.rule.objHit++; R.rule.err.push(dist(rb, o)); R.rule.statErr.push(dist(rb, fb)); if (man) R.rule.manStat.push(dist(rb, fb)); }
      }
    }
    sc.notes.forEach((nt, k) => { const e = R.notes[nt.faint ? 'faint' : 'popup']; e[0]++; e[1] += noteHit[k][0]; e[2] += noteHit[k][1]; });
  }
  const sum = (c) => ({
    falseAlarm: `${c.fFP}/${c.fFP + c.fTN}`, miss: `${c.fFN}/${c.fFN + c.fTP}`,
    objectMatched: `${c.objHit}/${R.objFrames}`, centerErrPx: { median: q(c.err, 0.5), p95: q(c.err, 0.95) },
    latencyMs: { median: q(c.ms, 0.5), p95: q(c.ms, 0.95) },
  });
  const S = R.stream;
  return {
    split, frames: R.frames,
    stream: { ...sum(S), idSwitches: `${S.idSw}/${S.trans}`, idSwitchesAfterGap: `${S.idSwGap}/${S.transGap}`,
      predict100ms: { median: q(S.predErr, 0.5), p95: q(S.predErr, 0.95), n: S.predErr.length },
      stationary100ms: { median: q(S.statErr, 0.5), p95: q(S.statErr, 0.95) },
      maneuver: { pred: { median: q(S.manPred, 0.5), p95: q(S.manPred, 0.95) }, stationary: { median: q(S.manStat, 0.5), p95: q(S.manStat, 0.95) }, n: S.manPred.length },
      confHiErr: { median: q(S.confHi, 0.5), n: S.confHi.length }, confLoErr: { median: q(S.confLo, 0.5), n: S.confLo.length } },
    rule: { ...sum(R.rule), stationary100ms: { median: q(R.rule.statErr, 0.5), p95: q(R.rule.statErr, 0.95), n: R.rule.statErr.length },
      maneuverStationary: { median: q(R.rule.manStat, 0.5), n: R.rule.manStat.length } },
    notes: { faint: `stream ${R.notes.faint[1]}/${R.notes.faint[0]}, rule ${R.notes.faint[2]}/${R.notes.faint[0]}`,
      popup: `stream ${R.notes.popup[1]}/${R.notes.popup[0]}, rule ${R.notes.popup[2]}/${R.notes.popup[0]}` },
    failures: R.failures,
  };
}

if (require.main === module) {
  const split = process.argv[2] || 'val';
  const res = evaluate(split, process.argv[3] ? JSON.parse(process.argv[3]) : {});
  console.log(JSON.stringify(res, null, 1));
}
module.exports = { evaluate };
