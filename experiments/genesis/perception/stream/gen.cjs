'use strict';
// 130-A synthetic tile-delta sequences with ground truth. Deterministic per seed.
// Splits use disjoint seeds AND different scene compositions (test has unseen mixes / size / ranges).

const TILE = 32;
const LABEL_MIN = 0.002; // any real content change (faint fades are ~0.002/frame)
const SPLITS = Object.freeze({
  train: { seed: 1000, count: 160, sizes: [[1280, 720]], kinds: ['still', 'noise', 'scroll', 'faint', 'popup', 'move', 'occlude', 'move2'],
    sigma: [0.004, 0.03], speed: [80, 700] },
  val: { seed: 2000, count: 48, sizes: [[1280, 720]], kinds: ['still', 'noise', 'scroll', 'faint', 'popup', 'move', 'occlude', 'move2'],
    sigma: [0.004, 0.03], speed: [80, 700] },
  test: { seed: 3000, count: 96, sizes: [[1600, 900], [1280, 720]],
    kinds: ['still', 'noise', 'scroll+move', 'faint+move', 'popup+noise', 'occlude-long', 'cross', 'fast'],
    sigma: [0.004, 0.04], speed: [80, 900] },
});

function rng(seed) {
  let s = seed | 0;
  const next = () => { s = (s + 0x6D2B79F5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  next.range = (a, b) => a + (b - a) * next();
  next.int = (a, b) => Math.floor(next.range(a, b + 1));
  next.gauss = () => Math.sqrt(-2 * Math.log(next() || 1e-12)) * Math.cos(2 * Math.PI * next());
  return next;
}

function grid(width, height) {
  const tiles = [];
  for (let y = 0; y < height; y += TILE) for (let x = 0; x < width; x += TILE)
    tiles.push({ x, y, w: Math.min(TILE, width - x), h: Math.min(TILE, height - y) });
  return { tiles, cols: Math.ceil(width / TILE), rows: Math.ceil(height / TILE) };
}

const overlap = (a, b) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));

// Piecewise-linear path: keys [{t,x,y}]. Includes turns and abrupt stops.
function makePath(R, W, H, w, h, dur, speed, opts = {}) {
  let x = opts.x != null ? opts.x : R.range(0, W - w), y = opts.y != null ? opts.y : R.range(0, H - h), t = 0;
  const keys = [{ t, x, y }];
  while (t < dur) {
    if (!opts.noStop && R() < 0.2) { t += R.range(150, 600); keys.push({ t, x, y }); continue; } // abrupt stop
    const tx = opts.tx != null && keys.length === 1 ? opts.tx : R.range(0, W - w);
    const ty = opts.ty != null && keys.length === 1 ? opts.ty : R.range(0, H - h);
    const v = R.range(speed[0], speed[1]);
    const d = Math.hypot(tx - x, ty - y) || 1;
    const seg = Math.min(d / v * 1000, R.range(250, 1200));
    x += (tx - x) * (seg * v / 1000) / d; y += (ty - y) * (seg * v / 1000) / d; t += seg;
    keys.push({ t, x, y });
  }
  return keys;
}
function posAt(keys, t) {
  if (t <= keys[0].t) return { x: keys[0].x, y: keys[0].y };
  for (let i = 1; i < keys.length; i++) if (t <= keys[i].t) {
    const a = keys[i - 1], b = keys[i], f = (t - a.t) / (b.t - a.t || 1);
    return { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f };
  }
  const l = keys[keys.length - 1]; return { x: l.x, y: l.y };
}

function makeScene(split, index) {
  const cfg = SPLITS[split];
  const seed = cfg.seed + index;
  const R = rng(seed * 7919);
  const kind = cfg.kinds[index % cfg.kinds.length];
  const [W, H] = cfg.sizes[Math.floor(index / cfg.kinds.length) % cfg.sizes.length];
  const dt = R() < 0.5 ? 25 : 50;
  const dur = R.range(2000, 3500);
  let sigma = R.range(cfg.sigma[0], cfg.sigma[1]);
  if (kind === 'still') sigma = R.range(0.002, 0.008);
  const jitter = kind.startsWith('noise') || kind === 'popup+noise' ? R.range(0.01, 0.03) : 0;
  const movers = [], notes = [], scrolls = [];
  let occ = null;
  const addMover = (o = {}) => {
    const w = R.range(40, 200), h = R.range(40, 160);
    movers.push({ id: movers.length, w, h, c: R.range(0.15, 0.7), tex: R.range(0.3, 0.6), keys: makePath(R, W, H, w, h, dur, o.speed || cfg.speed, o) });
  };
  const addNote = (faint) => {
    const w = R.range(120, 320), h = R.range(40, 100), start = R.range(300, dur - 900);
    notes.push({ x: R.range(0, W - w), y: R.range(0, H - h), w, h, start, fade: faint ? R.range(150, 600) : R.range(0, 40),
      c: faint ? R.range(0.05, 0.15) : R.range(0.3, 0.9), faint });
  };
  const addScroll = () => {
    const start = R.range(200, dur - 1200), len = R.range(300, 900);
    scrolls.push({ start, end: start + len, speed: R.range(400, 2000) * (R() < 0.5 ? -1 : 1), s: R.range(0.1, 0.3), vp: { x: 0, y: 64, w: W, h: H - 64 } });
  };
  switch (kind) {
    case 'faint': addNote(true); break;
    case 'popup': addNote(false); break;
    case 'move': addMover(); break;
    case 'move2': addMover(); addMover(); break;
    case 'scroll': addScroll(); break;
    case 'occlude': case 'occlude-long': {
      const long = kind === 'occlude-long';
      occ = { x: W * 0.4, y: 0, w: W * (long ? 0.25 : 0.15), h: H };
      const h = R.range(40, 120), y = R.range(0, H - h);
      movers.push({ id: 0, w: R.range(40, 100), h, c: R.range(0.2, 0.7), tex: R.range(0.3, 0.6),
        keys: [{ t: 0, x: W * 0.1, y }, { t: dur, x: W * 0.85, y: y + R.range(-60, 60) }] });
      break;
    }
    case 'scroll+move': addScroll(); addMover(); break;
    case 'faint+move': addNote(true); addMover(); break;
    case 'popup+noise': addNote(false); break;
    case 'cross': {
      const y = R.range(H * 0.3, H * 0.6);
      addMover({ x: 50, y, tx: W - 250, ty: y, noStop: true });
      addMover({ x: W - 250, y: y + R.range(-30, 30), tx: 50, ty: y, noStop: true });
      break;
    }
    case 'fast': addMover({ speed: [500, 900] }); break;
  }
  return { split, index, seed, kind, width: W, height: H, dt, dur, sigma, jitter, movers, notes, scrolls, occ };
}

function scrollOffset(sc, t) {
  return sc.speed * Math.max(0, Math.min(t, sc.end) - sc.start) / 1000;
}

// Yields frames: {t, tiles:[{x,y,w,h,delta}], gt:{changed, labels:Uint8Array, objects:[{id,x,y,w,h,visible,moving}]}}
function* frames(scene) {
  const R = rng(scene.seed * 104729 + 1);
  const { tiles: base, cols } = grid(scene.width, scene.height);
  const n = base.length;
  const box = (m, t) => { const p = posAt(m.keys, t); return { x: p.x, y: p.y, w: m.w, h: m.h }; };
  let tp = 0;
  for (let k = 1; ; k++) {
    const t = k * scene.dt + (k > 1 ? Math.round(R.range(-2, 2)) : 0);
    if (t > scene.dur) break;
    const tru = new Float32Array(n);
    const addRect = (rect, fn) => {
      const c0 = Math.max(0, Math.floor(rect.x / TILE)), c1 = Math.min(cols - 1, Math.floor((rect.x + rect.w) / TILE));
      const r0 = Math.max(0, Math.floor(rect.y / TILE)), r1 = Math.floor((rect.y + rect.h) / TILE);
      for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) { const i = r * cols + c; if (i < n && c < cols) fn(i, base[i]); }
    };
    const vis = (tile) => (scene.occ ? 1 - overlap(scene.occ, tile) / (tile.w * tile.h) : 1);
    const objects = [];
    for (const m of scene.movers) {
      const a = box(m, tp), b = box(m, t);
      const moved = Math.hypot(a.x - b.x, a.y - b.y) > 0.5;
      const u = { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.max(a.x, b.x) + m.w - Math.min(a.x, b.x), h: Math.max(a.y, b.y) + m.h - Math.min(a.y, b.y) };
      if (moved) addRect(u, (i, tile) => {
        const ar = tile.w * tile.h, cp = overlap(a, tile) / ar, cc = overlap(b, tile) / ar;
        tru[i] += (m.c * Math.abs(cc - cp) + m.tex * m.c * Math.min(cc, cp)) * vis(tile);
      });
      const visible = scene.occ ? 1 - overlap(scene.occ, b) / (m.w * m.h) : 1;
      objects.push({ id: m.id, ...b, visible, moving: moved });
    }
    for (const nt of scene.notes) {
      const al = (tt) => (nt.fade ? Math.max(0, Math.min(1, (tt - nt.start) / nt.fade)) : tt >= nt.start ? 1 : 0);
      const da = Math.abs(al(t) - al(tp));
      if (da > 0) addRect(nt, (i, tile) => { tru[i] += nt.c * da * overlap(nt, tile) / (tile.w * tile.h); });
    }
    for (const sc of scene.scrolls) {
      const ds = Math.abs(scrollOffset(sc, t) - scrollOffset(sc, tp));
      if (ds > 0) addRect(sc.vp, (i, tile) => { tru[i] += sc.s * Math.min(1, ds / 6) * overlap(sc.vp, tile) / (tile.w * tile.h); });
    }
    const j = scene.jitter ? R() * scene.jitter : 0;
    const labels = new Uint8Array(n);
    let changed = false;
    const tiles = base.map((tile, i) => {
      if (tru[i] >= LABEL_MIN) { labels[i] = 1; changed = true; }
      const d = Math.min(1, Math.max(0, tru[i] + Math.abs(R.gauss() * scene.sigma) + j));
      return { x: tile.x, y: tile.y, w: tile.w, h: tile.h, delta: d };
    });
    yield { t, tiles, gt: { changed, labels, objects } };
    tp = t;
  }
}

module.exports = { TILE, SPLITS, rng, grid, makeScene, frames, posAt, overlap };
