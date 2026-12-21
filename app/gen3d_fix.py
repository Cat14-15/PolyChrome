# -*- coding: utf-8 -*-
"""만든 3D 를 원본 사진과 맞춰 본다: 사진을 찍은 방향을 찾아 정면(+Z)을 정하고, 사진보다 어두우면 색 밝기를 올린다."""
import io, json, math
import numpy as np


def match_photo(glb, photo_rgba, out, log=print):
    """glb 의 색 그림만 고쳐 out 에 쓴다. 돌려주는 값: {yaw, turn(0/90/180/270), iou, gain}"""
    import torch, trimesh, nvdiffrast.torch as dr, torch.nn.functional as Fn
    from PIL import Image
    from stages.reproject.core import Options, fit_camera, read_glb, base_color_image_index, write_glb_with_image, raster
    dev = torch.device('cuda'); (g,) = trimesh.load(str(glb), process=False).geometry.values(); V = np.asarray(g.vertices, np.float32); lo, hi = V.min(0), V.max(0)
    X = torch.from_numpy((V - (lo + hi) / 2) / (hi - lo).max()).to(dev); F = torch.from_numpy(np.asarray(g.faces, np.int32)).to(dev); UV = torch.from_numpy(np.asarray(g.visual.uv, np.float32)).to(dev)
    js, b = read_glb(glb); k = base_color_image_index(js); bv = js['bufferViews'][js['images'][k]['bufferView']]; o = bv.get('byteOffset', 0); im = Image.open(io.BytesIO(b[o:o + bv['byteLength']])); fmt = im.format; T = np.array(im.convert('RGBA'))
    P = np.array(photo_rgba.convert('RGBA')); H, W = P.shape[:2]; fg = P[..., 3] > 127; Tt = torch.from_numpy(T[..., :3].copy()).to(dev).float() / 255; small = Fn.interpolate(Tt.permute(2, 0, 1)[None], size=(512, 512), mode='area')[0].permute(1, 2, 0)
    cam, iou, ncc = fit_camera(dr, X, F, fg, lambda s: None, np.ascontiguousarray(P[..., :3]), UV, small, Options()); yaw = math.degrees(cam['yaw']); R = {'yaw': round(yaw, 1), 'iou': round(iou, 3), 'ncc': round(ncc, 3), 'turn': 0, 'gain': 1.0}
    if iou >= .8:
        R['turn'] = int(round(yaw / 90)) * 90 % 360
        s = 384 / max(W, H); rw, rh = round(W * s), round(H * s); rast = raster(dr, X, F, cam, W, H, rw, rh); uv = dr.interpolate(UV[None], rast[None], F)[0][0]; col = Fn.grid_sample(Tt.permute(2, 0, 1)[None], torch.stack([uv[..., 0] * 2 - 1, 1 - 2 * uv[..., 1]], -1)[None], align_corners=False)[0].permute(1, 2, 0)
        ph = torch.from_numpy(np.array(photo_rgba.convert('RGBA').resize((rw, rh)))).to(dev).float() / 255; m = (rast[..., 3] > 0) & (ph[..., 3] > .9); L = torch.tensor([.2126, .7152, .0722], device=dev); a = (ph[..., :3][m] ** 2.2) @ L; c = (col[m] ** 2.2) @ L
        if m.sum() > 500:
            q = float(a.mean() / c.mean().clamp(min=1e-4)); R['ratio'] = round(q, 2)
            if q > 1.15: R['gain'] = round(q, 2)
    if R['gain'] > 1.01:  # 통째로 밝히면 얼룩까지 커지므로, 사진에서 보이는 부분끼리 채널별 색 분포를 맞추는 곡선을 만들어 전체에 쓴다
        q = torch.linspace(.02, .98, 25, device=dev); g = np.arange(256) / 255.; A_, B_ = col[m], ph[..., :3][m]
        for ch in range(3):
            xs = torch.quantile(A_[:, ch][:200000], q).cpu().numpy(); ys = torch.quantile(B_[:, ch][:200000], q).cpu().numpy(); xs = np.maximum.accumulate(xs + np.arange(25) * 1e-5); ys = np.maximum.accumulate(ys)
            lut = np.interp(g, np.r_[0, xs, max(1.0, xs[-1] + 1e-3)], np.r_[0, ys, max(ys[-1], 1.0 if xs[-1] < .9 else ys[-1])]); lut = np.convolve(np.pad(lut, 8, mode='edge'), np.ones(17) / 17, mode='valid'); T[..., ch] = (np.clip(lut, 0, 1) * 255).round().astype(np.uint8)[T[..., ch]]
    bio = io.BytesIO(); Image.fromarray(T if im.mode == 'RGBA' else T[..., :3]).save(bio, fmt or 'PNG', **({'quality': 95} if fmt in ('WEBP', 'JPEG') else {})); write_glb_with_image(js, b, k, bio.getvalue(), out); log('MATCH ' + json.dumps(R)); return R


def clean_cut(im):
    """오려 낸 그림 정리. 만화 그림의 테두리 선은 옆·뒷면 색으로 번지고 바닥 그림자는 입체가 되므로, 3D 로 만들기 전에 없앤다. 돌려주는 값: (모양용 그림, 색용 그림, {shadow, outline}). 테두리 선은 입체를 짐작하는 단서라서 모양용에는 남긴다(지우면 납작한 판이 된다)."""
    import cv2
    from PIL import Image
    P = np.array(im.convert('RGBA')); A = P[..., 3]; fg = (A > 127).astype(np.uint8); R = {'shadow': 0.0, 'outline': 0.0}
    if fg.sum() < 2000: return im, im, R
    # 1. 바닥 그림자: 아래쪽에 있고, 무늬 없이 고른 회색이며, 옆으로 납작하고, 바깥과 길게 맞닿은 덩어리
    rgb = P[..., :3]; f = rgb.astype(np.float32); ys, xs = np.nonzero(fg); y0, y1 = ys.min(), ys.max(); H, W = y1 - y0 + 1, xs.max() - xs.min() + 1
    sat = f.max(-1) - f.min(-1); lum = f.mean(-1); g = cv2.cvtColor(rgb, cv2.COLOR_RGB2GRAY); grad = cv2.morphologyEx(g, cv2.MORPH_GRADIENT, np.ones((3, 3), np.uint8)); cand = (fg > 0) & (sat < 22) & (lum > 120) & (lum < 236) & (grad < 10); cand[:y0 + int(H * .72)] = False
    out = cv2.dilate((1 - fg).astype(np.uint8), np.ones((5, 5), np.uint8)); n, lab, st, _ = cv2.connectedComponentsWithStats(cand.astype(np.uint8), connectivity=4); kill = np.zeros_like(fg)
    for i in range(1, n):
        x, y, w, h, area = st[i]; c = lab == i
        if area < fg.sum() * .003 or area > fg.sum() * .3 or w < h * 1.3 or f[c].std(0).max() > 6: continue
        ed = cv2.dilate(c.astype(np.uint8), np.ones((7, 7), np.uint8)) - c; touch = float((ed & out).sum()) / max(1, ed.sum())
        if touch > .4: kill |= cv2.dilate(c.astype(np.uint8), np.ones((5, 5), np.uint8)) & ((sat < 40) & (lum > 110)).astype(np.uint8)
    if kill.sum():
        f2 = cv2.morphologyEx(fg & (1 - kill), cv2.MORPH_OPEN, np.ones((3, 3), np.uint8)); n, lab, st, _ = cv2.connectedComponentsWithStats(f2, connectivity=8); big = st[1:, 4].max(); f2 = np.isin(lab, [i for i in range(1, n) if st[i, 4] > big * .01]).astype(np.uint8)
        R['shadow'] = round(float(1 - f2.sum() / fg.sum()), 3); P[..., 3] = np.where(fg > 0, np.where(f2 > 0, A, 0), np.where(cv2.dilate(f2, np.ones((3, 3), np.uint8)) > 0, A, 0)); fg = f2
    shape_im = Image.fromarray(P.copy())
    # 2. 테두리 선: 윤곽을 따라 안쪽보다 뚜렷이 어두운 띠가 절반 넘게 이어지면 선으로 본다
    s = max(H, W); mx = max(4, round(s * .022)); d = cv2.distanceTransform(fg, cv2.DIST_L2, 5); L = cv2.cvtColor(P[..., :3], cv2.COLOR_RGB2LAB).astype(np.float32); k = int(mx * 2.5) | 1
    inner = (d > mx * 1.3).astype(np.float32); wt = cv2.GaussianBlur(inner, (0, 0), k / 2); ref = cv2.GaussianBlur(L * inner[..., None], (0, 0), k / 2) / np.maximum(wt, 1e-4)[..., None]; ok = (wt > .02) & (fg > 0)
    dark = ok & (ref[..., 0] - L[..., 0] > 28) & (d <= mx); ring = ok & (d > 1.5) & (d <= 4); share = float((dark & ring).sum()) / max(1, ring.sum()); share = float(share); R['outline'] = round(share, 2)
    if share > .5:
        n, lab = cv2.connectedComponents((dark | (ok & (d <= 1.5))).astype(np.uint8), connectivity=8); m = np.isin(lab, np.unique(lab[(d > 0) & (d <= 1.5)])) & (lab > 0); m = cv2.dilate(m.astype(np.uint8), np.ones((3, 3), np.uint8)) & fg
        _, idx = cv2.distanceTransformWithLabels((m | (1 - fg)).astype(np.uint8), cv2.DIST_L2, 5, labelType=cv2.DIST_LABEL_PIXEL); src = (m | (1 - fg)) == 0; lut = np.zeros((idx.max() + 1, 3), np.float32); lut[idx[src]] = P[..., :3][src]; fill = cv2.GaussianBlur(lut[idx], (0, 0), max(1.0, s * .003)); a = cv2.GaussianBlur(m.astype(np.float32), (0, 0), .8)[..., None]; a = np.maximum(a, m[..., None]); P[..., :3] = np.where((fg > 0)[..., None], P[..., :3] * (1 - a) + fill * a, fill).round().astype(np.uint8)
    else: R['outline_kept'] = True
    return shape_im, Image.fromarray(P), R


def paint_front(glb, photo_rgba, out, work, log=print):
    """사진에 보이는 면에는 사진 자체의 색을 입힌다(카메라가 믿을 만할 때만, 아니면 그대로)."""
    from stages.reproject.core import Options, reproject
    P = np.array(photo_rgba.convert('RGBA')); r = reproject(glb, np.ascontiguousarray(P[..., :3]), P[..., 3] > 127, out, Options(min_ncc=.08), work, log=lambda s: None); return {'applied': r['applied'], 'reason': r['reason'][:120]}


def drop_debris(path, small=.035):
    """본체와 떨어져 떠 있는 아주 작은 조각(전체 크기의 3.5% 미만)을 지운다. 돌려주는 값: 지운 조각 수"""
    import trimesh
    from scipy.sparse import coo_matrix
    from scipy.sparse.csgraph import connected_components
    me = trimesh.load(str(path), force='mesh', process=False); me.merge_vertices(); V, F = np.asarray(me.vertices), np.asarray(me.faces); e = np.vstack([F[:, :2], F[:, 1:]]); n, lab = connected_components(coo_matrix((np.ones(len(e), np.int8), (e[:, 0], e[:, 1])), shape=(len(V), len(V))), directed=False)
    if n < 2: return 0
    lo, hi = np.full((n, 3), np.inf), np.full((n, 3), -np.inf); np.minimum.at(lo, lab, V); np.maximum.at(hi, lab, V); keep = (hi - lo).max(1) >= small * np.ptp(V, axis=0).max()
    if keep.all() or not keep.any(): return 0
    m = trimesh.Trimesh(V, F[keep[lab[F[:, 0]]]], process=False); m.remove_unreferenced_vertices(); m.export(str(path)); return int((~keep).sum())


def plain_textures(path):
    """텍스처를 WebP 대신 JPG(색·재질)/PNG(노멀맵)로 바꾼다. WebP 는 앱 뷰어·Unity·Unreal 등에서 못 읽는 경우가 많다."""
    import struct
    from PIL import Image
    from stages.reproject.core import read_glb
    js, b = read_glb(path); norm = {m['normalTexture']['index'] for m in js.get('materials', []) if 'normalTexture' in m}; new = {}
    for ti, t in enumerate(js.get('textures', [])):
        e = t.get('extensions', {}).pop('EXT_texture_webp', None)
        if e: t['source'] = e['source']
        if not t.get('extensions'): t.pop('extensions', None)
        im = js['images'][t['source']]
        if im.get('mimeType') in ('image/png', 'image/jpeg') or im['bufferView'] in new: continue
        bv = js['bufferViews'][im['bufferView']]; o = bv.get('byteOffset', 0); pic = Image.open(io.BytesIO(b[o:o + bv['byteLength']])); bio = io.BytesIO()
        if ti in norm: pic.convert('RGB').save(bio, 'PNG', compress_level=6); im['mimeType'] = 'image/png'
        else: pic.convert('RGB').save(bio, 'JPEG', quality=94, subsampling=0); im['mimeType'] = 'image/jpeg'
        new[im['bufferView']] = bio.getvalue()
    if not new: return
    for k in ('extensionsUsed', 'extensionsRequired'):
        if k in js:
            js[k] = [x for x in js[k] if x != 'EXT_texture_webp']
            if not js[k]: del js[k]
    out = bytearray()
    for i, bv in enumerate(js['bufferViews']):
        o = bv.get('byteOffset', 0); d = new.get(i, b[o:o + bv['byteLength']]); out += b'\0' * (-len(out) % 4); bv['byteOffset'], bv['byteLength'] = len(out), len(d); out += d
    out += b'\0' * (-len(out) % 4); js['buffers'][0]['byteLength'] = len(out); jb = json.dumps(js, separators=(',', ':')).encode(); jb += b' ' * (-len(jb) % 4)
    with open(path, 'wb') as f: f.write(struct.pack('<III', 0x46546C67, 2, 28 + len(jb) + len(out)) + struct.pack('<II', len(jb), 0x4E4F534A) + jb + struct.pack('<II', len(out), 0x004E4942) + out)
