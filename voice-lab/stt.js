// 12-06 받아쓰기(음성 → 글자). whisper.cpp(CPU) + large-v3-turbo q5 를 이 컴퓨터에서만 돌린다(소리는 밖으로 나가지 않음).
// 렌더러가 16kHz 모노 WAV 를 보내면 whisper-cli 로 한 번 받아쓴다. 짧은 말은 -ac(오디오 창)를 줄여 인코더 시간을 크게 아낀다.
const { execFile } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

function findFfmpeg() {
  const cands = [];
  for (const d of String(process.env.PATH || '').split(path.delimiter)) if (d) cands.push(path.join(d, 'ffmpeg.exe'));
  if (process.env.LOCALAPPDATA) cands.push(path.join(process.env.LOCALAPPDATA, 'Microsoft', 'WinGet', 'Links', 'ffmpeg.exe'));
  for (const c of cands) { try { if (fs.existsSync(c)) return c; } catch { /* skip */ } }
  return null;
}

function create({ root, log = () => {} }) {
  const EXE = path.join(root, 'runtime_whisper', 'Release', 'whisper-cli.exe');
  const MODEL = path.join(root, 'models', 'whisper', 'ggml-large-v3-turbo-q5_0.bin');
  const PROMPT = '셀누아, 폴리크롬, Unity, Unreal, C#, 스크립트, 플레이어, 컴포넌트, 리지드바디, 프리팹, 씬.';
  const threads = Math.max(4, Math.min(8, (os.cpus() || []).length - 2));
  const CUDA_EXE = path.join(root, 'runtime_whisper_cuda', 'Release', 'whisper-cli.exe'); // 12-12 그래픽카드판(있으면 영상 소리에 먼저 씀, 실패하면 CPU판으로)
  const ready = () => fs.existsSync(EXE) && fs.existsSync(MODEL);
  // 12-12 마이크·회의 녹음도 그래픽카드판을 먼저 쓰고, 실패하면(한 번이라도) 이후로는 CPU판만 쓴다. 중단(kill)은 둘 다에 전달.
  let gpuBad = false;
  function execWhisper(args, opts, cb) {
    if (!gpuBad && fs.existsSync(CUDA_EXE)) {
      let p2 = null;
      const child = execFile(CUDA_EXE, args, { ...opts, cwd: path.dirname(CUDA_EXE) }, (err, stdout, stderr) => {
        if (err && !child.killed) { gpuBad = true; log('stt gpu failed -> cpu: ' + String(err.message).slice(0, 100)); p2 = execFile(EXE, args, opts, cb); return; }
        cb(err, stdout, stderr);
      });
      return { kill() { try { child.kill(); } catch { /* gone */ } try { if (p2) p2.kill(); } catch { /* gone */ } } };
    }
    return execFile(EXE, args, opts, cb);
  }

  // wav: 16kHz mono PCM16 버퍼. seconds 로 오디오 창 크기를 정한다(1초 = 50, 최대 1500 = 30초).
  async function transcribe(wav, { seconds = 0, lang = 'ko', signal, hint = '' } = {}) {
    if (!ready()) return { error: '받아쓰기 모델이 없습니다 (runtime_whisper, models/whisper)' };
    const buf = Buffer.from(wav);
    if (buf.length < 44 + 3200) return { text: '' }; // 0.1초 미만
    const secs = seconds || (buf.length - 44) / 32000;
    if (secs > 120) return { error: '한 번에 2분까지 받아쓸 수 있습니다' };
    const f = path.join(os.tmpdir(), `poly_stt_${process.pid}_${Date.now()}.wav`);
    fs.writeFileSync(f, buf);
    const ac = secs <= 28 ? Math.min(1500, Math.ceil(secs * 50) + 64) : 0;
    const args = ['-m', MODEL, '-l', lang, '-t', String(threads), '-nt', '-np', '-bs', '1', '-bo', '1', '-sns', '--prompt', hint ? `${PROMPT} ${String(hint).replace(/[^\w ,.]/g, '').slice(0, 240)}` : PROMPT, '-f', f];   // 12-07: 프로젝트 파일 이름을 힌트로(영어 이름을 그대로 받아쓰게)
    if (ac) args.push('-ac', String(ac));
    const t0 = Date.now();
    try {
      const out = await new Promise((resolve, reject) => {
        const p = execWhisper(args, { windowsHide: true, encoding: 'buffer', maxBuffer: 4 * 1024 * 1024, timeout: 120000 }, (err, stdout) => (err ? reject(err) : resolve(stdout)));
        if (signal) signal.addEventListener('abort', () => { try { p.kill(); } catch { /* gone */ } }, { once: true });
      });
      const text = out.toString('utf8').split(/\r?\n/).map((s) => s.trim()).filter(Boolean).join(' ')
        .replace(/\s+/g, ' ').trim();
      log(`stt ${secs.toFixed(1)}s audio -> ${Date.now() - t0}ms ac=${ac} chars=${text.length}`);
      // 알아볼 수 없는 글자(�)나 한·영·숫자가 거의 없는 결과는 지어낸 것으로 보고 버린다.
      const good = (text.match(/[가-힣A-Za-z0-9]/g) || []).length;
      if (/�/.test(text) || (text && good / text.replace(/\s/g, '').length < 0.6)) { log('stt garbage dropped'); return { text: '' }; }
      // 같은 말이 계속 되풀이되면(지금.. 지금.. 지금..) 소음에서 지어낸 것이다.
      const words = text.replace(/[.,!?…·]+/g, ' ').split(/\s+/).filter(Boolean);
      const top = Math.max(0, ...Object.values(words.reduce((m, w) => ((m[w] = (m[w] || 0) + 1), m), {})));
      if (words.length >= 4 && top / words.length >= 0.5) { log('stt repeat dropped: ' + text.slice(0, 60)); return { text: '' }; }
      // 유튜브 자막에서 배운 끝인사·구독 문구는 소음에서 자주 지어낸다(실제로 들어온 적 있음).
      if (/(다음\s*영상에서\s*만나|구독(과|\s*과)?\s*좋아요|시청해\s*주셔서|영상\s*봐\s*주셔서|끝까지\s*시청|자막\s*제공|thanks for watching)/i.test(text)) { log('stt outro dropped: ' + text.slice(0, 60)); return { text: '' }; }
      // 조용할 때 whisper 가 지어내는 흔한 문장은 버린다.
      if (/^(\(|\[)?(음악|박수|웃음|자막|시청해 주셔서 감사합니다|MBC 뉴스)/.test(text) && secs < 4) return { text: '' };
      return { text, ms: Date.now() - t0 };
    } catch (e) {
      return { error: '받아쓰기 실패: ' + String(e.message || e).slice(0, 160) };
    } finally { fs.rm(f, { force: true }, () => {}); }
  }
  // 12-08 긴 녹음 파일(회의·통화): whisper-cli 가 wav·mp3·flac·ogg 를 직접 읽는다(16kHz 아니어도 됨). 길이 제한 없이 최대 40분 기다림.
  async function transcribeFile(file, { lang = 'ko', signal } = {}) {
    if (!ready()) return { error: '받아쓰기 모델이 없습니다 (runtime_whisper, models/whisper)' };
    if (!fs.existsSync(file)) return { error: '파일이 없습니다: ' + file };
    let tmpWav = null;
    if (!/\.(wav|mp3|flac|ogg)$/i.test(file)) {
      // m4a·aac·mp4·webm 등은 ffmpeg 로 16kHz 모노 wav 로 바꿔서 받아쓴다(이 컴퓨터 안에서만)
      if (!/\.(m4a|aac|mp4|m4b|webm|opus|wma|amr|3gp|mov|mkv)$/i.test(file)) return { error: '지원하지 않는 형식이에요(wav·mp3·flac·ogg·m4a·aac·mp4·webm 가능)' };
      const ff = findFfmpeg(); if (!ff) return { error: 'm4a 같은 형식은 ffmpeg 가 있어야 읽을 수 있어요. ffmpeg 를 설치하거나 wav·mp3 로 바꿔 주세요' };
      tmpWav = path.join(os.tmpdir(), 'poly-stt-' + Date.now() + '.wav');
      try { await new Promise((res, rej) => execFile(ff, ['-y', '-i', file, '-vn', '-ac', '1', '-ar', '16000', tmpWav], { windowsHide: true, timeout: 10 * 60000 }, (e) => (e ? rej(e) : res()))); }
      catch (e) { try { fs.unlinkSync(tmpWav); } catch { /* none */ } return { error: '소리 파일을 바꾸지 못했어요: ' + String(e.message || e).slice(0, 120) }; }
      file = tmpWav;
    }
    const args = ['-m', MODEL, '-l', lang, '-t', String(threads), '-nt', '-np', '-bs', '1', '-bo', '1', '-sns', '--prompt', PROMPT, '-f', file];
    const t0 = Date.now();
    try {
      const out = await new Promise((resolve, reject) => {
        const p = execWhisper(args, { windowsHide: true, encoding: 'buffer', maxBuffer: 64 * 1024 * 1024, timeout: 40 * 60000 }, (err, stdout) => (err ? reject(err) : resolve(stdout)));
        if (signal) signal.addEventListener('abort', () => { try { p.kill(); } catch { /* gone */ } }, { once: true });
      });
      // 같은 줄이 연달아 되풀이되면(소음에서 지어낸 것) 하나만 남기고, 끝인사 같은 흔한 환각 줄은 뺀다
      const lines = out.toString('utf8').split(/\r?\n/).map((x) => x.trim()).filter(Boolean); const keep = [];
      for (const l of lines) { if (keep.length && keep[keep.length - 1] === l) continue; if (/^(\(|\[)?(음악|박수|웃음|자막)/.test(l) || /(구독(과|\s*과)?\s*좋아요|시청해\s*주셔서|자막\s*제공|thanks for watching)/i.test(l)) continue; keep.push(l); }
      const text = keep.join('\n'); log('stt file ' + path.basename(file) + ' -> ' + (Date.now() - t0) + 'ms chars=' + text.length);
      return { text, ms: Date.now() - t0 };
    } catch (e) { return { error: '받아쓰기 실패: ' + String(e.message || e).slice(0, 160) }; }
    finally { if (tmpWav) { try { fs.unlinkSync(tmpWav); } catch { /* none */ } } }
  }
  // 12-12 영상 소리: 영상 파일에서 소리만 뽑아(ffmpeg, 이 컴퓨터 안에서만) 시각 표시가 있는 글로 받아쓴다.
  // 소리 트랙이 없거나 거의 무음이면 whisper 를 돌리지 않는다(무음에서 지어내는 문장을 막기 위해).
  const hms = (t) => { const s = Math.max(0, Math.round(t)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
  const run = (exe, args, opt = {}) => new Promise((resolve) => { const p = execFile(exe, args, { windowsHide: true, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 15 * 60000, ...opt }, (err, stdout, stderr) => resolve({ err, stdout: String(stdout || ''), stderr: String(stderr || '') })); if (opt.signal) opt.signal.addEventListener('abort', () => { try { p.kill(); } catch { /* gone */ } }, { once: true }); });
  async function transcribeVideo(file, { maxSec = 600, signal } = {}) {
    if (!ready()) return { error: '받아쓰기 모델이 없습니다' };
    if (!fs.existsSync(file)) return { error: '영상 파일을 찾지 못했어요' };
    const ff = findFfmpeg(); if (!ff) return { error: 'ffmpeg 가 없어서 영상 소리는 읽지 못했어요' };
    const wav = path.join(os.tmpdir(), 'poly-vid-' + process.pid + '-' + Date.now() + '.wav');
    const t0 = Date.now();
    try {
      // 저장할 WAV와 같은 형식·구간에서 음량도 함께 측정한다.
      const filters = `aformat=sample_fmts=s16:sample_rates=16000:channel_layouts=mono,atrim=duration=${maxSec},volumedetect`;
      const ex = await run(ff, ['-y', '-i', file, '-vn', '-af', filters, '-t', String(maxSec), wav], { signal });
      if (signal?.aborted) return { error: '중단했어요' };
      if (!fs.existsSync(wav) || fs.statSync(wav).size < 3200) {
        if (/does not contain any stream|matches no streams|Output file is empty/i.test(ex.stderr) || !ex.err) { log('video audio: none'); return { noAudio: true }; }
        return { error: '영상 소리를 뽑지 못했어요: ' + String(ex.stderr || ex.err.message).split('\n').slice(-3).join(' ').slice(0, 140) };
      }
      const secs = (fs.statSync(wav).size - 44) / 32000;
      const mx = /max_volume:\s*(-?[\d.]+) dB/.exec(ex.stderr); const mean = /mean_volume:\s*(-?[\d.]+) dB/.exec(ex.stderr);
      if (mx && Number(mx[1]) < -45) { log('video audio: silent max=' + mx[1]); return { silent: true, secs }; }
      const args = ['-m', MODEL, '-l', 'auto', '-t', String(threads), '-np', '-bs', '1', '-bo', '1', '-sns', '--prompt', PROMPT, '-f', wav];
      if (secs <= 28) args.push('-ac', String(Math.min(1500, Math.ceil(secs * 50) + 64))); // 짧은 소리는 오디오 창을 줄여 훨씬 빠르게
      let w = null, via = 'cpu';
      if (fs.existsSync(CUDA_EXE)) { w = await run(CUDA_EXE, args, { timeout: 40 * 60000, signal, maxBuffer: 16 * 1024 * 1024, cwd: path.dirname(CUDA_EXE) }); via = 'gpu'; if (signal && signal.aborted) return { error: '중단했어요' }; if (w.err || !/-->/.test(w.stdout)) { log('video audio: gpu whisper failed, cpu retry: ' + String((w.err && w.err.message) || w.stderr).slice(0, 120)); w = null; via = 'cpu'; } }
      if (!w) w = await run(EXE, args, { timeout: 40 * 60000, signal, maxBuffer: 16 * 1024 * 1024 });
      if (w.err && !w.stdout) return { error: '받아쓰기 실패: ' + String(w.err.message).slice(0, 140) };
      const segs = []; let prev = '';
      for (const line of w.stdout.split(/\r?\n/)) {
        const m = /^\[(\d+):(\d+):(\d+)[.,](\d+)\s*-->\s*(\d+):(\d+):(\d+)[.,](\d+)\]\s*(.*)$/.exec(line.trim()); if (!m) continue;
        const t0s = (+m[1]) * 3600 + (+m[2]) * 60 + (+m[3]) + (+m[4]) / 1000, t1s = (+m[5]) * 3600 + (+m[6]) * 60 + (+m[7]) + (+m[8]) / 1000;
        const tx = m[9].replace(/\s+/g, ' ').trim(); if (!tx || tx === prev) continue; prev = tx;
        if (/^[\[(（].*[\])）]$/.test(tx)) continue; // [음악] (박수) 같은 소리 표시는 말이 아니다
        if (/(구독(과|\s*과)?\s*좋아요|시청해\s*주셔서|자막\s*제공|thanks for watching)/i.test(tx)) continue;
        const good = (tx.match(/[가-힣A-Za-z0-9]/g) || []).length; if (/�/.test(tx) || good / tx.replace(/\s/g, '').length < 0.6) continue;
        { const ws = tx.replace(/[.,!?…·]+/g, ' ').split(/\s+/).filter(Boolean); const top = Math.max(0, ...Object.values(ws.reduce((m, w) => ((m[w] = (m[w] || 0) + 1), m), {}))); if (ws.length >= 4 && top / ws.length >= 0.5) continue; } // 같은 말이 되풀이되면 지어낸 것
        segs.push({ t0: t0s, t1: t1s, text: tx });
      }
      log('video audio(' + via + ') ' + secs.toFixed(1) + 's -> ' + (Date.now() - t0) + 'ms segs=' + segs.length + (mean ? ' mean=' + mean[1] : ''));
      if (!segs.length) return { silent: true, secs, noSpeech: true };
      const text = segs.map((s) => '[' + hms(s.t0) + '] ' + s.text).join('\n');
      return { text, segments: segs, secs, truncated: secs >= maxSec - 1, ms: Date.now() - t0 };
    } catch (e) { return { error: '영상 소리 읽기 실패: ' + String(e.message || e).slice(0, 140) }; }
    finally { fs.rm(wav, { force: true }, () => {}); }
  }
  return { transcribe, transcribeFile, transcribeVideo, ready };
}

module.exports = { create };
