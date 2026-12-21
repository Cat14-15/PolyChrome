'use strict';
// Cyan tier choice + a no-compiler sanity check of C# answers. Pure functions, no Electron: unit-tested in tier.test.js.
// (이전 방식의 9B/35B 자동 선택은 폐지: pickTier 는 항상 35B. sanityCheckCsharp/shouldEscalate 는 다른 용도를 위해 남겨 둔다.)

const ERROR_RE = /(오류|에러|버그|예외|안 ?돼|안 ?됨|안 ?되|작동 ?안|고쳐|고치|수정|해결|문제가|error|exception|bug|fix|crash|fail|not working|doesn'?t work|NullReference|CS\d{4})/i;
// Unfenced C#-looking code pasted in the request.
const CODE_RE = /(\b(public|private|protected|internal)\s+(static\s+|void\s+|class\s+|int\s+|float\s+|string\s+|bool\s+)\w+|\bvoid\s+\w+\s*\(|\bclass\s+\w+\s*(:|\{)|\busing\s+(Unity|System)\w*)/;
const LONG_CHARS = 400;

// Cyan 은 항상 35B(keep35agent)다(12-04 사용자 결정: 크기 선택 칩·9B 첫 답→35B 재답변 폐지). text/effort/folder/pref 는 더 이상 쓰지 않는다.
// has35b: 35B 모델 파일이 있는지. 없으면 unavailable — 9B 로 떨어지지 않고 호출 쪽이 안내 오류를 낸다.
function pickTier({ has35b } = {}) {
  if (!has35b) return { head: 'violet', tier: '35B', reason: '35B 파일 없음', canEscalate: false, unavailable: true };
  return { head: 'violet', tier: '35B', reason: 'Cyan은 항상 35B', canEscalate: false };
}

// Fenced blocks. An opening fence without a closing one is reported as { open: true }.
function codeBlocks(answer) {
  const out = [];
  const re = /```([^\n`]*)\n?([\s\S]*?)(```|$)/g;
  let m;
  while ((m = re.exec(String(answer || '')))) {
    if (m[0] === '') break;
    out.push({ lang: m[1].trim().toLowerCase(), code: m[2], open: m[3] !== '```' });
  }
  return out;
}
const isCsLang = (l) => l === 'cs' || l === 'csharp' || l === 'c#';
const looksCs = (code) => /\b(using\s+\w|class\s+\w|void\s+\w+\s*\(|MonoBehaviour|GameObject|public\s|private\s)/.test(code);

// Drop comments, strings and char literals so only structural brackets remain.
function stripNonCode(src) {
  let out = '', i = 0;
  const n = src.length;
  while (i < n) {
    const c = src[i], d = src[i + 1];
    if (c === '/' && d === '/') { while (i < n && src[i] !== '\n') i++; continue; }
    if (c === '/' && d === '*') { const e = src.indexOf('*/', i + 2); i = e < 0 ? n : e + 2; continue; }
    const prefix = (c === '@' || c === '$') ? (src[i + 1] === '"' ? 1 : ((src[i + 1] === '@' || src[i + 1] === '$') && src[i + 2] === '"' ? 2 : 0)) : 0;
    if (c === '"' || prefix) {
      const verb = prefix > 0 && src.slice(i, i + prefix).includes('@');
      i += prefix + 1;
      while (i < n) {
        if (verb) { if (src[i] === '"' && src[i + 1] === '"') { i += 2; continue; } if (src[i] === '"') { i++; break; } }
        else { if (src[i] === '\\') { i += 2; continue; } if (src[i] === '"' || src[i] === '\n') { i++; break; } }
        i++;
      }
      continue;
    }
    if (c === "'") { i++; while (i < n && src[i] !== "'" && src[i] !== '\n') { if (src[i] === '\\') i++; i++; } i++; continue; }
    out += c; i++;
  }
  return out;
}

function bracketProblem(code) {
  const s = stripNonCode(code);
  const pairs = { ')': '(', '}': '{', ']': '[' };
  const stack = [];
  for (const ch of s) {
    if ('({['.includes(ch)) stack.push(ch);
    else if (pairs[ch]) { if (stack.pop() !== pairs[ch]) return `괄호 짝이 맞지 않음 (${ch})`; }
  }
  return stack.length ? `닫히지 않은 괄호 ${stack.length}개` : '';
}

// Quick check, no compiler. Applies only to answers containing a C# block.
// truncated: the server stopped because of max tokens (finish_reason "length").
function sanityCheckCsharp(answer, { truncated = false } = {}) {
  const blocks = codeBlocks(answer);
  const cs = blocks.filter((b) => isCsLang(b.lang) || (!b.lang && looksCs(b.code)));
  if (!cs.length) return { applies: false, ok: true, problems: [] };
  const problems = [];
  if (truncated) problems.push('최대 토큰에서 답이 잘림');
  if (cs.some((b) => b.open)) problems.push('코드 블록이 닫히지 않음');
  for (const b of cs) {
    const p = bracketProblem(b.code);
    if (p) { problems.push(p); break; }
  }
  return { applies: true, ok: problems.length === 0, problems };
}

module.exports = { pickTier, sanityCheckCsharp, codeBlocks, stripNonCode, LONG_CHARS };
