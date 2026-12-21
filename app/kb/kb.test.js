'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { terms, buildPack, openPack } = require('./pack');
const { create } = require('./store');
const { parseName } = require('./sources');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'kbtest-'));

test('낱말 나누기: 한글 2글자, 영어 CamelCase', () => {
  assert.deepStrictEqual(terms('힘을 주다'), ['힘을', '주다']);
  assert.deepStrictEqual(terms('물리엔진'), ['물리', '리엔', '엔진']);
  assert.deepStrictEqual(terms('AddForce'), ['addforce', 'add', 'force']);
  assert.deepStrictEqual(parseName('M:System.String.Split(System.Char[],System.Int32)'), { kind: 'M', type: 'System.String', member: 'Split(Char[], Int32)' });
});

test('팩 만들기·찾기·읽기·가져오기·지우기', async () => {
  const d = tmp(), trashed = [];
  const docs = [
    { doc: 'rb', title: 'Rigidbody', text: 'Rigidbody 는 물리 엔진으로 움직입니다.\n\nAddForce 로 힘을 줍니다.' },
    { doc: 'tr', title: 'Transform', text: '위치와 회전, 크기를 가집니다. Translate 로 옮깁니다.' },
    { doc: 'long', title: '긴 글', text: Array.from({ length: 30 }, (_, i) => `문단 ${i} ` + '가나다라 '.repeat(60)).join('\n\n') },
  ];
  const r = await buildPack(path.join(d, 'a.kbpack'), { id: 'test-a', name: '시험 팩', category: '개발/Unity', version: '1' }, docs);
  assert.strictEqual(r.docs, 3); assert.ok(r.chunks > 3, '긴 글은 여러 조각');
  const p = openPack(path.join(d, 'a.kbpack'));
  assert.strictEqual(p.search('힘을')[0].doc, 'rb', '2글자 한글 낱말');
  assert.strictEqual(p.search('add force')[0].doc, 'rb', 'CamelCase 조각');
  assert.strictEqual(p.search('transform')[0].doc, 'tr');
  assert.strictEqual(p.search('없는낱말zzz').length, 0);
  const hit = p.search('엔진')[0]; assert.match(p.read(hit.id).text, /물리 엔진/);
  p.close();

  const s = create({ dir: path.join(d, 'kb'), trash: async (f) => { trashed.push(f); fs.unlinkSync(f); } });
  assert.strictEqual(s.list().length, 0);
  await s.importPack(path.join(d, 'a.kbpack'));
  assert.strictEqual(s.list().length, 1);
  assert.strictEqual(s.search('회전', { categories: ['개발'] })[0].doc, 'tr');
  assert.strictEqual(s.search('회전', { categories: ['일반지식'] }).length, 0, '분류 거르기');
  s.setOn('test-a', false); assert.strictEqual(s.search('회전').length, 0, '꺼진 팩은 안 찾음');
  s.setOn('test-a', true);
  // 같은 id 새 버전 가져오기 -> 교체, 옛 파일은 휴지통
  await buildPack(path.join(d, 'b.kbpack'), { id: 'test-a', name: '시험 팩', category: '개발/Unity', version: '2' }, [{ doc: 'n', title: '새것', text: '새로 들어온 문서' }]);
  const imp = await s.importPack(path.join(d, 'b.kbpack'));
  assert.strictEqual(imp.replaced.version, '1'); assert.strictEqual(trashed.length, 1);
  assert.strictEqual(s.list()[0].version, '2'); assert.strictEqual(s.search('회전').length, 0); assert.strictEqual(s.search('새로')[0].doc, 'n');
  await s.remove('test-a'); assert.strictEqual(s.list().length, 0); assert.strictEqual(trashed.length, 2);
  s.close();
  fs.rmSync(d, { recursive: true, force: true });
});

test('한영 용어집: 한글 용어 -> 영어 API 낱말, 영어 키는 낱말 단위로만', () => {
  const { glossaryTerms } = require('./query');
  assert.ok(glossaryTerms('리지드바디에 힘을 주기').includes('Rigidbody'));
  assert.ok(glossaryTerms('문자열을 나누기').includes('Split'));
  assert.deepStrictEqual(glossaryTerms('Joint spring'), [], 'int 가 Joint 안에서 맞으면 안 됨');
  assert.ok(glossaryTerms('int Parse').includes('Int32'));
});

test('헤드 연결: 분류가 있는 헤드 + API 와 이어지는 질문에만 조각을 붙이고 출처 목록을 낸다', async () => {
  const { buildContext, docText, focus } = require('./attach');
  const d = tmp();
  const s = create({ dir: path.join(d, 'kb'), trash: async (f) => fs.unlinkSync(f) });
  await buildPack(path.join(s.packsDir, 'u.kbpack'), { id: 'unity-t', name: 'Unity API (1)', category: '개발/Unity', version: '1', lang: 'en' }, [
    { doc: 'UnityEngine.Rigidbody', title: 'Rigidbody', text: 'Rigidbody\nControl of an object position through physics simulation.\n\nAddForce(Vector3) [메서드]\nAdds a force to the Rigidbody.' },
    { doc: 'UnityEngine.Camera', title: 'Camera', text: 'Camera\nA Camera is a device through which the player views the world.\n\nfieldOfView [속성]\nThe vertical field of view of the Camera, in degrees.' },
  ]);
  const r = buildContext(s, '리지드바디에 힘 주기', { head: 'violet', extra: ['Rigidbody', 'AddForce'] });
  assert.strictEqual(r.refs[0].doc, 'UnityEngine.Rigidbody');
  assert.match(r.text, /^\[참고 자료/); assert.match(r.text, /\[1\] Unity API \(1\) · UnityEngine\.Rigidbody\nRigidbody/);
  assert.strictEqual(buildContext(s, '안녕 반가워', { head: 'violet', extra: [] }).refs.length, 0, '영어 낱말 없는 잡담은 안 붙임');
  assert.strictEqual(buildContext(s, 'Rigidbody AddForce', { head: 'quartz' }).refs.length, 0, '분류가 없는 헤드는 안 붙임');
  assert.strictEqual(buildContext(s, 'Rigidbody AddForce', { head: 'amber' }).refs.length, 0, '일반지식 팩이 없으면 없음');
  assert.match(docText(s, 'Camera.fieldOfView'), /^\[Unity API \(1\) · UnityEngine\.Camera\]\n/);
  // 긴 조각은 질문 낱말과 같은 멤버 줄부터 자른다
  const long = 'T\n' + Array.from({ length: 40 }, (_, i) => `M${i}() [메서드]\n설명 ${'x'.repeat(40)}`).join('\n\n') + '\n\nTarget() [메서드]\n찾는 것';
  const f = focus(long, new Set(['target']), 200); assert.match(f, /^T\n…\nTarget\(\) \[메서드\]/); assert.ok(f.length <= 200);
  s.close(); fs.rmSync(d, { recursive: true, force: true });
});
