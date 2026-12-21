'use strict';
// 12-07 자료 창고 — 팩 폴더 하나를 관리: 목록·켜고 끄기·여러 팩 한꺼번에 찾기·읽기·가져오기(USB)·지우기(휴지통)
const fs = require('fs');
const path = require('path');
const { openPack } = require('./pack');

function create({ dir, trash }) {
  const packsDir = path.join(dir, 'packs');
  const stateFile = path.join(dir, 'state.json');
  fs.mkdirSync(packsDir, { recursive: true });
  const open = new Map(); // id -> { file, mtime, p }
  let state = { off: [] }; try { state = { off: [], ...JSON.parse(fs.readFileSync(stateFile, 'utf8')) }; } catch { /* 처음 */ }
  const saveState = () => fs.writeFileSync(stateFile, JSON.stringify(state, null, 1));

  function refresh() {
    const files = fs.readdirSync(packsDir).filter((f) => f.endsWith('.kbpack')).map((f) => path.join(packsDir, f));
    const seen = new Set();
    for (const file of files) {
      const mtime = fs.statSync(file).mtimeMs;
      const cur = [...open.values()].find((o) => o.file === file);
      if (cur && cur.mtime === mtime) { seen.add(cur.p.meta.id); continue; }
      if (cur) { cur.p.close(); open.delete(cur.p.meta.id); }
      try { const p = openPack(file); if (open.has(p.meta.id)) { p.close(); continue; } open.set(p.meta.id, { file, mtime, p }); seen.add(p.meta.id); } catch { /* 팩 아님 */ }
    }
    for (const [id, o] of open) if (!seen.has(id)) { o.p.close(); open.delete(id); }
  }
  function list() { refresh(); return [...open.values()].map((o) => ({ ...o.p.meta, on: !state.off.includes(o.p.meta.id), file: path.basename(o.file), vec: o.p.vecState() })).sort((a, b) => a.category.localeCompare(b.category) || a.name.localeCompare(b.name)); }
  function setOn(id, on) { state.off = state.off.filter((x) => x !== id); if (!on) state.off.push(id); saveState(); return list(); }

  // categories: ['개발'] 이면 '개발' 과 '개발/…' 모두. 점수는 bm25(작을수록 좋음)라 팩 사이에서도 대략 비교 가능
  function search(query, { categories = null, packs = null, limit = 8, extra = [], qvec = null } = {}) {
    refresh(); const out = [];
    for (const { p } of open.values()) {
      const m = p.meta; if (state.off.includes(m.id)) continue;
      if (packs && !packs.includes(m.id)) continue;
      if (categories && !categories.some((c) => m.category === c || m.category.startsWith(c + '/'))) continue;
      out.push(...p.search(query, limit, { extra, qvec }));
    }
    return out.sort((a, b) => a.score - b.score).slice(0, limit);
  }
  function hasDoc(doc) { refresh(); return [...open.values()].some((o) => o.p.hasDoc(doc)); }
  function read(packId, id, opt) { refresh(); const o = open.get(packId); return o ? o.p.read(id, opt) : null; }
  function docs(packId, opt) { refresh(); const o = open.get(packId); return o ? o.p.docs(opt) : null; }
  function readDoc(packId, doc) { refresh(); const o = open.get(packId); return o ? o.p.readDoc(doc) : null; }

  // 가져오기: 팩 파일을 복사(같은 id 가 있으면 새것으로 교체 — 옛것은 휴지통)
  async function importPack(src) {
    const p = openPack(src); const meta = { ...p.meta }; p.close();
    refresh(); const old = open.get(meta.id);
    const dest = path.join(packsDir, `${meta.id}.kbpack`);
    const tmp = dest + '.importing'; fs.copyFileSync(src, tmp);
    if (old) { old.p.close(); open.delete(meta.id); if (old.file !== dest || fs.existsSync(dest)) await trash(old.file); }
    fs.renameSync(tmp, dest); refresh();
    return { meta, replaced: old ? { version: old.p.meta.version, date: old.p.meta.date, builtAt: old.p.meta.builtAt } : null };
  }
  async function remove(id) {
    refresh(); const o = open.get(id); if (!o) throw new Error('그런 팩이 없습니다');
    o.p.close(); open.delete(id); await trash(o.file); state.off = state.off.filter((x) => x !== id); saveState(); return list();
  }
  function close() { for (const o of open.values()) o.p.close(); open.clear(); }
  return { dir, packsDir, list, setOn, search, read, docs, readDoc, hasDoc, importPack, remove, close, packPath: (id) => path.join(packsDir, `${id}.kbpack`) };
}

module.exports = { create };
