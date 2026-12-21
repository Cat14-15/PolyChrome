'use strict';
// 12-07 팩들의 뜻으로 찾기 벡터 만들기(CLI): node kb/mkvec.js <팩폴더> <팩id> [팩id…]   (CPU 로 돈다. 서버는 끝나면 끈다)
const path = require('path'); const fs = require('fs');
const ROOT = path.join(__dirname, '..', '..');
const { createEmbedServer } = require('./embedsrv'); const { buildVectors } = require('./embed');
const [dir, ...ids] = process.argv.slice(2);
if (!dir || !ids.length) { console.log('쓰는 법: node kb/mkvec.js <팩폴더> <팩id…>'); process.exit(1); }
const pidLog = path.join(ROOT, 'experiments', 'round43', 'pids.txt');
const note = (s) => { try { fs.appendFileSync(pidLog, `${new Date().toISOString().slice(0, 19)} ${s}\n`); } catch { /* 기록 실패는 무시 */ } };
const srv = createEmbedServer({ exe: path.join(ROOT, 'runtime', 'llama-server.exe'), model: path.join(ROOT, 'models', 'embed', 'bge-m3-Q8_0.gguf'), gpu: process.env.MKVEC_GPU === '1', log: (m) => { console.log(m); const x = /pid=(\d+)/.exec(m); if (x) note(`start embed llama-server ${x[1]} (mkvec)`); }, idleMs: 3600e3 });
(async () => {
  const url = await srv.ensure();
  for (const id of ids) {
    const f = path.join(dir, id + '.kbpack'); let last = 0; const t = Date.now();
    const r = await buildVectors(f, { url, onProgress: (x) => { if (x.done - last >= 2000 || x.done === x.total) { last = x.done; console.log(`${id} ${x.done}/${x.total} ${(x.seconds | 0)}s`); } } });
    console.log(`${id}: ${r.n}개 ${(r.seconds).toFixed(0)}초`);
  }
  srv.stop && srv.stop(); note('stop embed server (mkvec done)'); setTimeout(() => process.exit(0), 1500);
})().catch((e) => { console.error(e.message); srv.stop && srv.stop(); note('stop embed server (mkvec error)'); process.exit(1); });
