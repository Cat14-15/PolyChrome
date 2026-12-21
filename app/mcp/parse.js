'use strict';
// 12-15 MCP 서버 추가 입력 해석. 사용자가 붙여 넣는 것은 제각각이다: 설정 JSON({"mcpServers":{...}}), 주소(https://...), 실행 명령(npx -y ...).
// 뜻을 가르는 것이 아니라 "모양"을 읽는 구조 분석이다. 어느 쪽도 못 읽으면 error.
const splitCmd = (s) => { const out = []; String(s).replace(/"([^"]*)"|'([^']*)'|(\S+)/g, (_m, a, b, c) => { out.push(a != null ? a : b != null ? b : c); return ''; }); return out; };
const nameFromUrl = (u) => { try { const h = new URL(u).hostname.replace(/^(www|mcp|api)\./, ''); return h.split('.')[0] || 'server'; } catch { return 'server'; } };
const isUrl = (s) => /^https?:\/\/\S+$/i.test(String(s).trim());

// npx -y mcp-remote <주소> 는 주소만 있으면 되는 원격 서버라서, 앱이 직접(로그인 포함) 연결한다
function fromCommand(command, args, name, env, extra = {}) {
  const a = (args || []).map(String);
  const i = a.findIndex((x) => /^mcp-remote(@.*)?$/.test(x));
  if (/^(npx|npx\.cmd|pnpx|bunx)$/i.test(String(command)) && i >= 0) { const u = a.slice(i + 1).find(isUrl); if (u) return { name: name || nameFromUrl(u), url: u, ...extra }; }
  return { name: name || String(command), command: String(command), args: a, env: env || {}, ...extra };
}
function entry(name, e) {
  if (!e || typeof e !== 'object') return null;
  const url = e.url || e.serverUrl || e.httpUrl;
  if (url && isUrl(url)) return { name, url: String(url), ...(e.headers && typeof e.headers === 'object' ? { headers: e.headers } : {}) };
  if (e.command) return fromCommand(e.command, Array.isArray(e.args) ? e.args : splitCmd(e.args || ''), name, e.env && typeof e.env === 'object' ? e.env : {});
  return null;
}
// 따옴표가 빠져 망가진 설정(예전 입력 칸이 따옴표를 지웠다)도 최대한 되살린다
function lenient(text) {
  const t = String(text);
  const cmd = /command\s*:\s*"?([^\s",}]+)"?/.exec(t), args = /args\s*:\s*\[([^\]]*)\]/.exec(t), nm = /(?:mcpServers|servers)\s*:\s*\{\s*"?([\w가-힣.-]+)"?\s*:/.exec(t);
  if (!cmd) return null;
  const a = args ? args[1].split(/[,\s]+/).map((x) => x.trim().replace(/^["']|["']$/g, '')).filter(Boolean) : [];
  return fromCommand(cmd[1], a, nm ? nm[1] : null, {});
}
function parseInput(input) {
  const text = String(input || '').trim();
  if (!text) return { error: '추가할 서버 정보를 적어 주세요' };
  if (isUrl(text)) return { servers: [{ name: nameFromUrl(text), url: text }] };
  if (/^[{\["]/.test(text) || /"?mcpServers"?\s*:/.test(text)) {
    let j = null;
    for (const cand of [text, '{' + text + '}']) { try { j = JSON.parse(cand); break; } catch { /* 다음 */ } }
    if (!j) { try { j = JSON.parse(text.replace(/,\s*([}\]])/g, '$1')); } catch { /* 아래 */ } }
    if (j) {
      const root = j.mcpServers || j.servers || j.mcp || j, out = [];
      if (Array.isArray(root)) for (const e of root) { const s = entry(e && e.name, e); if (s) out.push(s); }
      else if (root && (root.command || root.url)) { const s = entry(root.name, root); if (s) out.push(s); }
      else if (root && typeof root === 'object') for (const [n, e] of Object.entries(root)) { const s = entry(n, e); if (s) out.push(s); }
      if (out.length) return { servers: out.map((s) => ({ ...s, name: String(s.name || '').trim() || (s.url ? nameFromUrl(s.url) : s.command) })) };
    }
    const s = lenient(text); if (s) return { servers: [s] };
    return { error: '설정을 읽지 못했어요. {"mcpServers":{"이름":{"command":"npx","args":[...]}}} 모양이나 서버 주소(https://...)를 붙여 넣어 주세요' };
  }
  const parts = splitCmd(text); if (!parts.length) return { error: '실행할 명령을 적어 주세요' };
  return { servers: [fromCommand(parts[0], parts.slice(1), null, {})] };
}
module.exports = { parseInput, splitCmd, nameFromUrl, isUrl };
