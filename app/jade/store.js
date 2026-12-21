'use strict';
// 12-08 Jade 저장소: 할 일·메모·설정·한 일 기록을 이 컴퓨터의 JSON 파일 하나에 둔다(밖으로 나가지 않음).
// 정확성 원칙: 모든 항목에 출처(사용자가 한 말)와 만든 때를 붙이고, 고친 값은 history 에 남긴다. 지울 때는 deleted 표시만(되돌릴 수 있음).
const fs = require('fs');
const path = require('path');

function create({ dir, now = () => new Date(), memory = false }) {
  const file = path.join(dir, 'jade.json');
  let db = { seq: 0, todos: [], memos: [], log: [], settings: { nickname: '', persona: '친근' } };
  if (!memory) try { const x = JSON.parse(fs.readFileSync(file, 'utf8')); db = { ...db, ...x, settings: { ...db.settings, ...(x.settings || {}) } }; } catch { /* 처음 */ }
  const iso = () => now().toISOString();
  function save() { if (memory) return; fs.mkdirSync(dir, { recursive: true }); const tmp = file + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(db, null, 1)); fs.renameSync(tmp, file); }
  const nextId = () => ++db.seq;
  const note = (kind, text, undo) => { db.log.push({ at: iso(), kind, text, ...(undo ? { undo } : {}) }); if (db.log.length > 500) db.log.splice(0, db.log.length - 500); };

  // ---- 할 일 ----
  function addTodo({ title, date = null, time = null, source = '' }) {
    const t = String(title || '').trim(); if (!t) return null;
    const todo = { id: nextId(), title: t, date, time, done: false, doneAt: null, created: iso(), source, history: [] };
    db.todos.push(todo); note('todo.add', `할 일 추가: ${t}`, { type: 'todo.remove', id: todo.id }); save(); return todo;
  }
  const live = () => db.todos.filter((x) => !x.deleted);
  const byDue = (a, b) => (a.date || '9999').localeCompare(b.date || '9999') || (a.time || '99').localeCompare(b.time || '99') || a.id - b.id;
  function listTodos({ done = false, date = null, upto = null } = {}) {
    let l = live().filter((x) => x.done === done);
    if (date) l = l.filter((x) => x.date === date);
    if (upto) l = l.filter((x) => x.date && x.date <= upto);
    return l.sort(byDue);
  }
  // ref: 숫자(보이는 번호 = 목록의 순서) 또는 제목 일부. 여러 개가 맞으면 {ambiguous:[…]}
  function findTodo(ref, listed) {
    const r = String(ref == null ? '' : ref).trim(); if (!r) return { none: true };
    if (/^\d+$/.test(r) && listed && listed[Number(r) - 1]) return { todo: listed[Number(r) - 1] };
    const norm = (x) => String(x).toLowerCase().replace(/\s+/g, '');
    const key = norm(r); const pool = (listed && listed.length ? listed : live().filter((x) => !x.done));
    const hit = pool.filter((x) => norm(x.title).includes(key) || key.includes(norm(x.title)));
    if (hit.length === 1) return { todo: hit[0] };
    if (hit.length > 1) { const exact = hit.filter((x) => norm(x.title) === key); if (exact.length === 1) return { todo: exact[0] }; return { ambiguous: hit }; }
    return { none: true };
  }
  function complete(id, on = true) { const t = db.todos.find((x) => x.id === id && !x.deleted); if (!t) return null; t.done = on; t.doneAt = on ? iso() : null; note(on ? 'todo.done' : 'todo.undone', `${on ? '완료' : '완료 취소'}: ${t.title}`, { type: on ? 'todo.undone' : 'todo.done', id }); save(); return t; }
  function remove(id) { const t = db.todos.find((x) => x.id === id && !x.deleted); if (!t) return null; t.deleted = true; t.deletedAt = iso(); note('todo.remove', `삭제: ${t.title}`, { type: 'todo.restore', id }); save(); return t; }
  function restore(id) { const t = db.todos.find((x) => x.id === id && x.deleted); if (!t) return null; delete t.deleted; delete t.deletedAt; note('todo.restore', `복원: ${t.title}`, { type: 'todo.remove', id }); save(); return t; }
  function edit(id, patch) {
    const t = db.todos.find((x) => x.id === id && !x.deleted); if (!t) return null; const prev = { title: t.title, date: t.date, time: t.time };
    for (const k of ['title', 'date', 'time']) if (k in patch && patch[k] !== t[k]) { t.history.push({ at: iso(), field: k, from: t[k], to: patch[k] }); t[k] = patch[k]; }
    note('todo.edit', `고침: ${t.title}`, { type: 'todo.revert', id, prev }); save(); return t;
  }

  // ---- 메모 ----
  function addMemo({ text, source = '' }) { const x = String(text || '').trim(); if (!x) return null; const m = { id: nextId(), text: x, created: iso(), source }; db.memos.push(m); note('memo.add', `메모: ${x.slice(0, 30)}`, { type: 'memo.remove', id: m.id }); save(); return m; }
  const liveMemos = () => db.memos.filter((x) => !x.deleted);
  function listMemos(limit = 20) { return liveMemos().slice(-limit).reverse(); }
  function searchMemos(q) { const key = String(q || '').toLowerCase().replace(/\s+/g, ''); if (!key) return []; return liveMemos().filter((m) => m.text.toLowerCase().replace(/\s+/g, '').includes(key)).reverse(); }
  function removeMemo(id) { const m = db.memos.find((x) => x.id === id && !x.deleted); if (!m) return null; m.deleted = true; note('memo.remove', `메모 삭제: ${m.text.slice(0, 30)}`, { type: 'memo.restore', id }); save(); return m; }
  function restoreMemo(id) { const m = db.memos.find((x) => x.id === id && x.deleted); if (!m) return null; delete m.deleted; note('memo.restore', `메모 복원: ${m.text.slice(0, 30)}`, { type: 'memo.remove', id }); save(); return m; }

  // ---- 5단계: 사람(관계 카드) ----
  const norm = (x) => String(x || '').toLowerCase().replace(/\s+/g, '');
  const livePeople = () => (db.people = db.people || []).filter((p) => !p.deleted);
  function findPerson(q) { const k = norm(q); if (!k) return null; const l = livePeople(); return l.find((p) => norm(p.name) === k) || l.find((p) => norm(p.name).includes(k) || k.includes(norm(p.name))) || null; }
  function addPerson({ name, tone = '', source = '' }) {
    const n = String(name || '').trim(); if (!n) return null; const old = findPerson(n); if (old && norm(old.name) === norm(n)) return { ...old, existed: true };
    const p = { id: nextId(), name: n, tone, lastContact: null, promises: [], notes: [], created: iso(), source };
    (db.people = db.people || []).push(p); note('person.add', `사람 카드 추가: ${n}`, { type: 'person.remove', id: p.id }); save(); return p;
  }
  function editPerson(id, patch) {
    const p = livePeople().find((x) => x.id === id); if (!p) return null;
    if (patch.tone != null) p.tone = patch.tone; if (patch.lastContact !== undefined) p.lastContact = patch.lastContact;
    if (patch.promise) p.promises.push({ id: nextId(), text: patch.promise, date: patch.date || null, done: false, created: iso(), source: patch.source || '' });
    if (patch.note) p.notes.push({ text: patch.note, created: iso() });
    note('person.edit', `${p.name} 카드 수정`); save(); return p;
  }
  function donePromise(personId, ref) {
    const p = livePeople().find((x) => x.id === personId); if (!p) return null; const open = p.promises.filter((x) => !x.done);
    const t = /^\d+$/.test(String(ref)) ? open[Number(ref) - 1] : open.find((x) => norm(x.text).includes(norm(ref))); if (!t) return null;
    t.done = true; t.doneAt = iso(); note('person.promise.done', `${p.name} 약속 완료: ${t.text}`); save(); return t;
  }
  function removePerson(id) { const p = livePeople().find((x) => x.id === id); if (!p) return null; p.deleted = true; note('person.remove', `사람 카드 삭제: ${p.name}`, { type: 'person.restore', id }); save(); return p; }
  function restorePerson(id) { const p = (db.people || []).find((x) => x.id === id && x.deleted); if (!p) return null; delete p.deleted; note('person.restore', `사람 카드 복원: ${p.name}`, { type: 'person.remove', id }); save(); return p; }
  // ---- 5단계: 가져온 일정(읽기 전용; 같은 출처를 다시 가져오면 그 출처의 옛 일정만 교체) ----
  function importEvents(list, source) {
    db.events = (db.events || []).filter((e) => e.source !== source);
    for (const e of list) db.events.push({ id: nextId(), extId: e.extId || null, title: e.title, date: e.date, time: e.time || null, endTime: e.endTime || null, source, imported: iso() });
    note('events.import', `일정 가져오기: ${list.length}건 (${source})`); save(); return list.length;
  }
  const eventsBetween = (from, to) => (db.events || []).filter((e) => e.date >= from && e.date <= to).sort((a, b) => (a.date + (a.time || '')).localeCompare(b.date + (b.time || '')));
  const eventsOn = (ymd) => (db.events || []).filter((e) => e.date === ymd).sort((a, b) => (a.time || '').localeCompare(b.time || ''));
  // 메일: 제목·보낸 사람·앞부분 일부만 보관(본문은 저장하지 않음). 이미 알림 준 메일 표시는 유지
  function setMail(list) { const old = new Map((db.mail || []).map((m) => [m.id, m])); db.mail = list.map((m) => ({ id: m.id, threadId: m.threadId, from: m.from, subject: m.subject, date: m.date, msgId: m.msgId, replyTo: m.replyTo, snippet: m.snippet, internal: m.internal, notified: !!(old.get(m.id) || {}).notified })); save(); return db.mail.length; }
  const listMail = () => (db.mail || []).slice().sort((a, b) => b.internal - a.internal);
  function markMail(id) { const m = (db.mail || []).find((x) => x.id === id); if (m) { m.notified = true; save(); } return m; }
  const eventCount = () => (db.events || []).length;
  function clearEvents() { const n = eventCount(); db.events = []; note('events.clear', `가져온 일정 ${n}건 지움`); save(); return n; }

  // ---- 6단계: 파일 작업 장부(옮기기·새 문서). 되돌리기 가능하게 앞뒤 경로를 전부 적어 둔다 ----
  // op = { kind:'move'|'create', label, moves:[{from,to}] }  (create 는 from 없이 to 만, 되돌릴 때 내용이 그대로일 때만 지움)
  function addFileOp(op) {
    const o = { id: nextId(), at: iso(), kind: op.kind, label: op.label, moves: op.moves, undone: false }; (db.fileOps = db.fileOps || []).push(o);
    if (db.fileOps.length > 50) db.fileOps.splice(0, db.fileOps.length - 50);
    note('files.' + op.kind, op.label, { type: 'files.undo', id: o.id }); save(); return o;
  }
  function undoFileOp(id) {
    const o = (db.fileOps || []).find((x) => x.id === id); if (!o || o.undone) return null; const res = { restored: 0, skipped: [] };
    for (const m of o.moves.slice().reverse()) {
      try {
        if (o.kind === 'move') { if (fs.existsSync(m.to) && !fs.existsSync(m.from)) { fs.renameSync(m.to, m.from); res.restored++; } else res.skipped.push(path.basename(m.to)); }
        else if (m.size != null && fs.existsSync(m.to) && fs.statSync(m.to).size === m.size && fs.statSync(m.to).mtimeMs === m.mtime) { fs.unlinkSync(m.to); res.restored++; } else res.skipped.push(path.basename(m.to) + '(바뀌었거나 없음)');
      } catch (e) { res.skipped.push(path.basename(m.to) + ': ' + e.message); }
    }
    if (o.kind === 'move') for (const d of new Set(o.moves.map((m) => path.dirname(m.to)))) { try { if (!fs.readdirSync(d).length) fs.rmdirSync(d); } catch { /* 안 비었거나 없음 */ } }
    o.undone = true; save(); return { op: o, ...res };
  }
  const listFileOps = () => (db.fileOps || []).slice().reverse();

  // ---- 방금 한 일 되돌리기 ----
  function undoLast() {
    for (let i = db.log.length - 1; i >= 0; i--) {
      const e = db.log[i]; if (!e.undo || e.undone) continue;
      const u = e.undo; let r = null;
      if (u.type === 'todo.revert') { const t = db.todos.find((x) => x.id === u.id && !x.deleted); if (t) { for (const k of ['title', 'date', 'time']) t[k] = u.prev[k]; r = t; } } else if (u.type === 'todo.remove') r = remove(u.id); else if (u.type === 'todo.restore') r = restore(u.id);
      else if (u.type === 'todo.done') r = complete(u.id, true); else if (u.type === 'todo.undone') r = complete(u.id, false);
      else if (u.type === 'memo.remove') r = removeMemo(u.id); else if (u.type === 'memo.restore') r = restoreMemo(u.id);
      else if (u.type === 'files.undo') r = undoFileOp(u.id); else if (u.type === 'person.remove') r = removePerson(u.id); else if (u.type === 'person.restore') r = restorePerson(u.id);
      e.undone = true; // 되돌리기 자체가 남긴 새 기록(마지막)에도 undo 가 있어 연속 취소가 반복되지 않게 막는다
      const last = db.log[db.log.length - 1]; if (last && last !== e && last.undo) last.undone = true;
      save(); return r ? { entry: e, item: r } : { entry: e, item: null };
    }
    return null;
  }
  function recentLog(sinceIso) { return db.log.filter((e) => !sinceIso || e.at >= sinceIso); }

  // ---- 설정 ----
  const settings = () => ({ ...db.settings });
  function setSetting(k, v) { db.settings[k] = v; save(); return settings(); }

  return { addTodo, listTodos, findTodo, complete, remove, restore, edit, addMemo, listMemos, searchMemos, removeMemo, addPerson, editPerson, donePromise, removePerson, findPerson, listPeople: livePeople, addFileOp, undoFileOp, listFileOps, importEvents, eventsBetween, setMail, listMail, markMail, eventsOn, eventCount, clearEvents, undoLast, recentLog, settings, setSetting, all: () => db, file };
}

module.exports = { create };
