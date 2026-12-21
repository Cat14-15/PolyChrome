'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const B = require('./bridgepkg');

const mk = () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pcb-'));
  const proj = path.join(root, 'proj'); fs.mkdirSync(path.join(proj, 'Assets'), { recursive: true }); fs.mkdirSync(path.join(proj, 'Packages'));
  fs.writeFileSync(path.join(proj, 'Packages', 'manifest.json'), JSON.stringify({ dependencies: { 'com.unity.ugui': '2.0.0' } }, null, 2));
  const src = path.join(root, 'src', B.PKG); fs.mkdirSync(path.join(src, 'Editor'), { recursive: true });
  fs.writeFileSync(path.join(src, 'package.json'), '{"name":"' + B.PKG + '"}'); fs.writeFileSync(path.join(src, 'Editor', 'A.cs'), 'class A{}');
  return { root, proj, src };
};

test('status → install → status → uninstall(제거는 삭제가 아니라 보관/휴지통)', async () => {
  const { proj, src } = mk();
  assert.deepEqual(B.status(proj), { hasManifest: true, installed: false, localCopy: false });
  const r = B.install(proj, src);
  assert.equal(r.installed, true);
  assert.ok(fs.existsSync(path.join(proj, 'Packages', B.PKG, 'Editor', 'A.cs')));
  const m = JSON.parse(fs.readFileSync(path.join(proj, 'Packages', 'manifest.json'), 'utf8'));
  assert.equal(m.dependencies[B.PKG], 'file:' + B.PKG); assert.equal(m.dependencies['com.unity.ugui'], '2.0.0');
  assert.ok(fs.existsSync(r.manifestBackup));
  assert.equal(B.status(proj).installed, true);
  assert.deepEqual(B.install(proj, src), { already: true });
  let trashed = null;
  const u = await B.uninstall(proj, async (p) => { trashed = p; fs.renameSync(p, p + '.trashed'); });
  assert.equal(trashed, path.join(proj, 'Packages', B.PKG));
  const m2 = JSON.parse(fs.readFileSync(path.join(proj, 'Packages', 'manifest.json'), 'utf8'));
  assert.equal(m2.dependencies[B.PKG], undefined); assert.equal(m2.dependencies['com.unity.ugui'], '2.0.0');
  assert.equal(B.status(proj).installed, false);
  assert.ok(u.manifestBackup);
});

test('trash 콜백이 없으면 .polychrome_backup 로 옮긴다(삭제 안 함)', async () => {
  const { proj, src } = mk(); B.install(proj, src);
  await B.uninstall(proj);
  assert.equal(fs.existsSync(path.join(proj, 'Packages', B.PKG)), false);
  const kept = fs.readdirSync(path.join(proj, '.polychrome_backup', 'bridge')).filter((n) => n.startsWith('removed-'));
  assert.equal(kept.length, 1);
});

test('Unity 프로젝트가 아니거나 원본이 없으면 거부', () => {
  const { root, src } = mk();
  assert.throws(() => B.install(path.join(root, 'nope'), src), /Unity 프로젝트/);
  const { proj } = mk();
  assert.throws(() => B.install(proj, path.join(root, 'missing')), /원본/);
});
