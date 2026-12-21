# -*- coding: utf-8 -*-
"""점 색 3D 모델을 '펼친 표면 + 큰 그림(텍스처)' 로 바꾼다. 정면에 가까운 곳은 원본 사진을 직접 입히고, 나머지는 점 색으로 채운다."""
import numpy as np


def bake(verts, faces, vcol_srgb, pil, mask, view, up, size=2048, log=print):
    import xatlas, cv2
    vm, nf, uv = xatlas.parametrize(np.ascontiguousarray(verts, np.float32), np.ascontiguousarray(faces, np.uint32))
    nv = verts[vm].astype(np.float64); nf = nf.astype(np.int64); vc = vcol_srgb[vm][:, :3].astype(np.float64); uv = uv.astype(np.float64)
    # 점 법선
    tri = nv[nf]; fn = np.cross(tri[:, 1] - tri[:, 0], tri[:, 2] - tri[:, 0]); N = np.zeros_like(nv)
    for k in range(3): np.add.at(N, nf[:, k], fn)
    N /= (np.linalg.norm(N, axis=1, keepdims=True) + 1e-12)
    # 사진 투영 준비(tripo_run.colorize 와 같은 방식)
    r = np.cross(up, view)
    px = nv @ r; py = -(nv @ up); depth = nv @ view
    ys, xs = np.where(np.asarray(mask) > 127); x0, x1, y0, y1 = xs.min(), xs.max() + 1, ys.min(), ys.max() + 1
    sx, sy = np.ptp(px), np.ptp(py); s = min((x1 - x0) / max(sx, 1e-6), (y1 - y0) / max(sy, 1e-6))
    img = np.array(pil.convert('RGB')); H, W = img.shape[:2]
    G = 256; gx = np.clip(((px - px.min()) / max(sx, 1e-6) * (G - 1)).astype(int), 0, G - 1); gy = np.clip(((py - py.min()) / max(sy, 1e-6) * (G - 1)).astype(int), 0, G - 1)
    zb = np.full((G, G), -1e9, np.float32); np.maximum.at(zb, (gy, gx), depth.astype(np.float32)); span = depth.max() - depth.min()
    inner = cv2.erode((np.asarray(mask) > 127).astype(np.uint8), np.ones((7, 7), np.uint8))
    # 텍스처 칸마다 삼각형 안쪽 점 찾기
    S = size; T = np.zeros((S, S, 3), np.float32); filled = np.zeros((S, S), bool)
    P = uv * (S - 1); Pxy = np.stack([P[:, 0], (S - 1) - P[:, 1]], axis=1)  # v 위쪽이 +
    rows = []; cols = []; bar = []; tid = []
    for t in range(len(nf)):
        a, b, c = Pxy[nf[t, 0]], Pxy[nf[t, 1]], Pxy[nf[t, 2]]
        xmin, xmax = int(np.floor(min(a[0], b[0], c[0]))), int(np.ceil(max(a[0], b[0], c[0]))); ymin, ymax = int(np.floor(min(a[1], b[1], c[1]))), int(np.ceil(max(a[1], b[1], c[1])))
        xmin = max(xmin, 0); ymin = max(ymin, 0); xmax = min(xmax, S - 1); ymax = min(ymax, S - 1)
        if xmax < xmin or ymax < ymin: continue
        gxs, gys = np.meshgrid(np.arange(xmin, xmax + 1), np.arange(ymin, ymax + 1))
        d = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1])
        if abs(d) < 1e-9: continue
        l1 = ((b[1] - c[1]) * (gxs - c[0]) + (c[0] - b[0]) * (gys - c[1])) / d; l2 = ((c[1] - a[1]) * (gxs - c[0]) + (a[0] - c[0]) * (gys - c[1])) / d; l3 = 1 - l1 - l2
        ins = (l1 >= -0.02) & (l2 >= -0.02) & (l3 >= -0.02)
        if not ins.any(): continue
        rows.append(gys[ins]); cols.append(gxs[ins]); bar.append(np.stack([l1[ins], l2[ins], l3[ins]], axis=1)); tid.append(np.full(ins.sum(), t))
    rows = np.concatenate(rows); cols = np.concatenate(cols); bar = np.clip(np.concatenate(bar), 0, 1); tid = np.concatenate(tid)
    bar /= bar.sum(axis=1, keepdims=True)
    idx = nf[tid]  # (n,3)
    pos = (nv[idx] * bar[..., None]).sum(axis=1); nrm = (N[idx] * bar[..., None]).sum(axis=1); nrm /= (np.linalg.norm(nrm, axis=1, keepdims=True) + 1e-12)
    vcol = (vc[idx] * bar[..., None]).sum(axis=1)
    # 사진 색
    u = (pos @ r - (px.max() + px.min()) / 2) * s + (x0 + x1) / 2; v = (-(pos @ up) - (py.max() + py.min()) / 2) * s + (y0 + y1) / 2
    uu = np.clip(u, 0, W - 1.001); vv = np.clip(v, 0, H - 1.001); iu = uu.astype(int); iv = vv.astype(int); fu = (uu - iu)[:, None]; fv = (vv - iv)[:, None]
    imf = img.astype(np.float64)
    ph = (imf[iv, iu] * (1 - fu) * (1 - fv) + imf[iv, iu + 1] * fu * (1 - fv) + imf[iv + 1, iu] * (1 - fu) * fv + imf[iv + 1, iu + 1] * fu * fv)
    dep = pos @ view
    gxx = np.clip(((pos @ r - px.min()) / max(sx, 1e-6) * (G - 1)).astype(int), 0, G - 1); gyy = np.clip(((-(pos @ up) - py.min()) / max(sy, 1e-6) * (G - 1)).astype(int), 0, G - 1)
    visible = dep >= zb[gyy, gxx] - 0.05 * span
    facing = nrm @ view
    ui = np.clip(np.round(u).astype(int), 0, W - 1); vi = np.clip(np.round(v).astype(int), 0, H - 1)
    w = np.clip((facing - 0.45) / 0.3, 0, 1) * visible * (inner[vi, ui] > 0)
    out = vcol * (1 - w[:, None]) + ph * w[:, None]
    T[rows, cols] = out; filled[rows, cols] = True
    # 이음선 주변 빈 칸(여백) 채우기
    Tu = np.clip(T, 0, 255).astype(np.uint8); m = filled.astype(np.uint8)
    for _ in range(6):
        dil = cv2.dilate(Tu, np.ones((3, 3), np.uint8)); dm = cv2.dilate(m, np.ones((3, 3), np.uint8))
        new = (dm > 0) & (m == 0); Tu[new] = dil[new]; m = dm
    log('texture baked %dx%d, photo weight mean %.2f' % (S, S, float(w.mean())))
    return nv.astype(np.float32), nf, uv.astype(np.float32), Tu
