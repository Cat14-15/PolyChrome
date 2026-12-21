'use strict';
// 12-07 자료 창고 — 기본 팩 만들기(내려받기 없음, 이 컴퓨터에 있는 문서만)
//   node kb/build.js <팩폴더> [dotnet|unity|folder <경로> <id> <이름> <분류> | notes <md파일> <id> <이름> <분류> <표시이름>]
const path = require('path');
const fs = require('fs');
const { buildPack } = require('./pack');
const src = require('./sources');

async function buildDotnet(packsDir, log = console.log) {
  const d = src.findDotnetXml(); if (!d) throw new Error('.NET 참조 문서(XML)를 찾지 못했습니다');
  return buildPack(path.join(packsDir, 'dotnet-api.kbpack'), { id: 'dotnet-api', name: `C#·.NET API (${d.version})`, category: '개발/C#', source: d.dir, version: d.version, date: new Date().toISOString().slice(0, 10), license: 'MIT (.NET 참조 문서)', lang: 'en' },
    src.xmlDocs(d.files), { onProgress: (p) => log(`  .NET ${p.docs}형식 ${p.chunks}조각`) });
}
// XML 에 없는 MonoBehaviour 메시지 함수(OnTriggerEnter 등, Unity 가 이름으로 부름)를 agent/unitydocs.js 의 손 정리 목록에서 더한다
function* withMessages(docs) {
  yield* docs;
  const { MESSAGES } = require('../agent/unitydocs');
  const text = MESSAGES.map(([sig, sum]) => `${sig.replace(/^MonoBehaviour\./, '')} [메시지]\n${sum}`).join('\n\n');
  yield { doc: 'UnityEngine.MonoBehaviour', title: 'MonoBehaviour 메시지 함수', heading: 'MonoBehaviour 메시지 함수 (Unity 가 이름으로 부르는 함수)', path: 'unitydocs.js', text: `MonoBehaviour 메시지 함수 (Unity 가 이름으로 부르는 함수)\n\n${text}` };
}
async function buildUnity(packsDir, log = console.log) {
  const all = src.findUnityXml(); if (!all.length) throw new Error('Unity 에디터의 API 문서(XML)를 찾지 못했습니다');
  const u = all.sort((a, b) => b.version.localeCompare(a.version, undefined, { numeric: true }))[0];
  return buildPack(path.join(packsDir, 'unity-api.kbpack'), { id: 'unity-api', name: `Unity API (${u.version})`, category: '개발/Unity', source: u.dir, version: u.version, date: new Date().toISOString().slice(0, 10), license: 'Unity 에디터 동봉 문서 (이 컴퓨터 안에서만 사용)', lang: 'en' },
    withMessages(src.xmlDocs(u.files, { stripPrefix: /^Unity(Engine|Editor)\./ })), { onProgress: (p) => log(`  Unity ${p.docs}형식 ${p.chunks}조각`) });
}
async function buildFolder(packsDir, root, id, name, category) {
  return buildPack(path.join(packsDir, `${id}.kbpack`), { id, name, category, source: root, version: new Date().toISOString().slice(0, 10), date: new Date().toISOString().slice(0, 10), license: '사용자 문서' }, src.folderDocs(root));
}
// 직접 쓴 정리 노트(.md 한 파일) -> "## 소제목" 마다 문서 하나. 소제목이 제목이라 찾기에서 잘 걸린다.
function* noteDocs(file, label) {
  const txt = fs.readFileSync(file, 'utf8'); const base = path.basename(file);
  const parts = txt.split(/^## /m); const intro = parts.shift().replace(/^# .*\n/, '').trim();
  if (intro) yield { doc: `${label}/개요`, title: `${label} 개요`, heading: `${label} 개요`, path: base, text: `${label} 개요\n${intro}` };
  for (const part of parts) {
    const nl = part.indexOf('\n'); const head = part.slice(0, nl).trim(); const body = part.slice(nl + 1).trim(); if (!body) continue;
    yield { doc: `${label}/${head}`, title: `${label} ${head}`, heading: `${label} — ${head}`, path: base, text: `${label} — ${head}\n${body}` };
  }
}
async function buildNotes(packsDir, file, id, name, category, label) {
  const d = new Date().toISOString().slice(0, 10);
  return buildPack(path.join(packsDir, `${id}.kbpack`), { id, name, category, source: path.basename(file), version: d, date: d, license: '직접 작성 노트', lang: 'ko' }, noteDocs(file, label));
}
// Unreal Engine 헤더(.h)의 /** 설명 */ 주석 -> 클래스마다 문서 하나. 에픽 라이선스라 이 컴퓨터 안에서만 쓴다(내려받기 없음, 설치된 엔진을 읽기만).
function* unrealHeaderDocs(files) {
  const cleanC = (c) => c.replace(/^\s*\*+ ?/gm, '').replace(/@(brief|return|returns|param|note)\b/g, (m, k) => ({ brief: '', return: '반환:', returns: '반환:', param: '인자', note: '참고:' }[k])).replace(/\r/g, '').replace(/[ \t]+/g, ' ').replace(/\n{2,}/g, '\n').trim();
  for (const f of files) {
    let t; try { t = fs.readFileSync(f, 'utf8'); } catch { continue; }
    const classes = []; const cre = /^[ \t]*class\s+(?:\w+_API\s+)?([AUFI][A-Za-z0-9_]+)\s*(?:final\s*)?:\s*public\s+([A-Za-z0-9_:<>]+)/gm; let m;
    while ((m = cre.exec(t))) { const before = t.slice(Math.max(0, m.index - 3000), m.index); const cm = /\/\*\*([\s\S]*?)\*\/\s*(?:UCLASS\([^\n]*\)\s*)?$/.exec(before.replace(/UCLASS\((?:[^()]|\([^)]*\))*\)\s*$/, '')); classes.push({ name: m[1], base: m[2], at: m.index, doc: cm ? cleanC(cm[1]) : '', items: [] }); }
    if (!classes.length) continue;
    const dre = /\/\*\*([\s\S]*?)\*\/\s*((?:U(?:PROPERTY|FUNCTION)\((?:[^()]|\([^)]*\))*\)\s*)*)([^\n;{]*[;{]?)/g;
    while ((m = dre.exec(t))) {
      const owner = [...classes].reverse().find((c) => c.at < m.index); if (!owner) continue;
      const decl = (m[2].replace(/\s+/g, ' ') + ' ' + m[3]).trim(); const doc = cleanC(m[1]); if (!doc || !decl || decl.startsWith('class ')) continue;
      owner.items.push(`${decl.replace(/\s+/g, ' ').slice(0, 260)}\n  ${doc.replace(/\n/g, '\n  ').slice(0, 900)}`);
    }
    for (const c of classes) { if (!c.doc && !c.items.length) continue; yield { doc: c.name, title: c.name, heading: `${c.name} (: ${c.base})`, path: path.basename(f), text: `${c.name} (상속: ${c.base})\n${c.doc}\n\n${c.items.join('\n\n')}` }; }
  }
}
function findUnreal() {
  const root = process.env.UE_ROOT ? [process.env.UE_ROOT] : (() => { try { return fs.readdirSync('C:/Program Files/Epic Games').filter((d) => /^UE_\d/.test(d)).sort((a, b) => b.localeCompare(a, undefined, { numeric: true })).map((d) => 'C:/Program Files/Epic Games/' + d); } catch { return []; } })();
  for (const r of root) { const c = path.join(r, 'Engine/Source/Runtime/Engine/Classes'); if (fs.existsSync(c)) return { dir: c, version: path.basename(r).replace(/^UE_/, '') }; }
  return null;
}
async function buildUnreal(packsDir, log = console.log) {
  const u = findUnreal(); if (!u) throw new Error('설치된 Unreal Engine 의 소스 헤더를 찾지 못했습니다');
  const files = []; for (const sub of ['GameFramework', 'Components', 'Kismet', 'Camera', 'Engine', 'Animation', 'PhysicsEngine', 'AI']) { const d = path.join(u.dir, sub); try { for (const f of fs.readdirSync(d)) if (f.endsWith('.h')) files.push(path.join(d, f)); } catch { /* 없음 */ } }
  const d = new Date().toISOString().slice(0, 10);
  return buildPack(path.join(packsDir, 'unreal-api.kbpack'), { id: 'unreal-api', name: `Unreal API (${u.version})`, category: '개발/Unreal', source: u.dir, version: u.version, date: d, license: 'Epic Games 소스 헤더 주석 (이 컴퓨터 안에서만 사용)', lang: 'en' }, unrealHeaderDocs(files), { onProgress: (p) => log(`  Unreal ${p.docs}클래스 ${p.chunks}조각`) });
}
// 내려받은 공식 문서(kb-sources) -> 팩들. 출처마다: 팩 id, 표시 이름, 분류, 라이선스, 문서 만드는 방법
function docSources(src) {
  const D = require('./docs'); const j = (...x) => path.join(src, ...x);
  const mdn = (sub) => D.mdDocs(j('mdn/files/en-us/web', sub), 'MDN ' + sub, { whole: true });
  return [
    { id: 'mdn-javascript', name: 'JavaScript (MDN)', category: '개발/웹', license: 'CC-BY-SA 2.5 · MDN 기여자 · 코드 예제 CC0', docs: () => mdn('javascript') },
    { id: 'mdn-html-css', name: 'HTML·CSS·HTTP (MDN)', category: '개발/웹', license: 'CC-BY-SA 2.5 · MDN 기여자', docs: () => (function* () { yield* mdn('html'); yield* mdn('css'); yield* mdn('http'); })() },
    { id: 'mdn-webapi', name: '웹 API · DOM · fetch (MDN)', category: '개발/웹', license: 'CC-BY-SA 2.5 · MDN 기여자', docs: () => mdn('api') },
    { id: 'typescript-docs', name: 'TypeScript 문서', category: '개발/웹', license: 'CC-BY 4.0 · Microsoft', docs: () => D.mdDocs(j('ts/packages/documentation/copy/en'), 'TypeScript') },
    { id: 'node-api', name: 'Node.js API', category: '개발/웹', license: 'MIT · Node.js 기여자', docs: () => D.mdDocs(j('node/doc/api'), 'Node.js') },
    { id: 'python-docs', name: 'Python 문서', category: '개발/Python', license: 'PSF 라이선스 · Python Software Foundation', docs: () => D.txtDocs(j('python'), 'Python') },
    { id: 'rust-docs', name: 'Rust 책과 레퍼런스', category: '개발/Rust', license: 'MIT/Apache-2.0 · Rust 프로젝트', docs: () => (function* () { yield* D.mdDocs(j('rust-book/src'), 'Rust 책'); yield* D.mdDocs(j('rust-ref/src'), 'Rust 레퍼런스'); })() },
    { id: 'go-docs', name: 'Go 문서', category: '개발/Go', license: 'BSD-3 · Go 프로젝트(문서는 CC-BY 3.0)', docs: () => (function* () { yield* D.mdDocs(j('go/_content'), 'Go'); yield* D.htmlDocs(j('go/_content'), 'Go', { main: /<article|<main|<h1/i, min: 200 }); })() },
    { id: 'kotlin-docs', name: 'Kotlin 문서', category: '개발/Kotlin', license: 'Apache-2.0 · JetBrains', docs: () => D.mdDocs(j('kotlin/docs/topics'), 'Kotlin') },
    { id: 'swift-docs', name: 'Swift 책 (TSPL)', category: '개발/Swift', license: 'CC-BY 4.0 · Apple', docs: () => D.mdDocs(j('swift/TSPL.docc'), 'Swift') },
    { id: 'cppreference', name: 'C·C++ 레퍼런스 (cppreference)', category: '개발/C++', license: 'CC-BY-SA 3.0 · cppreference.com 기여자', docs: () => D.htmlDocs(j('cppref'), 'cppreference', { main: /id="mw-content-text"|class="mw-body-content"|<h1/i, skip: /(^|\/)(w\/|Special|User|Talk|File)/ }) },
    { id: 'lua-manual', name: 'Lua 5.4 매뉴얼', category: '개발/Lua', license: 'MIT · PUC-Rio', docs: () => D.htmlDocs(j('lua'), 'Lua', { sections: true }) },
    { id: 'dart-docs', name: 'Dart 문서', category: '개발/Dart', license: 'CC-BY 4.0 · Dart 프로젝트', docs: () => (function* () { for (const x of ['language', 'libraries', 'effective-dart', 'learn', 'null-safety', 'interop', 'server', 'web', 'tools']) yield* D.mdDocs(j('dart/src/content', x), 'Dart ' + x); })() },
    { id: 'react-docs', name: 'React 문서', category: '개발/웹', license: 'CC-BY 4.0 · Meta', docs: () => D.mdDocs(j('react/src/content'), 'React') },
    { id: 'vue-docs', name: 'Vue 문서', category: '개발/웹', license: 'MIT · Vue 기여자', docs: () => D.mdDocs(j('vue/src'), 'Vue') },
    { id: 'docker-docs', name: 'Docker 문서', category: '개발/도구', license: 'Apache 2.0 · Docker Inc.', docs: () => D.mdDocs(j('docker/content/manuals'), 'Docker') },
    { id: 'java-docs', name: 'Java 튜토리얼 (dev.java)', category: '개발/Java', license: 'UPL 1.0 · Oracle', docs: () => D.mdDocs(j('java/app/pages/learn'), 'Java') },
    { id: 'fastapi-docs', name: 'FastAPI 문서', category: '개발/Python', license: 'MIT · Sebastián Ramírez', docs: () => D.mdDocs(j('fastapi/docs/en/docs'), 'FastAPI') },
    { id: 'django-docs', name: 'Django 문서', category: '개발/Python', license: 'BSD 3-Clause · Django Software Foundation', docs: () => D.txtDocs(j('django/docs'), 'Django') },
    { id: 'nextjs-docs', name: 'Next.js 문서', category: '개발/웹', license: 'MIT · Vercel', docs: () => D.mdDocs(j('nextjs/docs'), 'Next.js') },
    { id: 'angular-docs', name: 'Angular 문서', category: '개발/웹', license: 'MIT · Google', docs: () => D.mdDocs(j('angular/adev/src/content'), 'Angular') },
    { id: 'svelte-docs', name: 'Svelte 문서', category: '개발/웹', license: 'MIT · Svelte 기여자', docs: () => D.mdDocs(j('svelte/documentation/docs'), 'Svelte') },
    { id: 'k8s-docs', name: 'Kubernetes 문서', category: '개발/도구', license: 'CC BY 4.0 · The Kubernetes Authors', docs: () => D.mdDocs(j('k8s/content/en/docs'), 'Kubernetes') },
    { id: 'julia-docs', name: 'Julia 문서', category: '개발/Julia', license: 'MIT · Julia 기여자', docs: () => D.mdDocs(j('julia/doc/src'), 'Julia') },
    { id: 'elixir-docs', name: 'Elixir 문서', category: '개발/Elixir', license: 'Apache 2.0 · Elixir Team', docs: () => D.mdDocs(j('elixir/lib/elixir/pages'), 'Elixir') },
    { id: 'bash-manual', name: 'Bash 매뉴얼 (GNU)', category: '개발/도구', license: 'GFDL 1.3 · Free Software Foundation', docs: () => D.htmlDocs(j('bash'), 'Bash', { sections: true, min: 100 }) },
    { id: 'wiki-simple', name: '위키백과 쉬운 영어판 (도입부)', category: '일반지식', license: 'CC BY-SA 4.0 · Wikipedia 기여자', docs: () => D.jsonlDocs(j('wikidump/simple.jsonl'), 'Wikipedia(simple)') },
    { id: 'wiki-ko', lang: 'ko', name: '위키백과 한국어판 (도입부)', category: '일반지식', license: 'CC BY-SA 4.0 · Wikipedia 기여자', docs: () => D.jsonlDocs(j('wikidump/ko.jsonl'), '위키백과') },
    { id: 'git-book', name: 'Pro Git 책', category: '개발/도구', license: 'CC BY-NC-SA 3.0 · Scott Chacon, Ben Straub (비영리 — 앱에 넣어 배포하지 말 것)', docs: () => D.adocDocs(j('progit2/book'), 'Git') },
    { id: 'tldr-en', name: '명령어 요약 (tldr, 영어)', category: '개발/도구', license: 'CC BY 4.0 · tldr-pages 기여자', docs: () => D.tldrDocs(j('tldr/pages'), 'tldr') },
    { id: 'tldr-ko', lang: 'ko', name: '명령어 요약 (tldr, 한국어)', category: '개발/도구', license: 'CC BY 4.0 · tldr-pages 기여자', docs: () => D.tldrDocs(j('tldr/pages.ko'), 'tldr 한국어') },
    { id: 'sqlite-docs', name: 'SQLite · SQL 문서', category: '개발/SQL', license: '공개 영역 · SQLite', docs: () => D.htmlDocs(j('sqlite'), 'SQLite', { min: 300 }) },
  ];
}
async function buildDocs(packsDir, src, only, log = console.log) {
  const d = new Date().toISOString().slice(0, 10); const out = [];
  for (const s of docSources(src)) {
    if (only && only.length && !only.includes(s.id)) continue;
    const t = Date.now();
    try {
      const r = await buildPack(path.join(packsDir, `${s.id}.kbpack`), { id: s.id, name: s.name, category: s.category, source: '공식 문서(내려받음)', version: d, date: d, license: s.license, lang: s.lang || 'en' }, s.docs(), { onProgress: () => {} });
      log(`${s.id}: 문서 ${r.docs} · 조각 ${r.chunks} · ${(r.rawBytes / 1e6).toFixed(1)}MB -> ${(r.fileBytes / 1e6).toFixed(1)}MB (${((Date.now() - t) / 1000).toFixed(0)}초)`); out.push(r);
    } catch (e) { log(`${s.id}: 실패 ${e.message}`); }
  }
  return out;
}
module.exports = { buildDotnet, buildUnity, buildUnreal, buildFolder, buildNotes, noteDocs, unrealHeaderDocs, buildDocs, docSources };

if (require.main === module) (async () => {
  const [dir, what = 'all', ...rest] = process.argv.slice(2);
  if (!dir) { console.log('쓰는 법: node kb/build.js <팩폴더> [dotnet|unity|all|folder <경로> <id> <이름> <분류>]'); process.exit(1); }
  const t = Date.now(); const done = (r) => console.log(`${r.id}: 문서 ${r.docs} · 조각 ${r.chunks} · 원문 ${(r.rawBytes / 1e6).toFixed(1)}MB -> 파일 ${(r.fileBytes / 1e6).toFixed(1)}MB (${((Date.now() - t) / 1000).toFixed(1)}초)`);
  if (what === 'dotnet' || what === 'all') done(await buildDotnet(dir));
  if (what === 'unity' || what === 'all') done(await buildUnity(dir));
  if (what === 'unreal' || what === 'all') done(await buildUnreal(dir));
  if (what === 'docs') { await buildDocs(dir, rest[0], rest.slice(1)); return; }
  if (what === 'folder') done(await buildFolder(dir, ...rest));
  if (what === 'notes') done(await buildNotes(dir, ...rest));
})().catch((e) => { console.error(e.message); process.exit(1); });
