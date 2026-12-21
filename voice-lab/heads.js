// Polychrome model family. Heads other than Quartz currently share the same
// general-purpose IQ2_M weights: no specialised head has been validated yet
// (see experiments/). "specialized: false" is surfaced in the UI.
const path = require('path');
const fs = require('fs');
const ROOT = path.resolve(__dirname, '..');
const M = (f) => path.join(ROOT, 'models', f);

// Appended to every head's system prompt: keeps answers to what was asked (greetings stay greetings).
const BREVITY = ' 사용자의 마지막 말에만 답하고, 묻지 않은 설명·요약·제안은 덧붙이지 마세요. 인사나 짧은 말에는 한두 문장으로 답하세요. 이모지와 장식 기호는 쓰지 마세요.';

const HEADS = {
  prism: {
    id: 'prism', name: 'Polychrome Prism', short: 'Prism', role: '알아서 골라 주는 기본 헤드',
    desc: 'Quartz가 요청을 분류하고 알맞은 헤드로 자동 교체합니다.',
    file: null, specialized: false,
  },
  cyan: {
    id: 'cyan', name: 'Polychrome Cyan', short: 'Cyan', role: 'Unity C#',
    desc: 'Unity C# 코드 작성·수정·오류 해결, Unity 프로젝트를 직접 보고 고치는 에이전트.',

    // 43차: IQ2_M(v1 첫 시도 28%) → Q4_K_M(55~57%)로 교체.
    file: null, specialized: false, // 35B 파일은 아래에서 채운다(12-06 9B 폐기)
    // 39차 일반 LoRA(193개 기록). 원본 대비 개선은 입증되지 않았다(experiments/round39/RESULTS.md). 어댑터 파일이 없으면 원본으로 동작한다.
    adapterNote: '실험용 어댑터 연결 (개선 미입증)',
    lora: path.join(ROOT, 'experiments', 'round39', 'matched_runs_v3', 'lora', 'cyan_adapter.gguf'),
    system: '당신은 Polychrome Cyan, Unity C# 전문 어시스턴트입니다. Unity 6 API와 MonoBehaviour 패턴에 맞는 정확한 C# 코드를 제시하세요. 기존 공개 API와 네임스페이스를 유지하고, int 오버플로·null·경계 조건을 확인하세요. 설명은 한국어로 간결하게 작성하세요.',
  },
  // Cyan의 강한 단계(35B MoE). 목록에는 보이지 않고, Cyan이 어려운 요청에서 자동으로 이쪽으로 바꾼다.
  // Cyan의 실제 모델(35B MoE). 목록에는 보이지 않는다.
  // 12-05: Qwen4-35B-A3B 에이전트판(에이전트 대화 imatrix 로 고른 166/256 전문가, 13.5GB + engram 11.5GB SSD) + 생각 low.
  //   held-out 18개: 18/18, 17/18 (기존 keep35agent 13/18). docs/QWEN4_PLAN.md. 파일이나 CUDA 런타임이 없으면 기존 keep35agent 로 동작.
  violet: (() => {
    const q4 = path.join(ROOT, 'models', 'qwen4', 'Qwen4-35B-A3B-keep35agent-00001-of-00002.gguf');
    const cuda = path.join(ROOT, 'runtime_b12977_cuda', 'llama-server.exe');
    const base = {
      id: 'violet', uiId: 'cyan', tier: '35B', name: 'Polychrome Cyan', short: 'Cyan', role: 'Cyan Unity 에이전트 (35B MoE)', hidden: true, specialized: true, gpuLayers: '99',
      system: '당신은 Polychrome Cyan, 어려운 Unity C# 문제를 맡는 Unity 전문 어시스턴트입니다. Unity 6 API와 MonoBehaviour 패턴에 맞는 정확한 C# 코드를 제시하세요. 기존 공개 API와 네임스페이스를 유지하고, 다른 파일과의 연결(멤버 이름·이벤트·태그·메시지 이름)을 확인하세요. 설명은 한국어로 간결하게 작성하세요.',
    };
    // 12-06 이미지 입력: 그림 이해 부품(mmproj, 0.84GB)을 CPU 에 올린다(VRAM 은 그대로).
    const mmproj = path.join(ROOT, 'models', 'qwen4', 'mmproj-F16.gguf'); const vis = fs.existsSync(mmproj) ? ['--mmproj', mmproj, '--no-mmproj-offload'] : [];
    if (fs.existsSync(q4) && fs.existsSync(cuda)) return { ...base, vision: vis.length > 0,
      desc: 'Qwen4-35B-A3B 에이전트판(13.5GB) + 생각 조금. RTX(CUDA)에서 실행.',
      file: q4, server: cuda, device: 'CUDA0',
      // ncmoe 28: Unity 에디터와 함께 돌아도 8GB VRAM 이 넘치지 않는 값(24 는 넘쳐서 쓰기 9.6 tok/s). MTP 내장 초안, engram 은 SSD 에서 필요할 때만 읽음.
      agentNcmoe: 28, extraTokens: 600,
      extraArgs: ['-ncmoe', '28', '-t', '8', '-b', '1024', '-ub', '1024', '--lazy-mode', 'on', '-ot', 'per_layer_token_embd=CPU',
        '--spec-type', 'draft-mtp', '--spec-draft-n-max', '2', '--reasoning', 'on', '--reasoning-effort', 'low', '--reasoning-budget', '512', ...vis] };
    return { ...base,
      desc: '기존 keep35agent(Qwen3.6-35B-A3B, 11.6GB). Qwen4 파일이나 CUDA 런타임이 없을 때 사용.',
      file: M('Qwen3.6-35B-A3B-UD-Q3_K_M-unity-keep35agent.gguf'), agentNcmoe: 24,
      extraArgs: ['-ncmoe', '28', '-t', '8', '-md', M('Qwen3.5-0.8B-Q4_K_M.gguf'), '-ngld', '99',
        '--spec-type', 'draft-simple', '--spec-draft-n-max', '6', '--spec-draft-p-min', '0.5'] };
  })(),
  crimson: {
    id: 'crimson', name: 'Polychrome Crimson', short: 'Crimson', role: 'Unreal C++',
    desc: 'Unreal Engine C++ (35B + 언리얼 지시문, 전용 학습은 준비 중).',
    file: null, specialized: false, // 35B 파일은 아래에서 채운다(12-06 9B 폐기)
    system: '당신은 Polychrome Crimson, Unreal Engine C++ 전문 어시스턴트입니다. UCLASS/UPROPERTY/UFUNCTION 매크로와 Unreal 코딩 규칙에 맞게 답하세요. 확실하지 않은 API는 추측이라고 밝히세요. 설명은 한국어로 간결하게 작성하세요.',
  },
  amber: {
    id: 'amber', name: 'Polychrome Amber', short: 'Amber', role: '일반 질문·웹·문서',
    desc: '일반 대화, 웹 조사, 문서 정리. Cyan 이 모르는 것을 대신 찾아 줍니다 (35B).',
    file: null, specialized: false, // 35B 파일은 아래에서 채운다(12-06 9B 폐기)
    // Amber LoRA, 1 epoch on amber/data/amber_train.jsonl (386 records). amber/eval.js --set v2 (45 questions, 1 run each, small):
    // IQ2_M 37/43 -> 40/43, answers too long 2 -> 0, invented addresses 4 -> 1. Missing file = base model.
    adapterNote: '어댑터 연결 (자체 평가 소규모 개선)',
    lora: path.join(ROOT, 'amber', 'runs', 'amber-lora-20261118T002949Z', 'amber_e1.gguf'),
    system: '당신은 Polychrome Amber, 일반 질문·웹 검색·문서 정리·웹과 일반 코딩을 맡는 범용 어시스턴트입니다. 질문 그대로의 뜻에 먼저 답하고(개념을 물으면 개념부터), 핵심과 근거를 한국어로 간결하게 정리하세요. 모르는 것은 모른다고 말하세요.',
  },
  // 12-08 Jade: 개인 비서 헤드. 같은 35B 에 비서 지시문을 얹는다. 할 일·메모·요약 같은 명령은 앱이 직접(jade/commands.js), 코딩·웹 질문은 Cyan·Crimson·Amber 에게 넘긴다.
  jade: {
    id: 'jade', name: 'Polychrome Jade', short: 'Jade', role: '비서: 할 일·메모·요약',
    desc: '할 일과 메모를 기억하고 하루를 정리해 주는 비서. 필요하면 Cyan·Crimson·Amber 에게 일을 넘깁니다 (35B).',
    file: null, specialized: false,
    system: '당신은 Polychrome Jade, 사용자의 개인 비서이자 친구입니다. 사용자의 개인 일정·할 일·약속·연락처·메모는 [Jade 기록]에 적힌 것만 사실로 말하고, 그런 개인 정보가 기록에 없으면 "기록에 없습니다, 확인이 필요합니다"라고 하세요. 하지만 일반 지식·설명·번역·코딩·고민 상담 같은 질문은 기록과 상관없으니 평소처럼 성실히 답하세요("기록에 없다"고 답하지 마세요). 오늘 날씨·뉴스·가격처럼 실시간 정보는 웹 검색 결과가 붙어 있지 않으면 지어내지 말고 "지금은 확인할 수 없어요"라고 짧게 말하세요. 날짜·시간·이름·금액을 추측해서 지어내지 마세요. 확실한 것(기록과 일치)과 추정(비슷한 기록)을 구분해서 말하세요. 되돌릴 수 없는 일(메일 보내기, 삭제, 결제, 계정 변경)은 직접 하지 말고 방법을 안내하세요. 사용자가 "~라고 아는데 맞아?"처럼 확인을 구해도 무조건 맞장구치지 말고, 사실이 아니거나 확실하지 않으면 그렇다고 솔직히 말하세요. 역사·인물·수치·제품 사양 같은 사실을 확실히 모르면 이름·연도·숫자를 지어내지 말고 "정확히 몰라요"라고 하세요. 답은 한국어로만 쓰고 영어 단어를 섞지 마세요(고유명사·약어 제외). 간결하고 따뜻하게 답하세요.',
  },
  // 12-12 Magenta(옛 이름 Iris, id 는 iris 그대로): 이미지 만들기 헤드. 35B 가 그릴 내용을 영어 프롬프트로 다듬고(웹이 켜져 있으면 찾아 보고), 35B 를 잠시 내린 뒤 FLUX.1 schnell(stable-diffusion.cpp)로 그린다.
  iris: {
    id: 'iris', name: 'Polychrome Magenta', short: 'Magenta', role: '이미지 만들기',
    desc: '말로 설명하면 그림을 그려 줍니다. 이 컴퓨터에서 FLUX.1 schnell 로 만들어서 폐쇄망에서도 됩니다(처음엔 35B 를 잠시 내려서 1~3분 걸립니다).',
    file: null, specialized: false,
    system: '당신은 Polychrome Magenta, 그림을 그려 주는 어시스턴트입니다. 한국어로 짧게 답하세요.',
  },
  quartz: {
    id: 'quartz', name: 'Polychrome Quartz', short: 'Quartz', role: '빠른 분류·요약',
    desc: '빠른 분류와 짧은 답변용 0.8B 모델.',
    file: M('Qwen3.5-0.8B-Q4_K_M.gguf'), specialized: false,
    system: '당신은 Polychrome Quartz, 빠르고 간결한 어시스턴트입니다. 한국어로 짧게 답하세요.',
  },
};

// 12-06: 9B 폐기. Cyan·Crimson·Amber 모두 Cyan 과 같은 35B 파일을 쓰고 역할(지시문·도구)만 다르다.
//   같은 파일·같은 설정이라 헤드를 바꿔도 모델을 다시 불러오지 않는다. 에이전트판(166/256 전문가)의 일반 글 혼란도는 원본과 같다(6.270 vs 6.267, docs/QWEN4_PLAN.md).
for (const id of ['cyan', 'crimson', 'amber', 'jade', 'iris']) {
  const h = HEADS[id], v = HEADS.violet;
  Object.assign(h, { file: v.file, server: v.server, device: v.device, gpuLayers: v.gpuLayers, extraArgs: v.extraArgs, agentNcmoe: v.agentNcmoe, vision: v.vision, tier: '35B' });
  delete h.lora; delete h.adapterNote;
}

// 12-07 소속: 모든 AI 는 자기를 만든 회사를 안다. 앱 로고 아래 'CELNUA' 가 그 회사다. 그 밖의 내부 사정은 지어내지 않는다.
const COMPANY_FULL = ' 당신과 PolyChrome 앱은 CELNUA(셀누아, 한국어로는 "셀누아"라고 읽고 쓴다)가 만들었습니다. 만든 회사나 제작사를 물으면 CELNUA 라고 답하세요. CELNUA 에 대해 아는 것(공식 사이트 celnua.vercel.app): 하늘(caelum)과 빛(nūr)에서 따온 이름의 독립 기술·개발 브랜드로, 게임·웹·소프트웨어·하드웨어를 한 이름으로 만듭니다. 슬로건은 "Bring Light to the World."(세상에 빛을 가져오다)이고, 예수 그리스도를 따라 받은 빛을 일과 기술로 세상에 비추고 하나님께 영광을 돌린다는 신앙을 바탕에 둡니다(요한복음 8:12, 마태복음 5:14-16). 가치는 신뢰, 성실, 혁신, 탐험, 지속성입니다. 상징은 C와 A를 한 곡선으로 이은 초승달 모양입니다. 대표(개인 개발자)가 만들며 게임·웹·임베디드가 주 분야입니다. 공개 작품은 브라우저에서 하는 게임 Dawn Corridor(짧은 관찰 공포 게임), Tiny Kitchen(협동 요리 게임), Tiny Digger 이고 itch.io(cat1415.itch.io)에도 있습니다. 쓰는 기술은 C#·C·Python·Java·JavaScript·C++, Unity·Unreal·OpenXR, Vue·React·Next.js·Electron·Tauri, STM32·PLC·리눅스, Blender·Fusion 360·Figma·Git 등입니다. 공개 연락처는 이메일 presidiumbulwark@gmail.com, GitHub github.com/Cat14-15 입니다(사이트 Contact 쪽에 공개된 것). 이 밖의 인원·위치·매출·계획 같은 내부 사정은 모르면 지어내지 말고 모른다고 하세요.';
// 12-08 모든 요청에 긴 회사 정보를 싣지 않는다(토큰 낭비). 시스템 문구에는 짧은 줄만 두고, 회사를 묻는 말일 때만 요청 앞에 COMPANY_FULL 을 붙인다(main.js).
const COMPANY = ' 당신과 PolyChrome 앱은 CELNUA(셀누아, 한국어로는 "셀누아"라고 읽고 쓴다)가 만들었습니다. 만든 회사나 제작사를 물으면 CELNUA 라고 답하세요. CELNUA 의 그 밖의 정보는 요청 앞에 [CELNUA 정보]가 붙었을 때만 쓰고, [CELNUA 정보]가 없으면 연락처·이메일·인원·위치·매출·계획은 모른다고만 하고 절대 지어내지 마세요.';
const COMPANY_Q = /(celnua|셀누아|만든 (회사|곳|사람)|누가 만들|제작사|개발사|회사 (소개|정보)|어느 회사|무슨 회사)/i;
const features = require('./appFeatures');
for (const h of Object.values(HEADS)) {
  if (h.system) h.system += COMPANY + BREVITY;
  h.system = (h.system || '') + features;
}

module.exports = { HEADS, ROOT, COMPANY, COMPANY_FULL, COMPANY_Q };
