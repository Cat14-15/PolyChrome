'use strict';
// 12-05 Unity 문서 창고: Unity 설치 폴더의 API 설명 XML(Managed/UnityEngine/*.xml, 자동완성 설명용, 약 20MB)을 읽어
// unity.doc {"query":"Rigidbody.AddForce"} 도구로 찾아 준다. 다운로드 없음, Unity 연결 없이도 동작.
const fs = require('fs');
const path = require('path');

const cache = new Map(); // dir -> entries

function clean(s) {
  return String(s || '').replace(/<see cref="[A-Z]:([^"]+)"\s*\/>/g, '$1').replace(/<paramref name="([^"]+)"\s*\/>/g, '$1')
    .replace(/<[^>]+>/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
}

// 이름 "M:UnityEngine.Rigidbody.AddForce(UnityEngine.Vector3,UnityEngine.ForceMode)" -> 짧은 표시와 검색 키
function shortName(full) {
  const kind = full[0]; let n = full.slice(2);
  const paren = n.indexOf('('); let args = '';
  if (paren >= 0) { args = n.slice(paren + 1, -1).split(',').map((a) => a.replace(/^.*\./, '').replace(/`\d+/, '')).join(', '); n = n.slice(0, paren); }
  n = n.replace(/^UnityEngine\.|^UnityEditor\./, '').replace(/`\d+/g, '');
  return { kind, name: n, show: n + (kind === 'M' ? '(' + args.replace(/&amp;/g, '&') + ')' : '') };
}

function load(xmlDir) {
  if (cache.has(xmlDir)) return cache.get(xmlDir);
  const out = [];
  let files = [];
  try { files = fs.readdirSync(xmlDir).filter((f) => /^UnityEngine.*\.xml$/i.test(f)); } catch { /* none */ }
  for (const f of files) {
    const txt = fs.readFileSync(path.join(xmlDir, f), 'utf8');
    const re = /<member name="([^"]+)">([\s\S]*?)<\/member>/g; let m;
    while ((m = re.exec(txt))) {
      const body = m[2]; const sum = clean((/<summary>([\s\S]*?)<\/summary>/.exec(body) || [])[1]);
      if (!sum) continue;
      const params = []; const pr = /<param name="([^"]+)">([\s\S]*?)<\/param>/g; let p;
      while ((p = pr.exec(body))) params.push(p[1] + ': ' + clean(p[2]));
      const ret = clean((/<returns>([\s\S]*?)<\/returns>/.exec(body) || [])[1]);
      const s = shortName(m[1]);
      out.push({ ...s, low: s.name.toLowerCase(), sum, params, ret });
    }
  }
  cache.set(xmlDir, out);
  return out;
}

// 찾기: "Rigidbody.AddForce", "AddForce", "OnTriggerEnter", "Physics Raycast" 등. 이름이 정확히 끝나는 것 > 이름에 포함 > 설명에 포함.
function search(xmlDir, query, max = 6) {
  const E0 = load(xmlDir); if (!E0.length) return 'Unity API docs are not available on this computer.';
  const E = MESSAGES.map(([show, sum]) => { const name = show.replace(/\(.*$/, ''); return { kind: 'M', name, show, low: name.toLowerCase(), sum, params: [], ret: '' }; }).concat(E0);
  const q = String(query || '').trim().toLowerCase().replace(/\s+/g, ' '); if (q.length < 2) return 'Give a longer query, e.g. "Rigidbody.AddForce".';
  const words = q.split(/[ ,]+/).filter(Boolean);
  const scored = [];
  for (const e of E) {
    let sc = 0;
    if (e.low === q || e.low.endsWith('.' + q)) sc = 100;
    else if (words.every((w) => e.low.includes(w))) sc = 60 - Math.min(30, e.low.length / 4);
    else if (words.length > 1 && words.every((w) => (e.low + ' ' + e.sum.toLowerCase()).includes(w))) sc = 20;
    if (sc) scored.push([sc + (e.kind === 'T' ? 3 : 0), e]);
  }
  if (!scored.length) return 'No Unity API matches "' + query + '". Try a class or member name like "Collider.isTrigger".';
  scored.sort((a, b) => b[0] - a[0]);
  const seen = new Set(); const lines = [];
  for (const [, e] of scored) {
    if (seen.has(e.show)) continue; seen.add(e.show);
    lines.push(e.show + ' - ' + e.sum.slice(0, 220) + (e.params.length ? ' | ' + e.params.join('; ').slice(0, 220) : '') + (e.ret ? ' | returns: ' + e.ret.slice(0, 120) : ''));
    if (lines.length >= max) break;
  }
  return lines.join('\n');
}

// XML 에 없는 MonoBehaviour 메시지(유니티가 이름으로 부르는 함수)와 흔한 함정
const MESSAGES = [
  ['MonoBehaviour.Awake()', 'Called once when the script instance is loaded, before Start, even if the component is disabled.'],
  ['MonoBehaviour.Start()', 'Called once before the first Update, only if the component is enabled.'],
  ['MonoBehaviour.Update()', 'Called every frame. Use Time.deltaTime for frame-rate independent changes.'],
  ['MonoBehaviour.FixedUpdate()', 'Called every physics step (Time.fixedDeltaTime). Apply Rigidbody forces here.'],
  ['MonoBehaviour.LateUpdate()', 'Called every frame after all Update calls (camera follow).'],
  ['MonoBehaviour.OnEnable()', 'Called when the object/component becomes enabled and active. Subscribe to events here.'],
  ['MonoBehaviour.OnDisable()', 'Called when it becomes disabled or inactive. Unsubscribe events here (else handlers leak / fire on destroyed objects).'],
  ['MonoBehaviour.OnDestroy()', 'Called when the object is destroyed.'],
  ['MonoBehaviour.OnTriggerEnter(Collider other)', 'Called when another collider enters this trigger. Needs: one of the two colliders has isTrigger = true, and at least one object has a Rigidbody. Layers must collide (Physics layer collision matrix). Signature must be exactly OnTriggerEnter(Collider).'],
  ['MonoBehaviour.OnTriggerStay(Collider other)', 'Called every physics step while a collider stays inside the trigger. Same requirements as OnTriggerEnter.'],
  ['MonoBehaviour.OnTriggerExit(Collider other)', 'Called when a collider leaves the trigger.'],
  ['MonoBehaviour.OnCollisionEnter(Collision collision)', 'Called when this collider starts touching another (both non-trigger). At least one needs a non-kinematic Rigidbody.'],
  ['MonoBehaviour.OnCollisionStay(Collision collision)', 'Called every physics step while touching.'],
  ['MonoBehaviour.OnCollisionExit(Collision collision)', 'Called when they stop touching.'],
  ['MonoBehaviour.OnTriggerEnter2D(Collider2D other)', '2D version: needs Collider2D with isTrigger and a Rigidbody2D on one object. 3D and 2D physics never interact.'],
  ['MonoBehaviour.OnCollisionEnter2D(Collision2D collision)', '2D collision start: needs Rigidbody2D.'],
  ['MonoBehaviour.OnMouseDown()', 'Called when the user presses the mouse over this Collider (needs a Collider, camera raycast).'],
  ['MonoBehaviour.OnBecameVisible()', 'Called when a renderer becomes visible by any camera.'],
];
function xmlDirOf(unityData) { return unityData ? path.join(unityData, 'Managed', 'UnityEngine') : null; }

module.exports = { search, load, xmlDirOf, shortName, MESSAGES };
