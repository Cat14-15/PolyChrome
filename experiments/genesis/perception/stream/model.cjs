'use strict';
// Tiny MLP (F -> H tanh -> 1 sigmoid). H=0 means logistic regression.
const { F } = require('./features.cjs');

function init(H, R) {
  const r = () => (R() - 0.5) * 0.4;
  return H ? { H, W1: Array.from({ length: H * F }, r), b1: Array(H).fill(0), W2: Array.from({ length: H }, r), b2: 0 }
           : { H: 0, W2: Array(F).fill(0), b2: 0 };
}

function makePredict(m) {
  const H = m.H, W1 = Float32Array.from(m.W1 || []), b1 = Float32Array.from(m.b1 || []), W2 = Float32Array.from(m.W2), b2 = m.b2;
  const h = new Float32Array(H);
  return (X, o) => {
    let z = b2;
    if (!H) { for (let k = 0; k < F; k++) z += W2[k] * X[o + k]; }
    else for (let j = 0; j < H; j++) {
      let a = b1[j]; const w = j * F;
      for (let k = 0; k < F; k++) a += W1[w + k] * X[o + k];
      h[j] = Math.tanh(a); z += W2[j] * h[j];
    }
    return 1 / (1 + Math.exp(-z));
  };
}

// Adam on weighted BCE. data: {X: Float32Array(N*F), y: Uint8Array, w: Float32Array}
function train(m, data, { epochs = 6, lr = 0.01, batch = 256, l2 = 1e-5, R }) {
  const N = data.y.length, H = m.H;
  const params = H ? ['W1', 'b1', 'W2'] : ['W2'];
  const st = {}; for (const p of params) st[p] = { m: new Float64Array(m[p].length), v: new Float64Array(m[p].length), g: new Float64Array(m[p].length) };
  const sb = { m: 0, v: 0 };
  const order = Array.from({ length: N }, (_, i) => i);
  const h = new Float64Array(H);
  let step = 0;
  for (let ep = 0; ep < epochs; ep++) {
    for (let i = N - 1; i > 0; i--) { const j = Math.floor(R() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
    for (let s = 0; s < N; s += batch) {
      for (const p of params) st[p].g.fill(0);
      let gb2 = 0, wsum = 0;
      for (let q = s; q < Math.min(N, s + batch); q++) {
        const i = order[q], o = i * F, w = data.w[i];
        let z = m.b2;
        if (!H) for (let k = 0; k < F; k++) z += m.W2[k] * data.X[o + k];
        else for (let j = 0; j < H; j++) { let a = m.b1[j]; for (let k = 0; k < F; k++) a += m.W1[j * F + k] * data.X[o + k]; h[j] = Math.tanh(a); z += m.W2[j] * h[j]; }
        const g = (1 / (1 + Math.exp(-z)) - data.y[i]) * w;
        gb2 += g; wsum += w;
        if (!H) for (let k = 0; k < F; k++) st.W2.g[k] += g * data.X[o + k];
        else for (let j = 0; j < H; j++) {
          st.W2.g[j] += g * h[j];
          const gh = g * m.W2[j] * (1 - h[j] * h[j]);
          st.b1.g[j] += gh;
          for (let k = 0; k < F; k++) st.W1.g[j * F + k] += gh * data.X[o + k];
        }
      }
      step++;
      const b1c = 1 - 0.9 ** step, b2c = 1 - 0.999 ** step;
      for (const p of params) {
        const a = m[p], S = st[p];
        for (let k = 0; k < a.length; k++) {
          const g = S.g[k] / wsum + l2 * a[k];
          S.m[k] = 0.9 * S.m[k] + 0.1 * g; S.v[k] = 0.999 * S.v[k] + 0.001 * g * g;
          a[k] -= lr * (S.m[k] / b1c) / (Math.sqrt(S.v[k] / b2c) + 1e-8);
        }
      }
      const g = gb2 / wsum;
      sb.m = 0.9 * sb.m + 0.1 * g; sb.v = 0.999 * sb.v + 0.001 * g * g;
      m.b2 -= lr * (sb.m / b1c) / (Math.sqrt(sb.v / b2c) + 1e-8);
    }
  }
  return m;
}

module.exports = { init, makePredict, train };
