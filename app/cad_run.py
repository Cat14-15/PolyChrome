# -*- coding: utf-8 -*-
"""CadQuery 코드를 좁은 환경에서 실행해 부품 파일(STEP/STL/GLB)과 4방향 확인 그림을 만든다.
코드는 cq(CadQuery)와 math 만 쓸 수 있고 import/파일 접근은 막혀 있다. 결과는 변수 result(Workplane) 에 담는다. 단위는 mm.
사용: cad_run.py --code 코드.py --stem 출력경로(확장자 없이)
"""
import argparse, json, math, os, sys


def render(stl_path, png_path, dims, size=420):
    import numpy as np, trimesh, cv2
    m = trimesh.load(stl_path, force='mesh'); V = np.asarray(m.vertices, float); F = np.asarray(m.faces)
    ctr = (V.min(0) + V.max(0)) / 2; span = float((V.max(0) - V.min(0)).max()) or 1.0
    V = (V - ctr) / span
    tri = V[F]; nrm = np.cross(tri[:, 1] - tri[:, 0], tri[:, 2] - tri[:, 0]); nrm /= (np.linalg.norm(nrm, axis=1, keepdims=True) + 1e-12)
    def rot(ax, ay):
        cx, sx, cy, sy = math.cos(ax), math.sin(ax), math.cos(ay), math.sin(ay)
        Rx = np.array([[1, 0, 0], [0, cx, -sx], [0, sx, cx]]); Rz = np.array([[cy, -sy, 0], [sy, cy, 0], [0, 0, 1]]); return Rx @ Rz
    # CAD 는 Z 가 위. 보는 방향: 앞(Y 쪽에서), 오른쪽(X 쪽에서), 위, 비스듬히
    views = [('앞 (x 가로, z 세로)', rot(math.radians(-90), 0)), ('오른쪽 (y 가로, z 세로)', rot(math.radians(-90), math.radians(-90))), ('위 (x 가로, y 세로)', rot(0, 0)), ('비스듬히', rot(math.radians(-60), math.radians(-35)))]
    panels = []
    for name, R in views:
        P = V @ R.T; N = nrm @ R.T
        img = np.full((size, size, 3), 245, np.uint8); order = np.argsort(P[F].mean(axis=1)[:, 2])
        px = (P[:, 0] * 0.86 + 0.5) * size; py = size - (P[:, 1] * 0.86 + 0.5) * size
        for k in order:
            if N[k, 2] < -0.05 and name != '비스듬히' and False: continue
            idx = F[k]; pts = np.stack([px[idx], py[idx]], axis=1).astype(np.int32)
            lt = 0.45 + 0.55 * abs(float(N[k] @ np.array([0.35, 0.45, 0.82]) / 1.0)); lt = min(lt, 1.0)
            c = int(70 + 150 * lt); cv2.fillConvexPoly(img, pts, (c + 12, c + 4, c - 8))
        panels.append((name, img))
    out = np.hstack([p[1] for p in panels])
    from PIL import Image, ImageDraw, ImageFont
    im = Image.fromarray(out[:, :, ::-1].copy()); dr = ImageDraw.Draw(im)
    try: fnt = ImageFont.truetype('C:/Windows/Fonts/malgun.ttf', 14)
    except Exception: fnt = None
    for k, (name, _) in enumerate(panels): dr.text((k * size + 6, 4), name, fill=(40, 40, 40), font=fnt)
    dr.text((6, size - 20), '크기(mm) x=%.1f y=%.1f z=%.1f' % tuple(dims), fill=(20, 20, 20), font=fnt)
    im.save(png_path)


def main():
    ap = argparse.ArgumentParser(); ap.add_argument('--code', required=True); ap.add_argument('--stem', required=True)
    a = ap.parse_args()
    try:
        import cadquery as cq, numpy as np, trimesh
        code = open(a.code, encoding='utf-8').read()
        safe = {k: __builtins__[k] if isinstance(__builtins__, dict) else getattr(__builtins__, k) for k in ['abs', 'min', 'max', 'round', 'range', 'len', 'float', 'int', 'sum', 'enumerate', 'zip', 'list', 'tuple', 'dict', 'bool', 'pow', 'sorted', 'reversed', 'any', 'all']}
        def drill(body, axis, points, diameter):
            """body 를 axis('x'|'y'|'z') 방향으로 관통하는 지름 diameter 구멍을 points 위치에 뚫는다.
            points 는 구멍 축에 수직인 두 좌표: z 방향이면 (x,y), x 방향이면 (y,z), y 방향이면 (x,z)."""
            bb = body.val().BoundingBox(); L = max(bb.xlen, bb.ylen, bb.zlen) * 3 + 10; r = float(diameter) / 2.0
            pts = [(float(p[0]), float(p[1])) for p in points]
            lo, hi = ((bb.xmin, bb.xmax), (bb.ymin, bb.ymax)) if axis == 'z' else ((bb.ymin, bb.ymax), (bb.zmin, bb.zmax)) if axis == 'x' else ((bb.xmin, bb.xmax), (bb.zmin, bb.zmax))
            for k, (p0, p1) in enumerate(pts):
                if p0 - r < lo[0] - 1e-6 or p0 + r > lo[1] + 1e-6 or p1 - r < hi[0] - 1e-6 or p1 + r > hi[1] + 1e-6:
                    raise ValueError('구멍 %d 번 (%.1f, %.1f) 이 부품 가장자리를 벗어남(가장자리에 걸치거나 밖). 이 축에서 부품의 좌표 범위는 첫째 %.1f~%.1f, 둘째 %.1f~%.1f 이고 지름 %.1f 구멍은 가장자리에서 반지름만큼 안쪽에 있어야 함' % (k + 1, p0, p1, lo[0], lo[1], hi[0], hi[1], r * 2))
            for i in range(len(pts)):
                for j in range(i + 1, len(pts)):
                    if math.hypot(pts[i][0] - pts[j][0], pts[i][1] - pts[j][1]) < 2 * r - 1e-6: raise ValueError('구멍 %d 번과 %d 번이 겹침(간격이 지름보다 작음)' % (i + 1, j + 1))
            if axis == 'z': wp = cq.Workplane('XY', origin=(0, 0, bb.zmin - 1))
            elif axis == 'x': wp = cq.Workplane('YZ', origin=(bb.xmin - 1, 0, 0))
            elif axis == 'y': wp = cq.Workplane('XZ', origin=(0, bb.ymax + 1, 0))
            else: raise ValueError("axis 는 'x','y','z' 중 하나")
            span = (bb.zlen if axis == 'z' else bb.xlen if axis == 'x' else bb.ylen) + 2
            cyl = wp.pushPoints(pts).circle(r).extrude(span)
            return body.cut(cyl)
        env = {'__builtins__': safe, 'cq': cq, 'math': math, 'drill': drill}
        exec(compile(code, '<cad>', 'exec'), env)
        res = env.get('result')
        if res is None: raise ValueError('result 변수가 없어요')
        shp = res.val() if hasattr(res, 'val') else res
        if not shp.isValid(): raise ValueError('형상이 올바르지 않아요(겹침/틈)')
        bb = shp.BoundingBox(); dims = [bb.xlen, bb.ylen, bb.zlen]
        vol = float(shp.Volume())
        if vol <= 0: raise ValueError('부피가 0 이에요')
        nsol = len(res.solids().vals()) if hasattr(res, 'solids') else 1
        cyl = {}
        try:  # 원통면(구멍·모깎기·기둥)의 반지름별 개수: 구멍이 빠졌는지 확인하는 데 쓴다
            for f in shp.Faces():
                if f.geomType() == 'CYLINDER':
                    rad = round(float(f._geomAdaptor().Cylinder().Radius()), 2); cyl[str(rad)] = cyl.get(str(rad), 0) + 1
        except Exception:
            cyl = {}
        os.makedirs(os.path.dirname(os.path.abspath(a.stem)), exist_ok=True)
        step, stl, glb, png = a.stem + '.step', a.stem + '.stl', a.stem + '.glb', a.stem + '.png'
        cq.exporters.export(res, step); cq.exporters.export(res, stl, tolerance=0.05, angularTolerance=0.1)
        m = trimesh.load(stl, force='mesh')
        tri = np.asarray(m.triangles).reshape(-1, 3); fn = np.asarray(m.face_normals); vn = np.repeat(fn, 3, axis=0)
        # glTF 는 Y 가 위: CAD 의 Z 위를 Y 위로 돌린다
        R = np.array([[1, 0, 0], [0, 0, 1], [0, -1, 0]], float); P = tri @ R.T; vn = vn @ R.T
        col = np.tile(np.array([[150, 160, 175, 255]], np.uint8), (len(P), 1))
        trimesh.Trimesh(P, np.arange(len(P)).reshape(-1, 3), vertex_normals=vn, vertex_colors=col, process=False).export(glb)
        render(stl, png, dims)
        print('RESULT ' + json.dumps({'dims': [round(d, 2) for d in dims], 'volume': round(vol, 1), 'solids': nsol, 'cyl': cyl, 'faces': int(len(m.faces)), 'step': step, 'stl': stl, 'glb': glb, 'png': png}), flush=True)
    except Exception as e:
        import traceback; traceback.print_exc()
        print('ERROR %s: %s' % (type(e).__name__, str(e)[:400]), flush=True); sys.exit(1)


if __name__ == '__main__':
    main()
