// 앱을 따로 된 사용자 폴더·화면 밖 창으로 켜서 한 대화에서 여러 요청을 실제 화면으로 보낸다. electron drive22.js (POLY_E2E, POLY_E2E_TAG, QS=JSON[{q,f?}])
const { app, BrowserWindow } = require('electron'), path = require('path'), fs = require('fs'); const APP = path.resolve(__dirname, '../../app'); process.env.POLY_E2E_DRIVER = '1'; process.env.POLY_E2E_QUIET = '1';
app.setAppPath && app.setAppPath(APP); process.chdir(APP); const out = process.env.POLY_E2E, tag = process.env.POLY_E2E_TAG; fs.mkdirSync(out, { recursive: true }); require(path.join(APP, 'main.js')); const sleep = (t) => new Promise((r) => setTimeout(r, t));
app.whenReady().then(async () => { try {
  let w; for (let i = 0; i < 60 && !w; i++) { await sleep(500); w = BrowserWindow.getAllWindows().find((x) => /index\.html/.test(x.webContents.getURL())); } if (!w) throw new Error('창 없음'); await sleep(2500); w.showInactive(); const js = (c) => w.webContents.executeJavaScript(c);
  await js(`[...document.querySelectorAll('button')].filter(b=>/건너뛰기|나중에|시작하기|닫기/.test(b.textContent)&&b.offsetParent).forEach(b=>b.click())`); await sleep(600);
  for (const [k, { q, f }] of JSON.parse(process.env.QS).entries()) {
    const n0 = await js(`document.querySelectorAll('.msg.assistant').length`);
    if (f) { const b = fs.readFileSync(f).toString('base64'); await js(`(() => { const u = Uint8Array.from(atob('${b}'), c => c.charCodeAt(0)); const dt = new DataTransfer(); dt.items.add(new File([u], 'test.png', { type: 'image/png' })); document.getElementById('composer').dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true })); })()`); await sleep(1500); }
    await js(`(() => { const i = document.getElementById('input'); i.value = ${JSON.stringify(q)}; i.dispatchEvent(new Event('input')); document.getElementById('composer').requestSubmit(); })()`);
    const t0 = Date.now(); let done = false; while (Date.now() - t0 < 400000) { await sleep(1000); done = await js(`document.getElementById('send').getAttribute('aria-label') === '전송' && document.querySelectorAll('.msg.assistant').length > ${n0}`); if (done && Date.now() - t0 > 4000) break; }
    await sleep(1200); const text = await js(`[...document.querySelectorAll('.msg.assistant')].pop()?.innerText || ''`); try { fs.writeFileSync(path.join(out, tag + '-' + k + '.png'), (await w.webContents.capturePage()).toPNG()); } catch {}
    console.log('DRIVE ' + JSON.stringify({ k, q, done, secs: Math.round((Date.now() - t0) / 1000), text }));
  } } catch (e) { console.log('DRIVE FAIL ' + e.stack); } app.quit(); setTimeout(() => app.exit(0), 8000); });
