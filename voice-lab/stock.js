'use strict';
// 12-15 CC0(저작자 표시 없이 써도 되는) 무료 소재 가져오기. Openverse 공개 검색(키 불필요)에서 license=cc0 만 받는다.
// 받은 파일은 캐시 폴더에 두고 출처를 credits.json 에 남긴다. 영상은 CC0 소재가 거의 없어 사진·소리만 다룬다.
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const API = 'https://api.openverse.org/v1/';
const UA = { 'User-Agent': 'polychrome-desktop' };
const okHost = (u) => { try { const x = new URL(u); return x.protocol === 'https:'; } catch { return false; } };

async function search(kind, q, n = 8) {
  q = String(q || '').trim().slice(0, 80); if (!q) return [];
  const k = kind === 'audio' ? 'audio' : 'images';
  const u = API + k + '/?license=cc0&mature=false&page_size=' + Math.min(20, n * 2) + '&q=' + encodeURIComponent(q) + (k === 'images' ? '&aspect_ratio=tall' : '');
  const r = await fetch(u, { headers: UA, signal: AbortSignal.timeout(15000) }); if (!r.ok) throw new Error('소재 검색 실패 ' + r.status);
  const j = await r.json();
  return (j.results || []).filter((x) => x.license === 'cc0' && okHost(x.url)).slice(0, n).map((x) => ({ id: x.id, kind: k === 'audio' ? 'audio' : 'image', title: String(x.title || '').slice(0, 60), url: x.url, thumb: x.thumbnail && okHost(x.thumbnail) ? x.thumbnail : x.url, creator: x.creator || '', landing: x.foreign_landing_url || '', duration: x.duration || 0, size: x.filesize || 0 }));
}
async function download(item, dir, maxBytes = 25 * 1024 * 1024) {
  if (!okHost(item.url)) throw new Error('받을 수 없는 주소예요');
  fs.mkdirSync(dir, { recursive: true });
  const ext = (path.extname(new URL(item.url).pathname) || (item.kind === 'audio' ? '.mp3' : '.jpg')).toLowerCase().replace(/[^.a-z0-9]/g, '').slice(0, 5);
  const f = path.join(dir, String(item.id).replace(/[^a-z0-9-]/gi, '') + ext);
  if (fs.existsSync(f) && fs.statSync(f).size > 1000) return f;
  const r = await fetch(item.url, { headers: UA, signal: AbortSignal.timeout(60000) }); if (!r.ok) throw new Error('내려받기 실패 ' + r.status);
  const buf = Buffer.from(await r.arrayBuffer()); if (buf.length > maxBytes) throw new Error('파일이 너무 커요'); fs.writeFileSync(f, buf);
  try { const cp = path.join(dir, 'credits.json'); const c = fs.existsSync(cp) ? JSON.parse(fs.readFileSync(cp, 'utf8')) : {}; c[path.basename(f)] = { title: item.title, creator: item.creator, source: item.landing, license: 'CC0 1.0' }; fs.writeFileSync(cp, JSON.stringify(c, null, 1)); } catch { /* 출처 기록 실패는 무시 */ }
  return f;
}
// 사진 한 장을 영상 길이만큼의 클립으로 만든다(원본 영상과 같은 크기, 천천히 밀고 들어가는 움직임)
function stillToClip(ff, img, out, { w, h, sec = 3 }) {
  return new Promise((res) => {
    const W = Math.round(w / 2) * 2, H = Math.round(h / 2) * 2, F = Math.round(sec * 24);
    const vf = `scale=${W * 2}:${H * 2}:force_original_aspect_ratio=increase,crop=${W * 2}:${H * 2},zoompan=z='1+0.12*on/${F}':d=${F}:x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':s=${W}x${H}:fps=24,format=yuv420p`;
    const p = spawn(ff, ['-y', '-i', img, '-vf', vf, '-t', String(sec), '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-an', out], { windowsHide: true });
    p.on('error', () => res(false)); p.on('close', (c) => res(c === 0 && fs.existsSync(out)));
  });
}
// 장면 전환 효과음(쉭·쿵)을 CC0 소리에서 한 번 받아 두고 계속 쓴다. 못 받으면 null(직접 합성한 소리로 대신한다)
async function sfxPack(dir) {
  const want = { whoosh: ['whoosh', 'swoosh', 'swish air', 'transition whoosh'], hit: ['impact hit', 'boom hit', 'cinematic hit'] }; const res = { whoosh: [], hit: [] };
  try {
    fs.mkdirSync(dir, { recursive: true });
    for (const k of Object.keys(want)) {
      for (const [i, q] of want[k].entries()) {
        const f = path.join(dir, 'sfx-' + k + i + '.mp3'); if (fs.existsSync(f)) { res[k].push(f); continue; }
        try { const list = (await search('audio', q, 10)).filter((x) => x.duration && x.duration <= 3500).sort((a, b) => a.duration - b.duration); if (!list.length) continue; const g = await download(list[0], dir, 3 * 1024 * 1024); fs.copyFileSync(g, f); res[k].push(f); } catch { /* 이 소리만 건너뜀 */ }
      }
    }
  } catch { /* 합성 소리로 대신 */ }
  return res.whoosh.length || res.hit.length ? res : null;
}
module.exports = { search, download, stillToClip, sfxPack };
