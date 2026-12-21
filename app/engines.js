'use strict';
// 12-16 핵심 모델 교체 계층. 헤드(말투·도구)와 모델(파일·실행기·실행 옵션)을 나눈다.
// 새 공개 모델이 나오면 여기 ENGINES 에 한 항목만 더하고, 헤드와 기능 코드는 그대로 둔다.
//
// 앱과 모델 사이의 약속(모든 엔진이 지켜야 한다):
//  - 앱은 chat_template_kwargs 로 enable_thinking 과 reasoning_effort('off' | 'low')만 보낸다.
//  - 템플릿이 이 값을 모르면 엔진이 chatTemplate 로 맞춘 템플릿을 낸다.
//    예: GLM-5.3 원본 템플릿은 'off' 를 모르는 값으로 보고 'max'(최대 추론)로 바꾼다. 그대로 쓰면 인사에도 최대로 생각한다.
//  - validated: 우리 시험(g5·g6)을 통과했는지. false 인 엔진은 POLY_ENGINE 으로 직접 고를 때만 쓴다.
const path = require('path');
const fs = require('fs');
const ROOT = path.resolve(__dirname, '..');
const M = (...f) => path.join(ROOT, 'models', ...f);
const CUDA = path.join(ROOT, 'runtime_b12977_cuda', 'llama-server.exe');

// 12-16 유휴 자원 반환: 10분 동안 요청이 없으면 서버가 모델을 내린다(실측 RAM 약 10GB 반환, 다시 깨는 데 약 25초). POLY_IDLE_SLEEP=0 으로 끔.
const IDLE_SLEEP = Number(process.env.POLY_IDLE_SLEEP ?? 600);

const ENGINES = [
  {
    // 12-17 Qwen3.8-Flash-Next 22GB판: 층마다 전문가 512명 중 272명. 글자 표 28.8GB 는 SSD 에서 필요할 때만 읽음. docs/QWEN38_PLAN.md
    // 12-17 이전 35B(qwen4)는 삭제. 이 파일이 없으면 아래 qwen36 으로 실행된다.
    id: 'qwen38', validated: true, label: 'Qwen3.8',
    minThink: 300, // 12-17 생각을 끄면 긴 지시문에서 답이 첫 줄에 끊김 -> '낮음'에서도 짧게 생각한다(토큰)
    file: M('qwen38_22g', 'Qwen3.8-keep272-00001-of-00003.gguf'), server: CUDA, device: 'CUDA0',
    mmproj: M('qwen38_22g', 'mmproj-F16.gguf'),
    desc: 'Qwen3.8-Flash-Next 22GB판 + 생각 조금. RTX(CUDA)에서 실행.',
    agentNcmoe: 42, extraTokens: 600, idleSleep: true,
    args: ['-ncmoe', '42', '-t', '8', '-b', '1024', '-ub', '1024', '--lazy-mode', 'on', '-ot', 'per_layer_token_embd=CPU',
      '--reasoning', 'on', '--reasoning-effort', 'low', '--reasoning-budget', '512'],
  },
  {
    id: 'qwen36', validated: true,
    file: M('Qwen3.6-35B-A3B-UD-Q3_K_M-unity-keep35agent.gguf'),
    desc: '기존 keep35agent(Qwen3.6-35B-A3B, 11.6GB). Qwen3.8 파일이나 CUDA 런타임이 없을 때 사용.',
    agentNcmoe: 24,
    args: ['-ncmoe', '28', '-t', '8', '-md', M('Qwen3.5-0.8B-Q4_K_M.gguf'), '-ngld', '99',
      '--spec-type', 'draft-simple', '--spec-draft-n-max', '6', '--spec-draft-p-min', '0.5'],
  },
];

const usable = (e, exists) => exists(e.file) && (!e.server || exists(e.server)) && (!e.chatTemplate || exists(e.chatTemplate));

// 고르는 순서: 직접 고른 엔진(want) -> 검증된 엔진 중 파일이 있는 첫 번째 -> 마지막 검증 엔진(파일 없음 안내는 부르는 쪽이 낸다).
// 직접 고른 엔진을 못 쓰면 조용히 넘어가지 않고 note 에 이유를 남긴다.
function pickEngine({ want = process.env.POLY_ENGINE, engines = ENGINES, exists = fs.existsSync } = {}) {
  let note = '';
  if (want) {
    const e = engines.find((x) => x.id === want);
    if (e && usable(e, exists)) return { engine: e, note };
    note = e ? `엔진 ${want}: 파일이나 실행기가 없어 기본 엔진으로 실행` : `엔진 ${want}: 등록되지 않아 기본 엔진으로 실행`;
  }
  const ok = engines.filter((e) => e.validated);
  return { engine: ok.find((e) => usable(e, exists)) || ok[ok.length - 1], note };
}

// 엔진을 헤드가 쓰는 실행 설정으로 바꾼다.
function engineSettings(e, exists = fs.existsSync) {
  const vision = !!e.mmproj && exists(e.mmproj);
  const args = [...e.args];
  if (vision) args.push('--mmproj', e.mmproj, '--no-mmproj-offload');
  if (e.chatTemplate) args.push('--jinja', '--chat-template-file', e.chatTemplate);
  if (e.idleSleep && IDLE_SLEEP > 0) args.push('--sleep-idle-seconds', String(IDLE_SLEEP));
  const s = { engine: e.id, desc: e.desc, file: e.file, agentNcmoe: e.agentNcmoe, extraArgs: args };
  if (e.label) s.label = e.label;
  if (e.minThink) s.minThink = e.minThink;
  if (e.server) s.server = e.server;
  if (e.device) s.device = e.device;
  if (e.extraTokens) s.extraTokens = e.extraTokens;
  if (e.mmproj) s.vision = vision;
  return s;
}

module.exports = { ENGINES, pickEngine, engineSettings };
