'use strict';
// 12-07 언어 짐작: 질문 → 바로 앞 사용자 말 → 프로젝트 폴더 순으로 단서를 보고, 확실할 때만 그 언어의 자료 분류 하나를 돌려준다.
// 단서가 없거나 서로 다른 언어가 섞이면 null(= 전부 찾는다). 틀린 짐작이 자료를 놓치지 않게, 쓰는 쪽에서 비면 전체로 다시 찾는다.
const fs = require('fs');
const path = require('path');

// [분류, 질문 안의 확실한 낱말]. "go", "swift" 처럼 일반 영어와 겹치는 말은 뒤에 '언어/language/lang' 이 붙을 때만.
const RULES = [
  ['개발/Python', /(\bfastapi\b|\bpython\b|파이썬|\bpip\b|\bpandas\b|\bnumpy\b|\bdjango\b|\bflask\b|\basyncio\b|\.py\b|\bpytest\b|\bvenv\b)/i],
  ['개발/Rust', /(\brust\b|러스트|\bcargo\b|\brustc\b|\.rs\b|\bborrow checker\b|소유권|\bimpl\s|\bunwrap\(\))/i],
  ['개발/Go', /(\bgolang\b|\bgo (언어|language|lang)\b|고 언어|\bgoroutine\b|고루틴|\bgo (mod|build|run|test)\b|\.go\b)/i],
  // 대문자 'Go' 가 한국어 조사 앞에 오면 언어 이름("Go 에서 defer"). 영어 문장의 "Go to" 는 아니다.
  ['개발/Swift', /\bSwift(?=\s*(?:에서|와|과|의|로|를|은|는|으로|언어|\d))/],
  ['개발/Go', /\bGo(?=\s*(?:에서|와|과|의|로|를|은|는|으로|언어|비교|차이|\d))/],
  ['개발/Kotlin', /(\bkotlin\b|코틀린|\bktor\b|\bgradle\b)/i],
  ['개발/Swift', /(\bswiftui\b|\bswift (언어|language|lang)\b|스위프트|\bxcode\b)/i],
  ['개발/C++', /(c\+\+|\bcpp\b|씨플플|\bstd::|\bstl\b|\bconstexpr\b|\bunique_ptr\b|\bshared_ptr\b)/i],
  ['개발/Lua', /(\blua\b|루아)/i],
  ['개발/SQL', /(\bsqlite\b|\bsql\b|\bselect\b.+\bfrom\b|\bjoin\b.+\bon\b|\bcreate (table|index)\b)/i],
  ['개발/도구', /(\bbash\b|셸 ?스크립트|\bshell script\b|\.sh\b|\bkubernetes\b|\bkubectl\b|\bk8s\b|쿠버네티스|\bdocker\b|도커|\bdockerfile\b|\bcompose\.ya?ml\b|\bgit\b|깃허브|github|커밋|리베이스)/i],
  ['개발/Java', /(\bjava\b(?!\s*script)|자바(?!스크립트)|\bjvm\b|\bjdk\b|\bjavafx\b|\bspring boot\b|\bmaven\b|\.java\b)/i],
  ['개발/Julia', /(\bjulia\b|줄리아언어|\.jl\b)/i],
  ['개발/Elixir', /(\belixir\b|엘릭서|\bphoenix framework\b|\bmix (new|test|deps)\b|\.exs?\b)/i],
  ['개발/Dart', /(\bdart\b|다트|\bflutter\b|플러터|\bpubspec\b)/i],
  ['개발/웹', /(\bnext\.?js\b|\bangular\b|\bsvelte\b|\bjavascript\b|자바스크립트|\bhtml\b|\bcss\b|\bdom\b|\bnode\.?js\b|\bnpm\b|\btypescript\b|타입스크립트|\breact\b|\bvue\b|\bfetch\b|\bpromise\b|\.prototype\b|\bURLPattern\b|\bdocument\.|\bwindow\.|\bflexbox\b|\bgrid\b|\blocalstorage\b|\baddEventListener\b|\bquerySelector|\.jsx?\b|\.tsx?\b)/i],
];

const FOLDER = [
  ['개발/웹', ['package.json', 'tsconfig.json', 'vite.config.js', 'vite.config.ts']],
  ['개발/Rust', ['Cargo.toml']],
  ['개발/Go', ['go.mod']],
  ['개발/Python', ['pyproject.toml', 'requirements.txt', 'setup.py', 'Pipfile']],
  ['개발/Dart', ['pubspec.yaml']],
  ['개발/Kotlin', ['build.gradle.kts']],
  ['개발/Swift', ['Package.swift']],
];

function fromText(text) {
  const t = String(text || ''); if (!t) return null;
  const hit = [];
  for (const [cat, re] of RULES) if (re.test(t)) hit.push(cat);
  // 웹 낱말(fetch·grid 등)은 약해서, 다른 언어 낱말이 함께 있으면 그쪽을 따른다
  const strong = hit.filter((c) => c !== '개발/웹');
  if (strong.length === 1) return strong[0];
  if (strong.length > 1) return null;
  return hit.length ? '개발/웹' : null;
}

function fromFolder(dir) {
  if (!dir) return null;
  let names; try { names = new Set(fs.readdirSync(dir)); } catch { return null; }
  const hit = FOLDER.filter(([, files]) => files.some((f) => names.has(f))).map(([c]) => c);
  return hit.length === 1 ? hit[0] : null;
}

// 돌려주는 값: { cat, via } 또는 null. via: 'question' | 'previous' | 'folder'
function guessLang(query, { prevText, folder } = {}) {
  let c = fromText(query); if (c) return { cat: c, via: 'question' };
  if (String(query || '').length <= 60) { c = fromText(prevText); if (c) return { cat: c, via: 'previous' }; } // 앞 대화는 짧은 이어 말하기일 때만
  c = fromFolder(folder); if (c) return { cat: c, via: 'folder' };
  return null;
}

module.exports = { guessLang, fromText, fromFolder };
