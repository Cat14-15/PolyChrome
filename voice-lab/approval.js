'use strict';
// 승인 카드에 보여 줄 글을 만든다(순수 함수, 단위 테스트: approval.test.js).
//   describeApproval({ op, args, files, reason, why }) -> { title, why, detail, risky, canAlways, key }
//   title : 사람이 읽는 한 줄 설명  /  why : 에이전트가 왜 하려는지 한 줄(모델이 적은 이유가 없으면 작업 종류별 기본 문구)
//   detail: 접어서 보여 줄 원문(도구 이름·인자)  /  risky: policy.js 가 위험으로 분류  /  canAlways: '이 대화에서 항상 허용' 노출 여부
const P = require('./policy');

const q = (v) => (typeof v === 'string' ? `'${v}'` : JSON.stringify(v));

function titleOf(op, a, files) {
  a = a || {};
  if (op === 'code.apply') return `코드 수정을 적용합니다: ${(files || []).join(', ') || '(파일 없음)'}`;
  if (op === 'object.set') {
    const o = a.path || '오브젝트';
    const parts = [];
    if (a.tag != null) parts.push(`태그를 ${q(a.tag)}(으)로`);
    if (a.layer != null) parts.push(`레이어를 ${q(a.layer)}(으)로`);
    if (a.active != null) parts.push(`활성 상태를 ${a.active ? '켬' : '끔'}(으)로`);
    if (a.name != null) parts.push(`이름을 ${q(a.name)}(으)로`);
    if (a.component != null && a.property != null) parts.push(`${a.component}.${a.property} 값을 ${q(a.value)}(으)로`);
    return `${o} 오브젝트의 ${parts.length ? parts.join(', ') + ' ' : ''}바꿉니다`.replace('의 바꿉니다', ' 값을 바꿉니다');
  }
  if (op === 'plan.review') return '기능 추가 계획: ' + (a.summary || '') + ' (파일 ' + (files || []).length + '개)';
  if (op === 'package.install') return 'Unity 연결 패키지를 이 프로젝트에 설치합니다';
  if (op === 'play.run') return `게임을 ${a.seconds || 4}초 실행해 값을 관찰합니다`;
  if (op === 'settings.set') {
    if (a.what === 'layer_collision') return `물리 레이어 충돌(${a.a} ↔ ${a.b})을 ${a.collide ? '켭니다' : '끕니다'} · 프로젝트 설정 변경`;
    return `프로젝트 설정(${a.what || ''})을 바꿉니다`;
  }
  if (op === 'exec.shell') return `명령을 실행합니다: ${a.command || ''}${a.folder ? ' (' + a.folder + ')' : ''}`;
  if (op === 'mcp.call') return `연결된 도구를 씁니다: ${a.serverName || a.server || ''} · ${a.tool || ''}`;
  if (op === 'file.delete') return `파일을 휴지통으로 옮깁니다: ${(files || [a.path]).filter(Boolean).join(', ')}`;
  return `${op} 실행${a.path ? ': ' + a.path : ''}`;
}

const DEFAULT_WHY = {
  'code.apply': '검사를 통과한 수정안을 프로젝트에 적용하려 합니다.',
  'object.set': '조사 결과 씬/프리팹 값이 원인으로 보여 직접 바꾸려 합니다. (Unity에서 Ctrl+Z로 되돌릴 수 있습니다)',
  'play.run': '수정이 실제로 동작하는지 확인하려 합니다.',
  'plan.review': '새 기능을 만들기 전에 만들거나 고칠 파일 목록을 보여 드립니다. + 는 새 파일, ~ 는 수정입니다.',
  'settings.set': '프로젝트 설정이 원인으로 보여 바꾸려 합니다.',
  'package.install': 'Unity 에디터와 연결해 씬을 보고 게임을 실행해 확인하려면 필요합니다. Packages/com.polychrome.bridge 폴더가 추가되고 Packages/manifest.json 에 항목 한 줄이 들어갑니다(원본 manifest 는 .polychrome_backup 에 백업). 제거: + 메뉴 → "Unity 연결 제거".',
};

function describeApproval(req) {
  if (req?.op === 'screen.action') { const [w0, ...rest] = String(req.why || '').split('\n'); return {title:req.title,why:w0,detail:rest.join('\n'),risky:false,canAlways:false,key:req.op}; } // 12-15 첫 줄만 설명, 나머지(장면 목록 등)는 세부 내용으로. 같은 글을 두 번 보여 주지 않는다
  const r = req || {};
  const op = r.op || '';
  const risky = P.classify(op) === 'risky';
  const detail = op + (r.files && r.files.length ? '\n' + r.files.join('\n') : '') + (r.args && Object.keys(r.args).length ? '\n' + JSON.stringify(r.args, null, 2) : '');
  const why = String(r.why || '').trim() || DEFAULT_WHY[op] || (risky ? '작업에 필요하다고 판단했습니다.' : '');
  const key = op === 'mcp.call' && r.args ? `mcp.call:${r.args.server}:${r.args.tool}` : op; // MCP 는 도구마다 따로 '항상 허용'
  return { title: titleOf(op, r.args, r.files), why, detail, risky, canAlways: !risky, key };
}

module.exports = { describeApproval };
