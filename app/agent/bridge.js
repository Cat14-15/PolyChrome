'use strict';
// Unity 브리지 클라이언트: 127.0.0.1 루프백 + 토큰. 포트·토큰은 프로젝트 Library/PolychromeBridge 에 브리지가 써 둔다.
// 도메인 리로드(컴파일·플레이 진입) 중에는 연결이 끊기거나 504 가 나므로 재시도한다.
const fs = require('fs');
const path = require('path');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// 12-05: POLY_BRIDGE_TIMING=파일 이면 브리지 작업마다 걸린 시간(ms)을 한 줄씩 남긴다(어디서 시간이 새는지 재기).
const TIMING = process.env.POLY_BRIDGE_TIMING;
function tlog(kind, t0, extra) { if (TIMING) try { fs.appendFileSync(TIMING, JSON.stringify({ kind, ms: Date.now() - t0, ...extra, at: new Date().toISOString() }) + '\n'); } catch { /* ignore */ } }

class Bridge {
  constructor(root, { timeoutMs = 90000 } = {}) { this.root = root; this.timeoutMs = timeoutMs; }
  _conn() {
    const d = path.join(this.root, 'Library', 'PolychromeBridge');
    const port = fs.readFileSync(path.join(d, 'port.txt'), 'utf8').trim();
    const token = fs.readFileSync(path.join(d, 'token.txt'), 'utf8').trim();
    return { url: `http://127.0.0.1:${port}/rpc`, token };
  }
  available() { try { this._conn(); return true; } catch { return false; } }

  // 한 번 호출. 실패(연결 거부/504/에디터 바쁨)는 deadline 까지 재시도한다.
  async call(tool, args = {}, { retryMs = 60000 } = {}) {
    const end = Date.now() + retryMs; let lastErr = null;
    for (;;) {
      const t0c = Date.now();
      try {
        const { url, token } = this._conn();
        const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Polychrome-Token': token }, body: JSON.stringify({ tool, args }), signal: AbortSignal.timeout(this.timeoutMs) });
        const j = await r.json().catch(() => ({ ok: false, error: 'HTTP ' + r.status }));
        if (TIMING && tool !== 'ping' && tool !== 'code.status' && tool !== 'play.status') tlog('rpc:' + tool, t0c, {});
        if (r.status === 504) throw new Error('editor busy');
        if (!j.ok) { const e = new Error(j.error || ('HTTP ' + r.status)); e.final = true; throw e; }   // 도구 오류는 재시도하지 않는다
        return j.result;
      } catch (e) {
        if (e.final) throw e;
        lastErr = e;
        if (Date.now() > end) throw new Error('bridge unreachable: ' + (lastErr && lastErr.message));
        await sleep(700);
      }
    }
  }

  async ping() { return this.call('ping', {}, { retryMs: 5000 }); }

  // 에디터가 컴파일/리로드 중이 아닐 때까지 기다린다.
  async waitIdle(maxMs = 120000) {
    const end = Date.now() + maxMs;
    for (;;) {
      try { const p = await this.call('ping', {}, { retryMs: 5000 }); if (!p.compiling) return p; } catch { /* reloading */ }
      if (Date.now() > end) throw new Error('editor did not become idle');
      await sleep(800);
    }
  }

  // 코드 적용: 파일 쓰기 -> 컴파일 대기 -> 오류 목록. files = { 'Assets/..cs': 본문 }
  async codeApply(files, { maxMs = 180000 } = {}) {
    const t0 = Date.now(); await this.waitIdle(); const t1 = Date.now();
    const job = await this.call('code.apply', { files }); const t2 = Date.now(); let polls = 0;
    const end = Date.now() + maxMs;
    for (;;) {
      await sleep(1000);
      let st; try { st = await this.call('code.status', { id: job.id }, { retryMs: 30000 }); } catch (e) { if (Date.now() > end) throw e; continue; }
      polls++;
      if (st.state === 'done') { const t3 = Date.now(); await this.waitIdle(); tlog('code.apply', t0, { idleBefore: t1 - t0, call: t2 - t1, compile: t3 - t2, idleAfter: Date.now() - t3, polls, ok: st.ok, reloaded: !!st.reloaded }); return { ok: st.ok, errors: st.errors || [], backup: st.backup, reloaded: !!st.reloaded }; }
      if (Date.now() > end) throw new Error('compile wait timed out');
    }
  }

  // 플레이 관찰: seconds 동안 돌려 값 표본/오류를 받는다. opts = { seconds, watch:[{path,component,member}], setup:[], scene }
  async playRun(opts, { maxMs = 120000 } = {}) {
    const t0 = Date.now(); await this.waitIdle(); const t1 = Date.now();
    const job = await this.call('play.run', opts); const t2 = Date.now();
    const end = Date.now() + maxMs + (opts.seconds || 5) * 1000;
    for (;;) {
      await sleep(1000);
      let st; try { st = await this.call('play.status', { id: job.id }, { retryMs: 30000 }); } catch (e) { if (Date.now() > end) throw e; continue; }
      if (st.state === 'done') { const t3 = Date.now(); await this.waitIdle(); tlog('play.run', t0, { seconds: opts.seconds || 5, idleBefore: t1 - t0, call: t2 - t1, run: t3 - t2, idleAfter: Date.now() - t3 }); return st; }
      if (Date.now() > end) throw new Error('play run timed out');
    }
  }
}

// 플레이 결과를 한두 줄 요약(UI·모델용): 값 변화와 오류
function summarizePlay(st, maxErr = 3) {
  const s = st.samples || []; const lines = [];
  if (s.length) {
    const first = s[0].values || {}, last = s[s.length - 1].values || {};
    for (const k of Object.keys(first)) lines.push(`${k}: ${JSON.stringify(first[k])} → ${JSON.stringify(last[k])}`);
    lines.unshift(`플레이 ${s[s.length - 1].t}초`);
  }
  if ((st.errors || []).length) lines.push('오류: ' + st.errors.slice(0, maxErr).join(' | '));
  else lines.push('콘솔 오류 없음');
  return lines.join('; ');
}

module.exports = { Bridge, summarizePlay };
