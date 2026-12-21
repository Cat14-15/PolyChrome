'use strict';

// Amber's answer loop: the model may call web_search / read_page, we run the tool, feed the result back, and repeat
// until it answers in plain text. Used by both the app and the offline evaluation (amber/eval.js).
const web = require('./web');

const TOOLS = [
  { type: 'function', function: { name: 'web_search', description: '인터넷에서 검색한다(최신 소식·가격·버전·뉴스·일반 사실 모두). 위키백과 글이 필요하면 where=wikipedia, Unity API(클래스·함수 이름)는 Unity 공식 문서, C#/.NET 은 Microsoft Learn 에서 찾는다. 확실하지 않은 사실, 숫자, 날짜, 최신 정보, API 사용법은 반드시 이 도구로 확인한다.',
    parameters: { type: 'object', properties: { query: { type: 'string', description: '검색어 (핵심 단어 위주, 짧게. API 는 Rigidbody.AddForce 처럼 영어 이름)' }, where: { type: 'string', enum: ['auto', 'wikipedia', 'unity', 'dotnet'], description: '어디서 찾을지 (기본 auto)' } }, required: ['query'] } } },
  { type: 'function', function: { name: 'read_page', description: '웹 페이지 주소(URL)를 열어 본문을 읽는다. 검색 결과의 주소나 사용자가 준 주소만 연다.',
    parameters: { type: 'object', properties: { url: { type: 'string', description: 'http 또는 https 주소' } }, required: ['url'] } } },
];

const POLICY = [
  '당신은 Polychrome Amber입니다. 일반 대화, 질문 답변, 웹 조사, 문서 정리를 돕습니다. 한국어로 간결하게 답하세요.',
  '규칙:',
  '1. 인사, 잡담, 간단한 계산, 번역, 글쓰기, 코드 설명처럼 도구가 필요 없는 요청은 바로 답하세요.',
  '2. 연도, 날짜, 숫자, 인물, 사건, 최신 정보처럼 사실 확인이 필요한 질문은 기억으로 답하지 말고 먼저 web_search로 확인하세요.',
  '3. 도구 결과에 있는 내용만 근거로 답하고, 답 끝에 출처 주소를 적으세요.',
  '4. 도구로도 근거를 찾지 못하면 지어내지 말고 "찾지 못했습니다"라고 말하세요.',
  '5. 이모지와 장식 기호는 쓰지 마세요.',
  '6.' + require('./heads').COMPANY + ' 만든 회사·제작사·이 앱이나 당신에 대한 질문은 웹 검색 없이 바로 답하세요.',
].join('\n');

// A small yes/no decision is much easier for a 9B model than deciding spontaneously to call a tool.
async function needsSearch(base, text, signal, kw = (t) => ({ enable_thinking: t })) {
  const prompt = `다음 요청에 답하려면 웹 검색이 필요한지 판단하세요.
- SEARCH: 연도, 날짜, 숫자, 인물, 사건, 정의, 최신 정보 등 사실 확인이 필요한 질문
- DIRECT: 인사, 잡담, 감사, 계산, 번역, 문장 다듬기, 코드 작성·설명, 자기소개, 이 앱·당신·만든 회사(CELNUA)에 대한 질문, 농담
- DIRECT: 올린 파일·첨부 자료로 하는 일(합치기·요약·정리·변환·표로 만들기), 이 앱에서 무언가 만들어 달라는 부탁, 방금 대화에 이어 짜증 섞어 되묻거나 다시 부탁하는 말("~라니까?", "아니 ~해달라고")처럼 새로 알아볼 사실이 없는 말
요청: ${text.slice(0, 500)}
한 단어(SEARCH 또는 DIRECT)로만 답하세요.`;
  const res = await fetch(`${base}/v1/chat/completions`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, signal,
    body: JSON.stringify({ messages: [{ role: 'user', content: prompt }], max_tokens: 4, temperature: 0, chat_template_kwargs: kw(false) }) });
  if (!res.ok) return false;
  const j = await res.json();
  return /SEARCH/i.test(j.choices?.[0]?.message?.content || '');
}

// llama-server ignores tool_choice, so when a search is needed the app performs the first search itself: the model only
// writes the search words, then answers from the results it is given.
async function writeQuery(base, text, signal, kw = (t) => ({ enable_thinking: t })) {
  const prompt = `다음 질문에 답하기 위해 인터넷 검색창에 넣을 핵심 검색어를 한 줄로만 쓰세요. 질문 문장을 그대로 쓰지 말고 핵심 명사 위주로 2~4단어로 쓰세요.
질문: ${text.slice(0, 300)}
검색어:`;
  try {
    const res = await fetch(`${base}/v1/chat/completions`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, signal,
      body: JSON.stringify({ messages: [{ role: 'user', content: prompt }], max_tokens: 24, temperature: 0, chat_template_kwargs: kw(false) }) });
    if (!res.ok) return text;
    const q = ((await res.json()).choices?.[0]?.message?.content || '').split('\n')[0].replace(/^["'`\s]+|["'`\s.]+$/g, '').trim();
    return q && q.length <= 80 ? q : text;
  } catch { return text; }
}

// 12-08 지금 시각(한국)을 함께 알려 줘서, 시세·뉴스 답에 "몇 시 기준"을 적게 한다
const nowKst = () => new Date().toLocaleString('ko-KR', { timeZone: 'Asia/Seoul', hour12: false, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
const TOOL_NOTE = () => `\n\n[안내] 지금 시각(한국) ${nowKst()}. 위 결과에 답이 있으면 그 내용만 사용해 답하고 출처 주소를 적으세요. 시세·뉴스처럼 바뀌는 값은 페이지에 적힌 기준 시각(없으면 "검색 시점")을 함께 쓰세요. 없으면 지어내지 말고 "찾지 못했습니다"라고 답하세요.`;

// 12-08 검색 결과 위쪽 페이지를 앱이 직접 열어 본문을 붙인다(검색 요약은 묵을 수 있어서). 바뀌는 정보(시세·뉴스·오늘)면 2개, 아니면 1개.
const FRESH = /오늘|지금|현재|최신|실시간|시세|주가|지수|환율|가격|날씨|뉴스|속보|순위|결과|today|now|latest|current|price|weather|news/i;
async function readTop(results, query) {
  const n = FRESH.test(query || '') ? 2 : 1;
  const pick = results.filter((r) => r.url && !/wikipedia\.org/.test(r.url)).slice(0, n);
  const reads = await Promise.all(pick.map(async (r) => {
    try {
      const p = await Promise.race([web.fetchPage(r.open || r.url, { maxChars: 1800, render: !!r.open }), new Promise((_, rej) => setTimeout(() => rej(new Error('시간 초과')), 14000))]);
      return `[본문 읽음] ${p.title || r.title}
주소: ${p.url}
${p.text}`;
    } catch { return ''; }
  }));
  const got = reads.filter(Boolean); return got.length ? '\n\n' + got.join('\n\n') : '';
}

async function exec(call, webOptions) {
  let args;
  try { args = JSON.parse(call.function.arguments || '{}'); } catch { return { ok: false, text: '도구 인자가 올바른 JSON이 아닙니다.' }; }
  try {
    if (call.function.name === 'web_search') {
      const results = await web.search(args.query, { ...webOptions, where: args.where });
      let text = web.formatResults(results);
      if (webOptions.readPages !== false && results.length && !args.where) text += await readTop(results, args.query);
      return { ok: true, text, results };
    }
    if (call.function.name === 'read_page') {
      const page = await web.fetchPage(args.url, { maxChars: 3500 });
      return { ok: true, text: `제목: ${page.title}
주소: ${page.url}

${page.text}`, page };
    }
    return { ok: false, text: `알 수 없는 도구입니다: ${call.function.name}` };
  } catch (e) {
    return { ok: false, text: `도구 오류: ${e.message}` };
  }
}

// 12-06 Qwen4 는 도구 호출을 글(XML)로 쓰기도 한다: <tool_call><function=web_search><parameter=query>…</parameter></function></tool_call>
// 서버가 못 알아들으면 여기서 읽는다(JSON 형식 {"name":..,"arguments":..} 도 받는다).
function parseTextCalls(content, base = 0) {
  const out = [];
  for (const m of content.matchAll(/<tool_call>([\s\S]*?)(?:<\/tool_call>|$)/g)) {
    const body = m[1].trim(); let name = '', args = {};
    const fn = /(?:<function)?=([\w.]+)>/.exec(body);
    if (fn) { name = fn[1]; for (const p of body.matchAll(/<parameter=(\w+)>([\s\S]*?)<\/parameter>/g)) args[p[1]] = p[2].trim(); }
    else { try { const j = JSON.parse(body); name = j.name || ''; args = j.arguments || j.args || {}; } catch { /* not a call */ } }
    if (name) out.push({ id: `call_text_${base}_${out.length}`, type: 'function', function: { name, arguments: JSON.stringify(args) } });
  }
  return out;
}

// Returns { text, trace } where trace lists every tool call: { name, args, ok, resultChars }.
async function runAmber({ base, messages, system = POLICY, webEnabled = true, webOptions = {}, maxCalls = 3, maxTokens = 1024, thinking = false, gate = true, signal, onDelta, onTool, run = exec, kw = (t) => ({ enable_thinking: t }) }) {
  const msgs = [{ role: 'system', content: system }, ...messages];
  const trace = [];
  let text = '';
  const lastUser = [...messages].reverse().find((m) => m.role === 'user')?.content || '';
  let forceFirst = false;
  if (webEnabled && gate && lastUser) forceFirst = await needsSearch(base, lastUser, signal, kw).catch(() => false);
  if (forceFirst) {
    const query = await writeQuery(base, lastUser, signal, kw);
    const call = { id: 'call_forced_0', type: 'function', function: { name: 'web_search', arguments: JSON.stringify({ query }) } };
    if (onTool) onTool({ phase: 'start', name: 'web_search', args: call.function.arguments });
    const out = await run(call, webOptions);
    trace.push({ name: 'web_search', args: { query }, ok: out.ok, resultChars: out.text.length, text: out.text, forced: true });
    if (onTool) onTool({ phase: 'done', name: 'web_search', ok: out.ok });
    msgs.push({ role: 'assistant', content: '', tool_calls: [call] }, { role: 'tool', tool_call_id: call.id, content: out.text.slice(0, 6500) + TOOL_NOTE() });
  }
  let nudged = false;
  for (let step = 0; step <= maxCalls; step++) {
    const offerTools = webEnabled && trace.length < maxCalls;
    const res = await fetch(`${base}/v1/chat/completions`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, signal,
      body: JSON.stringify({ messages: msgs, stream: true, temperature: 0.2, repeat_penalty: 1.08, max_tokens: maxTokens, chat_template_kwargs: kw(!!thinking),
        ...(offerTools ? { tools: TOOLS } : {}), ...(thinking ? { thinking_budget_tokens: 400 } : {}) }),
    });
    if (!res.ok) throw new Error(`서버 오류 ${res.status}: ${(await res.text()).slice(0, 300)}`);
    const calls = []; let content = ''; let emitting = false;
    const reader = res.body.getReader(); const dec = new TextDecoder(); let buf = '';
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
        if (!line.startsWith('data:')) continue;
        const data = line.slice(5).trim();
        if (data === '[DONE]') continue;
        let j; try { j = JSON.parse(data); } catch { continue; }
        const d = j.choices?.[0]?.delta;
        if (d?.content) {
          content += d.content;
          // 글로 쓴 도구 호출(<tool_call>…)은 화면에 흘리지 않는다
          if (!calls.length && onDelta) {
            if (emitting) onDelta(d.content);
            else { const t = content.trimStart(); if (!(t.startsWith('<tool_call') || (t.length < 11 && '<tool_call>'.startsWith(t)))) { emitting = true; onDelta(content); } }
          }
        }
        for (const tc of d?.tool_calls || []) {
          const c = calls[tc.index ?? 0] || (calls[tc.index ?? 0] = { id: tc.id || `call_${trace.length}_${calls.length}`, type: 'function', function: { name: '', arguments: '' } });
          if (tc.id) c.id = tc.id;
          if (tc.function?.name) c.function.name += tc.function.name;
          if (tc.function?.arguments) c.function.arguments += tc.function.arguments;
        }
      }
    }
    let made = calls.filter(Boolean);
    if (!made.length && /<tool_call/.test(content)) {
      made = offerTools ? parseTextCalls(content, trace.length) : [];
      if (!offerTools) {
        content = content.replace(/<tool_call>[\s\S]*?(<\/tool_call>|$)/g, '').trim();
        if (!content && !nudged) { nudged = true; step--; msgs.push({ role: 'user', content: '검색은 여기까지입니다. 위 도구 결과만으로 지금 답하세요. 근거가 없으면 찾지 못했다고 말하세요.' }); continue; }
      }
    }
    if (!made.length) { if (!emitting && content && onDelta) onDelta(content); text = content; break; }
    if (!calls.length) content = content.replace(/<tool_call>[\s\S]*?(<\/tool_call>|$)/g, '').trim();
    msgs.push({ role: 'assistant', content: content || '', tool_calls: made });
    for (const c of made) {
      if (onTool) onTool({ phase: 'start', name: c.function.name, args: c.function.arguments });
      const out = await run(c, webOptions);
      let args = {}; try { args = JSON.parse(c.function.arguments || '{}'); } catch { /* reported by exec */ }
      trace.push({ name: c.function.name, args, ok: out.ok, resultChars: out.text.length, text: out.text });
      if (onTool) onTool({ phase: 'done', name: c.function.name, ok: out.ok });
      msgs.push({ role: 'tool', tool_call_id: c.id, content: out.text.slice(0, 6500) + TOOL_NOTE() });
    }
  }
  return { text, trace };
}

module.exports = { needsSearch, runAmber, TOOLS, POLICY, parseTextCalls, __exec: exec };
