'use strict';
// 12-07 자료 창고 — 팩 재료(문서 목록)를 만드는 곳. 다운로드 없이 이 컴퓨터에 이미 있는 것부터.
//   xmlDocs : C#/.NET·Unity 가 함께 쓰는 API 설명 XML(///주석). 형식 하나에 그 멤버들을 묶어 문서 하나로
//   folderDocs : 사용자가 고른 폴더의 md·txt·html·cs 등 글 파일
const fs = require('fs');
const path = require('path');

const ent = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
function clean(s) {
  return ent(String(s || '')
    .replace(/<see\s+(?:cref|langword|href)="(?:[A-Z]:)?([^"]+)"\s*\/>/g, '$1')
    .replace(/<(?:paramref|typeparamref)\s+name="([^"]+)"\s*\/>/g, '$1')
    .replace(/<\/?(?:para|br)\s*\/?>/g, '\n').replace(/<[^>]+>/g, ' '))
    .replace(/[ \t]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim();
}
// "M:System.String.Split(System.Char[],System.Int32)" -> { kind, type:'System.String', member:'Split(Char[], Int32)' }
function parseName(full) {
  const kind = full[0]; let n = full.slice(2); let args = '';
  const p = n.indexOf('('); if (p >= 0) { args = n.slice(p + 1, n.lastIndexOf(')')).split(/,(?![^{]*\})/).map((a) => { const ref = a.endsWith('@'); a = a.replace(/@$/, '').replace(/\{.*\}/, '<…>').replace(/^.*\.(?=[^.]*$)/, ''); a = /^`+\d+(\[\])?$/.test(a) ? 'T' + (a.endsWith('[]') ? '[]' : '') : a.replace(/`+\d+/, ''); return (ref ? 'ref ' : '') + a; }).join(', '); n = n.slice(0, p); }
  n = n.replace(/`+\d+/g, '');
  if (kind === 'T') return { kind, type: n, member: '' };
  const dot = n.lastIndexOf('.');
  return { kind, type: n.slice(0, dot), member: n.slice(dot + 1).replace('#ctor', '(생성자)') + (kind === 'M' ? `(${args})` : '') };
}
const KIND = { M: '메서드', P: '속성', F: '필드', E: '이벤트' };

// XML 파일들 -> 형식마다 문서 하나(설명 + 멤버 목록). split:'member' 면 멤버 이름마다 하나(12-07 시험: 적중률 비슷, 파일 2배라 기본은 형식 단위)
function* xmlDocs(files, { stripPrefix = /^$/, split = 'type' } = {}) {
  for (const f of files) {
    let txt; try { txt = fs.readFileSync(f, 'utf8'); } catch { continue; }
    const types = new Map();
    const re = /<member name="([^"]+)">([\s\S]*?)<\/member>/g; let m;
    while ((m = re.exec(txt))) {
      const body = m[2]; const sum = clean((/<summary>([\s\S]*?)<\/summary>/.exec(body) || [])[1]);
      const rem = clean((/<remarks>([\s\S]*?)<\/remarks>/.exec(body) || [])[1]);
      if (!sum && !rem) continue;
      const nm = parseName(m[1]); if (!nm.type) continue;
      const t = types.get(nm.type) || { sum: '', members: [] }; types.set(nm.type, t);
      if (nm.kind === 'T') { t.sum = sum + (rem ? '\n' + rem : ''); continue; }
      const params = []; const pr = /<param name="([^"]+)">([\s\S]*?)<\/param>/g; let q;
      while ((q = pr.exec(body))) { const c = clean(q[2]); if (c) params.push(`  - ${q[1]}: ${c}`); }
      const ret = clean((/<returns>([\s\S]*?)<\/returns>/.exec(body) || [])[1]);
      t.members.push({ base: nm.member.replace(/\(.*$/, ''), text: `${nm.member} [${KIND[nm.kind] || nm.kind}]\n${sum}${params.length ? '\n' + params.join('\n') : ''}${ret ? '\n  반환: ' + ret : ''}` });
    }
    for (const [type, t] of types) {
      if (!t.sum && !t.members.length) continue;
      const title = type.replace(stripPrefix, '');
      if (split !== 'member') { yield { doc: type, title, heading: type, path: path.basename(f), text: `${title}\n${t.sum}\n\n${t.members.map((x) => x.text).join('\n\n')}` }; continue; }
      // 12-07 멤버 단위: 형식 개요(설명 + 멤버 이름 목록) 하나 + 멤버 이름마다 하나(같은 이름의 오버로드는 한 조각에). doc 은 모두 형식 이름
      const groups = new Map(); for (const x of t.members) { const g = groups.get(x.base) || []; g.push(x.text); groups.set(x.base, g); }
      const first = (t.sum.split(/(?<=\.)\s|\n/)[0] || '').slice(0, 200);
      yield { doc: type, title, heading: type, path: path.basename(f), text: `${title}\n${t.sum}${groups.size ? `\n\n멤버: ${[...groups.keys()].join(', ')}` : ''}` };
      for (const [base, g] of groups) yield { doc: type, title: `${title} ${base}`, heading: `${title}.${base}`, path: path.basename(f), text: `${title}.${base}\n${g.join('\n\n')}${first ? `\n\n(${title}: ${first})` : ''}` };
    }
  }
}

const TEXT_EXT = /\.(md|markdown|txt|text|html?|cs|csv|json|xml|ya?ml|ini|log|shader|hlsl|uss|uxml)$/i;
const SKIP_DIR = /^(\.git|node_modules|Library|Temp|obj|bin|Logs|\.vs)$/;
function* folderDocs(root, { maxBytes = 4e6 } = {}) {
  const stack = [root];
  while (stack.length) {
    const d = stack.pop(); let ents = []; try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch { continue; }
    for (const e of ents) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) { if (!SKIP_DIR.test(e.name)) stack.push(p); continue; }
      if (!TEXT_EXT.test(e.name)) continue;
      let st; try { st = fs.statSync(p); } catch { continue; } if (st.size > maxBytes || !st.size) continue;
      let text = fs.readFileSync(p, 'utf8');
      if (/\.html?$/i.test(e.name)) text = ent(text.replace(/<(script|style)[\s\S]*?<\/\1>/gi, '').replace(/<\/(p|div|h\d|li|tr|br)>/gi, '\n\n').replace(/<[^>]+>/g, ' ')).replace(/[ \t]+/g, ' ');
      const rel = path.relative(root, p).replace(/\\/g, '/');
      const h = /^#\s+(.+)$/m.exec(text);
      yield { doc: rel, title: h ? h[1].trim() : e.name.replace(/\.[^.]+$/, ''), path: rel, text };
    }
  }
}

// 이 컴퓨터에 있는 기본 재료 찾기(내려받기 없음)
function findDotnetXml() {
  const base = 'C:\\Program Files\\dotnet\\packs\\Microsoft.NETCore.App.Ref';
  let vers = []; try { vers = fs.readdirSync(base).filter((v) => /^\d+\.\d+\.\d+$/.test(v)); } catch { return null; }
  vers.sort((a, b) => b.split('.').map(Number).reduce((r, x, i) => r || x - a.split('.').map(Number)[i], 0));
  for (const v of vers) {
    const refDir = path.join(base, v, 'ref'); let tfm = []; try { tfm = fs.readdirSync(refDir); } catch { continue; }
    const dir = path.join(refDir, tfm.sort().pop());
    const files = fs.readdirSync(dir).filter((f) => f.endsWith('.xml')).map((f) => path.join(dir, f));
    if (files.length) return { version: v, dir, files };
  }
  return null;
}
function findUnityXml() {
  const base = 'C:\\Program Files\\Unity\\Hub\\Editor'; let vers = []; try { vers = fs.readdirSync(base); } catch { return []; }
  return vers.map((v) => { const dir = path.join(base, v, 'Editor', 'Data', 'Managed', 'UnityEngine'); let files = []; try { files = fs.readdirSync(dir).filter((f) => /^Unity(Engine|Editor).*\.xml$/i.test(f)).map((f) => path.join(dir, f)); } catch { /* 없음 */ } return { version: v, dir, files }; }).filter((x) => x.files.length);
}

module.exports = { clean, parseName, xmlDocs, folderDocs, findDotnetXml, findUnityXml };
