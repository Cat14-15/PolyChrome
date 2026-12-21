'use strict';

// Web tools for the Amber head: search and read a page. Everything here sends data off this computer, so the app only
// calls it when the user has switched web access on. The model controls the query and URLs, so URLs are validated hard.
const dns = require('dns').promises;
const net = require('net');

const UA = 'Polychrome/0.1 (local desktop assistant)';
const TIMEOUT_MS = 10000;
const MAX_BYTES = 1_500_000;
const MAX_REDIRECTS = 4;

function privateAddress(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
  }
  if (net.isIPv6(ip)) {
    const v = ip.toLowerCase();
    if (v.startsWith('::ffff:')) return privateAddress(v.slice(7));
    return v === '::1' || v === '::' || v.startsWith('fc') || v.startsWith('fd') || v.startsWith('fe8') || v.startsWith('fe9') || v.startsWith('fea') || v.startsWith('feb');
  }
  return true;
}

// Throws unless the URL is plain http(s) to a public address (no localhost, LAN, link-local, or credentials in the URL).
async function assertPublicUrl(raw) {
  let u;
  try { u = new URL(raw); } catch { throw new Error('올바른 주소가 아닙니다.'); }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('http/https 주소만 열 수 있습니다.');
  if (u.username || u.password) throw new Error('계정 정보가 들어간 주소는 열 수 없습니다.');
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) throw new Error('내부 주소는 열 수 없습니다.');
  const addrs = net.isIP(host) ? [{ address: host }] : await dns.lookup(host, { all: true });
  if (!addrs.length || addrs.some((a) => privateAddress(a.address))) throw new Error('내부 네트워크 주소는 열 수 없습니다.');
  return u;
}

async function request(raw, { headers = {}, accept } = {}) {
  let url = raw, retries = 0;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const u = await assertPublicUrl(url);
    const res = await fetch(u, { redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT_MS), headers: { 'User-Agent': UA, ...(accept ? { Accept: accept } : {}), ...headers } });
    if (res.status >= 300 && res.status < 400 && res.headers.get('location')) { url = new URL(res.headers.get('location'), u).toString(); continue; }
    if ((res.status === 429 || res.status === 503) && retries < 2) { // polite backoff when the service asks us to slow down
      retries++; hop--; await new Promise((r) => setTimeout(r, Math.min(4000, (Number(res.headers.get('retry-after')) || retries) * 1000))); continue;
    }
    return { res, finalUrl: u.toString() };
  }
  throw new Error('이동(리다이렉트)이 너무 많습니다.');
}

async function readLimited(res) {
  const reader = res.body.getReader();
  const chunks = []; let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > MAX_BYTES) { reader.cancel().catch(() => {}); break; }
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', middot: '·', hellip: '…', ndash: '–', mdash: '—', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”' };
const decode = (s) => s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
  if (e[0] === '#') { const n = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : ''; }
  return ENT[e.toLowerCase()] ?? m;
});

function htmlToText(html) {
  const title = decode((html.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [, ''])[1]).replace(/\s+/g, ' ').trim();
  let body = html.replace(/<!--[\s\S]*?-->/g, ' ').replace(/<(script|style|noscript|svg|template|iframe|form|nav|footer|header|aside)\b[\s\S]*?<\/\1>/gi, ' ');
  const main = body.match(/<(main|article)\b[^>]*>([\s\S]*?)<\/\1>/i);
  if (main && main[2].length > 400) body = main[2];
  const text = decode(body.replace(/<(br|\/p|\/div|\/li|\/tr|\/h[1-6]|\/pre|\/section|\/table)\b[^>]*>/gi, '\n').replace(/<[^>]+>/g, ' '))
    .replace(/[ \t\f\v]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  return { title, text };
}

// Reads one page and returns the main text, trimmed to what a small model can use.
let browser = null; // webbrowser.js 가 main 프로세스에서 넣어 준다(구글 검색·JS 페이지 읽기)
function setBrowser(b) { browser = b; }
async function fetchPage(rawUrl, opt = {}) {
  const { maxChars = 5000 } = opt;
  const viaBrowser = () => browser.render(rawUrl, { maxChars });
  if (browser && opt.render) return viaBrowser();               // 구글 이동 주소처럼 처음부터 브라우저가 필요한 경우
  try { const p = await fetchPagePlain(rawUrl, opt); if (p.text.length >= 250 || !browser) return p; } catch (e) { if (!browser) throw e; }
  return viaBrowser();                                           // 본문이 거의 없거나(자바스크립트 페이지) 막히면 실제 브라우저로
}
async function fetchPagePlain(rawUrl, { maxChars = 5000 } = {}) {
  const { res, finalUrl } = await request(rawUrl, { accept: 'text/html,text/plain;q=0.9,*/*;q=0.1' });
  if (!res.ok) throw new Error(`페이지를 불러오지 못했습니다 (HTTP ${res.status}).`);
  const type = (res.headers.get('content-type') || '').toLowerCase();
  if (!/text\/(html|plain)|application\/(xhtml|json)/.test(type)) throw new Error(`읽을 수 없는 형식입니다 (${type || '알 수 없음'}).`);
  const raw = (await readLimited(res)).toString('utf8');
  const { title, text } = /html/.test(type) ? htmlToText(raw) : { title: '', text: raw.trim() };
  if (!text) throw new Error('읽을 수 있는 본문이 없습니다.');
  return { url: finalUrl, title, text: text.length > maxChars ? text.slice(0, maxChars) + '\n…(이하 생략)' : text, truncated: text.length > maxChars };
}

const hasHangul = (s) => /[가-힣]/.test(s);

// Wikipedia's search needs every word to match, so a full question often returns nothing. Try the full query, then
// the query without question words, then shorter and shorter prefixes of the content words.
const FILLER = new Set(['뭐야', '뭐', '무엇', '누가', '누구', '언제', '어디', '어디야', '몇', '어떻게', '왜', '알려줘', '알려', '해줘', '이야', '야', '인가', '입니까', '인지', '있어', '였어', '됐어', '했어', '만들었어', '개발했어', '출시됐어', '나왔어', '처음', '정확히', '약', '좀']);
function queryVariants(query) {
  const words = query.replace(/[?？.!,"'()]/g, ' ').split(/\s+/).filter(Boolean);
  const content = words.filter((w) => !FILLER.has(w)).map((w) => w.replace(/(은|는|이|가|을|를|의|에|에서|으로|로|도|만|과|와)$/, (m, p, off) => (off >= 2 ? '' : m)));
  const out = [query];
  if (content.length && content.join(' ') !== query) out.push(content.join(' '));
  for (let n = Math.min(content.length - 1, 3); n >= 1; n--) out.push(content.slice(0, n).join(' '));
  return [...new Set(out.filter(Boolean))];
}

async function wikipedia(query, limit) {
  for (const variant of queryVariants(query)) {
    const found = await wikipediaOnce(variant, limit);
    if (found.length) return found;
  }
  return [];
}

async function wikipediaOnce(query, limit) {
  const langs = hasHangul(query) ? ['ko', 'en'] : ['en', 'ko'];
  for (const lang of langs) {
    const api = `https://${lang}.wikipedia.org/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(query)}&gsrlimit=${limit}` +
      `&prop=extracts|info&inprop=url&exintro=1&explaintext=1&exchars=700&format=json&formatversion=2`;
    const { res } = await request(api, { accept: 'application/json' });
    if (!res.ok) continue;
    const pages = (await res.json()).query?.pages || [];
    const out = pages.sort((a, b) => (a.index || 0) - (b.index || 0)).map((p) => ({ title: p.title, url: p.fullurl, snippet: (p.extract || '').replace(/\s+/g, ' ').trim(), source: `Wikipedia(${lang})` })).filter((r) => r.url && r.snippet);
    if (out.length) return out;
  }
  return [];
}

async function brave(query, limit, apiKey) {
  if (!apiKey) throw new Error('Brave Search API 키가 필요합니다.');
  const { res } = await request(`https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(query)}&count=${limit}`, { headers: { 'X-Subscription-Token': apiKey }, accept: 'application/json' });
  if (!res.ok) throw new Error(`검색 서비스 오류 (HTTP ${res.status}).`);
  const j = await res.json();
  return (j.web?.results || []).slice(0, limit).map((r) => ({ title: decode((r.title || '').replace(/<[^>]+>/g, '')), url: r.url, snippet: decode((r.description || '').replace(/<[^>]+>/g, '')), source: 'Brave' }));
}

// 12-08 Bing 검색 결과 쪽(키 없음). 검색 결과 HTML 에서 제목·주소·요약만 읽는다. 주소가 bing.com/ck/a 추적 주소면 실제 주소로 푼다.
const BING_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';
const plain = (h) => decode(String(h).replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
function bingRealUrl(h) {
  try {
    const u = new URL(h);
    if (/(^|\.)bing\.com$/.test(u.hostname) && u.pathname.startsWith('/ck/')) { const p = u.searchParams.get('u'); if (p && p.startsWith('a1')) return Buffer.from(p.slice(2).replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'); }
    return h;
  } catch { return h; }
}
function parseBing(html, limit) {
  const out = [];
  for (const blk of String(html).split(/<li class="b_algo"/).slice(1)) {
    const m = /<h2[^>]*>\s*<a[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/.exec(blk); if (!m) continue;
    const sn = /<p[^>]*>([\s\S]*?)<\/p>/.exec(blk);
    const url = bingRealUrl(m[1].replace(/&amp;/g, '&')); if (!/^https?:/.test(url)) continue;
    out.push({ title: plain(m[2]), url, snippet: (sn ? plain(sn[1]) : '').replace(/\s*…?\s*(자세히 읽기|Read more)\s*$/, ''), source: 'Bing' });
    if (out.length >= limit) break;
  }
  return out;
}
async function bing(query, limit) {
  const { res } = await request(`https://www.bing.com/search?q=${encodeURIComponent(query)}&setlang=${hasHangul(query) ? 'ko' : 'en'}`, { headers: { 'User-Agent': BING_UA, 'Accept-Language': 'ko-KR,ko;q=0.9,en;q=0.8' }, accept: 'text/html' });
  if (!res.ok) throw new Error(`검색 서비스 오류 (HTTP ${res.status}).`);
  return parseBing((await readLimited(res)).toString('utf8'), limit);
}

// 12-08 Daum(카카오) 통합검색(키 없음, 막히지 않음). 뉴스·블로그 글 묶음에서 제목·요약·주소를 읽는다. 한국어 소식에 강하다.
const plainNs = (h) => decode(String(h).replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim(); // 강조 태그(<b>)를 지울 때 공백을 넣지 않는다
function parseDaum(html, limit) {
  const out = [];
  for (const blk of String(html).split('<li data-docid=').slice(1)) {
    const links = [...blk.matchAll(/<a[^>]*href="(https?:[^"]+)"[^>]*>([\s\S]*?)<\/a>/g)].map((m) => ({ url: m[1].replace(/&amp;/g, '&'), text: plainNs(m[2]) })).filter((x) => x.text.length > 8);
    if (!links.length) continue;
    const dsc = /class="[^"]*(?:conts-desc|desc|dsc)[^"]*"[^>]*>([\s\S]*?)<\/(?:p|div|a)>/.exec(blk);
    const snippet = dsc ? plainNs(dsc[1]) : (links[1] ? links[1].text : '');
    if (out.some((o) => o.url === links[0].url)) continue;
    out.push({ title: links[0].text, url: links[0].url, snippet: snippet.slice(0, 300), source: 'Daum' });
    if (out.length >= limit) break;
  }
  return out;
}
async function daum(query, limit) {
  const { res } = await request(`https://search.daum.net/search?q=${encodeURIComponent(query)}&w=tot`, { headers: { 'User-Agent': BING_UA, 'Accept-Language': 'ko-KR,ko;q=0.9' }, accept: 'text/html' });
  if (!res.ok) throw new Error(`검색 서비스 오류 (HTTP ${res.status}).`);
  return parseDaum((await readLimited(res)).toString('utf8'), limit);
}

// provider: 'wikipedia' needs no key and is reliable but only covers encyclopedia topics;
// 'brave' covers the open web but needs the user's own API key. (DuckDuckGo's keyless HTML endpoint blocks scripted requests.)
// 12-06 Unity 공식 문서(ScriptReference): 'Rigidbody.AddForce' 같은 이름은 주소가 정해져 있어 바로 연다.
const API_NAME = /^[A-Z][A-Za-z0-9]*(?:\.[A-Za-z_][A-Za-z0-9_]*)?$/;
// 'Rigidbody linearVelocity Unity 6' 같은 글에서도 API 이름 후보를 뽑는다
function apiNames(query) {
  const q = String(query).replace(/\(\)/g, '');
  const out = [];
  for (const m of q.matchAll(/(?:^|[^A-Za-z0-9_])([A-Z][A-Za-z0-9]+)\.([A-Za-z_][A-Za-z0-9_]*)/g)) out.push(`${m[1]}.${m[2]}`);
  const w = q.split(/[\s,]+/).filter((x) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(x) && !/^(Unity|unity|C#|how|what|in|the|vs|and|to|use|deprecated|obsolete)$/.test(x));
  for (let i = 0; i + 1 < w.length; i++) if (/^[A-Z]/.test(w[i]) && /^[a-z]/.test(w[i + 1]) || (/^[A-Z]/.test(w[i]) && /^On[A-Z]/.test(w[i + 1]))) out.push(`${w[i]}.${w[i + 1]}`);
  for (const x of w) if (/^[A-Z][a-z]+[A-Z]?\w*$/.test(x)) out.push(x);
  return [...new Set(out)].slice(0, 4);
}
async function unityDocs(query) {
  for (const name of apiNames(query)) { const r = await unityDocsOne(name); if (r.length) return r; }
  return [];
}
async function unityDocsOne(name) {
  if (!API_NAME.test(name)) return [];
  const tries = [name, name.replace('.', '-')];
  for (const t of tries) {
    const url = `https://docs.unity3d.com/ScriptReference/${t}.html`;
    try { const p = await fetchPage(url, { maxChars: 1600 }); if (p.text && !/page not found|404/i.test(p.title)) return [{ title: p.title || name, url: p.url, snippet: p.text.replace(/\s+/g, ' ').slice(0, 1200), source: 'Unity 문서' }]; } catch { /* next */ }
  }
  return [];
}
// Microsoft Learn 검색(C#/.NET, 키 필요 없음)
async function msLearn(query, limit) {
  const { res } = await request(`https://learn.microsoft.com/api/search?search=${encodeURIComponent(query)}&locale=en-us&$top=${limit}`, { accept: 'application/json' });
  if (!res.ok) return [];
  const j = await res.json();
  return (j.results || []).slice(0, limit).map((r) => ({ title: r.title, url: r.url, snippet: String(r.description || '').replace(/\s+/g, ' '), source: 'Microsoft Learn' }));
}

// 12-08 키 없이 쓰는 공개 실시간 자료: 환율(Frankfurter, 유럽중앙은행 일별 기준), 날씨(Open-Meteo). 검색 요약보다 정확하고 빠르다.
const CUR = { 달러: 'USD', 미국달러: 'USD', usd: 'USD', 엔: 'JPY', 엔화: 'JPY', 일본엔: 'JPY', jpy: 'JPY', 유로: 'EUR', eur: 'EUR', 위안: 'CNY', 위안화: 'CNY', cny: 'CNY', 파운드: 'GBP', gbp: 'GBP' };
function liveKind(q) {
  const t = String(q || '');
  if (/환율/.test(t) || /(달러|엔화|유로|위안|파운드|usd|jpy|eur|cny|gbp)\s*(가격|얼마|시세)/i.test(t)) {
    const m = t.toLowerCase().match(/미국달러|달러|엔화|일본엔|유로|위안화|위안|파운드|usd|jpy|eur|cny|gbp|엔/); return { kind: 'fx', cur: CUR[m ? m[0] : '달러'] || 'USD' };
  }
  if (/날씨|기온|강수|비\s*(와|오|올)|눈\s*(와|오|올)|weather/i.test(t)) {
    const stop = /^(오늘|내일|지금|현재|날씨|기온|어때|어떄|알려줘|알려|좀|은|는|이|가|의|에|맑아|추워|더워|비|눈|와|올까|오나|weather|today|now|in|the)$/i;
    const words = t.replace(/[?？.!,]/g, ' ').split(/\s+/).filter(Boolean).map((w) => w.replace(/(의|에서|에|날씨|은|는|이|가)$/, '')).filter((w) => w && !stop.test(w));
    return { kind: 'weather', city: words[0] || '서울' };
  }
  return null;
}
async function jsonGet(url) { const { res } = await request(url, { accept: 'application/json' }); if (!res.ok) throw new Error(`HTTP ${res.status}`); return JSON.parse((await readLimited(res)).toString('utf8')); }
async function liveFacts(query) {
  const k = liveKind(query); if (!k) return [];
  try {
    if (k.kind === 'fx') {
      const j = await jsonGet(`https://api.frankfurter.app/latest?from=${k.cur}&to=KRW`);
      const v = j.rates && j.rates.KRW; if (!v) return [];
      return [{ title: `환율 ${k.cur}/KRW (Frankfurter · 유럽중앙은행 기준)`, url: 'https://www.frankfurter.app', snippet: `1 ${k.cur} = ${v.toLocaleString('ko-KR')} KRW · 기준일 ${j.date} (은행 고시·실시간 매매기준율과 조금 다를 수 있음)`, source: '환율 API' }];
    }
    const g = await jsonGet(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(k.city)}&count=1&language=ko`);
    const c = g.results && g.results[0]; if (!c) return [];
    const w = await jsonGet(`https://api.open-meteo.com/v1/forecast?latitude=${c.latitude}&longitude=${c.longitude}&current=temperature_2m,apparent_temperature,relative_humidity_2m,precipitation,weather_code,wind_speed_10m&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max&timezone=auto&forecast_days=1`);
    const n = w.current || {}; const d = w.daily || {};
    return [{ title: `${c.name}${c.country ? ' (' + c.country + ')' : ''} 현재 날씨 (Open-Meteo)`, url: 'https://open-meteo.com', snippet: `지금(${String(n.time || '').replace('T', ' ')} 현지) 기온 ${n.temperature_2m}도, 체감 ${n.apparent_temperature}도, 습도 ${n.relative_humidity_2m}%, 강수 ${n.precipitation}mm, 바람 ${n.wind_speed_10m}km/h, 날씨코드 ${n.weather_code}(WMO). 오늘 최고 ${d.temperature_2m_max && d.temperature_2m_max[0]}도 / 최저 ${d.temperature_2m_min && d.temperature_2m_min[0]}도, 강수확률 최대 ${d.precipitation_probability_max && d.precipitation_probability_max[0]}%`, source: '날씨 API' }];
  } catch { return []; }
}

// 구글(실제 브라우저) -> Bing -> 위키백과 순. 앞이 막히거나 비면 다음으로.
async function searchAuto(q, limit) {
  if (browser) { try { const r = await browser.google(q, limit); if (r.length) return r; } catch { /* 다음 */ } }
  try { const r = await bing(q, limit); if (r.length) return r; } catch { /* 다음 */ }
  if (hasHangul(q)) { try { const r = await daum(q, limit); if (r.length) return r; } catch { /* 다음 */ } }
  return wikipedia(q, limit);
}
async function search(query, { provider = 'wikipedia', apiKey = '', limit = 4, where = 'auto' } = {}) {
  const q = String(query || '').trim().slice(0, 300);
  if (!q) throw new Error('검색어가 비어 있습니다.');
  if (provider === 'brave') return brave(q, limit, apiKey);
  if (where === 'unity') return unityDocs(q);
  if (where === 'dotnet') return msLearn(`${q} C#`, limit);
  if (where === 'auto' && apiNames(q).some((n) => n.includes('.'))) { const u = await unityDocs(q); if (u.length) return u; }
  if (provider === 'auto' && where !== 'wikipedia') {
    const live = where === 'auto' || !where ? await liveFacts(q) : [];
    if (live.length) { try { const r = await searchAuto(q, limit); return [...live, ...r].slice(0, limit + 1); } catch { return live; } }
    return searchAuto(q, limit);
  }
  if (provider === 'wikipedia' || provider === 'auto') return wikipedia(q, limit);
  throw new Error('알 수 없는 검색 서비스입니다.');
}

const formatResults = (rs) => rs.length
  ? rs.map((r, i) => `[${i + 1}] ${r.title}\n주소: ${r.url}\n${r.snippet}`).join('\n\n')
  : '검색 결과가 없습니다.';

module.exports = { parseDaum, liveKind, liveFacts, setBrowser, parseBing, bingRealUrl, apiNames, search, fetchPage, formatResults, htmlToText, assertPublicUrl, privateAddress };
