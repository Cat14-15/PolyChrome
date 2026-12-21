'use strict';
// 12-16 장면 엔진: 편집 계획의 구간을 HTML 장면(motion_stage.html)으로 만들고, 숨은 창에서 프레임을 하나씩 찍어 ffmpeg 로 묶는다.
// reels.render 와 같은 값을 돌려주므로 박자·내레이션·효과음 섞기는 그대로 쓴다. 모델은 장면 종류와 내용만 고르고, 모양과 움직임은 여기서 정한다.
const fs = require('fs'), path = require('path'), { spawn } = require('child_process');
const { pathToFileURL } = require('url');
const ve = require('./videoedit');
const LAYOUTS = ['window', 'split', 'full', 'focus', 'words', 'list', 'number'];
const THEME = { '기본': 'paper', '미니멀': 'paper', '임팩트': 'ink', '펀치': 'ink', '테크': 'tech', '귀여움': 'cute', '시네마틱': 'film', '흑백': 'mono', '레트로': 'retro' };
const NOSRC = new Set(['words', 'list', 'number']);
const OVERLAP = 0.45;
const ff1 = (args, signal) => new Promise((res, rej) => { const p = spawn(ve.findFfmpeg(), args, { windowsHide: true }); let e = ''; const ab = () => { try { p.kill(); } catch { /* 끝남 */ } }; if (signal) signal.addEventListener('abort', ab, { once: true }); p.stderr.on('data', (d) => { e = (e + d).slice(-2000); }); p.on('error', rej); p.on('close', (c) => { if (signal) signal.removeEventListener('abort', ab); c === 0 ? res(e) : rej(new Error('ffmpeg ' + c + ': ' + e.slice(-300))); }); });
// 같은 장면 종류가 이어지면 바꾼다(모델이 하나만 고집해도 단조롭지 않게)
function arrange(segs) {
  const cyc = ['window', 'focus', 'split', 'full']; let k = 0, prev = '';
  return segs.map((g) => { let l = LAYOUTS.includes(g.layout) ? g.layout : ''; if (l === 'list' && !(g.items && g.items.length > 1)) l = ''; if (l === 'number' && !Number.isFinite(Number(g.value))) l = ''; if (!l || (l === prev && !NOSRC.has(l))) { do { l = cyc[k++ % cyc.length]; } while (l === prev); } prev = l; return { ...g, layout: l }; });
}
async function render({ file, segs, tmpDir, signal, log = () => {}, onProgress, preflight, aspect = '16:9', bpm = 0, hook = '', end = null, style = '기본', fps = 30, BrowserWindow }) {
  const BW = BrowserWindow || require('electron').BrowserWindow, reels = require('./reels');
  if (!file && (bpm || segs.some(g => !NOSRC.has(g.layout) || g.voice))) throw Error('원본 영상이 필요한 장면입니다.');
  const xd = OVERLAP, srcDur = file ? (await ve.probe(file)).duration : 0; segs = bpm ? reels.snapToBeats(segs, bpm, srcDur, xd) : reels.fitVoice(segs, srcDur); segs = arrange(segs);
  const V = aspect === '9:16', W = V ? 1080 : 1920, H = V ? 1920 : 1080, beat = bpm ? 60 / bpm : 0; fs.mkdirSync(tmpDir, { recursive: true });
  const list = []; if (hook) list.push({ layout: 'words', text: hook, dur: (beat ? Math.max(2, Math.round(1.5 / beat)) * beat : 1.5) + xd, hook: true });
  segs.forEach((g) => list.push({ ...g, dur: Math.max(1.2, (g.to - g.from) / g.speed) })); if (end && (end.title || end.sub)) list.push({ layout: 'end', text: end.title || hook, sub2: end.sub, dur: 2.6 });
  const starts = [], cuts = []; let t = 0; list.forEach((g, i) => { g.t0 = t; if (i) { g.enter = list[i - 1].transition || 'fade'; cuts.push(t + xd / 2); } starts.push(t); t += g.dur - (i < list.length - 1 ? xd : 0); }); const total = t;
  let win = null, enc = null;
  try {
    for (const [i, g] of list.entries()) { // 원본 구간을 프레임 사진으로
      signal && signal.throwIfAborted(); if (NOSRC.has(g.layout) || g.layout === 'end') continue;
      const dir = path.join(tmpDir, 'f' + i), len = g.to - g.from; fs.mkdirSync(dir, { recursive: true });
      await ff1(['-y', '-ss', g.from.toFixed(3), '-i', g.src && fs.existsSync(g.src) ? g.src : file, '-t', (len + 0.1).toFixed(3), '-vf', 'fps=' + fps + ",scale='min(2560,iw)':-2:flags=lanczos", '-q:v', '2', path.join(dir, '%05d.jpg')], signal);
      const count = fs.readdirSync(dir).length; if (count) g.frames = { dir: pathToFileURL(dir).href, count, fps, len }; onProgress && onProgress(Math.round((i + 1) / list.length * 12));
    }
    win = new BW({ show: false, width: W, height: H, useContentSize: true, webPreferences: { offscreen: { deviceScaleFactor: 1 }, sandbox: true, contextIsolation: false, nodeIntegration: false, backgroundThrottling: false, partition: 'motion-render' } });
    win.setContentSize(W, H); win.webContents.setFrameRate(60); win.webContents.setAudioMuted(true);
    await win.loadFile(path.join(__dirname, 'motion_stage.html'));
    const dbg = win.webContents.debugger; dbg.attach('1.3'); await dbg.sendCommand('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: false });
    const js = async (x) => { const r = await dbg.sendCommand('Runtime.evaluate', { expression: x, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error('장면: ' + ((r.exceptionDetails.exception && r.exceptionDetails.exception.description) || r.exceptionDetails.text).slice(0, 300)); return r.result.value; };
    const clean = list.map(({ voice, ...g }) => ({ ...g, voice: !!voice })); const info = await js('setup(' + JSON.stringify({ theme: THEME[style] || 'paper', xd, scenes: clean }) + ')'); if (info.bad.length) log('motion overflow: ' + JSON.stringify(info.bad));
    if (preflight) {
      // 인코딩 전에 실제 무대에서 대표 장면만 축소 캡처한다.
      const sample = async i => {
        signal?.throwIfAborted();
        const g = list[i], end = starts[i+1] ?? total;
        await js('seek(' + (end - Math.min(.16, g.dur*.08)) + ')');
        const {data} = await dbg.sendCommand('Page.captureScreenshot', {
          format:'jpeg',quality:80,clip:{x:0,y:0,width:W,height:H,scale:512/Math.max(W,H)}
        });
        return {t0:g.t0,t1:end,url:'data:image/jpeg;base64,'+data};
      };
      const stop = await preflight(info.bad, sample);
      if (stop) return {stop};
    }
    const out = path.join(path.dirname(tmpDir), 'motion-' + Date.now() + '.mp4'); let eerr = '';
    enc = spawn(ve.findFfmpeg(), ['-y', '-f', 'image2pipe', '-framerate', String(fps), '-c:v', 'mjpeg', '-i', '-', '-c:v', 'libx264', '-preset', 'medium', '-crf', '17', '-vf', 'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-movflags', '+faststart', out], { windowsHide: true });
    enc.stderr.on('data', (d) => { eerr = (eerr + d).slice(-1500); }); enc.stdin.on('error', () => {}); const closed = new Promise((res) => enc.on('close', res));
    const N = Math.round(total * fps);
    for (let i = 0; i < N; i++) {
      signal && signal.throwIfAborted(); await js('seek(' + (i / fps).toFixed(5) + ')');
      const s = await dbg.sendCommand('Page.captureScreenshot', { format: 'jpeg', quality: 96, optimizeForSpeed: true }); if (!enc.stdin.write(Buffer.from(s.data, 'base64'))) await Promise.race([new Promise((r) => enc.stdin.once('drain', r)), closed]);
      if (onProgress && i % 15 === 0) onProgress(12 + Math.round(i / N * 88));
    }
    enc.stdin.end(); const code = await closed; enc = null; if (code !== 0) throw new Error('영상 묶기 실패: ' + eerr.slice(-300));
    const off = hook ? 1 : 0; return { file: out, seconds: total, segs: segs.length, cuts, starts: starts.slice(off), planned: list.slice(off), engine: 'motion', overflow: info.bad.length };
  } finally { if (enc) { try { enc.kill(); } catch { /* 끝남 */ } } try { win && !win.isDestroyed() && win.destroy(); } catch { /* 닫힘 */ } fs.rm(tmpDir, { recursive: true, force: true }, () => {}); }
}
// 완성본 검수: 검은 화면·오래 멈춘 화면·긴 무음·너무 작거나 큰 소리를 잰다
async function inspect(file) {
  const i = await ve.probe(file); const a = ['-hide_banner', '-i', file, '-vf', 'blackdetect=d=0.4:pix_th=0.06,freezedetect=n=0.0008:d=2.2']; const hasA = i.hasAudio !== false;
  let e = ''; await new Promise((res) => { const p = spawn(ve.findFfmpeg(), [...a, ...(hasA ? ['-af', 'silencedetect=n=-50dB:d=1.5,ebur128=peak=true'] : []), '-f', 'null', '-'], { windowsHide: true }); p.stderr.on('data', (d) => { e += d; if (e.length > 4e6) e = e.slice(-2e6); }); p.on('error', res); p.on('close', res); });
  const all = (r) => [...e.matchAll(r)].map((m) => Number(m[1])); const L = /Integrated loudness:\s*\n\s*I:\s*(-?[\d.]+) LUFS/.exec(e);
  return { black: all(/black_duration:([\d.]+)/g), freeze: all(/freeze_duration: ([\d.]+)/g), silence: all(/silence_duration: ([\d.]+)/g), lufs: L ? Number(L[1]) : null };
}
module.exports = { render, arrange, inspect, LAYOUTS, THEME, OVERLAP };
