'use strict';
// 12-07 뜻으로 찾기용 작은 서버(bge-m3, 약 0.6GB). 필요할 때만 띄우고, 한동안 안 쓰면 끈다.
// 그래픽카드는 큰 모델(35B)이 쓰므로 기본은 CPU(-ngl 0). 질문 하나 임베딩은 CPU 로도 금방이다.
const fs = require('fs');
const { spawn, execFile } = require('child_process');
const E = require('./embed');

function createEmbedServer({ exe, model, port = 18993, log = () => {}, idleMs = 10 * 60 * 1000, gpu = false }) {
  let proc = null, starting = null, idleT = null;
  const url = `http://127.0.0.1:${port}`;
  const available = () => fs.existsSync(exe) && fs.existsSync(model);
  const alive = () => proc && proc.exitCode === null;
  const touch = () => { clearTimeout(idleT); idleT = setTimeout(() => { log('embed server idle -> stop'); stop(); }, idleMs); };
  async function healthy() { try { const r = await fetch(url + '/health'); return r.ok; } catch { return false; } }
  async function ensure() {
    if (!available()) throw new Error('뜻으로 찾기 모델이 없습니다');
    if (alive() && !starting) { touch(); return url; }
    if (starting) return starting;
    starting = (async () => {
      // 다른 곳에서 이미 같은 자리에 떠 있으면(시험용 등) 그대로 쓴다
      if (await healthy()) { touch(); return url; }
      const args = ['-m', model, '--embedding', '--pooling', 'cls', '-c', '8192', '-b', '2048', '-ub', '2048', '--port', String(port), '--host', '127.0.0.1', '-ngl', gpu ? '99' : '0'];
      proc = spawn(exe, args, { stdio: 'ignore', windowsHide: true });
      log(`embed server spawn pid=${proc.pid} ${gpu ? 'gpu' : 'cpu'}`);
      const until = Date.now() + 90000;
      while (Date.now() < until) {
        if (proc.exitCode !== null) { proc = null; throw new Error('뜻으로 찾기 서버가 꺼졌습니다'); }
        if (await healthy()) { touch(); return url; }
        await new Promise((r) => setTimeout(r, 300));
      }
      stop(); throw new Error('뜻으로 찾기 서버가 늦게 켜집니다');
    })();
    try { return await starting; } finally { starting = null; }
  }
  // 질문 하나 -> 벡터. 실패하면 null(그냥 낱말로만 찾는다)
  async function query(text, timeoutMs = 8000) {
    try { const u = await ensure(); const [v] = await E.embed([String(text).slice(0, 2000)], { url: u, timeoutMs }); touch(); return v; }
    catch (e) { log(`embed query failed: ${e.message}`); return null; }
  }
  function stop() { clearTimeout(idleT); if (proc && proc.exitCode === null) { const pid = proc.pid; execFile('taskkill', ['/pid', String(pid), '/T', '/F'], { windowsHide: true }, () => {}); log(`embed server stop pid=${pid}`); } proc = null; }
  return { url, available, ensure, query, stop, running: () => !!alive() };
}

module.exports = { createEmbedServer };
