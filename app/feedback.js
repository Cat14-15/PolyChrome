'use strict';
const fs = require('fs');
const path = require('path');
// Feedback on answers, appended as one JSON line per click (future training / eval data).
function normalizeFeedback(e, now = Date.now()) {
  const f = e && e.feedback;
  if (f !== 'up' && f !== 'down' && f !== 'none') return null;
  const idx = Number(e.index);
  if (!Number.isInteger(idx) || idx < 0) return null;
  const s = (v) => (v == null ? null : String(v).slice(0, 80));
  const reasons = Array.isArray(e.reasons) ? e.reasons.slice(0, 6).map((r) => String(r).slice(0, 40)) : [];
  const comment = e.comment == null ? null : String(e.comment).slice(0, 1000);
  return { chatId: s(e.chatId), index: idx, head: s(e.head), tier: s(e.tier), feedback: f, reasons, comment, ts: new Date(now).toISOString() };
}
function appendFeedback(file, entry, now) {
  const rec = normalizeFeedback(entry, now);
  if (!rec) return false;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, JSON.stringify(rec) + '\n');
  return true;
}
module.exports = { normalizeFeedback, appendFeedback };
