'use strict';
// 12-08 Jade 6단계: 일반 업무(파일 정리·문서 만들기·자료 팩 만들기). 원칙: 먼저 미리보기 -> 사용자가 "네" -> 실행 -> "방금 거 취소"로 되돌리기.
// - 파일은 "옮기기"만 한다(삭제·덮어쓰기 없음). 시스템·프로젝트 폴더는 거부. 이름이 겹치면 그 파일은 건드리지 않는다.
// - 새 문서는 기존 파일을 덮어쓰지 않는다(이름이 있으면 번호를 붙임). 되돌릴 때는 내용이 그대로일 때만 지운다.
// - 자료 팩은 사용자가 말한 폴더를 읽기만 해서 이 컴퓨터 안에 검색용 자료를 만든다(밖으로 안 나감).
const fs = require('fs');
const path = require('path');

const CATS = [
  ['이미지', ['jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp', 'svg', 'heic', 'tif', 'tiff']],
  ['문서', ['pdf', 'doc', 'docx', 'hwp', 'hwpx', 'txt', 'md', 'rtf', 'odt']],
  ['표·발표', ['xls', 'xlsx', 'csv', 'ppt', 'pptx']],
  ['압축', ['zip', '7z', 'rar', 'tar', 'gz']],
  ['설치 파일', ['exe', 'msi']],
  ['영상·음악', ['mp4', 'mkv', 'avi', 'mov', 'mp3', 'wav', 'flac', 'm4a']],
];
const catOf = (name) => { const e = path.extname(name).slice(1).toLowerCase(); const c = CATS.find(([, x]) => x.includes(e)); return c ? c[0] : null; };
const QUESTION = /(뭐야|뭔가|뭐예요|설명|뜻|의미|어떻게|하는\s*법|방법|왜|\?)/;
const DANGER = /^(?:[a-z]:\\?$|[a-z]:\\(?:windows|program files|program files \(x86\)|programdata|\$recycle\.bin|system volume information)(?:\\|$))/i;
const PROJECT = ['.git', 'package.json', 'ProjectSettings', 'Assets', '.sln', 'pom.xml', 'Cargo.toml'];

function resolveDir(raw, ctx) {
  const t = String(raw || '').trim().replace(/^["'“”]|["'“”]$/g, ''); const al = (ctx.dirs || {})[t.replace(/\s+/g, '')];
  const p = al || (/^[a-zA-Z]:[\\/]/.test(t) ? t : null); if (!p) return { error: `"${t}" 폴더를 찾지 못했어요. 다운로드·바탕화면·문서 또는 C:\\... 전체 경로로 말해 주세요.` };
  const r = path.resolve(p); if (DANGER.test(r)) return { error: '시스템 폴더나 드라이브 맨 위는 건드리지 않아요.' };
  let st; try { st = fs.statSync(r); } catch { return { error: `폴더가 없어요: ${r}` }; } if (!st.isDirectory()) return { error: '폴더가 아니에요: ' + r };
  return { dir: r };
}
const looksLikeProject = (dir) => { try { const n = fs.readdirSync(dir); return n.some((x) => PROJECT.includes(x) || x.endsWith('.sln')); } catch { return false; } };

// 정리 계획: { moves:[{from,to,cat}], keep: 건드리지 않는 수, conflicts }
function planTidy(dir, now = Date.now()) {
  const moves = []; let keep = 0, conflicts = 0;
  let ents; try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return { moves, keep, conflicts }; }
  for (const e of ents) {
    if (!e.isFile() || e.name.startsWith('.') || /^(desktop\.ini|thumbs\.db)$/i.test(e.name)) { if (e.isFile()) keep++; continue; }
    const cat = catOf(e.name); if (!cat) { keep++; continue; }
    let st; try { st = fs.statSync(path.join(dir, e.name)); } catch { continue; } if (now - st.mtimeMs < 10 * 60000) { keep++; continue; } // 방금 받는 중일 수 있는 파일
    const to = path.join(dir, cat, e.name); if (fs.existsSync(to)) { conflicts++; continue; }
    moves.push({ from: path.join(dir, e.name), to, cat }); if (moves.length >= 300) break;
  }
  return { moves, keep, conflicts };
}
function applyMoves(moves) {
  const done = []; for (const m of moves) { try { fs.mkdirSync(path.dirname(m.to), { recursive: true }); if (fs.existsSync(m.to) || !fs.existsSync(m.from)) continue; fs.renameSync(m.from, m.to); done.push({ from: m.from, to: m.to }); } catch { /* 이 파일은 건너뜀 */ } }
  return done;
}
const safeName = (t) => String(t).replace(/[\\/:*?"<>|\r\n]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 40) || '문서';

function handle(text, { store, now, ctx = {} }, reply) {
  const R = (i, t) => Promise.resolve(reply(i, t));
  if (ctx.wpending) {
    const p = ctx.wpending;
    if (/^(네|넵|응|예|그래|좋아|해줘|해\s*줘|진행해|ㅇㅇ)[\s.!요]*$/.test(text)) { ctx.wpending = null; return run(p); }
    if (/^(아니|아니요|아뇨|싫어|하지\s*마|안\s*해|취소|그만)[\s.!요]*$/.test(text)) { ctx.wpending = null; return R('work.cancel', '실행하지 않았어요. 아무것도 바꾸지 않았습니다.'); }
    ctx.wpending = null;
  }
  async function run(p) {
    if (p.type === 'tidy') {
      const done = applyMoves(p.moves); if (!done.length) return reply('work.tidy', '옮길 수 있는 파일이 없었어요(그 사이 바뀌었을 수 있어요).');
      store.addFileOp({ kind: 'move', label: `파일 정리: ${path.basename(p.dir) || p.dir} (${done.length}개 옮김)`, moves: done });
      return reply('work.tidy', `${done.length}개를 하위 폴더로 옮겼어요. 지운 파일은 없어요.\n마음이 바뀌면 "방금 거 취소" 또는 "정리 되돌려"라고 하세요.`);
    }
    if (p.type === 'doc') {
      fs.mkdirSync(ctx.docsDir, { recursive: true }); let f = path.join(ctx.docsDir, p.name + '.md'); for (let i = 2; fs.existsSync(f); i++) f = path.join(ctx.docsDir, `${p.name} (${i}).md`);
      fs.writeFileSync(f, p.body, { flag: 'wx' }); const st = fs.statSync(f);
      store.addFileOp({ kind: 'create', label: `문서 만들기: ${path.basename(f)}`, moves: [{ to: f, size: st.size, mtime: st.mtimeMs }] });
      return reply('work.doc', `저장했어요: ${f}\n(되돌리려면 "방금 거 취소" — 내용을 고치지 않았을 때만 지워요)`);
    }
    if (p.type === 'pack') {
      if (!ctx.makePack) return reply('work.pack', '지금은 자료 팩을 만들 수 없어요.');
      try { const r = await ctx.makePack(p.dir); return reply('work.pack', r && r.error ? '자료 팩을 만들지 못했어요: ' + r.error : `자료 팩을 만들었어요: ${(r && r.name) || path.basename(p.dir)}${r && r.docs != null ? ' (문서 ' + r.docs + '개)' : ''}. 이제 질문할 때 이 자료를 참고해요. (끄거나 지우기는 자료 창고 화면에서)`); } catch (e) { return reply('work.pack', '자료 팩을 만들지 못했어요: ' + e.message); }
    }
    return null;
  }
  const ask = (p, line) => { ctx.wpending = p; return R('work.confirm', `${line}\n이렇게 할까요? ("네" / "아니요")`); };
  let m;

  // 파일 작업 되돌리기 / 장부
  if (/^(파일\s*)?(정리|작업)\s*(되돌려|되돌리기|취소)(?:\s*해\s*줘|해줘)?[\s.!]*$/.test(text)) { const l = store.listFileOps().find((x) => !x.undone); if (!l) return R('work.undo', '되돌릴 파일 작업이 없어요.'); const r = store.undoFileOp(l.id); return R('work.undo', `되돌렸어요: ${l.label} — ${r.restored}개 복원${r.skipped.length ? '\n건너뜀: ' + r.skipped.slice(0, 5).join(', ') : ''}`); }
  if (/^(파일\s*작업|정리)\s*(기록|내역|목록)[\s.!?]*$/.test(text)) { const l = store.listFileOps().slice(0, 8); return R('work.log', l.length ? '최근 파일 작업\n' + l.map((x) => `- ${new Date(x.at).toLocaleString('ko-KR')} ${x.label}${x.undone ? ' (되돌림)' : ''}`).join('\n') : '파일 작업 기록이 없어요.'); }
  if (QUESTION.test(text)) return null;

  // 폴더 정리
  m = /^(.+?)\s*폴더\s*(?:를|을)?\s*(?:정리|청소)\s*(?:해\s*줘|해줘|해|좀)?[\s.!]*$/.exec(text);
  if (m && text.length < 120) {
    const d = resolveDir(m[1], ctx); if (d.error) return R('work.tidy', d.error);
    if (looksLikeProject(d.dir)) return R('work.tidy', '코드·프로젝트 폴더로 보여서 정리하지 않아요(파일 위치가 바뀌면 프로젝트가 깨질 수 있어요).');
    const plan = planTidy(d.dir); if (!plan.moves.length) return R('work.tidy', `정리할 파일이 없어요.${plan.keep ? ` (건드리지 않는 파일 ${plan.keep}개: 종류를 모르거나 방금 받은 파일)` : ''}`);
    const by = {}; for (const x of plan.moves) (by[x.cat] = by[x.cat] || []).push(path.basename(x.from));
    const lines = Object.entries(by).map(([c, l]) => `- ${c}/ ← ${l.length}개 (${l.slice(0, 3).join(', ')}${l.length > 3 ? ' …' : ''})`);
    return ask({ type: 'tidy', dir: d.dir, moves: plan.moves }, `${d.dir} 폴더 정리 미리보기 (파일 ${plan.moves.length}개를 종류별 하위 폴더로 옮겨요. 삭제는 없어요)\n${lines.join('\n')}\n(그대로 두는 파일 ${plan.keep}개${plan.conflicts ? ', 이름이 겹쳐 건너뛰는 파일 ' + plan.conflicts + '개' : ''})`);
  }

  // 자료 팩 만들기
  m = /^(.+?)\s*폴더\s*(?:를|을)?\s*(?:검색\s*)?(?:자료(?:로)?|자료\s*팩(?:으로)?)\s*(?:만들어|등록|추가)\s*(?:줘|줘요|해\s*줘|해줘)?[\s.!]*$/.exec(text);
  if (m) {
    const d = resolveDir(m[1], ctx); if (d.error) return R('work.pack', d.error);
    let n = 0; (function walk(p, depth) { let l; try { l = fs.readdirSync(p, { withFileTypes: true }); } catch { return; } for (const e of l) { if (e.isDirectory()) { if (depth < 6 && !/^(\.git|node_modules)$/.test(e.name)) walk(path.join(p, e.name), depth + 1); } else if (/\.(md|txt|markdown|rst|html?)$/i.test(e.name)) n++; } })(d.dir, 0);
    if (!n) return R('work.pack', '그 폴더에는 자료로 만들 글 파일(md·txt·html 등)이 없어요.');
    return ask({ type: 'pack', dir: d.dir }, `${d.dir} 폴더의 글 파일 ${n}개를 읽어서 검색용 자료 팩으로 만들어요(이 컴퓨터 안에서만, 원본은 바꾸지 않아요)`);
  }

  // 문서 만들어 저장(대화로만 쓰고 싶을 땐 "저장"·"파일로"를 말하지 않으면 그냥 대화로 답함)
  m = /^(.{2,60}?)\s*(?:에\s*대한\s*|관한\s*)?(문서|보고서|기획서|회의록|요약본|정리글)\s*(?:를|을)?\s*(?:만들어|써|작성해?)(?:서|\s*줘)?\s*(?:문서로\s*|파일로\s*)?(?:저장|파일로)\s*(?:해\s*줘|해줘|해|줘)?[\s.!]*$/.exec(text) || /^(.{2,60}?)\s*(문서|보고서|기획서|회의록)\s*(?:를|을)?\s*파일로\s*(?:만들어|써)\s*(?:줘|줘요)?[\s.!]*$/.exec(text);
  if (m && text.length < 120) {
    if (!ctx.draftDoc || !ctx.docsDir) return R('work.doc', '지금은 문서를 만들 수 없어요(시크릿 대화에서는 파일을 만들지 않아요).');
    const topic = m[1].trim(); const kind = m[2];
    return ctx.draftDoc({ topic, kind }).then((body) => {
      if (!body) return reply('work.doc', '문서를 만들지 못했어요. 잠시 뒤 다시 말씀해 주세요.');
      const name = safeName(`${topic} ${kind}`); const full = `# ${topic} ${kind}\n\n${body}\n`;
      ctx.wpending = { type: 'doc', name, body: full };
      return reply('work.confirm', `${kind} 초안 미리보기:\n\n${body.slice(0, 900)}${body.length > 900 ? '\n…(이하 생략)' : ''}\n\n"${path.join(ctx.docsDir, name + '.md')}" 로 저장할까요? (이 초안은 모델이 쓴 거라 사실 확인이 필요해요) ("네" / "아니요")`);
    }, (e) => reply('work.doc', '문서를 만들지 못했어요: ' + e.message));
  }
  return null;
}

module.exports = { handle, planTidy, applyMoves, catOf };
