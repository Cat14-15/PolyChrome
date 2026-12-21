APP = r"C:\Users\user\Desktop\PolyChrome\app\renderer"


def sub(s, a, b):
    assert a in s, a[:90]
    return s.replace(a, b, 1)


p = APP + r"\app.js"
s = open(p, encoding="utf8").read()

# ---------- aborted answers stay on screen (the question is kept, only the answer is missing) ----------
s = sub(s, "    else if (m.error) body.innerHTML = `<span class=\"err\">${esc(m.error)}</span>`;\n    else body.innerHTML = renderMarkdown(m.content || '');",
        "    else if (m.error) body.innerHTML = `<span class=\"err\">${esc(m.error)}</span>`;\n"
        "    else if (m.aborted && !m.content) body.innerHTML = '<span class=\"muted-note\">응답을 중단했습니다.</span>';\n"
        "    else body.innerHTML = renderMarkdown(m.content || '') + (m.aborted ? '<p class=\"muted-note\">(여기서 중단했습니다)</p>' : '');")

# ---------- sending: submit(text, files), queue, interrupt ----------
a = s.index("  /* ---------- sending ---------- */")
b = s.index("  els.composer.addEventListener('submit'")
new_sending = r"""  /* ---------- sending ---------- */
  // While an answer is being written:
  //   Enter       -> stop it and answer again with the new message (unanswered questions are merged into one request)
  //   Ctrl+Enter  -> queue the message; it is sent when the current answer is finished
  state.queue = [];
  state.interrupt = null;

  const takeAttachments = () => {
    const files = state.attach.map((f) => ({ name: f.name, text: f.text, truncated: f.truncated }));
    state.attach = [];
    renderAttach();
    return files;
  };

  function renderQueue() {
    const box = $('queue-list');
    if (!box) return;
    box.innerHTML = '';
    state.queue.forEach((q, i) => {
      const row = document.createElement('div');
      row.className = 'queue-item';
      row.innerHTML = `<span class="q-tag">대기 ${i + 1}</span><span class="q-text"></span><button type="button" aria-label="대기열에서 빼기">${icon('x')}</button>`;
      row.querySelector('.q-text').textContent = q.text + (q.files.length ? `  (파일 ${q.files.length})` : '');
      row.querySelector('button').addEventListener('click', () => { state.queue.splice(state.queue.indexOf(q), 1); renderQueue(); });
      box.appendChild(row);
    });
    box.hidden = !state.queue.length;
  }

  // Requests sent to the model: skip empty stopped answers, and merge consecutive messages of the same role so
  // questions that never got an answer are read together.
  function buildSending(messages) {
    const out = [];
    for (const m of messages) {
      if (m.aborted && !m.content) continue;
      const content = m.content + fileBlock(m.files);
      if (!content) continue;
      const prev = out[out.length - 1];
      if (prev && prev.role === m.role) prev.content += '\n\n' + content;
      else out.push({ role: m.role, content });
    }
    return out;
  }

  async function submit(text, filesArg) {
    if (!text.trim() || state.running) return;
    const chat = state.current;
    const files = filesArg || takeAttachments();
    chat.messages.push({ role: 'user', content: text.trim(), ...(files.length ? { files } : {}) });
    if (chat.title === '새 대화') chat.title = text.trim().slice(0, 28);
    renderTitle();
    const sending = buildSending(chat.messages);
    const draft = { role: 'assistant', content: '', head: state.head };
    els.empty.style.display = 'none';
    renderList();
    els.messages.appendChild(messageEl(chat.messages[chat.messages.length - 1]));
    const el = messageEl({ ...draft, content: '' }, true);
    els.messages.appendChild(el);
    const body = el.querySelector('.body');
    startThinking(el, '생각하는 중…');
    state.stream = { text: '', body, el, thinking: true };
    els.messages.scrollTop = els.messages.scrollHeight;
    setRunning(true);

    const res = await window.poly.send({ headId: state.head, messages: sending, folder: chat.folder || null, effort: state.effort, web: state.web === '1' });
    body.classList.remove('cursor');
    const partial = state.stream.text;
    state.stream = null;
    setRunning(false);

    if (res.error) {
      chat.messages.push({ role: 'assistant', head: draft.head, content: partial, error: res.error });
    } else if (res.aborted) {
      // Keep the question on screen; only the answer is missing (or cut off).
      chat.messages.push({ role: 'assistant', head: draft.head, content: partial, aborted: true });
    } else {
      chat.messages.push({ role: 'assistant', head: res.meta.head, via: draft.head, content: res.text, meta: res.meta });
    }
    persist();
    renderAll();
    scheduleWarm();

    // What to do next: a message typed with Enter while this one was running replaces the rest of this turn;
    // otherwise send the next queued message. After an error, hand the queued text back so nothing is lost.
    if (state.interrupt) {
      const next = state.interrupt; state.interrupt = null;
      await submit(next.text, next.files);
    } else if (res.error && state.queue.length) {
      els.input.value = state.queue.map((q) => q.text).join('\n\n');
      state.queue.forEach((q) => q.files.forEach((f) => state.attach.push(f)));
      state.queue = [];
      renderQueue(); renderAttach(); autosize(); renderCtx();
    } else if (state.queue.length) {
      const next = state.queue.shift();
      renderQueue();
      await submit(next.text, next.files);
    }
  }

"""
s = s[:a] + new_sending + s[b:]

# ---------- keyboard: Enter / Ctrl+Enter ----------
s = sub(s, "    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); els.composer.requestSubmit(); }",
        """    if (e.key !== 'Enter' || e.shiftKey || e.isComposing) return;
    e.preventDefault();
    const text = els.input.value;
    if (!state.running) { els.composer.requestSubmit(); return; }
    if (!text.trim()) return;
    const files = takeAttachments();
    els.input.value = '';
    autosize(); renderCtx();
    if (e.ctrlKey || e.metaKey) { state.queue.push({ text: text.trim(), files }); renderQueue(); return; }
    // Enter while answering: stop and redo with the new message (a second Enter just adds to the pending message).
    if (state.interrupt) { state.interrupt.text += '\\n\\n' + text.trim(); state.interrupt.files.push(...files); return; }
    state.interrupt = { text: text.trim(), files };
    window.poly.abort();""")

# ---------- hint text while running ----------
s = sub(s, "    els.send.classList.toggle('stop', on);\n", "    els.send.classList.toggle('stop', on);\n    els.input.placeholder = on ? 'Enter: 지금 보내고 답변 다시 받기 · Ctrl+Enter: 끝난 뒤에 보내기' : 'Polychrome에게 질문하거나 작업을 지시하세요';\n")
open(p, "w", encoding="utf8").write(s)

# ---------- index.html ----------
p = APP + r"\index.html"
s = open(p, encoding="utf8").read()
s = sub(s, '          <div id="swap-note" class="swap-note"', '          <div id="queue-list" class="queue-list" hidden></div>\n          <div id="swap-note" class="swap-note"')
open(p, "w", encoding="utf8").write(s)

# ---------- styles.css ----------
p = APP + r"\styles.css"
s = open(p, encoding="utf8").read()
s += """

/* ---------- message queue (Ctrl+Enter while answering) and stopped answers ---------- */
.queue-list { display: flex; flex-direction: column; gap: 4px; margin: 0 0 8px; }
.queue-item { display: flex; align-items: center; gap: 8px; padding: 5px 8px 5px 10px; border-radius: 8px; font-size: 12.5px; background: color-mix(in srgb, var(--fg) 6%, transparent); border: 1px solid color-mix(in srgb, var(--fg) 12%, transparent); }
.queue-item .q-tag { flex: none; font-size: 11px; color: var(--muted); border: 1px solid var(--border); border-radius: 999px; padding: 0 7px; }
.queue-item .q-text { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.queue-item button { display: inline-grid; place-items: center; width: 20px; height: 20px; border: 0; background: transparent; color: var(--muted); border-radius: 5px; cursor: pointer; }
.queue-item button:hover { background: color-mix(in srgb, var(--fg) 12%, transparent); }
.queue-item button svg { width: 12px; height: 12px; stroke: currentColor; fill: none; stroke-width: 2; stroke-linecap: round; }
.muted-note { color: var(--muted); font-size: 12.5px; }
"""
open(p, "w", encoding="utf8").write(s)
print("patched")
