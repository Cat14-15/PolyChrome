'use strict';
// 12-07 MCP(Model Context Protocol) 손님 쪽. 서버를 자식 프로세스로 띄우고 표준 입출력으로 JSON-RPC 를 한 줄씩 주고받는다.
// 하는 일: initialize -> tools/list -> tools/call. 서버가 보내는 다른 요청(sampling 등)은 "지원 안 함"으로 답한다.
const { spawn, execFile } = require('child_process');

const PROTOCOL = '2025-06-18';

// 한국어 Windows 의 cmd 오류는 CP949 라서 UTF-8 로 읽으면 깨진다: UTF-8 로 안 읽히면 CP949 로 읽는다
const decode = (b) => { try { return new TextDecoder('utf-8', { fatal: true }).decode(b); } catch { try { return new TextDecoder('euc-kr').decode(b); } catch { return String(b); } } };
// 서버가 꺼졌을 때 보여 줄 말: 명령을 못 찾은 경우는 알기 쉽게
const friendly = (code, tail) => { const last = String(tail || '').trim().split('\n').pop() || ''; return /not recognized|내부 또는 외부 명령|찾을 수 없|ENOENT|not found/i.test(last) ? '실행 명령을 찾지 못했어요(' + last.slice(0, 80) + ')' : `서버가 꺼졌습니다(코드 ${code})${last ? ': ' + last.slice(0, 160) : ''}`; };

function createClient({ name, command, args = [], env = {}, cwd, log = () => {}, timeoutMs = 30000 }) {
  let proc = null, buf = '', seq = 0, ready = null, stderrTail = '';
  const pending = new Map();
  const info = { name, tools: [], serverInfo: null, error: null };

  function send(obj) { if (proc && proc.stdin.writable) proc.stdin.write(JSON.stringify(obj) + '\n'); }
  function request(method, params, ms = timeoutMs) {
    return new Promise((resolve, reject) => {
      if (!proc || proc.exitCode !== null) return reject(new Error('서버가 꺼져 있습니다'));
      const id = ++seq; const t = setTimeout(() => { pending.delete(id); reject(new Error(`${method} 응답이 없습니다(${Math.round(ms / 1000)}초)`)); }, ms);
      pending.set(id, { resolve, reject, t }); send({ jsonrpc: '2.0', id, method, params });
    });
  }
  function onLine(line) {
    let m; try { m = JSON.parse(line); } catch { return; }
    if (m.id != null && (m.result !== undefined || m.error)) {
      const p = pending.get(m.id); if (!p) return; pending.delete(m.id); clearTimeout(p.t);
      if (m.error) p.reject(new Error(m.error.message || 'MCP 오류')); else p.resolve(m.result);
    } else if (m.id != null && m.method) {
      if (m.method === 'ping') send({ jsonrpc: '2.0', id: m.id, result: {} });
      else send({ jsonrpc: '2.0', id: m.id, error: { code: -32601, message: 'not supported by PolyChrome' } });
    }
  }
  async function start() {
    if (ready) return ready;
    ready = (async () => {
      // Windows: npx·uvx 같은 .cmd 도 돌도록 shell 로. 인자는 따옴표로 감싼다
      const q = (s) => (/[\s"&|<>^]/.test(s) ? '"' + String(s).replace(/"/g, '""') + '"' : String(s));
      proc = spawn([command, ...args].map(q).join(' '), { cwd, shell: true, windowsHide: true, env: { ...process.env, ...env }, stdio: ['pipe', 'pipe', 'pipe'] });
      log(`mcp ${name} spawn pid=${proc.pid}`);
      proc.stdout.setEncoding('utf8');
      proc.stdout.on('data', (d) => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i).trim(); buf = buf.slice(i + 1); if (l) onLine(l); } });
      proc.stderr.on('data', (d) => { stderrTail = (stderrTail + decode(d)).slice(-2000); });
      proc.on('exit', (code) => { for (const p of pending.values()) { clearTimeout(p.t); p.reject(new Error(friendly(code, stderrTail))); } pending.clear(); ready = null; });
      proc.on('error', (e) => { info.error = e.message; });
      const init = await request('initialize', { protocolVersion: PROTOCOL, capabilities: {}, clientInfo: { name: 'PolyChrome', version: '1.0' } }, 60000);
      info.serverInfo = init.serverInfo || null;
      send({ jsonrpc: '2.0', method: 'notifications/initialized' });
      const tools = []; let cursor;
      do { const r = await request('tools/list', cursor ? { cursor } : {}); (r.tools || []).forEach((t) => tools.push({ name: t.name, description: t.description || '', inputSchema: t.inputSchema || {}, readOnly: !!(t.annotations && t.annotations.readOnlyHint === true && t.annotations.destructiveHint !== true), destructive: !!(t.annotations && t.annotations.destructiveHint === true) })); cursor = r.nextCursor; } while (cursor && tools.length < 500);
      info.tools = tools; info.error = null; return info;
    })();
    try { return await ready; } catch (e) { info.error = e.message; stop(); throw e; }
  }
  // 결과는 사람이 읽을 글로(그림·자료는 종류만)
  async function call(tool, args = {}) {
    await start();
    const r = await request('tools/call', { name: tool, arguments: args || {} }, 120000);
    const text = (r.content || []).map((c) => (c.type === 'text' ? c.text : c.type === 'image' ? '[그림]' : c.type === 'resource' ? (c.resource && c.resource.text) || '[자료]' : `[${c.type}]`)).join('\n');
    return { text: text || (r.structuredContent ? JSON.stringify(r.structuredContent) : ''), isError: !!r.isError };
  }
  function stop() {
    if (proc?.stdin?.writable) {
      proc.stdin.once('error', () => {});
      proc.stdin.end();
    }
    if (proc?.pid && proc.exitCode === null) {
      const child = proc;
      const timer = setTimeout(() => {
        if (child.exitCode === null && !child.signalCode)
          execFile('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide:true, timeout:3000 }, () => {});
      }, 500);
      child.once('exit', () => clearTimeout(timer));
    }
    proc = null; ready = null;
  }
  return { info, start, call, stop, running: () => !!(proc && proc.exitCode === null) };
}

module.exports = { createClient, PROTOCOL };
