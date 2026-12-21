'use strict';
// 12-07 자료 창고 -> 헤드 연결: 질문마다 창고에서 상위 조각 몇 개를 골라 프롬프트에 붙이고, 답 아래 '참고 자료'로 보여 줄 목록을 만든다.
//   언제: 헤드에 분류가 정해져 있고(Cyan=개발), 질문이 API 와 이어지는 말일 때(용어집·모델이 영어 낱말을 냈거나, 질문에 영어 이름이 있을 때)
//   얼마나: 조각 3개, 합 4500자(약 1500토큰). 형식 하나짜리 큰 조각은 질문 낱말이 든 멤버 줄 근처만 잘라 낸다.
const { terms } = require('./pack');

// 헤드별 기본 분류. 없는 헤드(Crimson 등)는 맞는 팩이 생길 때까지 붙이지 않는다.
const HEAD_CATEGORIES = { cyan: ['개발'], violet: ['개발'], crimson: ['개발'], jade: ['일반지식'], amber: ['일반지식', '개발/웹', '개발/C++', '개발/C#', '개발/Python', '개발/Rust', '개발/Go', '개발/Kotlin', '개발/Swift', '개발/Lua', '개발/SQL', '개발/Dart', '개발/Java', '개발/Julia', '개발/Elixir', '개발/도구'] }; // '개발' = 개발/Unity·개발/C#·개발/내 자료 모두

// 큰 조각에서 질문 낱말과 이름이 같은 멤버 줄부터 max 자. 못 찾으면 앞에서부터
function focus(text, words, max) {
  if (text.length <= max) return text;
  const lines = text.split('\n'); let at = -1;
  for (let i = 1; i < lines.length && at < 0; i++) { const m = /^([A-Za-z_][A-Za-z0-9_]*)(?:\(| \[)/.exec(lines[i]); if (m && words.has(m[1].toLowerCase())) at = i; }
  if (at < 0) return text.slice(0, max) + '…';
  const head = lines[0]; const rest = lines.slice(at).join('\n');
  return `${head}\n…\n${rest.slice(0, max - head.length - 4)}${rest.length > max - head.length - 4 ? '…' : ''}`;
}

// 12-08 답하는 법(시험 strict2: 자료에 없는 이름을 지어내는 것이 절반으로 줄고 정답률은 그대로. '자료에 없는 건 답 못 함' 식 엄격안은 무관한 자료가 붙을 때 답을 거부해서 뺐다)
const HOWTO = '\n\n[답하는 법] 위 자료가 질문과 관련 있으면 자료에 적힌 이름·시그니처·숫자만 쓰고, 자료에 없는 함수·클래스·옵션 이름을 기억으로 덧붙이지 마세요. 자료가 질문과 관련 없으면 자료는 무시하고 아는 대로 답하되, 확실하지 않은 함수·옵션 이름은 쓰지 마세요.';

// 붙일지: 영어 검색어(용어집·모델)가 나왔거나 질문에 영어 이름(2글자 이상)이 있으면
const GENERIC = new Set('explain describe terms say hi hello hey how are you your today one short line lines what whats is the of me tell joke jokes test phone please thanks thank help can could would should give make write explain tip tips example examples about this that these those there here why when where who which with without from into just some any all very more most less best good bad new old big small simple easy hard quick fast slow time day week month year thing things way ways like want need know think see look use used using get got set let try run runs name names list item items one two three four five first last next previous word words sentence korean english capital country city france paris seoul helpful lot morning night evening great nice cool awesome sorry bob alice hello hey yes no ok okay'.split(' '));
// 12-08 위키 뜻 검색(bge-m3) 유사도 기준: 시험에서 맞는 문서 0.64~0.73, 엉뚱한 것 0.60 이하
const WIKI_SIM = 0.64;
const WSTOP = new Set('who whom whose what which when where why how was were is are am be been the a an of in on at to for from by with about do does did tell me us you explain describe define meaning mean means please can could would should i my your it its this that these those there here and or'.split(' '));
function wants(query, extra) { return (extra && extra.length > 0) || /[A-Za-z][A-Za-z0-9_]{1,}/.test(String(query || '')); }

// store: kb/store.create() 결과. extra: expand() 가 낸 영어 낱말
function buildContext(store, query, opt = {}) {
  const { head, extra = [], limit = 2, maxChars = 3000, categories, qvec = null, prefer = null } = opt;
  const cats = categories || HEAD_CATEGORIES[head];
  // 12-07 언어 짐작(kb/lang.js): 그 언어 분류가 목록에 있으면 먼저 거기서만 찾고, 쓸 만한 게 없으면 전체로 다시 찾는다
  if (prefer && cats && cats.includes(prefer)) { const r = buildContext(store, query, { ...opt, categories: [prefer], prefer: null }); if (r.text || opt.preferOnly) return r; }   // preferOnly: 질문에 언어가 분명하면 못 찾아도 다른 언어 자료로 번지지 않는다(엉뚱한 자료 방지)
  // 12-08 일반지식(위키백과) 분류가 있으면 한국어만 있는 질문도 찾는다(개발 자료는 여전히 영어 낱말이 있어야 붙음)
  const general = !!(cats && cats.includes('일반지식'));
  if (!cats || !store || !(wants(query, extra) || (general && /\p{Script=Hangul}{2,}/u.test(String(query))))) return { text: '', refs: [] };
  let hits = [];
  try {
    if (general) {
      // 12-08 개발 자료와 일반지식을 따로 찾는다. 일반지식은 "who was …?" 같은 의문 낱말이 순위를 망치므로(BM25) 빼고 찾는다.
      const dev = cats.filter((c) => c !== '일반지식');
      if (dev.length) hits = store.search(String(query), { categories: dev, limit, extra, qvec });
      const wq = String(query).split(/\s+/).map((w) => w.replace(/[?？.!,"']/g, '')).filter((w) => w && !WSTOP.has(w.toLowerCase())).join(' ');
      // 인사·잡담은 위키를 찾지 않는다("안녕하세요 반가워요" -> '안녕하세요 하느님' 같은 엉뚱한 문서 방지)
      const chat = /^(?:\s|[?？.!,~ㅎㅋㅠㅜ]|안녕\S*|반가\S*|고마\S*|감사\S*|미안\S*|죄송\S*|잘\s*가\S*|잘\s*지\S*|하이|헬로|ㅎㅇ|수고\S*|좋은\s*아침|굿\S*)+$/u.test(String(query).trim());
      if (wq && !chat) {
        const wh = store.search(wq, { categories: ['일반지식'], limit: Math.max(limit, 40), extra: [], qvec });
        // 제목이 질문과 똑같으면 맨 앞으로(BM25 는 제목 일치를 따로 치지 않아서 "Paris" 질문에 "Paris Commune" 이 앞서는 일을 막는다)
        const qs = new Set(terms(wq));
        for (const h of wh) { const ht = terms(h.heading || ''); const cov = ht.length ? ht.filter((t) => qs.has(t)).length / ht.length : 0; h.score -= (ht.length && ht.length === qs.size && cov === 1) ? 60 : cov === 1 ? 8 : 0; }
        wh.sort((a, b) => a.score - b.score); hits = hits.concat(wh.slice(0, limit));
      }
      hits.sort((a, b) => a.score - b.score);
    } else hits = store.search(String(query), { categories: cats, limit, extra, qvec });
  } catch { return { text: '', refs: [] }; }
  if (!hits.length) return { text: '', refs: [] };
  const words = new Set(terms(`${query} ${extra.join(' ')}`).filter((t) => /^[a-z]/.test(t)));
  // 12-07 관련성 문: 인사·잡담("say hi", "tell me a joke")에는 영어 낱말이 있어도 자료를 붙이지 않는다. 소제목에 질문의 기술 낱말이 있거나, 본문 앞부분에 서로 다른 기술 낱말이 둘 이상 있어야 통과.
  const sig = [...words].filter((w) => w.length > 1 && !GENERIC.has(w));
  // 위키백과 조각: 문서 제목의 글자쌍이 질문에 60% 이상 들어 있어야 통과("세종대왕은 언제…" -> 세종대왕). 인사말·잡담에 엉뚱한 문서가 붙지 않게.
  const qterms = new Set(terms(String(query)));
  const stripQ = String(query).split(/\s+/).map((w) => w.replace(/[?？.!,"']/g, '')).filter((w) => w && !WSTOP.has(w.toLowerCase())).join(' ');
  const sq = new Set(terms(stripQ));
  // 제목 글자쌍의 60% 이상이 질문에 있어야 통과("Mozart" 가 "Wolfgang Amadeus Mozart" 에 붙는 느슨한 규칙은 "hello" -> "Hello, Dolly!" 같은 엉뚱한 자료를 붙여서 뺌)
  const wikiRel = (h) => { if (h.sim != null && h.sim >= WIKI_SIM) return true; const ht = terms(h.heading || h.doc || ''); if (!ht.length) return false; const hs = new Set(ht); return ht.filter((t) => qterms.has(t)).length / ht.length >= 0.6; };
  const relevant = (h) => {
    if (/^wiki-/.test(h.pack || '')) return wikiRel(h);
    if (!sig.length) return false;
    const ht = new Set(terms(`${h.heading || ''} ${h.title || ''} ${h.doc || ''}`)); if (sig.some((w) => ht.has(w))) return true;
    const r = store.read(h.pack, h.id); if (!r) return false; const bt = new Set(terms(String(r.text).slice(0, 900))); return sig.filter((w) => bt.has(w)).length >= 2;
  };
  hits = hits.filter(relevant);
  // 위키 문서가 질문과 제목이 똑같으면(또는 별칭이 본문에 붙은 문서가 맨 위면) 이름만 비슷한 다른 위키 문서("세종" 뒤의 "DDG-991 세종대왕")는 붙이지 않는다
  if (hits.length > 1 && /^wiki-/.test(hits[0].pack || '')) {
    const top = terms(hits[0].heading || ''); const topExact = top.length && top.every((t) => sq.has(t)) && top.length >= sq.size - 1;
    const aliasTop = hits[0].score < 0 || topExact;
    if (aliasTop) hits = hits.filter((h, i) => i === 0 || !/^wiki-/.test(h.pack || ''));
  }
  hits = hits.slice(0, limit);
  if (!hits.length) return { text: '', refs: [] };
  hits = hits.filter((h, i) => i === 0 || h.score / hits[0].score >= 0.35); // 맨 위보다 많이 약한 조각은 붙이지 않는다
  // 같은 문서의 조각 여럿은 한 항목으로 합친다(출처 목록에 같은 이름이 두 번 나오지 않게)
  const groups = []; for (const h of hits) { const g = groups.find((x) => x.pack === h.pack && x.doc === h.doc); if (g) g.hits.push(h); else groups.push({ pack: h.pack, doc: h.doc, hits: [h] }); }
  const per = Math.floor(maxChars / hits.length);
  const refs = [], parts = [];
  for (const g of groups) {
    const h = g.hits[0]; const texts = g.hits.map((x) => store.read(x.pack, x.id)).filter(Boolean).map((r) => focus(r.text, words, per));
    if (!texts.length) continue;
    const n = refs.length + 1;
    parts.push(`[${n}] ${h.packName} · ${h.heading || h.doc}\n${texts.join('\n…\n')}`);
    // 위키백과 조각은 실제 문서 주소를 같이 준다(사용자가 직접 확인할 수 있게)
    const wl = /^wiki-(simple|ko)$/.exec(h.pack || ''); const wt = String(h.heading || h.doc || '').replace(/^[^/]*\//, '');
    const url = wl && wt ? `https://${wl[1] === 'ko' ? 'ko' : 'simple'}.wikipedia.org/wiki/${encodeURIComponent(wt.replace(/ /g, '_'))}` : '';
    refs.push({ n, pack: h.pack, packName: h.packName, id: h.id, doc: h.doc, heading: h.heading || h.doc, date: h.date || '', ...(url ? { url } : {}) });
  }
  if (!parts.length) return { text: '', refs: [] };
  const text = '[참고 자료 — 이 컴퓨터의 자료 창고에서 질문과 가까운 것을 찾아 붙임. 사용자가 쓴 글이 아님. 질문과 관련 있을 때만 쓰고, 기억과 다르면 자료를 따르세요. 관련 없으면 무시하세요.]\n' + parts.join('\n\n') + HOWTO;
  return { text, refs };
}

// 에이전트 unity.doc 도구용: 영어 이름 질문("Rigidbody.AddForce") -> 개발 팩에서 조각 3개, 각 600자 안팎. 용어집만(모델 안 씀, 동기)
function docText(store, query, { limit = 3, per = 600 } = {}) {
  if (!store) return '';
  const q = String(query || '').replace(/\./g, ' ');
  let extra = []; try { extra = require('./query').glossaryTerms(q); } catch { /* 없음 */ }
  let hits = []; try { hits = store.search(q, { categories: ['개발'], limit, extra }); } catch { return ''; }
  const words = new Set(terms(`${q} ${extra.join(' ')}`).filter((t) => /^[a-z]/.test(t)));
  return hits.map((h) => { const r = store.read(h.pack, h.id); return r ? `[${h.packName} · ${h.heading || h.doc}]\n${focus(r.text, words, per)}` : ''; }).filter(Boolean).join('\n\n');
}

module.exports = { HEAD_CATEGORIES, buildContext, docText, focus, wants };
