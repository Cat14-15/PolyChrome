'use strict';
// 12-07 공식 문서(내려받은 md·txt·html)를 자료 창고 문서로 바꾸는 도구. 내려받기는 kb-sources/dl.sh, 팩 만들기는 node kb/build.js <팩폴더> docs <원본폴더> [이름…]
// 원본은 신뢰하지 않는 글이므로 읽기만 하고, 스크립트·태그는 모두 글자로만 다룬다.
const fs = require('fs');
const path = require('path');

const ent = (s) => s.replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&amp;/g, '&')
  .replace(/&#(\d+);/g, (_, n) => { try { return String.fromCodePoint(+n); } catch { return ''; } }).replace(/&#x([0-9a-f]+);/gi, (_, n) => { try { return String.fromCodePoint(parseInt(n, 16)); } catch { return ''; } });

function* walk(dir, re, skip = /^(\.git|node_modules)$/) {
  let list; try { list = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
  list.sort((a, b) => a.name.localeCompare(b.name));
  for (const e of list) {
    if (e.isDirectory()) { if (!skip.test(e.name)) yield* walk(path.join(dir, e.name), re, skip); }
    else if (re.test(e.name)) yield path.join(dir, e.name);
  }
}

// ---------- 마크다운 ----------
function mdClean(t) {
  return t.replace(/\r/g, '')
    .replace(/\{\{\s*[A-Za-z0-9_]+\(\s*["']([^"']+)["'][^}]*\}\}/g, '$1') // MDN 매크로 {{jsxref("Array")}} -> Array
    .replace(/\{\{[^}]*\}\}/g, '').replace(/\{%[\s\S]*?%\}/g, '').replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<\/?(?:div|span|p|br|img|a|table|tr|td|th|thead|tbody|section|details|summary|kbd|sup|sub|small|code)[^>]*>/gi, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\n{3,}/g, '\n\n').replace(/[ \t]+\n/g, '\n').trim();
}
function frontMatter(t) {
  const m = /^---\n([\s\S]*?)\n---\n?/.exec(t.replace(/\r/g, '')); if (!m) return { meta: {}, body: t };
  const meta = {}; for (const l of m[1].split('\n')) { const k = /^([A-Za-z-]+):\s*(.*)$/.exec(l); if (k) meta[k[1]] = k[2].replace(/^["']|["']$/g, ''); }
  return { meta, body: t.replace(/\r/g, '').slice(m[0].length) };
}
// opt.whole: 파일 하나 = 문서 하나(MDN 처럼 쪽이 짧을 때). 아니면 #~### 소제목마다 문서 하나(긴 장·API 문서)
function* mdDocs(root, label, opt = {}) {
  for (const f of walk(root, /\.(md|mdx|markdown)$/i)) {
    let raw; try { raw = fs.readFileSync(f, 'utf8'); } catch { continue; }
    if (raw.length > 3e6) continue;
    const { meta, body } = frontMatter(raw); const rel = path.relative(root, f).replace(/\\/g, '/');
    const fileTitle = meta.title || (/^#\s+(.+)$/m.exec(body) || [])[1] || path.basename(f, path.extname(f)).replace(/^index$/, path.basename(path.dirname(f)));
    const text = mdClean(body); if (text.length < 80) continue;
    if (opt.whole) { yield { doc: `${label}/${rel}`, title: `${label} ${fileTitle}`, heading: `${fileTitle}${meta.slug ? ' · ' + meta.slug : ''}`, path: rel, text: `${fileTitle}\n${text}` }; continue; }
    const parts = text.split(/^(?=#{1,3} )/m); let acc = null; const out = [];
    for (const p of parts) { const h = /^#{1,3} +(.+)/.exec(p); const t = p.replace(/^#{1,3} +.*\n?/, '').trim(); if (acc && t.length + (h ? 0 : p.length) < 250) { acc.text += '\n' + p.trim(); continue; } acc = { head: h ? h[1].trim() : fileTitle, text: t || p.trim() }; out.push(acc); }
    for (const s of out) { if (s.text.length < 60) continue; yield { doc: `${label}/${rel}#${s.head}`, title: `${label} ${fileTitle} ${s.head}`, heading: `${fileTitle} — ${s.head}`, path: rel, text: `${fileTitle} — ${s.head}\n${s.text}` }; }
  }
}

// ---------- AsciiDoc (Pro Git 같은 책) ----------
function adocClean(t) {
  return t.replace(/\r/g, '')
    .replace(/^\[\[[^\]]*\]\]\s*$/gm, '').replace(/^\[(source|listing|NOTE|TIP|WARNING|CAUTION|IMPORTANT)[^\]]*\]\s*$/gm, '').replace(/^(image|include|ifdef|ifndef|endif)[:a-z]*:?:?.*$/gm, '')
    .replace(/^----+\s*$/gm, '').replace(/^\.{4}\s*$/gm, '').replace(/^\/\/.*$/gm, '')
    .replace(/\(\(\([^)]*\)\)\)/g, '').replace(/(NOTE|TIP|WARNING|CAUTION|IMPORTANT):\s+/g, '')
    .replace(/\n{3,}/g, '\n\n').trim();
}
// 제목줄(== ~ ====) 마다 문서 하나. 짧은 조각은 앞 조각에 붙인다.
function* adocDocs(root, label) {
  for (const f of walk(root, /\.asc$/i)) {
    let raw; try { raw = fs.readFileSync(f, 'utf8'); } catch { continue; }
    if (raw.length > 2e6) continue; const rel = path.relative(root, f).replace(/\\/g, '/');
    const parts = raw.replace(/\r/g, '').split(/^(?==={1,4} )/m); let top = '';
    for (const p of parts) {
      const h = /^(={1,4}) +(.+)/.exec(p); if (h && h[1].length === 1) top = h[2].trim();
      const head = h ? h[2].trim() : (top || path.basename(f, '.asc')); const text = adocClean(p.replace(/^={1,4} +.*\n?/, ''));
      if (text.length < 120) continue;
      yield { doc: `${label}/${rel}#${head}`, title: `${label} ${top || head} ${head}`, heading: `${head}${top && top !== head ? ' — ' + top : ''}`, path: rel, text: `${head}\n${text}` };
    }
  }
}

// ---------- tldr-pages (명령어 한 쪽 요약) ----------
// 파일 하나 = 문서 하나. {{자리표시}} 는 글자만 남긴다(mdClean 처럼 지우면 명령이 망가진다).
function* tldrDocs(root, label, dirs = ['common', 'linux', 'windows']) {
  for (const d of dirs) {
    for (const f of walk(path.join(root, d), /\.md$/i)) {
      let raw; try { raw = fs.readFileSync(f, 'utf8'); } catch { continue; }
      const name = path.basename(f, '.md'); const rel = `${d}/${name}.md`;
      const text = raw.replace(/\r/g, '').replace(/\{\{\[([^\]|]*)\|?[^\]]*\]\}\}/g, '$1').replace(/\{\{([^}]*)\}\}/g, '<$1>').replace(/<https?:[^>]*>\.?/g, '').replace(/\n{3,}/g, '\n\n').trim();
      if (text.length < 60) continue;
      yield { doc: `${label}/${rel}`, title: `${label} ${name}`, heading: `${name} (${d})`, path: rel, text };
    }
  }
}

// ---------- jsonl (위키백과 도입부 등): 한 줄 {title,text} = 문서 하나 ----------
function* jsonlDocs(file, label, opt = {}) {
  let raw; try { raw = fs.readFileSync(file, 'utf8'); } catch { return; }
  for (const line of raw.split('\n')) {
    if (!line) continue; let j; try { j = JSON.parse(line); } catch { continue; }
    if (!j.title || !j.text) continue;
    yield { doc: `${label}/${j.title}`, title: `${label} ${j.title}`, heading: j.title, path: j.title, text: `${j.title}\n${j.text}` };
  }
}

// ---------- 일반 글(.txt) ----------
function* txtDocs(root, label) {
  for (const f of walk(root, /\.txt$/i)) {
    let raw; try { raw = fs.readFileSync(f, 'utf8'); } catch { continue; }
    const rel = path.relative(root, f).replace(/\\/g, '/'); const text = raw.replace(/\r/g, '').replace(/\n{3,}/g, '\n\n').trim(); if (text.length < 120) continue;
    // 파이썬 문서 글자판: 제목은 첫 비어 있지 않은 줄. 큰 파일은 "\n\n제목\n====" 단위로 나눈다.
    const secs = text.split(/\n(?=[^\n]+\n[=*#-]{4,}\n)/); const DECO = /^[=*#~^"'`+-]{3,}\s*$/; // 12-08 장식줄(=====)은 제목이 아니다(장고 문서처럼 위아래로 장식줄을 쓰는 글)
    const firstLine = (t) => (t.split('\n').find((l) => l.trim() && !DECO.test(l)) || '').trim();
    const title0 = firstLine(secs[0]) || rel;
    for (const s of secs) { const lines = s.split('\n'); const head = firstLine(s) || title0; if (s.length < 120) continue; yield { doc: `${label}/${rel}#${head}`, title: `${label} ${title0} ${head}`, heading: `${title0} — ${head}`, path: rel, text: `${title0} — ${head}\n${s.trim()}` }; }
  }
}

// ---------- HTML ----------
function htmlText(h, opt = {}) {
  let t = h;
  if (opt.main) { const i = t.search(opt.main); if (i >= 0) t = t.slice(i); }
  t = t.replace(/<script[\s\S]*?<\/script>/gi, '').replace(/<style[\s\S]*?<\/style>/gi, '').replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(?:nav|header|footer|aside|form)\b[\s\S]*?<\/(?:nav|header|footer|aside|form)>/gi, '')
    .replace(/<\/?(?:p|div|br|li|tr|h[1-6]|pre|table|dt|dd|section|article|ul|ol)\b[^>]*>/gi, '\n').replace(/<[^>]+>/g, '');
  return ent(t).replace(/[ \t ]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}
function* htmlDocs(root, label, opt = {}) {
  for (const f of walk(root, /\.html?$/i)) {
    let raw; try { raw = fs.readFileSync(f, 'utf8'); } catch { continue; }
    if (raw.length > 4e6) continue; const rel = path.relative(root, f).replace(/\\/g, '/');
    if (opt.skip && opt.skip.test(rel)) continue;
    const title = ent(((/<title>([\s\S]*?)<\/title>/i.exec(raw) || [])[1] || (/<h1[^>]*>([\s\S]*?)<\/h1>/i.exec(raw) || [])[1] || path.basename(f, '.html')).replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim().replace(/\s*[-–|]\s*cppreference\.com$/i, '');
    const text = htmlText(raw, opt); if (text.length < (opt.min || 150)) continue;
    if (opt.sections && text.length > 6000) {
      // 긴 한 쪽 문서(루아·SQLite 목록 등): <h2>/<h3> 단위로 나눈다
      const parts = raw.split(/(?=<h[23][ >])/i); for (const p of parts) { const h = ent(((/<h[23][^>]*>([\s\S]*?)<\/h[23]>/i.exec(p) || [])[1] || '').replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim(); const x = htmlText(p, { }); if (x.length < 120) continue; yield { doc: `${label}/${rel}#${h || title}`, title: `${label} ${title} ${h}`, heading: `${title}${h ? ' — ' + h : ''}`, path: rel, text: `${title}${h ? ' — ' + h : ''}\n${x}` }; }
      continue;
    }
    yield { doc: `${label}/${rel}`, title: `${label} ${title}`, heading: title, path: rel, text: `${title}\n${text}` };
  }
}

module.exports = { jsonlDocs, mdDocs, adocDocs, tldrDocs, txtDocs, htmlDocs, htmlText, mdClean, frontMatter, walk };
