// 12-13 영상 편집: 모델이 쓴 편집 계획(ops)을 앱이 검사해서 ffmpeg 명령으로 바꿔 실행한다. 모델이 명령어를 직접 쓰지 않으므로 허용된 동작과 값 범위만 통한다.
// ops 예: [{op:'trim',start:3,end:10},{op:'speed',factor:2},{op:'mute'},{op:'scale',width:720},{op:'rotate',deg:90},{op:'fade',in:1,out:1},{op:'subtitles'},{op:'gif',fps:12,width:480},{op:'audio_only'}]
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

function findFfmpeg() {
  const cands = [];
  for (const d of String(process.env.PATH || '').split(path.delimiter)) if (d) cands.push(path.join(d, 'ffmpeg.exe'));
  if (process.env.LOCALAPPDATA) cands.push(path.join(process.env.LOCALAPPDATA, 'Microsoft', 'WinGet', 'Links', 'ffmpeg.exe'));
  for (const c of cands) { try { if (fs.existsSync(c)) return c; } catch { /* skip */ } }
  return null;
}

const toSec = (v) => {
  if (v == null || v === '') return null;
  if (typeof v === 'number') return Number.isFinite(v) && v >= 0 ? v : null;
  const s = String(v).trim(); if (/^\d+(\.\d+)?$/.test(s)) return Number(s);
  const m = /^(?:(\d+):)?(\d{1,2}):(\d{1,2}(?:\.\d+)?)$/.exec(s); if (!m) return null;
  return (Number(m[1] || 0) * 3600) + Number(m[2]) * 60 + Number(m[3]);
};
const num = (v, lo, hi, dflt) => { const n = Number(v); return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : dflt; };

// 영상 정보: ffmpeg -i 의 메시지에서 길이·크기·소리 유무를 읽는다
function probe(file, ff = findFfmpeg()) {
  return new Promise((resolve) => {
    if (!ff) return resolve({ error: 'ffmpeg 를 찾지 못했어요' });
    const p = spawn(ff, ['-hide_banner', '-i', file], { windowsHide: true }); let err = '';
    p.stderr.on('data', (d) => { err += d; }); p.on('error', (e) => resolve({ error: e.message }));
    p.on('close', () => {
      const d = /Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(err); const v = /Video:.*?,\s*(\d{2,5})x(\d{2,5})/.exec(err);
      if (!d || !v) return resolve({ error: '영상 정보를 읽지 못했어요' });
      resolve({ duration: Number(d[1]) * 3600 + Number(d[2]) * 60 + Number(d[3]), width: Number(v[1]), height: Number(v[2]), hasAudio: /Audio:/.test(err) });
    });
  });
}

// 계획 -> { args, ext, notes } . 값이 이상하면 { error }
function plan(ops, info, opt = {}) {
  if (!Array.isArray(ops) || !ops.length) return { error: '할 편집이 없어요' };
  if (ops.length > 24) return { error: '한 번에 24가지까지만 할 수 있어요' };
  ops = [...ops.filter((o) => o && o.op === 'subtitles'), ...ops.filter((o) => !(o && o.op === 'subtitles'))]; // 자막은 받아쓴 시각 기준이라 자르기보다 먼저 입힌다
  const extras = []; const vf = [], af = [], notes = []; let dur = info.duration, ext = 'mp4', mute = false, audioOnly = false, gif = null, srt = null;
  let curW = info.width, curH = info.height; let frameAt = null;
  for (const o of ops) {
    const k = String(o && o.op || '');
    if (k === 'frame') { const at = toSec(o.at); if (at == null || at < 0 || at > info.duration) return { error: '사진으로 뽑을 시각이 영상 길이(' + Math.round(info.duration * 10) / 10 + '초) 안에 있어야 해요' }; frameAt = at; notes.push(Math.round(at * 10) / 10 + '초 장면을 사진으로 저장'); }
    else if (k === 'trim') {
      const s = toSec(o.start) || 0; let e = toSec(o.end); if (e == null && toSec(o.duration) != null) e = s + toSec(o.duration); if (e == null) e = dur;
      if (e > dur) e = dur; if (s >= e) return { error: '자르는 구간이 맞지 않아요(시작 ' + s + '초, 끝 ' + e + '초, 영상 길이 ' + Math.round(dur * 10) / 10 + '초)' };
      vf.push('trim=start=' + s + ':end=' + e + ',setpts=PTS-STARTPTS'); af.push('atrim=start=' + s + ':end=' + e + ',asetpts=PTS-STARTPTS'); dur = e - s; notes.push(s + '초~' + e + '초만 남김');
    } else if (k === 'keep') {
      // 여러 구간만 남기고 이어 붙임: ranges [[시작,끝],...] (초). 구간은 시간 순서로, 겹치면 합친다.
      let rg = (Array.isArray(o.ranges) ? o.ranges : []).map((x) => Array.isArray(x) ? [toSec(x[0]), toSec(x[1])] : [toSec(x && x.start), toSec(x && x.end)]).filter((x) => x[0] != null && x[1] != null).map((x) => [Math.max(0, x[0]), Math.min(dur, x[1])]).filter((x) => x[1] - x[0] >= 0.1).sort((a, b) => a[0] - b[0]);
      const mg = []; for (const x of rg) { const l = mg[mg.length - 1]; if (l && x[0] <= l[1] + 0.05) l[1] = Math.max(l[1], x[1]); else mg.push([x[0], x[1]]); } rg = mg.slice(0, 40);
      if (!rg.length) return { error: '남길 구간이 없어요(영상 길이 ' + Math.round(dur * 10) / 10 + '초)' };
      const sel = rg.map((x) => 'between(t,' + x[0].toFixed(3) + ',' + x[1].toFixed(3) + ')').join('+');
      vf.push("select='" + sel + "',setpts=N/FRAME_RATE/TB"); af.push("aselect='" + sel + "',asetpts=N/SR/TB"); dur = rg.reduce((n, x) => n + (x[1] - x[0]), 0);
      notes.push(rg.length + '개 구간만 남겨 이어 붙임(' + rg.map((x) => Math.round(x[0]) + '~' + Math.round(x[1]) + '초').join(', ') + ')');
    } else if (k === 'speed') {
      const f = num(o.factor, 0.25, 4, 1); vf.push('setpts=PTS/' + f); let r = f; const at = [];
      while (r > 2) { at.push('atempo=2'); r /= 2; } while (r < 0.5) { at.push('atempo=0.5'); r /= 0.5; } at.push('atempo=' + r.toFixed(4)); af.push(at.join(',')); dur /= f; notes.push(f + '배속');
    } else if (k === 'mute') { mute = true; notes.push('소리 제거'); }
    else if (k === 'scale') {
      const w = Math.round(num(o.width, 64, 3840, curW) / 2) * 2; const h = Math.round((curH * w / curW) / 2) * 2; vf.push('scale=' + w + ':' + h); curW = w; curH = h; notes.push('가로 ' + w + '픽셀로 줄임/늘림');
    } else if (k === 'rotate') {
      const d = Number(o.deg); if (d === 90) { vf.push('transpose=1'); [curW, curH] = [curH, curW]; } else if (d === 270 || d === -90) { vf.push('transpose=2'); [curW, curH] = [curH, curW]; } else if (d === 180) vf.push('hflip,vflip'); else return { error: '회전은 90, 180, 270도만 돼요' };
      notes.push(d + '도 회전');
    } else if (k === 'fade') {
      const fi = num(o.in, 0, 10, 0), fo = num(o.out, 0, 10, 0);
      if (fi) { vf.push('fade=t=in:st=0:d=' + fi); af.push('afade=t=in:st=0:d=' + fi); }
      if (fo && dur > fo) { vf.push('fade=t=out:st=' + (dur - fo).toFixed(2) + ':d=' + fo); af.push('afade=t=out:st=' + (dur - fo).toFixed(2) + ':d=' + fo); }
      notes.push('페이드');
    } else if (k === 'subtitles') {
      if (!opt.srt) return { error: '자막으로 쓸 받아쓰기가 없어요' }; srt = opt.srt;
      vf.push("subtitles=" + path.basename(opt.srt) + ":force_style='FontName=Malgun Gothic,FontSize=" + Math.max(14, Math.round(curH / 22)) + ",Outline=2,Shadow=0,MarginV=" + Math.round(curH / 14) + "'"); notes.push('자막 입힘');
    } else if (k === 'gif') { gif = { fps: Math.round(num(o.fps, 5, 24, 12)), width: Math.round(num(o.width, 120, 960, 480) / 2) * 2 }; ext = 'gif'; notes.push('GIF 로 저장'); }
    else if (k === 'audio_only') { audioOnly = true; ext = 'mp3'; notes.push('소리만 저장(mp3)'); }
    // ---- 12-15 상용 편집기에 있는 도구들: 화면 비율 자르기·확대·색 보정·필터·흐림·글자·거꾸로·소리 크기 ----
    else if (k === 'crop') {
      if (o.aspect) { const m = /^(\d+(?:\.\d+)?)\s*[:/x]\s*(\d+(?:\.\d+)?)$/.exec(String(o.aspect).trim()); if (!m || !(+m[1] > 0) || !(+m[2] > 0)) return { error: '화면 비율을 알 수 없어요: ' + o.aspect };
        const r = (+m[1]) / (+m[2]); let w = curW, h = curH; if (curW / curH > r) w = Math.round(curH * r / 2) * 2; else h = Math.round(curW / r / 2) * 2; vf.push('crop=' + w + ':' + h); curW = w; curH = h; notes.push('가운데를 ' + o.aspect + ' 비율로 잘라냄'); }
      else { const w = Math.round(num(o.w, 16, curW, curW) / 2) * 2, h = Math.round(num(o.h, 16, curH, curH) / 2) * 2, x = Math.round(num(o.x, 0, curW - w, 0)), y = Math.round(num(o.y, 0, curH - h, 0)); vf.push('crop=' + w + ':' + h + ':' + x + ':' + y); curW = w; curH = h; notes.push('화면 일부(' + w + '×' + h + ')만 잘라냄'); }
    } else if (k === 'zoom') {
      const f = num(o.factor, 1.05, 4, 1.3), x = num(o.x, 0, 1, .5), y = num(o.y, 0, 1, .5);
      vf.push('crop=w=iw/' + f + ':h=ih/' + f + ':x=(iw-iw/' + f + ')*' + x + ':y=(ih-ih/' + f + ')*' + y + ',scale=' + curW + ':' + curH + ':flags=lanczos'); notes.push(f + '배 확대');
    } else if (k === 'blur') { const s = num(o.strength, 1, 40, 8); vf.push('gblur=sigma=' + s); notes.push('흐리게(' + s + ')'); }
    else if (k === 'sharpen') { vf.push('unsharp=5:5:1.0:5:5:0.0'); notes.push('선명하게'); }
    else if (k === 'denoise') { vf.push('hqdn3d=4:3:6:4.5'); notes.push('잡티 줄이기'); }
    else if (k === 'color') {
      const b = num(o.brightness, -1, 1, 0), c = num(o.contrast, 0.3, 3, 1), s = num(o.saturation, 0, 3, 1), g = num(o.gamma, 0.3, 3, 1);
      vf.push('eq=brightness=' + b + ':contrast=' + c + ':saturation=' + s + ':gamma=' + g); notes.push('색 보정(밝기 ' + b + ', 대비 ' + c + ', 채도 ' + s + ')');
    } else if (k === 'filter') {
      const F = { bw: ['hue=s=0', '흑백'], sepia: ['colorchannelmixer=.393:.769:.189:0:.349:.686:.168:0:.272:.534:.131', '세피아'], warm: ['colorbalance=rs=.12:gs=.02:bs=-.12:rm=.1:bm=-.1', '따뜻한 색감'], cool: ['colorbalance=rs=-.1:bs=.12:rm=-.08:bm=.1', '차가운 색감'], vintage: ['curves=preset=vintage', '빈티지'], vivid: ['eq=saturation=1.5:contrast=1.1', '선명한 색'], dramatic: ['eq=contrast=1.25:saturation=0.85,vignette=PI/5', '드라마틱'], fade: ['curves=preset=lighter,eq=saturation=0.8', '빛바랜 느낌'], cinematic: ['curves=preset=increase_contrast,colorbalance=rs=.06:bs=-.06:rh=.08:bh=-.04,eq=saturation=0.9,vignette=PI/6', '영화 같은 색감'], invert: ['negate', '색 반전'], sketch: ['edgedetect=low=0.1:high=0.3,negate', '스케치'] };
      const f = F[String(o.name || '').toLowerCase()]; if (!f) return { error: '지원하지 않는 필터예요: ' + o.name + ' (흑백·세피아·따뜻한·차가운·빈티지·선명한·드라마틱·빛바랜·영화·반전·스케치)' };
      vf.push(f[0]); notes.push(f[1] + ' 필터');
    } else if (k === 'vignette') { vf.push('vignette=PI/4'); notes.push('가장자리 어둡게(비네팅)'); }
    else if (k === 'flip') { const h = String(o.dir || 'h').toLowerCase() !== 'v'; vf.push(h ? 'hflip' : 'vflip'); notes.push(h ? '좌우 뒤집기' : '상하 뒤집기'); }
    else if (k === 'reverse') { if (dur > 120) return { error: '거꾸로 재생은 2분 이하 영상만 할 수 있어요' }; vf.push('reverse'); af.push('areverse'); notes.push('거꾸로 재생'); }
    else if (k === 'volume') { const f = num(o.factor, 0, 4, 1); af.push('volume=' + f); notes.push('소리 크기 ' + f + '배'); }
    else if (k === 'normalize') { af.push('loudnorm=I=-16:TP=-1.5:LRA=11'); notes.push('소리 크기 고르게'); }
    else if (k === 'fps') { const f = Math.round(num(o.fps, 5, 60, 30)); vf.push('fps=' + f); notes.push(f + 'fps 로'); }
    else if (k === 'text') { // 고정 글자(제목·자막·워터마크): 색·크기·위치를 고를 수 있고 글자 뒤에 반투명 상자가 깔린다
      const raw = String(o.text || '').replace(/\r?\n/g, ' ').trim().slice(0, 60); if (!raw) return { error: '넣을 글자가 없어요' };
      const st = toSec(o.start) || 0; let en = toSec(o.end); if (en == null || en > dur) en = dur; if (st >= en) return { error: '글자를 넣을 구간이 맞지 않아요' };
      let size = Math.round(num(o.size, 12, 240, Math.max(24, Math.round(curH / 12))));
      const units = (t) => [...t].reduce((a, ch) => a + (/[\u1100-\u11ff\u3130-\u318f\uac00-\ud7af\u4e00-\u9fff]/.test(ch) ? 1 : ch === ' ' ? 0.35 : 0.6), 0); const maxW = curW * 0.86;
      let lines = [raw]; if (units(raw) * size > maxW && raw.includes(' ')) { const w = raw.split(' '); let best = 1, bd = 1e9; for (let i = 1; i < w.length; i++) { const d = Math.abs(units(w.slice(0, i).join(' ')) - units(w.slice(i).join(' '))); if (d < bd) { bd = d; best = i; } } lines = [w.slice(0, best).join(' '), w.slice(best).join(' ')]; }
      else if (units(raw) * size > maxW * 1.9) { const mid = Math.ceil(raw.length / 2); lines = [raw.slice(0, mid), raw.slice(mid)]; }
      const widest = Math.max(...lines.map(units)); if (widest * size > maxW) size = Math.max(18, Math.floor(maxW / widest));
      const base0 = String(o.pos || 'bottom'), gap = Math.round(size * 1.22), nL = lines.length;
      const fp = (FONTS[String(o.font || '')] || FONT_BOLD || 'C:/Windows/Fonts/malgunbd.ttf').replace(/\\/g, '/').replace(/:/g, '\\:'); const a = st.toFixed(2), b = en.toFixed(2);
      const alpha = "if(lt(t," + a + "),0,if(lt(t," + (st + 0.18).toFixed(2) + "),(t-" + a + ")/0.18,if(lt(t," + (en - 0.15).toFixed(2) + "),1,max(0,(" + b + "-t)/0.15))))";
      lines.forEach((ln, li) => {
        const esc = ln.replace(/\\/g, '').replace(/'/g, '\u2019').replace(/:/g, '\\:').replace(/%/g, '\\%');
        const off = base0 === 'bottom' ? -(nL - 1 - li) * gap : base0 === 'center' ? (li - (nL - 1) / 2) * gap : li * gap;
        const base = ({ top: 'h*0.12', center: '(h-text_h)/2', bottom: 'h-text_h-h*0.14' })[base0] || 'h-text_h-h*0.14';
        vf.push("drawtext=fontfile='" + fp + "':text='" + esc + "':fontsize=" + size + ":fontcolor=" + (/^#?[0-9a-fA-F]{6}$/.test(String(o.color || '')) ? '0x' + String(o.color).replace('#', '') : 'white') + ":box=1:boxcolor=black@0.45:boxborderw=" + Math.round(size / 4) + ":x=(w-text_w)/2:y='" + base + '+' + off + "':enable='between(t," + a + "," + b + ")'");
      }); notes.push('자막: ' + raw.slice(0, 20));
    }
    else if (k === 'focuscrop') { // 가로 화면에서 보여 줄 곳을 세로로 길게 잘라 낸다(세로 영상에서 글씨가 읽히도록). frac: 가로 폭 비율, x: 위치 0~1
      if (curW > curH) { const cw = Math.round(curW * num(o.frac, 0.2, 1, 0.44) / 2) * 2, x = "(in_w-" + cw + ")*" + num(o.x, 0, 1, 0.5).toFixed(3); vf.push('crop=' + cw + ':' + curH + ':x=' + x + ':y=0'); curW = cw; notes.push('보여 줄 곳을 크게 잘라 냄'); }
    }
    else if (k === 'ramp') { // 속도 램프: 1배에서 시작해 to 배까지 점점 빨라진다(또는 느려진다)
      const F = num(o.to, 0.3, 4, 2), D = Math.max(0.2, dur); if (Math.abs(F - 1) < 0.05) continue;
      vf.push("setpts='(" + D.toFixed(3) + '/' + (F - 1).toFixed(4) + ')*log(1+' + (F - 1).toFixed(4) + '*PTS*TB/' + D.toFixed(3) + ")/TB'"); dur = (D / (F - 1)) * Math.log(F); notes.push('속도 램프 1배→' + F + '배');
    }
    else if (k === 'pushin') { // 천천히 밀고 들어가는 확대. factor 는 끝에서의 배율, x·y 는 보여 줄 곳(0~1)
      const f = num(o.factor, 1.02, 2, 1.12), x = num(o.x, 0, 1, .5), y = num(o.y, 0, 1, .5), D = Math.max(0.2, dur).toFixed(3);
      vf.push("scale=w='" + curW + '*(1+' + (f - 1).toFixed(4) + '*min(1,t/' + D + "))':h='" + curH + '*(1+' + (f - 1).toFixed(4) + '*min(1,t/' + D + "))':eval=frame:flags=bicubic,crop=" + curW + ':' + curH + ":x='(in_w-" + curW + ')*' + x + "':y='(in_h-" + curH + ')*' + y + "'"); notes.push('천천히 ' + f + '배 확대');
    }
    else if (k === 'flash') { vf.push('fade=t=in:st=0:d=0.22:color=white'); notes.push('시작 번쩍임'); }
    else if (k === 'leak') { vf.push("colorbalance=rm=0.16:gm=0.03:bm=-0.12:rh=0.08,eq=brightness='0.05*max(0,sin(t*2.4))':saturation=1.12"); notes.push('따뜻한 빛 번짐'); }
    else if (k === 'pulse') { const bps = (num(o.bpm, 60, 200, 120) / 60).toFixed(4); vf.push("scale=w='" + curW + "*(1+0.045*pow(abs(sin(t*PI*" + bps + ")),6))':h='" + curH + "*(1+0.045*pow(abs(sin(t*PI*" + bps + ")),6))':eval=frame:flags=bicubic,crop=" + curW + ':' + curH); notes.push('박자에 맞춘 확대 펄스'); }
    else if (k === 'grade') { // 색감 프리셋(LUT 대신 곡선·채널 조정)
      const G = { tealorange: 'colorbalance=rs=-.08:gs=-.02:bs=.1:rh=.12:gh=.03:bh=-.1,eq=contrast=1.1:saturation=1.15', bw: 'hue=s=0,eq=contrast=1.2', vintage: 'curves=preset=vintage,eq=saturation=0.9', cool: 'colorbalance=rm=-.08:bm=.12,eq=saturation=1.05', warm: 'colorbalance=rm=.12:bm=-.1,eq=saturation=1.1', fade: 'curves=all=0/0.08 1/0.92,eq=saturation=0.85', neon: 'eq=contrast=1.18:saturation=1.5,colorbalance=bs=.1:rh=.08' };
      const g = G[String(o.preset || 'tealorange')]; if (!g) return { error: '모르는 색감이에요' }; vf.push(g); notes.push('색감: ' + (o.preset || 'tealorange'));
    }
    else if (k === 'rgbsplit') { vf.push("rgbashift=rh=5:bh=-5:rv=2:enable='gt(sin(t*9),-0.2)'"); notes.push('색 번짐 떨림'); }
    else if (k === 'strobe') { vf.push("eq=brightness='0.12*gt(sin(t*22),0.8)'"); notes.push('깜빡임'); }
    else if (k === 'caption') { // 자막 문구: 아래에서 살짝 올라오며 나타나고 사라진다. 두꺼운 글꼴에 테두리·그림자
      const raw = String(o.text || '').replace(/\r?\n/g, ' ').trim().slice(0, 60); if (!raw) return { error: '넣을 글자가 없어요' };
      const st = toSec(o.start) || 0; let en = toSec(o.end); if (en == null || en > dur) en = dur; if (st >= en) return { error: '글자를 넣을 구간이 맞지 않아요' };
      let size = Math.round(num(o.size, 12, 240, Math.max(24, Math.round(curH / 12))));
      const units = (t) => [...t].reduce((a, ch) => a + (/[\u1100-\u11ff\u3130-\u318f\uac00-\ud7af\u4e00-\u9fff]/.test(ch) ? 1 : ch === ' ' ? 0.35 : 0.6), 0); const maxW = curW * 0.86;
      let lines = [raw]; if (units(raw) * size > maxW && raw.includes(' ')) { const w = raw.split(' '); let best = 1, bd = 1e9; for (let i = 1; i < w.length; i++) { const d = Math.abs(units(w.slice(0, i).join(' ')) - units(w.slice(i).join(' '))); if (d < bd) { bd = d; best = i; } } lines = [w.slice(0, best).join(' '), w.slice(best).join(' ')]; }
      else if (units(raw) * size > maxW * 1.9) { const mid = Math.ceil(raw.length / 2); lines = [raw.slice(0, mid), raw.slice(mid)]; }
      const widest = Math.max(...lines.map(units)); if (widest * size > maxW) size = Math.max(18, Math.floor(maxW / widest));
      const base0 = String(o.pos || 'bottom'), gap = Math.round(size * 1.22), nL = lines.length;
      const fp = (FONTS[String(o.font || '')] || FONT_BOLD || 'C:/Windows/Fonts/malgunbd.ttf').replace(/\\/g, '/').replace(/:/g, '\\:'); const a = st.toFixed(2), b = en.toFixed(2);
      const alpha = "if(lt(t," + a + "),0,if(lt(t," + (st + 0.18).toFixed(2) + "),(t-" + a + ")/0.18,if(lt(t," + (en - 0.15).toFixed(2) + "),1,max(0,(" + b + "-t)/0.15))))";
      lines.forEach((ln, li) => {
        const esc = ln.replace(/\\/g, '').replace(/'/g, '\u2019').replace(/:/g, '\\:').replace(/%/g, '\\%');
        const off = base0 === 'bottom' ? -(nL - 1 - li) * gap : base0 === 'center' ? (li - (nL - 1) / 2) * gap : li * gap;
        const base = ({ top: 'h*0.12', center: '(h-text_h)/2', bottom: 'h-text_h-h*0.14' })[base0] || 'h-text_h-h*0.14';
        vf.push("drawtext=fontfile='" + fp + "':text='" + esc + "':fontsize=" + size + ":fontcolor=white:borderw=" + Math.max(3, Math.round(size / 14)) + ":bordercolor=black@0.75:shadowx=2:shadowy=4:shadowcolor=black@0.5:x=(w-text_w)/2:y='" + base + '+' + off + "+(1-min(1,(t-" + a + ")/0.2))*" + Math.round(size * 0.5) + "':alpha='" + alpha + "'");
      }); notes.push('자막: ' + raw.slice(0, 20));
    }
    // ---- 12-15 상용 편집기(Clipchamp 등)의 오디오·필터·효과·색상 조정·업스케일 ----
    else if (k === 'audio_fade') { const fi = num(o.in, 0, 15, 0), fo = num(o.out, 0, 15, 0); if (fi) af.push('afade=t=in:st=0:d=' + fi); if (fo && dur > fo) af.push('afade=t=out:st=' + (dur - fo).toFixed(2) + ':d=' + fo); notes.push('소리 페이드'); }
    else if (k === 'denoise_audio') { af.push('afftdn=nr=18:nf=-30'); notes.push('소리 잡음 줄이기'); }
    else if (k === 'audio_preset') {
      const P = { bass: ['bass=g=8', '저음 강조'], treble: ['treble=g=6', '고음 강조'], voice: ['highpass=f=90,lowpass=f=9000,acompressor=threshold=-18dB:ratio=3,equalizer=f=3000:t=q:w=1:g=3', '목소리 또렷하게'], echo: ['aecho=0.8:0.88:60:0.4', '울림(에코)'], telephone: ['highpass=f=400,lowpass=f=3400', '전화 소리'] };
      const p = P[String(o.name || '').toLowerCase()]; if (!p) return { error: '지원하지 않는 소리 효과예요: ' + o.name + ' (bass·treble·voice·echo·telephone)' }; af.push(p[0]); notes.push(p[1]);
    }
    else if (k === 'temperature') { const t = num(o.value, -1, 1, 0); vf.push('colorbalance=rs=' + (t * .25).toFixed(3) + ':gs=0:bs=' + (-t * .25).toFixed(3) + ':rm=' + (t * .15).toFixed(3) + ':bm=' + (-t * .15).toFixed(3)); notes.push(t > 0 ? '따뜻하게' : '차갑게'); }
    else if (k === 'upscale') {
      const tgt = num(o.width, 640, 3840, Math.min(3840, curW * 2)); const w = Math.round(tgt / 2) * 2, h = Math.round((curH * w / curW) / 2) * 2;
      vf.push('scale=' + w + ':' + h + ':flags=lanczos,unsharp=5:5:0.6:5:5:0'); curW = w; curH = h; notes.push('해상도 키우기(' + w + '×' + h + ', 선명도 보정)');
    }
    else if (k === 'glitch') { vf.push('rgbashift=rh=6:bh=-6:gv=3,noise=alls=18:allf=t'); notes.push('글리치 효과'); }
    else if (k === 'grain') { vf.push('noise=alls=' + Math.round(num(o.strength, 3, 40, 14)) + ':allf=t+u'); notes.push('필름 입자'); }
    else if (k === 'pixelate') { const f = Math.round(num(o.size, 4, 64, 16)); vf.push('scale=iw/' + f + ':ih/' + f + ':flags=neighbor,scale=' + curW + ':' + curH + ':flags=neighbor'); notes.push('픽셀화(모자이크)'); }
    else if (k === 'mirror') { vf.push('split[a][b];[a]crop=iw/2:ih:0:0[l];[b]crop=iw/2:ih:0:0,hflip[r];[l][r]hstack'); notes.push('좌우 대칭 거울'); }
    else if (k === 'shake') { vf.push("crop=w=iw*0.94:h=ih*0.94:x='(iw-ow)/2+sin(t*23)*(iw-ow)/2':y='(ih-oh)/2+cos(t*19)*(ih-oh)/2',scale=" + curW + ':' + curH); notes.push('화면 흔들림'); }
    else if (k === 'blurfit') {
      const m = /^(\d+(?:\.\d+)?)\s*[:/x]\s*(\d+(?:\.\d+)?)$/.exec(String(o.aspect || '9:16').trim()); if (!m) return { error: '화면 비율을 알 수 없어요: ' + o.aspect };
      const r = (+m[1]) / (+m[2]); let W = curW, H = curH; if (curW / curH > r) H = Math.round(curW / r / 2) * 2; else W = Math.round(curH * r / 2) * 2;
      vf.push('split[a][b];[a]scale=' + W + ':' + H + ':force_original_aspect_ratio=increase,crop=' + W + ':' + H + ',boxblur=24:3[bg];[b]scale=' + W + ':' + H + ':force_original_aspect_ratio=decrease[fg];[bg][fg]overlay=(W-w)/2:(H-h)/2'); curW = W; curH = H; notes.push('빈 곳을 흐린 배경으로 채워 ' + (o.aspect || '9:16') + ' 로 맞춤');
    }
    // ---- 12-15 오버레이(사진·도형 얹기)·화면 속 화면·배경음악: 따로 받은 자료(asset 번호)를 쓴다 ----
    else if (k === 'shape') {
      const col = /^#?[0-9a-fA-F]{6}$/.test(String(o.color || '')) ? '0x' + String(o.color).replace('#', '') : 'white';
      const st = toSec(o.start) || 0; let en = toSec(o.end); if (en == null || en > dur) en = dur; if (st >= en) return { error: '도형을 넣을 구간이 맞지 않아요' };
      const en2 = "enable='between(t," + st + ',' + en + ")'", x = num(o.x, 0, 1, .5), y = num(o.y, 0, 1, .5), w = num(o.w, 0.02, 1, .2), h = num(o.h, 0.01, 1, .1), th = Math.round(num(o.thickness, 1, 30, 6));
      const shape = String(o.shape || 'box');
      if (['box', 'filled_box', 'underline'].includes(shape)) {
        const bw = Math.round(curW * w / 2) * 2, bh = shape === 'underline' ? th : Math.round(curH * h / 2) * 2;
        vf.push('drawbox=x=' + Math.round((curW - bw) * x) + ':y=' + Math.round((curH - bh) * y) + ':w=' + bw + ':h=' + bh + ':color=' + col + (shape === 'filled_box' ? '@0.45:t=fill' : ':t=' + th) + ':' + en2);
      } else {
        const G = { star: '\u2605', heart: '\u2665', dot: '\u25CF', arrow: '\u279C', check: '\u2714', diamond: '\u25C6' };
        if (!G[shape]) return { error: '지원하지 않는 도형이에요: ' + shape + ' (box·filled_box·underline·star·heart·dot·arrow·check·diamond)' };
        const size = Math.round(curH * num(o.h, 0.03, 0.8, .15));
        vf.push("drawtext=fontfile='C\\:/Windows/Fonts/seguisym.ttf':text='" + G[shape] + "':fontsize=" + size + ':fontcolor=' + col + ':x=(w-text_w)*' + x + ':y=(h-text_h)*' + y + ':' + en2);
      }
      notes.push('도형 얹기(' + shape + ')');
    }
    else if (k === 'overlay' || k === 'pip' || k === 'bgm') {
      const A = (opt.assets || [])[Math.round(Number(o.asset)) - 1]; const want = k === 'overlay' ? ['image'] : k === 'pip' ? ['video'] : ['audio', 'video'];
      if (!A || !want.includes(A.kind)) return { error: (k === 'overlay' ? '얹을 사진' : k === 'pip' ? '화면 속에 넣을 영상' : '배경음악으로 쓸 소리') + ' 자료 번호가 맞지 않아요: ' + o.asset };
      if (k === 'bgm') { const vol = num(o.volume, 0, 2, .25), fi = num(o.fade_in, 0, 10, 1.5), fo = num(o.fade_out, 0, 10, 2); extras.push({ type: 'bgm', path: A.path, vol, duck: o.duck !== false, loop: o.loop !== false, fi, fo }); notes.push('배경음악 섞기(' + (A.label || '') + ', 크기 ' + vol + (o.duck !== false ? ', 말할 땐 작게' : '') + ')'); }
      else { const st = toSec(o.start) || 0; let en = toSec(o.end); if (en == null || en > dur) en = dur; if (st >= en) return { error: '넣을 구간이 맞지 않아요' };
        extras.push({ type: k, path: A.path, st, en, x: num(o.x, 0, 1, k === 'pip' ? 0.97 : 0.5), y: num(o.y, 0, 1, k === 'pip' ? 0.97 : 0.5), width: num(o.width, 0.05, 1, k === 'pip' ? 0.28 : 0.25), opacity: num(o.opacity, 0.05, 1, 1) });
        notes.push(k === 'pip' ? '화면 속 화면(' + (A.label || '') + ')' : '사진 얹기(' + (A.label || '') + ')'); }
    }
    else return { error: '지원하지 않는 편집이에요: ' + k };
  }
  if (frameAt != null) { if (ops.length > 1) return { error: '장면 사진 뽑기는 다른 편집과 같이 할 수 없어요' }; return { args: ['-y', '-hide_banner', '-nostats', '-ss', String(frameAt), '-i', opt.input, '-frames:v', '1', '-update', '1', opt.output], ext: 'png', notes, srt: null, duration: 1 }; }
  if (audioOnly && !info.hasAudio) return { error: '이 영상에는 소리가 없어요' };
  const args = ['-y', '-hide_banner', '-nostats', '-progress', 'pipe:1', '-i', opt.input];
  if (extras.length) {
    if (audioOnly || gif) return { error: '사진·화면 속 화면·배경음악은 GIF·소리만 저장과 같이 쓸 수 없어요' };
    const inputs = [], fc = ['[0:v]' + (vf.length ? vf.join(',') : 'null') + '[v0]']; let cur = 'v0', ai = 1, n = 0, bgm = null;
    for (const e of extras) {
      if (e.type === 'bgm') { inputs.push('-stream_loop', e.loop ? '-1' : '0', '-i', e.path); e.idx = ai++; bgm = e; continue; }
      if (e.type === 'overlay') inputs.push('-loop', '1', '-framerate', '25', '-t', dur.toFixed(2), '-i', e.path); else inputs.push('-i', e.path);
      const idx = ai++, w = Math.max(16, Math.round(curW * e.width / 2) * 2); n++;
      fc.push(e.type === 'overlay' ? '[' + idx + ':v]format=rgba,scale=' + w + ':-2,colorchannelmixer=aa=' + e.opacity + '[o' + n + ']' : '[' + idx + ':v]setpts=PTS-STARTPTS+' + e.st + '/TB,scale=' + w + ':-2,pad=iw+8:ih+8:4:4:color=white[o' + n + ']');
      fc.push('[' + cur + '][o' + n + ']overlay=x=(main_w-overlay_w)*' + e.x + ':y=(main_h-overlay_h)*' + e.y + ":eof_action=pass:enable='between(t," + e.st + ',' + e.en + ")'[v" + n + ']'); cur = 'v' + n;
    }
    const mainA = info.hasAudio && !mute; let aOut = null;
    if (bgm) {
      fc.push('[' + bgm.idx + ':a]atrim=0:' + dur.toFixed(2) + ',asetpts=PTS-STARTPTS,volume=' + bgm.vol + (bgm.fi ? ',afade=t=in:st=0:d=' + bgm.fi : '') + (bgm.fo && dur > bgm.fo ? ',afade=t=out:st=' + (dur - bgm.fo).toFixed(2) + ':d=' + bgm.fo : '') + '[bg]');
      if (mainA) { fc.push('[0:a]' + (af.length ? af.join(',') : 'anull') + (bgm.duck ? ',asplit[a0a][a0b]' : '[a0]')); fc.push(bgm.duck ? '[bg][a0b]sidechaincompress=threshold=0.03:ratio=10:attack=15:release=500[bgd];[a0a][bgd]amix=inputs=2:duration=first:normalize=0[aout]' : '[a0][bg]amix=inputs=2:duration=first:normalize=0[aout]'); aOut = '[aout]'; }
      else { fc.push('[bg]anull[aout]'); aOut = '[aout]'; }
    }
    args.push(...inputs, '-filter_complex', fc.join(';'), '-map', '[' + cur + ']');
    if (aOut) args.push('-map', aOut, '-c:a', 'aac', '-b:a', '160k'); else if (mainA) { args.push('-map', '0:a?'); if (af.length) args.push('-af', af.join(',')); args.push('-c:a', 'aac', '-b:a', '160k'); } else args.push('-an');
    args.push('-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-t', dur.toFixed(2));
  }
  else if (audioOnly) { if (af.length) args.push('-af', af.join(',')); args.push('-vn', '-c:a', 'libmp3lame', '-q:a', '3'); }
  else if (gif) { args.push('-filter_complex', (vf.length ? '[0:v]' + vf.join(',') + ',' : '[0:v]') + 'fps=' + gif.fps + ',scale=' + gif.width + ':-2:flags=lanczos,split[a][b];[a]palettegen=stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=4', '-an', '-loop', '0'); }
  else {
    if (vf.length) args.push('-vf', vf.join(','));
    if (mute || !info.hasAudio) args.push('-an'); else { if (af.length) args.push('-af', af.join(',')); args.push('-c:a', 'aac', '-b:a', '160k'); }
    args.push('-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-pix_fmt', 'yuv420p', '-movflags', '+faststart');
  }
  args.push(opt.output);
  return { args, ext, notes, srt, duration: dur };
}

// 실행: file -> outDir/<prefix>-<시각>.<ext>. signal 로 중단. 결과 { file, notes, seconds } 또는 { error }
async function run(file, ops, { outDir, prefix = 'video', signal, srtText, log = () => {}, onProgress, assets = [] } = {}) {
  const ff = findFfmpeg(); if (!ff) return { error: 'ffmpeg 가 이 컴퓨터에 없어요' };
  file = path.resolve(file); outDir = path.resolve(outDir || '.');
  const info = await probe(file, ff); if (info.error) return info;
  let tmp = null, srt = null;
  try {
    if (srtText && (ops || []).some((o) => o && o.op === 'subtitles')) { tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'poly-sub-')); srt = path.join(tmp, 'sub.srt'); fs.writeFileSync(srt, srtText, 'utf8'); }
    const stamp = new Date().toISOString().replace(/[:.]/g, '-'); fs.mkdirSync(outDir, { recursive: true });
    const probeExt = ((ops || []).some((o) => o && o.op === 'gif') ? 'gif' : (ops || []).some((o) => o && o.op === 'audio_only') ? 'mp3' : (ops || []).some((o) => o && o.op === 'frame') ? 'png' : 'mp4');
    const output = path.join(outDir, prefix + '-' + stamp + '.' + probeExt);
    const pl = plan(ops, info, { input: file, output, srt, assets }); if (pl.error) return pl;
    log('video edit: ' + pl.notes.join(', ')); const t0 = Date.now();
    return await new Promise((resolve) => {
      const p = spawn(ff, pl.args, { windowsHide: true, cwd: tmp || undefined }); let err = '';
      p.stderr.on('data', (d) => { err = (err + d).slice(-2000); });
      p.stdout.on('data', (d) => { if (!onProgress) return; const m = /out_time_(?:us|ms)=(\d+)/g; let x, last = null; while ((x = m.exec(String(d)))) last = Number(x[1]); if (last != null && pl.duration > 0) { try { onProgress(Math.max(0, Math.min(99, (last / 1e6) / pl.duration * 100)), info); } catch { /* 표시 오류는 무시 */ } } });
      const onAbort = () => { try { p.kill(); } catch { /* 끝남 */ } }; if (signal) { if (signal.aborted) onAbort(); else signal.addEventListener('abort', onAbort, { once: true }); }
      p.on('error', (e) => resolve({ error: e.message }));
      p.on('close', (code) => { if (signal && signal.aborted) return resolve({ error: '중단', aborted: true }); if (code === 0 && fs.existsSync(output)) resolve({ file: output, notes: pl.notes, seconds: (Date.now() - t0) / 1000, ext: pl.ext, duration: pl.duration, info }); else resolve({ error: 'ffmpeg 가 실패했어요: ' + err.split('\n').filter(Boolean).slice(-2).join(' ').slice(0, 240) }); });
    });
  } finally { if (tmp) fs.rm(tmp, { recursive: true, force: true }, () => {}); }
}

// 여러 영상을 순서대로 한 영상으로 이어 붙인다. 첫 영상의 크기에 맞추고(비율은 검은 띠로), 소리가 없는 영상은 무음을 채운다.
// transition: 장면 사이를 서서히 겹쳐 넘기는 시간(초). 0 이면 그냥 이어 붙인다(예전 동작). 겹치는 만큼 전체 길이는 줄어든다.
const XFADES = ['fade', 'fadeblack', 'fadewhite', 'dissolve', 'wipeleft', 'wiperight', 'wipeup', 'wipedown', 'slideleft', 'slideright', 'slideup', 'slidedown', 'circleopen', 'circleclose', 'radial', 'pixelize', 'zoomin', 'smoothleft', 'smoothright', 'hblur', 'diagtl', 'distance', 'squeezeh', 'vertopen', 'horzopen'];
async function concat(files, { signal, log = () => {}, onProgress, transition = 0, max = 6, style = 'fade' } = {}) {
  const ff = findFfmpeg(); if (!ff) return { error: 'ffmpeg 가 이 컴퓨터에 없어요' };
  files = files.map((f) => path.resolve(f)); if (files.length < 2) return { error: '이어 붙일 영상이 둘 이상 필요해요' }; if (files.length > max) return { error: '한 번에 ' + max + '개까지 이어 붙일 수 있어요' };
  const infos = []; for (const f of files) { const i = await probe(f, ff); if (i.error) return { error: path.basename(f) + ': ' + i.error }; infos.push(i); }
  const W = Math.round(Math.min(infos[0].width, 1920) / 2) * 2, H = Math.round(infos[0].height * (W / infos[0].width) / 2) * 2;
  const args = ['-y', '-hide_banner', '-nostats', '-progress', 'pipe:1']; files.forEach((f) => args.push('-i', f));
  const parts = [], ins = [];
  infos.forEach((inf, i) => {
    parts.push('[' + i + ':v]scale=' + W + ':' + H + ':force_original_aspect_ratio=decrease,pad=' + W + ':' + H + ':(ow-iw)/2:(oh-ih)/2,setsar=1,fps=30,format=yuv420p[v' + i + ']');
    parts.push(inf.hasAudio ? '[' + i + ':a]aresample=44100,aformat=sample_fmts=fltp:channel_layouts=stereo[a' + i + ']' : 'anullsrc=r=44100:cl=stereo:d=' + inf.duration.toFixed(3) + '[a' + i + ']');
    ins.push('[v' + i + '][a' + i + ']');
  });
  let xd = Math.max(0, Math.min(Number(transition) || 0, 3)); const minDur = Math.min(...infos.map((x) => x.duration)); xd = Math.min(xd, Math.max(0, minDur / 2 - 0.05)); if (xd < 0.05) xd = 0;
  if (xd) {
    // 앞 장면 끝과 다음 장면 시작을 xd 초 겹쳐 서서히 바꾼다(영상 xfade, 소리 acrossfade)
    const fx = []; let vc = 'v0', ac = 'a0', acc = infos[0].duration;
    for (let i = 1; i < files.length; i++) {
      fx.push('[' + vc + '][v' + i + ']xfade=transition=' + (XFADES.includes(Array.isArray(style) ? style[i - 1] : style) ? (Array.isArray(style) ? style[i - 1] : style) : 'fade') + ':duration=' + xd.toFixed(3) + ':offset=' + (acc - xd).toFixed(3) + '[xv' + i + ']');
      fx.push('[' + ac + '][a' + i + ']acrossfade=d=' + xd.toFixed(3) + '[xa' + i + ']');
      vc = 'xv' + i; ac = 'xa' + i; acc += infos[i].duration - xd;
    }
    args.push('-filter_complex', parts.join(';') + ';' + fx.join(';'), '-map', '[' + vc + ']', '-map', '[' + ac + ']');
  } else args.push('-filter_complex', parts.join(';') + ';' + ins.join('') + 'concat=n=' + files.length + ':v=1:a=1[v][a]', '-map', '[v]', '-map', '[a]');
  args.push('-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart');
  const out = path.join(os.tmpdir(), 'poly-concat-' + process.pid + '-' + Date.now() + '.mp4'); args.push(out);
  const total = infos.reduce((n, x) => n + x.duration, 0) - xd * (files.length - 1); log('video concat ' + files.length + ' files ' + total.toFixed(1) + 's');
  return await new Promise((resolve) => {
    const p = spawn(ff, args, { windowsHide: true }); let err = '';
    p.stderr.on('data', (d) => { err = (err + d).slice(-1500); });
    p.stdout.on('data', (d) => { if (!onProgress) return; const m = /out_time_(?:us|ms)=(\d+)/g; let x, last = null; while ((x = m.exec(String(d)))) last = Number(x[1]); if (last != null && total > 0) { try { onProgress(Math.max(0, Math.min(99, last / 1e6 / total * 100))); } catch { /* 표시만 */ } } });
    const onAbort = () => { try { p.kill(); } catch { /* 끝남 */ } }; if (signal) { if (signal.aborted) onAbort(); else signal.addEventListener('abort', onAbort, { once: true }); }
    p.on('error', (e) => resolve({ error: e.message }));
    p.on('close', (code) => { if (signal && signal.aborted) return resolve({ error: '중단', aborted: true }); if (code === 0 && fs.existsSync(out)) resolve({ file: out, durations: infos.map((x) => x.duration), total, transition: xd }); else resolve({ error: 'ffmpeg 실패: ' + err.split('\n').slice(-3).join(' ').slice(0, 200) }); });
  });
}

// 영상 속 모습을 보려고 같은 간격으로 작은 사진 n장을 뽑는다(모델에게 보여 줄 용도). 각 장은 [t, t+간격) 구간을 대표한다.
async function sampleFrames(file, duration, n = 16, width = 384, from = 0) {
  const ff = findFfmpeg(); if (!ff) return { error: 'ffmpeg 가 없어요' };
  n = Math.max(2, Math.min(24, Math.round(n))); const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'poly-frames-'));
  try {
    const step = duration / n;
    await new Promise((resolve) => { const p = spawn(ff, ['-y', '-hide_banner', '-nostats', ...(from > 0 ? ['-ss', from.toFixed(3)] : []), '-t', duration.toFixed(3), '-i', path.resolve(file), '-vf', 'fps=1/' + step.toFixed(4) + ':start_time=' + (step / 2).toFixed(3) + ',scale=' + width + ':-2', '-frames:v', String(n), '-q:v', '5', path.join(dir, 'f%03d.jpg')], { windowsHide: true }); p.on('error', resolve); p.on('close', resolve); });
    const names = fs.readdirSync(dir).filter((x) => /\.jpg$/.test(x)).sort(); if (!names.length) return { error: '장면 사진을 뽑지 못했어요' };
    return { step, frames: names.map((nm, i) => ({ t0: from + i * step, t1: from + Math.min(duration, (i + 1) * step), url: 'data:image/jpeg;base64,' + fs.readFileSync(path.join(dir, nm)).toString('base64') })) };
  } finally { fs.rm(dir, { recursive: true, force: true }, () => {}); }
}

const FONT_BOLD = (() => { for (const f of [path.join(__dirname, 'assets', 'fonts', 'Pretendard-ExtraBold.otf'), path.join(__dirname, 'assets', 'fonts', 'Pretendard-Bold.otf'), 'C:/Windows/Fonts/malgunbd.ttf']) { try { if (fs.existsSync(f)) return f; } catch { /* 다음 */ } } return null; })();
const FONTS = (() => { const d = path.join(__dirname, 'assets', 'fonts'), m = { 기본: 'Pretendard-ExtraBold.otf', 임팩트: 'BlackHanSans-Regular.ttf', 귀여움: 'Jua-Regular.ttf', 또렷: 'DoHyeon-Regular.ttf', 테크: 'Gugi-Regular.ttf' }, o = {}; for (const [k, f] of Object.entries(m)) { try { if (fs.existsSync(path.join(d, f))) o[k] = path.join(d, f); } catch { /* 없음 */ } } return o; })();
const kindOf = (p) => { const e = path.extname(String(p)).toLowerCase(); return /^\.(png|jpe?g|webp|gif|bmp)$/.test(e) ? 'image' : /^\.(mp3|wav|m4a|aac|ogg|flac)$/.test(e) ? 'audio' : /^\.(mp4|mov|webm|mkv|avi)$/.test(e) ? 'video' : null; };
module.exports = { FONTS, FONT_BOLD, kindOf, findFfmpeg, probe, plan, run, concat, sampleFrames, toSec, XFADES };
