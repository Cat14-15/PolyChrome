APP = r"C:\Users\user\Desktop\PolyChrome\app"


def sub(s, a, b, count=1):
    assert a in s, a[:90]
    return s.replace(a, b, count)


# ---------------- main.js ----------------
p = APP + r"\main.js"
s = open(p, encoding="utf8").read()

s = sub(s, "const { app, BrowserWindow, ipcMain, dialog, Menu, nativeTheme } = require('electron');",
        "const { app, BrowserWindow, ipcMain, dialog, Menu, nativeTheme, shell } = require('electron');")
s = sub(s, "const { prepareContext } = require('./clm');",
        "const { prepareContext } = require('./clm');\nconst { runAmber, POLICY: AMBER_POLICY } = require('./amber');")
s = sub(s, "async function handleChat({ headId, messages, folder, effort }) {",
        "async function handleChat({ headId, messages, folder, effort, web }) {")

# extra room for tool results when Amber may search the web
s = sub(s, "    const context = await prepareContext(msgs, countTokens, { limit: CTX, reserve: maxTokens, margin: 256 });",
        "    const useWeb = !!web && head.id === 'amber';\n    // Web results are appended to the prompt after this budget is computed, so keep room for them.\n    const context = await prepareContext(msgs, countTokens, { limit: CTX, reserve: maxTokens + (useWeb ? 2800 : 0), margin: 256 });")

# web branch wraps the existing streaming call
a = "    const res = await fetch(`${BASE}/v1/chat/completions`, {\n      method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: aborter.signal,\n      body: JSON.stringify({ messages: context.messages, stream: true, temperature: 0.3, max_tokens: maxTokens,"
assert a in s
web_branch = """    let full = '';
    let thought = false;
    let usage = null;
    let timings = null;
    let webTrace = null;
    if (useWeb) {
      // Amber with web access on: the model may search / read pages, then answers from the results (see amber.js).
      send('status', { state: 'busy', head: head.id, text: '웹 검색이 필요한지 확인하는 중…' });
      const result = await runAmber({
        base: BASE, system: AMBER_POLICY, messages: context.messages.slice(1), webEnabled: true, webOptions: { provider: 'wikipedia' },
        maxTokens, thinking: eff.think, signal: aborter.signal,
        onDelta: (d) => { full += d; send('delta', { text: d }); },
        onTool: (e) => send('status', { state: 'busy', head: head.id, text: e.phase === 'start' ? '웹에서 찾는 중…' : '찾은 내용을 읽는 중…' }),
      });
      if (!full) { full = result.text; if (full) send('delta', { text: full }); }
      webTrace = result.trace.map((c) => ({ name: c.name, ...c.args, ok: c.ok, forced: !!c.forced }));
    } else {
"""
s = sub(s, a, web_branch + a)
# remove the old declarations of the variables now declared above
old_decl = "    let buf = '';\n    let full = '';\n    let thought = false;\n    let usage = null;\n    let timings = null;\n"
s = sub(s, old_decl, "    let buf = '';\n")
# close the else block after the read loop, before meta
a = "    const meta = {\n      head: head.id, routed,"
s = sub(s, a, "    }\n" + a)
s = sub(s, "      effort: effort || 'low', thought,\n", "      effort: effort || 'low', thought, ...(webTrace ? { web: webTrace } : {}),\n")

# open source links in the user's browser, http(s) only, on an explicit click
s = sub(s, "  ipcMain.handle('chat:abort'", "  ipcMain.handle('link:open', (_e, url) => {\n    try { const u = new URL(String(url)); if (u.protocol === 'https:' || u.protocol === 'http:') shell.openExternal(u.toString()); } catch { /* ignore invalid */ }\n  });\n  ipcMain.handle('chat:abort'")
open(p, "w", encoding="utf8").write(s)

# ---------------- preload.js ----------------
p = APP + r"\preload.js"
s = open(p, encoding="utf8").read()
s = sub(s, "  abort:", "  openLink: (url) => ipcRenderer.invoke('link:open', String(url)),\n  abort:")
open(p, "w", encoding="utf8").write(s)

# ---------------- renderer/app.js ----------------
p = APP + r"\renderer\app.js"
s = open(p, encoding="utf8").read()

s = sub(s, "effort: state.effort }", "effort: state.effort, web: state.web === '1' }")
# status text during web steps
s = sub(s, "t.textContent = s.state === 'busy' && !s.text.includes('생각') ? '답변을 만드는 중…' : s.text;",
        "t.textContent = s.state === 'busy' && !/생각|웹|찾|검색/.test(s.text) ? '답변을 만드는 중…' : s.text;")

# bare URLs and markdown links become clickable spans
s = sub(s, """        .replace(/\\[([^\\]\\n]+)\\]\\((https?:\\/\\/[^\\s)]+)\\)/g, '<span class="link" title="$2">$1</span>');""",
        """        .replace(/\\[([^\\]\\n]+)\\]\\((https?:\\/\\/[^\\s)]+)\\)/g, '<span class="link" data-url="$2" title="$2">$1</span>')
        .replace(/(^|[\\s(])(https?:\\/\\/[^\\s<)\\]]+[^\\s<)\\].,;:!?])/g, '$1<span class="link" data-url="$2" title="$2">$2</span>');""")

# web toggle state + menu item + chip
s = sub(s, "  state.effort = pref.get('poly.effort', 'low');", """  state.web = pref.get('poly.web', '0');
  function renderWeb() {
    const on = state.web === '1';
    $('web-chip').hidden = !on;
    $('m-web-s').textContent = on ? '켜짐 · Amber가 위키백과를 검색합니다. 질문 일부가 외부로 전송됩니다.' : '꺼짐 · Amber가 인터넷을 쓰지 않습니다.';
    $('m-web').setAttribute('aria-pressed', String(on));
  }
  function toggleWeb() { state.web = state.web === '1' ? '0' : '1'; pref.set('poly.web', state.web); renderWeb(); }
  $('m-web').addEventListener('click', () => { toggleWeb(); closeMenus(); });
  $('web-chip').addEventListener('click', toggleWeb);
  document.addEventListener('click', (e) => { const l = e.target.closest && e.target.closest('.link[data-url]'); if (l) window.poly.openLink(l.dataset.url); });
  state.effort = pref.get('poly.effort', 'low');""")
s = sub(s, "  function renderAll() { renderTitle(); renderEffort();", "  function renderAll() { renderWeb(); renderTitle(); renderEffort();")
# globe icon
s = sub(s, "    brain: '", "    globe: '<circle cx=\"12\" cy=\"12\" r=\"9\"/><path d=\"M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18\"/>',\n    brain: '")
open(p, "w", encoding="utf8").write(s)

# ---------------- renderer/index.html ----------------
p = APP + r"\renderer\index.html"
s = open(p, encoding="utf8").read()
s = sub(s, '                <button id="m-folder" class="menu-item" type="button">',
        '                <button id="m-web" class="menu-item" type="button" aria-pressed="false"><span class="ic"><i data-i="globe"></i></span><span class="mi-t"><strong>웹 검색 (Amber)</strong><small id="m-web-s">꺼짐 · Amber가 인터넷을 쓰지 않습니다.</small></span></button>\n                <button id="m-folder" class="menu-item" type="button">')
s = sub(s, '            <button id="folder" class="chip-btn"', '            <button id="web-chip" class="chip-btn" type="button" title="웹 검색 켜짐 — 클릭하면 끕니다" hidden><i data-i="globe"></i><span>웹</span></button>\n            <button id="folder" class="chip-btn"')
open(p, "w", encoding="utf8").write(s)

# ---------------- renderer/styles.css ----------------
p = APP + r"\renderer\styles.css"
s = open(p, encoding="utf8").read()
s += "\n.body .link[data-url] { cursor: pointer; }\n.body .link[data-url]:hover { text-decoration-color: var(--fg); }\n#m-web[aria-pressed=\"true\"] .ic { color: var(--fg); }\n"
open(p, "w", encoding="utf8").write(s)
print("patched")
