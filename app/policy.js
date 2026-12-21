'use strict';
// 모든 헤드 공통 권한 정책. 작업을 세 종류로 나눠 모드별로 판단한다.
//   read       : 읽기(파일, 웹 검색·페이지 읽기, Unity 씬 보기, 콘솔) — 항상 허용
//   reversible : 되돌릴 수 있는 쓰기(백업된 코드 수정, Undo 되는 Unity 값 변경, 플레이 실행)
//   risky      : 되돌릴 수 없거나 밖으로 나가는 것(삭제, 다운로드·패키지 설치, manifest·ProjectSettings 변경,
//                외부 프로그램·명령 실행, 업로드·전송·게시)
// 모드: ask(승인 요청, 기본) / delegate(나 대신 승인) / all(모두 승인)
// 모드와 무관한 금지: 프로젝트 폴더 밖 쓰기, 검사 실패 코드의 자동 적용. 삭제는 휴지통(복구 가능)으로만.
const path = require('path');

const MODES = ['ask', 'delegate', 'all'];
const DEFAULT_MODE = 'ask';
const normMode = (m) => (MODES.includes(m) ? m : DEFAULT_MODE);

const READ_OPS = ['file.read', 'code.search', 'code.read', 'unity.doc', 'web.search', 'web.read', 'scene.tree', 'object.inspect', 'console.read', 'settings.get'];
const REVERSIBLE_OPS = ['code.apply', 'file.write', 'object.set', 'play.run', 'play.watch', 'test.run'];
const RISKY_OPS = ['file.delete', 'web.download', 'package.install', 'manifest.write', 'projectsettings.write', 'settings.set',
  'exec.shell', 'exec.program', 'exec.script', 'net.upload', 'net.post', 'message.send'];
const KIND = {};
for (const o of READ_OPS) KIND[o] = 'read';
for (const o of REVERSIBLE_OPS) KIND[o] = 'reversible';
for (const o of RISKY_OPS) KIND[o] = 'risky';
// 모르는 작업은 위험으로 본다(새 도구가 정책을 우회하지 못하게).
const classify = (op) => KIND[op] || 'risky';

const inside = (root, p) => {
  if (!root) return false;
  const r = path.resolve(root), t = path.resolve(root, p);
  return t === r || t.startsWith(r + path.sep);
};

// 공통 쓰기 안전선(코드 파일). Assets/ 아래만, 삭제(null) 금지.
function checkSafe(changed, { project = false } = {}) { // project: 웹·일반 폴더(폴더 안 어디든, 비밀 파일·node_modules·.git 제외)
  const names = Object.keys(changed || {});
  if (!names.length) return { ok: false, reason: '바꿀 파일이 없습니다.' };
  for (const rel of names) {
    const norm = path.posix.normalize(String(rel).split(path.sep).join('/'));
    if (norm.startsWith('..') || path.posix.isAbsolute(norm) || /^[a-zA-Z]:/.test(norm)) return { ok: false, reason: '폴더 밖에는 쓸 수 없습니다: ' + rel };
    if (!project && !norm.startsWith('Assets/')) return { ok: false, reason: 'Assets/ 밖에는 쓸 수 없습니다: ' + rel };
    if (project && (/(^|\/)(\.env(\.[^/]*)?|.*\.(pem|key|pfx|p12))$/i.test(norm) && !/\.example$/.test(norm) || /(^|\/)(node_modules|\.git)(\/|$)/.test(norm))) return { ok: false, reason: '쓸 수 없는 파일입니다: ' + rel };
    if (typeof changed[rel] !== 'string') return { ok: false, reason: '삭제는 허용되지 않습니다: ' + rel };
  }
  return { ok: true };
}

/**
 * decide(mode, { op, root?, paths?, verdict? }) -> { action: 'allow'|'ask'|'deny', kind, reason, trash? }
 *  - paths 가 있으면 root 안에 있어야 한다(밖이면 어떤 모드에서도 deny).
 *  - op 가 code.apply 이고 verdict 가 pass 가 아니면 자동 실행하지 않고 항상 묻는다(모드 무관).
 */
function decide(mode, { op, root, paths, verdict } = {}) {
  mode = normMode(mode); const kind = classify(op);
  if (paths && paths.length && kind !== 'read') {
    if (!root) return { action: 'deny', kind, reason: '프로젝트 폴더가 선택되지 않았습니다.' };
    const out = paths.find((p) => !inside(root, p));
    if (out) return { action: 'deny', kind, reason: '프로젝트 폴더 밖에는 쓸 수 없습니다: ' + out };
  }
  if (kind === 'read') return { action: 'allow', kind, reason: '읽기' };
  if (op === 'code.apply' && verdict !== 'pass') return { action: 'ask', kind, reason: '검사를 통과하지 못한 코드는 자동으로 적용하지 않습니다.' };
  const extra = op === 'file.delete' ? { trash: true } : {};   // 삭제는 휴지통으로
  if (mode === 'all') return { action: 'allow', kind, reason: '모두 승인', ...extra };
  if (mode === 'delegate' && kind === 'reversible') return { action: 'allow', kind, reason: '되돌릴 수 있는 작업', ...extra };
  return { action: 'ask', kind, reason: mode === 'ask' ? '승인 요청 모드' : '되돌릴 수 없거나 밖으로 나가는 작업', ...extra };
}

// 코드 패치 적용(Assets/ 검사 포함).
function decideWrite(mode, { changed, verdict, root, project = false }) {
  const safe = checkSafe(changed, { project });
  if (!safe.ok) return { action: 'deny', reason: safe.reason };
  const d = decide(mode, { op: 'code.apply', root, paths: root ? Object.keys(changed) : undefined, verdict });
  return { action: d.action, reason: d.reason };
}
// 사용자가 미리보기에서 직접 "적용"을 누른 경우: 안전선만 확인한다.
const decideManualApply = (changed, opt) => checkSafe(changed, opt);
// Unity 브리지 도구 판단.
const decideUnity = (mode, op) => decide(mode, { op });

const DESCRIPTIONS = {
  ask: ['승인 요청', '모든 쓰기와 조작을 미리 보여 주고 승인해야 실행합니다. 읽기는 묻지 않습니다.'],
  delegate: ['나 대신 승인', '삭제·다운로드·외부 실행 같은 위험한 작업만 물어봅니다.'],
  all: ['모두 승인', '위험한 작업도 묻지 않습니다. 프로젝트 폴더 밖 쓰기와 검사 실패 코드 자동 적용은 계속 막습니다.'],
};

module.exports = { MODES, DEFAULT_MODE, normMode, classify, decide, decideWrite, decideManualApply, decideUnity, checkSafe, DESCRIPTIONS, READ_OPS, REVERSIBLE_OPS, RISKY_OPS };
