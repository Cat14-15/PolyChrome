# -*- coding: utf-8 -*-
"""사진 한 장 -> 3D 모델(GLB). 모양과 텍스처를 나눠서 만든다(runtime_3dgen, 이 컴퓨터 안에서만).
  1) BiRefNet 으로 물체만 오려 내고  2) 모양 모델(TRELLIS.2 또는 TripoSG)로 폴리곤을 만들고
  3) TRELLIS.2 텍스처 모델로 뒷면까지 색·금속·거칠기를 칠하고  4) 결과를 앱 좌표(위 +Y, 앞 +Z, 키 1)로 맞춘다.
표준출력은 tripo_run.py 와 같다: "PROGRESS 퍼센트 말" ... "RESULT {json}" / "ERROR 말".
"""
import argparse, json, os, shutil, sys, tempfile, time
from pathlib import Path
HERE = Path(__file__).resolve().parent; G3 = HERE.parent / 'runtime_3dgen'


def say(p, m): print('PROGRESS %d %s' % (max(0, min(100, int(p))), m), flush=True)


def setup_env():
    e = os.environ; v = G3 / '.venv'
    e.update(TRELLIS_ROCM_ROOT=str(G3), VIRTUAL_ENV=str(v), BACKEND='cuda', CUDA_HOME=str(G3 / 'cuda128'), SPARSE_CONV_BACKEND='flex_gemm', TRELLIS_SDPA_CHUNK_ELEMS='1099511627776', HF_HOME=str(G3 / 'hf'),
             POLY_DINO=str(G3 / 'weights' / 'dinov3-vitl16'), TRIPOSG_WEIGHTS=str(G3 / 'weights' / 'triposg'), TRITON_CACHE_DIR=str(G3 / 'cache' / 'triton'), PYTHONUTF8='1', HF_HUB_OFFLINE='1', TRANSFORMERS_OFFLINE='1')
    e.setdefault('PYTORCH_CUDA_ALLOC_CONF', 'garbage_collection_threshold:0.8,max_split_size_mb:256')
    e['PATH'] = str(v / 'Scripts') + os.pathsep + str(G3 / 'cuda128' / 'bin') + os.pathsep + e.get('PATH', '')
    sys.path[:0] = [str(G3), str(HERE)]; os.chdir(G3)


class Bar:
    """모델 안쪽 반복(tqdm)을 세어 진행률로 바꾼다."""
    lo, hi, label = 0, 1, ''
    @classmethod
    def span(cls, lo, hi, label): cls.lo, cls.hi, cls.label, cls.k = lo, hi, label, 0; say(lo, label)
    @classmethod
    def install(cls):
        import tqdm as T
        org = T.std.tqdm.__iter__
        def it(self):
            n = self.total or 0
            if not 4 <= n <= 200: yield from org(self); return
            cls.k = getattr(cls, 'k', 0) + 1; a = cls.lo + (cls.hi - cls.lo) * (1 - .5 ** (cls.k - 1)); b = cls.lo + (cls.hi - cls.lo) * (1 - .5 ** cls.k)
            self.disable = True
            for i, x in enumerate(org(self)): yield x; say(a + (b - a) * (i + 1) / n, cls.label)
        T.std.tqdm.__iter__ = it


def normalize(src, dst, turn=0):
    """위 +Y, 앞 +Z, 바닥 0, 키 1. 파일 안의 위치·법선·접선 값만 고쳐서 재질과 노멀맵은 그대로 남긴다. turn: 사진을 찍은 방향(90도 단위)을 앞으로 돌린다."""
    import struct, numpy as np, trimesh
    b = bytearray(Path(src).read_bytes()); n = struct.unpack_from('<I', b, 12)[0]; J = json.loads(b[20:20 + n]); base = 20 + n + 8; acc = J['accessors']; views_ = J['bufferViews']; ids = sorted({p['attributes']['POSITION'] for m in J['meshes'] for p in m['primitives']})
    M = np.eye(4)
    for nd in J.get('nodes', []):  # 점이 들어 있는 마디의 변환은 하나뿐이라고 보고 위치에 합친다
        if 'mesh' in nd and 'matrix' in nd: M = np.array(nd['matrix'], float).reshape(4, 4).T
    if not np.allclose(M, np.eye(4)): raise RuntimeError('변환이 있는 GLB')
    if turn % 360:
        ct, st_ = {90: (0, 1), 180: (-1, 0), 270: (0, -1)}[turn % 360]
        for k, w in {(v, 16 if n_ == 'TANGENT' else 12) for m in J['meshes'] for p in m['primitives'] for n_, v in p['attributes'].items() if n_ in ('POSITION', 'NORMAL', 'TANGENT')}:
            a = acc[k]; bv = views_[a['bufferView']]; x = np.ndarray((a['count'], 3), '<f4', b, base + bv.get('byteOffset', 0) + a.get('byteOffset', 0), (bv.get('byteStride', w), 4)); X0, Z0 = x[:, 0].copy(), x[:, 2].copy(); x[:, 0] = ct * X0 - st_ * Z0; x[:, 2] = st_ * X0 + ct * Z0; del x
    A = {}
    for k in ids:
        a = acc[k]; bv = views_[a['bufferView']]; off = base + bv.get('byteOffset', 0) + a.get('byteOffset', 0); st = bv.get('byteStride', 12); A[k] = np.ndarray((a['count'], 3), '<f4', b, off, (st, 4))
    V = np.vstack([x for x in A.values()]).astype(float); lo, hi = V.min(0), V.max(0); c = np.array([(lo[0] + hi[0]) / 2, lo[1], (lo[2] + hi[2]) / 2]); s = 1 / max(hi[1] - lo[1], (hi - lo).max() * .5, 1e-6)
    for k, x in A.items(): x[:] = (x - c) * s; acc[k]['min'] = [float(t) for t in x.min(0)]; acc[k]['max'] = [float(t) for t in x.max(0)]
    del A, x; js = json.dumps(J, separators=(',', ':')).encode(); js += b' ' * (-len(js) % 4); tail = bytes(b[20 + n:]); Path(dst).write_bytes(struct.pack('<4sII', b'glTF', 2, 20 + len(js) + len(tail)) + struct.pack('<I4s', len(js), b'JSON') + js + tail)
    sc = trimesh.load(dst, process=False); ms = list(sc.geometry.values()) if hasattr(sc, 'geometry') else [sc]
    return int(sum(len(m.vertices) for m in ms)), int(sum(len(m.faces) for m in ms)), ms


FLIP_B = 1.0  # glTF 의 v 는 아래로 자라서 trimesh(위로 자람) 기준 종법선과 부호가 반대다


def views(ms, size, angles, el=12):
    """텍스처를 입힌 모습을 여러 각도에서 그린다(노멀맵은 뺀 간단한 조명)."""
    import math, numpy as np, torch, preview_glb as P
    import nvdiffrast.torch as dr
    out = []
    for az in angles:
        a, e = math.radians(az), math.radians(el); ext = max(1.0, max(float(np.ptp(m.vertices, axis=0).max()) for m in ms)); d = 1.75 * ext
        eye = (d * math.sin(a) * math.cos(e), d * math.sin(e), d * math.cos(a) * math.cos(e)); lay = None
        for m in ms:
            q = m.copy(); q.vertices = q.vertices - [0, .5, 0]; tex = q.visual.material; im = getattr(tex, 'baseColorTexture', None); v = torch.tensor(np.asarray(q.vertices), dtype=torch.float32, device='cuda'); f = torch.tensor(np.asarray(q.faces), dtype=torch.int32, device='cuda')
            S2 = size * 2; mvp = (P.perspective() @ P.look_at(eye)).cuda(); clip = torch.cat([v, torch.ones_like(v[:, :1])], 1) @ mvp.T; rast, _ = dr.rasterize(None, clip[None], f, [S2, S2])
            n = torch.tensor(np.asarray(q.vertex_normals).copy(), dtype=torch.float32, device='cuda'); ni, _ = dr.interpolate(n[None], rast, f); ni = torch.nn.functional.normalize(ni[0], dim=-1)
            if im is not None:
                t = torch.tensor(np.asarray(im.convert('RGB'), np.float32) / 255, device='cuda').permute(2, 0, 1)[None]; uv, _ = dr.interpolate(torch.tensor(np.asarray(q.visual.uv), dtype=torch.float32, device='cuda')[None], rast, f); g = torch.stack([uv[..., 0] * 2 - 1, (1 - uv[..., 1]) * 2 - 1], -1); col = torch.nn.functional.grid_sample(t, g, mode='bilinear', align_corners=False)[0].permute(1, 2, 0)
            else: col = torch.full((S2, S2, 3), .75, device='cuda')
            nt = getattr(tex, 'normalTexture', None)
            if nt is not None and im is not None:  # 노멀맵: 면마다 구한 접선 방향으로 굴곡을 되살린다
                F = f.long(); U = torch.tensor(np.asarray(q.visual.uv), dtype=torch.float32, device='cuda'); e1, e2 = v[F[:, 1]] - v[F[:, 0]], v[F[:, 2]] - v[F[:, 0]]; u1, u2 = U[F[:, 1]] - U[F[:, 0]], U[F[:, 2]] - U[F[:, 0]]; det = u1[:, 0] * u2[:, 1] - u2[:, 0] * u1[:, 1]; det = torch.where(det.abs() < 1e-12, torch.full_like(det, 1e-12), det)
                tg = (e1 * u2[:, 1:] - e2 * u1[:, 1:]) / det[:, None]; bt = (e2 * u1[:, :1] - e1 * u2[:, :1]) / det[:, None]; fid = (rast[0, ..., 3].long() - 1).clamp(min=0); tg, bt = tg[fid], bt[fid]; tg = torch.nn.functional.normalize(tg - ni * (tg * ni).sum(-1, keepdim=True), dim=-1); bt = torch.nn.functional.normalize(bt - ni * (bt * ni).sum(-1, keepdim=True), dim=-1)
                N = torch.tensor(np.asarray(nt.convert('RGB'), np.float32) / 255 * 2 - 1, device='cuda').permute(2, 0, 1)[None]; nn = torch.nn.functional.grid_sample(N, g, mode='bilinear', align_corners=False)[0].permute(1, 2, 0); ni = torch.nn.functional.normalize(tg * nn[..., :1] - bt * nn[..., 1:2] * FLIP_B + ni * nn[..., 2:3].clamp(min=.05), dim=-1)
            E = torch.nn.functional.normalize(torch.tensor(eye, device='cuda'), dim=0); r = torch.nn.functional.normalize(torch.linalg.cross(torch.tensor([0., 1., 0.], device='cuda'), E), dim=0); L = torch.nn.functional.normalize(E * .8 + r * .55 + torch.tensor([0., .75, 0.], device='cuda'), dim=0)
            sh = .42 + .62 * (ni @ L).clamp(0, 1) + .12 * (ni[..., 1] * .5 + .5); hit = (rast[0, ..., 3] > 0)[..., None]; bg = torch.tensor([.93, .94, .96], device='cuda'); lay = torch.where(hit, (col * sh[..., None]).clamp(0, 1), bg.expand(S2, S2, 3) if lay is None else lay)
        im2 = torch.nn.functional.avg_pool2d(lay.flip(0).permute(2, 0, 1)[None], 2)[0].permute(1, 2, 0); out.append((im2.cpu().numpy() * 255).astype('uint8'))
    return out


def flatness(d):
    """가장 얇은 쪽 / 가장 긴 쪽. 잴 수 없으면 None"""
    try:
        import trimesh; f = next(p for p in sorted(Path(d).iterdir()) if p.suffix in ('.glb', '.ply', '.obj')); e = trimesh.load(str(f), force='mesh', process=False).extents; return round(float(e.min() / e.max()), 3)
    except Exception: return None


def main():
    ap = argparse.ArgumentParser(); A = ap.add_argument
    A('--image', required=True); A('--out', required=True); A('--png', default=''); A('--sheet', default=''); A('--gif-dir', default='')
    A('--shape', default='triposg'); A('--texture', default='auto'); A('--bg', default='birefnet'); A('--seed', type=int, default=42); A('--steps', type=int, default=0); A('--faces', type=int, default=120000)
    A('--tex', type=int, default=2048); A('--reproject', action='store_true'); A('--job', default=''); A('--keep', action='store_true'); A('--opt', action='append', default=[])
    a = ap.parse_args(); t0 = time.time(); T = {}
    image, out = Path(a.image).resolve(), Path(a.out).resolve(); png = a.png and str(Path(a.png).resolve()); sheet = a.sheet and str(Path(a.sheet).resolve()); gd = a.gif_dir and Path(a.gif_dir).resolve()
    tmp = Path(a.job).resolve() if a.job else Path(tempfile.mkdtemp(prefix='poly-3dgen-'))
    try:
        say(2, '3D 도구를 준비하는 중'); setup_env(); Bar.install()
        import torch
        if not torch.cuda.is_available(): raise RuntimeError('그래픽 카드(CUDA)를 쓸 수 없어요')
        try: torch._C._set_sdp_priority_order([3, 2, 1, 0])  # cuDNN 어텐션 먼저(RTX 5060 에서 기본 방식보다 약 2.3배 빠름), 안 되면 원래 방식
        except Exception: pass
        from PIL import Image, ImageOps
        from stages.registry import REGISTRY, Runtime, ShapeParams, TextureParams, discover
        from stages.artifacts import Job
        reg = discover(REGISTRY); tmp.mkdir(parents=True, exist_ok=True); ImageOps.exif_transpose(Image.open(image)).save(tmp / 'input.png'); job = Job(tmp, reg, Runtime(stream=True, verbose=False))
        t = time.time(); Bar.span(4, 10, '사진에서 물체를 오려 내는 중'); bg = job.run_background(a.bg); info = {}; tex_im = None
        try:
            import gen3d_fix; rp = Path(bg) / 'rgba.png'; im, tex_im, info['clean'] = gen3d_fix.clean_cut(Image.open(rp)); im.load(); im.save(rp); print('CLEAN ' + json.dumps(info['clean']), flush=True)
        except Exception as e: print('WARN 그림 정리 건너뜀: %s' % str(e)[:200], flush=True)
        T['cut'] = round(time.time() - t, 1)
        t = time.time(); Bar.span(10, 50, '모양을 만드는 중'); sh = job.run_shape(a.shape, ShapeParams(seed=a.seed, steps=a.steps or None, extra={}), background=bg)
        fl = flatness(sh); info['thick'] = fl
        if fl is not None and fl < .12:  # 종잇장처럼 납작하면 시드를 바꿔 한 번 더 만들고, 더 두꺼운 쪽을 쓴다
            print('WARN 모양이 납작해서(%.3f) 다시 만듭니다' % fl, flush=True); Bar.span(30, 50, '모양을 다시 만드는 중'); s2 = job.run_shape(a.shape, ShapeParams(seed=a.seed + 1, steps=a.steps or None, extra={}), background=bg); f2 = flatness(s2); info['thick2'] = f2
            if f2 and f2 > fl: sh = s2
        if (Path(sh) / 'mesh.glb').exists():
            try: info['debris'] = gen3d_fix.drop_debris(Path(sh) / 'mesh.glb')
            except Exception as e: print('WARN 조각 정리 건너뜀: %s' % str(e)[:200], flush=True)
        T['shape'] = round(time.time() - t, 1)
        if tex_im is not None: tex_im.save(rp)
        tx = a.texture if a.texture != 'auto' else ('trellis2' if a.shape.startswith('trellis2') else 'trellis2_mesh'); ex = {k: json.loads(v) for k, v in (o.split('=', 1) for o in a.opt)}
        t = time.time(); Bar.span(52, 88, '뒷면까지 색을 입히는 중'); tf = job.run_texture(tx, TextureParams(seed=a.seed, texture_size=a.tex, faces=a.faces, extra=ex), shape=sh, background=bg); T['texture'] = round(time.time() - t, 1)
        if a.reproject:
            t = time.time(); say(89, '앞면을 사진에 맞추는 중')
            try: tf = job.run_post('reproject', texture=tf, background=bg); info['reproject'] = json.loads((Path(tf) / 'meta.json').read_text(encoding='utf8')).get('info')
            except Exception as e: print('WARN 사진 맞춤 건너뜀: %s' % str(e)[:200], flush=True); tf = Path(tf) if (Path(tf) / 'model.glb').exists() else job.latest('texture')
            T['reproject'] = round(time.time() - t, 1)
        src, turn = Path(tf) / 'model.glb', 0; say(90, '원본 사진과 방향·밝기를 맞추는 중'); t = time.time()
        try:
            import gen3d_fix; m = gen3d_fix.match_photo(src, Image.open(Path(bg) / 'rgba.png'), tmp / 'matched.glb', log=lambda s: print(s, flush=True)); src, turn, info['match'] = tmp / 'matched.glb', m['turn'], m
            say(93, '앞모습에 원본 그림을 입히는 중'); info['front'] = gen3d_fix.paint_front(src, Image.open(Path(bg) / 'rgba.png'), tmp / 'front.glb', tmp / 'front_work'); src = tmp / 'front.glb'
        except Exception as e: print('WARN 사진 맞춤 건너뜀: %s' % str(e)[:200], flush=True)
        T['match'] = round(time.time() - t, 1); say(96, '마무리하는 중'); out.parent.mkdir(parents=True, exist_ok=True); nv, nf, ms = normalize(src, out, turn)
        try: gen3d_fix.plain_textures(out)
        except Exception as e: print('WARN 텍스처 형식 바꾸기 실패: %s' % str(e)[:200], flush=True)
        try:
            if png: Image.fromarray(views(ms, 768, [28])[0]).save(png)
            if sheet:
                import numpy as np; Image.fromarray(np.hstack(views(ms, 512, [0, 90, 180, 270]))).save(sheet)
            if gd: gd.mkdir(parents=True, exist_ok=True); [Image.fromarray(v).save(gd / ('f%02d.png' % i)) for i, v in enumerate(views(ms, 480, range(0, 360, 15)))]
        except Exception as e: print('WARN 미리보기 그림 실패: %s' % str(e)[:200], flush=True)
        say(100, '끝'); print('RESULT ' + json.dumps({'glb': str(out), 'verts': nv, 'faces': nf, 'seconds': round(time.time() - t0, 1), 'phases': T, 'shape': a.shape, 'texture': tx, 'tex': a.tex, 'vram': round(torch.cuda.max_memory_reserved() / 2 ** 30, 2), **info}), flush=True)
    except Exception as e:
        import traceback; traceback.print_exc(); print('ERROR ' + (type(e).__name__ + ': ' + str(e)).replace('\n', ' ')[:240], flush=True); sys.exit(1)
    finally:
        if not a.job and not a.keep: os.chdir(HERE); shutil.rmtree(tmp, ignore_errors=True)


if __name__ == '__main__': main()
