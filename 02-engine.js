
// ═══════════════════════════════════════════════════════════════════════════
//  Module 2 · Engine: renderer, tissue shader, geometry kit, rig, soft tissue.
// ═══════════════════════════════════════════════════════════════════════════
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const lerpV = (a, b, t) => a.clone().lerp(b, t);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const hashStr = s => { let h = 2166136261; for (const c of s) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); } return ((h >>> 0) % 1000) / 1000; };

// ─── 2.0a Real bones ──────────────────────────────────────────────────────
// 00-bones.js holds scanned bone shapes in the space of the joint frame each one hangs from (made by tools/bones). They take
// the place of the modelled ones in attachMesh(); right-side bones are mirrored for the left through a stored matrix.
const REAL_BYTES = await new Response(new Blob([Uint8Array.from(atob(REAL_DATA), c => c.charCodeAt(0))]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer();
function realBone(key) {   // BufferGeometry in frame space, or null when this part has no scanned shape
  const h = REAL_HEAD[key]; if (!h) return null;
  const r = h.of ? REAL_HEAD[h.of] : h, n = r.nv, d = new Uint16Array(REAL_BYTES, r.o, n * 3), P = new Float32Array(n * 3);
  for (let c = 0; c < 3; c++) for (let i = 0, a = 0; i < n; i++) { a = (a + d[c * n + i]) & 65535; P[i * 3 + c] = r.b[c] + a * r.s; }   // stored as differences
  const at = r.o + Math.ceil(n * 6 / 4) * 4, e = r.w ? new Int32Array(REAL_BYTES, at, r.ni) : new Int16Array(REAL_BYTES, at, r.ni), I = new Uint32Array(r.ni);
  for (let i = 0, a = 0; i < r.ni; i++) I[i] = a += e[i];
  if (h.of) for (let i = 0; i < r.ni; i += 3) { const t = I[i]; I[i] = I[i + 1]; I[i + 1] = t; }   // a mirror image turns every triangle inside out
  const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(P, 3)); geo.setIndex(new THREE.BufferAttribute(I, 1));
  if (h.of) geo.applyMatrix4(new THREE.Matrix4().fromArray(h.m));
  geo.computeVertexNormals(); return geo;
}

// ─── 2.0 Distance-field meshes: cache and worker jobs ─────────────────────
// The SDF bones and the head skin are meshed by surface nets (meshField, 2.7). headSurface() hands out the meshes by a key
// made of the field's source, grid and closure data. After the first visit they come out of IndexedDB (build.mjs stamps
// SDF_BUILD with a hash of the script); on a first visit the meshing starts here, spread over Web Workers, so it runs
// while the rig is built, and the boot waits for it just before the pelvis (SDF_READY). Without Workers or IndexedDB the
// same code meshes on the main thread when a mesh is asked for, with the same result.
const SDF_BUILD = '@@BUILD@@';
const SDF_CACHE = await (async () => {
  try {
    const db = await new Promise((res, rej) => { const r = indexedDB.open('kinesis-mesh', 1); r.onupgradeneeded = () => r.result.createObjectStore('m'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    const got = await new Promise((res, rej) => { const q = db.transaction('m').objectStore('m').get(SDF_BUILD); q.onsuccess = () => res(q.result || null); q.onerror = () => rej(q.error); });
    return { db, map: got && !Array.isArray(got) ? got : {}, fresh: {}, done: {}, pool: false };
  } catch { return { db: null, map: {}, fresh: {}, done: {}, pool: false }; }
})();
function sdfCacheSave() {
  try { const t = SDF_CACHE.db.transaction('m', 'readwrite').objectStore('m'); t.clear(); t.put(Object.assign({}, SDF_CACHE.map, SDF_CACHE.fresh), SDF_BUILD); } catch { /* storage blocked: mesh again next time */ }
}
function sdfKey(f, X, Y, Z, env) {   // 53-bit hash (cyrb53) of everything that decides the mesh
  const s = f.toString() + JSON.stringify([X, Y, Z, env || null]);
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); h1 = Math.imul(h1 ^ c, 2654435761); h2 = Math.imul(h2 ^ c, 1597334677); }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (h2 >>> 0).toString(36) + '.' + (h1 >>> 0).toString(36);
}
function sdfGeo(P, I, Nm) {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(P, 3)); geo.setIndex(new THREE.BufferAttribute(I, 1));
  if (Nm) geo.setAttribute('normal', new THREE.BufferAttribute(Nm, 3)); else geo.computeVertexNormals();
  return geo;
}
// env: the closure variables a field reads (plain data; vectors arrive in the worker as {x, y, z}), passed by name
let SDF_COLLECT = null;
function headSurface(f, X, Y, Z, env) {
  if (f !== headSkinField) return SDF_COLLECT ? null : new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(new Float32Array(9), 3)).setIndex([0, 1, 2]);   // a bone: realBone() supplies its shape
  const key = sdfKey(f, X, Y, Z, env);
  if (SDF_COLLECT) { SDF_COLLECT.push({ key, f, X, Y, Z, env: env || {} }); return null; }
  let c = SDF_CACHE.map[key] || SDF_CACHE.fresh[key];
  if (!c) {
    const w = SDF_CACHE.done[key];
    if (!w && SDF_CACHE.pool) console.warn('kinesis: an SDF mesh missed the worker prefetch (2.0) and was meshed on the main thread');
    const geo = w ? sdfGeo(w.P, w.I) : meshField(f, X, Y, Z);
    c = SDF_CACHE.fresh[key] = { p: geo.attributes.position.array, n: geo.attributes.normal.array, i: geo.index.array };
    delete SDF_CACHE.done[key];
    if (SDF_CACHE.db && Object.keys(SDF_CACHE.fresh).length === 1) setTimeout(sdfCacheSave, 4000);
  }
  return sdfGeo(c.p.slice(), c.i.slice(), c.n.slice());   // copies: callers translate their geometry in place
}
// helper functions and constants a field uses, found by name in this module and sent to the worker as source
const sdfLookup = sdfName => eval(sdfName);
const SDF_DEPS = new Map();
function sdfDeps(src, skip) {
  const seen = new Set(skip), out = [];
  const num = v => (Object.is(v, -0) ? '-0' : String(v));
  const visit = s => {
    for (const [id] of s.matchAll(/(?<![\w$.])[A-Za-z_$][\w$]*/g)) {
      if (seen.has(id) || id === 'true' || id === 'false') continue; seen.add(id);
      let v; try { v = sdfLookup(id); } catch { continue; }
      if (v === undefined || (id in globalThis && Object.is(globalThis[id], v))) continue;
      if (typeof v === 'function') {
        const t = Function.prototype.toString.call(v);
        if (/^class\b|\[native code\]\s*\}$/.test(t)) continue;
        out.push(/^function\b/.test(t) ? t : `const ${id} = ${t};`); visit(t);
      } else if (typeof v === 'number') out.push(`const ${id} = ${num(v)};`);
      else if (typeof v === 'string' || typeof v === 'boolean') out.push(`const ${id} = ${JSON.stringify(v)};`);
      else if (Array.isArray(v) && v.every(x => typeof x === 'number')) out.push(`const ${id} = [${v.map(num).join(', ')}];`);
    }
  };
  visit('meshFieldCore ' + src);
  return out.join('\n');
}
function sdfRun(jobs) {   // mesh jobs on a worker pool; resolves when each is meshed or given up (then it is meshed on demand)
  const todo = jobs.filter(j => !SDF_CACHE.map[j.key]).sort((a, b) => b.X.length * b.Y.length * b.Z.length - a.X.length * a.Y.length * a.Z.length);
  if (!todo.length || typeof Worker === 'undefined' || typeof Blob === 'undefined') return Promise.resolve();
  return new Promise(resolve => {
    const shell = `onmessage = e => { const d = e.data; try { const [mesh, f] = new Function(...d.keys, d.code)(...d.vals); const r = mesh(f, d.X, d.Y, d.Z);
      postMessage({ key: d.key, P: r.P, I: r.I }, [r.P.buffer, r.I.buffer]); } catch (err) { postMessage({ key: d.key, err: String(err && err.stack || err) }); } }; postMessage(0);`;
    const n = Math.min(todo.length, Math.max(1, (navigator.hardwareConcurrency || 4) - 1), 8), live = new Set();
    let url = null, left = todo.length, timer = 0;
    const finish = () => { clearTimeout(timer); for (const w of live) w.terminate(); live.clear(); if (url) URL.revokeObjectURL(url); resolve(); };
    const next = w => {
      const j = todo.shift();
      if (!j) { w.terminate(); live.delete(w); if (!live.size) finish(); return; }
      w.job = j;
      try {
        const src = j.f.toString(), dk = src + '|' + Object.keys(j.env);
        if (!SDF_DEPS.has(dk)) SDF_DEPS.set(dk, sdfDeps(src, Object.keys(j.env)));
        const code = `'use strict';\n${SDF_DEPS.get(dk)}\nreturn [meshFieldCore, (${src})];`;
        w.postMessage({ key: j.key, code, keys: Object.keys(j.env), vals: Object.values(j.env), X: j.X, Y: j.Y, Z: j.Z });
      } catch (err) { console.warn('kinesis: SDF worker job not sent', err); w.job = null; if (--left === 0) finish(); else next(w); }
    };
    try {
      url = URL.createObjectURL(new Blob([shell], { type: 'text/javascript' }));
      for (let i = 0; i < n; i++) {
        const w = new Worker(url); live.add(w);
        w.onmessage = e => {
          const d = e.data;
          if (d === 0) { SDF_CACHE.pool = true; next(w); return; }
          if (d.err) console.warn('kinesis: SDF worker failed, meshing on the main thread instead:', d.err.slice(0, 300));
          else SDF_CACHE.done[d.key] = d;
          w.job = null; if (--left === 0) finish(); else next(w);
        };
        w.onerror = e => { e.preventDefault(); w.terminate(); live.delete(w); if (w.job) { w.job = null; left--; } if (!left || !live.size) finish(); };
      }
    } catch { finish(); return; }
    timer = setTimeout(() => { if (!SDF_CACHE.pool) finish(); }, 3000);   // no worker came up: mesh on the main thread
  });
}
const LL_TARS = [['navicular', [0.068, 0.05, 0.047], [0.009, 0.012, 0.008]], ['cuboid', [0.1, 0.032, 0.035], [0.012, 0.012, 0.014]], ['cunMed', [0.06, 0.04, 0.068], [0.008, 0.014, 0.012]], ['cunInt', [0.071, 0.044, 0.066], [0.007, 0.01, 0.01]], ['cunLat', [0.082, 0.04, 0.064], [0.007, 0.011, 0.011]]];   // tarsals (left side): centre, half-size
// mandible body: a curved sheet between the rounded lower border (L) and the alveolar ridge under the lower teeth (U)
const MAND_L = [0, -0.0305, 0.0775, 0.015, -0.03, 0.0725, 0.027, -0.0285, 0.058, 0.036, -0.026, 0.037, 0.0425, -0.0215, 0.012, 0.0475, -0.0155, -0.009, 0.0495, -0.013, -0.0145];
const MAND_U = [0, -0.0115, 0.0745, 0.0135, -0.0115, 0.0695, 0.0238, -0.011, 0.0565, 0.0298, -0.0105, 0.0405, 0.032, -0.01, 0.024, 0.0345, -0.009, 0.008, 0.04, -0.007, -0.002];
const MAND_BODY = (() => {
  const P = (A, i) => V(A[i * 3], A[i * 3 + 1], A[i * 3 + 2]), T = [];
  for (let i = 0; i < 6; i++) T.push([P(MAND_L, i), P(MAND_L, i + 1), P(MAND_U, i + 1)], [P(MAND_L, i), P(MAND_U, i + 1), P(MAND_U, i)]);
  return triSet(T);
})();
const chainOf = (A, r) => A.flatMap((v, i) => (i % 3 === 2 ? [v, r] : [v]));
const MAND_LC = chainOf(MAND_L, 0.0058), MAND_UC = chainOf(MAND_U, 0.0042);
// collect every mesh the build will ask for (same arguments as the calls in 2.7 and 2.12: a mismatch only costs time, and warns)
SDF_COLLECT = [];
for (const b of Object.values(llBuilders())) b();
for (const sd of SIDES) for (const [, c, r] of LL_TARS) tarsalGeo(V(c[0] * sd.s, c[1], c[2]), r);
headSurface(headSkullField, headAxis(-0.085, 0.085, 0.0026), headAxis(-0.012, 0.18, 0.0026), headAxis(-0.112, 0.1, 0.0026));
headSurface(headMandibleField, headAxis(-0.07, 0.07, 0.0022), headAxis(-0.045, 0.055, 0.0022), headAxis(-0.03, 0.095, 0.0022), { MAND_BODY, MAND_LC, MAND_UC });
headSurface(headSkinField, headAxis(-0.096, 0.096, 0.003), headAxis(-0.075, 0.193, 0.003), headAxis(-0.126, 0.136, 0.003));
const SDF_READY = sdfRun(SDF_COLLECT);
SDF_COLLECT = null;

// ─── 2.1 Renderer, scene, camera, controls ────────────────────────────────
const canvas = document.getElementById('gl');
const viewportEl = document.getElementById('viewport');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.08;
renderer.localClippingEnabled = true;
renderer.autoClear = false;
renderer.setClearColor(0x0d0d0f, 1);

const scene = new THREE.Scene();
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = 0.62;
// studio backdrop: a soft pool of light behind the specimen, falling off to near-black
{
  const c = document.createElement('canvas'); c.width = c.height = 512; const x = c.getContext('2d');
  const g = x.createRadialGradient(256, 210, 10, 256, 260, 380);
  g.addColorStop(0, '#2a2b31'); g.addColorStop(0.45, '#17171b'); g.addColorStop(1, '#09090b');
  x.fillStyle = g; x.fillRect(0, 0, 512, 512);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; scene.background = t;
}

const camera = new THREE.PerspectiveCamera(30, 1, 0.01, 60);
camera.position.set(1.05, 1.32, 3.7);
scene.add(camera);
const controls = new OrbitControls(camera, canvas);
controls.target.set(0, 0.93, 0);
controls.enableDamping = true;
controls.dampingFactor = 0.085;
controls.minDistance = 0.1;
controls.maxDistance = 9;
controls.zoomToCursor = true;
controls.update();

scene.add(new THREE.HemisphereLight(0xe4e9f2, 0x2a2119, 0.62));
const keyLight = new THREE.DirectionalLight(0xfff0de, 1.75);
keyLight.position.set(0.9, 1.3, 0.6);
camera.add(keyLight);
scene.add(keyLight.target);
const fillLight = new THREE.DirectionalLight(0xbfd2ff, 0.5); fillLight.position.set(-2.6, 1.4, 1.2); scene.add(fillLight);
const rimLight = new THREE.DirectionalLight(0xffffff, 0.85); rimLight.position.set(-0.6, 2.2, -3); scene.add(rimLight);

const labelRenderer = new CSS2DRenderer({ element: document.getElementById('labels') });

// floor: polar grid (a measuring stage, 10 cm rings) and a soft contact shadow under the feet
{
  const grid = new THREE.PolarGridHelper(1.2, 12, 12, 64, 0x2a2a30, 0x1d1d22);
  grid.position.y = -0.001; scene.add(grid);
  const c = document.createElement('canvas'); c.width = c.height = 256; const x = c.getContext('2d');
  const g = x.createRadialGradient(128, 128, 0, 128, 128, 128);
  g.addColorStop(0, 'rgba(0,0,0,0.75)'); g.addColorStop(0.4, 'rgba(0,0,0,0.42)'); g.addColorStop(1, 'rgba(0,0,0,0)');
  x.fillStyle = g; x.fillRect(0, 0, 256, 256);
  const sh = new THREE.Mesh(new THREE.PlaneGeometry(0.62, 0.42), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthWrite: false }));
  sh.rotation.x = -Math.PI / 2; sh.position.set(0, 0.0005, 0.02); sh.renderOrder = -1; sh.userData.noAO = true; scene.add(sh);
}

// ─── Post: ambient occlusion (contact shadow in every groove), then tone mapping ─
// The AO pre-pass sees only solid tissue: ghosted (non depth-writing) meshes and overlays are hidden from it,
// and it honours the section plane so cut faces are shaded as solid caps.
// AO runs at CSS-pixel resolution (not device pixels), and it is only recomputed when the
// camera or the geometry changes; a still frame reuses the last result and only pays for the blend.
// No composer: the scene renders straight to the multisampled canvas, then the AO multiplies over it.
// (A composer's copies through multisampled float targets cost more than the AO itself on integrated GPUs.)
class TissueAOPass extends GTAOPass {
  compute(renderer) {   // depth + normals pre-pass → GTAO → Poisson denoise, into the pass's own targets
    if (!this.enabled || !(this.cameraMoved() || this.dirty)) return;
    this.dirty = false;
    const bg = this.scene.background; this.scene.background = null;   // the override material would turn the backdrop into a solid quad
    this.overrideVisibility();
    this.renderOverride(renderer, this.normalMaterial, this.normalRenderTarget, 0x7777ff, 1.0);
    this.restoreVisibility();
    this.scene.background = bg;
    const g = this.gtaoMaterial.uniforms, c = this.camera;
    g.cameraNear.value = c.near; g.cameraFar.value = c.far;
    g.cameraProjectionMatrix.value.copy(c.projectionMatrix); g.cameraProjectionMatrixInverse.value.copy(c.projectionMatrixInverse); g.cameraWorldMatrix.value.copy(c.matrixWorld);
    this.renderPass(renderer, this.gtaoMaterial, this.gtaoRenderTarget, 0xffffff, 1.0);
    this.pdMaterial.uniforms.cameraProjectionMatrixInverse.value.copy(c.projectionMatrixInverse);
    this.renderPass(renderer, this.pdMaterial, this.pdRenderTarget, 0xffffff, 1.0);
  }
  blendToScreen(renderer) {
    if (!this.enabled) return;
    this.blendMaterial.uniforms.intensity.value = this.blendIntensity; this.blendMaterial.uniforms.tDiffuse.value = this.pdRenderTarget.texture;
    this.renderPass(renderer, this.blendMaterial, null);
  }
  constructor(...a) { super(...a); this.dirty = true; this._camSig = new Float32Array(32); }
  setSize(w, h) { const k = 1 / Math.max(1, renderer.getPixelRatio()); super.setSize(Math.ceil(w * k), Math.ceil(h * k)); this.dirty = true; }
  overrideVisibility() {
    const cache = this._visibilityCache;
    this.scene.traverse(o => {
      cache.set(o, o.visible);
      if (o.isPoints || o.isLine || o.isSprite || o.userData.noAO) { o.visible = false; return; }
      if (o.isMesh) {
        const m = o.material;   // override materials ignore material.visible: hide pick proxies, ghosts and overlays by hand
        if (!m || !m.visible || !m.colorWrite || m.isMeshBasicMaterial || m.isShaderMaterial || m.wireframe || !m.depthWrite || m.opacity < 0.5) o.visible = false;
      }
    });
  }
  cameraMoved() {
    const a = this.camera.matrixWorld.elements, b = this.camera.projectionMatrix.elements, s = this._camSig; let moved = false;
    for (let i = 0; i < 16; i++) {
      if (Math.abs(s[i] - a[i]) > 1e-6 || Math.abs(s[16 + i] - b[i]) > 1e-6) moved = true;
      s[i] = a[i]; s[16 + i] = b[i];
    }
    return moved;
  }
}
const aoPass = new TissueAOPass(scene, camera, 1, 1);
aoPass.normalMaterial.clippingPlanes = null;   // set once CLIP exists (below)
aoPass.normalMaterial.side = THREE.DoubleSide;
aoPass.updateGtaoMaterial({ radius: 0.028, distanceExponent: 1.6, thickness: 0.35, scale: 1.0, samples: 8 });
aoPass.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 6, rings: 2, samples: 12 });
aoPass.blendIntensity = 0.7;

// ─── 2.2 Tissue material: clipping + filled cross-section caps + rim light ─
// A mesh cut by the section plane shows its back faces through the cut; the shader paints
// them as a flat "cap" in the tissue's cut colour, with a procedural micro-pattern
// (muscle fascicles, nerve fascicles, trabecular bone).
const CAP_ON = { value: 0 };
const clipPlane = new THREE.Plane(V(0, -1, 0), 1000);   // parked far away until a section is cut
const CLIP = [clipPlane];
aoPass.normalMaterial.clippingPlanes = CLIP;
// surf: surface micro-detail. 1 = fibres running along the structure (muscle, tendon, nerve), 2 = porous bone, 3 = skin.
// coat: wet clearcoat over living tissue; sheen: the velvet scatter of skin.
const TISSUE = {
  bone:    { color: 0xe3d6b8, cap: 0xf3ead6, rough: 0.62, surf: 2, coat: 0.12 },
  marrowY: { color: 0xd9a743, cap: 0xe4b64f, rough: 0.8, inner: true },
  spongy:  { color: 0xbd5a4c, cap: 0xb9533f, rough: 0.9, pattern: 3, inner: true },
  disc:    { color: 0x9cc3d3, cap: 0xd4e6ee, rough: 0.4, coat: 0.5 },
  cart:    { color: 0xb4d0d8, cap: 0xcfe2ea, rough: 0.34, coat: 0.6 },
  tooth:   { color: 0xf4efe3, cap: 0xfbf7ee, rough: 0.25, coat: 0.6 },
  dark:    { color: 0x26201c, cap: 0x26201c, rough: 0.9 },
  muscle:  { color: 0xffffff, cap: 0x8e2523, rough: 0.5, pattern: 1, vc: true, surf: 1, fib: 0.0042, coat: 0.55 },
  nerve:   { color: 0xeab83a, cap: 0xf5d572, rough: 0.45, pattern: 2, surf: 1, fib: 0.0016, coat: 0.35 },
  artery:  { color: 0xc8282a, cap: 0xe46a52, rough: 0.34, coat: 0.7 },
  vein:    { color: 0x2f56b8, cap: 0x6a8fe4, rough: 0.36, coat: 0.7 },
  heart:   { color: 0x9a2228, cap: 0x7f1d22, rough: 0.48, pattern: 1, coat: 0.6 },
  brain:   { color: 0xe3b6ac, cap: 0xcf9f95, rough: 0.6, pattern: 2, coat: 0.3 },
  skin:    { color: 0xe2a98a, cap: 0xefd27c, rough: 0.6, rim: 0.45, rimColor: 0xffc9ad, surf: 3, sheen: 0.7 },
};
const SHADER_KEY = 'kinesis-tissue-2';
function tissueMaterial(t) {
  // standard PBR (a clearcoat layer doubled the shading cost); wet tissue gets a lower roughness instead
  const m = new THREE.MeshStandardMaterial({
    color: t.color, roughness: (t.rough ?? 0.6) - (t.coat || 0) * 0.16, metalness: 0, vertexColors: !!t.vc,
    side: THREE.DoubleSide, clippingPlanes: CLIP,
  });
  const cap = new THREE.Color(t.cap ?? t.color);
  const rimColor = new THREE.Color(t.rimColor ?? 0xffffff);
  m.userData = { tissue: t, cur: 1, target: 1, wire: false };
  m.onBeforeCompile = sh => {
    sh.uniforms.uCap = { value: cap };
    sh.uniforms.uCapOn = CAP_ON;
    sh.uniforms.uPattern = { value: t.pattern || 0 };
    sh.uniforms.uRim = { value: t.rim || 0 };
    sh.uniforms.uRimColor = { value: rimColor };
    sh.uniforms.uSurf = { value: t.surf || 0 };
    sh.uniforms.uFib = { value: t.fib || 0.002 };
    m.userData.shader = sh;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWPos;\nattribute vec4 fib;\nvarying vec4 vFib;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvFib = fib;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
varying vec3 vWPos; varying vec4 vFib;
uniform vec3 uCap; uniform float uCapOn; uniform float uPattern; uniform float uRim; uniform vec3 uRimColor; uniform float uSurf; uniform float uFib;
vec3 kHash(vec3 p) { p = vec3(dot(p, vec3(127.1, 311.7, 74.7)), dot(p, vec3(269.5, 183.3, 246.1)), dot(p, vec3(113.5, 271.9, 124.6))); return fract(sin(p) * 43758.5453); }
float kH1(vec3 p) { p = fract(p * 0.1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }   // cheap arithmetic hash
float kNoise(vec3 p) {   // value noise
  vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  float a = kH1(i), b = kH1(i + vec3(1, 0, 0)), c = kH1(i + vec3(0, 1, 0)), d = kH1(i + vec3(1, 1, 0));
  float e = kH1(i + vec3(0, 0, 1)), g = kH1(i + vec3(1, 0, 1)), h = kH1(i + vec3(0, 1, 1)), k = kH1(i + vec3(1, 1, 1));
  return mix(mix(mix(a, b, f.x), mix(c, d, f.x), f.y), mix(mix(e, g, f.x), mix(h, k, f.x), f.y), f.z);
}
vec3 kBump(vec3 pos, vec3 n, float hgt) {   // perturb the normal by a height field, using screen-space derivatives
  vec3 sx = dFdx(pos), sy = dFdy(pos), r1 = cross(sy, n), r2 = cross(n, sx);
  float det = dot(sx, r1); vec3 grad = sign(det) * (dFdx(hgt) * r1 + dFdy(hgt) * r2);
  return normalize(abs(det) * n - grad);
}
float kCell(vec3 p) {
  vec3 i = floor(p), f = fract(p); float d1 = 8.0, d2 = 8.0;
  for (int x = -1; x <= 1; x++) for (int y = -1; y <= 1; y++) for (int z = -1; z <= 1; z++) {
    vec3 g = vec3(float(x), float(y), float(z)); vec3 r = g + kHash(i + g) - f; float d = dot(r, r);
    if (d < d1) { d2 = d1; d1 = d; } else if (d < d2) { d2 = d; }
  }
  return sqrt(d2) - sqrt(d1);
}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
// surface micro-detail: a height field kH (metres) for the bump, and albedo shading that follows it
float kH = 0.0;
if (uSurf > 0.5 && uSurf < 1.5) {
  // fibres: vFib = (distance along the structure, cos, sin of the angle around it, bundles around)
  bool hasFib = dot(vFib.yz, vFib.yz) > 0.25;   // meshes built without the attribute read (0,0,0,1)
  vec2 cs = hasFib ? vFib.yz : vec2(1.0, 0.0); float cl = max(dot(cs, cs), 1e-4);
  float th = atan(cs.y, cs.x), N = max(vFib.w, 1.0);
  float wob = kNoise(vec3(vFib.x * 38.0, cs * 2.2));   // bundles wander and vary in width along the belly
  float s = th / 6.2831853 * N + 0.9 * wob;
  float dthx = (cs.x * dFdx(cs.y) - cs.y * dFdx(cs.x)) / cl, dthy = (cs.x * dFdy(cs.y) - cs.y * dFdy(cs.x)) / cl;
  float fw = (abs(dthx) + abs(dthy)) * N / 6.2831853;
  float amp = hasFib ? 1.0 - smoothstep(0.25, 0.7, fw) : 0.0;
  float u = fract(s) * 2.0 - 1.0;
  float bundle = sqrt(max(0.0, 1.0 - u * u));          // rounded fascicle, narrow groove between
  float tend = smoothstep(0.42, 0.62, diffuseColor.g);   // pale vertex colour = tendon
  kH = bundle * amp * uFib * 0.22;
  float groove = smoothstep(0.0, 0.45, bundle);
  diffuseColor.rgb *= mix(1.0, mix(mix(0.7, 1.03, groove), mix(0.9, 1.02, groove), tend), amp);
  diffuseColor.rgb *= mix(0.9, 1.05, wob);              // slow tonal drift
} else if (uSurf > 1.5 && uSurf < 2.5) {
  float p = kNoise(vWPos * 420.0);
  kH = p * 0.00012;
  diffuseColor.rgb *= mix(0.94, 1.02, p);
} else if (uSurf > 2.5) {
  float p = kNoise(vWPos * 1800.0);
  kH = p * 0.00004;
}`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
if (uSurf > 0.5) normal = kBump(-vViewPosition, normal, kH);`)
      .replace('#include <opaque_fragment>', `if (uRim > 0.0) {
  float fr = pow(1.0 - abs(dot(normalize(vViewPosition), normal)), 2.2);
  outgoingLight += uRimColor * fr * uRim;
  diffuseColor.a = clamp(diffuseColor.a + fr * uRim * 0.6 * (1.0 - diffuseColor.a), 0.0, 1.0);
}
#include <opaque_fragment>`)
      .replace('#include <dithering_fragment>', `#include <dithering_fragment>
if (uCapOn > 0.5 && !gl_FrontFacing) {
  vec3 c = uCap;
  if (uPattern > 0.5 && uPattern < 1.5) { float e = kCell(vWPos * 240.0); c *= mix(0.6, 1.0, smoothstep(0.02, 0.1, e)); }
  else if (uPattern > 1.5 && uPattern < 2.5) { float e = kCell(vWPos * 1150.0); c = mix(c * 0.7, c, smoothstep(0.03, 0.12, e)); }
  else if (uPattern > 2.5) { float e = kCell(vWPos * 700.0); c = mix(vec3(0.93, 0.89, 0.8), c, smoothstep(0.03, 0.1, e)); }
  gl_FragColor = linearToOutputTexel(vec4(c, 1.0));
}`);
  };
  m.customProgramCacheKey = () => SHADER_KEY;
  return m;
}

// ─── 2.3 Geometry kit ─────────────────────────────────────────────────────
function prep(g) { let n = g.index ? g.toNonIndexed() : g; if (n.attributes.uv) n.deleteAttribute('uv'); if (n.attributes.uv1) n.deleteAttribute('uv1'); if (n.attributes.fib) n.deleteAttribute('fib'); return n; }
function merge(list) { const gs = list.filter(Boolean).map(prep); return gs.length === 1 ? gs[0] : mergeGeometries(gs, false); }
function ell(rx, ry, rz, c, seg = 14) { const g = new THREE.SphereGeometry(1, seg, Math.max(8, Math.round(seg * 0.7))); g.scale(rx, ry, rz); g.translate(c.x, c.y, c.z); return g; }
function orientTo(g, a, b) {
  const d = b.clone().sub(a); const L = d.length();
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(V(0, 1, 0), d.normalize()));
  g.translate(a.x, a.y, a.z); return L;
}
function cyl(a, b, r1, r2 = r1, seg = 12) {   // r1 at a, r2 at b
  const L = a.distanceTo(b); const g = new THREE.CylinderGeometry(r2, r1, L, seg, 1); g.translate(0, L / 2, 0); orientTo(g, a, b); return g;
}
function latheBone(a, b, radii, seg = 16) {     // smooth radius profile from a to b
  const L = a.distanceTo(b);
  const ctrl = radii.map((r, i) => new THREE.Vector2(r, (L * i) / (radii.length - 1)));
  const pts = new THREE.SplineCurve(ctrl).getPoints(Math.max(16, radii.length * 5));
  pts.unshift(new THREE.Vector2(0.0001, 0)); pts.push(new THREE.Vector2(0.0001, L));
  const g = new THREE.LatheGeometry(pts, seg); orientTo(g, a, b); return g;
}
function torusAt(c, R, r, axis, arc = Math.PI * 2) {
  const g = new THREE.TorusGeometry(R, r, 8, 24, arc);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(V(0, 0, 1), axis.clone().normalize()));
  g.translate(c.x, c.y, c.z); return g;
}
function plate(outline, thick) {                 // a thin flat bone (scapula) from a 3D outline
  const p0 = outline[0], u = outline[1].clone().sub(p0).normalize();
  const n = outline[1].clone().sub(p0).cross(outline[Math.floor(outline.length / 2)].clone().sub(p0)).normalize();
  const v = n.clone().cross(u);
  const shape = new THREE.Shape(outline.map(p => { const d = p.clone().sub(p0); return new THREE.Vector2(d.dot(u), d.dot(v)); }));
  const g = new THREE.ExtrudeGeometry(shape, { depth: thick, bevelEnabled: true, bevelThickness: thick * 0.4, bevelSize: thick * 0.5, bevelSegments: 2, curveSegments: 6 });
  g.translate(0, 0, -thick / 2);
  const m = new THREE.Matrix4().makeBasis(u, v, n).setPosition(p0);
  g.applyMatrix4(m); return g;
}

// ─── 2.4 Sweep: a variable-section tube along a curve (muscles, nerves, vessels, skin, ribs)
const _p = V(), _t = V(), _n = V(), _b = V(), _r = V(), _c = V();
function makeSweepGeometry(S, R, hollow, colorAt) {
  const rings = S + 1, layers = hollow ? 2 : 1, nv = rings * R * layers + (hollow ? 0 : 2);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(nv * 3), 3).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(nv * 3), 3).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('fib', new THREE.BufferAttribute(new Float32Array(nv * 4), 4).setUsage(THREE.DynamicDrawUsage));   // fibre coordinates for the tissue shader
  const idx = [], ri = (L, i, j) => L * rings * R + i * R + (((j % R) + R) % R);
  for (let i = 0; i < S; i++) for (let j = 0; j < R; j++) {
    idx.push(ri(0, i, j), ri(0, i, j + 1), ri(0, i + 1, j), ri(0, i + 1, j), ri(0, i, j + 1), ri(0, i + 1, j + 1));
    if (hollow) idx.push(ri(1, i, j), ri(1, i + 1, j), ri(1, i, j + 1), ri(1, i + 1, j), ri(1, i + 1, j + 1), ri(1, i, j + 1));
  }
  if (hollow) {
    for (let j = 0; j < R; j++) {
      idx.push(ri(0, 0, j), ri(1, 0, j), ri(0, 0, j + 1), ri(0, 0, j + 1), ri(1, 0, j), ri(1, 0, j + 1));
      idx.push(ri(0, S, j), ri(0, S, j + 1), ri(1, S, j), ri(0, S, j + 1), ri(1, S, j + 1), ri(1, S, j));
    }
  } else {
    const cs = rings * R, ce = cs + 1;
    for (let j = 0; j < R; j++) { idx.push(cs, ri(0, 0, j + 1), ri(0, 0, j)); idx.push(ce, ri(0, S, j), ri(0, S, j + 1)); }
  }
  geo.setIndex(idx);
  if (colorAt) {
    const col = new Float32Array(nv * 3);
    for (let L = 0; L < layers; L++) for (let i = 0; i <= S; i++) {
      const c = colorAt(i / S);
      for (let j = 0; j < R; j++) { const k = (L * rings * R + i * R + j) * 3; col[k] = c.r; col[k + 1] = c.g; col[k + 2] = c.b; }
    }
    if (!hollow) { const c0 = colorAt(0), c1 = colorAt(1), k = rings * R * 3; col.set([c0.r, c0.g, c0.b, c1.r, c1.g, c1.b], k); }
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  }
  return geo;
}
function sweepFill(geo, curve, S, R, profile, refAt, hollow, girth = 1) {
  const pos = geo.attributes.position.array, fib = geo.attributes.fib.array, rings = S + 1, L = curve.getLength();
  const ud = geo.userData, frames = ud.frames || (ud.frames = new Float32Array(rings * 14));   // per ring: centre, n, b, t, rx, rz
  const wrap = ud.wrap, fat = GIRTH.fat * (ud.fatK || 1);   // skin shrink-wrap: per-vertex radius scale over the tissue beneath, plus fat
  let hasPrev = false, rMax = 0; const prevN = V();
  for (let i = 0; i <= S; i++) {
    const t = i / S;
    curve.getPointAt(t, _p); curve.getTangentAt(t, _t).normalize();
    refAt(t, _r);
    _n.copy(_r).addScaledVector(_t, -_r.dot(_t));
    if (_n.lengthSq() < 1e-6) {
      if (hasPrev) _n.copy(prevN).addScaledVector(_t, -prevN.dot(_t));
      if (_n.lengthSq() < 1e-6) { _n.set(0, 0, 1).addScaledVector(_t, -_t.z); if (_n.lengthSq() < 1e-6) _n.set(1, 0, 0).addScaledVector(_t, -_t.x); }
    }
    _n.normalize(); prevN.copy(_n); hasPrev = true;
    _b.crossVectors(_t, _n);
    const pr = profile(t, t * L, L), rx = pr[0] * girth, rz = pr[1] * girth;
    rMax = Math.max(rMax, (rx + rz) / 2);
    _c.copy(_p).addScaledVector(_n, pr[2] || 0).addScaledVector(_b, pr[3] || 0);
    frames.set([_c.x, _c.y, _c.z, _n.x, _n.y, _n.z, _b.x, _b.y, _b.z, _t.x, _t.y, _t.z, rx, rz], i * 14);
    for (let j = 0; j < R; j++) {
      const th = (j / R) * Math.PI * 2, cs = Math.cos(th), sn = Math.sin(th);
      let kx = rx, kz = rz;
      if (wrap) {
        const w = wrap[i * R + j];
        if (w > 0) {   // hug the tissue (plus fat), but keep 15% of the drawn fullness where the tissue sits deeper
          const base = w * GIRTH.muscle + fat / ((rx + rz) / 2), k = Math.max(base, 0.15 + 0.85 * base);
          kx = rx * k; kz = rz * k;
        }
      }
      const ox = _n.x * cs * kx + _b.x * sn * kz, oy = _n.y * cs * kx + _b.y * sn * kz, oz = _n.z * cs * kx + _b.z * sn * kz;
      const k = (i * R + j) * 3, q = (i * R + j) * 4;
      pos[k] = _c.x + ox; pos[k + 1] = _c.y + oy; pos[k + 2] = _c.z + oz;
      fib[q] = t * L; fib[q + 1] = cs; fib[q + 2] = sn;
      if (hollow) {
        const k2 = ((rings + i) * R + j) * 3, q2 = ((rings + i) * R + j) * 4, f = 1 - hollow;
        pos[k2] = _c.x + ox * f; pos[k2 + 1] = _c.y + oy * f; pos[k2 + 2] = _c.z + oz * f;
        fib[q2] = t * L; fib[q2 + 1] = cs; fib[q2 + 2] = sn;
      }
    }
    if (!hollow && (i === 0 || i === S)) { const k = (rings * R + (i === 0 ? 0 : 1)) * 3; pos[k] = _c.x; pos[k + 1] = _c.y; pos[k + 2] = _c.z; }
  }
  // bundles around the circumference: fixed per structure (set at rest) so the stripes never jump while it moves
  if (geo.userData.fibN == null) geo.userData.fibN = Math.max(6, Math.round(Math.PI * 2 * rMax / (geo.userData.fibSpacing || 0.0021)));
  for (let q = 3; q < fib.length; q += 4) fib[q] = geo.userData.fibN;
  geo.attributes.fib.needsUpdate = true;
  geo.attributes.position.needsUpdate = true;
  geo.computeVertexNormals();
  geo.attributes.normal.needsUpdate = true;
  geo.computeBoundingSphere(); geo.computeBoundingBox();
}
function curveThrough(pts) {
  return pts.length === 2 ? new THREE.LineCurve3(pts[0].clone(), pts[1].clone()) : new THREE.CatmullRomCurve3(pts.map(p => p.clone()), false, 'centripetal');
}
// static sweep in world coordinates (ribs, clavicle, mandible…)
function staticSweep(ptsW, profile, ref = V(0, 1, 0), S = 24, R = 10) {
  const geo = makeSweepGeometry(S, R, 0, null);
  sweepFill(geo, curveThrough(ptsW), S, R, profile, (t, out) => out.copy(ref), 0);
  return geo;
}
// Body build: skin (subcutaneous fat) and muscle girth follow body mass; bones keep their size.
// At fixed height, mass ∝ girth², so the envelope scales with √(m/70). Muscle changes far less than fat.
// The shrink-wrapped skin sits one fat layer above the tissue: ~1 cm at 70 kg, ~0.5 cm lean, ~2.5 cm at 130 kg.
const GIRTH = { skin: 1, muscle: 1, fat: 0.0095 };
function setBuild(mass) {
  GIRTH.skin = Math.max(0.9, Math.sqrt(mass / 70)); GIRTH.muscle = Math.pow(mass / 70, 0.18);
  GIRTH.fat = 0.005 + 0.0113 * Math.max(0, mass / 70 - 0.6);
}
// dynamic sweep following anchors that ride on the skeleton
class Sweep {
  constructor(o) {
    this.anchors = o.anchors; this.S = o.S ?? 36; this.R = o.R ?? 12; this.hollow = o.hollow || 0;
    this.profileFn = o.profile; this.colorAt = o.colorAt || null;
    this.refMode = o.ref ? 'out' : 'anchors';
    if (o.ref) {                          // a world-rest vector re-expressed in the first anchor's frame
      this.refFrame = this.anchors[0].parent;
      this.refFrame.updateMatrixWorld(true);
      const q = this.refFrame.getWorldQuaternion(new THREE.Quaternion()).invert();
      this.refLocal = o.ref.clone().normalize().applyQuaternion(q);
    }
    this.geometry = makeSweepGeometry(this.S, this.R, this.hollow, this.colorAt);
    this.last = new Float32Array(this.anchors.length * 3).fill(NaN);
    this.bulge = 1; this.restLength = null; this.length = 0;
    this._pts = this.anchors.map(() => V()); this._refs = this.anchors.map(() => V()); this._fr = new Float32Array(this.anchors.length);
    this._q = new THREE.Quaternion();
  }
  polyLength() { let L = 0; for (let i = 1; i < this._pts.length; i++) L += this._pts[i].distanceTo(this._pts[i - 1]); return L; }
  currentLength() {   // fresh path length without touching the change cache
    const a = V(), b = V(); let L = 0; this.anchors[0].getWorldPosition(a);
    for (let i = 1; i < this.anchors.length; i++) { this.anchors[i].getWorldPosition(b); L += a.distanceTo(b); a.copy(b); }
    return L;
  }
  readAnchors() {
    let changed = false;
    this.anchors.forEach((a, i) => {
      a.getWorldPosition(this._pts[i]);
      const k = i * 3, p = this._pts[i];
      if (Math.abs(p.x - this.last[k]) > 1e-7 || Math.abs(p.y - this.last[k + 1]) > 1e-7 || Math.abs(p.z - this.last[k + 2]) > 1e-7 || Number.isNaN(this.last[k])) changed = true;
      this.last[k] = p.x; this.last[k + 1] = p.y; this.last[k + 2] = p.z;
    });
    return changed;
  }
  update(force = false) {
    const changed = this.readAnchors();
    if (!changed && !force) return false;
    const pl = this.polyLength();
    if (this.restLength == null) this.restLength = pl;
    this.length = pl;
    this.bulge = clamp(Math.pow(this.restLength / Math.max(pl, 1e-4), 0.55), 0.8, 1.38);
    let refAt;
    if (this.refMode === 'out') {
      const r = this.refLocal.clone().applyQuaternion(this.refFrame.getWorldQuaternion(this._q));
      refAt = (t, out) => out.copy(r);
    } else {
      let acc = 0; this._fr[0] = 0;
      for (let i = 1; i < this._pts.length; i++) { acc += this._pts[i].distanceTo(this._pts[i - 1]); this._fr[i] = acc; }
      for (let i = 0; i < this._pts.length; i++) {
        this._fr[i] /= Math.max(acc, 1e-6);
        this._refs[i].set(1, 0, 0).applyQuaternion(this.anchors[i].parent.getWorldQuaternion(this._q));
      }
      refAt = (t, out) => {
        let k = 0; while (k < this._fr.length - 2 && t > this._fr[k + 1]) k++;
        const span = Math.max(this._fr[k + 1] - this._fr[k], 1e-6), f = clamp((t - this._fr[k]) / span, 0, 1);
        out.copy(this._refs[k]).lerp(this._refs[k + 1], f);
      };
    }
    const girth = this.geometry.userData.wrap ? 1 : GIRTH[this.struct?.kind] ?? 1;   // a wrapped skin takes its build from the fat layer
    sweepFill(this.geometry, curveThrough(this._pts), this.S, this.R, this.profileFn, refAt, this.hollow, girth);
    this.filled = true;   // freshly drawn: blendSkin has to melt its joins again
    return true;
  }
}

// A broad thin muscle (platysma): a tube sweep can only be a strap of one width along one line, so a sheet is drawn over a grid
// of anchors instead. cols[j] runs origin to insertion like a slip's path; the cols lie side by side. The middle one doubles as
// the line of pull, so length and picking treat a sheet like any other slip.
class Sheet extends Sweep {
  constructor(o) {
    super({ anchors: o.cols[o.cols.length >> 1], S: o.S, R: o.R, colorAt: o.colorAt });
    this.grid = o.cols; this.thick = o.thick; this.fray = o.fray || (() => 0); this.flip = o.flip ? -1 : 1;
    // no end caps: the rim tapers to nothing, and a cap fan would span the curve of the jaw. The mirrored side winds the other way
    const ix = Array.from(this.geometry.index.array.slice(0, this.S * this.R * 6));
    if (o.flip) for (let k = 0; k < ix.length; k += 3) [ix[k], ix[k + 1]] = [ix[k + 1], ix[k]];
    this.geometry.setIndex(ix);
    this._g = o.cols.map(c => c.map(() => V())); this._row = o.cols[0].map(() => V());
    this._s = new Float32Array((this.S + 1) * (this.R / 2 + 1) * 3);   // the middle surface, S + 1 rings of R / 2 + 1 points
  }
  update(force = false) {
    let changed = this.readAnchors();
    this.grid.forEach((c, j) => c.forEach((a, i) => { a.getWorldPosition(_p); if (_p.distanceToSquared(this._g[j][i]) > 1e-14) { this._g[j][i].copy(_p); changed = true; } }));
    if (!changed && !force) return false;
    this.length = this.polyLength(); if (this.restLength == null) this.restLength = this.length;
    const { S, R, _g: C, _row: row, _s: M } = this, H = R / 2, W = H + 1, nc = C.length, nr = row.length, geo = this.geometry, ud = geo.userData;
    const pos = geo.attributes.position.array, fib = geo.attributes.fib.array;
    const cr = f => [(-f + 2 * f * f - f * f * f) / 2, (2 - 5 * f * f + 3 * f * f * f) / 2, (f + 4 * f * f - 3 * f * f * f) / 2, (f * f * f - f * f) / 2];   // Catmull-Rom weights
    for (let k = 0; k < W; k++) {
      const u = k / H, x = u * (nc - 1), c0 = Math.min(nc - 2, Math.floor(x)), wc = cr(x - c0), t0 = this.fray(u);
      row.forEach((q, r) => { q.set(0, 0, 0); for (let m = 0; m < 4; m++) q.addScaledVector(C[clamp(c0 - 1 + m, 0, nc - 1)][r], wc[m]); });
      for (let i = 0; i <= S; i++) {
        const y = (t0 + (1 - t0) * i / S) * (nr - 1), r0 = Math.min(nr - 2, Math.floor(y)), wr = cr(y - r0);
        _c.set(0, 0, 0); for (let m = 0; m < 4; m++) _c.addScaledVector(row[clamp(r0 - 1 + m, 0, nr - 1)], wr[m]);
        _c.toArray(M, (i * W + k) * 3);
      }
    }
    // each ring is a flattened loop: out along the front face (front edge to back edge), home along the deep face
    const at = (i, k, v) => v.fromArray(M, (clamp(i, 0, S) * W + clamp(k, 0, H)) * 3), half = this.thick / 2 * GIRTH.muscle;
    for (let i = 0; i <= S; i++) for (let j = 0; j < R; j++) {
      const k = j <= H ? j : R - j, q = i * R + j, th = j / R * Math.PI * 2;
      _n.crossVectors(at(i, k + 1, _t).sub(at(i, k - 1, _r)), at(i + 1, k, _b).sub(at(i - 1, k, _p))).normalize();
      const rim = Math.min(1, 6 * k / H, 6 * (H - k) / H, 8 * i / S, 8 * (S - i) / S);   // thins out to every edge
      at(i, k, _c).addScaledVector(_n, (j <= H ? 1 : -1) * this.flip * half * Math.sqrt(rim)).toArray(pos, q * 3);
      fib[q * 4] = i / S * this.length; fib[q * 4 + 1] = Math.cos(th); fib[q * 4 + 2] = Math.sin(th);
    }
    for (const c of [0, 1]) at(c ? S : 0, H >> 1, _c).toArray(pos, ((S + 1) * R + c) * 3);   // unused cap centres: keep them on the sheet so the bounds stay right
    if (ud.fibN == null) { let w = 0; for (let k = 0; k < H; k++) w += at(S >> 1, k, _p).distanceTo(at(S >> 1, k + 1, _c)); ud.fibN = Math.max(6, Math.round(2 * w / (ud.fibSpacing || 0.0021))); }
    for (let q = 3; q < fib.length; q += 4) fib[q] = ud.fibN;
    geo.attributes.fib.needsUpdate = geo.attributes.position.needsUpdate = true;
    geo.computeVertexNormals(); geo.attributes.normal.needsUpdate = true;
    geo.computeBoundingSphere(); geo.computeBoundingBox();
    return true;
  }
}

// ─── 2.5 Registry ─────────────────────────────────────────────────────────
const STRUCT = new Map();       // id → structure record
const SWEEPS = [];
const tissueRoot = new THREE.Group(); tissueRoot.name = 'soft-tissue'; scene.add(tissueRoot);
const body = new THREE.Group(); body.name = 'body'; scene.add(body);
function defStruct(o) {
  const st = Object.assign({ meshes: [], mats: [], sweeps: [], innerMeshes: [] }, o);
  STRUCT.set(st.id, st); return st;
}
function matFor(st, key) {
  st._m = st._m || {};
  if (!st._m[key]) { st._m[key] = tissueMaterial(TISSUE[key]); st.mats.push(st._m[key]); }
  return st._m[key];
}
function attachMesh(frame, geo, st, key, extra = {}) {
  frame.updateMatrixWorld(true);
  const real = key === 'bone' ? realBone(st.id) : key === 'tooth' ? realBone(st.id + '#teeth') : null;
  if (real) geo = real; else geo.applyMatrix4(frame.matrixWorld.clone().invert());
  geo.computeBoundingSphere(); geo.computeBoundingBox();
  const m = new THREE.Mesh(geo, matFor(st, key));
  m.userData.sid = st.id; m.userData.region = extra.region || st.region;
  if (TISSUE[key].inner) { m.userData.inner = true; m.visible = false; st.innerMeshes.push(m); }
  Object.assign(m.userData, extra);
  frame.add(m); return m;
}
function addSweepMesh(st, sw, key, extra = {}) {
  sw.geometry.userData.fibSpacing = TISSUE[key].fib;
  const m = new THREE.Mesh(sw.geometry, matFor(st, key));
  m.userData.sid = st.id; m.userData.region = extra.region || st.region; Object.assign(m.userData, extra);
  m.matrixAutoUpdate = false; tissueRoot.add(m);
  sw.mesh = m; sw.struct = st; st.sweeps.push(sw); SWEEPS.push(sw);
  return m;
}

// ─── 2.6 The rig: pivots (joints) and frames (bones) ──────────────────────
const FR = { C: {}, R: {}, L: {} };
const VERT = {};
function pivot(name, parent, wp, absTiltX = 0) {
  parent.updateMatrixWorld(true);
  const g = new THREE.Group(); g.name = name;
  g.position.copy(parent.worldToLocal(wp.clone()));
  const abs = new THREE.Quaternion().setFromAxisAngle(V(1, 0, 0), absTiltX * DEG);
  const pq = parent.getWorldQuaternion(new THREE.Quaternion()).invert();
  g.quaternion.copy(pq.multiply(abs));
  g.userData.base = g.quaternion.clone(); g.userData.dofQ = [];
  parent.add(g); g.updateMatrixWorld(true);
  return g;
}
function anchorAt(frame, wp) {
  frame.updateMatrixWorld(true);
  const o = new THREE.Object3D(); o.position.copy(frame.worldToLocal(wp.clone())); frame.add(o); o.updateMatrixWorld(true); return o;
}
function frameOf(name, side) { return FR[side]?.[name] || FR.C[name]; }
function mkAnchor(spec, side) {
  const s = side === 'R' ? -1 : 1, [f, x, y, z] = spec;
  if (f[0] === '@') { const v = VERT[f.slice(1)]; return anchorAt(v.pivot, v.center.clone().add(V(x * s, y, z))); }
  return anchorAt(frameOf(f, side), V(x * s, y, z));
}
const COM = { C: {}, R: {}, L: {} };     // centre-of-mass and load anchors
const POINTS = { C: {}, R: {}, L: {} };  // useful world rest points

const pelvisF = pivot('pelvis', body, V(0, 0.95, 0));
FR.C.pelvis = pelvisF;

// Vertebral column: each pivot sits at the bottom of its disc; tilt builds the curves.
const SPINE_DEF = [
  ['L5', 'L', 0.036, 0.024, 15], ['L4', 'L', 0.036, 0.024, 8], ['L3', 'L', 0.036, 0.023, 0], ['L2', 'L', 0.036, 0.022, -6], ['L1', 'L', 0.035, 0.021, -10],
  ['T12', 'T', 0.023, 0.02, -10], ['T11', 'T', 0.023, 0.019, -9], ['T10', 'T', 0.022, 0.018, -7], ['T9', 'T', 0.022, 0.0175, -5], ['T8', 'T', 0.022, 0.017, -3],
  ['T7', 'T', 0.022, 0.0165, -1], ['T6', 'T', 0.022, 0.016, 1], ['T5', 'T', 0.022, 0.0155, 3], ['T4', 'T', 0.022, 0.015, 6], ['T3', 'T', 0.022, 0.0145, 9],
  ['T2', 'T', 0.022, 0.014, 12], ['T1', 'T', 0.022, 0.0135, 15],
  ['C7', 'C', 0.018, 0.012, 14], ['C6', 'C', 0.017, 0.0115, 9], ['C5', 'C', 0.017, 0.011, 4], ['C4', 'C', 0.017, 0.011, 0], ['C3', 'C', 0.017, 0.0105, -4],
  ['C2', 'C', 0.02, 0.0105, -8], ['C1', 'C', 0.016, 0.0105, -10],
];
{
  let parent = pelvisF, wp = V(0, 1.025, -0.045);
  for (const [id, type, h, rb, tilt] of SPINE_DEF) {
    const pv = pivot(id, parent, wp, tilt);
    const hd = type === 'L' ? 0.009 : 0.005, hb = h - hd;
    const rc = type === 'L' ? 0.0115 : type === 'T' ? 0.0085 : 0.0095;
    VERT[id] = { id, type, h, hd, hb, rb, rc, pivot: pv, center: pv.localToWorld(V(0, hd + hb / 2, 0)) };
    FR.C[id] = pv;
    wp = pv.localToWorld(V(0, h, 0)); parent = pv;
  }
  FR.C.thorax = FR.C.T12;
  const headF = pivot('head', parent, wp, 0);
  FR.C.head = headF; POINTS.C.AO = wp.clone();
}
const AO = POINTS.C.AO;

// Limb pivots (all world-aligned at rest so DOF axes are anatomical axes)
for (const sd of SIDES) {
  const s = sd.s, F = FR[sd.k], P = POINTS[sd.k];
  P.AC = V(0.165 * s, 1.465, 0.0); P.GH = V(0.185 * s, 1.405, -0.025); P.E = V(0.19 * s, 1.105, -0.03);
  P.RH = V(0.21 * s, 1.095, -0.025); P.UH = V(0.172 * s, 0.868, -0.03); P.W = V(0.195 * s, 0.858, -0.027);
  P.H = V(0.085 * s, 0.92, 0.01); P.K = V(0.09 * s, 0.49, 0.0); P.A = V(0.08 * s, 0.085, -0.005); P.ST = V(0.08 * s, 0.058, -0.006);
  F.scap = pivot('scap' + sd.k, FR.C.thorax, P.AC);
  F.hum = pivot('hum' + sd.k, F.scap, P.GH);
  F.elb = pivot('elb' + sd.k, F.hum, P.E);
  F.rad = pivot('rad' + sd.k, F.elb, P.RH);
  F.rad.userData.axis = P.UH.clone().sub(P.RH).normalize();
  F.hand = pivot('hand' + sd.k, F.rad, P.W);
  F.fem = pivot('fem' + sd.k, pelvisF, P.H);
  F.tib = pivot('tib' + sd.k, F.fem, P.K);
  F.foot = pivot('foot' + sd.k, F.tib, P.A);
  F.foot2 = pivot('foot2' + sd.k, F.foot, P.ST);
  // fingers: [name, MC base x, MC head y, phalanx lengths]
  F.fingers = [];
  const FING = [['Index', 0.207, 0.752, [0.04, 0.025, 0.018]], ['Middle', 0.195, 0.75, [0.045, 0.028, 0.019]], ['Ring', 0.184, 0.754, [0.042, 0.027, 0.019]], ['Little', 0.173, 0.758, [0.033, 0.019, 0.016]]];
  FING.forEach(([nm, x, yh, lens], fi) => {
    const head = V(x * s, yh, -0.022);
    const mcp = pivot(`mcp${fi}${sd.k}`, F.hand, head);
    const pip = pivot(`pip${fi}${sd.k}`, mcp, head.clone().add(V(0, -lens[0], 0.001)));
    const dip = pivot(`dip${fi}${sd.k}`, pip, head.clone().add(V(0, -lens[0] - lens[1], 0.0015)));
    F.fingers.push({ nm, n: fi + 2, x, yh, lens, head, mcp, pip, dip, axis: [-1, 0, 0] });
  });
  const tHead = V(0.233 * s, 0.787, -0.006), tDir = V(0.3 * s, -1, 0.42).normalize();
  const tm = pivot(`tmcp${sd.k}`, F.hand, tHead);
  const tip = pivot(`tip${sd.k}`, tm, tHead.clone().addScaledVector(tDir, 0.031));
  F.thumb = { head: tHead, dir: tDir, mcp: tm, ip: tip, lens: [0.031, 0.024], axis: [-0.45, 0, -s] };
}

// ─── 2.7 Bones ────────────────────────────────────────────────────────────
function boneStruct(id, base, info, region, side, extra = {}) {
  return defStruct(Object.assign({ id, base, kind: 'bone', layer: 'bone', region, side, info }, extra));
}
function longBoneInner(st, frame, a, b, rMed, ends) {
  attachMesh(frame, cyl(lerpV(a, b, 0.22), lerpV(a, b, 0.8), rMed, rMed, 12), st, 'marrowY');
  if (ends) for (const e of ends) attachMesh(frame, ell(e[1], e[2], e[3], e[0], 12), st, 'spongy');
}

// vertebrae + discs
// Each vertebra: waisted body (kidney-shaped in the lumbar spine), pedicles, an arch of laminae round the canal, articular processes,
// transverse processes and a spinous process that differs by region (long and tile-like in T4-T9, blade-like in L, bifid in C3-C6).
// Body width/depth follow published CT/cadaver means (thoracic width 2.6-4.2 cm, depth 1.7-3.0 cm; lumbar width 4.3-5.1 cm, depth 3.0-3.3 cm).
const TRUNK_SPANG = { T1: 18, T2: 28, T3: 38, T4: 48, T5: 55, T6: 58, T7: 58, T8: 56, T9: 50, T10: 38, T11: 22, T12: 10 };   // spinous process, degrees below horizontal
function trunkVertBody(wx, wz, hb, seg, kidney) {
  const N = 10, mid = []; for (let j = 0; j <= N; j++) { const u = j / N; mid.push(new THREE.Vector2(j === 0 || j === N ? 0.0001 : 0.88 + 0.12 * Math.pow(Math.abs(2 * u - 1), 2.2) + 0.05 * (u < 0.1 || u > 0.9 ? 1 : 0), u * hb)); }
  const g = new THREE.LatheGeometry(mid, seg);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    let x = p.getX(i) * wx, z = p.getZ(i) * wz;
    if (kidney && z < 0) z += kidney * wz * Math.max(0, 1 - (x / wx) * (x / wx) * 1.8);   // concave back wall
    p.setXYZ(i, x, p.getY(i), z);
  }
  g.computeVertexNormals(); return g;
}
function trunkVertArch(rc, tt, h, zc, y0, a0 = 168, a1 = 372) {   // laminae: an annular sector round the canal, extruded vertically
  const outer = [], inner = [];
  for (let a = a0; a <= a1; a += 12) { const ph = a * DEG; outer.push(new THREE.Vector2((rc + tt) * Math.cos(ph), -(zc + (rc + tt) * Math.sin(ph)))); inner.push(new THREE.Vector2(rc * Math.cos(ph), -(zc + rc * Math.sin(ph)))); }
  const shape = new THREE.Shape([...outer, ...inner.reverse()]);
  const g = new THREE.ExtrudeGeometry(shape, { depth: h, bevelEnabled: false, curveSegments: 1 });
  g.rotateX(-Math.PI / 2); g.translate(0, y0, 0); return g;
}
{
  const VINFO = {
    C1: 'Atlas: a ring with no body that carries the skull (named after Atlas holding up the sky). The "yes" nod happens above it.',
    C2: 'Axis: its peg (dens) projects up into the atlas. About half of all neck rotation, the "no" movement, happens at C1–C2.',
    C7: 'Vertebra prominens: its long spinous process is the bump you feel at the base of the neck.',
  };
  for (const [id, type, h, rb] of SPINE_DEF) {
    const v = VERT[id], pv = v.pivot, hd = v.hd, hb = v.hb, yc = hd + hb / 2, rc = v.rc;
    const n = +id.slice(1), region = type === 'C' ? 'head' : type === 'T' ? 'thorax' : 'core';
    const tname = type === 'C' ? 'Cervical' : type === 'T' ? 'Thoracic' : 'Lumbar';
    const info = {
      name: `${id} vertebra`, latin: `Vertebra ${tname.toLowerCase()}is ${n}`, type: `Irregular bone · ${tname} vertebra`,
      plain: VINFO[id] || (type === 'L' ? 'A lumbar vertebra: the biggest and strongest, carrying the weight of everything above.' : type === 'T' ? 'A thoracic vertebra: it carries a pair of ribs and has a long spine pointing down like a roof tile.' : 'A cervical vertebra: small and light, with holes in its transverse processes for the vertebral arteries.'),
      landmarks: type === 'C' ? 'Body, vertebral foramen, bifid spinous process, transverse foramina (vertebral artery), facet joints.' : type === 'T' ? 'Heart-shaped body, costal facets for the rib heads, long downward spinous process, transverse costal facets.' : 'Large kidney-shaped body, thick pedicles, hatchet-shaped spinous process, mammillary processes.',
      joints: `Intervertebral disc below (nucleus pulposus inside the annulus fibrosus); facet (zygapophyseal) joints with ${type === 'L' && n === 5 ? 'the sacrum' : 'its neighbours'}.`,
      clinical: type === 'L' ? 'L4–L5 and L5–S1 discs herniate most often, pressing on the L5 or S1 root ("sciatica"). The cord ends at L1–L2, so lumbar punctures are done lower.' : type === 'C' ? 'C5–C6 and C6–C7 are the commonest levels for neck disc problems and fractures.' : 'Ribs and the sternum make the thoracic spine the stiffest region; osteoporotic wedge fractures cause a stoop (kyphosis).',
      fact: `Part of the 24 movable vertebrae: 7 cervical, 12 thoracic, 5 lumbar. ${type === 'C' ? 'Almost every mammal, giraffe included, has 7 neck vertebrae.' : ''}`,
    };
    const st = boneStruct(`vert.${id}`, 'vertebra', info, region, 'C', { label: id });
    const L = type === 'L', T = type === 'T', Cv = type === 'C';
    const wx = rb * (L ? 1.07 : T ? 1.0 : 1.06), wz = rb * (L ? 0.78 : T ? 0.82 : 0.78);
    const zc = -(rb + rc * 0.85), tt = L ? 0.0050 : T ? 0.0036 : 0.0028, lamH = hb * (L ? 0.78 : T ? 0.76 : 0.68);
    const gs = [];
    if (id !== 'C1') { const b = trunkVertBody(wx, wz, hb, 20, L ? 0.2 : T ? 0.14 : 0.1); b.translate(0, hd, 0); gs.push(b); }
    gs.push(trunkVertArch(rc, tt, lamH, zc, yc - lamH / 2, id === 'C1' ? 4 : 168, id === 'C1' ? 356 : 372));
    for (const sx of [-1, 1]) {
      const pr = L ? 0.0056 : T ? 0.0040 : 0.0030;
      if (id !== 'C1') gs.push(cyl(V(sx * wx * 0.6, yc + hb * 0.12, -wz * 0.72), V(sx * (rc + tt * 0.5), yc + hb * 0.08, zc + rc * 0.45), pr, pr * 0.85, 8));   // pedicle
      // articular processes: superior (above the lamina) and inferior (below, slightly behind)
      gs.push(ell(L ? 0.0046 : 0.0040, L ? 0.0072 : 0.0050, L ? 0.0046 : 0.0040, V(sx * (rc + tt + (L ? 0.0012 : 0.0006)), yc + lamH / 2 + 0.0008, zc - rc * 0.1 + (L ? 0.0 : 0.002)), 8));
      gs.push(ell(L ? 0.0042 : 0.0038, L ? 0.0066 : 0.0046, L ? 0.0044 : 0.0038, V(sx * (rc + tt * 0.4), yc - lamH / 2 - 0.0012, zc - rc - tt * 0.5 + 0.001), 8));
      // transverse process
      const base = V(sx * (rc + tt * 0.6), yc + (T ? 0.002 : 0), zc - (Cv ? 0 : rc * 0.35));
      const tip = Cv ? base.clone().add(V(sx * (id === 'C7' ? 0.020 : 0.0155), -0.0015, 0.003)) : T ? base.clone().add(V(sx * 0.025, 0.002, -0.0072)) : base.clone().add(V(sx * 0.030, -0.0015, -0.0042));
      if (id !== 'C1') gs.push(staticSweep([base, lerpV(base, tip, 0.5), tip], t => T ? [0.0046 - 0.0006 * t, 0.0042 - 0.0006 * t] : L ? [0.0036 - 0.0014 * t, 0.0026 - 0.0008 * t] : [0.0034, 0.0030 - 0.0006 * t], V(0, 1, 0), 6, 8));
      else gs.push(ell(0.0075, 0.0062, 0.0085, V(sx * 0.0178, yc, zc + 0.014), 10), staticSweep([V(sx * 0.0095, yc, zc - 0.002), V(sx * 0.024, yc, zc + 0.002), V(sx * 0.030, yc, zc + 0.002)], () => [0.0030, 0.0030], V(0, 1, 0), 6, 8));
      if (T) gs.push(ell(0.0052, 0.0050, 0.0050, tip.clone().add(V(sx * 0.0008, 0, 0.0016)), 8),                                  // costal facet at the tip
        ell(0.0034, 0.0042, 0.0034, V(sx * wx * 0.93, hd + hb * 0.86, -wz * 0.5), 8), ell(0.0030, 0.0036, 0.0030, V(sx * wx * 0.93, hd + hb * 0.12, -wz * 0.5), 8));   // demifacets
      if (Cv && id !== 'C1') gs.push(ell(0.0030, 0.0036, 0.0066, V(sx * wx * 0.86, hd + hb * 0.97, -wz * 0.05), 8));            // uncinate processes
    }
    // spinous process
    const back = V(0, yc, zc - rc - tt + 0.0006);
    if (id === 'C1') gs.push(ell(0.0030, 0.0030, 0.0042, back.clone().add(V(0, 0, -0.0016)), 8));
    else {
      const ang = (L ? (n === 5 ? 4 : 9) : T ? TRUNK_SPANG[id] : id === 'C7' ? 20 : id === 'C2' ? 14 : 24) * DEG;
      const len = L ? (n === 5 ? 0.024 : 0.029) : T ? 0.030 + 0.001 * Math.sin(Math.PI * (n - 1) / 11) * 4 : id === 'C7' ? 0.030 : id === 'C2' ? 0.020 : 0.015;
      const dir = V(0, -Math.sin(ang), -Math.cos(ang));
      const lat = L ? 0.0036 : T ? 0.0030 : id === 'C7' ? 0.0030 : 0.0026, hv = L ? 0.0104 : T ? 0.0050 : Cv ? 0.0040 : 0.005;
      const sp = (off) => {
        const a = back.clone().add(V(off, 0, 0)), b = a.clone().addScaledVector(dir, len * (off ? 0.8 : 1));
        return staticSweep([a, lerpV(a, b, 0.5), b], t => [lat * (1 - 0.15 * t), hv * (L ? 1 - 0.1 * t : 1 - 0.35 * t)], V(1, 0, 0), 6, 8);
      };
      if (Cv && id !== 'C7' && id !== 'C2') gs.push(sp(-0.0034), sp(0.0034)); else gs.push(sp(0));
      if (id === 'C2') gs.push(cyl(V(0, hd + hb, 0.002), V(0, hd + hb + 0.016, 0.003), 0.0055, 0.004, 10));
    }
    const vm = new THREE.Mesh(realBone(st.id) || merge(gs), matFor(st, 'bone'));
    vm.userData.sid = st.id; vm.userData.region = region; pv.add(vm);
    // disc: a lens (annulus bulging at the rim), as wide as the body
    const dp = []; for (let j = 0; j <= 6; j++) { const u = j / 6; dp.push(new THREE.Vector2(j === 0 || j === 6 ? 0.0001 : 0.93 + 0.07 * Math.sin(Math.PI * u), 0.0003 + u * (hd - 0.0006))); }
    const dg = new THREE.LatheGeometry(dp, 20); dg.scale(wx * 1.02, 1, wz * 1.02);
    const disc = new THREE.Mesh(dg, matFor(st, 'disc'));
    disc.userData.sid = st.id; disc.userData.region = region; pv.add(disc);
    if (L || T) {
      const sg = cyl(V(0, hd + 0.002, 0), V(0, hd + hb - 0.002, 0), 1, 1, 12); sg.scale(wx * 0.72, 1, wz * 0.72);
      const sp = new THREE.Mesh(sg, matFor(st, 'spongy'));
      sp.userData.sid = st.id; sp.userData.inner = true; sp.visible = false; st.innerMeshes.push(sp); pv.add(sp);
    }
  }
}

// ── pelvis and lower-limb bones as distance fields (world metres, left side +x; the right side is the mirror image)
// Built on the joint centres the rig already uses (hip H, knee K), so the mechanics are unchanged.
function triSet(list) {   // precompute triangles [a, b, c] for sheetDist
  return list.map(([a, b, c]) => {
    const ba = b.clone().sub(a), cb = c.clone().sub(b), ac = a.clone().sub(c), n = ba.clone().cross(ac);
    return { a, b, c, ba, cb, ac, n, nba: ba.clone().cross(n), ncb: cb.clone().cross(n), nac: ac.clone().cross(n), ba2: ba.lengthSq(), cb2: cb.lengthSq(), ac2: ac.lengthSq(), n2: n.lengthSq() };
  });
}
function segD2(ux, uy, uz, px, py, pz, l2) { const h = Math.min(1, Math.max(0, (ux * px + uy * py + uz * pz) / l2)); return (ux * h - px) ** 2 + (uy * h - py) ** 2 + (uz * h - pz) ** 2; }
function sheetDist(x, y, z, T) {   // unsigned distance to a set of triangles (Quilez)
  let best = 1e9;
  for (const t of T) {
    const pax = x - t.a.x, pay = y - t.a.y, paz = z - t.a.z, pbx = x - t.b.x, pby = y - t.b.y, pbz = z - t.b.z, pcx = x - t.c.x, pcy = y - t.c.y, pcz = z - t.c.z;
    const s1 = Math.sign(t.nba.x * pax + t.nba.y * pay + t.nba.z * paz), s2 = Math.sign(t.ncb.x * pbx + t.ncb.y * pby + t.ncb.z * pbz), s3 = Math.sign(t.nac.x * pcx + t.nac.y * pcy + t.nac.z * pcz);
    let d;
    if (s1 + s2 + s3 < 2) d = Math.min(segD2(t.ba.x, t.ba.y, t.ba.z, pax, pay, paz, t.ba2), segD2(t.cb.x, t.cb.y, t.cb.z, pbx, pby, pbz, t.cb2), segD2(t.ac.x, t.ac.y, t.ac.z, pcx, pcy, pcz, t.ac2));
    else { const q = t.n.x * pax + t.n.y * pay + t.n.z * paz; d = q * q / t.n2; }
    if (d < best) best = d;
  }
  return Math.sqrt(best);
}
function roundBox(x, y, z, cx, cy, cz, bx, by, bz, r) {
  const qx = Math.abs(x - cx) - bx + r, qy = Math.abs(y - cy) - by + r, qz = Math.abs(z - cz) - bz + r;
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0), Math.max(qz, 0)) + Math.min(Math.max(qx, qy, qz), 0) - r;
}
function tarsalGeo(c, r) {   // a small tarsal as a rounded block
  const m = Math.min(...r) * 0.6, e = 0.003;
  return headSurface((x, y, z) => roundBox(x, y, z, c.x, c.y, c.z, r[0], r[1], r[2], m), headAxis(c.x - r[0] - e, c.x + r[0] + e, 0.0011), headAxis(c.y - r[1] - e, c.y + r[1] + e, 0.0011), headAxis(c.z - r[2] - e, c.z + r[2] + e, 0.0011), { c, r, m });
}
function mirrorGeo(g) {   // left-side geometry to the right side
  const m = g.clone(); m.scale(-1, 1, 1);
  const ix = m.index.array; for (let i = 0; i < ix.length; i += 3) { const t = ix[i + 1]; ix[i + 1] = ix[i + 2]; ix[i + 2] = t; }
  m.computeVertexNormals(); return m;
}
const LL_GEO = {};
function llGeo(name, s) {
  if (!LL_GEO[name]) LL_GEO[name] = LL_BUILD[name]();
  return s > 0 ? LL_GEO[name].clone() : mirrorGeo(LL_GEO[name]);
}
// a function, so 2.0 can collect these meshing jobs at the top; the last headSurface argument names the closure variables the field reads
const LL_BUILD = llBuilders();
function llBuilders() { return {
  hipBone() {
    const H = V(0.085, 0.92, 0.01), cupN = V(0.8, -0.35, 0.45).normalize();
    const crest = new THREE.CatmullRomCurve3([V(0.122, 1.02, 0.068), V(0.148, 1.052, 0.022), V(0.149, 1.064, -0.028), V(0.105, 1.056, -0.064), V(0.05, 1.03, -0.074)]);
    const hub = V(0.097, 0.952, -0.004), cp = crest.getPoints(14), fan = [];
    for (let i = 0; i < cp.length - 1; i++) fan.push([hub, cp[i], cp[i + 1]]);
    fan.push([hub, cp[cp.length - 1], V(0.052, 0.992, -0.066)]);   // down the posterior border to the posterior inferior spine
    fan.push([hub, V(0.1, 0.945, 0.04), cp[0]]);                     // and the anterior border down to the acetabulum
    const T = triSet(fan), C = cp.flatMap(p => [p.x, p.y, p.z, 0.0068]), ac = H.clone().addScaledVector(cupN, -0.011);
    const f = (x, y, z) => {
      const dh = Math.hypot(x - hub.x, y - hub.y, z - hub.z);
      let d = sheetDist(x, y, z, T) - (0.0035 + 0.009 * Math.max(0, 1 - dh / 0.06));          // ilium: thin in the fossa, thick by the acetabulum
      d = headSmin(d, headChain(x, y, z, C), 0.008);                                            // iliac crest
      d = headSmin(d, headEll(x, y, z, 0.122, 1.02, 0.066, 0.008, 0.008, 0.008), 0.006);       // anterior superior spine
      d = headSmin(d, headChain(x, y, z, [0.122, 1.02, 0.066, 0.0055, 0.114, 0.996, 0.06, 0.0048, 0.112, 0.976, 0.058, 0.0065, 0.1, 0.945, 0.042, 0.01]), 0.008);   // anterior border, inferior spine
      d = headSmin(d, headChain(x, y, z, [0.05, 1.03, -0.074, 0.008, 0.052, 0.992, -0.066, 0.009, 0.075, 0.96, -0.035, 0.011]), 0.01);   // posterior border, auricular part
      d = headSmin(d, headEll(x, y, z, ac.x, ac.y, ac.z, 0.0345, 0.0345, 0.0345), 0.012);    // acetabulum
      d = headSmin(d, headChain(x, y, z, [0.078, 0.925, 0.036, 0.0095, 0.05, 0.905, 0.058, 0.008, 0.024, 0.888, 0.07, 0.008]), 0.008);   // superior pubic ramus
      d = headSmin(d, headEll(x, y, z, 0.017, 0.878, 0.071, 0.0085, 0.019, 0.011), 0.008);     // pubic body
      d = headSmin(d, headChain(x, y, z, [0.018, 0.866, 0.066, 0.0062, 0.036, 0.858, 0.034, 0.0065, 0.058, 0.852, -0.022, 0.0075]), 0.008);   // inferior ramus
      d = headSmin(d, headChain(x, y, z, [0.084, 0.91, -0.008, 0.0145, 0.064, 0.862, -0.036, 0.011]), 0.012);   // ischium
      d = headSmin(d, headEll(x, y, z, 0.062, 0.856, -0.038, 0.012, 0.017, 0.012), 0.008);     // ischial tuberosity
      d = headSmin(d, headCap(x, y, z, 0.072, 0.9, -0.03, 0.06, 0.896, -0.05, 0.005, 0.0025), 0.005);   // ischial spine
      d = headSmax(d, -(Math.hypot(x - H.x, y - H.y, z - H.z) - 0.0262), 0.003);               // socket for the femoral head
      return d;
    };
    return headSurface(f, headAxis(0.0, 0.17, 0.0025), headAxis(0.83, 1.08, 0.0025), headAxis(-0.095, 0.095, 0.0025), { hub, T, C, ac, H });
  },
  sacrum() {
    const rows = [0, 1, 2, 3, 4].map(k => ({ y: 1.0 - k * 0.018, z: -0.056 - k * 0.007 - 0.0016 * k * k, w: 0.05 - k * 0.0085 }));
    const tris = [];
    for (let k = 0; k < 4; k++) {
      const a = rows[k], b = rows[k + 1];
      const A0 = V(-a.w, a.y, a.z - 0.006), A1 = V(0, a.y, a.z), A2 = V(a.w, a.y, a.z - 0.006), B0 = V(-b.w, b.y, b.z - 0.004), B1 = V(0, b.y, b.z), B2 = V(b.w, b.y, b.z - 0.004);
      tris.push([A0, A1, B1], [A0, B1, B0], [A1, A2, B2], [A1, B2, B1]);
    }
    const T = triSet(tris);
    const f = (x, y, z) => {
      const ax = Math.abs(x), u = clamp((1.0 - y) / 0.072, 0, 1);
      let d = sheetDist(x, y, z, T) - (0.0145 - 0.009 * u);
      d = headSmin(d, headEll(ax, y, z, 0, 1.006, -0.05, 0.026, 0.009, 0.018), 0.008);          // S1 body, promontory
      d = headSmin(d, headEll(ax, y, z, 0.046, 1.0, -0.062, 0.02, 0.014, 0.017), 0.012);        // alae, auricular surfaces
      d = headSmin(d, headChain(ax, y, z, [0, 1.004, -0.078, 0.0045, 0, 0.94, -0.1, 0.0035]), 0.004);   // median sacral crest
      for (let k = 0; k < 4; k++) {   // anterior sacral foramina
        const yk = 0.991 - k * 0.018, zk = -0.06 - k * 0.0075 - 0.0016 * (k + 0.5) ** 2, xk = 0.017 - k * 0.0012, rk = 0.0038 - k * 0.0004;
        d = headSmax(d, -headCap(ax, y, z, xk, yk, zk - 0.03, xk, yk, zk + 0.03, rk, rk), 0.002);
      }
      return d;
    };
    return headSurface(f, headAxis(-0.075, 0.075, 0.0022), headAxis(0.9, 1.022, 0.0022), headAxis(-0.13, -0.025, 0.0022), { T });
  },
  femur() {
    const f = (x, y, z) => {
      let d = headEll(x, y, z, 0.085, 0.92, 0.01, 0.0235, 0.0235, 0.0235);                       // head
      d = headSmin(d, headCap(x, y, z, 0.093, 0.915, 0.008, 0.124, 0.893, 0.0, 0.0148, 0.0175), 0.008);   // neck
      d = headSmin(d, headEll(x, y, z, 0.137, 0.902, -0.008, 0.0155, 0.024, 0.02), 0.012);      // greater trochanter
      d = headSmin(d, headCap(x, y, z, 0.133, 0.893, -0.019, 0.104, 0.852, -0.017, 0.0068, 0.0068), 0.008);   // intertrochanteric crest
      d = headSmin(d, headEll(x, y, z, 0.101, 0.852, -0.016, 0.0085, 0.0095, 0.0085), 0.007);   // lesser trochanter
      d = headSmin(d, headChain(x, y, z, [0.128, 0.885, 0.0, 0.0172, 0.118, 0.8, 0.005, 0.0146, 0.108, 0.7, 0.007, 0.0136, 0.1, 0.62, 0.003, 0.0145, 0.094, 0.565, -0.003, 0.019]), 0.012);   // shaft, bowed forwards
      d = headSmin(d, headCap(x, y, z, 0.117, 0.8, -0.011, 0.1, 0.61, -0.012, 0.0045, 0.0045), 0.006);   // linea aspera
      d = headSmin(d, headEll(x, y, z, 0.09, 0.525, -0.003, 0.036, 0.03, 0.025), 0.016);        // metaphysis
      d = headSmin(d, headEll(x, y, z, 0.068, 0.5, -0.008, 0.0205, 0.024, 0.027), 0.01);         // medial condyle
      d = headSmin(d, headEll(x, y, z, 0.112, 0.501, -0.008, 0.0195, 0.023, 0.026), 0.01);       // lateral condyle
      d = headSmin(d, headEll(x, y, z, 0.058, 0.512, -0.004, 0.008, 0.009, 0.009), 0.006);       // epicondyles
      d = headSmin(d, headEll(x, y, z, 0.122, 0.512, -0.004, 0.007, 0.008, 0.008), 0.006);
      d = headSmax(d, -headCap(x, y, z, 0.09, 0.545, 0.034, 0.09, 0.49, 0.02, 0.0085, 0.0085), 0.006);    // patellar groove
      d = headSmax(d, -headCap(x, y, z, 0.09, 0.482, -0.04, 0.09, 0.498, 0.002, 0.0085, 0.009), 0.004);   // intercondylar notch
      return d;
    };
    return headSurface(f, headAxis(0.035, 0.165, 0.0025), headAxis(0.465, 0.95, 0.0025), headAxis(-0.05, 0.05, 0.0025));
  },
  talus() {
    const f = (x, y, z) => {
      let d = roundBox(x, y, z, 0.08, 0.069, 0.0, 0.0145, 0.012, 0.018, 0.007);              // body
      d = headSmin(d, headEll(x, y, z, 0.08, 0.074, 0.0, 0.0135, 0.0095, 0.019), 0.006);       // trochlea, domed under the tibia
      d = headSmin(d, headCap(x, y, z, 0.079, 0.064, 0.012, 0.076, 0.06, 0.029, 0.0085, 0.0085), 0.006);   // neck
      d = headSmin(d, headEll(x, y, z, 0.075, 0.058, 0.034, 0.0115, 0.0098, 0.0088), 0.005);   // head
      return d;
    };
    return headSurface(f, headAxis(0.055, 0.105, 0.0015), headAxis(0.04, 0.09, 0.0015), headAxis(-0.025, 0.05, 0.0015));
  },
  calcaneus() {
    const f = (x, y, z) => {
      let d = roundBox(x, y, z, 0.083, 0.039, -0.022, 0.0135, 0.0155, 0.034, 0.008);         // body
      d = headSmin(d, headEll(x, y, z, 0.083, 0.034, -0.057, 0.0155, 0.02, 0.013), 0.01);       // tuber (heel)
      d = headSmin(d, headCap(x, y, z, 0.072, 0.05, -0.014, 0.062, 0.05, -0.006, 0.0055, 0.005), 0.006);   // sustentaculum tali
      d = headSmin(d, headEll(x, y, z, 0.091, 0.036, 0.012, 0.011, 0.011, 0.01), 0.008);       // anterior process
      return d;
    };
    return headSurface(f, headAxis(0.055, 0.112, 0.0016), headAxis(0.008, 0.07, 0.0016), headAxis(-0.08, 0.03, 0.0016));
  },
  tibia() {
    const f = (x, y, z) => {
      let d = headEll(x, y, z, 0.09, 0.463, -0.003, 0.04, 0.013, 0.028);                       // plateau
      d = headSmin(d, headEll(x, y, z, 0.071, 0.466, -0.002, 0.022, 0.012, 0.025), 0.008);       // medial condyle
      d = headSmin(d, headEll(x, y, z, 0.11, 0.464, -0.005, 0.02, 0.012, 0.022), 0.008);         // lateral condyle
      d = headSmax(d, y - 0.476, 0.004);                                                          // flat top
      d = headSmax(d, -headEll(x, y, z, 0.071, 0.503, -0.002, 0.03, 0.028, 0.03), 0.003);        // shallow condylar facets
      d = headSmax(d, -headEll(x, y, z, 0.11, 0.503, -0.004, 0.028, 0.028, 0.028), 0.003);
      d = headSmin(d, headEll(x, y, z, 0.09, 0.478, -0.003, 0.004, 0.006, 0.008), 0.003);        // intercondylar eminence
      d = headSmin(d, headEll(x, y, z, 0.092, 0.43, 0.026, 0.009, 0.014, 0.007), 0.008);         // tuberosity
      d = headSmin(d, headChain(x, y, z, [0.09, 0.445, -0.003, 0.022, 0.088, 0.39, 0.0, 0.0165, 0.085, 0.3, 0.002, 0.0132, 0.082, 0.18, 0.0, 0.0124, 0.08, 0.115, -0.004, 0.0155]), 0.02);    // shaft
      d = headSmin(d, headCap(x, y, z, 0.092, 0.41, 0.017, 0.085, 0.15, 0.011, 0.005, 0.0045), 0.007);   // anterior border
      d = headSmin(d, headEll(x, y, z, 0.079, 0.094, -0.005, 0.023, 0.014, 0.021), 0.012);      // distal end
      d = headSmin(d, headEll(x, y, z, 0.062, 0.076, -0.003, 0.007, 0.014, 0.009), 0.006);       // medial malleolus
      return d;
    };
    return headSurface(f, headAxis(0.04, 0.14, 0.0025), headAxis(0.055, 0.49, 0.0025), headAxis(-0.04, 0.05, 0.0025));
  },
}; }
await SDF_READY;   // the worker meshing started in 2.0

// sacrum, coccyx, hip bones
{
  const st = boneStruct('sacrum', 'sacrum', BONES.sacrum, 'core', 'C');
  attachMesh(pelvisF, llGeo('sacrum', 1), st, 'bone');
  const cc = boneStruct('coccyx', 'coccyx', BONES.coccyx, 'core', 'C');
  const cg = []; for (let k = 0; k < 4; k++) cg.push(ell(0.0065 - k * 0.001, 0.005, 0.0055 - k * 0.0007, V(0, 0.912 - k * 0.009, -0.092 + k * 0.004), 10));
  attachMesh(pelvisF, merge(cg), cc, 'bone');
  for (const sd of SIDES) {
    const s = sd.s, H = POINTS[sd.k].H;
    const hb = boneStruct(`hipBone.${sd.k}`, 'hipBone', BONES.hipBone, 'core', sd.k);
    attachMesh(pelvisF, llGeo('hipBone', s), hb, 'bone');
  }
}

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
// surface nets on a rectilinear grid: one vertex per cell the surface crosses, pulled onto the field, normals from its gradient.
// Plain JS (no THREE, no outside state) so 2.0 can run it in a worker: returns positions P and triangle indices I.
function meshFieldCore(f, X, Y, Z) {
  const nx = X.length, ny = Y.length, nz = Z.length, F = new Float32Array(nx * ny * nz), nI = nx - 1, nJ = ny - 1;
  // narrow band: sample a grid 2x coarser first and skip blocks whose corners all sit well clear of the surface
  const C = 2, coarse = n => { const r = []; for (let i = 0; i < n; i += C) r.push(i); if (r[r.length - 1] !== n - 1) r.push(n - 1); return r; };
  const IX = coarse(nx), IY = coarse(ny), IZ = coarse(nz), cx = IX.length, cy = IY.length, G = new Float32Array(cx * cy * IZ.length);
  for (let c = 0, q = 0; c < IZ.length; c++) for (let b = 0; b < cy; b++) for (let a = 0; a < cx; a++, q++) G[q] = f(X[IX[a]], Y[IY[b]], Z[IZ[c]]);
  const band = 1.1 * C * Math.max(X[1] - X[0], Y[1] - Y[0], Z[1] - Z[0]) * 1.733, done = new Uint8Array(nx * ny * nz);
  for (let c = 0; c < IZ.length - 1; c++) for (let b = 0; b < cy - 1; b++) for (let a = 0; a < cx - 1; a++) {
    let lo = Infinity, neg = 0;
    for (let o = 0; o < 8; o++) { const g = G[((c + (o >> 2)) * cy + b + ((o >> 1) & 1)) * cx + a + (o & 1)]; lo = Math.min(lo, Math.abs(g)); if (g < 0) neg++; }
    const far = lo > band && (neg === 0 || neg === 8), fill = neg ? -band : band;
    for (let k = IZ[c]; k <= IZ[c + 1]; k++) for (let j = IY[b]; j <= IY[b + 1]; j++) for (let i = IX[a]; i <= IX[a + 1]; i++) {
      const q = (k * ny + j) * nx + i; if (done[q]) continue;
      if (far) F[q] = fill; else { F[q] = f(X[i], Y[j], Z[k]); done[q] = 1; }
    }
  }
  // one vertex per mixed cell; S holds the inside bits, col the per-column count of a 2x2 row bundle, so a cell is 2 sums
  const S = new Uint8Array(F.length); for (let q = 0; q < F.length; q++) S[q] = F[q] < 0 ? 1 : 0;
  const cell = new Int32Array(nI * nJ * (nz - 1)).fill(-1), v = new Float32Array(8), col = new Uint8Array(nx);
  let P = new Float64Array(3 * 4096), np = 0;
  const E = [0, 1, 2, 3, 4, 5, 6, 7, 0, 2, 1, 3, 4, 6, 5, 7, 0, 4, 1, 5, 2, 6, 3, 7];
  for (let k = 0; k < nz - 1; k++) for (let j = 0; j < nJ; j++) {
    const r0 = (k * ny + j) * nx, r1 = r0 + nx, r2 = r0 + ny * nx, r3 = r2 + nx;
    for (let i = 0; i < nx; i++) col[i] = S[r0 + i] + S[r1 + i] + S[r2 + i] + S[r3 + i];
    for (let i = 0; i < nI; i++) {
      const m = col[i] + col[i + 1];
      if (m === 0 || m === 8) continue;
      for (let c = 0; c < 8; c++) v[c] = F[((k + (c >> 2)) * ny + j + ((c >> 1) & 1)) * nx + i + (c & 1)];
      let sx = 0, sy = 0, sz = 0, n = 0;
      for (let o = 0; o < 24; o += 2) {
        const a = E[o], b = E[o + 1];
        if ((v[a] < 0) === (v[b] < 0)) continue;
        const t = v[a] / (v[a] - v[b]), xa = X[i + (a & 1)], ya = Y[j + ((a >> 1) & 1)], za = Z[k + (a >> 2)], xb = X[i + (b & 1)], yb = Y[j + ((b >> 1) & 1)], zb = Z[k + (b >> 2)];
        sx += xa + (xb - xa) * t; sy += ya + (yb - ya) * t; sz += za + (zb - za) * t; n++;
      }
      if (np + 3 > P.length) { const g = new Float64Array(P.length * 2); g.set(P); P = g; }
      cell[(k * nJ + j) * nI + i] = np / 3; P[np++] = sx / n; P[np++] = sy / n; P[np++] = sz / n;
    }
  }
  let idx = new Uint32Array(2 * np + 64), ni = 0;
  const ci = (i, j, k) => cell[(k * nJ + j) * nI + i];
  const quad = (a, b, c, d, flip) => {
    if (a < 0 || b < 0 || c < 0 || d < 0) return;
    if (ni + 6 > idx.length) { const g = new Uint32Array(idx.length * 2); g.set(idx); idx = g; }
    if (flip) { idx[ni] = a; idx[ni + 1] = c; idx[ni + 2] = b; idx[ni + 3] = a; idx[ni + 4] = d; idx[ni + 5] = c; } else { idx[ni] = a; idx[ni + 1] = b; idx[ni + 2] = c; idx[ni + 3] = a; idx[ni + 4] = c; idx[ni + 5] = d; }
    ni += 6;
  };
  for (let k = 1; k < nz - 1; k++) for (let j = 1; j < ny - 1; j++) for (let i = 1; i < nx - 1; i++) {
    const q = (k * ny + j) * nx + i, s0 = S[q];
    if (s0 !== S[q + 1]) quad(ci(i, j - 1, k - 1), ci(i, j, k - 1), ci(i, j, k), ci(i, j - 1, k), !s0);
    if (s0 !== S[q + nx]) quad(ci(i - 1, j, k - 1), ci(i, j, k - 1), ci(i, j, k), ci(i - 1, j, k), !s0);
    if (s0 !== S[q + nx * ny]) quad(ci(i - 1, j - 1, k), ci(i, j - 1, k), ci(i, j, k), ci(i - 1, j, k), !s0);
  }
  P = P.subarray(0, np); idx = idx.subarray(0, ni);
  const e = 0.0005, N = new Float32Array(P.length);
  for (let q = 0; q < P.length; q += 3) {
    let x = P[q], y = P[q + 1], z = P[q + 2];
    // cell-average vertices sit a little inside convex edges: one gradient step pulls them onto the true surface
    const d = f(x, y, z), gx = f(x + e, y, z) - f(x - e, y, z), gy = f(x, y + e, z) - f(x, y - e, z), gz = f(x, y, z + e) - f(x, y, z - e);
    const g2 = gx * gx + gy * gy + gz * gz, gl = Math.sqrt(g2) || 1;
    if (g2 > 1e-12) { const s = Math.max(-0.0012, Math.min(0.0012, d)) * 2 * e / g2 * 0.9; x -= gx * s; y -= gy * s; z -= gz * s; }
    P[q] = x; P[q + 1] = y; P[q + 2] = z;
    N[q] = gx / gl; N[q + 1] = gy / gl; N[q + 2] = gz / gl;
  }
  for (let t = 0; t < idx.length; t += 3) {   // wind every triangle to face along the field gradient
    const a = idx[t] * 3, b = idx[t + 1] * 3, c = idx[t + 2] * 3;
    const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2], vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    if (nx * (N[a] + N[b] + N[c]) + ny * (N[a + 1] + N[b + 1] + N[c + 1]) + nz * (N[a + 2] + N[b + 2] + N[c + 2]) < 0) { const s = idx[t + 1]; idx[t + 1] = idx[t + 2]; idx[t + 2] = s; }
  }
  // Taubin smoothing: irons out grid ripple without shrinking. Neighbour lists in flat arrays, in first-seen order.
  const nv = P.length / 3, off = new Uint32Array(nv + 1), deg = new Uint8Array(nv);
  for (let t = 0; t < idx.length; t++) off[idx[t] + 1] += 2;
  for (let q = 0; q < nv; q++) off[q + 1] += off[q];
  const nb = new Uint32Array(off[nv]);
  for (let t = 0; t < idx.length; t += 3) for (let a = 0; a < 3; a++) {
    const q = idx[t + a], o = off[q];
    for (let s = 1; s < 3; s++) {
      const r = idx[t + (a + s) % 3]; let h = 0;
      while (h < deg[q] && nb[o + h] !== r) h++;
      if (h === deg[q]) nb[o + deg[q]++] = r;
    }
  }
  const Q = new Float32Array(P.length);
  for (let it = 0; it < 6; it++) {
    const lam = it % 2 ? -0.53 : 0.5;
    for (let q = 0; q < nv; q++) {
      let sx = 0, sy = 0, sz = 0; const n = deg[q];
      for (let h = off[q]; h < off[q] + n; h++) { const r = nb[h]; sx += P[r * 3]; sy += P[r * 3 + 1]; sz += P[r * 3 + 2]; }
      Q[q * 3] = n ? P[q * 3] + lam * (sx / n - P[q * 3]) : P[q * 3];
      Q[q * 3 + 1] = n ? P[q * 3 + 1] + lam * (sy / n - P[q * 3 + 1]) : P[q * 3 + 1];
      Q[q * 3 + 2] = n ? P[q * 3 + 2] + lam * (sz / n - P[q * 3 + 2]) : P[q * 3 + 2];
    }
    for (let q = 0; q < P.length; q++) P[q] = Q[q];
  }
  return { P: new Float32Array(P), I: idx.slice() };
}
function meshField(f, X, Y, Z) { const r = meshFieldCore(f, X, Y, Z); return sdfGeo(r.P, r.I); }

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
  d = headSmin(d, headEll(ax, y, z, 0, 0.032, 0.048, 0.036, 0.026, 0.03), 0.01);           // maxilla body, flat-faced with a shallow canine fossa
  d = headSmin(d, headEll(ax, y, z, 0.027, 0.02, 0.02, 0.011, 0.016, 0.014), 0.008);      // maxillary tuberosity / infratemporal
  d = headSmin(d, headChain(ax, y, z, [0.022, 0.032, 0.022, 0.005, 0.0235, 0.004, 0.012, 0.0045]), 0.006);    // pterygoid plate
  d = headSmin(d, headChain(ax, y, z, [0.0125, 0.052, 0.079, 0.0062, 0.0115, 0.0765, 0.0815, 0.0062]), 0.006);  // frontal process of maxilla
  d = headSmin(d, headChain(ax, y, z, [0, 0.0765, 0.0825, 0.0062, 0, 0.0635, 0.0915, 0.0056], 0.55, 1, 1), 0.006);  // nasal bones: end above the aperture, so it does not cut them to a feather edge
  d = headSmin(d, headEll(ax, y, z, 0, 0.026, 0.0835, 0.0045, 0.0045, 0.0045), 0.004);    // anterior nasal spine
  // alveolar process of the maxilla (follows the upper tooth arch in 2.7, wide enough at the back to sheathe the molar necks), hard palate
  d = headSmin(d, headChain(ax, y, z, [0, 0.021, 0.0815, 0.0072, 0.0115, 0.021, 0.0745, 0.0072, 0.021, 0.021, 0.06, 0.0074, 0.0262, 0.0204, 0.044, 0.0081, 0.0283, 0.0204, 0.024, 0.0081], 1, 0.55, 1), 0.004);
  d = headSmin(d, headEll(ax, y, z, 0, 0.011, 0.055, 0.026, 0.0055, 0.032), 0.007);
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
  const eo = e - 0.0056;   // the wall is an even ~5.5 mm, two grid cells: one that tapered with the cone fell below the grid at the apex and tore
  d = headSmin(d, Math.max(eo, w - 0.046, -0.003 - w), 0.007);                              // orbital walls: a closed socket, so the orbit reads deep
  d = headSmax(d, -Math.max(e, w - 0.04), 0.0035);
  const hw = 0.0115 - 0.0065 * smooth(0.034, 0.056, y), pk = Math.hypot(ax / hw, (y - 0.0425) / 0.0165);
  const pe = pk * (pk - 1) / Math.max(1e-6, Math.hypot(ax / hw / hw, (y - 0.0425) / 0.0165 / 0.0165));   // true-ish distance, so the rim rounds evenly all the way up
  d = headSmax(d, -Math.max(pe, 0.052 - z), 0.004);
  const fm = Math.sqrt((ax / 0.0125) ** 2 + ((z + 0.0135) / 0.0155) ** 2) - 1;
  d = headSmax(d, -Math.max(fm * 0.012, y - 0.02), 0.002);
  d = headSmax(d, -headCap(ax, y, z, 0.0725, 0.05, -0.004, 0.05, 0.0505, -0.003, 0.0042, 0.0042), 0.0015);
  return d;
}

// ── head skin: soft tissue over the skull, with the features that read as a face (fields in AO-local metres)
function headSkinField(x, y, z) {
  const ax = Math.abs(x);
  const yy = y - 0.075 * z, fw = 1 - 0.17 * smooth(-0.02, 0.085, z);
  let d = headEll(ax / fw, yy, z, 0, 0.098, -0.012, 0.0755, 0.081, 0.098);                 // scalp over the vault, ~6 mm
  d = headSmin(d, headEll(ax, y, z, 0, 0.082, 0.026, 0.05, 0.056, 0.07), 0.016);            // forehead
  d = headSmin(d, headEll(ax, y, z, 0.05, 0.076, 0.03, 0.014, 0.03, 0.026), 0.016);         // temples over temporalis
  d = headSmin(d, headEll(ax, y, z, 0.046, 0.04, -0.016, 0.024, 0.032, 0.03), 0.016);       // over the temporal bone and mastoid
  d = headSmin(d, headEll(ax, y, z, 0, 0.04, 0.03, 0.07, 0.05, 0.06), 0.018);               // midface mass: cheekbone to cheekbone
  d = headSmin(d, headEll(ax, y, z, 0, 0.01, 0.045, 0.052, 0.035, 0.055), 0.018);           // muzzle over the teeth
  d = headSmin(d, headEll(ax, y, z, 0.045, 0.048, 0.06, 0.022, 0.016, 0.025), 0.014);       // malar eminence
  d = headSmin(d, headEll(ax, y, z, 0.034, 0.047, 0.066, 0.022, 0.014, 0.022), 0.012);      // infraorbital cheek
  d = headSmin(d, headEll(ax, y, z, 0.028, 0.087, 0.074, 0.02, 0.008, 0.015), 0.016);       // brow
  d = headSmin(d, headEll(ax, y, z, 0.054, 0.014, 0.004, 0.011, 0.03, 0.024), 0.014);       // masseter
  // jaw line as one smooth bar (body, gonial angle, up the ramus); the neck tube takes over below it
  d = headSmin(d, headChain(ax, y, z, [0, -0.034, 0.075, 0.0105, 0.022, -0.03, 0.065, 0.0115, 0.038, -0.025, 0.045, 0.012, 0.047, -0.019, 0.016, 0.012, 0.05, -0.013, -0.01, 0.012, 0.053, 0.012, -0.015, 0.0115, 0.054, 0.03, -0.012, 0.011]), 0.016);
  const zc = z + 26 * ax * ax;   // lips and chin follow the curve of the dental arch
  d = headSmin(d, headEll(ax, y, zc, 0, -0.028, 0.086, 0.0165, 0.017, 0.0115), 0.012);    // chin
  d = headSmax(d, (-0.0282 - 0.21 * z - y) * 0.978, 0.006);                                   // flat underside along the jaw line, meets the neck square-on
  // collar: the neck tube ends in a flat cap (centre AO+(0,-0.0009,0.0052), axis tilted 25 deg back, r 0.056 x 0.058). A capped
  // cylinder 3.5 mm proud of it, rigid with the head, hides the cap edge and stops just below it with a flat underside
  const cy = y + 0.0009, cz = z - 0.0052, cs = 0.904 * cy - 0.428 * cz, qr = Math.hypot(ax * 1.036, 0.428 * cy + 0.904 * cz) - 0.0575, qs = Math.abs(cs - 0.037) - 0.039;
  d = headSmin(d, Math.min(Math.max(qr, qs), 0) + Math.hypot(Math.max(qr, 0), Math.max(qs, 0)) - 0.004, 0.012);
  if (ax < 0.058 && y > -0.03 && y < 0.1 && z > 0.06) {
    // lips: upper lip and philtrum, vermilions, the mouth line
    d = headSmin(d, headEll(ax, y, zc, 0, 0.019, 0.086, 0.027, 0.013, 0.018), 0.008);
    d = headSmin(d, headEll(ax, y, zc, 0, 0.0105, 0.095, 0.022, 0.0058, 0.0125), 0.005);
    d = headSmin(d, headEll(ax, y, zc, 0, -0.0015, 0.093, 0.02, 0.0065, 0.0115), 0.005);
    d = headSmax(d, -headEll(ax, y, zc, 0, 0.0045, 0.1, 0.0245, 0.0012, 0.012), 0.0015);
    // nose: pyramid, dorsum, tip lobules, alae, columella, nostrils
    d = headSmin(d, headCap(ax * 1.25, y, z, 0, 0.074, 0.086, 0, 0.036, 0.103, 0.006, 0.014), 0.008);
    d = headSmin(d, headCap(ax * 1.6, y, z, 0, 0.077, 0.092, 0, 0.042, 0.119, 0.0042, 0.0062), 0.006);
    d = headSmin(d, headEll(ax, y, z, 0.004, 0.0368, 0.117, 0.0072, 0.008, 0.0085), 0.005);
    d = headSmin(d, headCap(ax, y, z, 0.0128, 0.03, 0.099, 0.0092, 0.0315, 0.1105, 0.006, 0.005), 0.007);
    d = headSmin(d, headCap(ax * 1.2, y, z, 0, 0.0315, 0.116, 0, 0.0275, 0.101, 0.0038, 0.0042), 0.005);
    d = headSmax(d, -headEll(ax, y, z, 0.0072, 0.0262, 0.106, 0.0038, 0.0054, 0.0056), 0.003);   // over two grid cells each way, or the rim meshes as pits
    // eyes: hollow under the brow, the closed lids over the globe, and the lash line where they meet
    d = headSmax(d, -headEll(ax, y, z, 0.033, 0.07, 0.1, 0.017, 0.01, 0.012), 0.006);
    d = headSmin(d, headEll(ax, y, z, 0.033, 0.0655, 0.0775, 0.0135, 0.012, 0.0125), 0.004);
    // (a soft dent that fades out before the corners: a slot cut to the corners is thinner than the grid there and tears)
    const ex = ax - 0.033, yl = 0.0615 + 0.005 * (ex / 0.0135) ** 2;
    d += 0.0018 * Math.exp(-(((y - yl) / 0.0023) ** 2)) * (1 - smooth(0.009, 0.0145, Math.abs(ex))) * smooth(0.074, 0.08, z);
  }
  if (ax > 0.058 && y > 0.008 && y < 0.1 && z > -0.06 && z < 0.026) {
    // ear: a plate flaring out behind, rolled helix rim, antihelix, concha bowl, tragus (u up the ear, v forward, w out)
    const py = y - 0.055, pz = z + 0.016, u = py * 0.966 - pz * 0.259, v = pz * 0.966 + py * 0.259, w = (ax - 0.077 + 0.3 * v) / 1.044;
    const e2 = (a, b, ra, rb) => { const k0 = Math.hypot(a / ra, b / rb), k1 = Math.hypot(a / ra / ra, b / rb / rb); return k0 * (k0 - 1) / k1; };
    const s = headSmin(e2(u - 0.005, v, 0.026, 0.0172), e2(u + 0.019, v - 0.003, 0.0115, 0.0095), 0.008), q = Math.abs(w) - 0.0022;
    let ear = Math.min(Math.max(s, q), 0) + Math.hypot(Math.max(s, 0), Math.max(q, 0)) - 0.0008;
    const rr = 0.0032 * smooth(-0.024, -0.012, u);
    if (rr > 0.0004) ear = headSmin(ear, Math.hypot(s + 0.0032, w - 0.0012) - rr, 0.002);                       // helix
    ear = headSmin(ear, headChain(u, v, w, [0.017, -0.003, 0.0025, 0.0022, 0.004, -0.009, 0.003, 0.0024, -0.01, -0.007, 0.003, 0.0024, -0.016, 0.0, 0.0025, 0.0022]), 0.002);   // antihelix to antitragus
    ear = headSmin(ear, headCap(u, v, w, 0.006, -0.008, 0.003, 0.016, 0.006, 0.0025, 0.002, 0.0018), 0.002);     // superior crus
    ear = headSmax(ear, -headEll(u, v, w, -0.004, 0.004, 0.0045, 0.0105, 0.0075, 0.0045), 0.0015);           // concha
    ear = headSmin(ear, headEll(u, v, w, -0.006, 0.015, 0.003, 0.0045, 0.006, 0.0035), 0.002);                // tragus
    d = headSmin(d, ear, 0.004);
  }
  return d;
}

function headMandibleField(x, y, z) {
  const ax = Math.abs(x);
  let d = sheetDist(ax, y, z, MAND_BODY) - 0.0042;                                             // body
  d = headSmin(d, headChain(ax, y, z, MAND_LC), 0.005);                                        // rounded lower border
  d = headSmin(d, headChain(ax, y, z, MAND_UC), 0.004);                                        // alveolar ridge
  d = headSmin(d, headEll(ax, y, z, 0, -0.022, 0.074, 0.017, 0.013, 0.0085), 0.006);          // symphysis
  d = headSmin(d, headEll(ax, y, z, 0, -0.0285, 0.0805, 0.013, 0.0075, 0.006), 0.005);        // mental protuberance (chin)
  d = headSmin(d, headEll(ax, y, z, 0.0125, -0.032, 0.0785, 0.0055, 0.004, 0.0045), 0.003);   // mental tubercles
  // ramus: a plate with fully rounded borders between the gonial angle, condyle and coronoid process; leans outward toward the condyle
  const xp = 0.0495 + 0.0045 * Math.min(1, Math.max(0, (y + 0.01) / 0.05));
  const w1 = headPoly(y, z, [-0.017, -0.0165, -0.0135, 0.008, -0.0045, 0.03, 0.002, 0.0385, 0.014, 0.0385, 0.0185, 0.0285, 0.0235, 0.0305, 0.0328, 0.045, 0.0285, 0.026, 0.026, 0.004, 0.024, -0.0125]);
  const w2 = Math.abs(ax - xp) - 0.0006;
  d = headSmin(d, Math.min(Math.max(w1, w2), 0) + Math.sqrt(Math.max(w1, 0) ** 2 + Math.max(w2, 0) ** 2) - 0.0036, 0.006);
  d = headSmin(d, headEll(ax, y, z, 0.0555, 0.0415, 0.0085, 0.0115, 0.0052, 0.0058), 0.004);  // condylar head
  return d;
}

{
  const st = boneStruct('skull', 'skull', BONES.skull, 'head', 'C');
  const hF = FR.C.head, P0 = AO;
  const sk = headSurface(headSkullField, headAxis(-0.085, 0.085, 0.0026), headAxis(-0.012, 0.18, 0.0026), headAxis(-0.112, 0.1, 0.0026));
  attachMesh(hF, sk.translate(P0.x, P0.y, P0.z), st, 'bone');
  const md = boneStruct('mandible', 'mandible', BONES.mandible, 'head', 'C');
  const mg = headSurface(headMandibleField, headAxis(-0.07, 0.07, 0.0022), headAxis(-0.045, 0.055, 0.0022), headAxis(-0.03, 0.095, 0.0022), { MAND_BODY, MAND_LC, MAND_UC });
  attachMesh(hF, mg.translate(P0.x, P0.y, P0.z), md, 'bone');
  // teeth: 7 a side per arch, spaced by crown width (incisors to molars, mm) along the alveolar curves
  const W = [8.5, 6.5, 7.5, 7, 6.5, 10, 9], tot = W.reduce((x, y) => x + y), teeth = [], lteeth = [];
  // crown shapes: a squared-off sphere (superellipsoid), x along the arch, z labial-lingual; incisors thin to a blade at the
  // biting edge, canines taper to a point, premolars and molars are blocky with a dished occlusal table
  const tooth = (k, hw, hh, up) => {
    const g = new THREE.SphereGeometry(1, 14, 10), a = g.attributes.position, sp = (v, e) => Math.sign(v) * Math.abs(v) ** e;
    const e = [0.5, 0.5, 0.7, 0.55, 0.55, 0.42, 0.42][k], ht = [0.0036, 0.0033, 0.0042, 0.0046, 0.0046, 0.0054, 0.0052][k];
    for (let i = 0; i < a.count; i++) {
      let x = sp(a.getX(i), e), y = sp(a.getY(i), e), z = sp(a.getZ(i), e);
      const tip = Math.max(0, -y * up);   // 0 at the neck, 1 at the biting edge
      if (k < 2) z *= 1 - 0.62 * tip; else if (k === 2) { x *= 1 - 0.5 * tip * tip; z *= 1 - 0.25 * tip; } else y += up * 0.12 * tip * (1 - Math.abs(x)) * (1 - Math.abs(z));
      a.setXYZ(i, x * hw, y * hh, z * ht);
    }
    g.computeVertexNormals(); return g;
  };
  const arch = (pts, y, out, s) => {
    // one curve through both halves, walked outward from its middle: the central incisors touch at the midline and the sides mirror
    const c = new THREE.CatmullRomCurve3([...pts.slice(1).reverse().map(([x, z]) => V(-x, y, z)), ...pts.map(([x, z]) => V(x, y, z))]), fit = c.getLength() / (2 * tot / 1000);
    for (const sg of [1, -1]) {
      let acc = 0;
      W.forEach((w, k) => {
        const t = 0.5 + sg * (acc + w / 2) / tot / 2, p = c.getPointAt(t), tg = c.getTangentAt(t), r = w / 2000 * fit * 0.98; acc += w;
        const g = tooth(k, r, 0.0064 * s, s > 0.97 ? 1 : -1);
        g.rotateY(Math.atan2(-tg.z, tg.x)); g.translate(P0.x + p.x, P0.y + p.y, P0.z + p.z); out.push(g);
      });
    }
  };
  arch([[0, 0.079], [0.012, 0.0745], [0.021, 0.061], [0.026, 0.044], [0.028, 0.025]], 0.0082, teeth, 1);
  arch([[0, 0.0735], [0.013, 0.069], [0.0235, 0.056], [0.0295, 0.04], [0.032, 0.022]], -0.0042, lteeth, 0.95);
  attachMesh(hF, merge(teeth), st, 'tooth');
  attachMesh(hF, merge(lteeth), md, 'tooth');
}

// rib cage, sternum
// Rib model (adult male, ~1.77 m). Plan outline of each rib ring = ellipse (half-width W, centre z0, depth bp behind / ba in front),
// reached from the vertebra through a neck and a tubercle at the transverse process, with the angle ~6 cm off the midline.
// Heights: the rib slopes down to the costochondral junction (yE), the cartilage then climbs to the sternum (yS).
// References: rib 10/11/12 lengths 19.5/16.5/9.9 cm (PMC10653596); costal cartilage 2-11 cm; sternum 5.1 + 10.2 cm + xiphoid 2.5 cm
// (Folia Morphol. multislice study; CT study of 40 men); sternal angle T4/5, xiphisternal joint T9, xiphoid tip T10; infrasternal angle ~70 deg.
const RIB_W   = [0.050, 0.076, 0.098, 0.113, 0.123, 0.129, 0.132, 0.132, 0.129, 0.123, 0.112, 0.092];     // lateral half-width (m)
const RIB_Z0  = [-0.012, -0.015, -0.015, -0.012, -0.010, -0.008, -0.008, -0.009, -0.013, -0.022, -0.040, -0.058];   // plan centre z (world)
const RIB_XA  = [0.034, 0.044, 0.053, 0.059, 0.063, 0.066, 0.067, 0.066, 0.064, 0.058, 0.046, 0.040];    // x of the angle
const RIB_DZA = [0.040, 0.041, 0.042, 0.043, 0.044, 0.045, 0.046, 0.046, 0.045, 0.043, 0.040, 0.036];    // angle: behind the body centre
const RIB_YE  = [1.412, 1.386, 1.358, 1.327, 1.293, 1.257, 1.229, 1.199, 1.170, 1.145, 1.168, 1.180];    // y at the costochondral junction
const RIB_YS  = [1.412, 1.382, 1.353, 1.328, 1.306, 1.293, 1.283];                                       // y where cartilage 1-7 meets the sternum
const RIB_CART = [0.022, 0.030, 0.050, 0.066, 0.082, 0.098, 0.110, 0.070, 0.050, 0.035, 0.014, 0.010];    // costal cartilage length (m)
const RIB_RX  = [0.0040, 0.0052, 0.0060, 0.0064, 0.0066, 0.0067, 0.0067, 0.0066, 0.0064, 0.0060, 0.0050, 0.0040];   // shaft half-height
const RIB_RZ  = [0.0085, 0.0070, 0.0050, 0.0038, 0.0032, 0.0030, 0.0029, 0.0029, 0.0029, 0.0028, 0.0026, 0.0026];   // shaft half-thickness
const STERNUM_PTS = {};
const STERNUM = { notch: [1.432, 0.046], angle: [1.382, 0.064], xiph: [1.283, 0.090], tip: [1.256, 0.092] };   // [y, z] of the sternum midline
const trunkSternumZ = y => {      // midline z of the sternum at height y
  const S = STERNUM;
  if (y >= S.angle[0]) return S.angle[1] + (S.notch[1] - S.angle[1]) * clamp((y - S.angle[0]) / (S.notch[0] - S.angle[0]), 0, 1.2);
  return S.angle[1] + (S.xiph[1] - S.angle[1]) * clamp((S.angle[0] - y) / (S.angle[0] - S.xiph[0]), 0, 1.3);
};
// the plan path (head -> neck -> tubercle -> angle -> ellipse) of rib i (1-12) on the +x side, as [x, z] points with the arc length
function trunkRibPlan(i, vc, rbv) {
  const k = i - 1, W = RIB_W[k], z0 = RIB_Z0[k], xa = RIB_XA[k], za = vc.z - RIB_DZA[k];
  const pts = [[rbv * 0.72 + 0.004, vc.z - rbv * 0.5], [0.0245 + 0.0015 * (i > 2), vc.z - 0.028], [0.031 + 0.0015 * (i > 2), vc.z - 0.0385]];
  const phA = -Math.acos(clamp(xa / W, 0, 0.98)), bp = (z0 - za) / -Math.sin(phA);
  const front = i <= 7 ? trunkSternumZ(RIB_YS[k]) : [0, 0, 0, 0, 0, 0, 0, 0.080, 0.074, 0.066, 0.048, 0.0][k];
  const sx = 0.0125 + 0.0012 * Math.min(i, 5), ba = (front - z0) / Math.sqrt(1 - Math.min(0.9, (sx / W) ** 2));
  for (let d = Math.round(phA / DEG) + 3; d <= 90; d += 3) {
    const ph = d * DEG;
    pts.push([W * Math.cos(ph), z0 + (ph < 0 ? bp : ba) * Math.sin(ph)]);
  }
  pts[pts.length - 1][0] = Math.min(pts[pts.length - 1][0], sx);
  const cum = [0]; for (let j = 1; j < pts.length; j++) cum.push(cum[j - 1] + Math.hypot(pts[j][0] - pts[j - 1][0], pts[j][1] - pts[j - 1][1]));
  return { pts, cum, total: cum[cum.length - 1], ba, bp, W, z0 };
}
{
  const thorax = FR.C.thorax;
  const ribEnds = {}, cartPts = {};
  for (const sd of SIDES) {
    const s = sd.s;
    for (let i = 1; i <= 12; i++) {
      const k = i - 1, v = VERT['T' + i], vc = v.center, yh = vc.y + (i === 1 ? 0.006 : 0.004);
      const plan = trunkRibPlan(i, vc, v.rb), { pts: pp, cum, total } = plan;
      const cartLen = RIB_CART[k], sCut = i <= 7 ? total - cartLen : [0.268, 0.238, 0.200, 0.168, 0.100][i - 8];   // where the bone ends along the plan path
      // y along the path: neck and tubercle level, then down to the costochondral junction, then the cartilage up to the sternum
      const yE = RIB_YE[k], yS = i <= 7 ? RIB_YS[k] : yE + 0.012, nTub = 2, sTub = cum[nTub];
      const yAt = d => {
        if (d <= sTub) return yh - 0.004 * (d / sTub);
        const yt = yh - 0.004;
        if (d <= sCut) return yt - (yt - yE) * Math.pow((d - sTub) / (sCut - sTub), 1.12);
        const u = clamp((d - sCut) / Math.max(total - sCut, 1e-4), 0, 1); return yE + (yS - yE) * u * u * (3 - 2 * u);
      };
      const at = d => {   // point on the plan path at arc length d
        let j = 1; while (j < pp.length - 1 && cum[j] < d) j++;
        const f = clamp((d - cum[j - 1]) / (cum[j] - cum[j - 1]), 0, 1);
        return V(s * (pp[j - 1][0] + (pp[j][0] - pp[j - 1][0]) * f), yAt(d), pp[j - 1][1] + (pp[j][1] - pp[j - 1][1]) * f);
      };
      const bone = [], NB = 34; for (let j = 0; j <= NB; j++) bone.push(at(sCut * j / NB));
      const E = bone[bone.length - 1], H = bone[0], Tub = at(sTub);
      const kind = i <= 7 ? 'true rib (vertebrosternal)' : i <= 10 ? 'false rib (vertebrochondral)' : 'floating rib (vertebral)';
      const info = {
        name: `Rib ${i}`, latin: `Costa ${i}`, type: `Flat bone · ${kind}`,
        plain: i <= 7 ? 'A true rib: its own costal cartilage joins the sternum directly.' : i <= 10 ? 'A false rib: its cartilage joins the cartilage of the rib above instead of the sternum.' : 'A floating rib: it ends free in the muscles of the flank.',
        landmarks: 'Head (joins two vertebral bodies), neck, tubercle (joins the transverse process), angle, shaft with the costal groove underneath for the intercostal vein, artery and nerve.',
        joints: 'Costovertebral and costotransverse joints behind; costochondral junction in front.',
        clinical: i === 1 ? 'Rib 1 is short, broad and flat; the subclavian artery and vein cross it. A cervical rib above it can squeeze them.' : 'Needles for draining the chest go just above a rib, to miss the vessels and nerve in the groove below it. Ribs 5–9 break most often.',
        fact: 'Breathing in raises the upper ribs like a pump handle and the lower ribs like a bucket handle.',
      };
      const st = boneStruct(`rib${i}.${sd.k}`, 'rib', info, 'thorax', sd.k, { label: `Rib ${i}` });
      const rx = RIB_RX[k], rz = RIB_RZ[k];
      const prof = (t, d) => {
        const shaft = smooth(0.026, 0.07, d), front = smooth(sCut - 0.05, sCut, d), head = 1 - smooth(0.0, 0.006, d);
        return [0.0036 + (rx - 0.0036) * shaft + 0.0007 * front + 0.0014 * head, 0.0032 + (rz - 0.0032) * shaft + 0.0006 * front + 0.0022 * head];
      };
      attachMesh(thorax, merge([
        staticSweep(bone, prof, V(0, 1, 0), 64, 10),
        ell(0.0052, 0.0058, 0.0046, H.clone().add(V(-s * 0.001, 0.0005, 0.0015)), 10),
        ell(0.0046, 0.0044, 0.0042, Tub.clone().add(V(0, 0.0005, -0.0028)), 10),
        ell(rz + 0.0012, rx + 0.0006, rz + 0.0016, E, 10),
      ]), st, 'bone');
      ribEnds[sd.k + i] = { E, plan, at, sCut, total };
      // costal cartilage
      const cp = [];
      if (i <= 7) { const n = 12; for (let j = 0; j <= n; j++) cp.push(at(sCut + (total - sCut) * j / n)); }
      else if (i <= 10) {
        const prev = cartPts[sd.k + (i - 1)], tgt = prev[Math.round(prev.length * 0.68)].clone().add(V(0, -0.006, 0.002));
        cp.push(E.clone(), lerpV(E, tgt, 0.5).add(V(0, 0.0, 0.004)), tgt);
      } else cp.push(E.clone(), lerpV(E, E.clone().add(V(s * 0.004, -0.004, 0.006)), 0.5), E.clone().add(V(s * 0.004, -0.004, 0.006)));
      cartPts[sd.k + i] = cp;
      const c0 = i <= 2 ? 0.0058 : 0.0047, c1 = i <= 7 ? 0.0036 : 0.003;
      attachMesh(thorax, staticSweep(cp, t => [c0 + (c1 - c0) * t, 0.0030 + 0.0006 * (i <= 2 ? 1 : 0) + 0.0008 * (1 - t)], V(0, 1, 0), 24, 8), st, 'cart');
      ribEnds[sd.k + i].cart = cp[cp.length - 1];
    }
  }
  // sternum: manubrium, body, xiphoid process (manubrium and body meet at the sternal angle, T4/5)
  const S = STERNUM, Pn = V(0, S.notch[0], S.notch[1]), Pa = V(0, S.angle[0], S.angle[1]), Px = V(0, S.xiph[0], S.xiph[1]), Pt = V(0, S.tip[0], S.tip[1]);
  STERNUM_PTS.top = Pn; STERNUM_PTS.low = Px;
  const st = boneStruct('sternum', 'sternum', BONES.sternum, 'thorax', 'C');
  const bumps = [];
  for (const sx of [-1, 1]) {
    bumps.push(ell(0.0075, 0.0085, 0.0065, V(sx * 0.0245, S.notch[0] - 0.007, S.notch[1] + 0.001), 10));   // clavicular notches
    for (let i = 1; i <= 7; i++) { const y = RIB_YS[i - 1]; bumps.push(ell(0.0042, 0.0045, 0.0042, V(sx * (i === 1 ? 0.0255 : i === 2 ? 0.019 : 0.0135 + 0.0008 * (i > 5)), y, trunkSternumZ(y)), 8)); }
  }
  bumps.push(ell(0.0155, 0.0032, 0.0046, V(0, S.angle[0], S.angle[1] + 0.003), 10));                      // sternal angle ridge
  attachMesh(thorax, merge([
    staticSweep([Pn.clone().add(V(0, 0.002, 0)), lerpV(Pn, Pa, 0.5), Pa.clone().add(V(0, 0.001, 0))], t => [0.0285 - 0.0075 * t * (2 - t) - 0.002 * t, 0.0064 - 0.0006 * t], V(1, 0, 0), 14, 12),
    staticSweep([Pa.clone().add(V(0, -0.001, 0)), lerpV(Pa, Px, 0.35), lerpV(Pa, Px, 0.7), Px], t => [0.0118 + 0.0052 * Math.sin(Math.PI * Math.pow(t, 0.8)) * 0.85 + 0.0016 * t, 0.0050 - 0.0004 * t], V(1, 0, 0), 24, 12),
    ...bumps,
  ]), st, 'bone');
  attachMesh(thorax, staticSweep([Px.clone().add(V(0, 0.002, 0)), lerpV(Px, Pt, 0.5), Pt], t => [0.0078 * (1 - 0.75 * t * t), 0.0030 * (1 - 0.3 * t)], V(1, 0, 0), 8, 10), st, 'cart');
}

// upper limb bones
// ── arm* sculpting kit: bone surfaces with their landmarks (tubercles, tuberosities, ridges), built at rest in world coordinates
const armSp = (v, e) => Math.sign(v) * Math.pow(Math.abs(v), e);
const armWrap = a => { a = (a + Math.PI) % (Math.PI * 2); if (a < 0) a += Math.PI * 2; return a - Math.PI; };
// a smooth landmark: height h at (y0, th0) with spreads wy (along the bone) and wth (radians around it)
const armBump = (y, th, y0, th0, wy, wth, h) => { const dy = (y - y0) / wy, da = armWrap(th - th0) / wth; return h * Math.exp(-(dy * dy + da * da)); };
// polar radius of a superellipse with half-axes a (th = 0) and b (th = 90°); p < 2 pinches the tips into ridges
const armPolar = (a, b, th, p = 2) => Math.pow(Math.pow(Math.abs(Math.cos(th)) / a, p) + Math.pow(Math.abs(Math.sin(th)) / b, p), -1 / p);
// a tube along a centre line with a free section r = sec(f, th, centre): th runs from `lat` towards `ant`
function armTube(pts, sec, o = {}) {
  const S = o.S || 40, R = o.R || 20, lat = o.lat || V(1, 0, 0), ant = o.ant || V(0, 0, 1);
  const curve = curveThrough(pts), nv = (S + 1) * R + 2, pos = new Float32Array(nv * 3), idx = [];
  const c = V(), t = V(), u = V(), w = V(), c0 = V(), c1 = V();
  let rh = 1;
  for (let i = 0; i <= S; i++) {
    const f = i / S; curve.getPointAt(f, c); curve.getTangentAt(f, t).normalize();
    u.copy(lat).addScaledVector(t, -lat.dot(t)).normalize();
    w.crossVectors(t, u); if (i === 0) rh = w.dot(ant) < 0 ? -1 : 1;
    w.multiplyScalar(rh);
    if (i === 0) c0.copy(c); if (i === S) c1.copy(c);
    for (let j = 0; j < R; j++) {
      const th = (j / R) * Math.PI * 2, r = Math.max(0.0005, sec(f, th, c)), k = (i * R + j) * 3, cs = Math.cos(th) * r, sn = Math.sin(th) * r;
      pos[k] = c.x + u.x * cs + w.x * sn; pos[k + 1] = c.y + u.y * cs + w.y * sn; pos[k + 2] = c.z + u.z * cs + w.z * sn;
    }
  }
  pos.set([c0.x, c0.y, c0.z, c1.x, c1.y, c1.z], (S + 1) * R * 3);
  const cs = (S + 1) * R, ce = cs + 1;
  for (let i = 0; i < S; i++) for (let j = 0; j < R; j++) {
    const a = i * R + j, b = i * R + (j + 1) % R, c2 = (i + 1) * R + j, d = (i + 1) * R + (j + 1) % R;
    if (rh > 0) idx.push(a, b, c2, b, d, c2); else idx.push(a, c2, b, b, c2, d);
  }
  for (let j = 0; j < R; j++) {
    const j1 = (j + 1) % R;
    if (rh > 0) idx.push(cs, j1, j, ce, S * R + j, S * R + j1); else idx.push(cs, j, j1, ce, S * R + j1, S * R + j);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
  return g;
}
// a rounded solid (superellipsoid): e = 1 is an ellipsoid, e < 1 squares it off; `dir` tilts its long (y) axis
function armBlob(c, rx, ry, rz, e = 1, dir = null, seg = 14, roll = 0) {
  const nl = Math.max(6, Math.round(seg * 0.7)), nv = seg, pos = new Float32Array((nl + 1) * nv * 3), idx = [];
  for (let i = 0; i <= nl; i++) {
    const la = -Math.PI / 2 + Math.PI * i / nl, cl = armSp(Math.cos(la), e), sl = armSp(Math.sin(la), e);
    for (let j = 0; j < nv; j++) { const lo = 2 * Math.PI * j / nv, k = (i * nv + j) * 3; pos[k] = rx * cl * armSp(Math.cos(lo), e); pos[k + 1] = ry * sl; pos[k + 2] = rz * cl * armSp(Math.sin(lo), e); }
  }
  for (let i = 0; i < nl; i++) for (let j = 0; j < nv; j++) { const a = i * nv + j, b = i * nv + (j + 1) % nv, c2 = (i + 1) * nv + j, d = (i + 1) * nv + (j + 1) % nv; idx.push(a, c2, b, b, c2, d); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
  if (roll) g.rotateY(roll);
  if (dir) g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(V(0, 1, 0), dir.clone().normalize()));
  g.translate(c.x, c.y, c.z); return g;
}
for (const sd of SIDES) {
  const s = sd.s, k = sd.k, F = FR[k], P = POINTS[k], thorax = FR.C.thorax;
  const ul = 'ul' + k, X = (x, y, z) => V(x * s, y, z), LAT = V(s, 0, 0), ANT = V(0, 0, 1);
  F.fingers.forEach((fg, i) => { F['mcp' + i] = fg.mcp; F['pip' + i] = fg.pip; F['dip' + i] = fg.dip; });   // named frames so muscle paths can anchor on the finger and thumb bones
  F.tmcp = F.thumb.mcp; F.tip = F.thumb.ip;
  const SC = X(0.024, 1.446, 0.074);
  P.SC = SC;
  // clavicle: S-shaped, flaring into a triangular sternal end and a flat acromial end
  const cl = boneStruct(`clavicle.${k}`, 'clavicle', BONES.clavicle, ul, k);
  attachMesh(thorax, armTube([SC, X(0.045, 1.4495, 0.0765), X(0.075, 1.4555, 0.0715), X(0.105, 1.4615, 0.0515), X(0.13, 1.4665, 0.0285), X(0.15, 1.4685, 0.0125), X(0.1685, 1.467, 0.0035)], (f, th) => {
    const med = 1 - smooth(0, 0.14, f), lat = smooth(0.6, 0.96, f);
    const a = 0.0056 + 0.0038 * med - 0.0027 * lat, b = 0.0062 + 0.0032 * med + 0.0036 * lat;
    let r = armPolar(a, b, th, 2);
    r += armBump(f, th, 0.8, 4.1, 0.07, 0.7, 0.0026) - armBump(f, th, 0.4, 4.71, 0.25, 0.6, 0.0014);   // conoid tubercle (under the lateral end), subclavian groove
    return r;
  }, { lat: V(0, 1, 0), ant: ANT, S: 44, R: 18 }), cl, 'bone');
  // scapula: thin blade, thick lateral border, raised spine into the acromion, hooked coracoid, pear-shaped glenoid
  const sc = boneStruct(`scapula.${k}`, 'scapula', BONES.scapula, ul, k);
  const outline = [X(0.077, 1.426, -0.099), X(0.123, 1.431, -0.079), X(0.152, 1.424, -0.052), X(0.158, 1.385, -0.043), X(0.143, 1.335, -0.071), X(0.126, 1.288, -0.094), X(0.1, 1.255, -0.109), X(0.083, 1.296, -0.108), X(0.073, 1.36, -0.104)];
  if (s < 0) outline.reverse();
  const GL = X(0.1665, 1.4, -0.031);
  attachMesh(F.scap, merge([
    plate(outline, 0.0028),
    armTube([X(0.158, 1.385, -0.045), X(0.142, 1.338, -0.072), X(0.126, 1.29, -0.095), X(0.103, 1.258, -0.108)], f => 0.0058 - 0.0024 * f, { lat: V(0, 0, 1), S: 18, R: 10 }),
    armTube([X(0.074, 1.395, -0.104), X(0.11, 1.42, -0.098), X(0.142, 1.447, -0.077), X(0.159, 1.4585, -0.05), X(0.1715, 1.4645, -0.02), X(0.173, 1.4655, -0.003)], (f, th) => {
      const up = 0.0082 * (1 - smooth(0.42, 0.86, f)) + 0.0042 * smooth(0.55, 1, f) + 0.0016, side = 0.0026 + 0.0105 * smooth(0.5, 0.95, f);
      return armPolar(up, side, th, 2.4);
    }, { lat: V(0, 1, 0), ant: V(0, 0, 1), S: 28, R: 12 }),
    armTube([X(0.141, 1.423, -0.036), X(0.1435, 1.434, -0.0225), X(0.1465, 1.4365, -0.006), X(0.1525, 1.425, 0.014), X(0.1555, 1.409, 0.0285)], f => 0.0066 - 0.0024 * f, { lat: V(1, 0, 0), S: 16, R: 10 }),
    armBlob(GL, 0.0042, 0.0195, 0.0128, 0.8, X(0.2, 1, 0.1).normalize().multiplyScalar(1), 16),
    armBlob(X(0.1665, 1.4225, -0.031), 0.0042, 0.0045, 0.0065, 1, null, 8),
    armBlob(X(0.077, 1.426, -0.099), 0.0045, 0.0048, 0.004, 1, null, 8),
  ]), sc, 'bone');

  // humerus: head, tubercles and groove, deltoid tuberosity, flattened distal end with epicondyles, trochlea and capitulum
  const hu = boneStruct(`humerus.${k}`, 'humerus', BONES.humerus, ul, k);
  const GH = P.GH, E = P.E;
  attachMesh(F.hum, merge([
    ell(0.0235, 0.0235, 0.0235, GH, 22),
    armTube([X(0.186, 1.402, -0.025), X(0.198, 1.368, -0.026), X(0.2, 1.31, -0.0275), X(0.197, 1.25, -0.029), X(0.194, 1.19, -0.031), X(0.191, 1.14, -0.032), X(0.19, 1.118, -0.032)], (f, th, c) => {
      const y = c.y, up = smooth(1.345, 1.405, y), dn = smooth(1.215, 1.122, y), mid = Math.exp(-Math.pow((y - 1.26) / 0.06, 2));
      const a = 0.0118 + 0.0062 * up + 0.0158 * Math.pow(dn, 1.25) - 0.0007 * mid, b = 0.0118 + 0.0062 * up - 0.0036 * dn - 0.0007 * mid;
      let r = armPolar(a, b, th, 2 - 0.5 * dn) * (1 + 0.05 * Math.cos(3 * th + 0.5) * smooth(1.3, 1.2, y));
      r += armBump(y, th, 1.285, 0.4, 0.024, 0.55, 0.0034);
      r -= armBump(y, th, 1.345, 0.95, 0.04, 0.35, 0.0026);
      r -= 0.0013 * Math.exp(-Math.pow(armWrap(th - (4.1 + 2.3 * smooth(1.33, 1.19, y))) / 0.4, 2)) * smooth(1.355, 1.315, y) * smooth(1.17, 1.22, y);
      return r;
    }, { lat: LAT, ant: ANT, S: 46, R: 22 }),
    armBlob(X(0.2075, 1.38, -0.033), 0.0088, 0.0175, 0.0118, 0.9, V(0.06, 1, 0), 14),     // greater tubercle
    armBlob(X(0.1885, 1.376, -0.0065), 0.0068, 0.0145, 0.0078, 0.9, V(0, 1, 0.1), 12),     // lesser tubercle
    ell(0.0125, 0.0105, 0.012, X(0.2105, 1.126, -0.034), 12),
    ell(0.0125, 0.0085, 0.0115, X(0.1625, 1.124, -0.036), 12),
    armBlob(X(0.1615, 1.118, -0.037), 0.0078, 0.0105, 0.0085, 0.9, null, 12),
    armBlob(X(0.2185, 1.119, -0.0345), 0.0058, 0.0085, 0.0075, 0.9, null, 12),
    latheBone(X(0.1665, 1.1075, -0.03), X(0.1965, 1.1075, -0.03), [0.0108, 0.0079, 0.0079, 0.0106]),     // trochlea (a spool)
    ell(0.0086, 0.0086, 0.0086, X(0.2095, 1.1075, -0.0285), 14),                                        // capitulum
  ]), hu, 'bone');
  longBoneInner(hu, F.hum, X(0.198, 1.368, -0.026), X(0.191, 1.14, -0.032), 0.0065, [[GH, 0.018, 0.018, 0.018], [E.clone().add(V(0, 0.014, 0)), 0.016, 0.011, 0.009]]);

  // ulna: olecranon hook and coronoid around the trochlear notch, three-sided shaft, head with styloid
  const ul_ = boneStruct(`ulna.${k}`, 'ulna', BONES.ulna, ul, k);
  const notch = []; for (let q = 0; q <= 8; q++) { const ph = q / 8 * Math.PI * 0.92; notch.push(X(0.1885, E.y + 0.0118 * Math.cos(ph), E.z - 0.0118 * Math.sin(ph))); }
  attachMesh(F.elb, merge([
    armTube([X(0.1875, 1.09, -0.034), X(0.1835, 1.03, -0.0345), X(0.178, 0.96, -0.033), X(0.173, 0.9, -0.0305), X(0.1705, 0.872, -0.029)], (f, th, c) => {
      const y = c.y, t = smooth(1.085, 0.95, y), hd = smooth(0.905, 0.872, y);
      const a = 0.0086 - 0.0034 * t + 0.0034 * hd, b = 0.0108 - 0.0042 * t + 0.0022 * hd;
      let r = armPolar(a, b, th, 2) * (1 + 0.13 * Math.cos(3 * th) * (0.35 + 0.65 * t) * (1 - hd));
      return r;
    }, { lat: LAT, ant: ANT, S: 40, R: 18 }),
    armBlob(X(0.1875, 1.119, -0.0455), 0.0105, 0.0165, 0.0125, 0.85, V(0, 1, -0.28), 16),          // olecranon
    armBlob(X(0.1875, 1.0865, -0.0175), 0.0105, 0.0078, 0.0125, 0.85, V(0, 0.2, 1), 14),            // coronoid process
    armTube(notch, () => 0.0042, { lat: V(1, 0, 0), S: 16, R: 10 }),                                // rim of the trochlear notch
    armBlob(X(0.1705, 0.8685, -0.0295), 0.0088, 0.0082, 0.0088, 1, null, 12),                       // ulnar head
    armBlob(X(0.1665, 0.857, -0.0335), 0.0032, 0.0078, 0.0032, 1, null, 8),                          // styloid process
  ]), ul_, 'bone');
  longBoneInner(ul_, F.elb, X(0.1835, 1.03, -0.0345), X(0.1735, 0.9, -0.0305), 0.0036, null);

  // radius: disc head, neck, tuberosity, bowed three-sided shaft, wide distal end with styloid and dorsal tubercle
  const ra = boneStruct(`radius.${k}`, 'radius', BONES.radius, ul, k);
  attachMesh(F.rad, merge([
    cyl(P.RH.clone().add(V(0, 0.0055, 0)), P.RH.clone().add(V(0, -0.0045, 0)), 0.011, 0.0105, 18),
    armTube([X(0.2105, 1.1, -0.026), X(0.2105, 1.086, -0.0265), X(0.2115, 1.05, -0.027), X(0.2135, 1.0, -0.0275), X(0.2155, 0.95, -0.0285), X(0.2145, 0.9, -0.0275), X(0.2125, 0.866, -0.026)], (f, th, c) => {
      const y = c.y, t = smooth(1.075, 0.96, y), dist = smooth(0.945, 0.872, y);
      const a = 0.0062 + 0.0016 * t + 0.0098 * dist, b = 0.0062 + 0.0016 * t + 0.0036 * dist;
      let r = armPolar(a, b, th, 2) * (1 + 0.12 * Math.cos(3 * (th - Math.PI)) * (1 - 0.7 * dist));
      r += armBump(y, th, 1.052, 3.7, 0.011, 0.55, 0.0042) + armBump(y, th, 0.878, 4.5, 0.008, 0.4, 0.0016);
      return r;
    }, { lat: LAT, ant: ANT, S: 40, R: 18 }),
    armBlob(X(0.2265, 0.8605, -0.0255), 0.0042, 0.0078, 0.0045, 1, V(0.1, 1, 0), 10),             // radial styloid
    armBlob(X(0.2125, 0.8648, -0.026), 0.0172, 0.0048, 0.0112, 0.9, null, 14),                       // carpal articular end
  ]), ra, 'bone');
  longBoneInner(ra, F.rad, X(0.2115, 1.05, -0.027), X(0.2145, 0.9, -0.0275), 0.0040, [[X(0.2125, 0.872, -0.026), 0.012, 0.006, 0.008]]);

  // carpals: rounded blocks, each tilted the way the bone sits, with the scaphoid tubercle, capitate head and hamate hook
  const CP = { scaphoid: [0.0072, 0.0118, 0.0066, 0.85, V(0.45, 1, 0.5)], lunate: [0.0078, 0.0068, 0.0072, 0.8, V(0, 1, 0)], triquetrum: [0.0066, 0.0062, 0.0066, 0.8, V(-0.2, 1, 0)], pisiform: [0.0048, 0.0052, 0.0048, 1, null],
    trapezium: [0.0072, 0.0075, 0.0066, 0.8, V(-0.3, 1, 0.3)], trapezoid: [0.006, 0.0066, 0.0062, 0.75, V(0, 1, 0)], capitate: [0.0066, 0.0098, 0.0068, 0.85, V(0, 1, 0)], hamate: [0.0068, 0.0082, 0.0066, 0.8, V(0.15, 1, 0)] };
  for (const [cid, nm, x, y, z, rx, ry, rz, note] of CARPALS) {
    const st = boneStruct(`${cid}.${k}`, 'carpal', { name: nm, latin: 'Os ' + cid, type: 'Short bone · carpal', plain: `One of the 8 carpal bones of the wrist. ${note}`,
      landmarks: 'Proximal row: scaphoid, lunate, triquetrum, pisiform. Distal row: trapezium, trapezoid, capitate, hamate.', joints: 'Radiocarpal, midcarpal and carpometacarpal joints.',
      clinical: note, fact: 'Mnemonic, lateral to medial, proximal then distal row: "Some Lovers Try Positions That They Can\'t Handle".' }, ul, k);
    const c = CP[cid], gs = [armBlob(X(x, y, z), c[0], c[1], c[2], c[3], c[4] ? V(c[4].x * s, c[4].y, c[4].z) : null, 12)];
    if (cid === 'hamate') gs.push(armBlob(X(x + 0.0005, y - 0.003, z + 0.0075), 0.0022, 0.0062, 0.0035, 1, V(0.1 * s, 1, 0.5), 8));
    if (cid === 'scaphoid') gs.push(armBlob(X(x + 0.0035, y - 0.0052, z + 0.0045), 0.0034, 0.0042, 0.0032, 1, null, 8));
    if (cid === 'capitate') gs.push(armBlob(X(x, y + 0.0062, z), 0.0058, 0.0058, 0.0058, 1, null, 10));
    attachMesh(F.hand, merge(gs), st, 'bone');
  }
  // metacarpals + phalanges: drawn on a natural 1.85 cm finger spacing (a flexion axis parallel to x does not care where along x a finger sits)
  const mcInfo = n => ({ name: `Metacarpal ${['I', 'II', 'III', 'IV', 'V'][n - 1]}`, latin: `Os metacarpale ${n}`, type: 'Long bone (miniature)',
    plain: n === 1 ? 'The thumb\'s metacarpal: short, thick and free to swing, which lets the thumb oppose.' : 'One of the long bones of the palm; its head is the knuckle.',
    landmarks: 'Base, shaft, head.', joints: 'Carpometacarpal and metacarpophalangeal (MCP) joints.',
    clinical: n === 5 ? 'A "boxer\'s fracture" breaks the neck of the 5th metacarpal after a punch.' : n === 1 ? 'A Bennett fracture breaks into the base of the thumb metacarpal.' : 'Knuckle fractures can rotate a finger: check that the fingers point to the scaphoid when making a fist.',
    fact: 'The hand has 27 bones: 8 carpals, 5 metacarpals, 14 phalanges.' });
  const armPh = (a, L, base, shaft, head, tuft) => (f, th) => {   // section of a phalanx: wide base, waisted shaft, pulley head; flat on the palm side
    const r = shaft + (base - shaft) * (1 - smooth(0, 0.22, f)) + (head - shaft) * smooth(0.72, 0.95, f) + (tuft || 0) * smooth(0.6, 0.9, f);
    const taper = 1 - 0.8 * smooth(0.9, 1, f) * (tuft ? 1 : 0.4);
    return armPolar(r * 1.05, r * 0.9, th, 2.2) * taper;
  };
  const FXH = [0.2205, 0.202, 0.1835, 0.165], MCB = [0.208, 0.1975, 0.187, 0.177];
  F.fingers.forEach((fg, fi) => {
    const dx = FXH[fi] - fg.x, st = boneStruct(`mc${fg.n}.${k}`, 'metacarpal', mcInfo(fg.n), ul, k);
    const hd = X(FXH[fi], fg.yh, -0.022), bs = X(MCB[fi], 0.8225, -0.0272), mid = lerpV(bs, hd, 0.5).add(V(0, 0, -0.0028));
    attachMesh(F.hand, merge([
      armTube([bs, mid, hd.clone().add(V(0, 0.004, -0.0005))], (f, th) => armPolar(0.0042 + 0.0034 * (1 - smooth(0, 0.2, f)) + 0.0014 * smooth(0.75, 1, f), 0.0041 + 0.0022 * (1 - smooth(0, 0.2, f)), th, 2.2) * (1 - 0.15 * smooth(0.92, 1, f)), { lat: V(1, 0, 0), ant: V(0, 0, 1), S: 14, R: 10 }),
      armBlob(hd, 0.0058, 0.0062, 0.0058, 1, null, 10),
    ]), st, 'bone');
    const segs = [['proximal', fg.mcp, fg.head, fg.lens[0]], ['middle', fg.pip, fg.head.clone().add(V(0, -fg.lens[0], 0.001)), fg.lens[1]], ['distal', fg.dip, fg.head.clone().add(V(0, -fg.lens[0] - fg.lens[1], 0.0015)), fg.lens[2]]];
    segs.forEach(([pn, pv, a, L]) => {
      const ph = boneStruct(`ph${fg.n}${pn[0]}.${k}`, 'phalanx', { name: `${pn[0].toUpperCase() + pn.slice(1)} phalanx, ${fg.nm.toLowerCase()} finger`, latin: 'Phalanx', type: 'Long bone (miniature)',
        plain: 'A finger bone. Each finger has three phalanges; the thumb has two.', landmarks: 'Base, shaft, head; distal phalanges end in a tuft under the nail.',
        joints: pn === 'proximal' ? 'MCP and PIP joints.' : pn === 'middle' ? 'PIP and DIP joints.' : 'DIP joint.', clinical: 'A "mallet finger" is a torn extensor tendon at the base of the distal phalanx.', fact: 'Phalanx comes from the Greek for a line of soldiers.' }, ul, k);
      const top = a.clone().add(V(dx * s, -0.0015, 0)), bot = a.clone().add(V(dx * s, -L + 0.0015, 0.0005)), dist = pn === 'distal';
      attachMesh(pv, merge([
        armTube([top, bot], armPh(top, L, dist ? 0.0052 : pn === 'proximal' ? 0.0058 : 0.0048, dist ? 0.0032 : 0.0036, dist ? 0.0034 : 0.0046, dist ? 0.0016 : 0), { lat: V(1, 0, 0), ant: V(0, 0, 1), S: 8, R: 10 }),
        dist ? null : armBlob(bot.clone().add(V(0, 0.0012, 0)), 0.0046, 0.0042, 0.0044, 1, null, 8),
      ]), ph, 'bone');
    });
  });
  {
    const T = F.thumb, base = X(0.217, 0.826, -0.022);
    const st = boneStruct(`mc1.${k}`, 'metacarpal', mcInfo(1), ul, k);
    attachMesh(F.hand, merge([
      armTube([base, lerpV(base, T.head, 0.5).add(V(0.0008 * s, 0, -0.002)), T.head.clone()], (f, th) => armPolar(0.0052 + 0.0042 * (1 - smooth(0, 0.25, f)) + 0.0012 * smooth(0.75, 1, f), 0.0048 + 0.0028 * (1 - smooth(0, 0.25, f)), th, 2.2), { lat: V(1, 0, 0), ant: V(0, 0, 1), S: 14, R: 10 }),
      armBlob(T.head.clone(), 0.0062, 0.0062, 0.0058, 1, null, 10),
    ]), st, 'bone');
    const p1 = boneStruct(`ph1p.${k}`, 'phalanx', { name: 'Proximal phalanx, thumb', latin: 'Phalanx proximalis pollicis', type: 'Long bone (miniature)', plain: 'The thumb has two phalanges.', landmarks: 'Base, shaft, head.', joints: 'MCP and IP joints of the thumb.', clinical: '"Skier\'s thumb" tears the ulnar collateral ligament at its base.', fact: 'Losing the thumb removes about 40% of hand function.' }, ul, k);
    const e1 = T.head.clone().addScaledVector(T.dir, T.lens[0]);
    attachMesh(T.mcp, merge([armTube([T.head.clone(), e1], armPh(null, T.lens[0], 0.0058, 0.0042, 0.0048, 0), { lat: V(1, 0, 0), ant: V(0, 0, 1), S: 8, R: 10 }), armBlob(e1, 0.0048, 0.0044, 0.0046, 1, null, 8)]), p1, 'bone');
    const p2 = boneStruct(`ph1d.${k}`, 'phalanx', { name: 'Distal phalanx, thumb', latin: 'Phalanx distalis pollicis', type: 'Long bone (miniature)', plain: 'The tip bone of the thumb.', landmarks: 'Base, tuft.', joints: 'Interphalangeal joint.', clinical: 'Crush injuries of the tip are common.', fact: 'The nail sits on its dorsal surface.' }, ul, k);
    attachMesh(T.ip, armTube([e1, e1.clone().addScaledVector(T.dir, T.lens[1])], armPh(null, T.lens[1], 0.0054, 0.0036, 0.0036, 0.0018), { lat: V(1, 0, 0), ant: V(0, 0, 1), S: 8, R: 10 }), p2, 'bone');
  }
}
// lower limb bones
for (const sd of SIDES) {
  const s = sd.s, k = sd.k, F = FR[k], P = POINTS[k], ll = 'll' + k, X = (x, y, z) => V(x * s, y, z);
  const H = P.H, K = P.K;
  const fe = boneStruct(`femur.${k}`, 'femur', BONES.femur, ll, k);
  attachMesh(F.fem, llGeo('femur', s), fe, 'bone');
  longBoneInner(fe, F.fem, X(0.128, 0.9, 0.0), X(0.09, 0.53, 0.0), 0.008, [[H, 0.019, 0.019, 0.019], [X(0.14, 0.905, -0.006), 0.013, 0.017, 0.013], [K.clone().add(V(0, 0.02, -0.005)), 0.034, 0.022, 0.021]]);
  const pa = boneStruct(`patella.${k}`, 'patella', BONES.patella, ll, k);
  attachMesh(F.tib, ell(0.021, 0.024, 0.0105, K.clone().add(V(0, 0.036, 0.035)), 16), pa, 'bone');
  const ti = boneStruct(`tibia.${k}`, 'tibia', BONES.tibia, ll, k);
  attachMesh(F.tib, llGeo('tibia', s), ti, 'bone');
  longBoneInner(ti, F.tib, X(0.088, 0.465, -0.002), X(0.08, 0.092, -0.005), 0.0085, [[K.clone().add(V(0, -0.03, 0)), 0.03, 0.02, 0.024], [X(0.08, 0.105, -0.005), 0.016, 0.015, 0.016]]);
  const fi = boneStruct(`fibula.${k}`, 'fibula', BONES.fibula, ll, k);
  attachMesh(F.tib, merge([
    ell(0.009, 0.009, 0.009, X(0.121, 0.45, -0.018), 10),
    latheBone(X(0.121, 0.445, -0.018), X(0.108, 0.07, -0.014), [0.008, 0.0055, 0.006, 0.006, 0.0055, 0.0065, 0.009], 12),
    ell(0.008, 0.016, 0.009, X(0.108, 0.068, -0.014), 10),
  ]), fi, 'bone');
  longBoneInner(fi, F.tib, X(0.121, 0.445, -0.018), X(0.108, 0.07, -0.014), 0.0028, null);
  // foot
  const ta = boneStruct(`talus.${k}`, 'talus', BONES.talus, ll, k);
  attachMesh(F.foot, llGeo('talus', s), ta, 'bone');
  const ca = boneStruct(`calcaneus.${k}`, 'calcaneus', BONES.calcaneus, ll, k);
  attachMesh(F.foot2, llGeo('calcaneus', s), ca, 'bone');
  const TARS = LL_TARS.map(([tid, c, r]) => [tid, X(...c), r]);
  for (const [tid, c, r] of TARS) {
    const st = boneStruct(`${tid}.${k}`, 'tarsal', { name: TARSAL_INFO[tid], latin: 'Os tarsi', type: 'Short bone · tarsal', plain: 'One of the 7 tarsal bones that form the back half of the foot and its arches.',
      landmarks: 'Articular facets for its neighbours.', joints: 'Intertarsal and tarsometatarsal joints.', clinical: tid === 'navicular' ? 'Stress fractures of the navicular occur in sprinters and are easily missed.' : 'The tarsometatarsal (Lisfranc) joint line can be disrupted in a twisting fall.',
      fact: 'The 7 tarsals: talus, calcaneus, navicular, cuboid and three cuneiforms.' }, ll, k);
    attachMesh(F.foot2, tarsalGeo(c, r), st, 'bone');
  }
  const MT = [[0.06, 0.145, [0.008, 0.006, 0.0055, 0.0075]], [0.073, 0.15, [0.006, 0.0042, 0.0038, 0.0052]], [0.086, 0.145, [0.006, 0.0042, 0.0038, 0.0052]], [0.098, 0.138, [0.0058, 0.004, 0.0036, 0.005]], [0.11, 0.128, [0.0062, 0.004, 0.0036, 0.0048]]];
  MT.forEach(([x, zh, rr], i) => {
    const n = i + 1;
    const st = boneStruct(`mt${n}.${k}`, 'metatarsal', { name: `Metatarsal ${['I', 'II', 'III', 'IV', 'V'][i]}`, latin: `Os metatarsale ${n}`, type: 'Long bone (miniature)',
      plain: n === 1 ? 'The big-toe metatarsal: short and strong, it takes about a third of forefoot load.' : 'A long bone of the forefoot; its head is part of the ball of the foot.',
      landmarks: 'Base, shaft, head.', joints: 'Tarsometatarsal and metatarsophalangeal joints.',
      clinical: n === 5 ? 'A fracture at the base of the 5th metatarsal (Jones fracture) heals slowly.' : n === 2 ? 'The 2nd metatarsal is the commonest site of a "march" stress fracture.' : 'Metatarsal heads bear weight at push-off.',
      fact: 'The metatarsal heads are the fulcrum when you rise on tiptoe.' }, ll, k);
    attachMesh(F.foot2, latheBone(X(x, 0.04, 0.078), X(x + (i === 0 ? 0.0 : 0.002), i === 0 ? 0.016 : 0.014, zh), rr, 10), st, 'bone');
    const lens = i === 0 ? [0.028, 0.022] : [0.02, 0.012, 0.01];
    let a = X(x + 0.001, i === 0 ? 0.014 : 0.012, zh + 0.004);
    lens.forEach((L, j) => {
      const nm = lens.length === 2 ? ['proximal', 'distal'][j] : ['proximal', 'middle', 'distal'][j];
      const ph = boneStruct(`toe${n}${nm[0]}.${k}`, 'toe', { name: `${nm[0].toUpperCase() + nm.slice(1)} phalanx, ${n === 1 ? 'big toe (hallux)' : `toe ${n}`}`, latin: 'Phalanx', type: 'Long bone (miniature)',
        plain: 'A toe bone: 14 in each foot, like the fingers.', landmarks: 'Base, shaft, head.', joints: 'Interphalangeal joints.', clinical: n === 1 ? 'Hallux valgus (a bunion) angles the big toe towards the others.' : 'Stubbed toes often fracture the proximal phalanx.', fact: 'The big toe has two phalanges; the others have three.' }, ll, k);
      const b = a.clone().add(V(0, -0.002, L));
      attachMesh(F.foot2, latheBone(a, b, i === 0 ? [0.0065, 0.005, 0.0055] : [0.0045, 0.0035, 0.0038], 10), ph, 'bone');
      a = b.clone().add(V(0, 0, 0.0015));
    });
  });
}

// ─── 2.8 Centre-of-mass and load anchors ──────────────────────────────────
for (const sd of SIDES) {
  const s = sd.s, F = FR[sd.k], P = POINTS[sd.k], C = COM[sd.k];
  C.upperArm = anchorAt(F.hum, lerpV(P.GH, P.E, 0.436));
  C.forearm = anchorAt(F.elb, lerpV(P.E, P.W, 0.43));
  C.hand = anchorAt(F.hand, P.W.clone().add(V(0, -0.075, 0.004)));
  C.grip = anchorAt(F.hand, P.W.clone().add(V(-0.004 * s, -0.072, 0.014)));
  C.thigh = anchorAt(F.fem, lerpV(P.H, P.K, 0.433));
  C.leg = anchorAt(F.tib, lerpV(P.K, P.A, 0.433));
  C.foot = anchorAt(F.foot2, V(0.082 * s, 0.04, 0.045));
  C.ankleW = anchorAt(F.tib, P.A.clone().add(V(0, 0.025, 0)));
  C.mtHeads = anchorAt(F.foot2, V(0.083 * s, 0.006, 0.14));
}
COM.C.head = anchorAt(FR.C.head, AO.clone().add(V(0, 0.06, 0.022)));
COM.C.headNeck = anchorAt(FR.C.head, AO.clone().add(V(0, 0.035, 0.016)));
COM.C.trunkUpper = anchorAt(FR.C.thorax, V(0, 1.22, 0.012));
COM.C.pelvisSeg = anchorAt(pelvisF, V(0, 0.97, 0.0));

// ─── 2.9 Muscles ──────────────────────────────────────────────────────────
const C_TENDON = new THREE.Color(0xe6d9c6);
function bellyW(t, tp, td) { if (t <= tp || t >= 1 - td) return 0; const u = (t - tp) / (1 - tp - td); return Math.pow(Math.sin(Math.PI * u), 0.75); }
for (const [base, M] of Object.entries(MUSCLES)) {
  for (const sd of SIDES) {
    const id = `${base}.${sd.k}`;
    const st = defStruct({ id, base, kind: 'muscle', layer: 'muscle', region: regionFor(M.region, sd.k), side: sd.k, info: M });
    const tone = 0.86 + 0.28 * hashStr(base);
    const belly = new THREE.Color(0xa8291f).multiplyScalar(tone);
    M.slips.forEach((sl, i) => {
      if (sl.sheet) {
        const cols = sl.sheet[0].map((_, j) => sl.sheet.map((row, r) => anchorAt(frameOf(sl.on[r], sd.k), V(row[j][0] * sd.s, row[j][1], row[j][2]))));
        const sw = new Sheet({
          cols, S: 40, R: 48, thick: sl.thick, flip: sd.s < 0,
          fray: u => sl.fray * (0.5 + 0.35 * Math.sin(u * 13) + 0.15 * Math.sin(u * 29 + 1)),   // the lower edge frays out into the chest fascia
          colorAt: t => C_TENDON.clone().lerp(belly, smooth(-0.05, 0.07, t) * smooth(-0.02, 0.03, 1 - t)),
        });
        sw.slip = sl; sw.slipIndex = i; addSweepMesh(st, sw, 'muscle'); return;
      }
      const anchors = sl.pts.map(p => mkAnchor(p, sd.k));
      const out = sl.out ? V(sl.out[0] * sd.s, sl.out[1], sl.out[2]) : null;
      const sw = new Sweep({
        anchors, S: 44, R: 18, ref: out,
        profile: t => {
          const w = bellyW(t, sl.tp, sl.td), rT = 0.0026, r = rT + (sl.r * sw.bulge - rT) * Math.pow(w, 0.8);
          return out ? [Math.max(rT * 0.8, r * sl.f), r] : [r, Math.max(rT, r * sl.f)];
        },
        colorAt: t => {
          if (sl.bands && sl.bands.some(b => Math.abs(t - b) < 0.014)) return C_TENDON;
          return C_TENDON.clone().lerp(belly, smooth(0, 0.28, bellyW(t, sl.tp, sl.td)));
        },
      });
      sw.slip = sl; sw.slipIndex = i;
      addSweepMesh(st, sw, 'muscle');
    });
  }
}
{ // diaphragm: a dome under the lungs
  const st = defStruct({ id: 'diaphragm', base: 'diaphragm', kind: 'muscle', layer: 'muscle', region: 'thorax', side: 'C', info: DIAPHRAGM });
  const g = new THREE.SphereGeometry(1, 36, 14, 0, Math.PI * 2, 0, 1.3);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) { const x = p.getX(i); p.setXYZ(i, x * 0.126, p.getY(i) * 0.06 + (x < 0 ? -x * 0.012 : 0), p.getZ(i) * 0.098); }
  g.translate(0, 1.19, -0.008); g.computeVertexNormals();
  const col = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) { const y = p.getY(i) - 1.19; const c = y > 0.045 ? C_TENDON : new THREE.Color(0xa52c28); col.set([c.r, c.g, c.b], i * 3); }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  attachMesh(FR.C.thorax, g, st, 'muscle');
}

// ─── 2.10 Nerves ──────────────────────────────────────────────────────────
const NERVE_PATHS = {
  musculocutaneous: [['thorax', 0.143, 1.41, 0.012], ['hum', 0.188, 1.33, 0.012], ['hum', 0.198, 1.2, 0.022], ['hum', 0.205, 1.12, 0.02], ['rad', 0.215, 1.0, 0.002]],
  axillary: [['thorax', 0.145, 1.398, -0.014], ['hum', 0.178, 1.36, -0.046], ['hum', 0.205, 1.352, -0.041], ['hum', 0.223, 1.33, -0.01]],
  radial: [['thorax', 0.145, 1.398, -0.014], ['hum', 0.175, 1.335, -0.043], ['hum', 0.2, 1.245, -0.048], ['hum', 0.218, 1.175, -0.025], ['hum', 0.216, 1.12, 0.004], ['rad', 0.216, 1.0, -0.004], ['rad', 0.22, 0.9, -0.013], ['hand', 0.215, 0.835, -0.037]],
  median: [['thorax', 0.14, 1.4, 0.008], ['hum', 0.176, 1.3, 0.006], ['hum', 0.183, 1.17, 0.016], ['hum', 0.188, 1.11, 0.018], ['elb', 0.19, 1.0, 0.012], ['elb', 0.193, 0.9, 0.002], ['hand', 0.196, 0.838, -0.013], ['hand', 0.205, 0.785, -0.016]],
  ulnar: [['thorax', 0.138, 1.39, 0.002], ['hum', 0.168, 1.25, -0.012], ['hum', 0.159, 1.125, -0.045], ['elb', 0.172, 1.0, -0.002], ['elb', 0.176, 0.885, -0.012], ['hand', 0.181, 0.835, -0.014], ['hand', 0.177, 0.77, -0.02]],
  phrenic: [['@C4', 0.03, 0, 0.02], ['thorax', 0.04, 1.45, 0.032], ['thorax', 0.048, 1.33, 0.05], ['thorax', 0.062, 1.215, 0.02]],
  femoral: [['@L3', 0.035, 0, -0.005], ['pelvis', 0.07, 1.0, 0.02], ['pelvis', 0.088, 0.945, 0.064], ['fem', 0.098, 0.86, 0.062], ['fem', 0.098, 0.78, 0.057], ['fem', 0.072, 0.62, 0.036], ['tib', 0.069, 0.43, 0.0], ['tib', 0.069, 0.2, 0.0], ['foot2', 0.064, 0.07, 0.03]],
  obturator: [['@L4', 0.03, 0, -0.005], ['pelvis', 0.05, 0.97, 0.0], ['pelvis', 0.045, 0.895, 0.042], ['fem', 0.06, 0.82, 0.03], ['fem', 0.072, 0.72, 0.012], ['fem', 0.07, 0.64, 0.004]],
  sciatic: [['pelvis', 0.03, 0.985, -0.056], ['pelvis', 0.072, 0.925, -0.074], ['fem', 0.098, 0.86, -0.064], ['fem', 0.1, 0.7, -0.043], ['fem', 0.092, 0.57, -0.037]],
  tibial: [['fem', 0.092, 0.57, -0.037], ['fem', 0.09, 0.52, -0.041], ['tib', 0.088, 0.45, -0.045], ['tib', 0.08, 0.3, -0.039], ['tib', 0.07, 0.11, -0.031], ['foot2', 0.068, 0.05, -0.022], ['foot2', 0.075, 0.018, 0.06]],
  commonFibular: [['fem', 0.092, 0.57, -0.037], ['fem', 0.112, 0.52, -0.037], ['tib', 0.125, 0.455, -0.027], ['tib', 0.131, 0.425, -0.004], ['tib', 0.112, 0.3, 0.027], ['tib', 0.092, 0.12, 0.031], ['foot2', 0.078, 0.06, 0.07]],
};
function nerveStruct(id, base, side) {
  const N = NERVES[base];
  return defStruct({ id, base, kind: 'nerve', layer: 'nerve', region: regionFor(N.region, side), side, info: N });
}
for (const sd of SIDES) {
  for (const [base, spec] of Object.entries(NERVE_PATHS)) {
    const N = NERVES[base], st = nerveStruct(`${base}.${sd.k}`, base, sd.k);
    const sw = new Sweep({ anchors: spec.map(p => mkAnchor(p, sd.k)), S: 40, R: 8, profile: t => { const r = N.r * (1 - 0.35 * t); return [r, r]; } });
    addSweepMesh(st, sw, 'nerve');
  }
  // brachial plexus: 5 roots → 3 trunks → 6 divisions → 3 cords
  const s = sd.s, st = nerveStruct(`brachialPlexus.${sd.k}`, 'brachialPlexus', sd.k);
  const T = { UT: ['thorax', 0.07, 1.49, 0.002], MT: ['thorax', 0.072, 1.475, -0.006], LT: ['thorax', 0.07, 1.46, -0.012], LC: ['thorax', 0.143, 1.41, 0.012], PC: ['thorax', 0.145, 1.398, -0.014], MC: ['thorax', 0.138, 1.39, 0.002] };
  const roots = { C5: ['@C5', 0.022, 0, -0.006], C6: ['@C6', 0.022, 0, -0.006], C7: ['@C7', 0.022, 0, -0.006], C8: ['@C7', 0.022, -0.009, -0.006], T1: ['@T1', 0.024, -0.006, -0.01] };
  const links = [['C5', 'UT'], ['C6', 'UT'], ['C7', 'MT'], ['C8', 'LT'], ['T1', 'LT'], ['UT', 'LC'], ['UT', 'PC'], ['MT', 'LC'], ['MT', 'PC'], ['LT', 'PC'], ['LT', 'MC']];
  for (const [a, b] of links) {
    const A = roots[a] || T[a], B = T[b];
    const pa = mkAnchor(A, sd.k), pb = mkAnchor(B, sd.k);
    const wa = pa.getWorldPosition(V()), wb = pb.getWorldPosition(V());
    const mid = anchorAt(FR.C.thorax, lerpV(wa, wb, 0.5).add(V(0, -0.006, roots[a] ? 0.004 : 0)));
    const sw = new Sweep({ anchors: [pa, mid, pb], S: 14, R: 6, profile: () => [0.0026, 0.0026] });
    addSweepMesh(st, sw, 'nerve', { region: 'ul' + sd.k });
  }
}
{ // spinal cord + cauda equina, brain
  const st = nerveStruct('spinalCord', 'spinalCord', 'C');
  const anchors = [anchorAt(FR.C.head, AO.clone().add(V(0, 0.05, -0.016)))];
  const order = ['C1', 'C2', 'C3', 'C4', 'C5', 'C6', 'C7', 'T1', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'T8', 'T9', 'T10', 'T11', 'T12', 'L1'];
  for (const id of order) { const v = VERT[id]; anchors.push(anchorAt(v.pivot, v.pivot.localToWorld(V(0, v.hd + v.hb / 2, -(v.rb + v.rc * 0.85))))); }
  const sw = new Sweep({ anchors, S: 80, R: 10, profile: t => { const r = 0.0052 * (t > 0.92 ? 1 - (t - 0.92) * 6 : 1) * (t > 0.08 && t < 0.25 ? 1.12 : 1); return [r, r * 0.85]; } });
  addSweepMesh(st, sw, 'nerve', { region: 'thorax' });
  const lumb = ['L1', 'L2', 'L3', 'L4', 'L5'];
  for (const dx of [-0.0025, 0, 0.0025]) {
    const an = lumb.map(id => { const v = VERT[id]; return anchorAt(v.pivot, v.pivot.localToWorld(V(dx, v.hd + v.hb / 2, -(v.rb + v.rc * 0.85)))); });
    an.push(anchorAt(pelvisF, V(dx, 0.975, -0.075)));
    addSweepMesh(st, new Sweep({ anchors: an, S: 24, R: 6, profile: () => [0.0016, 0.0016] }), 'nerve', { region: 'core' });
  }
  const br = nerveStruct('brain', 'brain', 'C');
  attachMesh(FR.C.head, merge([
    ell(0.066, 0.064, 0.085, AO.clone().add(V(0, 0.1, 0.006)), 28),
    ell(0.046, 0.025, 0.03, AO.clone().add(V(0, 0.047, -0.05)), 16),
    cyl(AO.clone().add(V(0, 0.065, -0.012)), AO.clone().add(V(0, 0.004, -0.018)), 0.012, 0.0085, 12),
  ]), br, 'brain');
}

// ─── 2.11 Vessels ─────────────────────────────────────────────────────────
const VESSEL_PATHS = {
  subclavian: { pre: { L: [['thorax', 0.022, 1.402, 0.002]] }, pts: [['thorax', 0.03, 1.432, 0.022], ['thorax', 0.07, 1.468, 0.017], ['thorax', 0.115, 1.448, 0.006], ['thorax', 0.145, 1.405, 0.002]] },
  brachialA: { pts: [['thorax', 0.145, 1.405, 0.002], ['hum', 0.178, 1.32, 0.01], ['hum', 0.185, 1.18, 0.02], ['hum', 0.19, 1.1, 0.024]] },
  radialA: { pts: [['hum', 0.19, 1.1, 0.024], ['rad', 0.205, 1.02, 0.012], ['rad', 0.214, 0.92, 0.006], ['rad', 0.218, 0.875, -0.012], ['hand', 0.214, 0.83, -0.03]] },
  ulnarA: { pts: [['hum', 0.19, 1.1, 0.024], ['elb', 0.18, 1.02, 0.012], ['elb', 0.174, 0.9, 0.002], ['hand', 0.18, 0.835, -0.012], ['hand', 0.198, 0.795, -0.008]] },
  carotid: { pre: { L: [['thorax', 0.012, 1.402, 0.012]] }, pts: [['thorax', 0.024, 1.44, 0.03], ['@C6', 0.026, 0, 0.04], ['@C4', 0.028, 0, 0.042], ['@C2', 0.032, 0, 0.038], ['head', 0.034, 1.61, 0.03]] },
  jugular: { pts: [['head', 0.042, 1.605, 0.005], ['@C3', 0.037, 0, 0.035], ['@C5', 0.037, 0, 0.04], ['thorax', 0.035, 1.45, 0.031], ['thorax', 0.02, 1.42, 0.036]] },
  iliacA: { pts: [['@L4', 0.0, -0.005, 0.03], ['pelvis', 0.035, 1.0, 0.025], ['pelvis', 0.065, 0.965, 0.046], ['pelvis', 0.08, 0.935, 0.061]] },
  femoralA: { pts: [['pelvis', 0.08, 0.935, 0.061], ['fem', 0.085, 0.86, 0.06], ['fem', 0.075, 0.75, 0.045], ['fem', 0.068, 0.64, 0.022], ['fem', 0.075, 0.56, -0.02]] },
  poplitealA: { pts: [['fem', 0.075, 0.56, -0.02], ['fem', 0.086, 0.52, -0.035], ['tib', 0.088, 0.46, -0.039], ['tib', 0.09, 0.42, -0.03]] },
  postTibialA: { pts: [['tib', 0.09, 0.42, -0.03], ['tib', 0.08, 0.3, -0.034], ['tib', 0.068, 0.12, -0.029], ['foot2', 0.066, 0.06, -0.019], ['foot2', 0.072, 0.02, 0.04]] },
  antTibialA: { pts: [['tib', 0.09, 0.42, -0.03], ['tib', 0.106, 0.4, 0.0], ['tib', 0.1, 0.28, 0.023], ['tib', 0.085, 0.12, 0.031], ['foot2', 0.072, 0.065, 0.051], ['foot2', 0.068, 0.052, 0.09]] },
  cephalic: { pts: [['hand', 0.212, 0.83, -0.043], ['rad', 0.223, 0.95, -0.002], ['hum', 0.22, 1.12, 0.025], ['hum', 0.215, 1.28, 0.035], ['thorax', 0.168, 1.42, 0.051], ['thorax', 0.14, 1.43, 0.02]] },
  basilic: { pts: [['hand', 0.176, 0.83, -0.041], ['elb', 0.167, 0.96, -0.008], ['hum', 0.165, 1.12, 0.004], ['hum', 0.17, 1.25, 0.0], ['thorax', 0.148, 1.385, -0.004]] },
  medianCubital: { pts: [['hum', 0.216, 1.09, 0.027], ['hum', 0.195, 1.104, 0.031], ['hum', 0.169, 1.12, 0.012]] },
  greatSaphenous: { pts: [['foot2', 0.062, 0.075, 0.031], ['tib', 0.057, 0.2, 0.014], ['tib', 0.059, 0.4, -0.013], ['fem', 0.059, 0.5, -0.025], ['fem', 0.061, 0.7, 0.023], ['fem', 0.075, 0.86, 0.062], ['pelvis', 0.082, 0.925, 0.065]] },
  femoralV: { pts: [['pelvis', 0.072, 0.932, 0.058], ['fem', 0.074, 0.85, 0.056], ['fem', 0.068, 0.75, 0.04], ['fem', 0.063, 0.64, 0.016], ['fem', 0.08, 0.56, -0.027], ['tib', 0.093, 0.46, -0.045], ['tib', 0.093, 0.42, -0.035]] },
};
const CENTRAL_VESSELS = {
  aorta: [['thorax', 0.004, 1.3, 0.045], ['thorax', 0.0, 1.36, 0.046], ['thorax', 0.004, 1.396, 0.03], ['thorax', 0.02, 1.401, 0.0], ['thorax', 0.026, 1.385, -0.025], ['thorax', 0.024, 1.33, -0.033], ['thorax', 0.018, 1.22, -0.026], ['@L1', 0.008, 0, 0.032], ['@L3', 0.004, 0, 0.032], ['@L4', 0.0, -0.005, 0.03]],
  brachiocephalic: [['thorax', 0.004, 1.396, 0.033], ['thorax', -0.012, 1.425, 0.033], ['thorax', -0.022, 1.44, 0.03]],
  svc: [['thorax', -0.022, 1.425, 0.036], ['thorax', -0.02, 1.36, 0.036], ['thorax', -0.016, 1.32, 0.031]],
  ivc: [['thorax', -0.012, 1.25, 0.02], ['thorax', -0.02, 1.2, 0.006], ['@L1', -0.023, 0, 0.032], ['@L3', -0.021, 0, 0.032], ['@L5', -0.012, 0, 0.032]],
};
function vesselStruct(id, base, side) {
  const Vd = VESSELS[base];
  return defStruct({ id, base, kind: Vd.kind, layer: Vd.kind, region: regionFor(Vd.region, side), side, info: Vd });
}
for (const sd of SIDES) {
  for (const [base, spec] of Object.entries(VESSEL_PATHS)) {
    const Vd = VESSELS[base], st = vesselStruct(`${base}.${sd.k}`, base, sd.k);
    let pts = spec.pts;
    if (spec.pre && spec.pre[sd.k]) pts = [...spec.pre[sd.k], ...pts];
    if (base === 'carotid' && sd.k === 'R') pts = [['thorax', -0.022 * -1, 1.44, 0.03], ...pts.slice(1)];
    const sw = new Sweep({ anchors: pts.map(p => mkAnchor(p, sd.k)), S: 40, R: 10, hollow: 0.28, profile: () => [Vd.r, Vd.r] });
    addSweepMesh(st, sw, Vd.kind);
  }
}
for (const [base, pts] of Object.entries(CENTRAL_VESSELS)) {
  const Vd = VESSELS[base], st = vesselStruct(base, base, 'C');
  const sw = new Sweep({ anchors: pts.map(p => mkAnchor(p, 'C')), S: 60, R: 14, hollow: 0.22, profile: t => { const r = Vd.r * (base === 'aorta' ? 1.1 - 0.3 * t : 1); return [r, r]; } });
  addSweepMesh(st, sw, Vd.kind, { region: base === 'ivc' ? 'core' : 'thorax' });
}
{ // heart
  const st = vesselStruct('heart', 'heart', 'C');
  const g1 = ell(0.047, 0.06, 0.041, V(0, 0, 0), 24); g1.rotateX(-0.35); g1.rotateZ(0.55); g1.translate(0.02, 1.29, 0.036);
  const g2 = ell(0.04, 0.028, 0.03, V(-0.006, 1.335, 0.022), 16);
  const g3 = ell(0.012, 0.01, 0.014, V(0.03, 1.33, 0.05), 10);
  attachMesh(FR.C.thorax, merge([g1, g2, g3]), st, 'heart');
}

// ─── 2.12 Skin envelope (Layer 0) ─────────────────────────────────────────
const SKIN_ST = defStruct({ id: 'skin', base: 'skin', kind: 'skin', layer: 'skin', region: 'body', side: 'C', info: SKIN });
// Monotone cubic through the table rows: an ease per interval stood still at every row, which terraced the torso into
// horizontal bands; this keeps the slope running through the rows and still never overshoots the drawn radii.
function tableProfile(rows) {   // rows: [d, rx, rz, offN, offB] by distance from start
  const n = rows.length, M = rows.map(() => [0, 0, 0, 0]), v = (i, c) => rows[i][c + 1] || 0;
  for (let c = 0; c < 4; c++) for (let i = 0; i < n; i++) {
    const h0 = i ? rows[i][0] - rows[i - 1][0] : 0, h1 = i < n - 1 ? rows[i + 1][0] - rows[i][0] : 0;
    const s0 = i ? (v(i, c) - v(i - 1, c)) / h0 : 0, s1 = i < n - 1 ? (v(i + 1, c) - v(i, c)) / h1 : 0;
    M[i][c] = !i ? s1 : i === n - 1 ? s0 : s0 * s1 <= 0 ? 0 : 3 * (h0 + h1) / ((2 * h1 + h0) / s0 + (h1 + 2 * h0) / s1);
  }
  return (t, d) => {
    let i = 0; while (i < n - 2 && d > rows[i + 1][0]) i++;
    const h = rows[i + 1][0] - rows[i][0], f = clamp((d - rows[i][0]) / h, 0, 1), f2 = f * f, f3 = f2 * f, out = [0, 0, 0, 0];
    for (let c = 0; c < 4; c++) out[c] = v(i, c) * (2 * f3 - 3 * f2 + 1) + v(i + 1, c) * (3 * f2 - 2 * f3) + h * (M[i][c] * (f3 - 2 * f2 + f) + M[i + 1][c] * (f3 - f2));
    return out;
  };
}
// Trunk, buttocks and thighs are separate tubes, so on their own they meet in hard crossing lines. BLEND lists them; after
// every redraw blendSkin() reads the tubes back as distance fields, takes one smooth union of all five and moves each
// vertex near a crossing onto it, with its normal. Both sides of a crossing then lie on the same surface with the same
// shading, so the join disappears in any pose, without a second mesh to skin.
const BLEND = { ready: false, tubes: [], kSide: 0.012, kThigh: 0.004, kBack: 0.04, kLeg: 0.046 };   // tubes: trunk, buttock R/L, leg R/L; k = width of each melt (m)
function blendTube(sw, tMax) { BLEND.tubes.push({ sw, n: Math.round(sw.S * tMax), i: 0, d: 0, x: 0, y: 0, z: 0 }); }   // only rings up to tMax take part
// signed distance (first order) and gradient of one tube at a point → T.d, T.x/y/z. `hop` walks from the last ring found.
function tubeDist(T, x, y, z, hop) {
  const g = T.sw.geometry.userData, F = g.frames, W = T.k, R = T.sw.R, S = T.sw.S, top = Math.min(S, T.n + 6);
  const d2 = i => { const o = i * 14, a = x - F[o], b = y - F[o + 1], c = z - F[o + 2]; return a * a + b * b + c * c; };
  let i = T.i, bd = d2(i);
  if (hop) for (;;) {
    const a = i ? d2(i - 1) : Infinity, b = i < top ? d2(i + 1) : Infinity;
    if (a < bd && a <= b) { i--; bd = a; } else if (b < bd) { i++; bd = b; } else break;
  } else for (let q = 0; q <= top; q++) { const v = d2(q); if (v < bd) { bd = v; i = q; } }
  T.i = i;
  const far = Math.sqrt(bd) - T.reach; if (far > 0.05) { T.d = far; T.x = T.y = T.z = 0; return; }   // wider than any melt: no part in it
  const pl = q => { const o = q * 14; return (x - F[o]) * F[o + 9] + (y - F[o + 1]) * F[o + 10] + (z - F[o + 2]) * F[o + 11]; };
  let s = pl(i); if ((s < 0 && i > 0) || i === S) { i--; s = pl(i); }
  const s1 = pl(i + 1), den = s - s1, f = clamp(den > 1e-6 ? s / den : 0, 0, 1);   // between the two ring planes, so a ring's own vertices read exactly 0
  const past = i === 0 && s < 0 ? -s : i === S - 1 && s1 > 0 ? s1 : 0, mid = past > 0 ? 0 : 1;   // past an open end: distance to a rounded tip
  let e = 0, gx = 0, gy = 0, gz = 0;
  for (let q = 0; q < 2; q++) {
    const o = (i + q) * 14, wt = q ? f : 1 - f, dx = x - F[o], dy = y - F[o + 1], dz = z - F[o + 2], rx = F[o + 12], rz = F[o + 13];
    const u = (dx * F[o + 3] + dy * F[o + 4] + dz * F[o + 5]) / rx, v = (dx * F[o + 6] + dy * F[o + 7] + dz * F[o + 8]) / rz;
    const j = (Math.atan2(v, u) / (Math.PI * 2) + 1) * R, j0 = Math.floor(j), fj = j - j0, ja = (i + q) * R + j0 % R, jb = (i + q) * R + (j0 + 1) % R, k = W[ja] * (1 - fj) + W[jb] * fj;
    const h = Math.max(Math.hypot(u, v), 0.05), eq = h / k, a = wt * u / (h * k * rx), b = wt * v / (h * k * rz), c = -wt * Math.min(eq, 1.25) * (T.s[ja] * (1 - fj) + T.s[jb] * fj) * mid;   // c: the taper along the tube (capped: far off it would understate the distance)
    e += eq * wt;
    gx += a * F[o + 3] + b * F[o + 6] + c * F[o + 9]; gy += a * F[o + 4] + b * F[o + 7] + c * F[o + 10]; gz += a * F[o + 5] + b * F[o + 8] + c * F[o + 11];
  }
  const gl = Math.max(Math.hypot(gx, gy, gz), 0.5 / Math.max(F[i * 14 + 12], F[i * 14 + 13]));   // the floor holds on the axis, where the gradient dies
  T.d = (e - 1) / gl; T.x = gx / gl; T.y = gy / gl; T.z = gz / gl;
  if (past > 0) {   // round off the end: a flat cap made the distance jump at its rim, which crumpled the skin between the thighs
    const o = s < 0 ? 0 : S * 14, re = (F[o + 12] + F[o + 13]) / 2, r = Math.max(T.d + re, 0), l = Math.max(Math.hypot(r, past), 1e-6), a = r / l, b = (s < 0 ? -past : past) / l;
    T.x = T.x * a + F[o + 9] * b; T.y = T.y * a + F[o + 10] * b; T.z = T.z * a + F[o + 11] * b; T.d = l - re;
  }
}
function smoothUnion(o, a, b, k) {   // polynomial smooth minimum of two distances, with the matching gradient
  const h = Math.max(k - Math.abs(a.d - b.d), 0) / k, wb = a.d < b.d ? h / 2 : 1 - h / 2, d = Math.min(a.d, b.d) - h * h * k / 4;
  const x = a.x + (b.x - a.x) * wb, y = a.y + (b.y - a.y) * wb, z = a.z + (b.z - a.z) * wb;
  o.d = d; o.x = x; o.y = y; o.z = z; return o;
}
function blendSkin() {
  const B = BLEND, Q = B.tubes;
  if (!B.ready || !Q.some(T => T.sw.filled)) return;
  for (const T of Q) if (!T.sw.filled) T.sw.update(true);   // a neighbour still holds its last melt: redraw it plain first
  for (const T of Q) {   // each vertex's radius over the drawn ellipse, read back before anything moves
    const { S, R, geometry: g } = T.sw, F = g.userData.frames, P = g.attributes.position.array; T.k = T.k || new Float32Array((S + 1) * R); T.s = T.s || new Float32Array((S + 1) * R);
    for (let i = 0; i <= S; i++) for (let j = 0, o = i * 14; j < R; j++) {
      const q = (i * R + j) * 3, dx = P[q] - F[o], dy = P[q + 1] - F[o + 1], dz = P[q + 2] - F[o + 2];
      T.k[i * R + j] = Math.hypot((dx * F[o + 3] + dy * F[o + 4] + dz * F[o + 5]) / F[o + 12], (dx * F[o + 6] + dy * F[o + 7] + dz * F[o + 8]) / F[o + 13]);
    }
    for (let i = 0; i <= S; i++) {   // and how fast it widens along the tube, as a share of itself (centred, so normals do not facet ring by ring)
      const a = Math.max(0, i - 1), b = Math.min(S, i + 1), A = a * 14, C = b * 14, ds = Math.max(Math.hypot(F[C] - F[A], F[C + 1] - F[A + 1], F[C + 2] - F[A + 2]), 1e-4);
      const ease = smooth(0, 4, i) * smooth(0, 4, S - i);   // eased out at the tips, where the distance carries on without a taper
      for (let j = 0; j < R; j++) { const r0 = T.k[a * R + j] * (F[A + 12] + F[A + 13]), r1 = T.k[b * R + j] * (F[C + 12] + F[C + 13]); T.s[i * R + j] = ease * (r1 - r0) / ds / (T.k[i * R + j] * (F[i * 14 + 12] + F[i * 14 + 13])); }
    }
    T.reach = 0; for (let i = 0; i <= Math.min(S, T.n + 6); i++) for (let j = 0; j < R; j++) T.reach = Math.max(T.reach, T.k[i * R + j] * Math.max(F[i * 14 + 12], F[i * 14 + 13]));
    T.sw.filled = false;
  }
  const s1 = {}, s2 = {}, s3 = {}, deep = 0.016;
  const field = (x, y, z, hop) => {
    for (const T of Q) tubeDist(T, x, y, z, hop);
    return smoothUnion(s1, smoothUnion(s1, Q[0], smoothUnion(s2, Q[1], Q[2], B.kSide), B.kBack), smoothUnion(s3, Q[3], Q[4], B.kThigh), B.kLeg);
  };
  for (const T of Q) {
    const { S, R, geometry: g } = T.sw, P = g.attributes.position.array, N = g.attributes.normal.array, last = (S + 1) * R;
    const nv = (T.n + 1) * R;
    for (let q = 0; q < nv * 3; q += 3) {
      let x = P[q], y = P[q + 1], z = P[q + 2], f = field(x, y, z, q % 24 !== 0);   // a full ring search every eighth vertex; its neighbours walk on from there
      const own = -f.d; if (own < 2e-4) continue;   // no neighbour near enough to matter
      const iso = Math.min(0, deep - own);   // vertices well inside a neighbour stay hidden, sinking away gradually
      for (let it = 0; it < 4; it++) {
        const m = clamp(iso - f.d, -0.012, 0.012); x += f.x * m; y += f.y * m; z += f.z * m;
        if (Math.abs(m) < 3e-4) break;
        f = field(x, y, z, true);
      }
      P[q] = x; P[q + 1] = y; P[q + 2] = z;
      const w = smooth(0, 0.004, own), nx = N[q] + (f.x - N[q]) * w, ny = N[q + 1] + (f.y - N[q + 1]) * w, nz = N[q + 2] + (f.z - N[q + 2]) * w, l = Math.hypot(nx, ny, nz) || 1;
      N[q] = nx / l; N[q + 1] = ny / l; N[q + 2] = nz / l;
    }
    for (let c = 0; c < 2; c++) {   // cap centres follow the middle of their melted ring, so an end closes flat: no hole, no point
      const o = (last + c) * 3, F = g.userData.frames;
      for (let a = 0; a < 3; a++) { let m = 0; for (let j = 0; j < R; j++) m += P[(c * S * R + j) * 3 + a]; P[o + a] = m / R; N[o + a] = F[c * S * 14 + 9 + a] * (c ? 1 : -1); }
    }
  }
}
{
  // trunk, crotch to neck base: buttocks and hips at the bottom (its cap hides between the thighs), waist, ribcage,
  // and a top that narrows into the neck so the trapezius slope carries the shoulder line instead of a flat shelf
  // (the axis stays nearly straight in depth: a kink here bunches the back's rings into a crease)
  const torso = new Sweep({
    anchors: [['pelvis', 0, 0.8, -0.02], ['pelvis', 0, 0.93, -0.012], ['@L4', 0, 0, 0.034], ['@L2', 0, 0, 0.034], ['thorax', 0, 1.22, -0.002], ['thorax', 0, 1.33, -0.006], ['thorax', 0, 1.43, -0.016], ['thorax', 0, 1.505, -0.03]].map(p => mkAnchor(p, 'C')),
    S: 84, R: 44,
    profile: tableProfile([[0, 0.008, 0.014, 0, 0.012], [0.02, 0.025, 0.036, 0, 0.012], [0.045, 0.052, 0.06, 0, 0.012], [0.07, 0.088, 0.082, 0, 0.012], [0.1, 0.132, 0.103, 0, 0.011], [0.125, 0.158, 0.111, 0, 0.01], [0.155, 0.17, 0.112, 0, 0.01], [0.195, 0.167, 0.109, 0, 0.011], [0.255, 0.156, 0.104, 0, 0.013], [0.305, 0.149, 0.104, 0, 0.014], [0.405, 0.15, 0.11, 0, 0.011], [0.505, 0.156, 0.115, 0, 0.009], [0.575, 0.158, 0.118, 0, 0.012], [0.615, 0.15, 0.106, 0, 0.008], [0.645, 0.128, 0.088, 0, 0.004], [0.67, 0.1, 0.07], [0.695, 0.066, 0.056], [0.715, 0.045, 0.045]]),
  });
  addSweepMesh(SKIN_ST, torso, 'skin', { regionFn: p => (p.y > 1.2 ? 'thorax' : 'core') });
  blendTube(torso, 0.4);
  // buttocks: one mass per side over gluteus maximus, meeting at the natal cleft, ending in the gluteal fold over the thigh
  for (const s of [1, -1]) {
    const bt = new Sweep({ anchors: [[0.062, 1.03, -0.042], [0.072, 0.93, -0.074], [0.071, 0.855, -0.066], [0.074, 0.812, -0.036]].map(([x, y, z]) => anchorAt(FR.C.pelvis, V(x * s, y, z))), S: 20, R: 20,
      profile: tableProfile([[0, 0.02, 0.02], [0.05, 0.05, 0.046], [0.11, 0.07, 0.066], [0.17, 0.068, 0.064], [0.21, 0.048, 0.043], [0.228, 0.028, 0.024], [0.24, 0.006, 0.006]]) });
    bt.noWrap = true; blendTube(bt, 1);
    addSweepMesh(SKIN_ST, bt, 'skin', { region: 'core' });
  }
  const neck = new Sweep({ anchors: [['thorax', 0, 1.44, -0.016], ['@C5', 0, 0, 0.012], ['@C2', 0, 0, 0.012], ['head', 0, 1.585, -0.03]].map(p => mkAnchor(p, 'C')), S: 20, R: 20, profile: tableProfile([[0, 0.07, 0.064], [0.05, 0.06, 0.06], [0.09, 0.055, 0.058], [0.2, 0.056, 0.058]]) });
  neck.noWrap = true;
  addSweepMesh(SKIN_ST, neck, 'skin', { region: 'head' });
  const hs = headSurface(headSkinField, headAxis(-0.096, 0.096, 0.003), headAxis(-0.075, 0.193, 0.003), headAxis(-0.126, 0.136, 0.003));
  attachMesh(FR.C.head, hs.translate(AO.x, AO.y, AO.z), SKIN_ST, 'skin', { region: 'head' });
  for (const sd of SIDES) {
    const k = sd.k, F = FR[k];
    // arm: starts at the base of the neck on the shoulder girdle and runs along the trapezius ridge to the acromion,
    // where it turns down; the outside of that turn is the deltoid cap. Ends past the knuckles as the palm.
    // (Along the ridge the first radius is its height and the second its depth; down the arm, width and depth.)
    const arm = new Sweep({
      anchors: [['scap', 0.07, 1.475, -0.035], ['scap', 0.15, 1.44, -0.026], ['hum', 0.196, 1.36, -0.022], ['hum', 0.2, 1.28, -0.022], ['elb', 0.19, 1.105, -0.03], ['rad', 0.2, 1.0, -0.025], ['hand', 0.195, 0.86, -0.027], ['hand', 0.193, 0.8, -0.022], ['hand', 0.193, 0.756, -0.021], ['hand', 0.193, 0.745, -0.021]].map(p => mkAnchor(p, k)),
      S: 72, R: 22,
      profile: tableProfile([[0, 0.014, 0.018], [0.025, 0.026, 0.042], [0.06, 0.032, 0.05], [0.1, 0.044, 0.054], [0.15, 0.05, 0.055], [0.22, 0.048, 0.05], [0.31, 0.044, 0.046], [0.4, 0.04, 0.04], [0.437, 0.037, 0.037], [0.52, 0.04, 0.036], [0.62, 0.033, 0.028], [0.684, 0.028, 0.019], [0.7, 0.029, 0.018], [0.72, 0.031, 0.0155, 0, 0.002], [0.765, 0.031, 0.0145, 0, 0.002], [0.783, 0.029, 0.0115, 0, 0.001], [0.795, 0.022, 0.007], [0.801, 0.012, 0.004]]),
    });
    arm.wrapEnd = 0.69;   // past the wrist the hand is drawn: wrapping it swallowed the thumb into a mitten
    addSweepMesh(SKIN_ST, arm, 'skin', { region: 'ul' + k });
    // the palm above is a flat core; each finger is a ray from the carpus along its metacarpal, so the rays round off
    // the palm's edges, ridge the back of the hand, swell into the knuckle line and run on as the fingers
    const s = sd.s, H = (x, y, z) => anchorAt(F.hand, V(x * s, y, z)), cumD = an => { const p = an.map(a => a.getWorldPosition(V())); let d = 0; return p.map((q, i) => (d += i ? q.distanceTo(p[i - 1]) : 0)); };
    const FXH = [0.2205, 0.202, 0.1835, 0.165], MCB = [0.208, 0.1975, 0.187, 0.177], FSC = [0.98, 1, 0.95, 0.85];
    F.fingers.forEach((f, fi) => {
      const x = FXH[fi] * s, L0 = f.lens[0], L1 = f.lens[1], c = FSC[fi];
      const h = V(x, f.yh, -0.022), an = [H(MCB[fi], 0.834, -0.027), H((MCB[fi] + FXH[fi]) / 2, 0.79, -0.026), anchorAt(f.mcp, h), anchorAt(f.pip, h.clone().add(V(0, -L0, 0.001))), anchorAt(f.dip, h.clone().add(V(0, -L0 - L1, 0.0015))), anchorAt(f.dip, h.clone().add(V(0, -L0 - L1 - f.lens[2] - 0.0035, 0.002)))];
      const [, , a, b, e, g] = cumD(an), rp = fi === 0 || fi === 3 ? 0.0115 : 0.0102;   // the outer rays are the palm's rounded edges
      addSweepMesh(SKIN_ST, new Sweep({ anchors: an, S: 26, R: 12, profile: tableProfile([[0, 0.004, 0.004], [0.025, rp, 0.0095], [a - 0.012, rp * 0.98, 0.0098], [a, 0.0098 * c, 0.0094 * c, 0, -0.0012], [a + 0.012, 0.0088 * c, 0.008 * c], [b, 0.0086 * c, 0.008 * c, 0, -0.0006], [b + 0.008, 0.0078 * c, 0.0072 * c], [e, 0.0076 * c, 0.007 * c], [e + 0.006, 0.0073 * c, 0.0068 * c, 0, 0.0006], [g - 0.005, 0.0068 * c, 0.006 * c, 0, 0.0008], [g, 0.003, 0.0025]]) }), 'skin', { region: 'ul' + k });
    });
    // hypothenar eminence: the fleshy ulnar edge of the palm
    { const an = [H(0.18, 0.846, -0.02), H(0.17, 0.805, -0.017), H(0.165, 0.768, -0.02)], [, , L] = cumD(an);
      addSweepMesh(SKIN_ST, new Sweep({ anchors: an, S: 12, R: 12, profile: tableProfile([[0, 0.006, 0.006], [0.025, 0.0125, 0.011], [L - 0.025, 0.0115, 0.0105], [L, 0.005, 0.005]]) }), 'skin', { region: 'ul' + k }); }
    // thumb with the thenar eminence: a thick root palmar to the first metacarpal that thins into the thumb, and the web to the index
    {
      const T = F.thumb, ip = T.head.clone().addScaledVector(T.dir, T.lens[0]);
      const an = [H(0.204, 0.838, -0.022), H(0.217, 0.808, -0.011), anchorAt(T.mcp, T.head.clone()), anchorAt(T.ip, ip), anchorAt(T.ip, ip.clone().addScaledVector(T.dir, T.lens[1] + 0.004))];
      const [, d1, d2, d3, d4] = cumD(an);
      addSweepMesh(SKIN_ST, new Sweep({ anchors: an, S: 24, R: 12, profile: tableProfile([[0, 0.006, 0.006], [0.018, 0.0155, 0.0135], [d1, 0.016, 0.0135], [d2, 0.0118, 0.0104], [d2 + 0.012, 0.0104, 0.0094], [d3, 0.0105, 0.0092], [d3 + 0.012, 0.0096, 0.0086], [d4 - 0.005, 0.0088, 0.0076], [d4, 0.0035, 0.003]]) }), 'skin', { region: 'ul' + k });
    }
    // leg: rises inside the trunk so the hip, groin and gluteal folds are crossings of two smooth surfaces, not a rim
    const leg = new Sweep({
      anchors: [['pelvis', 0.072, 1.0, -0.014], ['pelvis', 0.088, 0.915, -0.005], ['fem', 0.1, 0.75, 0.0], ['tib', 0.09, 0.49, 0.0], ['tib', 0.085, 0.3, -0.01], ['tib', 0.08, 0.13, -0.005], ['foot', 0.08, 0.075, -0.005], ['foot', 0.08, 0.045, -0.002]].map(p => mkAnchor(p, k)),
      S: 68, R: 32,
      profile: tableProfile([[0, 0.026, 0.03], [0.03, 0.046, 0.05], [0.07, 0.066, 0.068], [0.12, 0.081, 0.081], [0.18, 0.083, 0.083], [0.32, 0.071, 0.07], [0.47, 0.055, 0.055], [0.51, 0.05, 0.052], [0.62, 0.05, 0.056, 0, -0.012], [0.69, 0.048, 0.052, 0, -0.01], [0.82, 0.034, 0.034], [0.88, 0.031, 0.031], [0.925, 0.036, 0.032], [0.955, 0.02, 0.018]]),
    });
    addSweepMesh(SKIN_ST, leg, 'skin', { region: 'll' + k }); blendTube(leg, 0.3);
    // foot (drawn, not wrapped): round heel, high instep, wide flat ball, toes rounding off; the big toe stands proud
    const foot = new Sweep({
      anchors: [['foot2', 0.08, 0.032, -0.068], ['foot2', 0.08, 0.038, -0.03], ['foot2', 0.08, 0.036, 0.03], ['foot2', 0.083, 0.026, 0.09], ['foot2', 0.086, 0.018, 0.145], ['foot2', 0.088, 0.014, 0.176], ['foot2', 0.089, 0.012, 0.192]].map(p => mkAnchor(p, k)),
      S: 30, R: 20,
      profile: tableProfile([[0, 0.014, 0.016], [0.012, 0.026, 0.028], [0.03, 0.031, 0.034], [0.07, 0.033, 0.042, 0, 0.004], [0.11, 0.037, 0.038, 0, 0.002], [0.16, 0.042, 0.03], [0.21, 0.046, 0.021], [0.235, 0.042, 0.016], [0.252, 0.034, 0.012], [0.262, 0.02, 0.008]]),
    });
    foot.noWrap = true;
    addSweepMesh(SKIN_ST, foot, 'skin', { region: 'll' + k });
    const toe = new Sweep({ anchors: [['foot2', 0.06, 0.02, 0.13], ['foot2', 0.061, 0.014, 0.17], ['foot2', 0.061, 0.012, 0.207]].map(p => mkAnchor(p, k)), S: 12, R: 12, profile: tableProfile([[0, 0.012, 0.011], [0.04, 0.0112, 0.0098], [0.07, 0.0098, 0.0085], [0.078, 0.004, 0.0035]]) });
    toe.noWrap = true;
    addSweepMesh(SKIN_ST, toe, 'skin', { region: 'll' + k });
  }
}
// Shrink-wrap (run once at rest): for every ring and angle of the trunk, limb and foot skin, find the outermost
// tissue beneath it (muscle, bone, nerve, vessel of the same body region) as a scale of the drawn radius.
// The skin then sits one fat layer above that, so the deltoid, pecs and quadriceps shape the surface,
// and nothing pokes through it. Gaps between structures are bridged, then the field is smoothed like soft tissue.
function wrapSkin() {
  const ACCEPT = { body: ['thorax', 'core'], ulR: ['ulR'], ulL: ['ulL'], llR: ['llR'], llL: ['llL'] };
  const FATK = { body: 0.9, ul: 0.6, ll: 0.8, foot: 0.4 };
  const pts = {};   // region → flat world positions (subsampled)
  const p = V();
  for (const st of STRUCT.values()) {
    if (st.kind === 'skin') continue;
    for (const m of st.meshes) {
      if (m.userData.inner) continue;
      const reg = m.userData.region || st.region, pa = m.geometry.attributes.position, step = Math.max(1, Math.floor(pa.count / 500));
      const arr = pts[reg] || (pts[reg] = []);
      m.updateMatrixWorld(true);
      for (let i = 0; i < pa.count; i += step) { p.fromBufferAttribute(pa, i).applyMatrix4(m.matrixWorld); arr.push(p.x, p.y, p.z); }
    }
  }
  for (const sw of STRUCT.get('skin').sweeps) {
    if (sw.S < 28 || sw.noWrap) continue;   // hands, feet and neck keep their drawn shape
    const reg = sw.mesh.userData.region, accept = ACCEPT[reg]; if (!accept) continue;
    const trunk = reg === 'body';
    const geo = sw.geometry, F = geo.userData.frames, S = sw.S, R = sw.R, rings = S + 1;
    const need = new Float32Array(rings * R).fill(-1);
    const sp = new Float32Array(rings);
    for (let i = 0; i < rings; i++) {
      const a = Math.max(0, i - 1), b = Math.min(S, i + 1);
      sp[i] = Math.hypot(F[b * 14] - F[a * 14], F[b * 14 + 1] - F[a * 14 + 1], F[b * 14 + 2] - F[a * 14 + 2]) / Math.max(1, b - a);
    }
    for (const rg of accept) {
      const P = pts[rg]; if (!P) continue;
      for (let q = 0; q < P.length; q += 3) {
        const x = P[q], y = P[q + 1], z = P[q + 2];
        if (trunk ? y > 1.12 && Math.abs(x) > 0.155 + 0.02 * (1 - smooth(1.22, 1.32, y)) : reg[0] === 'l' && y > 0.8 && z < -0.065) continue;   // pec/lat insertions belong to the arm's skin, the buttock to the trunk's
        let bi = -1, bd = Infinity;
        for (let i = 0; i < rings; i++) { const o = i * 14, d = (x - F[o]) ** 2 + (y - F[o + 1]) ** 2 + (z - F[o + 2]) ** 2; if (d < bd) { bd = d; bi = i; } }
        const o = bi * 14, dx = x - F[o], dy = y - F[o + 1], dz = z - F[o + 2];
        if (Math.abs(dx * F[o + 9] + dy * F[o + 10] + dz * F[o + 11]) > sp[bi] * 0.75) continue;   // beyond the ends of this tube
        const ex = (dx * F[o + 3] + dy * F[o + 4] + dz * F[o + 5]) / F[o + 12], ey = (dx * F[o + 6] + dy * F[o + 7] + dz * F[o + 8]) / F[o + 13];
        const e = Math.hypot(ex, ey); if (e > 2.0) continue;   // too far out: another part of the body
        const j = ((Math.round(Math.atan2(ey, ex) / (Math.PI * 2) * R) % R) + R) % R, k = bi * R + j;
        if (e > need[k]) need[k] = e;
      }
    }
    // bridge empty bins around each ring, then empty rings along the tube
    const ringHas = new Uint8Array(rings);
    for (let i = 0; i < rings; i++) {
      const row = i * R, filled = []; for (let j = 0; j < R; j++) if (need[row + j] >= 0) filled.push(j);
      if (filled.length < R * 0.2) { for (let j = 0; j < R; j++) need[row + j] = -1; continue; }
      ringHas[i] = 1;
      for (let j = 0; j < R; j++) {
        if (need[row + j] >= 0) continue;
        let a = j, b = j, da = 0, db = 0;
        do { a = (a - 1 + R) % R; da++; } while (need[row + a] < 0);
        do { b = (b + 1) % R; db++; } while (need[row + b] < 0);
        need[row + j] = (need[row + a] * db + need[row + b] * da) / (da + db);
      }
    }
    if (!ringHas.some(Boolean)) continue;
    for (let i = 0; i < rings; i++) {
      if (ringHas[i]) continue;
      let a = i, b = i; while (a >= 0 && !ringHas[a]) a--; while (b < rings && !ringHas[b]) b++;
      for (let j = 0; j < R; j++) {
        const va = a >= 0 ? need[a * R + j] : null, vb = b < rings ? need[b * R + j] : null;
        need[i * R + j] = va == null ? vb : vb == null ? va : va + (vb - va) * (i - a) / (b - a);
      }
    }
    // closing: dilate (so the envelope clears every peak), then blur; along the tube the kernel spans ~6 cm,
    // around it ~2 bins, so the surface reads as one smooth layer instead of ring-by-ring ridges
    const ri = Math.max(2, Math.round(0.03 / (sp[Math.floor(S / 2)] || 0.01))), rb = trunk ? ri * 2 : ri;   // the trunk blurs wider: ribs and rectus packs left bands
    const filt = (src, rI, rJ, max) => {
      const out = new Float32Array(src.length);
      for (let i = 0; i < rings; i++) for (let j = 0; j < R; j++) {
        let s = max ? -Infinity : 0, n = 0;
        for (let di = -rI; di <= rI; di++) {
          const ii = i + di; if (ii < 0 || ii > S) continue;
          for (let dj = -rJ; dj <= rJ; dj++) { const v = src[ii * R + ((j + dj + R) % R)]; if (max) s = Math.max(s, v); else { s += v; n++; } }
        }
        out[i * R + j] = max ? s : s / n;
      }
      return out;
    };
    let w = filt(need, ri, trunk ? 0 : 1, true);
    w = filt(filt(w, rb, 1, false), rb, 1, false);
    // fade back to the drawn taper where tubes join (trunk ends, limb roots) and past wrapEnd (arc length): the designed parts stay as drawn
    for (let i = 0, d = 0; i <= S; i++) {
      if (i) d += Math.hypot(F[i * 14] - F[i * 14 - 14], F[i * 14 + 1] - F[i * 14 - 13], F[i * 14 + 2] - F[i * 14 - 12]);
      const t = i / S, f = (trunk ? smooth(0.2, 0.34, t) * smooth(0.0, 0.14, 1 - t) : reg[0] === 'l' ? smooth(0.06, 0.24, t) : smooth(0.0, 0.12, t)) * (sw.wrapEnd ? 1 - smooth(sw.wrapEnd - 0.03, sw.wrapEnd, d) : 1);
      for (let j = 0; j < R; j++) { const k = i * R + j; w[k] = Math.min(1 + (w[k] - 1) * f, 1.8); }
    }
    geo.userData.wrap = w;
    geo.userData.fatK = reg === 'body' ? FATK.body : sw.S <= 30 ? FATK.foot : reg.startsWith('ul') ? FATK.ul : FATK.ll;
    sw.update(true);
  }
  BLEND.ready = true; blendSkin();
}
