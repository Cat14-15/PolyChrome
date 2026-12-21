// 12-07 미리 보기 안 PDF 보기·그리기·저장 (pdf.js 의 편집 기능: 펜·형광펜·글 상자). 미리 보기 탭 안 iframe 으로 열리고,
// 파일 읽기·쓰기는 앱(parent.poly)을 거친다. 저장은 원본을 건드리지 않고 원본 옆 "이름_메모.pdf" 에 쓴다(다음 저장부터는 그 파일에 덮어씀).
const file = new URLSearchParams(location.search).get('f') || '';
const poly = parent && parent.poly;
const $ = (s) => document.querySelector(s);
const msgEl = $('.msg'); let msgT = 0;
function say(t, err) { msgEl.textContent = t; msgEl.classList.toggle('err', !!err); msgEl.hidden = false; clearTimeout(msgT); msgT = setTimeout(() => { msgEl.hidden = true; }, err ? 6000 : 2600); }

const COLORS = {
  15: ['#111113', '#d93025', '#1a73e8', '#188038', '#f9ab00'],
  3: ['#111113', '#d93025', '#1a73e8', '#188038'],
  9: ['#FFFF98', '#53FFBC', '#80EBFF', '#FFCBE6', '#FF4F5F'],
};
const HL = 'yellow=#FFFF98,green=#53FFBC,blue=#80EBFF,pink=#FFCBE6,red=#FF4F5F';
const state = { mode: 0, color: { 15: '#d93025', 3: '#111113', 9: '#FFFF98' }, thick: { 15: 3, 9: 12, 3: 14 }, dirty: false, savedPath: null, saving: false };

let lib, V, viewer, doc, bus;
window.pdfIsDirty = () => state.dirty;
window.pdfDebug = () => ({ size: doc && doc.annotationStorage.size, dirty: state.dirty, mode: state.mode, ready: state.ready });

async function main() {
  if (!poly || !file) { say('열 파일이 없습니다', true); return; }
  lib = await import('../node_modules/pdfjs-dist/build/pdf.mjs');
  globalThis.pdfjsLib = lib;
  lib.GlobalWorkerOptions.workerSrc = new URL('../node_modules/pdfjs-dist/build/pdf.worker.mjs', location.href).href;
  V = await import('../node_modules/pdfjs-dist/web/pdf_viewer.mjs');
  const r = await poly.pdfRead(file);
  if (!r || r.error) { say('PDF 를 읽지 못했습니다: ' + ((r && r.error) || ''), true); return; }
  bus = new V.EventBus();
  const link = new V.PDFLinkService({ eventBus: bus });
  viewer = new V.PDFViewer({
    container: $('#wrap'), viewer: $('#viewer'), eventBus: bus, linkService: link,
    annotationEditorMode: lib.AnnotationEditorType.NONE, annotationEditorHighlightColors: HL,
    enableHighlightFloatingButton: false, textLayerMode: 1, removePageBorders: true,
  });
  link.setViewer(viewer);
  bus.on('annotationeditoruimanager', ({ uiManager }) => {
    state.ready = true;
    setTimeout(() => setMode(state.mode), 0);
    document.addEventListener('pointerup', e => {
      if (state.mode !== 15 || !e.target.closest('.annotationEditorLayer')) return;
      const layer = uiManager.getLayer?.(Number(e.target.closest('.page')?.dataset.pageNumber) - 1) || uiManager.currentLayer;
      queueMicrotask(() => {
        layer?.endDrawingSession(false);
        refreshDirty();
      });
    });
  });
  doc = await lib.getDocument({ data: r.data, isEvalSupported: false, enableXfa: false }).promise;
  viewer.setDocument(doc); link.setDocument(doc, null);
  document.title = file.split(/[\\/]/).pop();
  bus.on('pagesinit', () => {
    const page = Number(new URLSearchParams(location.search).get('page'));
    viewer.currentScaleValue = page ? 'page-fit' : 'page-width';
    if (page) viewer.currentPageNumber = Math.min(doc.numPages, Math.max(1, page));
  });
  bus.on('scalechanging', (e) => { $('.zoom').textContent = Math.round(e.scale * 100) + '%'; });
  // 펜 도구를 켜기만 해도 빈 그림 칸이 생기므로, 실제로 저장될 내용이 있을 때만 '저장 전'
  doc.annotationStorage.onSetModified = refreshDirty;
  doc.annotationStorage.onResetModified = refreshDirty;
  ['pointerup', 'keyup', 'input'].forEach((ev) => document.addEventListener(ev, () => setTimeout(refreshDirty, 120), true));
  buildBar();
}

function refreshDirty() {
  if (!doc || state.saving) return;
  let n = 0; try { const ser = doc.annotationStorage.serializable; n = ser && ser.map ? ser.map.size : 0; } catch { n = doc.annotationStorage.size; }
  const dirty = state.savedPath ? doc.annotationStorage.serializable.hash !== state.savedHash : n > 0;
  if (dirty !== state.dirty) setDirty(dirty);
}
function setDirty(v) {
  state.dirty = v; $('.save').disabled = !v || state.saving;
  $('.state').textContent = v ? '저장 전' : (state.savedPath ? '저장됨' : ''); $('.state').classList.toggle('dirty', !!v);
}

function setMode(m) {
  state.mode = m;
  document.querySelectorAll('[data-mode]').forEach((b) => b.classList.toggle('on', Number(b.dataset.mode) === m));
  if (state.ready) { try { viewer.annotationEditorMode = { mode: m }; } catch (e) { say('도구를 바꾸지 못했습니다: ' + e.message, true); } }
  renderSwatches();
  const th = $('.thick'); th.hidden = !(m === 15 || m === 3 || m === 9); $('.opt').hidden = th.hidden;
  if (!th.hidden) { const inp = th.querySelector('input'); inp.min = m === 3 ? 8 : 1; inp.max = m === 3 ? 40 : 24; inp.value = state.thick[m]; th.title = m === 3 ? '글자 크기' : '굵기'; }
  setTimeout(applyParams, 50); setTimeout(refreshDirty, 200);
}

// 고른 색·굵기를 지금 도구에 알린다(새로 그리는 것과 고른 것 모두에 적용)
function applyParams() {
  const P = lib.AnnotationEditorParamsType; const m = state.mode;
  const send = (type, value) => bus.dispatch('switchannotationeditorparams', { source: null, type, value });
  if (m === 15) { send(P.INK_COLOR, state.color[15]); send(P.INK_THICKNESS, state.thick[15]); }
  else if (m === 3) { send(P.FREETEXT_COLOR, state.color[3]); send(P.FREETEXT_SIZE, state.thick[3]); }
  else if (m === 9) { send(P.HIGHLIGHT_COLOR, state.color[9]); send(P.HIGHLIGHT_THICKNESS, state.thick[9]); }
}

function renderSwatches() {
  const box = $('.sw'); box.innerHTML = ''; const list = COLORS[state.mode];
  box.hidden = !list; if (!list) return;
  for (const c of list) {
    const b = document.createElement('button'); b.type = 'button'; b.style.background = c; b.title = c; b.setAttribute('aria-label', '색 ' + c);
    b.classList.toggle('on', state.color[state.mode].toLowerCase() === c.toLowerCase());
    b.addEventListener('click', () => { state.color[state.mode] = c; renderSwatches(); applyParams(); });
    box.appendChild(b);
  }
}

window.pdfSaveCopy = name => save(name);
async function save(name) {
  if (!doc || state.saving || (!name && !state.dirty)) return;
  const wasDirty = state.dirty;
  state.saving = true; $('.save').disabled = true; $('.state').textContent = '저장 중…';
  try {
    const bytes = await doc.saveDocument();
    const r = await poly.pdfWrite(file, bytes, state.savedPath, name);
    if (!r || r.error) throw new Error((r && r.error) || '알 수 없는 오류');
    state.savedHash = doc.annotationStorage.serializable.hash;
    state.savedPath = r.path; state.saving = false; setDirty(false);
    say('저장했습니다: ' + r.path.split(/[\\/]/).pop() + ' (원본 옆)');
    return { file: r.path, name: r.path.split(/[\\/]/).pop() };
  } catch (e) { state.saving = false; setDirty(wasDirty); say('저장하지 못했습니다: ' + e.message, true); }
}

function buildBar() {
  document.querySelectorAll('[data-mode]').forEach((b) => b.addEventListener('click', () => setMode(Number(b.dataset.mode))));
  document.querySelectorAll('[data-act]').forEach((b) => b.addEventListener('click', () => {
    const a = b.dataset.act;
    if (a === 'in') viewer.currentScale = Math.min(5, viewer.currentScale * 1.15);
    else if (a === 'out') viewer.currentScale = Math.max(0.25, viewer.currentScale / 1.15);
    else bus.dispatch('editingaction', { source: null, name: a });
  }));
  const th = $('.thick input');
  th.addEventListener('input', () => { state.thick[state.mode] = Number(th.value); applyParams(); });
  $('.save').addEventListener('click', () => save());
  document.addEventListener('keydown', (e) => {
    const typing = e.target.closest && e.target.closest('[contenteditable="true"], input, textarea');
    if ((e.ctrlKey || e.metaKey) && (e.key === 's' || e.key === 'S')) { e.preventDefault(); save(); return; }
    if (typing || e.ctrlKey || e.metaKey || e.altKey) return;
    const k = e.key.toLowerCase(); const m = { v: 0, p: 15, h: 9, t: 3 }[k];
    if (m !== undefined) { e.preventDefault(); setMode(m); }
  });
  renderSwatches(); $('.thick').hidden = true; $('.opt').hidden = true;
}

// 도구 줄이 두 줄로 접히면 그만큼 문서를 내린다
new ResizeObserver(() => { $('#wrap').style.top = $('.pe-bar').offsetHeight + 'px'; }).observe($('.pe-bar'));
main().catch((e) => say('PDF 를 열지 못했습니다: ' + e.message, true));

// 12-07 좁은 창: 도구 줄을 마우스 휠로 옆으로 넘긴다
document.querySelector('.pe-bar').addEventListener('wheel', (e) => { const b = e.currentTarget; if (b.scrollWidth > b.clientWidth && Math.abs(e.deltaY) > Math.abs(e.deltaX)) { b.scrollLeft += e.deltaY; e.preventDefault(); } }, { passive: false });
