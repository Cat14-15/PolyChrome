'use strict';
// 12-07 백업·공유 파일(.polybak). 대화 전체 백업과 대화 하나 공유가 같은 형식이다.
// 구조: 'PCB1'(4) + 종류(1: 0=잠금 없음, 1=잠금) + [잠금이면 salt16 + iv12 + tag16] + 내용(gzip 된 JSON, 잠금이면 AES-256-GCM 으로 암호화).
// 비밀번호는 scrypt 로 키를 만들고 어디에도 저장하지 않는다. 잊으면 열 수 없다.
const crypto = require('crypto');
const zlib = require('zlib');

const MAGIC = Buffer.from('PCB1');
const SCRYPT = { N: 1 << 15, r: 8, p: 1, maxmem: 96 * 1024 * 1024 };
const key = (pw, salt) => crypto.scryptSync(String(pw), salt, 32, SCRYPT);

function pack(kind, data, password) {
  const body = zlib.gzipSync(Buffer.from(JSON.stringify({ app: 'PolyChrome', kind, version: 1, createdAt: new Date().toISOString(), data }), 'utf8'));
  if (!password) return Buffer.concat([MAGIC, Buffer.from([0]), body]);
  const salt = crypto.randomBytes(16), iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key(password, salt), iv);
  const ct = Buffer.concat([c.update(body), c.final()]);
  return Buffer.concat([MAGIC, Buffer.from([1]), salt, iv, c.getAuthTag(), ct]);
}

function peek(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 6 || !buf.subarray(0, 4).equals(MAGIC)) return { ok: false, error: '이 앱의 백업 파일이 아닙니다' };
  return { ok: true, encrypted: buf[4] === 1 };
}

function unpack(buf, password) {
  const p = peek(buf); if (!p.ok) throw new Error(p.error);
  let body;
  if (!p.encrypted) body = buf.subarray(5);
  else {
    if (!password) { const e = new Error('비밀번호를 넣어 주세요'); e.code = 'PASSWORD_NEEDED'; throw e; }
    if (buf.length < 5 + 44) throw new Error('파일이 망가졌습니다');
    const salt = buf.subarray(5, 21), iv = buf.subarray(21, 33), tag = buf.subarray(33, 49), ct = buf.subarray(49);
    try { const d = crypto.createDecipheriv('aes-256-gcm', key(password, salt), iv); d.setAuthTag(tag); body = Buffer.concat([d.update(ct), d.final()]); }
    catch { const e = new Error('비밀번호가 맞지 않거나 파일이 망가졌습니다'); e.code = 'BAD_PASSWORD'; throw e; }
  }
  let obj; try { obj = JSON.parse(zlib.gunzipSync(body).toString('utf8')); } catch { throw new Error('파일이 망가졌습니다'); }
  if (!obj || obj.app !== 'PolyChrome' || !obj.data) throw new Error('이 앱의 백업 파일이 아닙니다');
  return obj;
}

// 가져온 대화를 지금 것에 합친다. 지우거나 덮어쓰지 않는다:
// 처음 보는 대화는 추가, 완전히 같으면 건너뜀, 같은 번호인데 내용이 다르면 '(가져옴)' 복사본으로 추가. 프로젝트는 경로로 합친다.
function merge(current, incoming) {
  const chats = [...current.chats], projects = [...(current.projects || [])];
  const byId = new Map(chats.map((c) => [String(c.id), c]));
  let added = 0, copies = 0, skipped = 0;
  for (const c of incoming.chats || []) {
    if (!c || c.id == null || c.temp) continue;
    const id = String(c.id), old = byId.get(id);
    if (!old) { chats.push(c); byId.set(id, c); added++; continue; }
    if (JSON.stringify(old) === JSON.stringify(c)) { skipped++; continue; }
    let n = 1, nid; do { nid = `${id}-imp${n++}`; } while (byId.has(nid));
    const copy = { ...c, id: nid, title: `${c.title || '대화'} (가져옴)`, pinned: false, parentId: undefined, forkOf: undefined };
    chats.push(copy); byId.set(nid, copy); copies++;
  }
  const paths = new Set(projects.map((p) => p.path));
  let newProjects = 0;
  for (const p of incoming.projects || []) if (p && p.path && !paths.has(p.path)) { projects.push(p); paths.add(p.path); newProjects++; }
  return { chats, projects, trash: current.trash || [], added, copies, skipped, newProjects };
}

module.exports = { pack, unpack, peek, merge };
