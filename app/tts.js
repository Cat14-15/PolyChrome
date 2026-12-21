'use strict';
// 12-07 사람 같은 한국어 목소리: Supertonic 3 (sherpa-onnx, CPU). 문장 하나씩 만들어 렌더러로 보낸다.
// 모델: models/tts/sherpa-onnx-supertonic-3-tts-int8-2026-05-11 (sid 0~4 여자, 5~9 남자 — 음높이로 확인).
const fs = require('fs');
const path = require('path');

const { readEnglish } = require('./ttsen');
const DIGIT = ['', '일', '이', '삼', '사', '오', '육', '칠', '팔', '구'];
const UNIT = ['', '십', '백', '천'];
const BIG = ['', '만', '억', '조'];
function readInt(str) {
  let s = String(str).replace(/^0+(?=\d)/, '');
  if (s === '0') return '영';
  if (s.length > 16) return s.split('').map((d) => (d === '0' ? '영' : DIGIT[d])).join(' ');
  let out = '', g = 0;
  while (s.length) {
    const part = s.slice(-4); s = s.slice(0, -4);
    let w = '';
    for (let i = 0; i < part.length; i++) {
      const d = Number(part[part.length - 1 - i]);
      if (!d) continue;
      w = (d === 1 && i > 0 ? '' : DIGIT[d]) + UNIT[i] + w;
    }
    if (w) out = (w === '일' && g === 1 ? '' : w) + BIG[g] + ' ' + out;
    g++;
  }
  return out.trim();
}
// 숫자·기호를 읽을 수 있는 말로(모델이 숫자를 잘 못 읽음)
function normalize(text) {
  return readEnglish(String(text)).replace(/(?<![\d,])\d{1,3}(?:,\d{3})+(?![\d,])/g, (a) => a.replace(/,/g, ''))
    .replace(/(\d+(?:\.\d+)?)\s*%/g, '$1 퍼센트')
    .replace(/\b0\d+\b/g, (a) => a.split('').map((d) => (d === '0' ? '공' : DIGIT[d])).join(' '))
    .replace(/(\d+)\.(\d+)/g, (_, a, b) => readInt(a) + ' 점 ' + b.split('').map((d) => (d === '0' ? '영' : DIGIT[d])).join(''))
    .replace(/\d+/g, (a) => readInt(a))
    .replace(/[→⇒]/g, ' 그리고 ').replace(/&/g, ' 그리고 ').replace(/[\/]/g, ' ')
    .replace(/[(){}\[\]<>"“”'‘’`*_#|~^]/g, ' ')
    .replace(/\s+/g, ' ').trim();
}

function create({ root, log }) {
  const dir = path.join(root, 'models', 'tts', 'sherpa-onnx-supertonic-3-tts-int8-2026-05-11');
  let tts = null, loading = null, chain = Promise.resolve(), gen = 0; // gen: cancel() 하면 줄 서 있던 일은 만들지 않고 버린다
  const ready = () => fs.existsSync(path.join(dir, 'vocoder.int8.onnx'));
  async function load() {
    if (tts) return tts;
    if (!loading) loading = (async () => {
      const so = require('sherpa-onnx-node');
      const f = (n) => path.join(dir, n);
      const t0 = Date.now();
      tts = await so.OfflineTts.createAsync({ model: { supertonic: { durationPredictor: f('duration_predictor.int8.onnx'), textEncoder: f('text_encoder.int8.onnx'),
        vectorEstimator: f('vector_estimator.int8.onnx'), vocoder: f('vocoder.int8.onnx'), ttsJson: f('tts.json'), unicodeIndexer: f('unicode_indexer.bin'), voiceStyle: f('voice.bin') },
        debug: false, numThreads: 4, provider: 'cpu' } });
      tts._so = so;
      log(`tts loaded ${Date.now() - t0}ms`);
      return tts;
    })().catch((e) => { loading = null; throw e; });
    return loading;
  }
  // 한 번에 하나씩(CPU를 나눠 쓰지 않게) 순서대로 만든다
  function speak(text, { sid = 6, speed = 1.0, steps = 6 } = {}) {
    const g = gen;
    const job = chain.then(async () => {
      if (g !== gen) return { cancelled: true };
      const t = normalize(text); if (!t) return null;
      const m = await load(); const t0 = Date.now();
      const a = await m.generateAsync({ text: t, enableExternalBuffer: false, generationConfig: new m._so.GenerationConfig({ sid, numSteps: steps, speed, extra: { lang: 'ko' } }) });
      const samples = Float32Array.from(a.samples);
      log(`tts ${(samples.length / a.sampleRate).toFixed(1)}s audio -> ${Date.now() - t0}ms`);
      return { samples, sampleRate: a.sampleRate };
    });
    chain = job.catch(() => {});
    return job;
  }
  return { ready, speak, cancel: () => { gen++; }, warm: () => (ready() ? load().then(() => true) : Promise.resolve(false)), normalize };
}

module.exports = { create, normalize, readInt };
