// 12-09 효과음(앱·Orb 공용). 파일 없이 WebAudio 로 만든 유리구슬 소리(5음계). 켜기·끄기·크기는 main 이 sfx.json 으로 보관(앱 창과 Orb 창이 같이 따름).
//   PolySfx.play('voiceOn'|'voiceOff'|'listen'|'hear'|'got'|'done'|'rec'|'recStop'|'pause'|'resume'|'nudge'|'ask'|'ok'|'err'|'send'|'tick')
(() => {
  'use strict';
  const SCALE = [146.83, 164.81, 185, 220, 246.94, 277.18, 329.63, 369.99, 440, 493.88, 554.37, 659.25, 739.99, 880, 987.77];
  let ctx = null, ir = null, cfg = { on: true, vol: 0.6 }, loaded = false, last = {};
  function ac() { if (!ctx) ctx = new AudioContext(); if (ctx.state === 'suspended') ctx.resume().catch(() => {}); return ctx; }
  function verb(c) {
    if (!ir || ir.sampleRate !== c.sampleRate) { const n = Math.floor(c.sampleRate * 0.9), b = c.createBuffer(2, n, c.sampleRate); for (let ch = 0; ch < 2; ch++) { const d = b.getChannelData(ch); for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / n, 3.4); } ir = b; }
    const v = c.createConvolver(); v.buffer = ir; return v;
  }
  function bead(c, dst, t0, f, len, peak, pan) {
    const g = c.createGain(), pn = c.createStereoPanner(); pn.pan.value = Math.max(-1, Math.min(1, pan || 0)); g.connect(pn); pn.connect(dst);
    g.gain.setValueAtTime(0.0001, t0); g.gain.linearRampToValueAtTime(peak, t0 + 0.004); g.gain.exponentialRampToValueAtTime(0.0001, t0 + len);
    for (const [m, a] of [[1, 1], [2, 0.12]]) { const o = c.createOscillator(), og = c.createGain(); o.type = 'sine'; o.frequency.value = f * m; og.gain.value = a; o.connect(og); og.connect(g); o.start(t0); o.stop(t0 + len + 0.02); }
  }
  function swell(c, dst, t0, f0, f1, att, dur, peak) {
    const g = c.createGain(); g.connect(dst); g.gain.setValueAtTime(0.0001, t0); g.gain.exponentialRampToValueAtTime(peak, t0 + att); g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    for (const [m, a] of [[1, 1], [2, 0.4]]) { const o = c.createOscillator(), og = c.createGain(); o.type = 'sine'; o.frequency.setValueAtTime(f0 * m, t0); o.frequency.exponentialRampToValueAtTime(f1 * m, t0 + dur); og.gain.value = a; o.connect(og); og.connect(g); o.start(t0); o.stop(t0 + dur + 0.03); }
  }
  // 이름 -> [시작 간격(초), 음 번호(SCALE), 길이, 세기, 좌우] 목록 (+ 선택: 낮은 울림)
  const DEFS = {
    voiceOn: { b: [[0, 5, 0.22, 0.5, -0.3], [0.09, 7, 0.22, 0.5, 0], [0.18, 10, 0.4, 0.55, 0.3]], s: [52, 60, 0.12, 0.7, 0.45] },
    voiceOff: { b: [[0, 10, 0.2, 0.45, 0.3], [0.09, 7, 0.2, 0.45, 0], [0.18, 4, 0.36, 0.45, -0.3]], s: [60, 46, 0.06, 0.55, 0.4] },
    listen: { b: [[0, 9, 0.18, 0.32, 0]] },
    hear: { b: [[0, 11, 0.07, 0.2, 0]] },
    got: { b: [[0, 9, 0.12, 0.3, 0.2], [0.07, 6, 0.2, 0.3, -0.2]] },
    done: { b: [[0, 7, 0.18, 0.3, 0.1], [0.08, 9, 0.18, 0.3, 0], [0.16, 5, 0.3, 0.3, -0.1]] },
    rec: { b: [[0, 4, 0.2, 0.5, 0], [0.1, 8, 0.34, 0.5, 0]], s: [52, 58, 0.1, 0.5, 0.35] },
    recStop: { b: [[0, 8, 0.18, 0.45, 0], [0.1, 4, 0.34, 0.45, 0]], s: [58, 46, 0.06, 0.45, 0.35] },
    pause: { b: [[0, 7, 0.14, 0.32, 0], [0.08, 7, 0.14, 0.24, 0]] },
    resume: { b: [[0, 5, 0.12, 0.3, 0], [0.08, 8, 0.2, 0.34, 0]] },
    nudge: { b: [[0, 10, 0.5, 0.42, -0.2], [0.22, 12, 0.7, 0.4, 0.2]] },
    ask: { b: [[0, 8, 0.3, 0.34, 0], [0.12, 10, 0.4, 0.3, 0]] },
    ok: { b: [[0, 8, 0.16, 0.28, 0], [0.07, 11, 0.26, 0.3, 0]] },
    err: { b: [[0, 4, 0.22, 0.42, 0], [0.12, 2, 0.36, 0.42, 0]], s: [70, 52, 0.04, 0.4, 0.3] },
    send: { b: [[0, 10, 0.07, 0.18, 0]] },
    tick: { b: [[0, 12, 0.04, 0.14, 0]] },
  };
  function play(name, opt) {
    if (!cfg.on) return; const d = DEFS[name]; if (!d) return;
    const now = performance.now(); if (last[name] && now - last[name] < 120) return; last[name] = now; // 연달아 울리지 않게
    try {
      const c = ac(), t = c.currentTime + 0.01, out = c.createGain(); out.gain.value = 0.07 * Math.max(0, Math.min(1, cfg.vol)) * ((opt && opt.gain) || 1) * 1.6; out.connect(c.destination);
      const dry = c.createGain(); dry.connect(out); const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 2400; lp.Q.value = 0.3; lp.connect(dry);
      const wet = verb(c), send = c.createGain(); send.gain.value = 0.5; wet.connect(out); send.connect(wet);
      const bus = c.createGain(); bus.connect(lp); bus.connect(send);
      for (const [dt, idx, len, pk, pan] of d.b) bead(c, bus, t + dt, SCALE[idx], len, pk, pan);
      if (d.s) swell(c, out, t, d.s[0], d.s[1], d.s[2], 0.5 + d.s[3] * 0.4, d.s[3] * 0.6);
    } catch { /* 소리 없이 계속 */ }
  }
  function apply(v) { if (v && typeof v === 'object') { cfg = { on: v.on !== false, vol: Number.isFinite(v.vol) ? v.vol : 0.6 }; } }
  async function init(api) { // api: { get(), onChange(cb) } (앱은 window.poly, Orb 는 window.pet)
    try { if (api && api.sfxGet) apply(await api.sfxGet()); loaded = true; if (api && api.onSfx) api.onSfx(apply); } catch { /* 기본값 */ }
  }
  window.PolySfx = { play, init, apply, get: () => ({ ...cfg }), isLoaded: () => loaded, names: Object.keys(DEFS) };
})();
