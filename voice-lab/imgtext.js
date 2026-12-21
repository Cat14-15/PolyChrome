'use strict';
// 12-15 글자 얹기: 그림 모델(FLUX)은 글자를 못 써서 깨진다. 그림은 글자 없이 그리게 하고, 글자 내용·자리는 35B 가 그림을 보고 정하고,
// 실제 글씨는 숨은 창에서 글꼴로 찍는다(깨지지 않음). 이 파일에는 글 뽑기·자리 검증·찍기만 있고 모델 호출은 main.js 가 한다.
const fs = require('fs');

// 작가 모델 출력에서 TEXT: 줄(그림에 들어갈 문구)을 뽑고 본문에서는 뺀다.
function extractTexts(raw) {
  const texts = [];
  const rest = String(raw || '').replace(/^[ \t]*TEXT\d*:[ \t]*(.+)$/gim, (_, t) => {
    const s = t.trim().replace(/^["'“”‘’「」]+|["'“”‘’「」]+$/g, '').slice(0, 80);
    if (s && !/^(none|없음|-)$/i.test(s) && texts.length < 6) texts.push(s);
    return '';
  });
  return { texts, rest };
}

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

// 35B 가 준 자리(JSON)를 검증한다. 문구는 요청한 것만 쓰고(지어내지 않음), 이상하면 기본 자리로 대신한다.
function fallbackLayout(texts) {
  const n = texts.length, top = n === 1 ? 760 : 700, h = Math.floor((960 - top) / n);
  return texts.map((t, i) => ({ text: t, x1: 80, y1: top + i * h, x2: 920, y2: top + (i + 1) * h - 10, color: '#FFFFFF', align: 'center', weight: 700, plate: true }));
}
function parseLayout(raw, texts) {
  const m = /\{[\s\S]*\}/.exec(String(raw || '')); let o = null;
  try { o = m ? JSON.parse(m[0]) : null; } catch { o = null; }
  const list = o && Array.isArray(o.items) ? o.items : null;
  if (!list) return { items: fallbackLayout(texts), used: 'fallback' };
  const items = [];
  for (const t of texts) {
    const it = list.find((x) => x && String(x.text || '').trim() === t) || list[items.length];
    const v = it && ['x1', 'y1', 'x2', 'y2'].map((k) => Number(it[k]));
    if (!v || !v.every(Number.isFinite)) return { items: fallbackLayout(texts), used: 'fallback' };
    let [x1, y1, x2, y2] = v.map((a) => clamp(a, 0, 1000));
    if (x2 - x1 < 80 || y2 - y1 < 30) return { items: fallbackLayout(texts), used: 'fallback' };
    const color = /^#[0-9a-f]{6}$/i.test(String(it.color || '')) ? it.color : '#FFFFFF';
    items.push({ text: t, x1, y1, x2, y2, color, align: ['left', 'center', 'right'].includes(it.align) ? it.align : 'center', weight: Number(it.weight) >= 600 ? 800 : 500, plate: it.plate === true });
  }
  return { items, used: 'model' };
}

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
function htmlFor(dataUrl, W, H, items) {
  const boxes = items.map((it) => {
    const x = it.x1 / 1000 * W, y = it.y1 / 1000 * H, w = (it.x2 - it.x1) / 1000 * W, h = (it.y2 - it.y1) / 1000 * H;
    const plate = it.plate ? 'background:rgba(0,0,0,.45);border-radius:' + Math.round(h * 0.18) + 'px;' : '';
    const shadow = it.plate ? '' : 'text-shadow:0 2px 8px rgba(0,0,0,.55),0 0 2px rgba(0,0,0,.6);';
    return `<div class="b" style="left:${x}px;top:${y}px;width:${w}px;height:${h}px;${plate}"><span style="color:${it.color};font-weight:${it.weight};text-align:${it.align};${shadow}">${esc(it.text)}</span></div>`;
  }).join('');
  return `<!doctype html><meta charset="utf-8"><style>html,body{margin:0;overflow:hidden;background:#000}#r{position:relative;width:${W}px;height:${H}px}img{position:absolute;inset:0;width:100%;height:100%}.b{position:absolute;display:flex;align-items:center;justify-content:center;box-sizing:border-box;padding:0 .4em}.b span{display:block;width:100%;font-family:"Malgun Gothic","Segoe UI",system-ui,sans-serif;line-height:1.15;word-break:keep-all;overflow-wrap:anywhere}</style><div id="r"><img src="${dataUrl}">${boxes}</div><script>document.querySelectorAll('.b').forEach(function(b){var s=b.firstChild,lo=8,hi=Math.floor(b.clientHeight*0.9);while(lo<hi){var mid=Math.ceil((lo+hi)/2);s.style.fontSize=mid+'px';if(s.scrollHeight<=b.clientHeight&&s.scrollWidth<=b.clientWidth)lo=mid;else hi=mid-1}s.style.fontSize=lo+'px'});</script>`;
}

// file(PNG/JPG)을 읽어 글자를 얹은 PNG 버퍼를 돌려준다.
async function render({ BrowserWindow, nativeImage, file, items }) {
  const ni = nativeImage.createFromPath(file); const { width: W, height: H } = ni.getSize();
  if (!W || !H) throw new Error('그림을 읽지 못함');
  const dataUrl = 'data:image/png;base64,' + ni.toPNG().toString('base64');
  let w = null;
  try {
    w = new BrowserWindow({ show: false, useContentSize: true, width: W, height: H, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, partition: 'poly-imgtext' } });
    w.webContents.setWindowOpenHandler(() => ({ action: 'deny' })); w.webContents.on('will-navigate', (ev) => ev.preventDefault());
    await w.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(htmlFor(dataUrl, W, H, items)));
    await new Promise((res) => setTimeout(res, 400));
    const img = await w.webContents.capturePage({ x: 0, y: 0, width: W, height: H });
    return img.toPNG();
  } finally { try { if (w && !w.isDestroyed()) w.destroy(); } catch { /* 이미 닫힘 */ } }
}

const TEXT_RULE = '\n[그림 속 글자] 사용자가 그림 안에 넣을 문구(제목·슬로건·가게 이름·이름표 등)를 직접 정해 줬을 때만, 출력 맨 끝(TRANSPARENT 줄 다음)에 문구마다 한 줄씩 "TEXT: <사용자가 쓴 문구 그대로>" 를 추가해라(최대 6줄, 지어내거나 번역하지 마라). 이때 PROMPT 에는 글자·간판 글씨·로고 글씨를 넣지 말고 "no text, no letters, no words" 를 붙이고, 글자가 들어갈 조용한 빈 공간(위나 아래 여백)이 있는 구도로 써라. 문구를 정해 준 적이 없으면 TEXT 줄은 쓰지 마라.';

const LAYOUT_ASK = (texts) => '이 그림 위에 아래 문구를 글씨로 얹으려 한다. 그림을 보고 각 문구가 들어갈 자리를 정해라. 주요 피사체·얼굴을 가리지 말고 비교적 조용한 곳에 놓고, 배경이 어두우면 밝은 글자색, 밝으면 어두운 글자색을 골라라. 글씨가 잘 안 읽힐 만큼 복잡한 곳이면 "plate": true (반투명 어두운 바탕)로 해라. 좌표는 그림 전체를 0~1000 으로 본 사각형(x1,y1,x2,y2)이고 큰 제목은 크게, 부제는 작게 잡아라. 문구는 한 글자도 바꾸지 마라.\n문구: ' + JSON.stringify(texts) + '\nJSON 한 덩어리로만 답해라: {"items":[{"text":"문구","x1":0,"y1":0,"x2":0,"y2":0,"color":"#RRGGBB","align":"center","weight":700,"plate":false}]}';

module.exports = { extractTexts, parseLayout, fallbackLayout, render, TEXT_RULE, LAYOUT_ASK };
