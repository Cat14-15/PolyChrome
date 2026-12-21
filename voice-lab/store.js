'use strict';
// 12-07 대화 저장소: 이 컴퓨터의 SQLite 파일(node:sqlite, 따로 내려받는 것 없음).
// 예전 chats.json 은 통째로 덮어써서 쓰는 도중 꺼지면 깨질 수 있었다. 여기서는 바뀐 대화만 한 번의 트랜잭션으로 쓴다(WAL).
// 첫 실행에서 chats.json 이 있으면 그대로 가져오고, 원본은 chats.pre-sqlite.json 으로 한 벌 남겨 둔다(지우지 않는다).
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const hash = (s) => crypto.createHash('md5').update(s).digest('hex');

class Store {
  constructor(dbPath, legacyJson) {
    const { DatabaseSync } = require('node:sqlite');
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    this.path = dbPath; this.legacy = legacyJson || null;
    this.db = new DatabaseSync(dbPath);
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;');
    this.db.exec(`CREATE TABLE IF NOT EXISTS chats (id TEXT PRIMARY KEY, pos INTEGER NOT NULL, title TEXT, folder TEXT, h TEXT NOT NULL, data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT NOT NULL);`);
    // 12-07 대화 글 검색: 3글자 조각(trigram) 색인이라 한국어도 낱말 중간부터 찾는다. 안 되는 SQLite 면 검색만 LIKE 로 물러난다.
    try { this.db.exec("CREATE VIRTUAL TABLE IF NOT EXISTS chat_fts USING fts5(t, tokenize='trigram')"); this.fts = true; } catch { this.fts = false; }
    this.q = {
      all: this.db.prepare('SELECT data FROM chats ORDER BY pos'),
      hashes: this.db.prepare('SELECT id, pos, h FROM chats'),
      put: this.db.prepare('INSERT INTO chats (id, pos, title, folder, h, data) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET pos = excluded.pos, title = excluded.title, folder = excluded.folder, h = excluded.h, data = excluded.data'),
      del: this.db.prepare('DELETE FROM chats WHERE id = ?'),
      getMeta: this.db.prepare('SELECT v FROM meta WHERE k = ?'),
      putMeta: this.db.prepare('INSERT INTO meta (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v'),
      count: this.db.prepare('SELECT COUNT(*) AS n FROM chats'),
      one: this.db.prepare('SELECT data FROM chats WHERE id = ?'),
      rowOf: this.db.prepare('SELECT rowid AS r FROM chats WHERE id = ?'),
      ids: this.db.prepare('SELECT id, rowid AS r, data FROM chats'),
    };
    if (this.fts) {
      this.q.ftsPut = this.db.prepare('INSERT OR REPLACE INTO chat_fts(rowid, t) VALUES (?, ?)');
      this.q.ftsDel = this.db.prepare('DELETE FROM chat_fts WHERE rowid = ?');
      this.q.ftsN = this.db.prepare('SELECT COUNT(*) AS n FROM chat_fts');
      this.q.ftsFind = this.db.prepare('SELECT c.id AS id FROM chat_fts f JOIN chats c ON c.rowid = f.rowid WHERE chat_fts MATCH ? ORDER BY c.pos LIMIT ?');
      try { if (this.q.ftsN.get().n !== this.q.count.get().n) this.reindex(); } catch { this.fts = false; }
    }
    this.q.like = this.db.prepare("SELECT id FROM chats WHERE data LIKE ? ESCAPE '!' ORDER BY pos LIMIT ?");
  }
  static textOf(c) { return [String(c.title || ''), ...((c.messages || []).map((m) => (typeof m.content === 'string' ? m.content : '')))].join('\n').slice(0, 400000); }
  reindex() {
    this.db.exec('BEGIN');
    try { this.db.exec('DELETE FROM chat_fts'); for (const r of this.q.ids.all()) { let c = null; try { c = JSON.parse(r.data); } catch { /* 깨진 줄 */ } if (c) this.q.ftsPut.run(r.r, Store.textOf(c)); } this.db.exec('COMMIT'); }
    catch (e) { try { this.db.exec('ROLLBACK'); } catch { /* 이미 끝남 */ } throw e; }
  }
  // 질문 글자가 든 대화 id 목록(순서는 목록 순서). 3글자 미만은 LIKE 로.
  search(text, limit = 300) {
    const t = String(text || '').trim().toLowerCase(); if (!t) return [];
    if (this.fts && t.length >= 3) { try { return this.q.ftsFind.all('"' + t.replace(/"/g, '""') + '"', limit).map((r) => r.id); } catch { /* LIKE 로 */ } }
    return this.q.like.all('%' + t.replace(/[!%_]/g, (m) => '!' + m) + '%', limit).map((r) => r.id);
  }
  get hasData() { return this.q.count.get().n > 0 || !!this.q.getMeta.get('version'); }
  meta(k, d) { const r = this.q.getMeta.get(k); if (!r) return d; try { return JSON.parse(r.v); } catch { return d; } }
  // 렌더러가 쓰는 모양 그대로: { version: 2, chats, projects, trash }
  load() {
    if (!this.hasData && this.legacy && fs.existsSync(this.legacy)) this.importLegacy();
    const chats = this.q.all.all().map((r) => { try { return JSON.parse(r.data); } catch { return null; } }).filter(Boolean);
    return { version: 2, chats, projects: this.meta('projects', []), trash: this.meta('trash', []) };
  }
  importLegacy() {
    let raw; try { raw = JSON.parse(fs.readFileSync(this.legacy, 'utf8')); } catch { return false; }
    try { fs.copyFileSync(this.legacy, this.legacy.replace(/\.json$/, '') + '.pre-sqlite.json'); } catch { /* 한 벌 못 남겨도 원본은 그대로 있다 */ }
    const snap = Array.isArray(raw) ? { chats: raw, projects: [], trash: [] } : raw;
    this.save({ chats: Array.isArray(snap.chats) ? snap.chats : [], projects: snap.projects || [], trash: snap.trash || [] });
    return true;
  }
  save(snap) {
    const chats = (snap.chats || []).filter((c) => c && c.id != null && !c.temp);
    const have = new Map(this.q.hashes.all().map((r) => [r.id, r]));
    const keep = new Set();
    this.db.exec('BEGIN');
    try {
      chats.forEach((c, i) => {
        const id = String(c.id); keep.add(id);
        const data = JSON.stringify(c), h = hash(data), old = have.get(id);
        if (!old || old.h !== h || old.pos !== i) {
          this.q.put.run(id, i, String(c.title || ''), c.folder ? String(c.folder) : null, h, data);
          if (this.fts && (!old || old.h !== h)) this.q.ftsPut.run(this.q.rowOf.get(id).r, Store.textOf(c));
        }
      });
      for (const id of have.keys()) if (!keep.has(id)) { if (this.fts) { const r = this.q.rowOf.get(id); if (r) this.q.ftsDel.run(r.r); } this.q.del.run(id); }
      for (const k of ['projects', 'trash']) { const v = JSON.stringify(snap[k] || []); const o = this.q.getMeta.get(k); if (!o || o.v !== v) this.q.putMeta.run(k, v); }
      this.q.putMeta.run('version', '2');
      this.db.exec('COMMIT');
    } catch (e) { try { this.db.exec('ROLLBACK'); } catch { /* 이미 끝남 */ } throw e; }
    return true;
  }
  chat(id) { const r = this.q.one.get(String(id)); try { return r ? JSON.parse(r.data) : null; } catch { return null; } }
  info() { let bytes = 0; for (const x of ['', '-wal']) { try { bytes += fs.statSync(this.path + x).size; } catch { /* 없음 */ } } return { chats: this.q.count.get().n, projects: this.meta('projects', []).length, bytes, path: this.path }; }
  close() { try { this.db.close(); } catch { /* 이미 닫힘 */ } }
}

module.exports = { Store };
