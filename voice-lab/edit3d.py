# -*- coding: utf-8 -*-
"""사진으로 만든 3D(GLB, 점 색 포함)를 작게 고친다.
모델이 쓴 파이썬 조각을 아래 도구 함수만 쓸 수 있는 좁은 환경에서 실행한다.
좌표: x -0.5..0.5 (정면에서 봤을 때 왼쪽 -, 오른쪽 +), y 0(바닥)..1(꼭대기), z -0.5(뒤)..0.5(앞).
사용: edit3d.py --glb 입력.glb [--out 결과.glb --code 코드.py] --montage 그림.png [--png 미리보기.png]
"""
import argparse, json, os, sys, math

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)


def load(path):
    import numpy as np, trimesh
    m = trimesh.load(path, force='mesh', process=False)
    v = np.asarray(m.vertices, np.float64); f = np.asarray(m.faces, np.int64)
    kind = getattr(m.visual, 'kind', None)
    if kind == 'vertex': c = np.asarray(m.visual.vertex_colors, np.float64)[:, :4]
    elif kind == 'texture':  # 텍스처 모델: 점 위치의 색을 읽어 점 색으로 바꿔 고친다(고친 뒤에는 점 색 모델이 된다)
        try:
            cc = np.asarray(m.visual.to_color().vertex_colors, np.float64)[:, :4]; c = cc.copy(); c[:, :3] = np.power(cc[:, :3] / 255.0, 2.2) * 255
        except Exception:
            c = np.full((len(v), 4), 200.0)
    else: c = np.full((len(v), 4), 200.0)
    c[:, 3] = 255
    return v, f, c  # c: 저장된 값(선형)


def box_mask(v, b):
    import numpy as np
    x0, x1, y0, y1, z0, z1 = [float(t) for t in b]
    return (v[:, 0] >= x0) & (v[:, 0] <= x1) & (v[:, 1] >= y0) & (v[:, 1] <= y1) & (v[:, 2] >= z0) & (v[:, 2] <= z1)


def fill_loops(v, f, c, max_frac=0.35):
    """열린 가장자리(구멍) 둘레를 찾아 중심점을 하나 만들어 부채꼴로 메운다. 너무 큰 구멍(모델 크기의 35% 초과)은 그대로 둔다."""
    import numpy as np
    from collections import defaultdict
    e = np.vstack([f[:, [0, 1]], f[:, [1, 2]], f[:, [2, 0]]]); key = np.sort(e, axis=1)
    uniq, inv, cnt = np.unique(key, axis=0, return_inverse=True, return_counts=True)
    edges = e[cnt[inv] == 1]
    if len(edges) == 0: return v, f, c
    nxt = defaultdict(list)
    for a, b in edges: nxt[int(b)].append(int(a))  # 면 방향의 반대로 이으면 구멍 둘레가 된다
    seen = set(); loops = []
    for start in list(nxt.keys()):
        if start in seen: continue
        loop = [start]; seen.add(start); cur = start
        while True:
            cand = [x for x in nxt.get(cur, []) if x not in seen]
            if not cand: break
            cur = cand[0]; loop.append(cur); seen.add(cur)
        if len(loop) >= 3: loops.append(loop)
    size = float(np.ptp(v, axis=0).max()); nv, nf, nc = [v], [f], [c]; base = len(v); newf = []; newv = []; newc = []
    for lp in loops:
        pts = v[lp]
        if float(np.ptp(pts, axis=0).max()) > max_frac * size: continue
        ctr = pts.mean(axis=0); ci = base + len(newv); newv.append(ctr); newc.append(c[lp].mean(axis=0))
        for k in range(len(lp)): newf.append([lp[k], lp[(k + 1) % len(lp)], ci])
    if newf:
        v = np.vstack([v, np.array(newv)]); c = np.vstack([c, np.array(newc)]); f = np.vstack([f, np.array(newf, np.int64)])
    return v, f, c


def soft_weight(v, b, soft):
    """상자 안은 1, 상자 밖으로 soft 만큼 멀어지면 0 이 되게 부드럽게 줄어드는 가중치. 상자 가장자리에서 면이 갈라지거나 평평하게 잘리지 않는다."""
    import numpy as np
    x0, x1, y0, y1, z0, z1 = [float(t) for t in b]
    dx = np.maximum(np.maximum(x0 - v[:, 0], v[:, 0] - x1), 0); dy = np.maximum(np.maximum(y0 - v[:, 1], v[:, 1] - y1), 0); dz = np.maximum(np.maximum(z0 - v[:, 2], v[:, 2] - z1), 0)
    d = np.sqrt(dx * dx + dy * dy + dz * dz)
    w = np.clip(1 - d / max(soft, 1e-6), 0, 1); return w * w * (3 - 2 * w)


class Mesh:
    def __init__(self, v, f, c):
        self.v, self.f, self.c = v, f, c
        self.log = []

    def bbox(self):
        return {'x': [round(float(self.v[:, 0].min()), 3), round(float(self.v[:, 0].max()), 3)], 'y': [round(float(self.v[:, 1].min()), 3), round(float(self.v[:, 1].max()), 3)], 'z': [round(float(self.v[:, 2].min()), 3), round(float(self.v[:, 2].max()), 3)]}

    def count(self, b):
        return int(box_mask(self.v, b).sum())

    def delete(self, b):
        """상자 안에 점이 하나라도 있는 면을 지우고, 떨어진 작은 조각은 정리하고, 생긴 구멍은 메운다."""
        import numpy as np, trimesh
        inside = box_mask(self.v, b)
        keep = ~inside[self.f].any(axis=1)
        if keep.sum() < 0.3 * len(self.f):
            raise ValueError('모델의 70% 이상이 지워져서 취소했어요. 상자를 더 작게 잡아 주세요.')
        f = self.f[keep]; used = np.unique(f); remap = -np.ones(len(self.v), np.int64); remap[used] = np.arange(len(used))
        v, c, f = self.v[used], self.c[used], remap[f]
        m = trimesh.Trimesh(v, f, process=False)
        parts = m.split(only_watertight=False)
        if len(parts) > 1:
            big = max(len(p.faces) for p in parts); sel = [p for p in parts if len(p.faces) >= 0.08 * big]
            if len(sel) < len(parts):
                allv = np.asarray(m.vertices); alloc = {}
                keepf = np.zeros(len(m.faces), bool)
                # 큰 조각에 속한 면만 남긴다
                labels = trimesh.graph.connected_component_labels(m.face_adjacency, node_count=len(m.faces))
                counts = np.bincount(labels); good = np.where(counts >= 0.08 * counts.max())[0]
                keepf = np.isin(labels, good); f2 = np.asarray(m.faces)[keepf]
                used2 = np.unique(f2); remap2 = -np.ones(len(v), np.int64); remap2[used2] = np.arange(len(used2))
                v, c, f = v[used2], c[used2], remap2[f2]; m = trimesh.Trimesh(v, f, process=False)
        v, f, c = fill_loops(np.asarray(v, np.float64), np.asarray(f, np.int64), c)
        self.v, self.f, self.c = np.asarray(v, np.float64), np.asarray(f, np.int64), c
        self.log.append('delete')

    def scale(self, b, sx=1.0, sy=1.0, sz=1.0, soft=0.12, origin=None):
        """상자 안을 상자 중심 기준으로 키우거나 줄인다. 가장자리는 soft 만큼 부드럽게 이어진다."""
        import numpy as np
        x0, x1, y0, y1, z0, z1 = [float(t) for t in b]
        ctr = np.array([(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2]) if origin is None else np.array([float(t) for t in origin])
        w = soft_weight(self.v, b, soft)
        s = np.array([sx, sy, sz])
        newp = ctr + (self.v - ctr) * s
        self.v = self.v + (newp - self.v) * w[:, None]
        self.log.append('scale')

    def move(self, b, dx=0.0, dy=0.0, dz=0.0, soft=0.12):
        import numpy as np
        x0, x1, y0, y1, z0, z1 = [float(t) for t in b]
        w = soft_weight(self.v, b, soft)
        self.v = self.v + np.array([dx, dy, dz]) * w[:, None]
        self.log.append('move')

    def smooth(self, b=None, iters=5):
        import numpy as np, trimesh
        m = trimesh.Trimesh(self.v, self.f, process=False); nb = m.vertex_neighbors
        mask = np.ones(len(self.v), bool) if b is None else box_mask(self.v, b)
        v = self.v.copy()
        for _ in range(int(min(iters, 20))):
            nv = v.copy()
            for i in np.where(mask)[0]:
                if len(nb[i]): nv[i] = 0.5 * v[i] + 0.5 * v[nb[i]].mean(axis=0)
            v = nv
        self.v = v
        self.log.append('smooth')

    def paint(self, b, r, g, bl):
        """상자 안의 점 색을 (r,g,b: 0~255, 보이는 색) 로 바꾼다."""
        import numpy as np
        mk = box_mask(self.v, b)
        lin = (np.array([r, g, bl], float) / 255.0) ** 2.2 * 255
        self.c[mk, :3] = lin
        self.log.append('paint')


def srgb(c):
    import numpy as np
    out = c.copy(); out[:, :3] = np.power(np.clip(c[:, :3] / 255.0, 0, 1), 1 / 2.2) * 255
    return np.clip(out, 0, 255).astype(np.uint8)


def montage(M, out_png, size=360):
    """앞/옆/뒤/반대 옆 네 장을 같은 눈금으로 그린다(직각 투영). 눈금 숫자가 곧 도구에 쓰는 좌표다."""
    import numpy as np, cv2
    W, H = size, int(size * 0.92); UMIN, UMAX, YMIN, YMAX = -0.62, 0.62, -0.05, 1.05
    v, f, c = M.v, M.f, srgb(M.c)[:, :3].astype(np.float32)
    views = [('앞', lambda p: (p[:, 0], p[:, 2]), 'x', 1), ('x- 쪽 옆', lambda p: (-p[:, 2], p[:, 0]), 'z', -1), ('뒤', lambda p: (-p[:, 0], -p[:, 2]), 'x', -1), ('x+ 쪽 옆', lambda p: (p[:, 2], -p[:, 0]), 'z', 1)]
    panels = []
    tri = v[f]; nrm = np.cross(tri[:, 1] - tri[:, 0], tri[:, 2] - tri[:, 0]); nl = np.linalg.norm(nrm, axis=1, keepdims=True) + 1e-12; nrm = nrm / nl
    fc = c[f].mean(axis=1)
    for name, proj, ax, sgn in views:
        u, d = proj(v)
        img = np.full((H, W, 3), (247, 241, 237), np.uint8)
        px = ((u - UMIN) / (UMAX - UMIN) * W); py = H - (v[:, 1] - YMIN) / (YMAX - YMIN) * H
        order = np.argsort(d[f].mean(axis=1))  # 먼 면부터
        # 앞(카메라 쪽) 법선 방향 = 화면 방향 d 가 커지는 쪽
        for k in order:
            ids = f[k]; pts = np.stack([px[ids], py[ids]], axis=1).astype(np.int32)
            light = 0.55 + 0.45 * abs(float(nrm[k] @ np.array([0.0, 0.0, 1.0]))) if name == '앞' else 0.8
            col = np.clip(fc[k] * light, 0, 255)
            cv2.fillConvexPoly(img, pts, (int(col[2]), int(col[1]), int(col[0])))
        for t in np.arange(-0.6, 0.61, 0.1):  # 가로 눈금
            x = int((t - UMIN) / (UMAX - UMIN) * W); cv2.line(img, (x, 0), (x, H), (210, 205, 200), 1)
            lab = ('%.1f' % (t * sgn)) if abs(t) > 1e-9 else '0'
            cv2.putText(img, lab, (x - 9, H - 3), cv2.FONT_HERSHEY_SIMPLEX, 0.27, (90, 90, 90), 1, cv2.LINE_AA)
        for t in np.arange(0.0, 1.01, 0.1):  # 세로 눈금(키)
            y = int(H - (t - YMIN) / (YMAX - YMIN) * H); cv2.line(img, (0, y), (W, y), (210, 205, 200), 1)
            cv2.putText(img, '%.1f' % t, (2, y - 2), cv2.FONT_HERSHEY_SIMPLEX, 0.27, (90, 90, 90), 1, cv2.LINE_AA)
        cv2.putText(img, '%s  (가로=%s)' % (name, ax), (W // 3, 12), cv2.FONT_HERSHEY_SIMPLEX, 0.38, (40, 40, 40), 1, cv2.LINE_AA)
        panels.append(img)
    out = np.hstack(panels)
    from PIL import Image, ImageDraw, ImageFont
    im = Image.fromarray(out[:, :, ::-1])  # 한글 제목은 PIL 로 다시 그린다
    dr = ImageDraw.Draw(im)
    try: fnt = ImageFont.truetype('C:/Windows/Fonts/malgun.ttf', 14)
    except Exception: fnt = None
    for k, (name, _, ax, _) in enumerate(views):
        dr.rectangle([k * W + W // 3 - 2, 0, k * W + W - 2, 18], fill=(247, 241, 237))
        dr.text((k * W + W // 3, 1), '%s (가로=%s)' % (name, ax), fill=(40, 40, 40), font=fnt)
    im.save(out_png)


def main():
    ap = argparse.ArgumentParser(); ap.add_argument('--glb', required=True); ap.add_argument('--out', default=''); ap.add_argument('--code', default='')
    ap.add_argument('--montage', default=''); ap.add_argument('--png', default='')
    a = ap.parse_args()
    try:
        v, f, c = load(a.glb); M = Mesh(v, f, c)
        if a.code:
            code = open(a.code, encoding='utf-8').read()
            safe = {'abs': abs, 'min': min, 'max': max, 'round': round, 'range': range, 'len': len, 'float': float, 'int': int, 'sum': sum, 'sqrt': math.sqrt, 'pi': math.pi}
            env = {'__builtins__': {}, 'm': M, **safe, 'delete': M.delete, 'scale': M.scale, 'move': M.move, 'smooth': M.smooth, 'paint': M.paint, 'bbox': M.bbox, 'count': M.count}
            exec(compile(code, '<edit>', 'exec'), env)
            if not M.log: raise ValueError('아무 것도 바뀌지 않았어요')
            import trimesh, numpy as np
            m2 = trimesh.Trimesh(M.v, M.f, vertex_colors=np.clip(M.c, 0, 255).astype(np.uint8), process=False)
            os.makedirs(os.path.dirname(os.path.abspath(a.out)), exist_ok=True); m2.export(a.out)
        if a.png:
            import tripo_run as T, numpy as np
            T.preview(M.v.astype(np.float32), M.f, srgb(M.c), a.png)
        if a.montage: montage(M, a.montage)
        print('RESULT ' + json.dumps({'bbox': M.bbox(), 'ops': M.log, 'faces': int(len(M.f))}), flush=True)
    except Exception as e:
        import traceback; traceback.print_exc()
        print('ERROR %s: %s' % (type(e).__name__, str(e)[:300]), flush=True)
        sys.exit(1)


if __name__ == '__main__':
    main()
