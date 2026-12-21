'use strict';
// 12-08 실제 크롬 엔진(Electron 숨은 창)으로 구글 검색 결과와 자바스크립트로 그려지는 페이지(시세·뉴스 등)를 읽는다.
// 웹 검색을 켰을 때만 쓰이고, 사용자 로그인·쿠키와 섞이지 않게 메모리 전용 세션을 쓴다. 안전장치:
//  - 모든 요청은 공개 주소(http/https)만 허용(내부망·localhost 차단, web.assertPublicUrl 과 같은 규칙), 이미지·영상·글꼴은 받지 않는다
//  - 권한 요청(카메라·위치·알림 등) 전부 거부, 파일 내려받기 거부, 새 창 거부, 노드 기능 없음(sandbox)
const { BrowserWindow, session } = require('electron');
const web = require('./web');

const PARTITION = 'polyweb'; // persist: 가 없으면 메모리 전용
let ses = null;
const okHost = new Map(); // 호스트 -> 허용 여부(60초 기억) : 요청마다 DNS 를 다시 보지 않게

function getSession() {
  if (ses) return ses;
  ses = session.fromPartition(PARTITION);
  ses.setPermissionRequestHandler((_wc, _perm, cb) => cb(false));
  ses.setPermissionCheckHandler(() => false);
  ses.on('will-download', (e) => e.preventDefault());
  ses.webRequest.onBeforeRequest(async (d, cb) => {
    try {
      let u; try { u = new URL(d.url); } catch { return cb({ cancel: true }); }
      if (u.protocol === 'data:' || u.protocol === 'blob:') return cb({});
      if (u.protocol !== 'http:' && u.protocol !== 'https:' && u.protocol !== 'ws:' && u.protocol !== 'wss:') return cb({ cancel: true });
      if (['image', 'media', 'font'].includes(d.resourceType)) return cb({ cancel: true });
      const key = u.hostname; const hit = okHost.get(key);
      if (hit && hit.t > Date.now()) return cb({ cancel: !hit.ok });
      let ok = true;
      try { await web.assertPublicUrl(u.protocol.startsWith('ws') ? d.url.replace(/^ws/, 'http') : d.url); } catch { ok = false; }
      okHost.set(key, { ok, t: Date.now() + 60000 });
      cb({ cancel: !ok });
    } catch { cb({ cancel: true }); }
  });
  return ses;
}

// 창 두 개까지 동시에
let active = 0; const waiters = [];
const acquire = () => new Promise((res) => { const go = () => { active++; res(); }; if (active < 2) go(); else waiters.push(go); });
const release = () => { active--; const n = waiters.shift(); if (n) n(); };

async function withWindow(url, fn, { timeout = 12000, settleMs = 1200 } = {}) {
  await acquire();
  const w = new BrowserWindow({ show: false, width: 1280, height: 900, webPreferences: { session: getSession(), sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false, spellcheck: false } });
  try {
    w.webContents.setUserAgent(w.webContents.getUserAgent().replace(/ Electron\/\S+/, '').replace(/ [Pp]olychrome\/\S+/, '')); // 'Electron' 표시를 빼서 보통 크롬처럼
    w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    w.webContents.on('will-navigate', (e, to) => { if (!/^https?:/i.test(to)) e.preventDefault(); });
    const t0 = Date.now();
    await Promise.race([
      new Promise((res) => { w.webContents.once('did-finish-load', res); w.webContents.once('did-fail-load', (_e, code, _d, _u, main) => { if (main && code !== -3) res(); }); w.loadURL(url).catch(() => {}); }),
      new Promise((res) => setTimeout(res, timeout)),
    ]);
    await new Promise((r) => setTimeout(r, Math.max(300, Math.min(settleMs, timeout - (Date.now() - t0)))));
    return await fn(w.webContents);
  } finally { try { w.destroy(); } catch { /* 이미 닫힘 */ } release(); }
}

// 페이지 안에서 돌리는 글(함수 글자로 넘겨서 \ 이스케이프 문제를 피한다)
function pageExtractGoogle() {
  const clean = (s) => (s || '').replace(/\s+/g, ' ').trim();
  const out = [];
  document.querySelectorAll('a h3').forEach((h) => {
    const a = h.closest('a'); if (!a) return;
    const box = h.closest('div[data-hveid]') || h.closest('div.g') || h.parentElement.parentElement;
    const sn = box && (box.querySelector('[data-sncf], .VwiC3b, [style*="-webkit-line-clamp"]') || null);
    let snippet = clean(sn ? sn.innerText : box ? box.innerText : '');
    const title = clean(h.textContent); if (snippet.startsWith(title)) snippet = clean(snippet.slice(title.length));
    const cite = box && box.querySelector('cite'); const citeText = clean(cite ? cite.innerText : '');
    out.push({ title, href: a.href, snippet: snippet.slice(0, 300), cite: citeText });
  });
  const body = clean(document.body ? document.body.innerText : '').slice(0, 300);
  return { url: location.href, n: out.length, out: out.slice(0, 8), body };
}
function pageExtractText() {
  const clean = (s) => (s || '').replace(/[ \t\f\v]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  const main = document.querySelector('article, main, [role=main]');
  let text = clean(main ? main.innerText : '');
  if (text.length < 400) text = clean(document.body ? document.body.innerText : '');
  return { url: location.href, title: clean(document.title), text: text.slice(0, 20000) };
}

// citeText("https ://finance.naver.com › sise › sise_index") -> 주소 글자. 구글 결과의 href 는 추적 주소라서 표시용 주소를 쓴다.
function citeToUrl(c) {
  const m = /^(https?)\s*:\/\/\s*([^\s›]+)\s*(?:›\s*(.*))?$/.exec(String(c || '').trim()); if (!m) return '';
  const segs = []; for (const x of (m[3] || '').split('›').map((y) => y.trim().replace(/\s+/g, '')).filter(Boolean)) { if (!/^[!-~]+$/.test(x)) break; segs.push(x); } // 한글 경로(표시용 이름)는 실제 주소가 아니므로 거기서 멈춘다
  const path = segs.join('/');
  return `${m[1]}://${m[2]}${path ? '/' + path : ''}`;
}

async function google(query, limit = 4) {
  const url = `https://www.google.com/search?hl=ko&gl=kr&num=10&q=${encodeURIComponent(query)}`;
  const f = `(${pageExtractGoogle.toString()})()`;
  const r = await withWindow(url, (wc) => wc.executeJavaScript(f), { settleMs: 900 });
  if (/\/sorry\/|consent\.google/.test(r.url) || /unusual traffic|로봇이 아닙니다|비정상적인 트래픽/.test(r.body)) throw new Error('구글이 자동 요청 확인을 요구했습니다.');
  return (r.out || []).slice(0, limit).map((x) => ({ title: x.title, url: citeToUrl(x.cite) || x.href, open: x.href, snippet: x.snippet, source: 'Google' })).filter((x) => x.title);
}

// JS 로 그려지는 페이지(시세 화면 등)를 실제 브라우저로 열어 본문 글을 얻는다. 열기 전 주소 검사는 web.assertPublicUrl.
async function render(rawUrl, { maxChars = 3500 } = {}) {
  await web.assertPublicUrl(rawUrl);
  const f = `(${pageExtractText.toString()})()`;
  const r = await withWindow(rawUrl, (wc) => wc.executeJavaScript(f), { timeout: 12000, settleMs: 1500 });
  if (!r.text) throw new Error('읽을 수 있는 본문이 없습니다.');
  await web.assertPublicUrl(r.url); // 이동한 끝 주소도 공개 주소여야 한다
  return { url: r.url, title: r.title, text: r.text.length > maxChars ? r.text.slice(0, maxChars) + '\n…(이하 생략)' : r.text, truncated: r.text.length > maxChars };
}

function init() { web.setBrowser({ google, render }); }

module.exports = { init, google, render, citeToUrl };
