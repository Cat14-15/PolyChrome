'use strict';
// 12-15 시연 영상 "내 화면" 방식: 진짜 마우스 커서와 키보드를 움직인다(Windows). 상주 PowerShell 하나에 명령을 보낸다.
const { spawn } = require('child_process');
const path = require('path');
const { setTimeout: wait } = require('timers/promises');

async function open({ toScreen, blocked = () => false, isReady = () => true, signal } = {}) {
  const ps = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(__dirname, 'osInput.ps1')], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
  let buf = '', waiters = [];
  ps.stdout.on('data', (d) => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1); const w = waiters.shift(); if (w) w(line); } });
  ps.stdin.on('error', () => {});
  const reply = (ms = 8000) => new Promise((res, rej) => { const t = setTimeout(() => rej(Error('입력 도구가 응답하지 않아요')), ms); waiters.push((l) => { clearTimeout(t); res(l); }); });
  const send = (s) => ps.stdin.write(s + '\n');
  if ((await reply(15000)) !== 'ready') throw Error('입력 도구를 시작하지 못했어요');
  const pos = async () => { send('G'); const [x, y] = (await reply()).split(' ').map(Number); return { x, y }; };
  const api = {
    // 앱 창이 맨 앞(포커스)이 아니면 진짜 입력을 보내지 않는다: 다른 창을 잘못 누르지 않게
    ready: () => { try { return !!isReady(); } catch { return false; } },
    blocked: (x, y) => { const s = toScreen(x, y); return blocked(s.x, s.y); },
    async move(x, y, ms) {
      const t = toScreen(x, y), a = await pos(), n = Math.max(8, Math.round(ms / 16));
      for (let i = 1; i <= n; i++) { signal && signal.throwIfAborted(); const p = i / n, e = p * p * (3 - 2 * p); send('M ' + Math.round(a.x + (t.x - a.x) * e) + ' ' + Math.round(a.y + (t.y - a.y) * e)); await wait(16); }
    },
    async click() { send('D'); await wait(70); send('U'); },
    async type(text, delay) { for (const ch of text) { send('T ' + ch.charCodeAt(0)); await wait(delay || 50); } },
    close() { try { send('Q'); ps.kill(); } catch { /* 이미 끝 */ } },
  };
  return api;
}
module.exports = { open };
