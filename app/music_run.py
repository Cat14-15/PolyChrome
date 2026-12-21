# -*- coding: utf-8 -*-
"""글 설명 -> 음악 파일(ACE-Step 1.5 turbo, 이 컴퓨터 안에서). 가사 없는 연주곡(instrumental)을 만든다.
사용: music_run.py --caption "설명" --duration 30 --out 파일.wav [--seed N] [--steps 8]
"""
import argparse, json, os, sys, time
HERE = os.path.dirname(os.path.abspath(__file__)); ROOT = os.path.dirname(HERE)
SRC = os.path.join(ROOT, 'runtime_music', 'src', 'ace'); PROJ = os.path.join(ROOT, 'runtime_music', 'proj')
sys.path.insert(0, SRC)
def say(p, m): print('PROGRESS %d %s' % (p, m), flush=True)
def coverage(a, wav_path, lyrics, lang):
    # 부른 노래를 whisper 로 받아쓰고, 가사와 순서대로 비교한 비율(최장 공통 부분열). 받아쓰기를 못 하면 None
    import subprocess, re
    try:
        if not (a.whisper and a.wmodel and a.ffmpeg and os.path.exists(a.whisper)): return None
        w16 = wav_path.replace('.wav', '.w16.wav')
        subprocess.run([a.ffmpeg, '-y', '-loglevel', 'error', '-i', wav_path, '-ar', '16000', '-ac', '1', w16], timeout=90)
        def run(exe):
            return subprocess.run([exe, '-m', a.wmodel, '-f', w16, '-l', ('zh' if lang == 'yue' else lang), '-nt', '-t', '6'], capture_output=True, timeout=300, cwd=os.path.dirname(exe))
        pr = run(a.whisper)
        if pr.returncode != 0 and 'cuda' in a.whisper.lower():
            alt = a.whisper.replace('runtime_whisper_cuda', 'runtime_whisper')
            if os.path.exists(alt): pr = run(alt)
        try: os.remove(w16)
        except Exception: pass
        if pr.returncode != 0: return None
        txt = pr.stdout.decode('utf-8', 'ignore')
        print('HEARD ' + ' '.join(txt.split())[:160], flush=True)
        norm = lambda t: ''.join(ch for ch in re.sub(r'\[[^\]]*\]', '', t).lower() if ch.isalnum())
        x, y = norm(lyrics), norm(txt)
        if not x or not y: return 0.0
        prev = [0] * (len(y) + 1)
        for i in range(1, len(x) + 1):
            cur = [0]
            for j in range(1, len(y) + 1):
                cur.append(prev[j - 1] + 1 if x[i - 1] == y[j - 1] else max(prev[j], cur[j - 1]))
            prev = cur
        return round(prev[len(y)] / len(x), 3)
    except Exception as e:
        print('WARN 가사 확인 실패: %s' % e, flush=True); return None
def parse_sections(ly):
    import re
    secs = []; cur = None
    for line in ly.splitlines():
        if re.match(r'^\s*\[.*\]\s*$', line):
            cur = {'tag': line.strip(), 'lines': []}; secs.append(cur)
        elif line.strip():
            if cur is None: cur = {'tag': '[Verse]', 'lines': []}; secs.append(cur)
            cur['lines'].append(line.strip())
    return [s for s in secs if s['lines']]
HERE_ = os.path.dirname(os.path.abspath(__file__))  # 앱은 -I(격리)로 켜서 이 폴더가 빠지므로, music_master·music_aes 를 찾도록 직접 넣는다
if HERE_ not in sys.path: sys.path.append(HERE_)


def main():
    ap = argparse.ArgumentParser(); ap.add_argument('--caption', required=True); ap.add_argument('--duration', type=float, default=30); ap.add_argument('--out', required=True)
    ap.add_argument('--count', type=int, default=1); ap.add_argument('--fine', action='store_true'); ap.add_argument('--src', default=''); ap.add_argument('--extend', type=float, default=0);     ap.add_argument('--seed', type=int, default=-1); ap.add_argument('--steps', type=int, default=8); ap.add_argument('--bpm', type=int, default=0); ap.add_argument('--lyrics', default=''); ap.add_argument('--captions', default=''); ap.add_argument('--whisper', default=''); ap.add_argument('--wmodel', default=''); ap.add_argument('--ffmpeg', default=''); ap.add_argument('--retries', type=int, default=1); ap.add_argument('--sectioned', action='store_true'); ap.add_argument('--secretries', type=int, default=3); ap.add_argument('--target', type=float, default=0.85); ap.add_argument('--lang', default='unknown'); ap.add_argument('--model', default='acestep-v15-turbo'); ap.add_argument('--budget', type=float, default=1500); ap.add_argument('--sfx', type=float, default=0); ap.add_argument('--guidance', type=float, default=7.0); ap.add_argument('--shift', type=float, default=0); ap.add_argument('--lm', default=''); ap.add_argument('--no-master', action='store_true'); ap.add_argument('--keep-raw', action='store_true'); ap.add_argument('--lufs', type=float, default=-14.0)
    a = ap.parse_args(); t0 = time.time()
    try:
        say(3, '음악 모델 불러오는 중')
        from acestep.handler import AceStepHandler
        from acestep.llm_inference import LLMHandler
        from acestep.inference import GenerationParams, GenerationConfig, generate_music
        h = AceStepHandler()
        msg, ok = h.initialize_service(project_root=PROJ, config_path=a.model, device='cuda', offload_to_cpu=bool(a.fine or a.duration > 100), offload_dit_to_cpu=bool(a.fine or a.duration > 100), quantization='int8_weight_only', compile_model=False)
        if not ok: raise RuntimeError('모델 불러오기 실패: %s' % str(msg)[-300:])
        import shutil, numpy as np, soundfile as sf, random
        lm = None
        if a.fine and not a.src:  # 정교한 모드: 5Hz 언어 모델(0.6B)이 곡의 구성과 음악 정보를 먼저 계획한다
            try:
                lm = LLMHandler(); m2, ok2 = lm.initialize(checkpoint_dir=os.path.join(PROJ, 'checkpoints'), lm_model_path=(a.lm or 'acestep-5Hz-lm-0.6B'), backend='pt', device='cuda', offload_to_cpu=True)
                if not ok2: print('WARN 언어 모델 불러오기 실패, 기본 모드로 진행: %s' % str(m2)[-200:], flush=True); lm = None
            except Exception as e:
                print('WARN 언어 모델 사용 불가, 기본 모드로 진행: %s' % e, flush=True); lm = None
        GS = {} if 'turbo' in a.model else {'guidance_scale': a.guidance}
        if a.shift > 0: GS['shift'] = a.shift
        LY = ''
        if a.lyrics and os.path.exists(a.lyrics):
            LY = open(a.lyrics, encoding='utf-8').read().strip()
        VOC = dict(lyrics=LY if LY else '[Instrumental]', instrumental=not LY, vocal_language=(a.lang if LY else 'unknown'))
        sd = os.path.join(os.path.dirname(os.path.abspath(a.out)), '_music_tmp'); os.makedirs(sd, exist_ok=True)
        base_seed = a.seed if a.seed >= 0 else random.randint(1, 10**6); cands = []
        total = None
        caps = []
        try:
            if a.captions and os.path.exists(a.captions): caps = [str(x) for x in json.load(open(a.captions, encoding='utf-8'))]
        except Exception: caps = []
        secs_list = parse_sections(LY) if (LY and a.sectioned and not a.src) else []
        SECT = len(secs_list) >= 2
        nC = max(1, min(8, a.count)); tries = 1 if SECT else (max(1, min(5, a.retries)) if (LY and not a.src) else 1)
        for k in range(nC):
            if cands and time.time() - t0 > a.budget: break
            cap_k = (caps[k % len(caps)] if caps else a.caption)[:500]
            best_try = None
            for t in range(tries):
                say(30 + int(60 * (k * tries + t) / max(1, nC * tries)), '곡을 만드는 중')
                seed_k = base_seed + k * 101 + t * 7919
                if SECT:  # 구간(절·후렴)마다 만들고, 받아쓰기로 확인해서 틀리면 그 구간만 다시 만든다. 앞 구간 소리 뒤로 이어서 붙인다.
                    import tempfile
                    total_t = max(30.0, min(180.0, a.duration)); base = [5.5 * len(s['lines']) + 3.0 for s in secs_list]; scale = total_t / sum(base); durs = [max(10.0, round(b * scale, 1)) for b in base]
                    acc = os.path.join(sd, 'acc_%d.wav' % k); sec_cov = []; old = 0.0; okc = True
                    for si, sec in enumerate(secs_list):
                        stext = sec['tag'] + '\n' + '\n'.join(sec['lines']); bestp = None
                        for u in range(max(1, a.secretries)):
                            say(30 + int(60 * (k * len(secs_list) + si) / max(1, nC * len(secs_list))), '곡을 만드는 중')
                            sd_s = seed_k + si * 13 + u * 7919
                            vs = dict(lyrics=stext, instrumental=False, vocal_language=a.lang)
                            if si == 0:
                                pp = GenerationParams(caption=cap_k, **vs, duration=durs[0], inference_steps=a.steps, seed=sd_s, thinking=bool(lm), bpm=(a.bpm or None), use_cot_metas=bool(lm), use_cot_caption=False, **GS)
                            else:
                                pp = GenerationParams(task_type='repaint', src_audio=acc, repainting_start=max(0.0, old - 3.0), repainting_end=old + durs[si], chunk_mask_mode='explicit', caption=cap_k, **vs, duration=old + durs[si], inference_steps=a.steps, seed=sd_s, thinking=False, **GS)
                            try:
                                rr = generate_music(h, lm, pp, GenerationConfig(batch_size=1, audio_format='wav', use_random_seed=False, seeds=[sd_s]), save_dir=sd)
                            except Exception as e:
                                print('WARN 구간 생성 실패: %s' % str(e)[:150], flush=True); continue
                            if not rr.success or not rr.audios: continue
                            tp = rr.audios[0]['path']; dd, ssr = sf.read(tp); cp = os.path.join(sd, 'crop.wav')
                            start_s = 0.0 if si == 0 else max(0.0, old - 1.0); sf.write(cp, dd[int(start_s * ssr):], ssr)
                            cv = coverage(a, cp, '\n'.join(sec['lines']), a.lang)
                            cand_p = os.path.join(sd, 'sec_%d_%d_%d.wav' % (k, si, u)); shutil.copyfile(tp, cand_p)
                            if bestp is None or (cv or 0) > (bestp[1] or 0): bestp = (cand_p, cv, dd.shape[0] / ssr)
                            print('LYRIC cand %d section %d try %d coverage %s' % (k + 1, si + 1, u + 1, cv), flush=True)
                            if cv is None or cv >= a.target: break
                        if bestp is None: okc = False; break
                        shutil.copyfile(bestp[0], acc); old = bestp[2]; sec_cov.append(bestp[1])
                    if not okc: continue
                    f0 = acc; r = type('R', (), {'success': True, 'audios': [{'path': f0}]})()
                else:
                    r = None
                if r is None:
                    if a.src:  # 이어 만들기: 앞 곡의 끝 6초부터 새 길이 끝까지 다시 채운다
                        info = sf.info(a.src); old = info.frames / info.samplerate; total = min(180.0, old + max(5.0, a.extend))
                        p = GenerationParams(task_type='repaint', src_audio=a.src, repainting_start=max(0.0, old - 6.0), repainting_end=total, chunk_mask_mode='explicit', caption=cap_k, **VOC, duration=total, inference_steps=a.steps, seed=seed_k, thinking=False, **GS)
                    else:
                        p = GenerationParams(caption=cap_k, **VOC, duration=max(10, min(180, a.duration)), inference_steps=a.steps, seed=seed_k, thinking=bool(lm), bpm=(a.bpm or None), use_cot_metas=bool(lm), use_cot_caption=False, **GS)
                    c = GenerationConfig(batch_size=1, audio_format='wav', use_random_seed=False, seeds=[seed_k])
                    try:
                        import gc, torch; gc.collect(); torch.cuda.empty_cache()
                    except Exception: pass
                    try:
                        r = generate_music(h, lm, p, c, save_dir=sd)
                    except Exception as e:
                        print('WARN 생성 오류 %s: %s' % (type(e).__name__, str(e)[:200]), flush=True); r = None
                    if r is None or not r.success or not r.audios:
                        print('WARN 생성 실패 (후보 %d, 시도 %d): %s' % (k + 1, t + 1, str(getattr(r, 'error', '') or getattr(r, 'status_message', ''))[:250]), flush=True); continue
                d, sr = sf.read(r.audios[0]['path']); m = d.mean(axis=1) if d.ndim > 1 else d
                # 끝맺음: 마지막 2.5초 부드럽게 줄이고, 시작 0.1초 올림. 소리 크기는 -1dBFS 안쪽으로 맞춤
                if a.sfx > 0:  # 효과음: 소리가 나는 부분만 잘라 낸다
                    e = np.convolve(np.abs(m), np.ones(int(sr * 0.03)) / int(sr * 0.03), mode='same'); idx = np.where(e > 0.08 * float(e.max() or 1.0))[0]
                    if len(idx):
                        s0 = max(0, int(idx[0]) - int(sr * 0.05)); s1 = min(len(d), int(idx[-1]) + int(sr * 0.25), s0 + int(a.sfx * sr)); d = d[s0:s1]; m = m[s0:s1]
                fo = min(int(sr * 2.5), max(1, int(len(d) * (0.3 if a.sfx > 0 else 1.0)))); env = np.ones(len(d)); env[-fo:] = np.linspace(1, 0, fo) ** 1.5; env[:int(sr * 0.1)] = np.linspace(0, 1, int(sr * 0.1))
                d = d * (env[:, None] if d.ndim > 1 else env); pk = float(abs(d).max()) or 1.0
                if pk > 0.89: d = d * (0.89 / pk)
                mst = None
                if a.sfx <= 0 and not a.no_master:  # 마스터링: 음색 균형·가벼운 압축·-14 LUFS·트루피크 제한
                    raw = d; sf.write(a.out.replace('.wav', '.raw.wav') if a.keep_raw else os.path.join(sd, 'raw.wav'), raw, sr)
                    try:
                        import music_master; d, mst = music_master.master(d, sr, a.lufs); print('MASTER ' + json.dumps(mst), flush=True)
                    except Exception as e: print('WARN 마스터링 실패, 원음 사용: %s' % str(e)[:150], flush=True); d = raw
                segs = np.array_split(m, 12); rms = np.array([float(np.sqrt((s ** 2).mean())) for s in segs]); mean = float(rms.mean()) or 1e-9
                silent = float((rms < 0.12 * mean).mean()); var = float(rms.std() / mean); clip = float((abs(m) > 0.98).mean())
                score = 1.0 - 4 * clip - 1.5 * silent - abs(var - 0.3) - (0.5 if mean < 0.02 else 0)  # 소리가 너무 작거나 무음 구간이 길거나 한 가지 세기로만 계속되면 감점
                f = a.out if nC <= 1 else a.out.replace('.wav', '-%d.wav' % (k + 1))
                tmpf = f.replace('.wav', '.try%d.wav' % t) if tries > 1 else f
                sf.write(tmpf, d, sr)
                cov = coverage(a, tmpf, LY, a.lang) if (LY and not a.src) else None
                aes = None
                if a.sfx <= 0:  # 듣기 좋은 정도(CE)와 제작 품질(PQ)을 평가 모델로 재서 후보를 고른다
                    try:
                        import music_aes
                        if music_aes.ready(): aes = music_aes.score(tmpf); print('AES cand %d try %d %s' % (k + 1, t + 1, json.dumps(aes)), flush=True)
                    except Exception as e: print('WARN 음악 평가 실패: %s' % str(e)[:150], flush=True)
                if aes: score = (0.6 * aes['CE'] + 0.4 * aes['PQ']) / 10 - 2 * clip - 0.8 * silent
                cur = {'file': tmpf, 'aes': aes, 'master': mst, 'score': round(score, 3), 'rms': round(mean, 4), 'var': round(var, 3), 'silent': round(silent, 3), 'cov': cov, 'dur': round(len(d) / sr, 1), 'tries': t + 1, 'secs': (sec_cov if SECT else None)}
                if cov is not None: print('LYRIC cand %d try %d coverage %.2f' % (k + 1, t + 1, cov), flush=True)
                if best_try is None or (cov or 0) > (best_try['cov'] or 0):
                    if best_try is not None and best_try['file'] != f and os.path.exists(best_try['file']) and best_try['file'] != tmpf:
                        try: os.remove(best_try['file'])
                        except Exception: pass
                    best_try = cur
                else:
                    try: os.remove(tmpf)
                    except Exception: pass
                if cov is None or cov >= a.target: break
                if time.time() - t0 > a.budget and best_try is not None: print('WARN 시간 제한으로 재시도를 멈추고 가장 좋은 결과를 씁니다', flush=True); break
            if best_try is None: continue
            if tries > 1 and best_try['file'] != f:
                try: os.replace(best_try['file'], f); best_try['file'] = f
                except Exception: pass
            cands.append(best_try)
            try:  # 후보 하나가 끝날 때마다 결과를 내보내 둔다(뒤 후보에서 죽어도 앞 후보는 살린다)
                bi = max(range(len(cands)), key=lambda i: (cands[i].get('cov') or 0) * 0.7 + cands[i]['score'] * 0.3 if LY else cands[i]['score'])
                print('RESULT ' + json.dumps({'files': cands, 'best': bi, 'seconds': round(time.time() - t0, 1), 'duration': a.duration, 'total': (total if a.src else cands[bi].get('dur', a.duration)), 'partial': True}), flush=True)
            except Exception: pass
        if not cands: raise RuntimeError('생성 실패')
        best = max(range(len(cands)), key=lambda i: (cands[i].get('cov') or 0) * 0.7 + cands[i]['score'] * 0.3 if LY else cands[i]['score'])
        shutil.rmtree(sd, ignore_errors=True)
        print('RESULT ' + json.dumps({'files': cands, 'best': best, 'seconds': round(time.time() - t0, 1), 'duration': a.duration, 'total': (total if a.src else cands[best].get('dur', a.duration))}), flush=True)
    except Exception as e:
        import traceback; traceback.print_exc(); print('ERROR %s: %s' % (type(e).__name__, str(e)[:400]), flush=True); sys.exit(1)
if __name__ == '__main__': main()
