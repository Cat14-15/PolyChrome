'use strict';
// 12-06 문서 읽기: 워드(.docx/.doc), 엑셀(.xlsx/.xls/.ods/.csv), 파워포인트(.pptx), 한글(.hwpx/.hwp)에서 글자를 뽑는다.
// PDF 는 렌더러(pdf.js)에서 읽는다(스캔본은 페이지를 사진으로 바꿔야 해서).
const zlib = require('zlib');

const MAX_CHARS = 60000;
const clean = (t) => String(t || '').replace(/\r/g, '').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
const xmlText = (s) => s.replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&amp;/g, '&');

// 워드 표는 "| 칸 | 칸 |" 줄로 남긴다
function htmlToText(html) {
  let s = html.replace(/<t([dh])[^>]*>([\s\S]*?)<\/t\1>/g, (_, _t, inner) => ' ' + inner.replace(/<\/p>\s*<p[^>]*>/g, ' / ').replace(/<\/?p[^>]*>/g, '').trim() + ' |')
    .replace(/<tr[^>]*>/g, '\n|').replace(/<\/(p|h\d|li|tr)>/g, '\n').replace(/<li[^>]*>/g, '- ').replace(/<br\s*\/?>/g, '\n');
  return xmlText(s);
}

async function docx(buf) {
  const mammoth = require('mammoth');
  const r = await mammoth.convertToHtml({ buffer: buf });
  return htmlToText(r.value);
}
async function doc(buf) {
  const WordExtractor = require('word-extractor');
  const d = await new WordExtractor().extract(buf);
  return [d.getBody(), d.getFootnotes && d.getFootnotes(), d.getEndnotes && d.getEndnotes()].filter(Boolean).join('\n\n');
}
function sheet(buf) {
  const XLSX = require('xlsx');
  const wb = XLSX.read(buf, { type: 'buffer', cellDates: true });
  return wb.SheetNames.map((n) => {
    const csv = XLSX.utils.sheet_to_csv(wb.Sheets[n], { blankrows: false });
    return `[시트: ${n}]\n${csv}`;
  }).join('\n\n');
}
async function zipXml(buf, re, sortKey) {
  const JSZip = require('jszip');
  const z = await JSZip.loadAsync(buf);
  const names = Object.keys(z.files).filter((n) => re.test(n)).sort((a, b) => sortKey(a) - sortKey(b));
  const out = [];
  for (const n of names) out.push(await z.file(n).async('string'));
  return out;
}
const num = (n) => +((n.match(/(\d+)\.xml$/) || [])[1] || 0);
async function pptx(buf) {
  const slides = await zipXml(buf, /^ppt\/slides\/slide\d+\.xml$/, num);
  return slides.map((x, i) => `[슬라이드 ${i + 1}]\n` + xmlText(x.replace(/<\/a:p>/g, '\n'))).join('\n\n');
}
async function hwpx(buf) {
  const secs = await zipXml(buf, /^Contents\/section\d+\.xml$/i, num);
  return secs.map((x) => xmlText(x.replace(/<\/hp:p>/g, '\n').replace(/<hp:tab[^>]*\/>/g, '\t').replace(/<\/hp:tc>/g, ' | '))).join('\n\n');
}

// 옛 한글(.hwp 5.0): OLE 묶음 파일 안의 BodyText/SectionN 레코드에서 문단 글자(태그 67)를 뽑는다.
function hwp(buf) {
  const XLSX = require('xlsx');
  const cfb = XLSX.CFB.read(buf, { type: 'buffer' });
  const get = (p) => XLSX.CFB.find(cfb, p);
  const head = get('/FileHeader');
  if (!head) throw new Error('한글(HWP 5.0) 파일이 아닙니다');
  const flags = Buffer.from(head.content).readUInt32LE(36);
  if (flags & 2) throw new Error('암호가 걸린 한글 파일입니다');
  const compressed = !!(flags & 1);
  const texts = [];
  for (let i = 0; ; i++) {
    const e = get(`/BodyText/Section${i}`);
    if (!e) break;
    let data = Buffer.from(e.content);
    if (compressed) data = zlib.inflateRawSync(data);
    let off = 0;
    while (off + 4 <= data.length) {
      const h = data.readUInt32LE(off); off += 4;
      const tag = h & 0x3ff; let size = h >>> 20;
      if (size === 0xfff) { size = data.readUInt32LE(off); off += 4; }
      if (tag === 67) texts.push(paraText(data.subarray(off, off + size)));
      off += size;
    }
    texts.push('');
  }
  let t = texts.join('\n');
  if (!t.trim() && get('/PrvText')) t = Buffer.from(get('/PrvText').content).toString('utf16le'); // 미리보기 글자(앞부분)로 대신
  if (flags & 4 && !t.trim()) throw new Error('배포용(보호된) 한글 파일이라 글자를 꺼낼 수 없습니다');
  return t;
}
function paraText(b) {
  let s = '';
  for (let i = 0; i + 1 < b.length;) {
    const c = b.readUInt16LE(i);
    if (c < 32) {
      if (c === 9) s += '\t';
      else if (c === 10 || c === 13) s += '\n';
      // 1~9, 11, 12, 14~23 은 8칸(16바이트)짜리 조판 부호
      if ((c >= 1 && c <= 9) || c === 11 || c === 12 || (c >= 14 && c <= 23)) { i += 16; continue; }
      i += 2; continue;
    }
    s += String.fromCharCode(c); i += 2;
  }
  return s;
}

async function extract(name, bytes) {
  const buf = Buffer.from(bytes);
  const ext = (String(name).match(/\.([a-z0-9]+)$/i) || [])[1]?.toLowerCase();
  let text, kind;
  if (ext === 'docx') { text = await docx(buf); kind = '워드'; }
  else if (ext === 'doc') { text = await doc(buf); kind = '워드(옛 형식)'; }
  else if (['xlsx', 'xlsm', 'xls', 'ods', 'csv'].includes(ext)) { text = sheet(buf); kind = '엑셀'; }
  else if (ext === 'pptx') { text = await pptx(buf); kind = '파워포인트'; }
  else if (ext === 'hwpx') { text = await hwpx(buf); kind = '한글'; }
  else if (ext === 'hwp') { text = hwp(buf); kind = '한글(옛 형식)'; }
  else throw new Error('읽을 수 없는 문서 형식입니다');
  text = clean(text);
  if (!text) throw new Error('문서에서 글자를 찾지 못했습니다');
  return { kind, text: text.slice(0, MAX_CHARS), truncated: text.length > MAX_CHARS };
}

module.exports = { extract, paraText };
