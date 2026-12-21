'use strict';
// 12-07 자료 창고 — 질문을 검색어로: 한영 용어집(내려받기 없음) + (선택) 작은 모델에게 영어 검색어로 바꾸게 하기
const { GLOSSARY } = require('./glossary');

// 용어집: 질문에 한글 표현이 들어 있으면 영어 낱말을 더한다(긴 표현부터 맞춘다)
const KEYS = Object.keys(GLOSSARY).sort((a, b) => b.length - a.length);
const HANGUL = /\p{Script=Hangul}/u;
function startsWord(s, k) { for (let i = s.indexOf(k); i >= 0; i = s.indexOf(k, i + 1)) if (i === 0 || !HANGUL.test(s[i - 1])) return true; return false; }
function glossaryTerms(q) {
  const s = String(q || '').replace(/\s+/g, ' '); const out = []; let rest = s;
  for (const k of KEYS) {
    const latin = /^[A-Za-z0-9]+$/.test(k);
    // 한글 표현은 낱말 첫머리에서만(뒤에 조사는 붙어도 됨). '플레이어' 안의 '레이어'처럼 낱말 가운데 걸리는 것을 막는다
    const hit = latin ? new RegExp(`(^|[^A-Za-z0-9])${k}($|[^A-Za-z0-9])`).test(rest) : startsWord(rest, k);
    if (hit) { out.push(...GLOSSARY[k].split(/\s+/)); if (!latin) rest = rest.split(k).join(' '); }
  }
  return [...new Set(out)];
}

// 모델(Quartz 0.8B, 이미 CPU 에서 도는 라우터)에게 영어 API 검색어로 바꾸게 하기. 실패하면 빈 목록
async function modelTerms(q, { url = 'http://127.0.0.1:18991', timeoutMs = 4000 } = {}) {
  if (!/\p{Script=Hangul}/u.test(q)) return [];
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const r = await fetch(url + '/v1/chat/completions', { method: 'POST', signal: ctl.signal, headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ temperature: 0, max_tokens: 40, chat_template_kwargs: { enable_thinking: false },
        messages: [{ role: 'system', content: 'Convert the Korean programming question into 2-6 English Unity/C# API search keywords (class and method names). Output only the keywords separated by spaces.' },
          { role: 'user', content: '리지드바디에 힘을 줘서 점프' }, { role: 'assistant', content: 'Rigidbody AddForce jump' },
          { role: 'user', content: '문자열을 숫자로 바꾸기' }, { role: 'assistant', content: 'int Parse TryParse string' },
          { role: 'user', content: q }] }) });
    const j = await r.json(); const txt = (j.choices && j.choices[0].message.content) || '';
    return [...new Set((txt.match(/[A-Za-z][A-Za-z0-9_]*/g) || []).slice(0, 8))];
  } catch { return []; } finally { clearTimeout(t); }
}

async function expand(q, { glossary = true, model = false, url } = {}) {
  const g = glossary ? glossaryTerms(q) : [];
  const m = model ? await modelTerms(q, { url }) : [];
  return { terms: [...new Set([...g, ...m])], glossary: g, model: m };
}

module.exports = { expand, glossaryTerms, modelTerms };
