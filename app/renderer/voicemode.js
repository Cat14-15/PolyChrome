(() => {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const HEAD_IMG = { chroma:'assets/polychrome-p.png', luma:'assets/head-luma.png', prism: 'assets/logo-dark.png', cyan: 'assets/head-cyan.png', violet: 'assets/head-cyan.png', crimson: 'assets/head-crimson.png', amber: 'assets/head-amber.png', quartz: 'assets/head-quartz.png', jade: 'assets/head-jade.png', iris: 'assets/head-iris.png' };
  const HEAD_INFO = { chroma:['Chroma','작업 난도에 따라 모델 자동 선택'], luma:['Luma',''], prism: ['Prism', '자동으로 알맞은 헤드를 고릅니다'], cyan: ['Cyan', 'Unity 에이전트'], violet: ['Cyan', 'Unity 에이전트'], crimson: ['Crimson', 'Unreal 헤드'], amber: ['Amber', '검색·일반 대화'], quartz: ['Quartz', '라우터'], jade: ['Jade', '비서: 할 일·메모·요약'], iris: ['Magenta', '그림 만들기'] };
  const HEAD_TINT = { chroma:[.57,.36,.84], luma:[.95,.8,.38], prism: [0.85, 0.82, 0.78], cyan: [0.25, 0.8, 0.9], violet: [0.25, 0.8, 0.9], crimson: [0.95, 0.25, 0.35], amber: [1.0, 0.62, 0.2], quartz: [0.78, 0.76, 0.95], jade: [0.31, 0.72, 0.54], iris: [0.84, 0.47, 0.65] };

  const V = { session: 0, open: false, phase: 'idle', scene: null, raf: 0, last: 0, w: { listen: 0, think: 0, speak: 0, work: 0, load: 0 }, level: 0, loading: false, speakLv: 0,
    rec: null, heard: 0, silent: 0, floor: 0.02, recT: 0, spoken: 0, queue: [], speaking: false, answer: '', lastStatus: '', waiting: false,
    keepListening: false, head: 'prism', scanT: -9 };
  const LABEL = { idle: '대기', listen: '듣는 중', hear: '듣는 중', transcribe: '알아듣는 중', think: '생각하는 중', speak: '말하는 중', work: '작업하는 중' };
  const HINT = { idle: 'Space 로 말하기' };

  function setPhase(p) {
    AMB.phase(p);
    V.phase = p; const v = $('voice'); if (v) v.dataset.phase = p; setTimeout(syncSend, 0);
    const el = $('vz-state'); el?.classList.remove('warning'); if (el) el.textContent = V.muted && p==='idle' ? '마이크 꺼짐' : LABEL[p] || '';
    const hint = $('vz-hint'); if (hint) hint.textContent = HINT[p] || '';
    const mic = $('vz-mic'); if (mic) mic.classList.toggle('on', p === 'listen' || p === 'hear');
  }
  /* ---------------- 12-07 효과음: 파일 없이 WebAudio 로 만든다(열기·닫기·헤드 바뀜·답 끝) ---------------- */
  const SFX = {
    on: localStorage.getItem('poly.vz.sfx') !== '0',
    ctx() { return TTS.ctx || (TTS.ctx = new AudioContext()); },
    tone(c, dst, t0, f0, f1, dur, type, peak) {
      const o = c.createOscillator(), g = c.createGain(); o.type = type || 'sine';
      o.frequency.setValueAtTime(f0, t0); o.frequency.exponentialRampToValueAtTime(f1, t0 + dur);
      g.gain.setValueAtTime(0.0001, t0); g.gain.exponentialRampToValueAtTime(peak, t0 + Math.min(0.02, dur * 0.3)); g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      o.connect(g); g.connect(dst); o.start(t0); o.stop(t0 + dur + 0.03);
    },
    noise(c, dst, t0, dur, f0, f1, peak) {
      const n = Math.ceil(c.sampleRate * dur), b = c.createBuffer(1, n, c.sampleRate), d = b.getChannelData(0);
      for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
      const s = c.createBufferSource(); s.buffer = b; const f = c.createBiquadFilter(); f.type = 'bandpass'; f.Q.value = 5;
      f.frequency.setValueAtTime(f0, t0); f.frequency.exponentialRampToValueAtTime(f1, t0 + dur);
      const g = c.createGain(); g.gain.setValueAtTime(0.0001, t0); g.gain.exponentialRampToValueAtTime(peak, t0 + dur * 0.45); g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      s.connect(f); f.connect(g); g.connect(dst); s.start(t0); s.stop(t0 + dur + 0.03);
    },
    // 맑은 종: 사인 + 살짝 어긋난 사인(합창), 부드럽게 시작해서 길게 사라짐
    bell(c, dst, t0, f, dur, peak) {
      for (const [m, a] of [[1, 1], [1.003, 0.6], [2.0, 0.18]]) { const o = c.createOscillator(), g = c.createGain(); o.type = 'sine'; o.frequency.value = f * m;
        g.gain.setValueAtTime(0.0001, t0); g.gain.exponentialRampToValueAtTime(peak * a, t0 + 0.035); g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
        o.connect(g); g.connect(dst); o.start(t0); o.stop(t0 + dur + 0.05); }
    },
    // 알갱이 하나: 2~7kHz 의 아주 짧은(4~14ms) 사인 + 빠른 감쇠, 좌우 위치(pan)
    grain(c, dst, t0, f, len, peak, pan) {
      const o = c.createOscillator(), g = c.createGain(), pn = c.createStereoPanner(); o.type = 'sine'; o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, t0); g.gain.linearRampToValueAtTime(peak, t0 + 0.0015); g.gain.exponentialRampToValueAtTime(0.0001, t0 + len);
      pn.pan.value = Math.max(-1, Math.min(1, pan)); o.connect(g); g.connect(pn); pn.connect(dst); o.start(t0); o.stop(t0 + len + 0.01);
    },
    // 알갱이 흐름: dur 동안 n 개, 밀도는 가운데가 가장 빽빽(입자 띠가 지나가는 모양), pan 은 a -> b 로 이동
    stream(c, dst, t0, dur, n, panA, panB, fLo, fHi, peak, body) {
      for (let i = 0; i < n; i++) {
        const u = Math.min(1, Math.max(0, (Math.random() + Math.random() + Math.random()) / 3 + (Math.random() - 0.5) * 0.1)), tt = t0 + u * dur;
        const env = Math.sin(Math.PI * u), f = fLo * Math.pow(fHi / fLo, Math.random());
        SFX.grain(c, dst, tt, f, 0.004 + Math.random() * 0.01, peak * (0.35 + 0.65 * Math.random()) * (0.4 + 0.6 * env), panA + (panB - panA) * u + (Math.random() - 0.5) * 0.3);
      }
      if (body) SFX.air(c, dst, t0, dur * 1.1, 900, 2600, body, 0.5); // 알갱이 밑에 아주 옅은 공기(무게)
    },
    // 부드러운 바람결: 분홍 잡음 -> 낮은 Q 저역 통과(주파수를 미끄러지듯) -> 천천히 커졌다 사라짐
    air(c, dst, t0, dur, f0, f1, peak, at) {
      const n = Math.ceil(c.sampleRate * dur), b = c.createBuffer(1, n, c.sampleRate), d = b.getChannelData(0);
      let b0 = 0, b1 = 0, b2 = 0; for (let i = 0; i < n; i++) { const w = Math.random() * 2 - 1; b0 = 0.997 * b0 + w * 0.029; b1 = 0.985 * b1 + w * 0.032; b2 = 0.95 * b2 + w * 0.048; d[i] = (b0 + b1 + b2) * 2.2; }
      const sN = c.createBufferSource(); sN.buffer = b; const f = c.createBiquadFilter(); f.type = 'lowpass'; f.Q.value = 0.3;
      f.frequency.setValueAtTime(f0, t0); f.frequency.exponentialRampToValueAtTime(f1, t0 + dur * 0.7);
      const g = c.createGain(); g.gain.setValueAtTime(0.0001, t0); g.gain.linearRampToValueAtTime(peak, t0 + dur * at); g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      sN.connect(f); f.connect(g); g.connect(dst); sN.start(t0); sN.stop(t0 + dur + 0.02);
    },
    // 낮은 울림: 묵직하게 부풀었다 가라앉는 사인(f0 -> f1), 한 옥타브 위를 조금 섞어 작은 스피커에서도 느껴지게
    swell(c, dst, t0, f0, f1, att, dur, peak) {
      const g = c.createGain(); g.connect(dst);
      g.gain.setValueAtTime(0.0001, t0); g.gain.exponentialRampToValueAtTime(peak, t0 + att); g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      for (const [m, a] of [[1, 1], [2, 0.45], [3, 0.12]]) { const o = c.createOscillator(), og = c.createGain(); o.type = 'sine'; o.frequency.setValueAtTime(f0 * m, t0); o.frequency.exponentialRampToValueAtTime(f1 * m, t0 + dur); og.gain.value = a; o.connect(og); og.connect(g); o.start(t0); o.stop(t0 + dur + 0.05); }
    },
    // 유리구슬 하나: 사인 + 살짝 어긋난 배음(2.76배, 유리 느낌), 톡 하고 50~140ms 동안 사라짐
    bead(c, dst, t0, f, len, peak, pan) {
      const g = c.createGain(), pn = c.createStereoPanner(); pn.pan.value = Math.max(-1, Math.min(1, pan)); g.connect(pn); pn.connect(dst);
      g.gain.setValueAtTime(0.0001, t0); g.gain.linearRampToValueAtTime(peak, t0 + 0.004); g.gain.exponentialRampToValueAtTime(0.0001, t0 + len);
      for (const [m, a] of [[1, 1], [2, 0.12]]) { const o = c.createOscillator(), og = c.createGain(); o.type = 'sine'; o.frequency.value = f * m; og.gain.value = a; o.connect(og); og.connect(g); o.start(t0); o.stop(t0 + len + 0.02); }
    },
    // 구슬 흐름: 5음계(A 장조) 위에서 음 i0 -> i1 로 흘러가며 n 개, 좌우 panA -> panB
    beads(c, dst, t0, dur, n, panA, panB, i0, i1, peak) {
      const scale = [146.83, 164.81, 185, 220, 246.94, 277.18, 329.63, 369.99, 440, 493.88, 554.37, 659.25, 739.99, 880]; // 12-07: 더 낮게(무게감)
      for (let k = 0; k < n; k++) {
        const u = n === 1 ? 0 : k / (n - 1), uu = Math.min(1, Math.max(0, u + (Math.random() - 0.5) * 0.08));
        const idx = Math.round(i0 + (i1 - i0) * uu + (Math.random() - 0.5) * 1.6), f = scale[Math.max(0, Math.min(scale.length - 1, idx))];
        const env = 0.55 + 0.45 * Math.sin(Math.PI * u);
        SFX.bead(c, dst, t0 + Math.pow(uu, 0.9) * dur, f, 0.09 + Math.random() * 0.12, peak * env * (0.6 + 0.4 * Math.random()) * (f > 900 ? 0.7 : 1), panA + (panB - panA) * uu);
      }
    },
    // 짧은 잔향(직접 만든 감쇠 잡음 임펄스 1.2초) — 한 번 만들어 재사용
    verb(c) {
      if (!SFX._ir || SFX._ir.sampleRate !== c.sampleRate) {
        const n = Math.floor(c.sampleRate * 1.2), b = c.createBuffer(2, n, c.sampleRate);
        for (let ch = 0; ch < 2; ch++) { const d = b.getChannelData(ch); for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / n, 3.2); }
        SFX._ir = b;
      }
      const v = c.createConvolver(); v.buffer = SFX._ir; const hp = c.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 180; v.connect(hp);
      const out = c.createGain(); out.gain.value = 0.5; hp.connect(out);
      return { connect: (d) => out.connect(d), input: v, get _in() { return v; } };
    },
    play(kind) {
      if (!SFX.on) return;
      try {
        const c = SFX.ctx(); if (c.state === 'suspended') c.resume();
        const t = c.currentTime + 0.01, o = c.createGain(); o.gain.value = 0.06; o.connect(c.destination);
        // 12-07(5차): 음이 있는 유리구슬 알갱이(5음계)가 잔향 속에서 흐른다. 잡음·바람·쉬익 없음.
        const wet = SFX.verb(c); const bus = c.createGain(); bus.gain.value = 1; const dk = c.createBiquadFilter(); dk.type = 'lowpass'; dk.frequency.value = 1100; dk.Q.value = 0.3; bus.connect(dk); dk.connect(o); const send = c.createGain(); send.gain.value = 0.55; dk.connect(send); send.connect(wet.input); wet.connect(o);
        if (kind === 'open') { SFX.swell(c, o, t, 52, 62, 0.22, 1.3, 0.9); SFX.beads(c, bus, t + 0.04, 0.7, 24, -0.8, 0.8, 0, 12, 0.5); }
        else if (kind === 'close') { SFX.swell(c, o, t, 62, 46, 0.08, 0.9, 0.75); SFX.beads(c, bus, t, 0.5, 16, 0.8, -0.8, 10, 0, 0.42); }
        else if (kind === 'switch') { SFX.swell(c, o, t, 58, 58, 0.06, 0.5, 0.4); SFX.beads(c, bus, t, 0.26, 6, -0.3, 0.3, 4, 9, 0.32); }
        else if (kind === 'done') SFX.beads(c, bus, t, 0.18, 3, 0.1, -0.1, 7, 5, 0.3);
        else if (window.PolySfx) window.PolySfx.play(kind);   // 12-09 hear·got·listen·err 등은 공용 효과음
      } catch { /* 소리 없이 계속 */ }
    },
  };
  /* ---------------- 음성 화면 입자 전환 ---------------- */
  const AMB_CHORDS = [[220, 329.63, 493.88], [220, 369.99, 554.37], [220, 329.63, 554.37], [220, 369.99, 493.88]]; // 12-07: 뿌리음 A 고정, 위 음만 살짝(아래로 떨어지지 않게) // A·F#·D·E (sus2 꼴)
  const AMB = {
    on: localStorage.getItem('poly.vz.amb') !== '0', nodes: null, phaseName: 'idle',
    start() {
      if (!AMB.on || AMB.nodes) return;
      try {
        const c = SFX.ctx(); if (c.state === 'suspended') c.resume();
        const t = c.currentTime, master = c.createGain(); master.gain.value = 0.0001;
        const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 900; lp.Q.value = 0.1;
        lp.connect(master); master.connect(c.destination);
        const voices = [];
        AMB_CHORDS[0].forEach((f, i) => {
          for (const det of [-4, 5]) {
            const o = c.createOscillator(), g = c.createGain(), pn = c.createStereoPanner(); o.type = 'sine'; o.frequency.value = f; o.detune.value = det;
            g.gain.value = [0.5, 0.32, 0.18][i] * 0.5; pn.pan.value = (det < 0 ? -1 : 1) * (0.25 + i * 0.15);
            // 음마다 아주 느린 숨(서로 다른 주기라 반복이 안 들림)
            const lf = c.createOscillator(), lg = c.createGain(); lf.frequency.value = 0.021 + i * 0.013 + (det > 0 ? 0.007 : 0); lg.gain.value = g.gain.value * 0.45; lf.connect(lg); lg.connect(g.gain); lf.start(t);
            o.connect(g); g.connect(pn); pn.connect(lp); o.start(t); voices.push({ o, lf, i, g, base: g.gain.value });
          }
        });
        let k = 0; const timer = setInterval(() => { if (!AMB.nodes) return; k = (k + 1) % AMB_CHORDS.length; const ch = AMB_CHORDS[k], tt = c.currentTime; voices.forEach((v, j) => { // 미끄러지면 음이 처지는 것처럼 들려서, 바뀌는 음만 조용히 사라졌다가 새 음으로 다시 피어난다
          if (Math.abs(v.o.frequency.value - ch[v.i]) < 1) return; const d = tt + (j % 2) * 0.9;
          v.g.gain.setTargetAtTime(0, d, 0.9); v.o.frequency.setValueAtTime(ch[v.i], d + 4); v.g.gain.setTargetAtTime(v.base, d + 4.1, 1.4); }); }, 16000);
        AMB.nodes = { c, master, voices, timer };
        AMB.phase(AMB.phaseName, 4);
      } catch { AMB.nodes = null; }
    },
    stop() {
      const N = AMB.nodes; if (!N) return; AMB.nodes = null; clearInterval(N.timer);
      const t = N.c.currentTime; N.master.gain.cancelScheduledValues(t); N.master.gain.setTargetAtTime(0.0001, t, 0.3);
      setTimeout(() => { try { N.voices.forEach((v) => { v.o.stop(); v.lf.stop(); }); N.master.disconnect(); } catch { /* done */ } }, 1800);
    },
    // 말할 때는 목소리 밑으로 더 낮춘다. 나머지는 같게(바뀌는 게 들리면 거슬림)
    phase(p, ramp) {
      AMB.phaseName = p; const N = AMB.nodes; if (!N) return;
      const vol = p === 'speak' ? 0.007 : 0.014;
      const t = N.c.currentTime; N.master.gain.cancelScheduledValues(t); N.master.gain.setTargetAtTime(vol, t, (ramp || 1.5) / 3);
    },
    chord() { /* 헤드별 화음 없음 */ },
  };


  async function setHead(id) {
    const key = HEAD_IMG[id] ? id : 'prism'; if (key === V.head && V.headSet) return;
    const changed = V.open && V.headSet && key !== V.head;
    V.head = key; V.headSet = true;
    const rgb = `rgb(${HEAD_TINT[key].map((x) => Math.round(x * 255)).join(',')})`; const root0 = $('voice'); if (root0) root0.style.setProperty('--hc', rgb);
    if (changed) { SFX.play('switch'); AMB.chord(key); }   // 12-07: 헤드 바뀜엔 화면 전환 없음(로고 입자만 새 모양으로)
    const [name, role] = HEAD_INFO[key]; const hn = $('vz-head'); if (hn) { caption(); hn.querySelector('span').textContent = role; void role; hn.style.setProperty('--hc', `rgb(${HEAD_TINT[key].map((x) => Math.round(x * 255)).join(',')})`); }

  }
  // 12-07 답이 끝나면 '진행' 줄이 지금 하는 일처럼 보이지 않게 '지난 진행'으로 바꾸고 흐리게 한다
  function logState(finished) { const h = $('vz-log-h'), ol = $('vz-log'); if (h) h.textContent = finished && ol && ol.children.length ? '지난 진행' : '진행'; if (ol) ol.classList.toggle('finished', !!finished); }
  function logLine(text, kind) {
    if(V.open && (kind==='err'||kind==='warn')){if(V.full)expand(false); $('vz-state').textContent=text; $('vz-state').classList.add('warning');}
    const ol = $('vz-log'); if (!ol || !text) return;
    if(ol.lastElementChild?.classList.contains('run'))ol.lastElementChild.className='done';
    const li = document.createElement('li'); li.className = kind || 'run'; li.innerHTML = '<i></i><span></span>'; li.querySelector('span').textContent = text;
    ol.appendChild(li);
    if(!V.logFrame)V.logFrame=requestAnimationFrame(()=>{V.logFrame=0;ol.scrollTop=ol.scrollHeight;});
  }

  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  // Reuse the projected sphere and palette. Only the fluid's phase changes per frame.
  const surfaces=new Map();
  function surface(size, panel=false){
    const key=panel ? 'panel' : size;
    if(surfaces.has(key))return surfaces.get(key);
    const image=new ImageData(size,size), fields=new Float32Array(size*size*5);
    for(let i=0;i<size*size;i++){
      const x=((i%size+.5)/size-.5)*2.54,y=((Math.floor(i/size)+.5)/size-.5)*2.54;
      const r=panel ? Math.max(Math.abs(x),Math.abs(y))/1.27 : Math.hypot(x,y);
      const a=Math.atan2(y,x);
      const u=.76*x+.65*y,v=.76*y-.65*x;
      fields.set([r,a,u,v,Math.random()-.5],5*i);
    }
    const result={image,fields}; surfaces.set(key,result);return result;
  }
  const palettes=[
    ['170e50','381770','98218d','ed218b','b53ab2','663cb7','5778e8','65eeed','c6fcff'],
    ['562035','9c3636','ef6137','ff9540','ffcc64','ff9745','ffcf76','ffedb4','fff9ea'],
  ].map(colors=>Array.from({length:256},(_,i)=>{
    const x=i*8/255,j=Math.min(7,x|0);
    return [0,2,4].map(k=>{
      const channel=n=>parseInt(colors[n].slice(k,k+2),16);
      return channel(j)*(1-x+j)+channel(j+1)*(x-j);
    });
  }));
  const sine=Float32Array.from({length:4096},(_,i)=>Math.sin(i*Math.PI/2048));
  const wave=x=>sine[(x*651.8986469)&4095];
  function paint(now) {
    paintOrb($('wave-art'), V.full ? 256 : 112, palettes[+(V.head === 'luma')], now, V.level);
  }
  function animateProgressSurface(canvas) {
    let last = -Infinity;
    function frame(now) {
      if (!canvas.isConnected) return;
      if (now - last >= 33 && canvas.getClientRects().length) {
        paintOrb(canvas, 224, palettes[1], now * .72, 0, true);
        last = now;
      }
      if (!reduced.matches) requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);
  }
  function paintOrb(cv, size, colors, now, level, panel=false) {
    if(document.hidden)return;
    if(cv.width!==size)cv.width=cv.height=size;
    const {image,fields:f}=surface(size,panel), pixels=image.data;
    const power=reduced.matches?0:Math.min(1,level*1.6);
    const t=reduced.matches?0:now*.00065, drift=wave(t*.73), twist=.32*Math.cos(t*.6);
    for(let i=0,j=0;i<pixels.length;i+=4,j+=5){
      if(f[j]>1.07)continue;
      const a=f[j+1],u=f[j+2],v=f[j+3],grain=f[j+4];
      const r=panel ? f[j] : f[j]*(1+.014*wave(5*a+t)+.009*wave(8*a-t*1.4))-power*.034;
      if(r>1.03){pixels[i+3]=0;continue;}
      const z=Math.sqrt(Math.max(0,1-r*r));
      const y=v+twist*u+.14*wave(4*u+t)+.18*drift*z;
      const fold=9*y+5*z+2*wave(3*y-2*u+t)+t*1.2;
      const light=.39+.24*wave(fold)+.12*wave(fold*1.75+u*3-t)+.13*wave(4*u-t+z*4);
      const rim=Math.max(0,1-z*2.1);
      const value=light+.34*rim+.23*r*r+.07*power;
      const rgb=colors[Math.max(0,Math.min(255,value*255))|0];
      const shine=grain*9+rim*49;
      pixels[i]=rgb[0]+shine;pixels[i+1]=rgb[1]+shine;pixels[i+2]=rgb[2]+shine;
      pixels[i+3]=255*(1.023-r)*23;
    }
    cv.getContext('2d').putImageData(image,0,0);
  }
  function loop(now) {
    if (!V.open) return;
    if (V.chat !== window.PolyApp.chatId()) return close();
    if(!V.full && !$('wave-dock').getClientRects().length)return close();
    V.raf=requestAnimationFrame(loop);
    if(now-V.last<32)return;
    const dt=Math.min(.1,(now-V.last)/1000); V.last=now;
    let lv=0;
    if(V.rec){lv=V.rec.voiceLevel?V.rec.voiceLevel():V.rec.level();listenTick(lv,dt);}
    if(V.speaking)lv=ttsLevel() ?? (.22+.15*Math.sin(now/95));
    V.level+=(lv-V.level)*(lv>V.level?.5:.2);
    if(userHead()!==V.head && !V.waiting)setHead(userHead());
    paint(now);
  }
  function listenTick(lv, dt) {
    if (V.phase !== 'listen' && V.phase !== 'hear') return;
    V.recT += dt;
    const sp = V.rec && V.rec.vad ? V.rec.vad().speech : lv > 0.1;   // 12-09 사람 목소리만 말로 본다(소음 무시, 말 끝은 endpointer 가 판단)
    const st = V.ep.feed(sp, dt);
    if (st.started && V.phase === 'listen') { setPhase('hear'); SFX.play('hear'); }
    if (st.done || V.recT > 40) finishListening();
    else if (st.giveup) { mute(true); logLine('말소리가 없어 듣기를 멈췄어요', 'warn'); }
  }
  let inputId=0;
  function resumeMic(){
    const session=V.session;
    function restart(){
      if(!V.open||session!==V.session||V.muted||V.phase!=='idle')return;
      if(isBusy())setTimeout(restart,200); else startListening();
    }
    setTimeout(restart,380);
  }
  async function startListening() {
    if(!V.open||V.muted||V.rec||isBusy())return;
    const id=++inputId;
    try{
      if(!await window.poly.sttReady())throw Error('받아쓰기 모델이 없습니다');
      if(id!==inputId)return;
      const r=await window.PolyVoice.startRecording();
      if(id!==inputId)return r.stop(true);
      V.rec=r; V.recT=0; V.ep=window.PolyVoice.endpointer(); setPhase('listen');
    }catch(e){if(id===inputId){mute(true);logLine(e.message,'err');}}
  }
  function stopListening(){
    ++inputId;
    const r=V.rec; V.rec=null;
    if(['listen','hear','transcribe'].includes(V.phase))setPhase('idle');
    return r?.stop(true);
  }
  async function finishListening() {
    const r = V.rec; V.rec = null; if (!r) return;
    const id=inputId; setPhase('transcribe'); SFX.play('got');
    try {
      const chat=window.PolyApp.chatId();
      const [a,list] = await window.PolyIntervention.prepare(r,window.PolyApp); if(id!==inputId)return;
      if(chat!==window.PolyApp.chatId()){mute(true);return;}
      if (!a || a.voiced < 0.45) { mute(true); logLine('말소리를 알아듣지 못했어요', 'warn'); return; }
      const res = await window.poly.transcribe(a.wav, a.seconds, await fileHint(list));
      if(id!==inputId)return;
      if(chat!==window.PolyApp.chatId()){mute(true);return;}
      if (res.error) { mute(true); logLine(res.error, 'err'); return; }
      if (!res.text) { mute(true); logLine('말소리를 알아듣지 못했어요', 'warn'); return; }
      if(STOP.test(res.text.trim())||RESUME.test(res.text.trim()))return ask(res.text);
      const fs = await spokenFiles(res.text,list); if (id!==inputId) return;
      ask(fs.length ? res.text + ' ' + fs.map((f) => '@' + f).join(' ') : res.text, res.text);
      fs.forEach((f) => logLine('파일 붙임: ' + f.split('/').pop(), 'done'));
    } catch (e) { if(id!==inputId)return; mute(true); logLine('받아쓰기 실패: ' + (e.message || e), 'err'); }
  }


  // 말로 "PlayerController 봐줘" -> 프로젝트 파일 이름과 맞으면 @경로 로 붙인다(띄어쓰기·대소문자·_ 무시)
  const norm = (x) => x.toLowerCase().replace(/[\s_\-.]+/g, '');
  async function spokenFiles(text,cached) {
    const A = window.PolyApp; if (!A || !A.hasFolder || !A.hasFolder()) return [];
    let list = []; try { list = cached || await A.files(); } catch { return []; }
    const t = norm(text), hint = /(파일|스크립트|코드|클래스|봐|열어|읽어|확인|고쳐|수정)/.test(text), hits = [];
    for (const f of list) {
      const base = f.split('/').pop(), stem = norm(base.replace(/\.[^.]+$/, ''));
      if (stem.length < (hint ? 4 : 7)) continue;
      if (t.includes(norm(base)) || t.includes(stem)) hits.push([stem.length + (t.includes(norm(base)) ? 5 : 0), f]);
    }
    hits.sort((a, b) => b[0] - a[0]);
    const out = []; for (const [, f] of hits) { const st = norm(f.split('/').pop().replace(/\.[^.]+$/, '')); if (!out.some((o) => norm(o.split('/').pop()).includes(st))) out.push(f); if (out.length >= 3) break; }
    return out;
  }
  // 받아쓰기 힌트: 프로젝트 코드 파일 이름(짧은 것부터 25개). 폴더가 없으면 빈 값
  async function fileHint(list) {
    const A = window.PolyApp; if (!A || !A.hasFolder || !A.hasFolder()) return '';
    try { const l = list || await A.files(); return [...new Set(l.filter((f) => /\.(cs|cpp|h|hpp|js|ts|py|shader|uss|uxml)$/i.test(f)).map((f) => f.split('/').pop().replace(/\.[^.]+$/, '')))].sort((a, b) => a.length - b.length).slice(0, 25).join(', '); } catch { return ''; }
  }
  function attachBadge() {
    const A = window.PolyApp, f = $('vz-form'); if (!f || !A || !A.attachCount) return;
    let b = f.querySelector('.vz-attach'); const n = A.attachCount();
    renderAtt();
    if (!n) { if (b) b.remove(); return; }
    if (!b) { b = document.createElement('button'); b.type = 'button'; b.className = 'vz-attach'; b.title = '오른쪽 패널에서 첨부 보기'; b.addEventListener('click', () => { $('voice').classList.remove('nopanel'); localStorage.setItem('poly.vz.nopanel', '0'); }); f.appendChild(b); }
    b.textContent = '첨부 ' + n + '개';
  }
  // 12-07 오른쪽 패널 '첨부': 보내기 전에는 다음 질문에 붙을 것(빼기 가능), 보낸 뒤에는 이번 질문에 보낸 것
  const attSummary = (a) => [a.images.length ? `사진 ${a.images.length}장` : '', ...a.files.map((f) => f.name)].filter(Boolean).join(' · ');
  function renderAtt() {
    const A = window.PolyApp, box = $('vz-att'), list = $('vz-att-list'); if (!box || !A || !A.attachments) return;
    const cur = A.attachments(), pending = cur.images.length + cur.files.length > 0;
    const show = pending ? cur : V.sentAtt; const n = show ? show.images.length + show.files.length : 0;
    box.hidden = !n; list.innerHTML = ''; if (!n) return;
    $('vz-att-h').textContent = pending ? `첨부 ${n}` : `보낸 첨부 ${n}`;
    show.images.forEach((im, i) => {
      const c = document.createElement('div'); c.className = 'vz-att-img'; c.title = im.name;
      c.innerHTML = `<img alt="">${im.video ? `<span class="vz-att-len">영상 ${Math.round(im.duration)}초</span>` : ''}`; c.querySelector('img').src = im.url;
      if (pending) { const x = document.createElement('button'); x.type = 'button'; x.className = 'vz-att-x'; x.setAttribute('aria-label', '첨부 빼기'); x.textContent = '×'; x.addEventListener('click', () => A.removeAttach('image', i)); c.appendChild(x); }
      list.appendChild(c);
    });
    show.files.forEach((f, i) => {
      const r = document.createElement('div'); r.className = 'vz-att-file';
      r.innerHTML = '<span class="vz-att-ic">파일</span><span class="vz-att-name"></span><span class="vz-att-meta"></span>';
      r.querySelector('.vz-att-name').textContent = f.name; r.querySelector('.vz-att-meta').textContent = f.truncated ? '앞부분만' : `${f.chars.toLocaleString()}자`;
      if (pending) { const x = document.createElement('button'); x.type = 'button'; x.className = 'vz-att-x'; x.setAttribute('aria-label', '첨부 빼기'); x.textContent = '×'; x.addEventListener('click', () => A.removeAttach('file', i)); r.appendChild(x); }
      list.appendChild(r);
    });
  }
  const isBusy = () => !!(V.waiting || V.speaking || V.synth || V.pending.length || V.queue.length || (window.PolyApp && window.PolyApp.running()));
  function syncSend() {
    const b = $('vz-send'), inp = $('vz-text'); if (!b || !inp) return;
    const stop = isBusy() && !inp.value.trim();
    if (b.classList.contains('stop') !== stop) { b.classList.toggle('stop', stop); b.setAttribute('aria-label', stop ? '멈추기' : '보내기'); b.title = stop ? '멈추기' : (isBusy() ? 'Enter 다시 답하기 · Ctrl+Enter 대기' : '보내기 (Enter)'); }
  }
  // 답하는 중에 새로 보내면: 지금 답을 멈추고 새 질문으로(일반 대화의 Enter 와 같다)
  async function interrupt(text, shown) {
    stopAll();
    const token=V.askToken,session=V.session,chat=window.PolyApp.chatId();
    for(let i=0;i<150&&window.PolyApp.running();i++)await new Promise(r=>setTimeout(r,100));
    if(!V.open||session!==V.session||token!==V.askToken||chat!==window.PolyApp.chatId())return;
    if(window.PolyApp.running()){ $('vz-text').value=text; logLine('중단 대기 시간 초과 · 새 요청을 입력창에 보관했어요','warn'); return; }
    ask(text, shown);
  }

  function ask(text, shown) {
    if (!text.trim() || !window.PolyApp) return;
    if (STOP.test(text.trim())) { $('vz-me').textContent = text; stopAll('멈췄어요'); mute(true); return; }
    if (RESUME.test(text.trim())) {
      setPhase('idle');
      if(!window.PolyApp.resumeTasks()){logLine('지금 재개할 대기 작업이 없습니다','warn');resumeMic();}
      return;
    }
    if (window.PolyApp.running()) { interrupt(text, shown); return; }
    const A = window.PolyApp; V.sentAtt = A.attachments ? A.attachments() : null; const sum = V.sentAtt ? attSummary(V.sentAtt) : '';
    $('vz-me-att').textContent = sum ? '첨부: ' + sum : '';
    $('vz-me').textContent = shown || text; $('vz-answer').textContent = ''; V.answer = ''; V.spoken = 0; V.queue = []; V.lastStatus = '';
    $('vz-log').innerHTML = ''; logState(false);
    V.followChat=false; setPhase('think'); V.waiting = true; V.prevAnswer = window.PolyApp.lastAnswer(); const token = V.askToken = (V.askToken || 0) + 1;
    Promise.resolve(window.PolyApp.submit(text)).catch(() => {}).then(() => { attachBadge(); setTimeout(() => finishAnswer(token), 120); });
    setTimeout(attachBadge, 300);
  }

  function speakable(s) {
    return s.replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}\u{200D}]/gu, '').replace(/```[\s\S]*?```/g, ' 코드는 화면에 적어 두었어요. ').replace(/`([^`]+)`/g, '$1').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
      .replace(/^\s*[#>*\-|]+\s*/gm, '').replace(/[*_#|>~]/g, '').replace(/\s+/g, ' ').trim();
  }
  function pumpSpeech(final) {
    const text = V.answer, i = V.spoken, rest = text.slice(i);
    const open = (text.slice(0, i).match(/```/g) || []).length % 2 === 1;
    let cut = -1;
    let scan = rest; const fence = rest.indexOf('```'); if (!open && fence >= 0) scan = rest.slice(0, fence);
    if (!open) { const m = final ? /[.!?…](\s|$)|\n\n/g : /[.!?…]\s|\n\n/g; let x; while ((x = m.exec(scan))) cut = x.index + x[0].length; }
    // 12-07 첫 소리를 빨리: 아직 아무것도 말하지 않았으면 쉼표에서도 끊는다
    if (cut <= 0 && !open && !V.speaking && !V.synth && !V.queue.length && !V.pending.length && rest.length > 24) {
      const m = /[,，]\s/g; let x; while ((x = m.exec(scan))) { if (x.index >= 12) { cut = x.index + x[0].length; break; } }
    }
    if (final) cut = rest.length;
    if (cut <= 0) return;
    const chunk = speakable(rest.slice(0, cut)); V.spoken = i + cut;
    // 긴 문장은 쉼표에서 나눠 만든다(만드는 시간이 짧아져 끊김이 줄어든다)
    const parts = [];
    if (chunk) chunk.split(/(?<=[.!?…])\s+/).forEach((s) => {
      s = s.trim(); if (!s) return;
      if (s.length <= 70) { parts.push(s); return; }
      let buf = ''; s.split(/(?<=[,，])\s+/).forEach((c) => { if (buf && (buf + ' ' + c).length > 70) { parts.push(buf); buf = c; } else buf = buf ? buf + ' ' + c : c; });
      if (buf) parts.push(buf);
    });
    parts.forEach((s) => V.queue.push(s));
    speakNext();
  }
  // 12-07 Supertonic 3: 문장마다 메인 프로세스에서 만들어 받아 재생. 다음 두 문장은 미리 만들어 둔다(끊김 없이).
  const TTS = { ok: null, ctx: null, cur: null, an: null, buf: null, gen: 0 };
  const VOICES = [{ sid: 6, name: '남성 · 낮고 차분' }, { sid: 8, name: '남성 · 부드러움' }, { sid: 1, name: '여성 · 밝음' }, { sid: 4, name: '여성 · 차분' }];
  V.voice = Number(localStorage.getItem('poly.vz.voice')) || 6; V.pending = []; V.synth = false;
  V.engine=localStorage.getItem('poly.vz.engine') || 'sona1';
  const usingSona=()=>TTS.ok && V.engine==='sona1';
  function caption(){
    const button=$('vz-head');
    if(!button)return;
    button.title='대화 모델 및 음성 설정';
    button.querySelector('b').textContent=V.full?HEAD_INFO[V.head]?.[0] || 'Chroma':usingSona()?'Sona 1':'시스템 음성';
  }
  async function ttsCheck() {
    if (TTS.ok === null) { try { TTS.ok = !!(window.poly.ttsReady && await window.poly.ttsReady()); } catch { TTS.ok = false; } if (TTS.ok) window.poly.ttsWarm(); }
    caption(); return TTS.ok;
  }
  function fillPending() {
    while (V.pending.length < 2 && V.queue.length) {
      const text = V.queue.shift(), g = TTS.gen;
      V.pending.push(window.poly.ttsSpeak(text, { sid: V.voice, speed: 1.02, steps: 6 }).then((r) => (g === TTS.gen ? r : null), () => null));
    }
  }
  async function speakNextTts() {
    fillPending();
    if (V.speaking || V.synth || !V.pending.length) { maybeDone(); return; }
    V.synth = true; const g = TTS.gen;
    const r = await V.pending.shift();
    if (g !== TTS.gen || !V.open) return; // 멈춘 뒤 도착한 소리는 버린다(synth 는 stopSpeech 가 이미 풀었다)
    fillPending();
    if (!r || r.error || !r.samples) { V.synth = false; if (r && r.error) logLine('목소리를 만들지 못했어요', 'warn'); speakNextTts(); return; }
    const ctx = TTS.ctx || (TTS.ctx = new AudioContext());
    if (ctx.state === 'suspended') { try { await ctx.resume(); } catch { /* ignore */ } }
    if (g !== TTS.gen || !V.open) return;
    V.synth = false;
    if (!TTS.an) { TTS.an = ctx.createAnalyser(); TTS.an.fftSize = 1024; TTS.an.connect(ctx.destination); TTS.buf = new Float32Array(1024); }
    const f = new Float32Array(r.samples), b = ctx.createBuffer(1, f.length, r.sampleRate); b.copyToChannel(f, 0);
    const src = ctx.createBufferSource(); src.buffer = b; src.connect(TTS.an); TTS.cur = src;
    src.onended = () => { if (TTS.cur === src) TTS.cur = null; V.speaking = false; speakNextTts(); };
    V.speaking = true; setPhase('speak'); src.start();
  }
  function ttsLevel() {
    if (!TTS.cur || !TTS.an) return null;
    TTS.an.getFloatTimeDomainData(TTS.buf); let q = 0; for (let i = 0; i < TTS.buf.length; i++) q += TTS.buf[i] * TTS.buf[i];
    return Math.min(1, Math.sqrt(q / TTS.buf.length) * 5);
  }
  function koVoice() { const vs = speechSynthesis.getVoices(); return vs.find((v) => /ko(-|_)KR/i.test(v.lang) && /natural|online/i.test(v.name)) || vs.find((v) => /ko(-|_)KR/i.test(v.lang)) || null; }
  function speakNext() {
    if (usingSona()) { if (V.open) speakNextTts(); return; }
    if (V.speaking || !V.queue.length || !V.open) { maybeDone(); return; }
    const u = new SpeechSynthesisUtterance(V.queue.shift()); const v = koVoice(); if (v) u.voice = v; u.lang = 'ko-KR'; u.rate = 1.05;
    u.onboundary = () => { V.speakLv = Math.min(1, V.speakLv + 0.45 + Math.random() * 0.25); };

    const gen=TTS.gen;
    u.onend = u.onerror = () => { if(gen!==TTS.gen)return; V.speaking = false; speakNext(); };
    V.speaking = true; setPhase('speak'); speechSynthesis.speak(u);
  }
  function maybeDone() {
    if (!V.open || V.speaking || V.synth || V.queue.length || V.pending.length || V.waiting) return;
    if (V.phase === 'speak' || V.phase === 'think' || V.phase === 'work') { setPhase('idle'); SFX.play('done'); resumeMic(); setTimeout(() => { if (V.open && V.phase === 'idle') setHead(userHead()); }, 1500); }
    // 12-07 Ctrl+Enter 로 줄 세운 말: 답(소리까지)이 끝나면 다음 것을 보낸다
    if (V.later?.length && V.phase === 'idle') {
      clearTimeout(V.nextTimer);
      const session=V.session;
      V.nextTimer=setTimeout(()=>{if(session===V.session&&V.open&&!isBusy()&&V.later.length)ask(V.later.shift());},400);
    }
  }

  // A turn started in chat already has a submit owner. Mirror it without resubmitting or replaying speech.
  function syncTurn(opening=false){
    if(!V.open || (V.waiting&&!V.followChat))return;
    const turn=window.PolyApp.voiceTurn();
    if(!opening&&!turn.running&&!V.followChat)return;
    const log=$('vz-log'),answer=$('vz-answer');
    $('vz-me').textContent=turn.question;
    V.answer=turn.answer;
    V.spoken=V.answer.length;
    answer.textContent=V.answer.replace(/```[\s\S]*?(```|$)/g,'[코드]').slice(-1600);
    answer.scrollTop=answer.scrollHeight;
    if(opening||turn.running||!log.children.length){
      log.replaceChildren();
      for(const step of turn.steps)logLine(step.text,step.kind==='err'?'err':step.kind==='warn'?'warn':'run');
    }
    V.lastStatus=turn.steps.at(-1)?.text||'';
    V.followChat=V.waiting=turn.running;
    if(turn.running){
      stopListening();
      if(!log.children.length)logLine('답변을 준비하는 중…');
      if(!V.answer)answer.textContent='답변을 만드는 중…';
      setPhase(turn.steps.length?'work':'think');
    }else{
      if(turn.error||turn.aborted)logLine(turn.error||'작업을 중단했어요',turn.error?'err':'done');
      log.querySelectorAll('li.run').forEach(li=>li.className='done');
      maybeDone();
    }
    logState(!turn.running);
  }
  function onDelta(d) {
    if (!V.open || !V.waiting) return;
    V.answer += d.text || ''; const a = $('vz-answer');
    a.textContent = V.answer.replace(/```[\s\S]*?(```|$)/g, '[코드]').slice(-1600); a.scrollTop = a.scrollHeight;
    if(!V.followChat)pumpSpeech(false);
  }
  function onStatus(s) {
    if (!V.open) return;
    V.loading = s.state === 'loading';
    if (s.head && (s.state === 'busy' || s.state === 'routing')) setHead(userHead()); // 모델 불러오기(loading)는 헤드 표시가 아님
    if (!V.waiting) return;
    if (s.text && s.text !== V.lastStatus && s.state !== 'ready') { V.lastStatus = s.text; logLine(s.text,s.state==='error'?'err':'run'); }
    // 12-07: '준비됨'(ready) 신호로 끝내지 않는다 — 모델을 불러온 뒤에도 ready 가 와서 답 전에 끝나 버렸다. 끝은 submit 이 끝날 때(finishAnswer).
  }
  function finishAnswer(token) {
    if (!V.open || V.followChat || token !== V.askToken || !V.waiting) return;
    V.waiting = false; $('vz-log').querySelectorAll('li.run').forEach((x) => { x.className = 'done'; }); logState(true);
    if (!V.answer.trim()) { const last = window.PolyApp.lastAnswer(); if (last && last !== V.prevAnswer) { V.answer = last; $('vz-answer').textContent = last.slice(-1600); } }
    pumpSpeech(true); maybeDone();
  }
  function onStep(st) {
    if (!V.open || !V.waiting || !st || !st.text || st.text===V.lastStatus) return;
    V.lastStatus=st.text;
    logLine(st.text, st.kind === 'err' ? 'err' : st.kind === 'warn' ? 'warn' : 'run');
    if (V.phase === 'think') setPhase('work');
  }

  /* ---------------- 열기·닫기 ---------------- */
  function expand(full) {
    const dock=$('wave-dock'), cv=$('wave-art'), before=cv.getBoundingClientRect();
    headMenu(false);
    V.full=full; V.expanded=performance.now();
    dock.classList.toggle('immersive',full);
    (full?document.body:document.querySelector('.composer-wrap')).prepend(dock);
    if(full)dock.append($('wave-controls'));
    else $('send').before($('wave-controls'));
    $('app').inert=full;
    caption();
    $('wave-expand').querySelector('path').setAttribute('d',full?'M4 10h6V4 M14 4v6h6 M20 14h-6v6 M10 20v-6H4':'M4 10V4h6 M14 4h6v6 M20 14v6h-6 M10 20H4v-6');
    $('wave-expand').title=full?'기본 대화로 돌아가기':'몰입형으로 확장';
    $('wave-expand').setAttribute('aria-label',$('wave-expand').title);
    if(!V.open)return;
    paint(V.expanded);
    $('wave-expand').focus({preventScroll:true});
    const after=cv.getBoundingClientRect();
    if(!reduced.matches && after.width && before.width)cv.animate([
      {transform:'translateY('+(before.top+before.height/2-after.top-after.height/2)+'px) scale('+before.width/after.width+','+before.height/after.height+')'},
      {transform:'none'}],{duration:460,easing:'cubic-bezier(.2,.75,.2,1)'});
  }
  function mute(value) {
    V.muted=value;
    const orb=$('wave-surface');
    orb.setAttribute('aria-pressed',String(value));
    orb.title=value?'마이크 켜기':'마이크 끄기';
    orb.setAttribute('aria-label',orb.title);
    const b=$('wave-mute');
    b.setAttribute('aria-pressed',String(value));
    b.title=value?'마이크 켜기':'마이크 끄기'; b.setAttribute('aria-label',b.title);
    if(value){stopListening(); if(!isBusy())setPhase('idle');}
    else if(!isBusy())startListening();
  }
  function open() {
    if(V.open || $('composer').classList.contains('recording'))return;
    ++V.session; V.open=true; V.chat=window.PolyApp.chatId(); V.last=V.level=0;
    V.headSet=false; V.later=[]; V.sentAtt=null;
    $('wave-dock').hidden=false; document.body.classList.add('voice-active');
    setHead(userHead()); setPhase('idle'); syncTurn(true);
    speechSynthesis.getVoices(); ttsCheck(); SFX.play('open');
    mute(false); V.raf=requestAnimationFrame(loop);
  }
  function close() {
    if(!V.open)return;
    ++V.session; V.open=false; V.waiting=V.followChat=V.speaking=false;
    cancelAnimationFrame(V.raf); stopSpeech(); V.queue=[]; stopListening(); AMB.stop();
    if(V.full)expand(false);
    headMenu(false); $('wave-dock').hidden=true; document.body.classList.remove('voice-active');
    $('voice-btn').focus({preventScroll:true});
  }
  function stopSpeech() { speechSynthesis.cancel(); TTS.gen++; if (V.pending.length || V.synth) window.poly.ttsCancel?.(); V.pending = []; V.synth = false; if (TTS.cur) { const c = TTS.cur; TTS.cur = null; try { c.onended = null; c.stop(); } catch { /* done */ } } }
  const userHead = () => (window.PolyApp && window.PolyApp.head && window.PolyApp.head()) || 'prism';
  const STOP = /^(일단\s*|잠깐\s*|아\s*)?(그만|멈춰|멈춰\s*봐|스톱|stop|됐어|됐다|조용|그만해|그만\s*말해|취소|일시\s*정지|중지)[\s.!~요]*$/i;
  const RESUME=/^대기\s*작업\s*재개(?:해\s*줘|해)?[\s.!~요]*$/;
  function stopAll(say) {
    clearTimeout(V.nextTimer);
    V.askToken=(V.askToken||0)+1;
    const count=window.PolyApp.pauseTasks(V.later||[]);
    V.later = [];
    stopSpeech(); V.queue = []; V.speaking = false;
    if(count)logLine(count+'건 보류 · “대기 작업 재개”로 이어갈 수 있어요','warn');
    V.followChat=false; V.waiting = false; setPhase('idle'); if (say) logLine(say, 'done'); setHead(userHead());
  }
  function headMenu(show) {
    const m = $('vz-heads'); if (!m) return;
    if (show === undefined) show = m.hidden;
    $('vz-head').setAttribute('aria-expanded',String(show));
    if(!show){
      if(m.matches(':popover-open'))m.hidePopover();
      m.hidden=true;
      return;
    }
    m.popover='manual';
    m.hidden=false;
    const heads = (window.PolyApp && window.PolyApp.heads && window.PolyApp.heads()) || [];
    m.innerHTML = '';
    function section(label){
      const el=document.createElement('div'); el.className='vz-hsep'; el.textContent=label; m.append(el);
    }
    section('대화 모델');
    heads.forEach((h) => {
      const b = document.createElement('button'); b.type = 'button'; b.className = 'vz-hitem' + (h.id === userHead() ? ' on' : '');
      b.innerHTML = '<i></i><b></b><span></span>'; b.querySelector('b').textContent = h.name; b.querySelector('span').textContent = ({ chroma:'모델 자동 선택', luma:'', prism: '자동 선택', cyan: 'Unity', violet: 'Unity', crimson: 'Unreal', amber: '검색', quartz: '빠른 답', jade: '비서', iris: '그림' })[h.id] || '';
      const t = HEAD_TINT[h.id] || HEAD_TINT.prism; b.style.setProperty('--hc', 'rgb(' + t.map((x) => Math.round(x * 255)).join(',') + ')');
      b.addEventListener('click', (e) => { e.stopPropagation(); if (window.PolyApp.setHead(h.id)) setHead(h.id); else logLine('답을 만드는 중에는 모델을 바꿀 수 없어요', 'warn'); headMenu(false); });
      m.appendChild(b);
    });
    section('음성 모델');
    for(const [id,name,desc] of [['sona1','Sona 1',TTS.ok?'로컬 음성 합성':'사용 불가'],['system','시스템 음성','기기 기본값']]){
      const b=document.createElement('button');
      b.type='button'; b.disabled=(id==='sona1'&&!TTS.ok)||isBusy();
      b.className='vz-hitem'+((id==='sona1')===!!usingSona()?' on':'');
      b.innerHTML='<i></i><b>'+name+'</b><span>'+desc+'</span>';
      b.onclick=()=>{if(isBusy())return; V.engine=id; localStorage.setItem('poly.vz.engine',id); caption(); headMenu(false);};
      m.append(b);
    }
    const lineup=document.createElement('details');
    lineup.innerHTML='<summary>모델 라인업</summary>';
    const models=['Luma','Sola','Ruva','Aura','Vera','Cyra','Azura','Viora','Rosa','Alba','Nera'];
    models.forEach((name,i)=>{
      const row=document.createElement('div'), n=i+1;
      row.textContent=name+' · Luce '+n+' · Mova '+n+' · Sona '+n+' · Orbis '+n;
      lineup.append(row);
    });
    lineup.append('목록에만 있는 모델은 준비 중입니다.'); m.append(lineup);
    if (usingSona()) {
      const hd = document.createElement('div'); hd.className = 'vz-hsep'; hd.textContent = '목소리'; m.appendChild(hd);
      const vg = document.createElement('div'); vg.className = 'vz-vgrid'; m.appendChild(vg);
      VOICES.forEach((v) => {
        const b = document.createElement('button'); b.type = 'button'; b.className = 'vz-hitem vz-voice' + (v.sid === V.voice ? ' on' : '');
        b.disabled=isBusy(); b.innerHTML = '<i></i><b></b><span></span>'; b.querySelector('b').textContent = v.name;
        b.addEventListener('click', (e) => { e.stopPropagation(); V.voice = v.sid; localStorage.setItem('poly.vz.voice', String(v.sid)); headMenu(false);
          stopListening(); stopSpeech(); V.speaking=false; V.queue = ['이 목소리로 말할게요.']; speakNext(); });
        vg.appendChild(b);
      });
    }
    const list=document.createElement('div');
    list.className='vz-options';
    list.append(...m.children);
    m.append(list);
    const row = document.createElement('div'); row.className = 'vz-sw-row'; m.appendChild(row);
    const sw = (label, on, flip) => {
      const b = document.createElement('button'); b.type = 'button'; b.className = 'vz-sw' + (on ? ' on' : ''); b.setAttribute('aria-pressed', on ? 'true' : 'false');
      b.innerHTML = '<b></b><i></i>'; b.querySelector('b').textContent = label;
      b.addEventListener('click', (e) => { e.stopPropagation(); const v = flip(); b.classList.toggle('on', v); b.setAttribute('aria-pressed', v ? 'true' : 'false'); });
      row.appendChild(b);
    };
    sw('효과음', SFX.on, () => { SFX.on = !SFX.on; localStorage.setItem('poly.vz.sfx', SFX.on ? '1' : '0'); if (SFX.on) SFX.play('done'); return SFX.on; });
    sw('배경음', AMB.on, () => { AMB.on = !AMB.on; localStorage.setItem('poly.vz.amb', AMB.on ? '1' : '0'); if (AMB.on) AMB.start(); else AMB.stop(); return AMB.on; });
    const anchor=$(V.full?'wave-controls':'composer');
    const fit=()=>m.style.setProperty('--voice-room',Math.max(0,anchor.getBoundingClientRect().top-24)+'px');
    fit();
    m.showPopover();
    const observer=new ResizeObserver(fit);
    observer.observe(anchor);
    observer.observe(document.documentElement);
    m.addEventListener('beforetoggle',()=>observer.disconnect(),{once:true});
  }
  function init() {
    if (!$('voice')) return;
    window.poly.on('agent:approve', close);
    document.addEventListener('visibilitychange',()=>{if(document.hidden && V.open)mute(true);});
    window.poly.on('delta', onDelta); window.poly.on('status', onStatus); window.poly.on('agent:step', onStep);
    window.poly.on('reset', () => { if (V.open && V.waiting) { V.answer = ''; $('vz-answer').textContent='답변을 만드는 중…'; V.spoken = 0; V.queue = []; stopSpeech(); V.speaking = false; } });
    $('vz-close').addEventListener('click', close);
    const rootEl = $('voice');
    const css = document.createElement('link');
    css.rel = 'stylesheet';
    css.href = 'voice-theme.css';
    document.head.append(css);
    const dock=document.createElement('section');
    dock.id='wave-dock'; dock.hidden=true; dock.setAttribute('aria-label','음성 대화');
    dock.innerHTML='<button type="button" id="wave-surface" aria-label="답변 중단 또는 다시 듣기" title="답변 중단 또는 다시 듣기"><canvas id="wave-art"></canvas></button><div id="wave-controls"></div>';
    document.querySelector('.composer-wrap').prepend(dock);
    const bar=$('wave-controls');
    $('send').before(bar);
    $('vz-head').insertAdjacentHTML('afterbegin','<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 9h4l5-4v14l-5-4H3z M16 9q3 3 0 6 M19 6q6 6 0 12"/></svg>');
    $('vz-head').setAttribute('aria-label','대화 모델 및 음성 설정');
    bar.append(rootEl.querySelector('.vz-headwrap')); bar.querySelector('.vz-headwrap').append($('vz-state')); $('vz-state').setAttribute('role','status');
    function control(id,title,path,click){
      const b=document.createElement('button'); b.type='button'; b.id='wave-'+id; b.title=title; b.setAttribute('aria-label',title);
      b.innerHTML='<svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="'+path+'"/></svg>';
      b.onclick=click; bar.append(b);
    }
    control('mute','마이크 끄기','M9 5a3 3 0 0 1 6 0v6a3 3 0 0 1-6 0z M5 10v1a7 7 0 0 0 14 0v-1 M12 18v4',()=>mute(!V.muted));
    control('interrupt','작업 멈추고 새 음성 지시 듣기','M8 5v14M16 5v14',()=>{
      stopListening();stopAll('중단 요청 · 새 지시를 말씀하세요');
      mute(false);resumeMic();
    });
    control('expand','몰입형으로 확장','M4 10V4h6 M14 4h6v6 M20 14v6h-6 M10 20H4v-6',()=>expand(!V.full));
    control('end','음성 대화 종료','M6 6l12 12 M18 6L6 18',close);
    $('wave-surface').onclick=()=>mute(!V.muted);
    document.addEventListener('keydown',e=>{
      if(!V.open||e.key!=='Escape')return;
      e.preventDefault(); e.stopImmediatePropagation();
      if(!$('vz-heads').hidden)headMenu(false); else if(V.full)expand(false); else close();
    },true);
    $('vz-head').addEventListener('click', (e) => { e.stopPropagation(); headMenu(); });
    document.addEventListener('click', (e) => { if (!e.target.closest || !e.target.closest('#vz-heads')) headMenu(false); });
  }
  window.PolyVoiceMode = { animateProgressSurface, open, close, init, syncTurn, isOpen: () => V.open, _test: { V, setPhase, logLine, setHead, spokenFiles }, attachChanged: () => attachBadge() };
})();
