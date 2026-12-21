// 12-13 .glb 돌려 보기: 외부 부품 없이 WebGL2 로 직접 그린다. 끌어서 돌리기, 휠로 확대/축소, 더블클릭으로 처음 시점, 자동 회전 켜기/끄기.
(function () {
  'use strict';
  const M = {
    id: () => new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]),
    mul(a, b) { const o = new Float32Array(16); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) { let s = 0; for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k]; o[c * 4 + r] = s; } return o; },
    persp(f, asp, n, fa) { const t = 1 / Math.tan(f / 2), o = new Float32Array(16); o[0] = t / asp; o[5] = t; o[10] = (fa + n) / (n - fa); o[11] = -1; o[14] = 2 * fa * n / (n - fa); return o; },
    look(e, c, u) { const z = norm(sub(e, c)), x = norm(cross(u, z)), y = cross(z, x); return new Float32Array([x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, -dot(x, e), -dot(y, e), -dot(z, e), 1]); },
    trs(t, q, s) { const [x, y, z, w] = q, o = M.id(); const x2 = x + x, y2 = y + y, z2 = z + z, xx = x * x2, xy = x * y2, xz = x * z2, yy = y * y2, yz = y * z2, zz = z * z2, wx = w * x2, wy = w * y2, wz = w * z2;
      o[0] = (1 - (yy + zz)) * s[0]; o[1] = (xy + wz) * s[0]; o[2] = (xz - wy) * s[0]; o[4] = (xy - wz) * s[1]; o[5] = (1 - (xx + zz)) * s[1]; o[6] = (yz + wx) * s[1]; o[8] = (xz + wy) * s[2]; o[9] = (yz - wx) * s[2]; o[10] = (1 - (xx + yy)) * s[2]; o[12] = t[0]; o[13] = t[1]; o[14] = t[2]; return o; },
  };
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const norm = (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
  const COMP = { 5120: Int8Array, 5121: Uint8Array, 5122: Int16Array, 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array };
  const NUM = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };

  function parse(buf) {
    const dv = new DataView(buf); if (dv.getUint32(0, true) !== 0x46546C67) throw new Error('glb 가 아님');
    let off = 12, json = null, bin = null;
    while (off < buf.byteLength) { const len = dv.getUint32(off, true), ty = dv.getUint32(off + 4, true); const data = buf.slice(off + 8, off + 8 + len); if (ty === 0x4E4F534A) json = JSON.parse(new TextDecoder().decode(data)); else if (ty === 0x004E4942) bin = data; off += 8 + len; }
    if (!json || !bin) throw new Error('glb 내용 없음'); return { json, bin };
  }
  function acc(g, i) {
    const a = g.json.accessors[i], bv = g.json.bufferViews[a.bufferView], n = NUM[a.type], T = COMP[a.componentType], es = T.BYTES_PER_ELEMENT * n, stride = bv.byteStride || es;
    const base = (bv.byteOffset || 0) + (a.byteOffset || 0); const out = new T(a.count * n);
    if (stride === es) return new T(g.bin.slice(base, base + a.count * es)); const dv = new DataView(g.bin);
    for (let k = 0; k < a.count; k++) for (let c = 0; c < n; c++) { const p = base + k * stride + c * T.BYTES_PER_ELEMENT; out[k * n + c] = T === Float32Array ? dv.getFloat32(p, true) : T === Uint16Array ? dv.getUint16(p, true) : T === Uint32Array ? dv.getUint32(p, true) : dv.getUint8(p); }
    return out;
  }

  function create(host, bytes) {
    const g = parse(bytes); const j = g.json; const wrap = document.createElement('div'); wrap.className = 'glb-wrap';
    const cv = document.createElement('canvas'); cv.className = 'glb-cv'; cv.width = 720; cv.height = 540; cv.tabIndex = 0; cv.setAttribute('aria-label', '3D 모델: 끌어서 돌리기, 휠로 확대·축소');
    const hint = document.createElement('div'); hint.className = 'glb-hint'; hint.textContent = '끌어서 돌리기 · 휠로 확대/축소 · 더블클릭: 처음 시점';
    wrap.append(cv, hint); host.appendChild(wrap); setTimeout(() => { hint.style.opacity = '0'; }, 4500);
    const gl = cv.getContext('webgl2', { antialias: true, preserveDrawingBuffer: true }); if (!gl) { wrap.remove(); throw new Error('이 컴퓨터에서 3D 보기를 쓸 수 없어요'); }
    const vs = '#version 300 es\nin vec3 p; in vec3 n; in vec4 c; in vec2 uv; out vec4 vc; out vec2 vuv; out vec3 wp; uniform mat4 mvp; uniform mat4 mdl; out vec3 vn; void main(){ vn = mat3(mdl) * n; vc = c; vuv = uv; wp = (mdl * vec4(p,1.0)).xyz; gl_Position = mvp * vec4(p,1.0); }';
    const fs = '#version 300 es\nprecision highp float; in vec3 vn; in vec3 wp; uniform sampler2D ntex; uniform float useN; in vec4 vc; in vec2 vuv; uniform vec4 col; uniform vec3 ld; uniform sampler2D tex; uniform float useTex; out vec4 o; void main(){ vec3 N = normalize(vn); if(!gl_FrontFacing) N = -N; if(useN > 0.5){ vec3 q1 = dFdx(wp), q2 = dFdy(wp); vec2 s1 = dFdx(vuv), s2 = dFdy(vuv); vec3 c2 = cross(q2, N), c1 = cross(N, q1); vec3 T = c2 * s1.x + c1 * s2.x, B = c2 * s1.y + c1 * s2.y; float m2 = max(dot(T,T), dot(B,B)); if(m2 > 0.0){ float iv = inversesqrt(m2); vec3 t = texture(ntex, vuv).xyz * 2.0 - 1.0; N = normalize(T * iv * t.x - B * iv * t.y + N * t.z); } } float d = max(dot(N, ld), 0.0); float h = 0.5 + 0.5 * N.y; vec3 base = useTex > 0.5 ? pow(texture(tex, vuv).rgb, vec3(2.2)) : vc.rgb; vec3 c = col.rgb * base * (0.35 + 0.25 * h + 0.75 * d); o = vec4(pow(c, vec3(1.0 / 2.2)), 1.0); }';
    const sh = (t, s) => { const o = gl.createShader(t); gl.shaderSource(o, s); gl.compileShader(o); if (!gl.getShaderParameter(o, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(o)); return o; };
    const pr = gl.createProgram(); gl.attachShader(pr, sh(gl.VERTEX_SHADER, vs)); gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, fs)); gl.linkProgram(pr); gl.useProgram(pr);
    const loc = { p: gl.getAttribLocation(pr, 'p'), n: gl.getAttribLocation(pr, 'n'), c: gl.getAttribLocation(pr, 'c'), uv: gl.getAttribLocation(pr, 'uv'), useTex: gl.getUniformLocation(pr, 'useTex'), tex: gl.getUniformLocation(pr, 'tex'), ntex: gl.getUniformLocation(pr, 'ntex'), useN: gl.getUniformLocation(pr, 'useN'), mvp: gl.getUniformLocation(pr, 'mvp'), mdl: gl.getUniformLocation(pr, 'mdl'), col: gl.getUniformLocation(pr, 'col'), ld: gl.getUniformLocation(pr, 'ld') };
    const draws = []; let mn = [1e9, 1e9, 1e9], mx = [-1e9, -1e9, -1e9];
    const visit = (ni, parent) => {
      const nd = j.nodes[ni]; const m = nd.matrix ? new Float32Array(nd.matrix) : M.trs(nd.translation || [0, 0, 0], nd.rotation || [0, 0, 0, 1], nd.scale || [1, 1, 1]); const w = M.mul(parent, m);
      if (nd.mesh != null) for (const pm of j.meshes[nd.mesh].primitives) {
        if (pm.mode != null && pm.mode !== 4) continue; const pos = acc(g, pm.attributes.POSITION); const idx = pm.indices != null ? acc(g, pm.indices) : null; let nor = pm.attributes.NORMAL != null ? acc(g, pm.attributes.NORMAL) : null;
        if (!nor) { // 법선이 없는 파일(사진에서 만든 3D 등): 면의 방향으로 부드러운 법선을 직접 계산한다
          nor = new Float32Array(pos.length); const nt = idx ? idx.length / 3 : pos.length / 9;
          for (let t = 0; t < nt; t++) { const i0 = idx ? idx[t * 3] : t * 3, i1 = idx ? idx[t * 3 + 1] : t * 3 + 1, i2 = idx ? idx[t * 3 + 2] : t * 3 + 2;
            const ax = pos[i1 * 3] - pos[i0 * 3], ay = pos[i1 * 3 + 1] - pos[i0 * 3 + 1], az = pos[i1 * 3 + 2] - pos[i0 * 3 + 2], bx = pos[i2 * 3] - pos[i0 * 3], by = pos[i2 * 3 + 1] - pos[i0 * 3 + 1], bz = pos[i2 * 3 + 2] - pos[i0 * 3 + 2];
            const nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx;
            for (const i of [i0, i1, i2]) { nor[i * 3] += nx; nor[i * 3 + 1] += ny; nor[i * 3 + 2] += nz; } }
          for (let i = 0; i < nor.length; i += 3) { const l = Math.hypot(nor[i], nor[i + 1], nor[i + 2]) || 1; nor[i] /= l; nor[i + 1] /= l; nor[i + 2] /= l; } }
        const vao = gl.createVertexArray(); gl.bindVertexArray(vao); const pb = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, pb); gl.bufferData(gl.ARRAY_BUFFER, pos, gl.STATIC_DRAW); gl.enableVertexAttribArray(loc.p); gl.vertexAttribPointer(loc.p, 3, gl.FLOAT, false, 0, 0);
        const nb = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, nb); gl.bufferData(gl.ARRAY_BUFFER, nor || new Float32Array(pos.length), gl.STATIC_DRAW); gl.enableVertexAttribArray(loc.n); gl.vertexAttribPointer(loc.n, 3, gl.FLOAT, false, 0, 0);
        if (pm.attributes.COLOR_0 != null) { // 꼭짓점 색(사진에서 만든 3D 모델): 정수로 저장된 값은 0~1 로 바꿔 올린다
          const ca = j.accessors[pm.attributes.COLOR_0]; let cd = acc(g, pm.attributes.COLOR_0); const nc = ca.type === 'VEC3' ? 3 : 4; const f = new Float32Array((cd.length / nc) * 4);
          const dv = cd instanceof Uint8Array ? 255 : cd instanceof Uint16Array ? 65535 : 1;
          for (let q = 0, o2 = 0; q < cd.length; q += nc, o2 += 4) { f[o2] = cd[q] / dv; f[o2 + 1] = cd[q + 1] / dv; f[o2 + 2] = cd[q + 2] / dv; f[o2 + 3] = nc === 4 ? cd[q + 3] / dv : 1; }
          const cb = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, cb); gl.bufferData(gl.ARRAY_BUFFER, f, gl.STATIC_DRAW); gl.enableVertexAttribArray(loc.c); gl.vertexAttribPointer(loc.c, 4, gl.FLOAT, false, 0, 0);
        } else { gl.disableVertexAttribArray(loc.c); gl.vertexAttrib4f(loc.c, 1, 1, 1, 1); }
        let ib = null, cnt = pos.length / 3, it = gl.UNSIGNED_INT; if (idx) { ib = gl.createBuffer(); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib); const i32 = idx instanceof Uint32Array || idx instanceof Uint16Array ? idx : new Uint32Array(idx); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, i32, gl.STATIC_DRAW); cnt = idx.length; it = i32 instanceof Uint16Array ? gl.UNSIGNED_SHORT : gl.UNSIGNED_INT; }
        const mat = pm.material != null ? j.materials[pm.material] : null; const bc = (mat && mat.pbrMetallicRoughness && mat.pbrMetallicRoughness.baseColorFactor) || (mat && mat.pbrMetallicRoughness && mat.pbrMetallicRoughness.baseColorTexture ? [1, 1, 1, 1] : [0.8, 0.8, 0.8, 1]);
        const dr = { vao, cnt, idx: !!idx, it, w, col: pm.attributes.COLOR_0 != null && !mat ? [1, 1, 1, 1] : bc, useTex: 0, tex: null, useN: 0, ntex: null };
        try { // 펼친 표면 + 큰 그림(텍스처)이 있으면 그 그림으로 칠한다
          const bt = mat && mat.pbrMetallicRoughness && mat.pbrMetallicRoughness.baseColorTexture; const uvi = pm.attributes.TEXCOORD_0;
          if (bt && uvi != null && j.textures && j.textures[bt.index]) {
            gl.bindVertexArray(vao); const ub = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, ub); gl.bufferData(gl.ARRAY_BUFFER, acc(g, uvi), gl.STATIC_DRAW); gl.enableVertexAttribArray(loc.uv); gl.vertexAttribPointer(loc.uv, 2, gl.FLOAT, false, 0, 0);
            const load = (ti, cb) => { const tx = j.textures[ti], si = tx.source != null ? tx.source : tx.extensions && tx.extensions.EXT_texture_webp ? tx.extensions.EXT_texture_webp.source : null; if (si == null) return; const im = j.images[si], bv = j.bufferViews[im.bufferView], bytes = new Uint8Array(g.bin, bv.byteOffset || 0, bv.byteLength);
              createImageBitmap(new Blob([bytes], { type: im.mimeType || 'image/png' }), { imageOrientation: 'none', colorSpaceConversion: 'none' }).then((bm) => { const t = gl.createTexture(); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, t); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, bm); gl.generateMipmap(gl.TEXTURE_2D); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE); cb(t); }).catch(() => {}); };
            load(bt.index, (t) => { dr.tex = t; dr.useTex = 1; }); if (mat.normalTexture) load(mat.normalTexture.index, (t) => { dr.ntex = t; dr.useN = 1; });
          }
        } catch (e) { /* 텍스처를 못 읽으면 점 색/기본 색으로 */ }
        draws.push(dr);
        for (let k = 0; k < pos.length; k += 3) for (let c = 0; c < 3; c++) { const v = w[c] * pos[k] + w[4 + c] * pos[k + 1] + w[8 + c] * pos[k + 2] + w[12 + c]; if (v < mn[c]) mn[c] = v; if (v > mx[c]) mx[c] = v; }
      }
      for (const c of nd.children || []) visit(c, w);
    };
    const sc = j.scenes[j.scene || 0]; for (const r of sc.nodes) visit(r, M.id());
    if (!draws.length) { wrap.remove(); throw new Error('그릴 모양이 없어요'); }
    const ctr = [(mn[0] + mx[0]) / 2, (mn[1] + mx[1]) / 2, (mn[2] + mx[2]) / 2]; const rad = Math.max(Math.hypot(mx[0] - mn[0], mx[1] - mn[1], mx[2] - mn[2]) / 2, 0.01);
    const home = { yaw: 0.35, pitch: 0.18, dist: rad * 2.6 }; let yaw = home.yaw, pitch = home.pitch, dist = home.dist, spin = true, drag = null, alive = true;
    cv.addEventListener('dblclick', () => { yaw = home.yaw; pitch = home.pitch; dist = home.dist; });
    cv.addEventListener('pointerdown', (e) => { drag = { x: e.clientX, y: e.clientY }; cv.setPointerCapture(e.pointerId); spin = false; hint.style.opacity = '0'; });
    cv.addEventListener('pointermove', (e) => { if (!drag) return; yaw -= (e.clientX - drag.x) * 0.01; pitch = Math.max(-1.45, Math.min(1.45, pitch + (e.clientY - drag.y) * 0.01)); drag = { x: e.clientX, y: e.clientY }; });
    cv.addEventListener('pointerup', () => { drag = null; }); cv.addEventListener('pointercancel', () => { drag = null; });
    cv.addEventListener('wheel', (e) => { e.preventDefault(); dist = Math.max(rad * 0.6, Math.min(rad * 8, dist * Math.exp(e.deltaY * 0.0012))); }, { passive: false });
    gl.enable(gl.DEPTH_TEST); const bgc = getComputedStyle(document.documentElement).getPropertyValue('--bg') || '#eee';
    const frame = () => {
      if (!alive || !cv.isConnected) { alive = false; return; } requestAnimationFrame(frame); if (spin) yaw += 0.008;
      gl.viewport(0, 0, cv.width, cv.height); gl.clearColor(0.93, 0.94, 0.96, 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      const eye = [ctr[0] + dist * Math.cos(pitch) * Math.sin(yaw), ctr[1] + dist * Math.sin(pitch), ctr[2] + dist * Math.cos(pitch) * Math.cos(yaw)];
      const vp = M.mul(M.persp(0.8, cv.width / cv.height, Math.max(dist * 0.02, 0.01), dist * 20), M.look(eye, ctr, [0, 1, 0]));
      gl.uniform3f(loc.ld, ...norm([0.5, 0.9, 0.6]));
      for (const d of draws) { gl.uniformMatrix4fv(loc.mvp, false, M.mul(vp, d.w)); gl.uniformMatrix4fv(loc.mdl, false, d.w); gl.uniform4fv(loc.col, d.col); gl.uniform1f(loc.useTex, d.useTex); gl.uniform1f(loc.useN, d.useN); gl.uniform1i(loc.ntex, 1); if (d.ntex) { gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, d.ntex); } if (d.tex) { gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, d.tex); gl.uniform1i(loc.tex, 0); } gl.bindVertexArray(d.vao); if (d.idx) gl.drawElements(gl.TRIANGLES, d.cnt, d.it, 0); else gl.drawArrays(gl.TRIANGLES, 0, d.cnt); }
    };
    frame(); return { destroy() { alive = false; }, snapshot: () => new Promise((res) => cv.toBlob((b) => (b ? b.arrayBuffer().then(res) : res(null)), 'image/png')), spinning: () => spin, toggleSpin() { spin = !spin; }, resetView() { yaw = home.yaw; pitch = home.pitch; dist = home.dist; } };
  }
  window.GlbView = { create };
})();
