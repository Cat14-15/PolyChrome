'use strict';
// 12-07 폐쇄망 모드. 이 앱(메인 프로세스)에서 나가는 모든 연결을 지켜본다.
//   closed(폐쇄망, 기본): 이 컴퓨터 안(127.0.0.1·localhost·::1·파이프)만 허용하고, 바깥 연결은 시작 전에 막아 기록한다.
//   open(인터넷 허용)   : 바깥 연결을 허용하되 어디로 나갔는지 기록한다(웹 검색을 켰을 때만 실제로 나간다).
// 화면(Chromium) 쪽 요청은 main.js 가 session.webRequest 로 같은 판단(allow())을 쓴다.
// 따로 도는 프로그램(llama-server·whisper)은 이 감시 밖이다 — 둘 다 127.0.0.1 에만 묶여 있고 바깥으로 연결하지 않는다.
const net = require('net');
const dns = require('dns');
const fs = require('fs');

const MODES = ['closed', 'open'];

function isLocalHost(h) {
  if (h === undefined || h === null || h === '') return true; // Node 기본값은 localhost
  let x = String(h).trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (x.startsWith('::ffff:')) x = x.slice(7);
  if (x === 'localhost' || x.endsWith('.localhost') || x === '::1' || x === '0:0:0:0:0:0:0:1') return true;
  if (net.isIPv4(x)) return x.startsWith('127.');
  return false;
}

// URL 하나(화면 쪽 요청)가 허용되는지: 앱 파일·내장 주소·이 컴퓨터만
function isLocalUrl(raw) {
  let u; try { u = new URL(raw); } catch { return false; }
  if (['file:', 'data:', 'blob:', 'devtools:', 'chrome:', 'chrome-extension:', 'about:'].includes(u.protocol)) return true;
  if (u.protocol === 'http:' || u.protocol === 'https:' || u.protocol === 'ws:' || u.protocol === 'wss:') return isLocalHost(u.hostname);
  return false;
}

function create({ file, logFile, onChange = () => {}, now = () => Date.now() } = {}) {
  let mode = 'closed';
  try { const j = JSON.parse(fs.readFileSync(file, 'utf8')); if (MODES.includes(j.mode)) mode = j.mode; } catch { /* 처음엔 폐쇄망 */ }
  const events = []; // { t, where, target, action }
  const counts = { blocked: 0, external: 0 };
  const startedAt = now();

  function record(where, target, action) {
    counts[action === 'blocked' ? 'blocked' : 'external']++;
    const last = events[events.length - 1];
    if (last && last.target === target && last.action === action && now() - last.t < 60000) { last.n = (last.n || 1) + 1; last.t = now(); }
    else { events.push({ t: now(), where, target, action, n: 1 }); if (events.length > 200) events.shift(); }
    if (logFile) { try { fs.appendFileSync(logFile, JSON.stringify({ t: new Date(now()).toISOString(), mode, where, target, action }) + '\n'); } catch { /* 기록 실패는 무시 */ } }
    onChange(status());
  }
  // 바깥 연결 하나를 판단한다. true = 진행, false = 막음(기록됨)
  function allow(where, target, local) {
    if (local) return true;
    if (mode === 'closed') { record(where, target, 'blocked'); return false; }
    record(where, target, 'external'); return true;
  }
  function status() { return { mode, blocked: counts.blocked, external: counts.external, since: startedAt, recent: events.slice(-12).reverse() }; }
  function setMode(m) {
    if (!MODES.includes(m)) throw new Error('알 수 없는 모드: ' + m);
    mode = m; try { fs.writeFileSync(file, JSON.stringify({ mode })); } catch { /* 저장 실패해도 이번 실행엔 적용 */ }
    onChange(status()); return status();
  }

  // 메인 프로세스의 모든 TCP 연결(http·https·fetch·tls 가 다 여기를 지난다)과 이름 찾기(dns)를 가로챈다.
  let installed = false;
  function install() {
    if (installed) return; installed = true;
    const origConnect = net.Socket.prototype.connect;
    net.Socket.prototype.connect = function (...args) {
      let a = args[0]; if (Array.isArray(a)) a = a[0]; // 내부 normalize 된 [options, cb]
      let host, port, isPipe = false;
      if (a && typeof a === 'object') { if (a.path) isPipe = true; host = a.host; port = a.port; }
      else if (typeof a === 'number' || (typeof a === 'string' && /^\d+$/.test(a))) { port = a; host = typeof args[1] === 'string' ? args[1] : undefined; }
      else if (typeof a === 'string') isPipe = true;
      if (!isPipe && !allow('main', `${host || 'localhost'}:${port}`, isLocalHost(host))) {
        const err = Object.assign(new Error(`폐쇄망 모드라 바깥 연결을 막았습니다 (${host}:${port})`), { code: 'EPOLYBLOCKED' });
        process.nextTick(() => this.destroy(err));
        return this;
      }
      return origConnect.apply(this, args);
    };
    const origLookup = dns.lookup;
    dns.lookup = function (hostname, options, cb) {
      if (typeof options === 'function') { cb = options; options = {}; }
      if (!allow('main', `dns:${hostname}`, isLocalHost(hostname))) {
        const err = Object.assign(new Error(`폐쇄망 모드라 주소 찾기를 막았습니다 (${hostname})`), { code: 'EPOLYBLOCKED', hostname });
        process.nextTick(() => cb(err)); return {};
      }
      return origLookup.call(dns, hostname, options, cb);
    };
    const origP = dns.promises.lookup;
    dns.promises.lookup = function (hostname, options) {
      if (!allow('main', `dns:${hostname}`, isLocalHost(hostname))) return Promise.reject(Object.assign(new Error(`폐쇄망 모드라 주소 찾기를 막았습니다 (${hostname})`), { code: 'EPOLYBLOCKED', hostname }));
      return origP.call(dns.promises, hostname, options);
    };
  }

  return { install, allow, status, setMode, mode: () => mode, isLocalUrl, isLocalHost };
}

module.exports = { create, isLocalHost, isLocalUrl, MODES };
