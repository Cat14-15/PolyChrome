'use strict';
// 12-07 자료 창고 — 뜻으로 찾기(임베딩). 모델: bge-m3 (한·영 같은 공간, 1024차원), llama-server --embedding 으로 띄운다.
// 팩 옆에 "<팩>.kbvec" 을 만든다: 조각 id 순서대로 정규화한 벡터를 int8 로(조각 하나 1KB). 팩을 바꾸면(만든 시각이 다르면) 다시 만든다.
//   파일: "PCV1" | u32 dim | u32 n | u32 metaLen | meta JSON(utf8) | n*dim int8
const fs = require('fs');
const { DatabaseSync } = require('node:sqlite');
const zlib = require('zlib');

const vecPath = (packFile) => packFile.replace(/\.kbpack$/i, '') + '.kbvec';

async function embed(texts, { url, timeoutMs = 120000 } = {}) {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const r = await fetch(url + '/v1/embeddings', { method: 'POST', signal: ctl.signal, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ input: texts }) });
    if (!r.ok) throw new Error('임베딩 서버 오류 ' + r.status);
    const j = await r.json();
    return j.data.sort((a, b) => a.index - b.index).map((d) => normalize(Float32Array.from(d.embedding)));
  } finally { clearTimeout(t); }
}
function normalize(v) { let s = 0; for (let i = 0; i < v.length; i++) s += v[i] * v[i]; s = Math.sqrt(s) || 1; for (let i = 0; i < v.length; i++) v[i] /= s; return v; }

// 12-07 한 묶음이 400(너무 긴 입력 등)으로 거절되면 하나씩 보내고, 그래도 안 되면 짧게 잘라 다시, 끝까지 안 되면 빈(영) 벡터로 둔다(그 조각은 낱말 찾기로만 걸린다)
async function embedSafe(texts, url) {
  try { return await embed(texts, { url }); } catch (e) { if (!/오류 4\d\d/.test(String(e.message))) throw e; }
  const out = [];
  for (const t of texts) {
    let v = null;
    for (const n of [t.length, 1200, 600, 250]) { try { v = (await embed([t.slice(0, n)], { url }))[0]; break; } catch (e) { if (!/오류 4\d\d/.test(String(e.message))) throw e; } }
    out.push(v || new Float32Array(1024));
  }
  return out;
}

// 팩의 모든 조각을 벡터로. 끊겨도 반쪽 파일이 안 남게 임시 파일 -> 이름 바꾸기
async function buildVectors(packFile, { url, model = 'bge-m3', batch = 48, onProgress, signal } = {}) {
  const db = new DatabaseSync(packFile, { readOnly: true });
  try {
    const meta = {}; for (const r of db.prepare('SELECT k, v FROM meta').all()) meta[r.k] = r.v;
    const rows = db.prepare('SELECT id, title, heading, block, off, len FROM chunk ORDER BY id').all();
    const getB = db.prepare('SELECT data FROM block WHERE id = ?'); const cache = new Map();
    const body = (c) => { let t = cache.get(c.block); if (t === undefined) { t = zlib.zstdDecompressSync(Buffer.from(getB.get(c.block).data)).toString('utf8'); cache.set(c.block, t); if (cache.size > 4) cache.delete(cache.keys().next().value); } return t.slice(c.off, c.off + c.len); };
    const n = rows.length; if (!n) throw new Error('조각이 없습니다');
    if (rows[n - 1].id !== n) throw new Error('조각 번호가 이어지지 않습니다');
    let dim = 0, out = null; const t0 = Date.now();
    for (let i = 0; i < n; i += batch) {
      if (signal && signal.aborted) throw new Error('멈췄습니다');
      const part = rows.slice(i, i + batch);
      const texts = part.map((c) => `${c.title || ''}${c.heading && c.heading !== c.title ? ' — ' + c.heading : ''}\n${body(c)}`.slice(0, 2400));
      const vs = await embedSafe(texts, url);
      if (!out) { dim = vs[0].length; out = new Int8Array(n * dim); }
      vs.forEach((v, k) => { const base = (i + k) * dim; for (let d = 0; d < dim; d++) out[base + d] = Math.max(-127, Math.min(127, Math.round(v[d] * 127))); });
      if (onProgress) onProgress({ done: Math.min(n, i + batch), total: n, seconds: (Date.now() - t0) / 1000 });
    }
    const m = Buffer.from(JSON.stringify({ model, pack: meta.id, builtAt: meta.builtAt, at: new Date().toISOString() }), 'utf8');
    const head = Buffer.alloc(16); head.write('PCV1', 0, 'latin1'); head.writeUInt32LE(dim, 4); head.writeUInt32LE(n, 8); head.writeUInt32LE(m.length, 12);
    const file = vecPath(packFile), tmp = file + '.building';
    fs.writeFileSync(tmp, Buffer.concat([head, m, Buffer.from(out.buffer, out.byteOffset, out.byteLength)]));
    fs.renameSync(tmp, file);
    return { file, n, dim, seconds: (Date.now() - t0) / 1000 };
  } finally { db.close(); }
}

// 읽기: 팩의 만든 시각과 다르면(팩이 바뀜) 버린다
function loadVectors(packFile, packMeta) {
  const file = vecPath(packFile); if (!fs.existsSync(file)) return null;
  try {
    const b = fs.readFileSync(file); if (b.toString('latin1', 0, 4) !== 'PCV1') return null;
    const dim = b.readUInt32LE(4), n = b.readUInt32LE(8), ml = b.readUInt32LE(12);
    const meta = JSON.parse(b.toString('utf8', 16, 16 + ml));
    if (packMeta && (meta.builtAt !== packMeta.builtAt || Number(packMeta.chunks) !== n)) return { stale: true, meta };
    const start = 16 + ml; if (b.length < start + n * dim) return null;
    return { dim, n, meta, data: new Int8Array(b.buffer, b.byteOffset + start, n * dim) };
  } catch { return null; }
}

// 질문 벡터와 가장 가까운 조각 k 개(조각 id 는 1부터)
function nearest(vec, qv, k) {
  const { dim, n, data } = vec; if (!qv || qv.length !== dim) return [];
  const top = []; let minS = -Infinity;
  for (let i = 0; i < n; i++) {
    let s = 0; const base = i * dim; for (let d = 0; d < dim; d++) s += data[base + d] * qv[d];
    if (top.length < k) { top.push([i + 1, s]); if (top.length === k) { top.sort((a, b) => b[1] - a[1]); minS = top[k - 1][1]; } }
    else if (s > minS) { top[k - 1] = [i + 1, s]; top.sort((a, b) => b[1] - a[1]); minS = top[k - 1][1]; }
  }
  return top.sort((a, b) => b[1] - a[1]).map(([id, s]) => ({ id, sim: s / 127 }));
}

module.exports = { embed, buildVectors, loadVectors, nearest, vecPath, normalize };
