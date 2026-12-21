const so = require('C:/Users/user/Desktop/Data/Project/PolyChrome/app/node_modules/sherpa-onnx-node');
const D = 'C:/Users/user/Desktop/Data/Project/PolyChrome/models/tts/sherpa-onnx-supertonic-3-tts-int8-2026-05-11/';
let t0 = Date.now();
const tts = new so.OfflineTts({ model: { supertonic: { durationPredictor: D + 'duration_predictor.int8.onnx', textEncoder: D + 'text_encoder.int8.onnx', vectorEstimator: D + 'vector_estimator.int8.onnx', vocoder: D + 'vocoder.int8.onnx', ttsJson: D + 'tts.json', unicodeIndexer: D + 'unicode_indexer.bin', voiceStyle: D + 'voice.bin' }, debug: false, numThreads: 4, provider: 'cpu' } });
console.log('load ms', Date.now() - t0, 'speakers', tts.numSpeakers, 'sr', tts.sampleRate);
const text = '안녕하세요, 저는 폴리크롬이에요. 유니티 프로젝트에서 점프가 안 되는 문제를 같이 찾아볼게요.';
for (const steps of [5, 8]) for (const sid of [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]) {
  if (steps === 5 && sid > 1) continue;
  t0 = Date.now();
  const a = tts.generate({ text, generationConfig: new so.GenerationConfig({ sid, numSteps: steps, speed: 1.0, extra: { lang: 'ko' } }) });
  const ms = Date.now() - t0, dur = a.samples.length / a.sampleRate;
  so.writeWave(`${__dirname}/s${sid}_n${steps}.wav`, { samples: a.samples, sampleRate: a.sampleRate });
  console.log('sid', sid, 'steps', steps, 'ms', ms, 'audio s', dur.toFixed(2), 'rtf', (ms / 1000 / dur).toFixed(3));
}
