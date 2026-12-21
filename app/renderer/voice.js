// 12-06 녹음 도구(받아쓰기·음성 대화 공용). 마이크 → 16kHz 모노 WAV. 소리 크기(level)도 알려 준다.
// 12-09 사람 목소리만 통과(디스코드식 노이즈 게이트): 말소리 대역(250~3400Hz) 세기가 바닥 소음보다 확실히 크고, 소리 에너지가 그 대역에 모여 있을 때만 "말"로 본다.
//   - 선풍기·에어컨 같은 일정한 소음은 바닥으로 학습해서 무시, 키보드·박수 같은 짧은 소리는 0.22초 이상 이어져야 말로 침.
//   - 말이 아닌 구간은 녹음 파일에서도 무음으로 만든다(받아쓰기가 없는 말을 지어내는 일을 줄임). 말머리가 잘리지 않게 0.12초 앞서 열고, 말 끝은 0.35초 더 열어 둔다.
//   한계: TV·음악·옆 사람 말소리는 사람 목소리라서 구분하지 못한다.
(() => {
  'use strict';
  function toWav(f32, rate) {
    const n = f32.length; const buf = new ArrayBuffer(44 + n * 2); const v = new DataView(buf);
    const w = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
    w(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); w(8, 'WAVE'); w(12, 'fmt '); v.setUint32(16, 16, true);
    v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true);
    v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, 'data'); v.setUint32(40, n * 2, true);
    for (let i = 0; i < n; i++) { const x = Math.max(-1, Math.min(1, f32[i])); v.setInt16(44 + i * 2, x < 0 ? x * 0x8000 : x * 0x7fff, true); }
    return buf;
  }

  // 말소리가 있는 시간(초): 20ms 조각마다 소리 세기를 재고, 조용한 바닥보다 확실히 큰 조각만 센다.
  function voicedSeconds(pcm, rate) {
    const n = Math.floor(rate * 0.02), rms = [];
    for (let i = 0; i + n <= pcm.length; i += n) { let s = 0; for (let j = i; j < i + n; j++) s += pcm[j] * pcm[j]; rms.push(Math.sqrt(s / n)); }
    if (!rms.length) return 0;
    const sorted = [...rms].sort((a, b) => a - b), floor = sorted[Math.floor(sorted.length * 0.2)];
    const th = Math.max(0.015, floor * 3);
    return rms.filter((x) => x > th).length * 0.02;
  }

  // 말 감지기(프레임마다 spectrum 을 넣으면 { speech, snr, voice } 를 돌려준다). 마이크 없이도 시험할 수 있게 따로 둔다.
  // freq: Uint8 이 아니라 dB(Float32) 스펙트럼, rate: 샘플레이트, 처음 0.4초는 바닥 소음을 재는 시간
  function createVad(rate, bins, opts) {
    const o = Object.assign({ on: 2.6, off: 1.6, minVoiceRatio: 0.3, hang: 0.3 }, opts || {});
    const hz = rate / 2 / bins; const b = (f) => Math.max(1, Math.round(f / hz));
    const lo = b(250), hi = b(3400), rumble = b(130), top = b(5200), cap = Math.min(bins - 1, b(8000));
    let floor = null, calT = 0, calArr = [], calN = 0, speech = false, raw = false, hold = 0, run = 0;
    return function feed(db, dt) {
      let vE = 0, tE = 0, lowE = 0, hiE = 0;
      for (let i = 1; i <= cap; i++) { const p = Math.pow(10, db[i] / 10); tE += p; if (i >= lo && i <= hi) vE += p; if (i < rumble) lowE += p; if (i >= top) hiE += p; }
      const nv = Math.max(1, hi - lo + 1); const band = vE / nv;
      if (floor == null) { calT += dt; calArr.push(band); if (calT < 0.5) return { speech: false, snr: 1, voice: 0, calibrating: true }; calArr.sort((a, b) => a - b); floor = Math.max(1e-12, calArr[Math.floor(calArr.length * 0.25)]); }   // 처음 말이 섞여도 조용한 쪽 25% 로 바닥을 잡는다
      const snr = band / floor;
      const ratio = tE > 0 ? vE / tE : 0;                      // 말소리 대역에 에너지가 모여 있나(웅웅 저음·치지직 고음 소음은 낮음)
      const shape = ratio >= o.minVoiceRatio && lowE < vE * 2 && hiE < vE * 1.2;
      raw = shape && (raw ? snr > o.off : snr > o.on);
      // 음절 사이 짧은 틈에 끊기지 않게 0.28초 더 말로 본다
      // 키보드·박수처럼 0.08초도 안 되는 소리는 말로 치지 않는다(0.08초 이상 이어져야 "말")
      run = raw ? run + dt : 0;
      if (raw && run >= 0.08) hold = o.hang; else hold = Math.max(0, hold - dt);
      speech = (raw && run >= 0.08) || hold > 0;
      if (!speech) { // 말이 아닐 때만 바닥 소음을 따라간다: 줄어들 땐 빠르게, 커질 땐 아주 천천히(말소리를 바닥으로 배우지 않게)
        if (band < floor) floor += (band - floor) * 0.3; else floor += (band - floor) * Math.min(1, dt * 0.25);
      }
      return { speech, snr, voice: speech ? Math.min(1, Math.log10(Math.max(1, snr)) / 1.6) : 0 };
    };
  }

  // 말 끝 감지: 말이 0.22초 이어지면 "말 시작", 그 뒤 조용함이 충분히 이어지면 "끝".
  // 짧게 한마디(0.9초 미만)만 했으면 더 이어질 수 있어 0.9초, 보통은 0.6초, 길게(8초 넘게) 말했으면 0.45초 기다린다(감지기가 말 뒤에 0.28초를 더 붙이므로 실제 기다림은 이보다 0.28초 길다).
  function endpointer(o) {
    const c = Object.assign({ startAfter: 0.22, quiet: 0.6, quietShort: 0.9, quietLong: 0.45, maxSpeech: 30, noSpeech: 9 }, o || {});
    let t = 0, run = 0, spoken = 0, silent = 0, started = false;
    return {
      feed(speech, dt) {
        t += dt;
        if (speech) { run += dt; silent = 0; if (started) spoken += dt; else if (run >= c.startAfter) { started = true; spoken = run; } }
        else { run = 0; if (started) silent += dt; }
        const need = spoken < 0.9 ? c.quietShort : spoken > 8 ? c.quietLong : c.quiet;
        const done = started && (silent >= need || t - 0 > c.maxSpeech + c.noSpeech);
        const giveup = !started && t > c.noSpeech;
        return { started, done, giveup, spoken, silent, need };
      },
      reset() { t = 0; run = 0; spoken = 0; silent = 0; started = false; },
    };
  }

  // 녹음 하나. start() 후 level() 로 0~1 소리 크기, stop() 은 { wav, seconds } (cancel 이면 null).
  // opts.gate(기본 true): 사람 목소리가 아닌 구간을 무음으로 만든다. rec.vad() 는 지금 말하는 중인지, rec.voiceLevel() 은 목소리 세기(0~1).
  async function startRecording(opts) {
    const gateOn = !(opts && opts.gate === false);
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    const ctx = new AudioContext();
    const src = ctx.createMediaStreamSource(stream);
    const an = ctx.createAnalyser(); an.fftSize = 1024; an.smoothingTimeConstant = 0.6; src.connect(an);
    // 말 감지용(저음 웅웅거림을 깎은 뒤 분석), 녹음용 길(0.12초 지연 + 게이트)
    const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 90; src.connect(hp);
    const van = ctx.createAnalyser(); van.fftSize = 1024; van.smoothingTimeConstant = 0; hp.connect(van);
    let recStream = stream, gate = null;
    if (gateOn) {
      const dl = ctx.createDelay(0.5); dl.delayTime.value = 0.2; gate = ctx.createGain(); gate.gain.value = 0.25;
      const dest = ctx.createMediaStreamDestination(); hp.connect(dl); dl.connect(gate); gate.connect(dest); recStream = dest.stream;
    }
    const mime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus') ? 'audio/webm;codecs=opus' : '';
    const mr = new MediaRecorder(recStream, mime ? { mimeType: mime } : undefined);
    const chunks = []; mr.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
    mr.start(200);
    const t0 = performance.now(); const td = new Uint8Array(an.fftSize); const fd = new Uint8Array(an.frequencyBinCount);
    const vdb = new Float32Array(van.frequencyBinCount); const feed = createVad(ctx.sampleRate, van.frequencyBinCount);
    let loudRun = 0, cur = { speech: false, snr: 1, voice: 0 }, voiceLv = 0, holdUntil = 0, lastT = performance.now(), opened = false;
    const tick = () => {
      const now = performance.now(), dt = Math.min(0.1, (now - lastT) / 1000); lastT = now;
      van.getFloatFrequencyData(vdb); cur = feed(vdb, dt);
      { const lv = level(); loudRun = lv > 0.2 ? loudRun + dt : 0; if (!cur.speech && !cur.calibrating && loudRun >= 0.3) cur = { speech: true, snr: cur.snr, voice: Math.min(1, lv) }; }
      voiceLv += (cur.voice - voiceLv) * (cur.voice > voiceLv ? 0.6 : 0.18);
      if (cur.speech) holdUntil = now + 800;
      const open = cur.speech || now < holdUntil;
      if (gate && open !== opened) { opened = open; const t = ctx.currentTime; gate.gain.cancelScheduledValues(t); gate.gain.setTargetAtTime(open ? 1 : 0.2, t, open ? 0.008 : 0.08); }
    };
    const timer = setInterval(tick, 20);
    const level = () => { an.getByteTimeDomainData(td); let s = 0; for (let i = 0; i < td.length; i++) { const x = (td[i] - 128) / 128; s += x * x; } return Math.min(1, Math.sqrt(s / td.length) * 4); };
    const spectrum = () => { an.getByteFrequencyData(fd); return fd; };
    const cleanup = () => { clearInterval(timer); try { stream.getTracks().forEach((t) => t.stop()); } catch { /* gone */ } try { ctx.close(); } catch { /* gone */ } };
    async function stop(cancel) {
      if (mr.state !== 'inactive') { const done = new Promise((r) => { mr.onstop = r; }); mr.stop(); await done; }
      cleanup();
      if (cancel || !chunks.length) return null;
      const raw = await new Blob(chunks, { type: mr.mimeType || 'audio/webm' }).arrayBuffer();
      const dec = await new AudioContext().decodeAudioData(raw);
      const rate = 16000; const off = new OfflineAudioContext(1, Math.max(1, Math.ceil(dec.duration * rate)), rate);
      const s = off.createBufferSource(); s.buffer = dec; s.connect(off.destination); s.start();
      const out = await off.startRendering();
      const pcm = out.getChannelData(0);
      return { wav: toWav(pcm, rate), seconds: dec.duration, voiced: voicedSeconds(pcm, rate) };
    }
    return { stop, level, spectrum, vad: () => cur, voiceLevel: () => voiceLv, gated: gateOn, elapsed: () => (performance.now() - t0) / 1000 };
  }

  window.PolyVoice = { startRecording, toWav, voicedSeconds, createVad, endpointer };
})();
