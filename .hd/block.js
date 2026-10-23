// skull, mandible
// The head is built from signed-distance fields (smooth unions of landmark-placed solids) turned into meshes by
// surface nets, so the cranium, orbits, nasal aperture, cheekbones and jaw blend like real bone instead of egg shapes.
// Landmarks are metres relative to the atlanto-occipital centre AO (+x patient's left, +y up, +z anterior; fields use |x|).
// Sources: ANSUR II / Gordon 1988 (head length 195-197, breadth 152, bizygomatic 143, bitragion 145, nose 50 x 35, ear 62 mm),
// Howells / Martin craniometry (GOL 185, XCB 140, BBH 135, ba-n 100, n-pr 70, bigonial 100, bicondylar 122, ramus 62 mm).
function headSmin(a, b, k) { const h = Math.max(k - Math.abs(a - b), 0) / k; return Math.min(a, b) - h * h * k * 0.25; }
function headSmax(a, b, k) { return -headSmin(-a, -b, k); }
function headEll(x, y, z, cx, cy, cz, rx, ry, rz) {
  const px = (x - cx) / rx, py = (y - cy) / ry, pz = (z - cz) / rz;
  const k0 = Math.sqrt(px * px + py * py + pz * pz), qx = px / rx, qy = py / ry, qz = pz / rz, k1 = Math.sqrt(qx * qx + qy * qy + qz * qz);
  return k1 < 1e-9 ? -Math.min(rx, ry, rz) : k0 * (k0 - 1) / k1;
}
// tapered capsule from a to b (radius ra to rb)
function headCap(x, y, z, ax, ay, az, bx, by, bz, ra, rb) {
  const px = x - ax, py = y - ay, pz = z - az, dx = bx - ax, dy = by - ay, dz = bz - az;
  const h = Math.min(1, Math.max(0, (px * dx + py * dy + pz * dz) / (dx * dx + dy * dy + dz * dz)));
  const ex = px - dx * h, ey = py - dy * h, ez = pz - dz * h;
  return Math.sqrt(ex * ex + ey * ey + ez * ez) - (ra + (rb - ra) * h);
}
// polyline of capsules, c = [x, y, z, r, x, y, z, r, ...]; sx, sy, sz squash the section (flat bars); k blends the segments
function headChain(x, y, z, c, sx = 1, sy = 1, sz = 1, k = 0) {
  let d = 1e9;
  for (let i = 0; i + 7 < c.length; i += 4) {
    const t = headCap(x * sx, y * sy, z * sz, c[i] * sx, c[i + 1] * sy, c[i + 2] * sz, c[i + 4] * sx, c[i + 5] * sy, c[i + 6] * sz, c[i + 3], c[i + 7]);
    d = k > 0 ? headSmin(d, t, k) : Math.min(d, t);
  }
  return d;
}
function headPoly(py, pz, P) {   // 2D polygon distance, P = [z0, y0, z1, y1, ...]
  let d = (py - P[1]) * (py - P[1]) + (pz - P[0]) * (pz - P[0]), s = 1;
  for (let i = 0, j = P.length - 2; i < P.length; j = i, i += 2) {
    const ez = P[j] - P[i], ey = P[j + 1] - P[i + 1], wz = pz - P[i], wy = py - P[i + 1];
    const h = Math.min(1, Math.max(0, (wz * ez + wy * ey) / (ez * ez + ey * ey))), bz = wz - ez * h, by = wy - ey * h;
    d = Math.min(d, bz * bz + by * by);
    const c1 = pz >= P[i], c2 = pz < P[j], c3 = ez * wy > ey * wz;
    if ((c1 && c2 && c3) || (!c1 && !c2 && !c3)) s = -s;
  }
  return s * Math.sqrt(d);
}
function headAxis(lo, hi, st) { const n = Math.max(2, Math.round((hi - lo) / st)), a = []; for (let i = 0; i <= n; i++) a.push(lo + (hi - lo) * i / n); return a; }
// surface nets on a rectilinear grid: one vertex per cell the surface crosses, pulled onto the field, normals from its gradient
function headSurface(f, X, Y, Z) {
  const nx = X.length, ny = Y.length, nz = Z.length, F = new Float32Array(nx * ny * nz), nI = nx - 1, nJ = ny - 1;
  for (let k = 0, q = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++, q++) F[q] = f(X[i], Y[j], Z[k]);
  const cell = new Int32Array(nI * nJ * (nz - 1)).fill(-1), P = [], v = new Float32Array(8);
  const E = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]];
  for (let k = 0; k < nz - 1; k++) for (let j = 0; j < nJ; j++) for (let i = 0; i < nI; i++) {
    let m = 0;
    for (let c = 0; c < 8; c++) { v[c] = F[((k + (c >> 2)) * ny + j + ((c >> 1) & 1)) * nx + i + (c & 1)]; if (v[c] < 0) m++; }
    if (m === 0 || m === 8) continue;
    let sx = 0, sy = 0, sz = 0, n = 0;
    for (const [a, b] of E) {
      if ((v[a] < 0) === (v[b] < 0)) continue;
      const t = v[a] / (v[a] - v[b]), xa = X[i + (a & 1)], ya = Y[j + ((a >> 1) & 1)], za = Z[k + (a >> 2)], xb = X[i + (b & 1)], yb = Y[j + ((b >> 1) & 1)], zb = Z[k + (b >> 2)];
      sx += xa + (xb - xa) * t; sy += ya + (yb - ya) * t; sz += za + (zb - za) * t; n++;
    }
    cell[(k * nJ + j) * nI + i] = P.length / 3; P.push(sx / n, sy / n, sz / n);
  }
  const idx = [], ci = (i, j, k) => cell[(k * nJ + j) * nI + i];
  const quad = (a, b, c, d, flip) => { if (a < 0 || b < 0 || c < 0 || d < 0) return; if (flip) idx.push(a, c, b, a, d, c); else idx.push(a, b, c, a, c, d); };
  for (let k = 1; k < nz - 1; k++) for (let j = 1; j < ny - 1; j++) for (let i = 1; i < nx - 1; i++) {
    const s0 = F[(k * ny + j) * nx + i] < 0;
    if (s0 !== (F[(k * ny + j) * nx + i + 1] < 0)) quad(ci(i, j - 1, k - 1), ci(i, j, k - 1), ci(i, j, k), ci(i, j - 1, k), !s0);
    if (s0 !== (F[(k * ny + j + 1) * nx + i] < 0)) quad(ci(i - 1, j, k - 1), ci(i, j, k - 1), ci(i, j, k), ci(i - 1, j, k), !s0);
    if (s0 !== (F[((k + 1) * ny + j) * nx + i] < 0)) quad(ci(i - 1, j - 1, k), ci(i, j - 1, k), ci(i, j, k), ci(i - 1, j, k), !s0);
  }
  const e = 0.0005, N = new Float32Array(P.length);
  for (let q = 0; q < P.length; q += 3) {
    let x = P[q], y = P[q + 1], z = P[q + 2];
    for (let it = 0; it < 2; it++) {   // cell-average vertices sit a little inside convex edges: pull them onto the true surface
      const d = f(x, y, z), gx = f(x + e, y, z) - f(x - e, y, z), gy = f(x, y + e, z) - f(x, y - e, z), gz = f(x, y, z + e) - f(x, y, z - e);
      const gl = gx * gx + gy * gy + gz * gz; if (gl < 1e-12) break;
      const s = Math.max(-0.0012, Math.min(0.0012, d)) * 2 * e / gl * 0.8;
      x -= gx * s; y -= gy * s; z -= gz * s;
    }
    P[q] = x; P[q + 1] = y; P[q + 2] = z;
    const gx = f(x + e, y, z) - f(x - e, y, z), gy = f(x, y + e, z) - f(x, y - e, z), gz = f(x, y, z + e) - f(x, y, z - e), gl = Math.sqrt(gx * gx + gy * gy + gz * gz) || 1;
    N[q] = gx / gl; N[q + 1] = gy / gl; N[q + 2] = gz / gl;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(P), 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(N, 3));
  geo.setIndex(idx);
  return geo;
}

// ── skull: neurocranium + face (fields in AO-local metres)
function headSkullField(x, y, z) {
  const ax = Math.abs(x);
  const yy = y - 0.075 * z, fw = 1 - 0.17 * smooth(-0.02, 0.085, z);
  let d = headEll(ax / fw, yy, z, 0, 0.098, -0.012, 0.0695, 0.075, 0.092);                 // vault: XCB 140, GOL 185
  d = headSmin(d, headEll(ax, y, z, 0, 0.082, 0.022, 0.044, 0.05, 0.066), 0.014);          // frontal squama
  const base = Math.max(0.004 - y, (0.004 + 0.55 * (z - 0.004) - y) / 1.141, (0.004 + 0.8 * (-0.029 - z) - y) / 1.281, (-0.006 + 0.5 * ax - y) / 1.118);
  d = headSmax(d, base, 0.006);                                                              // flat-ish cranial base, rising to the sides and front
  d = headSmin(d, headEll(ax, y, z, 0.038, 0.046, -0.012, 0.027, 0.021, 0.033), 0.01);     // temporal bone (petrous + mastoid body)
  // brow ridges, glabella
  d = headSmin(d, headChain(ax, y, z, [0.008, 0.0895, 0.0845, 0.0075, 0.03, 0.0925, 0.0825, 0.0065, 0.05, 0.0835, 0.0685, 0.0055]), 0.008);
  d = headSmin(d, headEll(ax, y, z, 0, 0.089, 0.081, 0.011, 0.0085, 0.0065), 0.006);
  // lateral orbital rim -> cheekbone, infraorbital rim, maxilla
  d = headSmin(d, headChain(ax, y, z, [0.05, 0.082, 0.066, 0.0055, 0.0485, 0.06, 0.07, 0.0065, 0.044, 0.046, 0.071, 0.009]), 0.008);
  d = headSmin(d, headEll(ax, y, z, 0.041, 0.046, 0.06, 0.0165, 0.0145, 0.018), 0.008);
  d = headSmin(d, headChain(ax, y, z, [0.046, 0.05, 0.073, 0.0048, 0.033, 0.0495, 0.0785, 0.005, 0.018, 0.052, 0.079, 0.0062]), 0.006);
  d = headSmin(d, headEll(ax, y, z, 0, 0.026, 0.058, 0.036, 0.03, 0.033), 0.01);          // maxilla
  d = headSmin(d, headEll(ax, y, z, 0.027, 0.02, 0.02, 0.011, 0.016, 0.014), 0.008);      // maxillary tuberosity / infratemporal
  d = headSmin(d, headChain(ax, y, z, [0.022, 0.032, 0.022, 0.005, 0.0235, 0.004, 0.012, 0.0045]), 0.006);    // pterygoid plate
  d = headSmin(d, headChain(ax, y, z, [0.0125, 0.052, 0.079, 0.0062, 0.0115, 0.0765, 0.0815, 0.0062]), 0.006);  // frontal process of maxilla
  d = headSmin(d, headChain(ax, y, z, [0, 0.0765, 0.0825, 0.0062, 0, 0.06, 0.0935, 0.0058], 0.55, 1, 1), 0.005);  // nasal bones
  d = headSmin(d, headEll(ax, y, z, 0, 0.026, 0.0835, 0.0045, 0.0045, 0.0045), 0.004);    // anterior nasal spine
  // alveolar process of the maxilla, hard palate
  d = headSmin(d, headChain(ax, y, z, [0, 0.021, 0.0815, 0.0072, 0.01, 0.021, 0.0745, 0.0072, 0.02, 0.021, 0.0565, 0.0072, 0.0275, 0.021, 0.0335, 0.0072], 1, 0.55, 1), 0.004);
  d = headSmin(d, headEll(ax, y, z, 0, 0.011, 0.055, 0.026, 0.0055, 0.032), 0.004);
  // zygomatic arch (flat bar), mastoid process, styloid
  d = headSmin(d, headChain(ax, y, z, [0.05, 0.05, 0.068, 0.0045, 0.0655, 0.054, 0.046, 0.0045, 0.0675, 0.0545, 0.025, 0.0045, 0.064, 0.049, 0.004, 0.0045], 1, 0.62, 1), 0.004);
  d = headSmin(d, headChain(ax, y, z, [0.047, 0.036, -0.014, 0.0105, 0.0465, 0.004, -0.009, 0.0055]), 0.008);
  d = headSmin(d, headChain(ax, y, z, [0.034, 0.024, 0.002, 0.0028, 0.033, -0.01, 0.011, 0.0016]), 0.003);
  // occipital: external protuberance, condyles
  d = headSmin(d, headEll(ax, y, z, 0, 0.058, -0.098, 0.008, 0.005, 0.004), 0.006);
  d = headSmin(d, headEll(ax, y, z, 0.0108, 0.0, 0.0, 0.0065, 0.0045, 0.0105), 0.004);
  // cavities: orbit (tapered cone, axis 23 deg medial-posterior), piriform aperture, foramen magnum, ear canal
  const dx = ax - 0.0325, dz = z - 0.081, w = -0.39 * dx - 0.92 * dz, u = 0.92 * dx - 0.39 * dz, v = y - 0.067;
  const s = 1 - 0.62 * smooth(0, 0.048, w), e = (Math.sqrt((u / 0.0205) ** 2 + (v / 0.0165) ** 2) / s - 1) * 0.0165 * s;
  d = headSmax(d, -Math.max(e, w - 0.046), 0.0035);
  const hw = 0.0115 - 0.0065 * smooth(0.034, 0.056, y), pe = Math.sqrt((ax / hw) ** 2 + ((y - 0.0425) / 0.0165) ** 2) - 1;
  d = headSmax(d, -Math.max(pe * 0.0095, 0.052 - z), 0.0025);
  const fm = Math.sqrt((ax / 0.0125) ** 2 + ((z + 0.0135) / 0.0155) ** 2) - 1;
  d = headSmax(d, -Math.max(fm * 0.012, y - 0.02), 0.002);
  d = headSmax(d, -headCap(ax, y, z, 0.0725, 0.05, -0.004, 0.05, 0.0505, -0.003, 0.0042, 0.0042), 0.0015);
  return d;
}

function headMandibleField(x, y, z) {
  const ax = Math.abs(x);
  // body: U-shaped bar, deeper at the symphysis, flaring to the angle
  let d = headChain(ax, y, z, [0, -0.0225, 0.0745, 0.0065, 0.014, -0.0225, 0.071, 0.0065, 0.026, -0.0215, 0.0585, 0.0065, 0.0335, -0.02, 0.038, 0.0065, 0.0405, -0.0165, 0.012, 0.0065, 0.0475, -0.0085, -0.008, 0.0068, 0.0495, -0.006, -0.0125, 0.0068], 1, 0.4545, 1, 0.004);
  d = headSmin(d, headEll(ax, y, z, 0, -0.0265, 0.078, 0.0175, 0.0105, 0.0085), 0.006);      // chin
  d = headSmin(d, headEll(ax, y, z, 0.0125, -0.033, 0.0785, 0.0065, 0.0045, 0.005), 0.003);  // mental tubercles
  // ramus: flat plate between the gonial angle, condyle and coronoid process; leans outward toward the condyle
  const xp = 0.0495 + 0.0045 * Math.min(1, Math.max(0, (y + 0.01) / 0.05));
  const w1 = headPoly(y, z, [-0.017, -0.0165, -0.0135, 0.008, -0.0045, 0.03, 0.002, 0.0385, 0.014, 0.0385, 0.0185, 0.0285, 0.0235, 0.0305, 0.0335, 0.046, 0.0285, 0.026, 0.026, 0.004, 0.024, -0.0125]);
  const w2 = Math.abs(ax - xp) - 0.0032;
  d = headSmin(d, Math.min(Math.max(w1, w2), 0) + Math.sqrt(Math.max(w1, 0) ** 2 + Math.max(w2, 0) ** 2) - 0.0012, 0.006);
  d = headSmin(d, headEll(ax, y, z, 0.0555, 0.0415, 0.0085, 0.0115, 0.0052, 0.0058), 0.004);  // condylar head
  return d;
}

{
  const st = boneStruct('skull', 'skull', BONES.skull, 'head', 'C');
  const hF = FR.C.head, P0 = AO;
  const T0 = performance.now();
  const sk = headSurface(headSkullField, headAxis(-0.085, 0.085, 0.0026), headAxis(-0.012, 0.18, 0.0026), headAxis(-0.112, 0.1, 0.0026));
  console.log('skull', performance.now() - T0, sk.attributes.position.count);
  attachMesh(hF, sk.translate(P0.x, P0.y, P0.z), st, 'bone');
  const md = boneStruct('mandible', 'mandible', BONES.mandible, 'head', 'C');
  const T1 = performance.now();
  const mg = headSurface(headMandibleField, headAxis(-0.07, 0.07, 0.0022), headAxis(-0.045, 0.055, 0.0022), headAxis(-0.03, 0.095, 0.0022));
  console.log('mand', performance.now() - T1, mg.attributes.position.count);
  attachMesh(hF, mg.translate(P0.x, P0.y, P0.z), md, 'bone');
}

