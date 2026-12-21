const path = require('node:path');
const fs = require('node:fs');
const { execFile } = require('node:child_process');

function requested(text, files) {
  if (!/pdf|피디에프/i.test(text) && !files.some(Boolean)) return false;
  if (/방법|하는\s*법|어떻게|가능|할\s*수|칠\s*수|하지\s*마|합치지|말고|되나요|기능|알려|설명|뭐야|않고|되니|코드|스크립트|요약|번역|내용|how to|can you/i.test(text)) return false;
  return /합쳐|합치기|합해|합치세요|병합|결합|하나로\s*(?:묶|만들)|이어\s*붙|merge|combine/i.test(text);
}

async function run(files, dir, signal) {
  if (files.length < 2 || files.length > 10 || !files.every(f => typeof f === 'string' && /^[a-z]:[\\/].+\.pdf$/i.test(f)))
    return { text: '이 컴퓨터의 PDF 파일만 2~10개 첨부하고 “PDF 합쳐줘”라고 해 주세요. 첨부 순서대로 합칩니다.' };
  const python = path.join(require('node:os').homedir(), 'AppData', 'Local', 'Programs', 'Python', 'Python311', 'python.exe');
  if (!fs.existsSync(python)) return { text: 'PDF 합치기에 필요한 Python 3.11을 찾지 못했어요.' };
  const file = path.join(dir(), '합친 문서-' + require('node:crypto').randomUUID().slice(0, 12) + '.pdf');
  const tmp = file + '.tmp.pdf';
  try {
    const pages = await new Promise((resolve, reject) => {
      execFile(python, ['-I', '-X', 'utf8', path.join(__dirname, 'pdf_merge.py'), tmp, ...files],
        { windowsHide: true, timeout: 120000, signal }, (err, out) => err ? reject(err) : resolve(Number(out.trim())));
    });
    if (!pages || signal?.aborted) throw new Error();
    fs.renameSync(tmp, file);
    return { text: 'PDF ' + files.length + '개를 첨부 순서대로 합쳤어요. 총 ' + pages + '쪽입니다.\n파일: ' + file,
      doc: { file, name: path.basename(file), type: 'pdf' } };
  } catch (e) {
    return { text: /No module named/.test(e.message) ? 'PDF 합치기에 필요한 PyMuPDF가 없어요.' : 'PDF를 합치지 못했어요. 원본 파일의 위치, 암호 잠금, 손상 여부와 저장 공간을 확인해 주세요.' };
  } finally {
    if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
  }
}
module.exports = { requested, run };

