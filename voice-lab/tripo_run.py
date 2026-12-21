# 사진 한 장 -> 3D 모델(.glb). 이 컴퓨터 안에서만 돈다(TripoSG, MIT). 앱(main.js)이 runtime_3d/venv 의 파이썬으로 부른다.
# 모양은 TripoSG 가 만들고(보이지 않는 뒤쪽은 모델이 추측), 색은 원본 사진을 앞면에 입힌 뒤 안 보이는 쪽은 가까운 색으로 번지게 채운다.
# 표준출력: "PROGRESS 퍼센트 말" 줄들, 마지막에 "RESULT {json}". 문제가 생기면 "ERROR 말" 한 줄 후 종료코드 1.
import argparse, json, os, sys, time, types, itertools

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
RT = os.path.join(ROOT, 'runtime_3d')
SRC = os.path.join(RT, 'src', 'TripoSG-main')
MODEL = os.path.join(RT, 'models', 'TripoSG')


def say(pct, msg):
    print('PROGRESS %d %s' % (pct, msg), flush=True)


def fail(msg):
    print('ERROR ' + msg, flush=True)
    sys.exit(1)


def prepare(path, pad=0.12):
    """사진 -> (흰 배경에 가운데 놓인 정사각 RGB PIL, 같은 크기의 물체 마스크 uint8). 알파가 있으면 알파, 없으면 가장자리 배경색에서 번져 나가며 배경을 지운다."""
    import numpy as np, cv2
    from PIL import Image
    im = Image.open(path)
    if im.mode == 'RGBA' and np.array(im)[..., 3].min() < 250:
        a = np.array(im)
        rgb = a[..., :3]; mask = (a[..., 3] > 127).astype(np.uint8) * 255
    else:
        rgb = np.array(im.convert('RGB'))
        h, w = rgb.shape[:2]
        if max(h, w) > 1600:
            s = 1600.0 / max(h, w); rgb = cv2.resize(rgb, (int(w * s), int(h * s)), interpolation=cv2.INTER_AREA); h, w = rgb.shape[:2]
        border = np.concatenate([rgb[0], rgb[-1], rgb[:, 0], rgb[:, -1]]).astype(np.float32)
        bg = np.median(border, axis=0)
        diff = np.abs(rgb.astype(np.float32) - bg).max(axis=2)
        cand = (diff <= 28).astype(np.uint8)  # 배경색과 비슷한 곳
        # 가장자리와 이어진 배경만 지운다(물체 안의 흰 부분은 남김)
        flood = np.zeros((h + 2, w + 2), np.uint8); bgmask = np.zeros((h, w), np.uint8)
        ccount, lab = cv2.connectedComponents(cand)
        edge_labels = set(np.unique(np.concatenate([lab[0], lab[-1], lab[:, 0], lab[:, -1]]))) - {0}
        for l in edge_labels:
            bgmask[lab == l] = 1
        mask = ((1 - bgmask) * 255).astype(np.uint8)
        mask = cv2.morphologyEx(mask, cv2.MORPH_OPEN, np.ones((3, 3), np.uint8))
        n, lab2, stats, _ = cv2.connectedComponentsWithStats(mask)
        if n > 1:
            big = 1 + int(np.argmax(stats[1:, cv2.CC_STAT_AREA])); mask = ((lab2 == big) * 255).astype(np.uint8)
        if mask.mean() < 255 * 0.02 or mask.mean() > 255 * 0.97:
            raise RuntimeError('사진에서 물체와 배경을 가르지 못했어요. 배경이 단순한 사진이나 배경이 투명한 그림을 써 주세요.')
    ys, xs = np.where(mask > 127)
    if len(xs) < 50:
        raise RuntimeError('사진에서 물체를 찾지 못했어요.')
    x0, x1, y0, y1 = xs.min(), xs.max() + 1, ys.min(), ys.max() + 1
    side = int(max(x1 - x0, y1 - y0) * (1 + 2 * pad)); cx, cy = (x0 + x1) // 2, (y0 + y1) // 2
    canvas = np.full((side, side, 3), 255, np.uint8); cm = np.zeros((side, side), np.uint8)
    ox, oy = cx - side // 2, cy - side // 2
    H, W = mask.shape
    sx0, sy0 = max(0, ox), max(0, oy); sx1, sy1 = min(W, ox + side), min(H, oy + side)
    m = mask[sy0:sy1, sx0:sx1] > 127
    sub = canvas[sy0 - oy:sy1 - oy, sx0 - ox:sx1 - ox]; sub[m] = rgb[sy0:sy1, sx0:sx1][m]
    cm[sy0 - oy:sy1 - oy, sx0 - ox:sx1 - ox] = mask[sy0:sy1, sx0:sx1]
    out = cv2.resize(canvas, (512, 512), interpolation=cv2.INTER_AREA); outm = cv2.resize(cm, (512, 512), interpolation=cv2.INTER_AREA)
    return Image.fromarray(out), outm


def orient(verts, faces, mask, prefer=None):
    """24가지 보는 방향 중 메시를 사진 모양과 가장 비슷하게 보이는 방향을 고른다. 반환: (view, up) 단위벡터."""
    import numpy as np, cv2, trimesh
    mesh = trimesh.Trimesh(verts, faces, process=False)
    P = mesh.sample(60000)
    G = 96
    ys, xs = np.where(mask > 127); x0, x1, y0, y1 = xs.min(), xs.max() + 1, ys.min(), ys.max() + 1
    ph, pw = y1 - y0, x1 - x0; sc = (G * 0.9) / max(ph, pw)
    tgt = np.zeros((G, G), np.uint8)
    t = cv2.resize(mask[y0:y1, x0:x1], (max(1, int(pw * sc)), max(1, int(ph * sc))), interpolation=cv2.INTER_AREA)
    oy, ox = (G - t.shape[0]) // 2, (G - t.shape[1]) // 2; tgt[oy:oy + t.shape[0], ox:ox + t.shape[1]] = (t > 127)
    axes = [np.array(v, float) for v in [(1, 0, 0), (-1, 0, 0), (0, 1, 0), (0, -1, 0), (0, 0, 1), (0, 0, -1)]]
    best = None; scores = []
    for v in axes:
        for w in axes:
            if abs(float(v @ w)) > 0.5: continue
            r = np.cross(w, v)
            px = P @ r; py = -(P @ w)
            sx, sy = px.max() - px.min(), py.max() - py.min(); s2 = (G * 0.9) / max(sx, sy, 1e-6)
            gx = ((px - (px.max() + px.min()) / 2) * s2 + G / 2).astype(int).clip(0, G - 1); gy = ((py - (py.max() + py.min()) / 2) * s2 + G / 2).astype(int).clip(0, G - 1)
            sil = np.zeros((G, G), np.uint8); sil[gy, gx] = 1; sil = cv2.dilate(sil, np.ones((3, 3), np.uint8)); sil = cv2.morphologyEx(sil, cv2.MORPH_CLOSE, np.ones((5, 5), np.uint8))
            inter = int((sil & tgt).sum()); uni = int((sil | tgt).sum()); iou = inter / max(1, uni)
            scores.append((iou, tuple(v), tuple(w)))
    scores.sort(key=lambda x: -x[0])
    top = scores[0]
    if prefer is not None:  # 거의 비슷하면(앞/뒤가 대칭) 모델이 보통 앞으로 삼는 방향을 쓴다
        for s in scores[:6]:
            if s[0] >= top[0] - 0.015 and tuple(s[1]) == tuple(prefer[0]) and tuple(s[2]) == tuple(prefer[1]):
                top = s; break
    return np.array(top[1]), np.array(top[2]), top[0]


def trim_base(verts, faces, up):
    """모델이 스스로 만들어 붙이는 받침 판(바닥 원판)을 찾아 잘라낸다. 물체 바닥보다 훨씬 넓고 얇은 덩어리만 대상."""
    import numpy as np
    up = np.asarray(up, np.float64); up /= np.linalg.norm(up)
    h = verts @ up; h0, h1 = float(h.min()), float(h.max()); H = h1 - h0
    if H <= 0: return verts, faces, 0.0
    perp = verts - np.outer(h, up); hi = h > h0 + 0.3 * H
    c = perp[hi].mean(axis=0) if hi.any() else perp.mean(axis=0)
    r = np.linalg.norm(perp - c, axis=1); NB = 40
    b = np.minimum(((h - h0) / H * NB).astype(int), NB - 1)
    cnt = np.array([(b == i).sum() for i in range(NB)], float)
    cut = -1
    for k in range(0, 5):
        ref = float(np.median(cnt[k + 3:k + 10])) if k + 10 <= NB else 0.0
        if ref > 0 and cnt[k] > 3.0 * ref: cut = k  # 바닥에 납작하게 점이 몰린 층 = 받침 판의 윗면
    if cut < 0: return verts, faces, 0.0
    hc = h0 + min(cut + 3, 8) / NB * H  # 받침 위에 남는 얇은 부스러기까지 조금 더 올려서 자른다
    keep = (h[faces] >= hc).all(axis=1)
    if keep.sum() < 0.5 * len(faces): return verts, faces, 0.0
    f = faces[keep]; used = np.unique(f); remap = -np.ones(len(verts), int); remap[used] = np.arange(len(used))
    v3, f3 = verts[used], remap[f]
    try:  # 길게 늘어난 가시 모양 면 제거
        tri = v3[f3]; el = np.stack([np.linalg.norm(tri[:, 0] - tri[:, 1], axis=1), np.linalg.norm(tri[:, 1] - tri[:, 2], axis=1), np.linalg.norm(tri[:, 2] - tri[:, 0], axis=1)], axis=1).max(axis=1)
        ok = el < 14.0 * float(np.median(el))
        if ok.sum() > 0.97 * len(f3): f3 = f3[ok]; u2 = np.unique(f3); rm = -np.ones(len(v3), int); rm[u2] = np.arange(len(u2)); v3, f3 = v3[u2], rm[f3]
    except Exception:
        pass
    try:  # 잘린 뒤 떨어져 나간 작은 조각은 지운다
        import trimesh
        parts = trimesh.Trimesh(v3, f3, process=False).split(only_watertight=False)
        if len(parts) > 1:
            big = max(len(p.faces) for p in parts); sel = [p for p in parts if len(p.faces) >= 0.08 * big]
            m = trimesh.util.concatenate(sel); v3, f3 = np.asarray(m.vertices), np.asarray(m.faces)
    except Exception:
        pass
    return v3, f3, round((hc - h0) / H, 3)


def colorize(verts, faces, image, mask, view, up):
    import numpy as np, cv2, trimesh
    from scipy.spatial import cKDTree
    mesh = trimesh.Trimesh(verts, faces, process=False)
    N = mesh.vertex_normals
    r = np.cross(up, view)
    px = verts @ r; py = -(verts @ up); depth = verts @ view
    ys, xs = np.where(mask > 127); x0, x1, y0, y1 = xs.min(), xs.max() + 1, ys.min(), ys.max() + 1
    sx, sy = px.max() - px.min(), py.max() - py.min(); s = min((x1 - x0) / max(sx, 1e-6), (y1 - y0) / max(sy, 1e-6))
    u = (px - (px.max() + px.min()) / 2) * s + (x0 + x1) / 2; v = (py - (py.max() + py.min()) / 2) * s + (y0 + y1) / 2
    img = np.array(image); H, W = img.shape[:2]
    ui = np.clip(np.round(u).astype(int), 0, W - 1); vi = np.clip(np.round(v).astype(int), 0, H - 1)
    # 앞쪽에 보이는 점(방향이 카메라 쪽 + 깊이 가림 검사)
    facing = N @ view
    G = 256; gx = np.clip(((px - px.min()) / max(sx, 1e-6) * (G - 1)).astype(int), 0, G - 1); gy = np.clip(((py - py.min()) / max(sy, 1e-6) * (G - 1)).astype(int), 0, G - 1)
    zb = np.full((G, G), -1e9, np.float32); np.maximum.at(zb, (gy, gx), depth.astype(np.float32))
    span = depth.max() - depth.min()
    vis = (facing > 0.5) & (depth >= zb[gy, gx] - 0.04 * span)  # 비스듬한 곳은 사진이 늘어나 얼룩지므로 정면에 가까운 점만 쓴다
    col = img[vi, ui].astype(np.float32)
    # 마스크 밖 가장자리 색(흰 배경)이 묻지 않도록 가장자리에 가까운 점은 안 본 것으로 친다
    inner = cv2.erode((mask > 127).astype(np.uint8), np.ones((5, 5), np.uint8))
    vis &= inner[vi, ui] > 0
    out = col.copy()
    if vis.sum() > 20:
        # 안 보이는 곳(뒤, 옆): 같은 높이 근처의 보이는 색들의 중앙값으로 칠한다. 사진에서 비스듬히 늘어난 가장자리 색이 번지지 않는다.
        lat = np.stack([px, depth], axis=1); hh = -py
        feat = np.stack([hh * 1.0, lat[:, 0] * 0.3, lat[:, 1] * 0.1], axis=1)
        tree = cKDTree(feat[vis]); hid = np.where(~vis)[0]
        if len(hid):
            k = min(240, int(vis.sum())); d, idx = tree.query(feat[hid], k=k)
            out[hid] = np.median(col[vis][idx], axis=1) * 0.94
        # 보이는 곳 중 경계(facing 0.5~0.25)는 서서히 섞는다: 아래 이웃 평균이 처리
    # 앞면과 뒷면이 만나는 경계가 튀지 않게, 모서리를 따라 이웃끼리 한두 번 섞는다
    nb = mesh.vertex_neighbors
    for _ in range(4):
        new = out.copy()
        for i in range(len(out)):
            n = nb[i]
            if len(n): new[i] = 0.5 * out[i] + 0.5 * out[n].mean(axis=0)
        out = new
    rgba = np.concatenate([np.clip(out, 0, 255), np.full((len(out), 1), 255.0)], axis=1).astype(np.uint8)
    return rgba, float(vis.mean())


def preview(verts, faces, rgba, out_png, size=768, yaw_deg=32):
    """간단한 소프트웨어 그리기(멀리 있는 면부터 칠하기)로 비스듬한 앞모습 그림 한 장을 만든다. verts 는 위쪽 +Y, 앞쪽 +Z."""
    import numpy as np, cv2
    yaw, pitch = np.radians(yaw_deg), np.radians(14)
    cy, sy, cp, sp = np.cos(yaw), np.sin(yaw), np.cos(pitch), np.sin(pitch)
    Ry = np.array([[cy, 0, sy], [0, 1, 0], [-sy, 0, cy]]); Rx = np.array([[1, 0, 0], [0, cp, -sp], [0, sp, cp]])
    V = (verts @ Ry.T) @ Rx.T
    ext = max(V[:, 0].max() - V[:, 0].min(), V[:, 1].max() - V[:, 1].min()); s = size * 0.8 / max(ext, 1e-6)
    cx, cyy = (V[:, 0].max() + V[:, 0].min()) / 2, (V[:, 1].max() + V[:, 1].min()) / 2
    X = (V[:, 0] - cx) * s + size / 2; Y = size / 2 - (V[:, 1] - cyy) * s
    tri = faces; p0, p1, p2 = V[tri[:, 0]], V[tri[:, 1]], V[tri[:, 2]]
    nrm = np.cross(p1 - p0, p2 - p0); nl = np.linalg.norm(nrm, axis=1, keepdims=True) + 1e-9; nrm = nrm / nl
    facing = nrm[:, 2]; dep = (p0[:, 2] + p1[:, 2] + p2[:, 2]) / 3
    light = np.array([0.4, 0.7, 0.6]); light /= np.linalg.norm(light)
    lam = np.abs(nrm @ light) * 0.65 + 0.4
    base = (rgba[tri[:, 0], :3].astype(np.float32) + rgba[tri[:, 1], :3] + rgba[tri[:, 2], :3]) / 3 if rgba is not None else np.full((len(tri), 3), 190, np.float32)
    col = np.clip(base * lam[:, None], 0, 255)
    img = np.full((size, size, 3), (245, 240, 237), np.uint8)  # BGR
    order = np.argsort(dep)  # 멀리(z 작은) -> 가까이
    for i in order:
        if facing[i] < -0.0 and False: continue
        pts = np.array([[X[tri[i, 0]], Y[tri[i, 0]]], [X[tri[i, 1]], Y[tri[i, 1]]], [X[tri[i, 2]], Y[tri[i, 2]]]], np.int32)
        c = col[i]; cv2.fillConvexPoly(img, pts, (int(c[2]), int(c[1]), int(c[0])), lineType=cv2.LINE_AA)
    cv2.imwrite(out_png, img)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--image', required=True); ap.add_argument('--out', required=True)
    ap.add_argument('--steps', type=int, default=40); ap.add_argument('--guidance', type=float, default=7.0)
    ap.add_argument('--faces', type=int, default=60000); ap.add_argument('--seed', type=int, default=42)
    ap.add_argument('--tex', type=int, default=2048); ap.add_argument('--octree', default='7,8'); ap.add_argument('--seeds', type=int, default=1); ap.add_argument('--no-color', action='store_true'); ap.add_argument('--png', default='')
    a = ap.parse_args()
    t0 = time.time(); T = {}
    try:
        import numpy as np, torch, trimesh
        if not torch.cuda.is_available(): fail('그래픽 카드(CUDA)를 쓸 수 없어요')
        say(3, '사진에서 물체를 가르는 중')
        pil, mask = prepare(a.image)
        say(8, '3D 모델 부품을 불러오는 중')
        sys.path.insert(0, SRC)
        dm = types.ModuleType('diso'); dm.DiffDMC = type('DiffDMC', (), {}); sys.modules['diso'] = dm  # 컴파일이 필요한 부품은 안 쓴다(use_flash_decoder=False)
        from triposg.pipelines.pipeline_triposg import TripoSGPipeline
        pipe = TripoSGPipeline.from_pretrained(MODEL, torch_dtype=torch.float16).to('cuda', torch.float16)
        try: pipe.set_progress_bar_config(disable=True)
        except Exception: pass
        n_steps = a.steps; cnt = {'i': 0}; orig = pipe.scheduler.step
        def step(*args, **kw):
            cnt['i'] += 1; say(15 + int(60 * cnt['i'] / max(1, n_steps)), '모양을 만드는 중 (%d/%d)' % (cnt['i'], n_steps)); return orig(*args, **kw)
        pipe.scheduler.step = step
        T['load'] = round(time.time() - t0, 1); tg = time.time(); say(14, '모양을 만드는 중')
        od, oh = [int(x) for x in a.octree.split(',')]
        best = None
        for si in range(max(1, a.seeds)):
            cnt['i'] = 0; n_steps = a.steps
            with torch.no_grad():
                out = pipe(image=pil, generator=torch.Generator(device='cuda').manual_seed(a.seed + si * 7), num_inference_steps=n_steps, guidance_scale=a.guidance, use_flash_decoder=False, dense_octree_depth=od, hierarchical_octree_depth=oh).samples[0]
            verts = np.asarray(out[0], np.float32); faces = np.ascontiguousarray(out[1])
            if verts is None or len(verts) == 0: continue
            mesh = trimesh.Trimesh(verts, faces, process=True)
            if a.faces > 0 and len(mesh.faces) > a.faces:
                try:
                    import fast_simplification
                    v2, f2 = fast_simplification.simplify(mesh.vertices.astype(np.float32), mesh.faces.astype(np.int32), target_reduction=1 - a.faces / len(mesh.faces)); mesh = trimesh.Trimesh(v2, f2, process=True)
                except Exception as e:
                    print('WARN 면 줄이기 건너뜀: %s' % e, flush=True)
            try:  # 모델이 뽑은 면의 잔 노이즈(거친 털 같은 자국)를 펴서 매끈하게. 부피가 줄지 않는 방식(Taubin)
                import trimesh.smoothing as _sm
                _sm.filter_taubin(mesh, lamb=0.5, nu=-0.53, iterations=10)
            except Exception as e:
                print('WARN 표면 다듬기 건너뜀: %s' % e, flush=True)
            v_ = np.asarray(mesh.vertices, np.float32); f_ = np.asarray(mesh.faces)
            view_, up_, iou_ = orient(v_, f_, mask)
            print('SEED %d iou=%.3f' % (si, iou_), flush=True)
            if best is None or iou_ > best[4]: best = (v_, f_, view_, up_, iou_)
            if si + 1 < a.seeds: say(15 + int(60 * (si + 1) / a.seeds), '다른 후보도 만드는 중 (%d/%d)' % (si + 2, a.seeds))
        if best is None: fail('모양을 만들지 못했어요')
        verts, faces, view, up, iou = best
        T['gen'] = round(time.time() - tg, 1); del pipe; torch.cuda.empty_cache(); tp = time.time()
        say(78, '모델을 다듬는 중')
        info = {'view': [float(x) for x in view], 'up': [float(x) for x in up], 'iou': round(float(iou), 3)}
        try:
            verts, faces, cutfrac = trim_base(verts, faces, up); info['base_cut'] = cutfrac
        except Exception as e:
            print('WARN 받침 제거 건너뜀: %s' % e, flush=True)
        T['mesh'] = round(time.time() - tp, 1); tc = time.time(); say(84, '사진 색을 입히는 중')
        if a.no_color:
            rgba = None
        else:
            rgba, seen = colorize(verts, faces, pil, mask, view, up); info['seen'] = round(seen, 3)
        # 위쪽이 +Y, 앞쪽이 +Z 가 되도록 돌려서 저장(glTF 기준)
        right = np.cross(up, view); R = np.stack([right, up, view], axis=0)  # 새 좌표 = R @ 옛 좌표
        v2 = (verts @ R.T).astype(np.float32)
        SH = np.array([(v2[:, 0].max() + v2[:, 0].min()) / 2, v2[:, 1].min(), (v2[:, 2].max() + v2[:, 2].min()) / 2], np.float32)
        v2 -= SH
        SC = max(1e-6, float(v2[:, 1].max()))
        v2 /= SC  # 키를 1 로
        f2 = faces if np.linalg.det(R) > 0 else faces[:, ::-1]
        if a.png:
            try: preview(v2, np.asarray(f2), rgba, a.png)
            except Exception as e: print('WARN 미리보기 그림 실패: %s' % e, flush=True)
        lin = None if rgba is None else np.concatenate([(np.power(rgba[:, :3] / 255.0, 2.2) * 255).astype(np.uint8), rgba[:, 3:4]], axis=1)  # glTF 색은 선형 값
        os.makedirs(os.path.dirname(os.path.abspath(a.out)), exist_ok=True)
        done_tex = False
        if a.tex > 0 and rgba is not None:
            try:  # 펼친 표면 + 큰 그림(텍스처)으로 굽는다: 정면은 사진 그대로, 나머지는 점 색
                say(90, '표면을 펼쳐 색 그림을 만드는 중')
                from PIL import Image
                import tex_bake
                nv, nf, uv, texi = tex_bake.bake(verts.astype(np.float64), faces, rgba, pil, mask, view, up, size=a.tex, log=lambda s: print(s, flush=True))
                nv2 = ((nv.astype(np.float64) @ R.T) - SH) / SC
                nf2 = nf if np.linalg.det(R) > 0 else nf[:, ::-1]
                from trimesh.visual import TextureVisuals
                from trimesh.visual.material import PBRMaterial
                mat = PBRMaterial(baseColorTexture=Image.fromarray(texi), metallicFactor=0.0, roughnessFactor=0.9)
                trimesh.Trimesh(nv2.astype(np.float32), nf2, visual=TextureVisuals(uv=uv if np.linalg.det(R) > 0 else uv, material=mat), process=False).export(a.out)
                done_tex = True; info['tex'] = a.tex
            except Exception as e:
                import traceback; traceback.print_exc(); print('WARN 텍스처 굽기 실패, 점 색으로 저장: %s' % e, flush=True)
        if not done_tex:
            trimesh.Trimesh(v2, f2, vertex_colors=lin, process=False).export(a.out)
        say(100, '끝')
        print('RESULT ' + json.dumps({'glb': a.out, 'verts': int(len(v2)), 'faces': int(len(f2)), 'seconds': round(time.time() - t0, 1), 'phases': {**T, 'color': round(time.time() - tc, 1)}, **info}), flush=True)
    except RuntimeError as e:
        fail(str(e)[:200])
    except Exception as e:
        import traceback; traceback.print_exc(); fail((type(e).__name__ + ': ' + str(e))[:200])


if __name__ == '__main__':
    main()
