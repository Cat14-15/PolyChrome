// 12-07 빈 화면 추천 문구(무작위)와 "다음에 칠 만한 한 줄"(유령 글씨) 규칙. 화면과 시험이 같이 쓴다.
(function () {
  // 갈래: gen(일반·글·조사) · code(코딩) · game(게임: Unity / Unreal). 열 때마다 gen 1 + code 1 + game 1 을 섞어 뽑는다.
  const POOL = {
    gen: [
      'localhost 와 127.0.0.1 이 뭐가 다른지 쉽게 설명해줘',
      '내일 발표 자료의 핵심 흐름을 3장으로 잡아줘',
      '긴 글을 읽고 핵심만 세 줄로 요약하는 방법 알려줘',
      '영어 이메일을 정중하게 다듬어줘',
      '공부 계획을 시험 날짜에서 거꾸로 짜줘',
      'TCP 와 UDP 의 차이를 비유로 설명해줘',
      '독서 감상문을 쓰려는데 첫 문장부터 같이 잡아줘',
      '이 주제로 조사 보고서의 목차를 만들어줘',
      '인공지능이 학습한다는 게 정확히 무슨 뜻인지 쉽게 알려줘',
      '긴 문서를 올리면 표로 정리해 주는 방법이 있어?',
    ],
    code: [
      '파이썬으로 폴더 안 사진 파일 이름을 날짜순으로 바꾸는 코드를 짜줘',
      '자바스크립트로 할 일 목록 웹페이지를 만들어줘',
      '이 오류 메시지가 왜 나는지 같이 찾아줘',
      '정규식 쓰는 법을 예제로 알려줘',
      '파이썬으로 CSV 파일에서 평균을 구하는 코드를 짜줘',
      '이 함수가 느린 이유를 찾아서 빠르게 고쳐줘',
      'HTML 과 CSS 만으로 간단한 포트폴리오 첫 화면을 만들어줘',
      'git 에서 실수로 올린 커밋을 되돌리는 방법을 알려줘',
      '이 코드를 읽고 어디가 위험한지 짚어줘',
      '계산기 프로그램을 클래스로 나눠서 다시 짜줘',
    ],
    game: [
      '게임에서 적이 플레이어를 따라오게 하는 스크립트를 만들어줘',
      'Unity 에서 점프할 때 바닥에 닿았는지 확인하는 코드를 알려줘',
      'Unity 체력 바가 줄어드는 UI 를 만드는 순서를 알려줘',
      'Unity 에서 아이템을 먹으면 점수가 오르게 해줘',
      'Unity 카메라가 플레이어를 부드럽게 따라가게 해줘',
      'Unreal 에서 블루프린트로 문이 열리는 기능을 만드는 순서를 알려줘',
      'Unreal C++ 에서 액터를 코드로 생성하는 방법을 알려줘',
      'Unreal 에서 캐릭터 이동 속도를 바꾸는 방법을 알려줘',
      '2D 게임에서 총알이 화면 밖으로 나가면 사라지게 해줘',
      '게임 오브젝트 풀링이 왜 필요한지 쉽게 설명해줘',
    ],
  };
  const ALL = () => [].concat(POOL.gen, POOL.code, POOL.game);

  // rng 는 시험에서 고정하려고 받는다. 같은 문장이 겹치지 않게 gen 1 · code 1 · game 1 을 뽑고 순서를 섞는다.
  function pickThree(rng) {
    const r = typeof rng === 'function' ? rng : Math.random;
    const one = (a) => a[Math.min(a.length - 1, Math.floor(r() * a.length))];
    const out = [one(POOL.gen), one(POOL.code), one(POOL.game)];
    for (let i = out.length - 1; i > 0; i--) { const j = Math.min(i, Math.floor(r() * (i + 1))); [out[i], out[j]] = [out[j], out[i]]; }
    return out;
  }

  // 답이 끝난 뒤, 입력창이 비어 있을 때 회색으로 미리 보여 줄 다음 한 줄. 모델을 부르지 않는 규칙.
  // chat: { messages, folder }, head: 'prism'|'cyan'|'crimson'|'amber'… 마지막 답(assistant)을 보고 고른다.
  function nextStep(chat, head) {
    const msgs = (chat && chat.messages) || [];
    const last = msgs[msgs.length - 1];
    if (!last || last.role !== 'assistant') return '';
    const text = String(last.content || '');
    if (!text.trim() || text.length < 8) return '';
    const meta = last.meta || {};
    const user = [...msgs].reverse().find((m) => m.role === 'user');
    const ut = String((user && user.content) || '');
    const seed = msgs.length;
    const rot = (a) => a[seed % a.length];
    const agentFiles = meta.agent && Array.isArray(meta.agent.files) ? meta.agent.files : [];
    const code = /```(\w*)/.exec(text);
    const lang = code ? code[1].toLowerCase() : '';
    const hasErr = /(오류|에러|exception|error|실패)/i.test(text) && /(원인|때문|고치|해결|수정)/.test(text);
    const unity = head === 'cyan' || /unity|유니티/i.test(ut + text);
    const unreal = head === 'crimson' || /unreal|언리얼/i.test(ut + text);
    const links = /https?:\/\/\S+/.test(text) || (Array.isArray(meta.refs) && meta.refs.length);

    if (agentFiles.length) {
      if (unity) return rot(['바꾼 스크립트를 씬의 오브젝트에 붙이는 방법도 알려줘', '플레이해 보고 문제 없는지 확인해줘']);
      if (unreal) return rot(['바꾼 코드를 빌드해서 문제 없는지 확인해줘', '블루프린트에서 이 기능을 쓰는 방법도 알려줘']);
      return rot(['바꾼 내용을 한 줄씩 요약해줘', '방금 바꾼 코드가 잘 도는지 확인하는 방법을 알려줘']);
    }
    if (hasErr) return rot(['같은 오류가 다시 안 나게 하는 방법도 알려줘', '이 오류가 왜 생기는지 더 쉽게 설명해줘']);
    if (code) {
      if (unity || lang === 'cs' || lang === 'csharp') return rot(['이 스크립트를 오브젝트에 붙이는 방법을 알려줘', '이 코드에서 Inspector 로 바꿀 수 있는 값도 만들어줘']);
      if (unreal || lang === 'cpp' || lang === 'c++') return rot(['블루프린트로도 같은 걸 만들 수 있어?', '이 코드를 한 줄씩 설명해줘']);
      if (lang === 'py' || lang === 'python') return rot(['이 코드에 예외 처리도 넣어줘', '이 코드를 한 줄씩 설명해줘']);
      if (lang === 'html' || lang === 'css' || lang === 'js' || lang === 'javascript') return rot(['여기에 디자인을 조금 더 다듬어줘', '이 코드를 한 줄씩 설명해줘']);
      return rot(['이 코드를 한 줄씩 설명해줘', '이 코드를 더 짧고 읽기 쉽게 고쳐줘']);
    }
    if (links) return rot(['출처를 정리해서 표로 보여줘', '이 내용을 세 줄로 요약해줘']);
    if (msgs.some((m) => Array.isArray(m.files) && m.files.length) && !(chat && chat.folder)) return rot(['이 자료의 핵심만 한 장으로 요약해줘', '이 자료에서 시험에 나올 만한 것만 뽑아줘']);
    if (text.length > 700) return rot(['핵심만 세 줄로 요약해줘', '이 내용에서 가장 중요한 것 하나만 알려줘']);
    if (unity) return '이걸 Unity 에서 직접 해보는 순서를 알려줘';
    if (unreal) return '이걸 Unreal 에서 직접 해보는 순서를 알려줘';
    return rot(['예시를 하나 더 보여줘', '더 쉽게 다시 설명해줘']);
  }

  // 작은 모델(Quartz)이 준 글이 쓸 만한지 거른다: 한글 위주, 한 줄, 6~40자, 설명 투가 아닌 부탁/질문 한 문장.
  function cleanModelLine(s) {
    let t = String(s || '').split(/\r?\n/).map((x) => x.trim()).find(Boolean) || '';
    t = t.replace(/^["'`「『\-*\d.)\s]+|["'`」』\s]+$/g, '').trim();
    if (t.length < 6 || t.length > 40) return '';
    const ko = (t.match(/[가-힣]/g) || []).length;
    if (ko < t.length * 0.4) return '';
    if (/[{}<>\[\]]|https?:/.test(t)) return '';
    return t;
  }

  const api = { POOL, ALL, pickThree, nextStep, cleanModelLine };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof window !== 'undefined') window.PolySuggest = api;
})();
