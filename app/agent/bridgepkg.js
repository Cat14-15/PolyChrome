'use strict';
// Unity 연결(브리지) 패키지를 프로젝트에 설치/제거한다. 설치 = Packages/ 에 로컬 패키지 복사 + Packages/manifest.json 에 항목 추가.
// 설치는 패키지/manifest 변경이므로 호출하는 쪽(main.js)이 반드시 사용자 승인을 받는다(policy: package.install = risky).
// 제거: manifest 항목 삭제 + 패키지 폴더는 휴지통(trash 콜백)으로. 원본 manifest 는 .polychrome_backup/bridge/ 에 백업한다.
const fs = require('fs');
const path = require('path');

const PKG = 'com.polychrome.bridge';
const manifestPath = (folder) => path.join(folder, 'Packages', 'manifest.json');
const pkgDir = (folder) => path.join(folder, 'Packages', PKG);

function readManifest(folder) {
  try { return JSON.parse(fs.readFileSync(manifestPath(folder), 'utf8')); } catch { return null; }
}

function status(folder) {
  const m = readManifest(folder);
  return { hasManifest: !!m, installed: !!(m && m.dependencies && m.dependencies[PKG]), localCopy: fs.existsSync(pkgDir(folder)) };
}

function copyDir(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, e.name), d = path.join(dst, e.name);
    if (e.isDirectory()) copyDir(s, d); else fs.copyFileSync(s, d);
  }
}

function backupManifest(folder) {
  const dir = path.join(folder, '.polychrome_backup', 'bridge');
  fs.mkdirSync(dir, { recursive: true });
  const f = path.join(dir, 'manifest.' + new Date().toISOString().replace(/[:.]/g, '-') + '.json');
  fs.copyFileSync(manifestPath(folder), f);
  return f;
}

function install(folder, srcDir) {
  if (!fs.existsSync(path.join(folder, 'Assets'))) throw new Error('Unity 프로젝트 폴더가 아닙니다.');
  if (!srcDir || !fs.existsSync(path.join(srcDir, 'package.json'))) throw new Error('연결 패키지 원본을 찾을 수 없습니다.');
  const m = readManifest(folder);
  if (!m) throw new Error('Packages/manifest.json 을 읽을 수 없습니다.');
  const st = status(folder);
  if (st.installed) return { already: true };
  const backup = backupManifest(folder);
  copyDir(srcDir, pkgDir(folder));
  m.dependencies = m.dependencies || {};
  m.dependencies[PKG] = 'file:' + PKG;
  fs.writeFileSync(manifestPath(folder), JSON.stringify(m, null, 2) + '\n');
  return { installed: true, dir: pkgDir(folder), manifestBackup: backup };
}

// trash: (경로) => Promise|void — Electron 의 shell.trashItem. 없으면 .polychrome_backup/bridge/ 로 옮긴다(삭제하지 않음).
async function uninstall(folder, trash) {
  const m = readManifest(folder);
  if (!m) throw new Error('Packages/manifest.json 을 읽을 수 없습니다.');
  const backup = backupManifest(folder);
  if (m.dependencies && m.dependencies[PKG]) { delete m.dependencies[PKG]; fs.writeFileSync(manifestPath(folder), JSON.stringify(m, null, 2) + '\n'); }
  let removed = null;
  if (fs.existsSync(pkgDir(folder))) {
    if (trash) await trash(pkgDir(folder));
    else { const to = path.join(folder, '.polychrome_backup', 'bridge', 'removed-' + PKG + '-' + Date.now()); fs.mkdirSync(path.dirname(to), { recursive: true }); fs.renameSync(pkgDir(folder), to); }
    removed = pkgDir(folder);
  }
  const meta = pkgDir(folder) + '.meta';
  if (fs.existsSync(meta)) { try { fs.renameSync(meta, path.join(folder, '.polychrome_backup', 'bridge', path.basename(meta) + '.' + Date.now())); } catch { /* ignore */ } }
  return { removed, manifestBackup: backup };
}

module.exports = { PKG, status, install, uninstall };
