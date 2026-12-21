'use strict';
// 12-12 이미지 만들기: stable-diffusion.cpp(sd-cli) 로 FLUX.1 schnell(양자화 GGUF)을 이 컴퓨터에서 돌린다. 인터넷이 필요 없다(폐쇄망 가능).
// 8GB 그래픽카드에서는 35B(llama-server)와 같이 못 올라가므로, 부르는 쪽(main.js)이 그림을 만드는 동안만 35B 를 내린다.
const fs = require('fs');
const path = require('path');
const { spawn, execFile } = require('child_process');

const FILES = {
  unet: 'flux1-schnell-q4_k.gguf',
  vae: 'ae.safetensors',
  clip: 'clip_l.safetensors',
  t5: 't5xxl_fp8_e4m3fn.safetensors',
};

function findExe(dir) {
  const want = /^(sd-cli|sd)\.exe$/i;
  const walk = (d, depth) => {
    let ents = []; try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch { return null; }
    for (const e of ents) if (e.isFile() && want.test(e.name)) return path.join(d, e.name);
    if (depth > 0) for (const e of ents) if (e.isDirectory()) { const r = walk(path.join(d, e.name), depth - 1); if (r) return r; }
    return null;
  };
  return walk(dir, 2);
}

function create({ root, log = () => {}, getOutDir } = {}) {
  const mdir = path.join(root, 'models', 'flux');
  const rdir = path.join(root, 'runtime_sd');
  const legacyOut = path.join(root, 'generated');
  const outDirNow = () => (typeof getOutDir === 'function' ? getOutDir() : legacyOut);
  const exe = () => findExe(rdir);
  const missing = () => {
    const m = []; if (!exe()) m.push('runtime_sd(sd-cli.exe)');
    for (const [k, f] of Object.entries(FILES)) if (!fs.existsSync(path.join(mdir, f))) m.push(f);
    return m;
  };
  const ready = () => missing().length === 0;
  const KONTEXT = 'flux1-kontext-dev-Q4_K_S.gguf'; // 12-12 그림 편집 전용(요청한 부분만 바꾸고 나머지는 유지)
  const hasKontext = () => { try { return fs.statSync(path.join(mdir, KONTEXT)).size > 6.7e9; } catch { return false; } };

  // 한 장 만들기. signal 로 멈추면 프로세스를 끝낸다. 결과: { file, ms, seed, size }
  function generate({ prompt, width = 768, height = 768, steps = 4, seed, signal, onLog, onProgress, init, strength, ref } = {}) {
    return new Promise((resolve, reject) => {
      const miss = missing(); if (miss.length) return reject(new Error('이미지 만들기 부품이 없습니다: ' + miss.join(', ')));
      if (!String(prompt || '').trim()) return reject(new Error('그릴 내용이 비어 있습니다'));
      if (signal && signal.aborted) { const e = new Error('aborted'); e.name = 'AbortError'; return reject(e); }
      const outDir = outDirNow(); try { fs.mkdirSync(outDir, { recursive: true }); } catch { /* ignore */ }
      const sd = seed != null ? Number(seed) : Math.floor(Math.random() * 2147483647);
      const out = path.join(outDir, 'img-' + new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19) + '-' + sd + '.png');
      const prevFile = path.join(outDir, '.preview-' + sd + '.png');
      const useK = !!ref && hasKontext();
      const args = ['--diffusion-model', path.join(mdir, useK ? KONTEXT : FILES.unet), '--vae', path.join(mdir, FILES.vae), '--clip_l', path.join(mdir, FILES.clip), '--t5xxl', path.join(mdir, FILES.t5),
        '-p', String(prompt), '--cfg-scale', '1.0', '--sampling-method', 'euler', '--steps', String(steps), '-W', String(width), '-H', String(height), '-s', String(sd),
        ...(useK ? ['-r', String(ref), '--guidance', '2.5'] : []), ...(init ? ['-i', String(init), '--strength', String(strength || 0.65)] : []), '--clip-on-cpu', '--vae-tiling', '--diffusion-fa', '--preview', 'proj', '--preview-path', prevFile, '--preview-interval', '1', '-o', out];
      const exePath = exe();
      const t0 = Date.now(); let tail = '';
      const proc = spawn(exePath, args, { cwd: path.dirname(exePath), windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
      // 진행 상황: sd-cli 가 찍는 막대(읽기 ###, 그리기 ===)와 단계 줄을 읽어 0~100 으로 바꾼다. 글 이해(T5, CPU)는 줄이 없어서 시간으로 천천히 올린다.
      let phase = 'load', loadDone = 0, frac = 0, step = 0, encT = 0, lastEmit = 0, prevM = 0, preview = null, buf = '';
      const calc = () => {
        if (phase === 'load') return { pct: 2 + 10 * Math.min(1, (loadDone + frac) / 2), label: '그림 모델 읽는 중' };
        if (phase === 'encode') return { pct: 12 + 40 * Math.min(0.95, (Date.now() - encT) / 40000), label: '그릴 내용을 이해하는 중' };
        if (phase === 'sample') return { pct: 52 + 38 * (step / steps), label: '그리는 중 ' + step + '/' + steps };
        if (phase === 'vae') return { pct: 90 + 9 * frac, label: '마무리하는 중' };
        return { pct: 99, label: '저장하는 중' };
      };
      const emit = (force) => {
        if (!onProgress) return; const n = Date.now(); if (!force && n - lastEmit < 400) return; lastEmit = n;
        if (phase === 'sample') { try { const st = fs.statSync(prevFile); if (st.mtimeMs !== prevM && st.size > 100) { prevM = st.mtimeMs; preview = 'data:image/png;base64,' + fs.readFileSync(prevFile).toString('base64'); } } catch { /* 아직 없음 */ } }
        const c = calc(); try { onProgress({ ...c, pct: Math.min(99, Math.round(c.pct)), step, steps, phase, preview, elapsed: n - t0 }); } catch { /* 표시 실패는 무시 */ }
      };
      const tick = setInterval(() => emit(false), 500);
      const parse = (line) => {
        let m;
        if (/loading tensors completed/.test(line)) { loadDone++; frac = 0; if (loadDone >= 2 && phase === 'load') { phase = 'encode'; encT = Date.now(); } emit(true); return; }
        if (/encode_prompt completed/.test(line)) { phase = 'sample'; step = 0; emit(true); return; }
        if (/sample completed/.test(line)) { phase = 'vae'; frac = 0; step = steps; emit(true); return; }
        if (/vae_decode completed|save result image/.test(line)) { phase = 'save'; emit(true); return; }
        if ((m = /\|([#=>\s]*)\|\s*(\d+)\/(\d+)/.exec(line))) {
          const k = +m[2], n = +m[3] || 1;
          if (phase === 'load' && m[1].includes('#')) frac = k / n;
          else if (phase === 'sample') { step = Math.min(steps, k); }
          else if (phase === 'vae') frac = k / n;
          emit(phase === 'sample' && k !== step ? true : false); if (phase === 'sample') emit(true);
        }
      };
      const keep = (b) => { const s = b.toString('utf8'); tail = (tail + s).slice(-4000); if (onLog) onLog(s); buf += s; const parts = buf.split(/[\r\n]+/); buf = parts.pop(); for (const p of parts) parse(p.replace(/\x1b\[[0-9;]*[A-Za-z]/g, '')); };
      proc.stdout.on('data', keep); proc.stderr.on('data', keep);
      const killIt = () => { try { execFile('taskkill', ['/pid', String(proc.pid), '/T', '/F'], { windowsHide: true }, () => {}); } catch { /* ignore */ } };
      const onAbort = () => { clearInterval(tick); fs.rm(prevFile, { force: true }, () => {}); killIt(); const e = new Error('aborted'); e.name = 'AbortError'; reject(e); };
      if (signal) signal.addEventListener('abort', onAbort, { once: true });
      const timer = setTimeout(() => { killIt(); reject(new Error('그림 만들기가 너무 오래 걸려 멈췄습니다')); }, 15 * 60 * 1000);
      proc.on('error', (e) => { clearTimeout(timer); clearInterval(tick); reject(e); });
      proc.on('exit', (code) => {
        clearTimeout(timer); clearInterval(tick); fs.rm(prevFile, { force: true }, () => {}); if (signal) signal.removeEventListener('abort', onAbort);
        if (code === 0 && fs.existsSync(out)) { log(`imagegen ok ${Date.now() - t0}ms ${path.basename(out)}`); return resolve({ file: out, ms: Date.now() - t0, seed: sd, size: [width, height] }); }
        log('imagegen failed code=' + code + ' ' + tail.slice(-600).replace(/\s+/g, ' '));
        reject(new Error('그림을 만들지 못했습니다 (코드 ' + code + '). ' + (/out of memory|cudaMalloc|OOM/i.test(tail) ? '그래픽 메모리가 모자랍니다.' : tail.split(/\r?\n/).filter(Boolean).slice(-2).join(' ').slice(0, 200))));
      });
    });
  }
  return { ready, missing, hasKontext, generate, get outDir() { return outDirNow(); }, FILES };
}

module.exports = { create, FILES };
