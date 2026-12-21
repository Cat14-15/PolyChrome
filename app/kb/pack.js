'use strict';
// 12-07 자료 창고 — 팩 하나 = SQLite 파일 하나(.kbpack). 본문(zstd 압축)과 찾기 색인(FTS5)이 같이 들어 있어서
// 팩을 USB 로 옮기면 그대로 쓸 수 있고, 최신화 = 팩 교체, 삭제 = 팩 하나 지우기.
//   meta(k, v)  : id·name·category·source·version·date·license·builtAt·docs·chunks·rawBytes
//   chunk       : 문서를 1200자 안팎으로 나눈 조각(제목·소제목·경로 + 본문이 든 묶음 번호·위치)
//   block       : 이어진 조각 약 64KB 를 한꺼번에 zstd 압축(조각마다 따로 누르면 2.6배, 묶으면 6~8배)
//   fts(t, b)   : 내용 없는 FTS5 색인(rowid = chunk.id). 한글은 2글자씩, 영어는 낱말 + CamelCase 조각
const { DatabaseSync } = require('node:sqlite');
const zlib = require('zlib');
const fs = require('fs');
const path = require('path');
const E = require('./embed');

// ---------- 낱말 나누기(색인과 찾기가 같은 규칙) ----------
const KSTOP = new Set('에서 으로 에게 에는 에도 에서는 하는 하고 하면 하기 한다 합니다 있는 있어 없는 어떻 떻게 어떤 차이 설명 알려 알려줘 해줘 해주 주세 세요 무엇 뭐야 뭔가 이란 이랑 이게 그게 한줄 줄로 짧게 간단 쉽게 그리 그리고 그러 그럼 대해 대한 관련 에서의 것은 것이 는데 인데 에요 이에 어요 습니 니다 니까 지만 라고 라는 같은 같이 정도 어디 언제 왜냐 얼마 보여 보고 해서 해야 하려 하려면 할때 위해 통해 따라 에다 에서만'.split(' '));
const TSTOP = new Set(['the', 'in', 'of', 'to', 'and', 'for', 'how', 'with', 'use', 'using', 'an', 'is', 'on', 'api', 'method', 'syntax', 'example', 'what', 'does', 'or', 'it', 'as', 'be', 'by']);
function terms(text) {
  const out = [];
  for (const m of String(text || '').matchAll(/\p{Script=Hangul}+|[A-Za-z][A-Za-z0-9_]*|\d+/gu)) {
    const w = m[0];
    if (/^\p{Script=Hangul}/u.test(w)) { if (w.length === 1) out.push(w); else for (let i = 0; i < w.length - 1; i++) out.push(w.slice(i, i + 2)); }
    else {
      const lw = w.toLowerCase(); out.push(lw);
      const parts = w.split(/(?<=[a-z0-9])(?=[A-Z])|_/).map((x) => x.toLowerCase()).filter((x) => x.length > 1);
      if (parts.length > 1) out.push(...parts);
    }
  }
  return out;
}
const pack = (s) => zlib.zstdCompressSync(Buffer.from(s, 'utf8'));
const unpack = (b) => zlib.zstdDecompressSync(Buffer.from(b)).toString('utf8');

// 글을 조각으로: 문단 경계에서 자르고, 너무 긴 문단은 문장/글자 단위로
function chunkText(text, size = 1200) {
  const paras = String(text || '').replace(/\r/g, '').split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
  const out = []; let cur = '';
  const push = () => { if (cur.trim()) out.push(cur.trim()); cur = ''; };
  for (const p of paras) {
    if (p.length > size * 1.5) { push(); for (let i = 0; i < p.length; i += size) out.push(p.slice(i, i + size)); continue; }
    if (cur.length + p.length + 2 > size) push();
    cur += (cur ? '\n\n' : '') + p;
  }
  push();
  return out;
}

const REQUIRED = ['id', 'name', 'category'];
// docs: 이터러블 {doc, title, path, heading?, text}. 임시 파일에 만든 뒤 이름을 바꿔서(만들다 끊겨도 반쪽 팩이 안 남게)
async function buildPack(outFile, meta, docs, { onProgress } = {}) {
  for (const k of REQUIRED) if (!meta[k]) throw new Error(`팩 정보에 ${k} 가 없습니다`);
  if (!/^[a-z0-9][a-z0-9._-]{1,80}$/.test(meta.id)) throw new Error('팩 id 는 영문 소문자·숫자·.-_ 만 씁니다');
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  const tmp = outFile + '.building'; try { fs.unlinkSync(tmp); } catch { /* 없음 */ }
  const db = new DatabaseSync(tmp);
  db.exec(`PRAGMA journal_mode=OFF; PRAGMA synchronous=OFF;
    CREATE TABLE meta(k TEXT PRIMARY KEY, v TEXT);
    CREATE TABLE chunk(id INTEGER PRIMARY KEY, doc TEXT, title TEXT, heading TEXT, path TEXT, block INTEGER, off INTEGER, len INTEGER);
    CREATE TABLE block(id INTEGER PRIMARY KEY, data BLOB);
    CREATE VIRTUAL TABLE fts USING fts5(t, b, content='', tokenize='unicode61 remove_diacritics 2');`);
  const insC = db.prepare('INSERT INTO chunk(id, doc, title, heading, path, block, off, len) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
  const insB = db.prepare('INSERT INTO block(id, data) VALUES (?, ?)');
  let blk = 1, buf = [], bufLen = 0;
  const flush = () => { if (!buf.length) return; insB.run(blk++, pack(buf.join(''))); buf = []; bufLen = 0; };
  const insF = db.prepare('INSERT INTO fts(rowid, t, b) VALUES (?, ?, ?)');
  let id = 0, ndocs = 0, raw = 0;
  db.exec('BEGIN');
  for await (const d of docs) {
    if (!d || !d.text) continue; ndocs++;
    const parts = chunkText(d.text);
    for (const body of parts) {
      id++; raw += Buffer.byteLength(body);
      if (bufLen > 65536) flush();
      insC.run(id, String(d.doc || d.path || d.title || id), String(d.title || ''), d.heading && d.heading !== d.doc ? String(d.heading) : '', String(d.path || ''), blk, bufLen, body.length);
      buf.push(body); bufLen += body.length;
      insF.run(id, terms(`${d.title || ''} ${d.heading || ''}`).join(' '), terms(body).join(' '));
    }
    if (onProgress && ndocs % 500 === 0) onProgress({ docs: ndocs, chunks: id });
    if (id % 5000 === 0) { db.exec('COMMIT'); db.exec('BEGIN'); }
  }
  flush(); db.exec('COMMIT');
  const m = { ...meta, builtAt: new Date().toISOString(), docs: ndocs, chunks: id, rawBytes: raw, format: 2 };
  const insM = db.prepare('INSERT INTO meta(k, v) VALUES (?, ?)'); for (const [k, v] of Object.entries(m)) insM.run(k, String(v));
  db.exec("INSERT INTO fts(fts) VALUES('optimize'); VACUUM;");
  db.close();
  fs.renameSync(tmp, outFile);
  return { ...m, fileBytes: fs.statSync(outFile).size };
}

// ---------- 열기·찾기·읽기 ----------
function openPack(file) {
  const db = new DatabaseSync(file, { readOnly: true });
  const meta = {}; for (const r of db.prepare('SELECT k, v FROM meta').all()) meta[r.k] = r.v;
  for (const k of ['docs', 'chunks', 'rawBytes', 'format']) if (meta[k] !== undefined) meta[k] = Number(meta[k]);
  for (const k of REQUIRED) if (!meta[k]) { db.close(); throw new Error(`팩이 아닙니다(정보 ${k} 없음): ${path.basename(file)}`); }
  meta.fileBytes = fs.statSync(file).size;
  const qAnd = db.prepare('SELECT rowid AS id, bm25(fts, 4.0, 1.0) AS score FROM fts WHERE fts MATCH ? ORDER BY score LIMIT ?');
  if (meta.format !== 2) { db.close(); throw new Error(`이 팩 형식(${meta.format})은 지원하지 않습니다 — 다시 만들어 주세요`); }
  const getC = db.prepare('SELECT id, doc, title, heading, path, block, off, len FROM chunk WHERE id = ?');
  const getB = db.prepare('SELECT data FROM block WHERE id = ?');
  const cache = new Map(); // 최근 푼 묶음 몇 개
  const body = (c) => { let t = cache.get(c.block); if (t === undefined) { t = unpack(getB.get(c.block).data); cache.set(c.block, t); if (cache.size > 8) cache.delete(cache.keys().next().value); } return t.slice(c.off, c.off + c.len); };
  const docC = db.prepare('SELECT id FROM chunk WHERE doc = ? ORDER BY id');
  // extra: 질문 밖에서 더한 검색어(한영 용어집·모델이 바꾼 영어 검색어). 영어 팩(lang=en)에서는 한글 조각을 뺀다(어차피 없음)
  // 12-07 뜻으로 찾기: 팩 옆 .kbvec 이 있으면(팩과 같은 판일 때만) 쓴다
  // 벡터 파일이 새로 생기거나 바뀌면(시각으로 확인) 다시 읽는다
  let vec, vecM = -1; const vectors = () => { let m = 0; try { m = fs.statSync(E.vecPath(file)).mtimeMs; } catch { m = 0; } if (m !== vecM) { vecM = m; vec = m ? E.loadVectors(file, meta) : null; } return vec && vec.data ? vec : null; };
  const vecState = () => { vectors(); return !vec ? 'none' : vec.stale ? 'stale' : 'ready'; };
  // qvec(질문 벡터)가 오면 낱말 찾기 순위와 뜻 찾기 순위를 합친다(RRF). 점수는 작을수록 좋음(팩 사이에서도 순위 기준이라 비교 가능)
  function search(query, limit = 8, { extra = [], qvec = null } = {}) {
    let ts = [...new Set([...terms(query), ...terms(extra.join(' '))])];
    if (meta.lang === 'en') ts = ts.filter((t) => !/\p{Script=Hangul}/u.test(t));
    // 12-07 한국어 질문의 흔한 말(조사·'차이'·'설명' 같은 낱말)은 찾을 때만 뺀다(색인은 그대로). 안 그러면 한국어로 쓴 노트가 아무 질문에나 앞에 온다
    { const keep = ts.filter((t) => !KSTOP.has(t)); if (keep.length) ts = keep; }
    ts = ts.slice(0, 24);
    const V = qvec ? vectors() : null;
    if (!ts.length && !V) return [];
    const q = (op) => ts.map((t) => `"${t.replace(/"/g, '')}"`).join(op);
    // 후보를 넉넉히(4배) 뽑은 뒤 다시 줄 세운다
    const pool = limit * 4;
    let rows = [];
    if (ts.length) { try { rows = qAnd.all(q(' AND '), pool); if (rows.length < Math.min(3, limit) && ts.length > 1) { const seen = new Set(rows.map((r) => r.id)); for (const r of qAnd.all(q(' OR '), pool * 2)) if (!seen.has(r.id)) { rows.push({ ...r, score: r.score * 0.6 }); seen.add(r.id); } } } catch { rows = []; } }
    // 다시 줄 세우기: 형식 이름(마지막 마디)이 검색어와 같으면 +60%, 조각 안에 검색어와 같은 멤버 이름("Distance(", "deltaTime [")이 있으면 +40%
    const words = new Set(ts.filter((t) => /^[a-z]/.test(t)));
    const qWords = new Set(terms(query).filter((t) => /^[a-z]/.test(t) && t.length > 1 && !TSTOP.has(t)));
    // (12-07 시험: 같은 문서를 하나로 묶거나 문서 안 다른 조각으로 바꾸면 새 질문 기준 조각 적중이 60% -> 47~53% 로 떨어져서 조각 단위 그대로 둔다)
    const mk = (id, base) => {
      const c = getC.get(id); if (!c) return null; const text = body(c);
      const short = c.doc.split('.').pop().toLowerCase();
      let bonus = words.has(short) ? 0.6 : 0;
      // 12-07 제목 일치: 검색어(질문에 있는 영어 낱말)가 소제목 낱말에 모두 들어 있으면 크게, 일부면 비례해서 더한다. 소제목이 검색어와 딱 같으면 더 얹는다.
      if (qWords.size) {
        const first = String(c.heading || c.title || '').split(' · ')[0]; const ht = new Set(terms(c.heading || c.title || ''));
        const hit = [...qWords].filter((w) => ht.has(w)).length / qWords.size;
        bonus += hit >= 0.99 ? 0.8 : hit * hit * 0.5;
        if (hit >= 0.99) { const ft = terms(first).filter((t) => t.length > 1 && !TSTOP.has(t)); if (ft.length && ft.every((t) => qWords.has(t))) bonus += 0.5; }
      }
      // 멤버 단위 조각(소제목 = 형식.멤버)은 소제목의 멤버 이름으로, 옛 팩(형식 하나 = 조각 여럿)은 본문 멤버 줄로
      const mem = c.heading && c.heading.includes('.') ? c.heading.split('.').pop().toLowerCase() : '';
      if (mem && mem !== short) { if (words.has(mem)) bonus += 0.6; }
      else for (const m of text.matchAll(/^([A-Za-z_][A-Za-z0-9_]*)(?:\(| \[)/gm)) if (words.has(m[1].toLowerCase()) && m[1].toLowerCase() !== short) { bonus += 0.4; break; }
      return { pack: meta.id, packName: meta.name, category: meta.category, id: c.id, doc: c.doc, title: c.title, path: c.path, score: base * (1 + bonus), bonus, heading: c.heading || c.doc, snippet: snippet(text, ts), date: meta.date || meta.version || '' };
    };
    const out = rows.map((r) => mk(r.id, r.score)).filter(Boolean).sort((a, b) => a.score - b.score);
    if (!qvec) return out.slice(0, limit).map(({ bonus, ...x }) => x);
    // 순위 합치기: 1/(60+순위). 뜻 찾기 후보는 같은 수만큼
    const K = 60, fused = new Map();
    out.forEach((x, r) => fused.set(x.id, { x, f: 1 / (K + r + 1) }));
    const W = Number(process.env.POLY_VECW || 0.5);
    if (V) E.nearest(V, qvec, pool).forEach((h, r) => { const cur = fused.get(h.id); if (cur) { cur.f += W / (K + r + 1); cur.sim = h.sim; } else { const x = mk(h.id, 0); if (x) fused.set(h.id, { x, f: W / (K + r + 1), sim: h.sim }); } });
    return [...fused.values()].map(({ x, f, sim }) => { const { bonus, ...y } = x; return { ...y, score: -100 * f * (1 + bonus), ...(sim != null ? { sim } : {}) }; })
      .sort((a, b) => a.score - b.score).slice(0, limit);
  }
  function read(id, { neighbors = 0 } = {}) {
    const c = getC.get(Number(id)); if (!c) return null;
    let ids = [c.id];
    if (neighbors) { const all = docC.all(c.doc).map((r) => r.id); const i = all.indexOf(c.id); ids = all.slice(Math.max(0, i - neighbors), i + neighbors + 1); }
    const text = ids.map((x) => body(getC.get(x))).join('\n\n');
    return { pack: meta.id, packName: meta.name, id: c.id, doc: c.doc, title: c.title, heading: c.heading || c.doc, path: c.path, text, date: meta.date || meta.version || '' };
  }
  const hasDocQ = db.prepare('SELECT 1 FROM chunk WHERE doc = ? LIMIT 1');
  // 12-07 창고 화면에서 둘러보기: 문서 목록(이름 거르기·쪽 나누기)과 문서 하나 전체
  const docsQ = db.prepare("SELECT doc, MIN(title) AS title, COUNT(*) AS chunks FROM chunk WHERE doc LIKE ? ESCAPE '\\' GROUP BY doc ORDER BY doc LIMIT ? OFFSET ?");
  const docsN = db.prepare("SELECT COUNT(DISTINCT doc) AS n FROM chunk WHERE doc LIKE ? ESCAPE '\\'");
  function docs({ q = '', offset = 0, limit = 200 } = {}) {
    const like = '%' + String(q).replace(/[\\%_]/g, (c) => '\\' + c) + '%';
    return { total: docsN.get(like).n, items: docsQ.all(like, Math.min(500, limit), Math.max(0, offset)).map((r) => ({ doc: r.doc, title: r.title, chunks: r.chunks })) };
  }
  function readDoc(doc) {
    const ids = docC.all(String(doc)).map((r) => r.id); if (!ids.length) return null;
    const c = getC.get(ids[0]);
    return { pack: meta.id, packName: meta.name, doc: c.doc, title: c.title, path: c.path, chunks: ids.length, text: ids.map((x) => body(getC.get(x))).join('\n\n'), date: meta.date || meta.version || '' };
  }
  return { meta, file, search, vecState, read, docs, readDoc, hasDoc: (d) => !!hasDocQ.get(String(d)), close: () => db.close() };
}

// 찾은 낱말 근처 240자
function snippet(body, ts) {
  const low = body.toLowerCase(); let at = -1;
  for (const t of ts) { if (t.length < 2) continue; const i = low.indexOf(t); if (i >= 0 && (at < 0 || i < at)) at = i; }
  const s = Math.max(0, (at < 0 ? 0 : at) - 80);
  return (s > 0 ? '…' : '') + body.slice(s, s + 240).replace(/\s+/g, ' ').trim() + (s + 240 < body.length ? '…' : '');
}

module.exports = { terms, chunkText, buildPack, openPack, snippet };
