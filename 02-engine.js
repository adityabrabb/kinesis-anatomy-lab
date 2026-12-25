
// ═══════════════════════════════════════════════════════════════════════════
//  Module 2 · Engine: renderer, tissue shader, geometry kit, rig, soft tissue.
// ═══════════════════════════════════════════════════════════════════════════
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const lerpV = (a, b, t) => a.clone().lerp(b, t);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const hashStr = s => { let h = 2166136261; for (const c of s) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); } return ((h >>> 0) % 1000) / 1000; };

// ─── 2.0a Real bones ──────────────────────────────────────────────────────
// 00-bones.js holds scanned bone shapes in the space of the joint frame each one hangs from (made by tools/bones). Right-side
// bones are mirrored for the left through a stored matrix.
const unpack = data => new Response(new Blob([Uint8Array.from(atob(data), c => c.charCodeAt(0))]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer();
const stage = (share, text) => { progress(share, text); return new Promise(r => setTimeout(r, 20)); };   // lets the page paint between the long steps of the build
await stage(0.62, 'Unpacking the bones');
const REAL_BYTES = await unpack(REAL_DATA);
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

function insideBone(st) {   // spongy bone and marrow, made when a cut is opened for the first time
  if (st.kind !== 'bone' || st.filled) return; st.filled = true;
  const shell = st.meshes.find(m => m.material.userData.tissue === TISSUE.bone); if (!shell) return;   // not a rib's cartilage, which hangs from another frame
  for (const [part, key] of [['spongy', 'spongy'], ['marrow', 'marrowY']]) {
    const g = realBone(`${st.id}#${part}`); if (!g) continue;
    const m = ride(shell.parent, g, st, key); m.updateMatrixWorld(); m.userData.bbox = g.boundingBox; st.meshes.push(m);
  }
}

// ─── 2.1 Renderer, scene, camera, controls ────────────────────────────────
const canvas = document.getElementById('gl');
const viewportEl = document.getElementById('viewport');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, stencil: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.08;
renderer.autoClear = false;
renderer.setClearColor(0x0d0d0f, 1);

const scene = new THREE.Scene();
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = 0.62;
scene.background = new THREE.Color('#8fa3a8');   // seen only from under the floor of the lab
const camera = new THREE.PerspectiveCamera(30, 1, 0.01, 60);
camera.position.set(1.05, 1.32, 3.7);
scene.add(camera);
const controls = new OrbitControls(camera, canvas);
controls.target.set(0, 0.93, 0);
controls.enableDamping = true;
controls.dampingFactor = 0.085;
controls.minDistance = 0.1;
controls.maxDistance = 9;
controls.zoomToCursor = true;   // for a pinch; the wheel has its own glide in 03-app.js
controls.update();

scene.add(new THREE.HemisphereLight(0xe4e9f2, 0x2a2119, 0.62));
const keyLight = new THREE.DirectionalLight(0xfff0de, 1.75);
keyLight.position.set(0.9, 1.3, 0.6);
camera.add(keyLight);
scene.add(keyLight.target);
const fillLight = new THREE.DirectionalLight(0xbfd2ff, 0.5); fillLight.position.set(-2.6, 1.4, 1.2); scene.add(fillLight);
const rimLight = new THREE.DirectionalLight(0xffffff, 0.85); rimLight.position.set(-0.6, 2.2, -3); scene.add(rimLight);

const labelRenderer = new CSS2DRenderer({ element: document.getElementById('labels') });

// The lab: a 360 degree picture (tools/lab.py) wrapped round the body, its lower half laid flat as the floor.
// On the floor a soft contact shadow under the feet.
const floor = new THREE.Group(), LAB_EYE = 1.4, LAB_RADIUS = 8; floor.position.y = -0.001; scene.add(floor);
{
  const map = await new THREE.TextureLoader().loadAsync(LAB_IMAGE); map.colorSpace = THREE.SRGBColorSpace;
  const lab = new GroundedSkybox(map, LAB_EYE, LAB_RADIUS, 64); lab.position.y = LAB_EYE; lab.rotation.y = Math.PI / 2; lab.renderOrder = -2;   // the middle of the picture is the wall behind the body
  Object.assign(lab.material, { depthTest: false, toneMapped: false }); floor.add(lab);
  const c = document.createElement('canvas'); c.width = c.height = 256; const x = c.getContext('2d');
  const g = x.createRadialGradient(128, 128, 0, 128, 128, 128);
  g.addColorStop(0, 'rgba(0,0,0,0.75)'); g.addColorStop(0.4, 'rgba(0,0,0,0.42)'); g.addColorStop(1, 'rgba(0,0,0,0)');
  x.fillStyle = g; x.fillRect(0, 0, 256, 256);
  const sh = new THREE.Mesh(new THREE.PlaneGeometry(0.62, 0.42), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthWrite: false }));
  sh.rotation.x = -Math.PI / 2; sh.position.set(0, 0.0005, 0.02); sh.renderOrder = -1; floor.add(sh); floor.userData.shadow = sh.material;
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
    if (!this.enabled || !this.dirty) return;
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
  overrideVisibility() {   // the override material ignores material.visible, so the floor and all tissue that is not solid are hidden by hand
    const hide = o => { if (o.visible) { this._visibilityCache.set(o, true); o.visible = false; } };
    hide(floor);
    for (const st of STRUCT.values()) for (const o of st.meshes) { const m = o.material; if (!m.visible || !m.depthWrite || m.wireframe) hide(o); }
  }
  restoreVisibility() { for (const o of this._visibilityCache.keys()) o.visible = true; this._visibilityCache.clear(); }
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
aoPass.normalMaterial.side = THREE.FrontSide;
aoPass.updateGtaoMaterial({ radius: 0.028, distanceExponent: 1.6, thickness: 0.35, scale: 1.0, samples: 8 });
aoPass.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 6, rings: 2, samples: 12 });
aoPass.blendIntensity = 0.7;

// ─── 2.2 Tissue material: clipping + filled cross-section caps + rim light ─
// A mesh cut by the section plane shows its back faces through the cut; the shader paints
// them as a flat "cap" in the tissue's cut colour, with a procedural micro-pattern
// (muscle fascicles, nerve fascicles, trabecular bone).
const CAP_ON = { value: 0 }, CUT = { value: new THREE.Vector4(0, -1, 0, 1000) };
const clipPlane = new THREE.Plane(V(0, -1, 0), 1000);   // parked far away until a section is cut
// surf: surface micro-detail. 1 = fibres running along the structure (muscle, tendon, nerve), 2 = porous bone, 3 = skin.
// coat: wet clearcoat over living tissue; sheen: the velvet scatter of skin.
const TISSUE = {
  bone:    { color: 0xe3d6b8, cap: 0xf3ead6, rough: 0.62, surf: 2, coat: 0.12 },
  marrowY: { color: 0xd9a743, cap: 0xe4b64f, rough: 0.8, inner: true, host: 0xf3ead6 },
  spongy:  { color: 0xbd5a4c, cap: 0xb9533f, rough: 0.9, pattern: 3, inner: true, host: 0xf3ead6 },
  disc:    { color: 0x9cc3d3, cap: 0xd4e6ee, rough: 0.4, coat: 0.5 },
  cart:    { color: 0xb4d0d8, cap: 0xcfe2ea, rough: 0.34, coat: 0.6 },
  tooth:   { color: 0xf4efe3, cap: 0xfbf7ee, rough: 0.25, coat: 0.6 },
  dark:    { color: 0x26201c, cap: 0x26201c, rough: 0.9 },
  muscle:  { color: 0xffffff, cap: 0x8e2523, rough: 0.5, pattern: 1, vc: true, surf: 1, fib: 0.0042, coat: 0.55 },
  nerve:   { color: 0xeab83a, cap: 0xf5d572, rough: 0.45, pattern: 2, surf: 1, fib: 0.0016, coat: 0.35 },
  artery:  { color: 0xc8282a, cap: 0xe46a52, rough: 0.34, coat: 0.7 },
  vein:    { color: 0x2f56b8, cap: 0x6a8fe4, rough: 0.36, coat: 0.7 },
  heart:   { color: 0x84261f, cap: 0x6b1f1a, rough: 0.48, pattern: 1, coat: 0.6 },
  brain:   { color: 0xe0aea2, cap: 0xc99a90, rough: 0.52, coat: 0.45 },
  white:   { color: 0xe9d3c0, cap: 0xf0e4d2, rough: 0.55, coat: 0.4 },
  whiteIn: { color: 0xf0e4d2, cap: 0xf0e4d2, rough: 0.6, inner: true, host: 0xc99a90 },
  eye:     { color: 0xffffff, cap: 0xe9e4dc, rough: 0.16, vc: true, coat: 0.6 },
  brow:    { color: 0x6b4a34, cap: 0x6b4a34, rough: 0.95 },
  skin:    { color: 0xe2a98a, cap: 0xefd27c, rough: 0.6, rim: 0.45, rimColor: 0xffc9ad, surf: 3, sheen: 0.7 },
};
const SHADER_KEY = 'kinesis-tissue-9';
function tissueMaterial(t) {
  // standard PBR (a clearcoat layer doubled the shading cost); wet tissue gets a lower roughness instead
  const m = new THREE.MeshStandardMaterial({
    color: t.color, roughness: (t.rough ?? 0.6) - (t.coat || 0) * 0.16, metalness: 0, vertexColors: !!t.vc,
    side: THREE.DoubleSide,
  });
  const cap = new THREE.Color(t.cap ?? t.color), host = new THREE.Color(t.host ?? 0);
  const rimColor = new THREE.Color(t.rimColor ?? 0xffffff);
  m.userData = { tissue: t, cur: 1, target: 1, wire: false };
  m.onBeforeCompile = sh => {
    sh.uniforms.uCap = { value: cap };
    sh.uniforms.uCapOn = CAP_ON; sh.uniforms.uCut = CUT;
    sh.uniforms.uHost = { value: host }; sh.uniforms.uInner = { value: t.inner ? 1 : 0 };
    sh.uniforms.uPattern = { value: t.pattern || 0 };
    sh.uniforms.uRim = { value: t.rim || 0 };
    sh.uniforms.uRimColor = { value: rimColor };
    sh.uniforms.uSurf = { value: t.surf || 0 };
    sh.uniforms.uFib = { value: t.fib || 0.002 };
    m.userData.shader = sh;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uSurf, uCapOn; uniform vec4 uCut;\nvarying vec3 vWPos;\nattribute vec4 fib;\nattribute vec3 fibU, fibV, rest;\nvarying vec4 vFib;\nvarying vec3 vFibU, vFibV, vRest;')
      .replace('#include <project_vertex>', `#include <project_vertex>\nvWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvFib = fib; vFibU = fibU; vFibV = fibV; vRest = rest;
if (uSurf > 2.5 && uCapOn > 0.5 && dot(transformedNormal, mvPosition.xyz) < 0.0) {   // in a cut the skin facing the viewer counts as 30 mm nearer, so no muscle breaks through it; but never as nearer than the cut
  float toCut = dot(uCut.xyz, normalize(cameraPosition - vWPos)), nearer = toCut < 0.0 ? clamp((dot(uCut.xyz, vWPos) + uCut.w - 0.004) / -toCut, 0.0, 0.03) : 0.03;
  vec4 near = projectionMatrix * vec4(mvPosition.xyz * (1.0 - nearer / length(mvPosition.xyz)), 1.0); gl_Position.z = near.z / near.w * gl_Position.w;
}`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
varying vec3 vWPos, vFibU, vFibV, vRest; varying vec4 vFib;
uniform vec3 uCap, uHost; uniform vec4 uCut; uniform float uInner; uniform float uCapOn; uniform float uPattern; uniform float uRim; uniform vec3 uRimColor; uniform float uSurf; uniform float uFib;
vec3 kHash(vec3 p) { p = vec3(dot(p, vec3(127.1, 311.7, 74.7)), dot(p, vec3(269.5, 183.3, 246.1)), dot(p, vec3(113.5, 271.9, 124.6))); return fract(sin(p) * 43758.5453); }
float kH1(vec3 p) { p = fract(p * 0.1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }   // cheap arithmetic hash
float kNoise(vec3 p) {   // value noise
  vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  float a = kH1(i), b = kH1(i + vec3(1, 0, 0)), c = kH1(i + vec3(0, 1, 0)), d = kH1(i + vec3(1, 1, 0));
  float e = kH1(i + vec3(0, 0, 1)), g = kH1(i + vec3(1, 0, 1)), h = kH1(i + vec3(0, 1, 1)), k = kH1(i + vec3(1, 1, 1));
  return mix(mix(mix(a, b, f.x), mix(c, d, f.x), f.y), mix(mix(e, g, f.x), mix(h, k, f.x), f.y), f.z);
}
vec3 kBump(vec3 pos, vec3 n, vec2 g) {   // tilt the normal by a height field, given how fast the height changes per pixel across and up the screen
  vec3 sx = dFdx(pos), sy = dFdy(pos), r1 = cross(sy, n), r2 = cross(n, sx);
  float det = dot(sx, r1); vec3 grad = sign(det) * (g.x * r1 + g.y * r2);
  return normalize(abs(det) * n - grad);
}
// Bundles of fibres seen from the side. q: place in the muscle's section, in bundle widths. Returns the height (0 in the grooves, 1 on the
// crests), a shade for each bundle, and the slope of the height in q: worked out exactly, because pixel differences turn thin grooves into dots
vec4 kBundle(vec2 q) {
  vec2 i = floor(q), f = fract(q), r1 = vec2(9.0), r2 = vec2(9.0); float d1 = 99.0, d2 = 99.0, id = 0.0;
  for (int x = -1; x <= 1; x++) for (int y = -1; y <= 1; y++) {
    vec2 g = vec2(float(x), float(y)), h = vec2(kH1(vec3(i + g, 3.7)), kH1(vec3(i + g, 9.1))), r = g + 0.1 + h * 0.8 - f; float d = dot(r, r);
    if (d < d1) { d2 = d1; r2 = r1; d1 = d; r1 = r; id = h.x; } else if (d < d2) { d2 = d; r2 = r; }
  }
  d1 = sqrt(d1); d2 = sqrt(d2); float e = min((d2 - d1) / 0.6, 1.0);
  return vec4(1.0 - (1.0 - e) * (1.0 - e), id, (r1 / max(d1, 1e-4) - r2 / max(d2, 1e-4)) * (2.0 * (1.0 - e) / 0.6));
}
float kCell(vec3 p) {
  vec3 i = floor(p), f = fract(p); float d1 = 8.0, d2 = 8.0;
  for (int x = -1; x <= 1; x++) for (int y = -1; y <= 1; y++) for (int z = -1; z <= 1; z++) {
    vec3 g = vec3(float(x), float(y), float(z)); vec3 r = g + kHash(i + g) - f; float d = dot(r, r);
    if (d < d1) { d2 = d1; d1 = d; } else if (d < d2) { d2 = d; }
  }
  return sqrt(d2) - sqrt(d1);
}`)
      .replace('#include <clipping_planes_fragment>', `
#ifdef DOUBLE_SIDED
if (uCapOn > 0.5 && dot(uCut.xyz, vWPos) + uCut.w < (uSurf > 2.5 ? 0.0024 : 0.0) && vFib.w > -5.0) discard;   // the half that was cut away, skin down to its deeper face; the cut faces are marked with -9
#endif`)
      .replace('#include <color_fragment>', `#include <color_fragment>
// surface micro-detail: a height field, kept as its slope on screen (kG, metres per pixel), and albedo shading that follows it
vec2 kG = vec2(0.0);
if (uSurf > 0.5 && uSurf < 1.5) {
  // fibres. Swept shapes: vFib = (distance along the structure, cos, sin of the angle around it, bundles around).
  // Scanned muscles (w below zero): vFib = (distance along, the fibre's place in the muscle's widest section, minus the bundle width), all in metres
  float tend = smoothstep(0.32, 0.52, diffuseColor.g);   // pale vertex colour = tendon
  if (vFib.w < 0.0) {
    vec2 q = (vFib.yz + 0.5 * vec2(dot(vFibU, vRest), dot(vFibV, vRest))) / -vFib.w;   // curved inside each triangle, so fibres do not kink at its edges
    vec4 dq = vec4(dFdx(q), dFdy(q)); float along = vFib.x, px = length(dq);
    float drift = kNoise(vec3(q * 0.45, along * 24.0)), show = mix(0.3, 1.0, smoothstep(0.2, 0.75, drift));   // bundles come and go along the belly
    q += 0.35 * (vec2(kNoise(vec3(q * 0.5 + 7.0, along * 12.0)), kNoise(vec3(q * 0.5 + 31.0, along * 12.0))) - 0.5);
    vec4 b = kBundle(q), t = kBundle(q * 3.3 + 11.0);   // bundles, and the finer strands inside them
    float sb = show * (1.0 - smoothstep(0.35, 0.9, px)), st = 1.0 - smoothstep(0.12, 0.3, px); vec2 g = (b.zw * sb * 0.08 + t.zw * 3.3 * st * 0.006) * -vFib.w * mix(1.0, 0.6, tend);
    kG = vec2(dot(g, dq.xy), dot(g, dq.zw));
    float shade = mix(1.0, mix(0.66, 1.04, smoothstep(0.0, 0.75, b.x)), sb) * mix(1.0, mix(0.9, 1.03, t.x), st) * mix(0.9, 1.08, kNoise(vec3(q * 1.7 + 3.0, along * 9.0)));
    diffuseColor.rgb *= mix(shade, mix(1.0, shade, 0.6), tend) * mix(0.9, 1.06, drift);
  } else {
    bool hasFib = dot(vFib.yz, vFib.yz) > 0.25;   // meshes built without the attribute read (0,0,0,1)
    vec2 cs = hasFib ? vFib.yz : vec2(1.0, 0.0); float cl = max(dot(cs, cs), 1e-4);
    float N = max(vFib.w, 1.0), wob = kNoise(vec3(vFib.x * 38.0, cs * 2.2));   // bundles wander and vary in width along the belly
    float s = atan(cs.y, cs.x) / 6.2831853 * N + 0.9 * wob;
    vec2 ds = vec2(cs.x * dFdx(cs.y) - cs.y * dFdx(cs.x), cs.x * dFdy(cs.y) - cs.y * dFdy(cs.x)) / cl * N / 6.2831853;
    float amp = hasFib ? 1.0 - smoothstep(0.25, 0.7, abs(ds.x) + abs(ds.y)) : 0.0, u = fract(s) * 2.0 - 1.0;
    kG = -4.0 * u * abs(u) * ds * amp * uFib * 0.16;          // rounded fascicle, soft groove between
    float groove = smoothstep(0.0, 0.55, 1.0 - abs(u));
    diffuseColor.rgb *= mix(1.0, mix(mix(0.72, 1.03, groove), mix(0.9, 1.02, groove), tend), amp) * mix(0.9, 1.05, wob);   // and a slow tonal drift
  }
} else if (uSurf > 1.5 && uSurf < 2.5) {
  float p = kNoise(vWPos * 420.0);
  kG = vec2(dFdx(p), dFdy(p)) * 0.00012;
  diffuseColor.rgb *= mix(0.94, 1.02, p);
} else if (uSurf > 2.5) {
  float p = kNoise(vWPos * 1800.0);
  kG = vec2(dFdx(p), dFdy(p)) * 0.00004;
}`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
if (uSurf > 0.5) normal = kBump(-vViewPosition, normal, kG);`)
      .replace('#include <opaque_fragment>', `if (uRim > 0.0) {
  float fr = pow(1.0 - abs(dot(normalize(vViewPosition), normal)), 2.2);
  outgoingLight += uRimColor * fr * uRim;
  diffuseColor.a = clamp(diffuseColor.a + fr * uRim * 0.6 * (1.0 - diffuseColor.a), 0.0, 1.0);
}
#include <opaque_fragment>`)
      .replace('#include <dithering_fragment>', `#include <dithering_fragment>
#ifdef DOUBLE_SIDED
if (uCapOn > 0.5 && uInner > 0.5 && gl_FrontFacing) gl_FragColor = linearToOutputTexel(vec4(uHost, 1.0));   // tissue inside another, seen past the cut: here the cut runs through the outer one
else if (uCapOn > 0.5 && !gl_FrontFacing) {
  vec3 c = uCap, eye = cameraPosition - vWPos, P = vWPos + eye * clamp(-(dot(uCut.xyz, vWPos) + uCut.w) / dot(uCut.xyz, eye), 0.0, 1.0);   // the spot on the cut itself
  if (uPattern > 0.5) {   // 1 = muscle bundles, 2 = nerve bundles, 3 = spongy bone
    float e = kCell(P * (uPattern < 1.5 ? 240.0 : uPattern < 2.5 ? 1150.0 : 700.0));
    c = uPattern < 1.5 ? c * mix(0.6, 1.0, smoothstep(0.02, 0.1, e)) : uPattern < 2.5 ? c * mix(0.7, 1.0, smoothstep(0.03, 0.12, e)) : mix(vec3(0.93, 0.89, 0.8), c, smoothstep(0.03, 0.1, e));
  }
  gl_FragColor = linearToOutputTexel(vec4(c, 1.0));
}
#endif`);
  };
  m.customProgramCacheKey = () => SHADER_KEY;
  return m;
}
// Shaders are compiled ahead of use, side by side in the driver: compiled at first sight they froze the page for seconds. Outside a cut tissue is
// drawn one-sided (skin always two-sided), and a fading structure needs a see-through variant. The samples stay, as they keep the programs alive.
const SHADER_SAMPLES = [];
function compileTissue(side, transparent) {
  const g = new THREE.Group(); SHADER_SAMPLES.push(g);
  for (const t of [TISSUE.bone, TISSUE.muscle]) { const m = tissueMaterial(t); m.side = side; m.transparent = transparent; g.add(new THREE.Mesh(new THREE.BufferGeometry(), m)); }
  return renderer.compileAsync(g, camera, scene);
}
const SHADERS_READY = Promise.all([THREE.FrontSide, THREE.DoubleSide].flatMap(side => [compileTissue(side, false), compileTissue(side, true)]));   // the driver works on them while the body is built

// ─── 2.3 Geometry kit ─────────────────────────────────────────────────────
function ell(rx, ry, rz, c, seg = 14) { const g = new THREE.SphereGeometry(1, seg, Math.max(8, Math.round(seg * 0.7))); g.scale(rx, ry, rz); g.translate(c.x, c.y, c.z); return g; }
function tint(g, hex) { const o = new THREE.Color(hex), n = g.attributes.position.count, c = new Float32Array(n * 3); for (let i = 0; i < n; i++) o.toArray(c, i * 3); g.setAttribute('color', new THREE.BufferAttribute(c, 3)); return g; }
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
      const ox = _n.x * cs * rx + _b.x * sn * rz, oy = _n.y * cs * rx + _b.y * sn * rz, oz = _n.z * cs * rx + _b.z * sn * rz;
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
// Body build: skin (subcutaneous fat) and muscle girth follow body mass; bones keep their size.
// At fixed height, mass ∝ girth², so the envelope scales with √(m/70). Muscle changes far less than fat.
// The shrink-wrapped skin sits one fat layer above the tissue: ~1 cm at 70 kg, ~0.5 cm lean, ~2.5 cm at 130 kg.
const GIRTH = { muscle: 1, fat: 0 };
function setBuild(mass) {
  GIRTH.muscle = Math.pow(mass / 70, 0.18);
  const k = Math.sqrt(mass / 70) - 1; GIRTH.fat = k * (k > 0 ? 0.13 : 0.03);   // metres the skin moves out (or in) where the body stores most fat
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
    if (!this.mesh) return true;   // a line of pull only: the scanned muscle is drawn by Soft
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
    const girth = GIRTH[this.struct?.kind] ?? 1;
    sweepFill(this.geometry, curveThrough(this._pts), this.S, this.R, this.profileFn, refAt, this.hollow, girth);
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
    if (!this.mesh) return true;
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
const skinRoot = new THREE.Group(); scene.add(skinRoot);
function defStruct(o) {
  const st = Object.assign({ meshes: [], mats: [], sweeps: [], innerMeshes: [] }, o);
  STRUCT.set(st.id, st); return st;
}
function matFor(st, key) {
  st._m = st._m || {};
  if (!st._m[key]) { st._m[key] = tissueMaterial(TISSUE[key]); st.mats.push(st._m[key]); }
  return st._m[key];
}
function ride(frame, geo, st, key, extra = {}) {   // hang a shape, given in the space of a joint, on that joint
  geo.computeBoundingSphere(); geo.computeBoundingBox();
  const m = new THREE.Mesh(geo, matFor(st, key));
  m.userData.sid = st.id; m.userData.region = extra.region || st.region;
  if (TISSUE[key].inner) { m.userData.inner = true; m.visible = false; st.innerMeshes.push(m); }
  Object.assign(m.userData, extra);
  frame.add(m); return m;
}
function attachMesh(frame, geo, st, key, extra) {   // the same for a shape given in world metres
  frame.updateMatrixWorld(true); return ride(frame, geo.applyMatrix4(frame.matrixWorld.clone().invert()), st, key, extra);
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
class Anchor {   // a point fixed to a frame. There are some 1700, so they stay out of the scene, which is walked on every draw
  constructor(parent, position) { this.parent = parent; this.position = position; }
  getWorldPosition(out) { return out.copy(this.position).applyMatrix4(this.parent.matrixWorld); }
}
function anchorAt(frame, wp) { frame.updateMatrixWorld(true); return new Anchor(frame, frame.worldToLocal(wp.clone())); }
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

// Joint centres in metres, read off the scanned skeleton by tools/bones/joints.py. Spine: [height, depth], the middle of the disc below each vertebra.
const SPINE = {
  L5: [1.021, -0.0366], L4: [1.0548, -0.0253], L3: [1.0856, -0.0148], L2: [1.1215, -0.0113], L1: [1.1562, -0.0151],
  T12: [1.1867, -0.0233], T11: [1.2173, -0.032], T10: [1.2458, -0.0405], T9: [1.2739, -0.0478], T8: [1.3019, -0.0533], T7: [1.3277, -0.0586],
  T6: [1.3545, -0.0614], T5: [1.3819, -0.0604], T4: [1.4076, -0.0575], T3: [1.4307, -0.0509], T2: [1.4524, -0.0425], T1: [1.4732, -0.0352],
  C7: [1.4912, -0.0302], C6: [1.5078, -0.0269], C5: [1.5243, -0.025], C4: [1.5408, -0.0261], C3: [1.5573, -0.0282], C2: [1.574, -0.0307], C1: [1.5939, -0.0302], head: [1.608, -0.0379],
};
// Limbs, right side: [outwards, height, depth]. SC inner end of the collar bone, AC its outer end, GH shoulder, E elbow, RH and UH heads of radius and ulna, W wrist, H hip, K knee, A ankle, ST below the ankle bone.
const JOINT_AT = {
  SC: [0.0168, 1.4389, 0.0302], AC: [0.1474, 1.471, -0.0422], GH: [0.1626, 1.4373, -0.0348], E: [0.1872, 1.1563, -0.0348], RH: [0.2065, 1.1457, -0.0372], UH: [0.197, 0.9118, -0.0388], W: [0.2085, 0.8918, -0.0347],
  H: [0.0891, 0.92, -0.03], K: [0.0702, 0.4872, -0.0386], A: [0.0644, 0.0735, -0.0299], ST: [0.0723, 0.0588, -0.0392],
};
// The line each hinge turns about (right side), as its joint surfaces show it. Bending the elbow and knee, raising the foot and turning the sole inwards count as positive.
const HINGE = { elb: [-0.947, 0.284, -0.149], tib: [0.993, -0.077, -0.093], foot: [-0.816, -0.275, -0.509], foot2: [0.1, 0.66, 0.74] };
// How the shoulder girdle follows a raised arm: the turn (right side, degrees) that the collar bone makes on the breastbone, and the shoulder blade on the collar bone,
// for each degree the blade turns upwards. Fitted so that the blade glides round these ribs, close to the measurements of Ludewig et al. 2009.
const GIRDLE = { clav: [0.0268, -0.4601, -0.1898], scap: [-0.9833, 0.9261, -0.2887] };
const LEAN = 5;   // at rest the upper arm hangs this many degrees out from the body
// Fingers and thumb: joint, frame it hangs from, place, the line it bends about (right side), and how far it bends when the hand closes (1 = as far as the knuckles).
const FINGER_AT = [
  ['mcp0', 'hand', [0.228, 0.8159, -0.0509], [-0.942, 0.328, -0.07], 1], ['pip0', 'mcp0', [0.2383, 0.7744, -0.0498], [-0.942, 0.328, -0.07], 1.1], ['dip0', 'pip0', [0.2446, 0.7523, -0.0403], [-0.967, 0.253, 0.028], 0.8],
  ['mcp1', 'hand', [0.208, 0.8193, -0.0481], [-0.987, -0.056, -0.149], 1], ['pip1', 'mcp1', [0.2112, 0.7725, -0.0408], [-0.987, -0.056, -0.149], 1.1], ['dip1', 'pip1', [0.2127, 0.7439, -0.0315], [-0.999, 0.024, -0.038], 0.8],
  ['mcp2', 'hand', [0.1894, 0.8249, -0.0456], [-0.902, -0.088, -0.422], 1], ['pip2', 'mcp2', [0.188, 0.7808, -0.0384], [-0.902, -0.088, -0.422], 1.1], ['dip2', 'pip2', [0.1875, 0.7533, -0.0265], [-0.927, -0.189, -0.323], 0.8],
  ['mcp3', 'hand', [0.1741, 0.8319, -0.0385], [-0.937, -0.338, -0.088], 1], ['pip3', 'mcp3', [0.1667, 0.7963, -0.0328], [-0.937, -0.338, -0.088], 1.1], ['dip3', 'pip3', [0.1609, 0.7766, -0.0251], [-0.947, -0.215, -0.239], 0.8],
  ['tmcp', 'hand', [0.2521, 0.8507, -0.0291], [-0.345, 0.175, 0.922], 0.5], ['tip', 'tmcp', [0.2618, 0.8195, -0.0275], [-0.575, 0.37, 0.729], 0.7],
];
{
  const ids = Object.keys(SPINE), at = id => V(0, ...SPINE[id]); let parent = pelvisF;
  ids.forEach((id, i) => {
    const up = ids[i + 1], d = up && at(up).sub(at(id)), pv = parent = pivot(id, parent, at(id), d ? Math.atan2(d.z, d.y) / DEG : 0);   // each frame leans along the spine
    FR.C[id] = pv; if (up) VERT[id] = { id, type: id[0], pivot: pv, center: at(id).lerp(at(up), 0.5) };
  });
  FR.C.thorax = FR.C.T12; POINTS.C.AO = at('head');
}
const AO = POINTS.C.AO;

// Limb pivots (all world-aligned at rest so DOF axes are anatomical axes)
for (const sd of SIDES) {
  const s = sd.s, F = FR[sd.k], P = POINTS[sd.k];
  for (const [k, [x, y, z]] of Object.entries(JOINT_AT)) P[k] = V(x * s, y, z);
  F.clav = pivot('clav' + sd.k, FR.C.thorax, P.SC);
  F.scap = pivot('scap' + sd.k, F.clav, P.AC);
  F.hum = pivot('hum' + sd.k, F.scap, P.GH);
  F.elb = pivot('elb' + sd.k, F.hum, P.E);
  F.rad = pivot('rad' + sd.k, F.elb, P.RH);
  F.rad.userData.axis = P.UH.clone().sub(P.RH).normalize();
  F.hand = pivot('hand' + sd.k, F.rad, P.W);
  F.fem = pivot('fem' + sd.k, pelvisF, P.H);
  F.tib = pivot('tib' + sd.k, F.fem, P.K);
  F.foot = pivot('foot' + sd.k, F.tib, P.A);
  F.foot2 = pivot('foot2' + sd.k, F.foot, P.ST);
  for (const [k, [x, y, z]] of Object.entries({ ...HINGE, ...GIRDLE })) F[k].userData.axis = V(x, -y * s, -z * s);   // the left side turns as the mirror image
  F.grip = FINGER_AT.map(([name, on, [x, y, z], [ax, ay, az], by]) => ({ pv: F[name] = pivot(name + sd.k, F[on], V(x * s, y, z)), axis: [ax, -ay * s, -az * s], by }));
}

// ─── 2.7 Bones ────────────────────────────────────────────────────────────
await stage(0.68, 'Placing 206 bones');
// Every bone, tooth and disc is a scanned shape (00-bones.js), stored in the space of the joint it rides on.
function boneStruct(id, base, info, region, side, extra = {}) {
  return defStruct(Object.assign({ id, base, kind: 'bone', layer: 'bone', region, side, info }, extra));
}
function bone(frame, id, base, info, region, side, extra) {
  const st = boneStruct(id, base, info, region, side, extra);
  for (const [part, key] of [['', 'bone'], ['#teeth', 'tooth'], ['#disc', 'disc']]) { const g = realBone(id + part); if (g) ride(frame, g, st, key); }
  return st;
}
const ROMAN = ['I', 'II', 'III', 'IV', 'V'], cap1 = s => s[0].toUpperCase() + s.slice(1);

for (const { id, type, pivot: pv } of Object.values(VERT)) {   // vertebrae, each with the disc below it
  const n = +id.slice(1), region = { C: 'head', T: 'thorax', L: 'core' }[type], tname = { C: 'Cervical', T: 'Thoracic', L: 'Lumbar' }[type];
  bone(pv, `vert.${id}`, 'vertebra', {
    name: `${id} vertebra`, latin: `Vertebra ${tname.toLowerCase()}is ${n}`, type: `Irregular bone · ${tname} vertebra`,
    plain: {
      C1: 'Atlas: a ring with no body that carries the skull (named after Atlas holding up the sky). The "yes" nod happens above it.',
      C2: 'Axis: its peg (dens) projects up into the atlas. About half of all neck rotation, the "no" movement, happens at C1–C2.',
      C7: 'Vertebra prominens: its long spinous process is the bump you feel at the base of the neck.',
    }[id] || (type === 'L' ? 'A lumbar vertebra: the biggest and strongest, carrying the weight of everything above.' : type === 'T' ? 'A thoracic vertebra: it carries a pair of ribs and has a long spine pointing down like a roof tile.' : 'A cervical vertebra: small and light, with holes in its transverse processes for the vertebral arteries.'),
    landmarks: type === 'C' ? 'Body, vertebral foramen, bifid spinous process, transverse foramina (vertebral artery), facet joints.' : type === 'T' ? 'Heart-shaped body, costal facets for the rib heads, long downward spinous process, transverse costal facets.' : 'Large kidney-shaped body, thick pedicles, hatchet-shaped spinous process, mammillary processes.',
    joints: `Intervertebral disc below (nucleus pulposus inside the annulus fibrosus); facet (zygapophyseal) joints with ${id === 'L5' ? 'the sacrum' : 'its neighbours'}.`,
    clinical: type === 'L' ? 'L4–L5 and L5–S1 discs herniate most often, pressing on the L5 or S1 root ("sciatica"). The cord ends at L1–L2, so lumbar punctures are done lower.' : type === 'C' ? 'C5–C6 and C6–C7 are the commonest levels for neck disc problems and fractures.' : 'Ribs and the sternum make the thoracic spine the stiffest region; osteoporotic wedge fractures cause a stoop (kyphosis).',
    fact: `Part of the 24 movable vertebrae: 7 cervical, 12 thoracic, 5 lumbar. ${type === 'C' ? 'Almost every mammal, giraffe included, has 7 neck vertebrae.' : ''}`,
  }, region, 'C', { label: id });
}
bone(pelvisF, 'sacrum', 'sacrum', BONES.sacrum, 'core', 'C');
bone(pelvisF, 'coccyx', 'coccyx', BONES.coccyx, 'core', 'C');
for (const { k } of SIDES) bone(pelvisF, `hipBone.${k}`, 'hipBone', BONES.hipBone, 'core', k);
bone(FR.C.head, 'skull', 'skull', BONES.skull, 'head', 'C');
bone(FR.C.head, 'mandible', 'mandible', BONES.mandible, 'head', 'C');
for (const { k } of SIDES) for (let i = 1; i <= 12; i++) bone(FR.C.thorax, `rib${i}.${k}`, 'rib', {
  name: `Rib ${i}`, latin: `Costa ${i}`, type: `Flat bone · ${i <= 7 ? 'true rib (vertebrosternal)' : i <= 10 ? 'false rib (vertebrochondral)' : 'floating rib (vertebral)'}`,
  plain: i <= 7 ? 'A true rib: its own costal cartilage joins the sternum directly.' : i <= 10 ? 'A false rib: its cartilage joins the cartilage of the rib above instead of the sternum.' : 'A floating rib: it ends free in the muscles of the flank.',
  landmarks: 'Head (joins two vertebral bodies), neck, tubercle (joins the transverse process), angle, shaft with the costal groove underneath for the intercostal vein, artery and nerve.',
  joints: 'Costovertebral and costotransverse joints behind; costochondral junction in front.',
  clinical: i === 1 ? 'Rib 1 is short, broad and flat; the subclavian artery and vein cross it. A cervical rib above it can squeeze them.' : 'Needles for draining the chest go just above a rib, to miss the vessels and nerve in the groove below it. Ribs 5–9 break most often.',
  fact: 'Breathing in raises the upper ribs like a pump handle and the lower ribs like a bucket handle.',
}, 'thorax', k, { label: `Rib ${i}` });
bone(FR.C.thorax, 'sternum', 'sternum', BONES.sternum, 'thorax', 'C');

for (const { k } of SIDES) {   // arm
  const F = FR[k], ul = 'ul' + k;
  for (const [base, f] of [['clavicle', F.clav], ['scapula', F.scap], ['humerus', F.hum], ['ulna', F.elb], ['radius', F.rad]]) bone(f, `${base}.${k}`, base, BONES[base], ul, k);
  for (const [id, name, note] of CARPALS) bone(F.hand, `${id}.${k}`, 'carpal', { name, latin: 'Os ' + id, type: 'Short bone · carpal', plain: `One of the 8 carpal bones of the wrist. ${note}`,
    landmarks: 'Proximal row: scaphoid, lunate, triquetrum, pisiform. Distal row: trapezium, trapezoid, capitate, hamate.', joints: 'Radiocarpal, midcarpal and carpometacarpal joints.',
    clinical: note, fact: 'Mnemonic, lateral to medial, proximal then distal row: "Some Lovers Try Positions That They Can\'t Handle".' }, ul, k);
  const metacarpal = n => bone(F.hand, `mc${n}.${k}`, 'metacarpal', { name: `Metacarpal ${ROMAN[n - 1]}`, latin: `Os metacarpale ${n}`, type: 'Long bone (miniature)',
    plain: n === 1 ? 'The thumb\'s metacarpal: short, thick and free to swing, which lets the thumb oppose.' : 'One of the long bones of the palm; its head is the knuckle.',
    landmarks: 'Base, shaft, head.', joints: 'Carpometacarpal and metacarpophalangeal (MCP) joints.',
    clinical: n === 5 ? 'A "boxer\'s fracture" breaks the neck of the 5th metacarpal after a punch.' : n === 1 ? 'A Bennett fracture breaks into the base of the thumb metacarpal.' : 'Knuckle fractures can rotate a finger: check that the fingers point to the scaphoid when making a fist.',
    fact: 'The hand has 27 bones: 8 carpals, 5 metacarpals, 14 phalanges.' }, ul, k);
  ['Index', 'Middle', 'Ring', 'Little'].forEach((nm, i) => {
    metacarpal(i + 2);
    for (const [pn, f] of [['proximal', F['mcp' + i]], ['middle', F['pip' + i]], ['distal', F['dip' + i]]]) bone(f, `ph${i + 2}${pn[0]}.${k}`, 'phalanx', { name: `${cap1(pn)} phalanx, ${nm.toLowerCase()} finger`, latin: 'Phalanx', type: 'Long bone (miniature)',
      plain: 'A finger bone. Each finger has three phalanges; the thumb has two.', landmarks: 'Base, shaft, head; distal phalanges end in a tuft under the nail.',
      joints: pn === 'proximal' ? 'MCP and PIP joints.' : pn === 'middle' ? 'PIP and DIP joints.' : 'DIP joint.', clinical: 'A "mallet finger" is a torn extensor tendon at the base of the distal phalanx.', fact: 'Phalanx comes from the Greek for a line of soldiers.' }, ul, k);
  });
  metacarpal(1);
  bone(F.tmcp, `ph1p.${k}`, 'phalanx', { name: 'Proximal phalanx, thumb', latin: 'Phalanx proximalis pollicis', type: 'Long bone (miniature)', plain: 'The thumb has two phalanges.', landmarks: 'Base, shaft, head.', joints: 'MCP and IP joints of the thumb.', clinical: '"Skier\'s thumb" tears the ulnar collateral ligament at its base.', fact: 'Losing the thumb removes about 40% of hand function.' }, ul, k);
  bone(F.tip, `ph1d.${k}`, 'phalanx', { name: 'Distal phalanx, thumb', latin: 'Phalanx distalis pollicis', type: 'Long bone (miniature)', plain: 'The tip bone of the thumb.', landmarks: 'Base, tuft.', joints: 'Interphalangeal joint.', clinical: 'Crush injuries of the tip are common.', fact: 'The nail sits on its dorsal surface.' }, ul, k);
}
for (const { k } of SIDES) {   // leg
  const F = FR[k], ll = 'll' + k;
  for (const [base, f] of [['femur', F.fem], ['patella', F.tib], ['tibia', F.tib], ['fibula', F.tib], ['talus', F.foot], ['calcaneus', F.foot2]]) bone(f, `${base}.${k}`, base, BONES[base], ll, k);
  for (const [id, name] of Object.entries(TARSAL_INFO)) bone(F.foot2, `${id}.${k}`, 'tarsal', { name, latin: 'Os tarsi', type: 'Short bone · tarsal', plain: 'One of the 7 tarsal bones that form the back half of the foot and its arches.',
    landmarks: 'Articular facets for its neighbours.', joints: 'Intertarsal and tarsometatarsal joints.', clinical: id === 'navicular' ? 'Stress fractures of the navicular occur in sprinters and are easily missed.' : 'The tarsometatarsal (Lisfranc) joint line can be disrupted in a twisting fall.',
    fact: 'The 7 tarsals: talus, calcaneus, navicular, cuboid and three cuneiforms.' }, ll, k);
  for (let n = 1; n <= 5; n++) {
    bone(F.foot2, `mt${n}.${k}`, 'metatarsal', { name: `Metatarsal ${ROMAN[n - 1]}`, latin: `Os metatarsale ${n}`, type: 'Long bone (miniature)',
      plain: n === 1 ? 'The big-toe metatarsal: short and strong, it takes about a third of forefoot load.' : 'A long bone of the forefoot; its head is part of the ball of the foot.',
      landmarks: 'Base, shaft, head.', joints: 'Tarsometatarsal and metatarsophalangeal joints.',
      clinical: n === 5 ? 'A fracture at the base of the 5th metatarsal (Jones fracture) heals slowly.' : n === 2 ? 'The 2nd metatarsal is the commonest site of a "march" stress fracture.' : 'Metatarsal heads bear weight at push-off.',
      fact: 'The metatarsal heads are the fulcrum when you rise on tiptoe.' }, ll, k);
    for (const pn of n === 1 ? ['proximal', 'distal'] : ['proximal', 'middle', 'distal']) bone(F.foot2, `toe${n}${pn[0]}.${k}`, 'toe', { name: `${cap1(pn)} phalanx, ${n === 1 ? 'big toe (hallux)' : `toe ${n}`}`, latin: 'Phalanx', type: 'Long bone (miniature)',
      plain: 'A toe bone: 14 in each foot, like the fingers.', landmarks: 'Base, shaft, head.', joints: 'Interphalangeal joints.', clinical: n === 1 ? 'Hallux valgus (a bunion) angles the big toe towards the others.' : 'Stubbed toes often fracture the proximal phalanx.', fact: 'The big toe has two phalanges; the others have three.' }, ll, k);
  }
}

// ─── 2.8 Centre-of-mass and load anchors ──────────────────────────────────
for (const sd of SIDES) {
  const s = sd.s, F = FR[sd.k], P = POINTS[sd.k], C = COM[sd.k];
  C.upperArm = anchorAt(F.hum, lerpV(P.GH, P.E, 0.436));
  C.forearm = anchorAt(F.elb, lerpV(P.E, P.W, 0.43));
  C.hand = anchorAt(F.hand, P.W.clone().add(V(0, -0.075, -0.008)));
  C.grip = anchorAt(F.hand, P.W.clone().add(V(-0.004 * s, -0.074, 0.018)));
  C.thigh = anchorAt(F.fem, lerpV(P.H, P.K, 0.433));
  C.leg = anchorAt(F.tib, lerpV(P.K, P.A, 0.433));
  C.foot = anchorAt(F.foot2, V(0.082 * s, 0.036, 0.013));
  C.ankleW = anchorAt(F.tib, P.A.clone().add(V(0, 0.025, 0)));
  C.mtHeads = anchorAt(F.foot2, V(0.11 * s, 0.006, 0.076));
}
COM.C.head = anchorAt(FR.C.head, AO.clone().add(V(0, 0.06, 0.022)));
COM.C.headNeck = anchorAt(FR.C.head, AO.clone().add(V(0, 0.035, 0.016)));
COM.C.trunkUpper = anchorAt(FR.C.thorax, V(0, 1.225, -0.01));
COM.C.pelvisSeg = anchorAt(pelvisF, V(0, 0.97, -0.035));

// ─── 2.8a Scanned muscles ─────────────────────────────────────────────────
// 00-soft.js (made by tools/bones/soft.py) holds real muscle shapes in the pose the rig is built in, right side; the left is the mirror
// image. A point is carried by the bones it is attached to and, in between, by a path (Wire) that runs through the muscle and rides on
// the joints, so a muscle stretches from bone to bone as its line of pull does. The mechanics never read these shapes: they use the Sweeps.
const SOFT_PARTS = new Map(), SOFTS = [];
for (const [head, data] of [[SOFT_HEAD, SOFT_DATA], [TUBE_HEAD, TUBE_DATA]]) { const bytes = await unpack(data); for (const h of head) { h.bytes = bytes; if (!SOFT_PARTS.has(h.k)) SOFT_PARTS.set(h.k, []); SOFT_PARTS.get(h.k).push(h); } }
const ownPart = (h, side) => !h.c || (h.c === 1) === (side !== 'L');   // stored for the right side; 1 = right or midline only, 2 = left only
let SPIN_AT = 0;   // counts pose updates, so each joint's turn is worked out once per pose
function spin(f) {   // turn of a joint frame as a product of its own rotations: unlike a turn read from a matrix, its sign stays true past 180 degrees
  const u = f.userData; if (u.spinAt !== SPIN_AT) { u.spinAt = SPIN_AT; u.spin = (u.spin || new THREE.Quaternion()).copy(f.quaternion); if (f.parent && f.parent !== scene) u.spin.premultiply(spin(f.parent)); } return u.spin;
}
// How far the ribs reach from the middle of the chest, by height and direction (front to back), both sides alike.
const CHEST = {
  low: 1.16, step: 0.025, rows: 14, cols: 19, map: null, rest: null, undo: null,
  build() {
    const { rows, cols } = this, R = new Float32Array(rows * cols), p = V(); this.rest = FR.C.thorax.matrixWorld.clone(); this.undo = this.rest.clone().invert();
    for (const m of FR.C.thorax.children) if (/^rib\d+\.R$/.test(m.userData.sid)) { const a = m.geometry.attributes.position; for (let i = 0; i < a.count; i++) { p.fromBufferAttribute(a, i).applyMatrix4(this.rest); const k = clamp(Math.round((p.y - this.low) / this.step), 0, rows - 1) * cols + Math.round(Math.atan2(Math.abs(p.x), p.z) / Math.PI * (cols - 1)); R[k] = Math.max(R[k], Math.hypot(p.x, p.z)); } }
    const near = (g, i, j, f) => { const l = []; for (let a = -1; a < 2; a++) for (let b = -1; b < 2; b++) { const v = g[clamp(i + a, 0, rows - 1) * cols + clamp(j + b, 0, cols - 1)]; if (v) l.push(v); } return l.length ? f(l) : 0; }, each = (g, f) => g.map((_, k) => f((k / cols) | 0, k % cols, k));
    let g = R; while (g.some(v => !v)) { const h = g; g = each(h, (i, j, k) => h[k] || near(h, i, j, l => Math.max(...l))); }   // gaps between ribs
    this.map = each(g, (i, j) => near(g, i, j, l => l.reduce((a, b) => a + b) / l.length));
  },
  reach(x, y, z) { const { cols, rows, map } = this, i = clamp((y - this.low) / this.step, 0, rows - 1.001), j = clamp(Math.atan2(Math.abs(x), z) / Math.PI * (cols - 1), 0, cols - 1.001), a = i | 0, b = j | 0, u = i - a, w = j - b, k = a * cols + b; return (map[k] * (1 - w) + map[k + 1] * w) * (1 - u) + (map[k + cols] * (1 - w) + map[k + cols + 1] * w) * u; },
  clear(p, gap, from) {   // move p outwards until it is as far from the ribs as at rest, and higher the further it has slid from there
    FR.C.thorax.worldToLocal(p).applyMatrix4(this.rest); const r = Math.hypot(p.x, p.z), k = Math.max(1, (this.reach(p.x, p.y, p.z) + gap + 0.5 * Math.min(p.distanceTo(from), 0.05)) / r);
    p.x *= k; p.z *= k; return FR.C.thorax.localToWorld(p.applyMatrix4(this.undo));
  },
};
CHEST.build();
const WIRE_S = 30, _q1 = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _q3 = new THREE.Quaternion(), _m4 = new THREE.Matrix4(), _m5 = new THREE.Matrix4();
class Wire {
  constructor(spec, side, top) {
    const s = side === 'R' ? 1 : -1, n = WIRE_S + 1;   // stored for the right side
    this.frames = spec.map(p => frameOf(p[0], side)); this.at = spec.map((p, i) => this.frames[i].worldToLocal(V(p[1] * s, p[2], p[3])));
    this.also = spec.map(p => { const l = []; for (let i = 4; i < p.length; i += 2) { const f = frameOf(p[i], side); l.push([f, p[i + 1], f.worldToLocal(V(p[1] * s, p[2], p[3]))]); } return l; });   // other bones that share in carrying an anchor
       this.undo = this.frames.map(f => spin(f).clone().conjugate());
    this.pts = spec.map(() => V()); this.C = new Float32Array(n * 3); this.T = new Float32Array(n * 3); this.k = new Float32Array(spec.length); this.twist = new Float32Array(spec.length); this.P = Array.from({ length: n }, () => new THREE.Quaternion()); this.turn = spec.map(() => new THREE.Quaternion());
    this.trace(); this.C0 = this.C.slice(); this.T0 = this.T.slice(); this.rest = this.length;
    if (top) this.gap = Array.from({ length: n }, (_, i) => { const q = this.C0.subarray(i * 3); return Math.min(Math.hypot(q[0], q[2]) - CHEST.reach(...q), 0.028); });   // the top layer of the trunk slides over the ribs and the muscles on them
    this.joint = this.frames.slice(1).map((f, i) => {   // between two anchors on different bones: where along the way the joint between them is passed
      const up = x => { const l = []; for (; x && x !== scene; x = x.parent) l.push(x); return l; }, a = up(this.frames[i]), b = up(f), s = [...a.filter(x => !b.includes(x)), ...b.filter(x => !a.includes(x))]; let best = 1e9, at = (this.k[i] + this.k[i + 1]) / 2;
      for (const x of s) { x.getWorldPosition(_n); for (let r = Math.ceil(this.k[i] * WIRE_S); r <= this.k[i + 1] * WIRE_S; r++) { const d = _t.fromArray(this.C0, r * 3).distanceTo(_n); if (d < best) { best = d; at = r / WIRE_S; } } } return at;
    });
  }
  trace() {   // rings: WIRE_S + 1 evenly spaced points on a smooth curve through the anchors
    const p = this.pts, m = p.length, { C, T, k } = this; this.frames.forEach((f, i) => { _t.copy(this.at[i]).applyMatrix4(f.matrixWorld); p[i].copy(_t); for (const [g, w, x] of this.also[i]) p[i].addScaledVector(_n.copy(x).applyMatrix4(g.matrixWorld).sub(_t), w); });
    k[0] = 0; for (let i = 1; i < m; i++) k[i] = k[i - 1] + p[i].distanceTo(p[i - 1]); this.length = k[m - 1]; for (let i = 1; i < m; i++) k[i] /= this.length;
    if (m === 2) for (let i = 0; i <= WIRE_S; i++) _c.copy(p[0]).lerp(p[1], i / WIRE_S).toArray(C, i * 3);
    else {
      const N = 10, all = (m - 1) * N + 1; if (!(Wire.L?.length >= all)) { Wire.L = new Float32Array(all); Wire.X = new Float32Array(all * 3); }
      const { X, L } = Wire; let c = 0, len = 0;
      for (let i = 0; i < m - 1; i++) {
        const b = p[i], d = p[i + 1], a = i ? p[i - 1] : _n.copy(b).multiplyScalar(2).sub(d), e = i < m - 2 ? p[i + 2] : _b.copy(d).multiplyScalar(2).sub(b), t0 = Math.max(Math.sqrt(a.distanceTo(b)), 1e-4), t1 = Math.max(Math.sqrt(b.distanceTo(d)), 1e-4), t2 = Math.max(Math.sqrt(d.distanceTo(e)), 1e-4);
        const from = i ? 1 : 0, axis = (x, a, b, d, e) => {   // one coordinate of this stretch, as a cubic
          const g = ((b - a) / t0 - (d - a) / (t0 + t1) + (d - b) / t1) * t1, h = ((d - b) / t1 - (e - b) / (t1 + t2) + (e - d) / t2) * t1, q = 3 * (d - b) - 2 * g - h, r = 2 * (b - d) + g + h;
          for (let j = from, o = c * 3 + x; j <= N; j++, o += 3) { const u = j / N; X[o] = b + u * (g + u * (q + u * r)); }
        };
        axis(0, a.x, b.x, d.x, e.x); axis(1, a.y, b.y, d.y, e.y); axis(2, a.z, b.z, d.z, e.z);
        for (let j = from; j <= N; j++, c++) {
          if (c) len += Math.hypot(X[c * 3] - X[c * 3 - 3], X[c * 3 + 1] - X[c * 3 - 2], X[c * 3 + 2] - X[c * 3 - 1]); L[c] = len;
        }
      }
      for (let i = 0, j = 0; i <= WIRE_S; i++) { const s = len * i / WIRE_S; while (j < c - 2 && L[j + 1] < s) j++; const u = clamp((s - L[j]) / Math.max(L[j + 1] - L[j], 1e-9), 0, 1); for (let x = 0; x < 3; x++) C[i * 3 + x] = X[j * 3 + x] + (X[j * 3 + 3 + x] - X[j * 3 + x]) * u; }
    }
    if (this.gap) for (let i = 1; i < WIRE_S; i++) CHEST.clear(_c.fromArray(C, i * 3), this.gap[i], _n.fromArray(this.C0, i * 3)).toArray(C, i * 3);
    for (let i = 0; i <= WIRE_S; i++) { const a = Math.max(i - 1, 0) * 3, b = Math.min(i + 1, WIRE_S) * 3; _t.set(C[b] - C[a], C[b + 1] - C[a + 1], C[b + 2] - C[a + 2]).normalize().toArray(T, i * 3); }
  }
  // Fill M (from ring o, 12 numbers a ring) with the move of every ring since rest. The curve is carried along without twisting it from
  // the first anchor on; each later anchor then adds the turn its bone makes about the line of the muscle, taken up over 3 cm or so where the path passes the joint.
  update(M, o) {
    this.trace(); const { C, T, C0, T0, P, k, twist, turn } = this, m = k.length;
    this.frames.forEach((f, i) => turn[i].copy(spin(f)).multiply(this.undo[i]));
    _t.fromArray(T0, 0).applyQuaternion(turn[0]); P[0].setFromUnitVectors(_t, _n.fromArray(T, 0)).multiply(turn[0]);
    for (let i = 1; i <= WIRE_S; i++) {
      _q1.setFromUnitVectors(_t.fromArray(T, i * 3 - 3), _n.fromArray(T, i * 3)); _q2.setFromUnitVectors(_t.fromArray(T0, i * 3), _n.fromArray(T0, i * 3 - 3));
      P[i].copy(_q1).multiply(P[i - 1]).multiply(_q2);
    }
    for (let a = 0; a < m; a++) {
      const i = Math.round(k[a] * WIRE_S), x = i * 3; _q3.copy(P[i]).conjugate().multiply(turn[a]); const d = _q3.x * T0[x] + _q3.y * T0[x + 1] + _q3.z * T0[x + 2];
      twist[a] = 2 * Math.atan2(d, _q3.w) * smooth(0.12, 0.45, Math.hypot(d, _q3.w));   // unclear when the bone has swung right round: then none
    }
    for (let i = 0, a = 0; i <= WIRE_S; i++) {
      const s = i / WIRE_S; while (a < m - 2 && s > k[a + 1]) a++;
      const w = twist[a] + (twist[a + 1] - twist[a]) * smooth(-0.018, 0.018, (s - this.joint[a]) * this.rest);
      _q1.copy(P[i]).multiply(_q2.setFromAxisAngle(_t.fromArray(T0, i * 3), w)); const e = _m4.makeRotationFromQuaternion(_q1.normalize()).elements, j = (o + i) * 12;
      for (let r = 0; r < 3; r++) { M[j + r] = e[r]; M[j + 3 + r] = e[4 + r]; M[j + 6 + r] = e[8 + r]; }
      this.place(M, j, i);
    }
    return this.girth();
  }
  place(M, j, i) { const { C, C0 } = this, x = C0[i * 3], y = C0[i * 3 + 1], z = C0[i * 3 + 2]; for (let r = 0; r < 3; r++) M[j + 9 + r] = C[i * 3 + r] - (M[j + r] * x + M[j + 3 + r] * y + M[j + 6 + r] * z); }
  girth() { return clamp(Math.pow(this.rest / this.length, 0.55), 0.8, 1.38); }   // a shorter muscle is a thicker one
}
// The paths of a broad flat muscle lie side by side in order, so the way from one neighbour to the other shows how the sheet is turned at each ring.
// (Turning each path by its bones instead would tear a wide sheet.) Fills M from ring o like Wire.update.
function updateSheet(wires, M, o) {
  const across = (w, i, T, A, B, out) => { const j = w.from[i] * 3; out.set(B[j] - A[j], B[j + 1] - A[j + 1], B[j + 2] - A[j + 2]); return out.addScaledVector(_t.fromArray(T, i * 3), -out.dot(_t)).normalize(); };
  for (const w of wires) w.trace();
  let girth = 0;
  wires.forEach((w, q) => {
    const a = wires[Math.max(q - 1, 0)], b = wires[Math.min(q + 1, wires.length - 1)];
    if (!w.from) {   // rings where the neighbours run together say nothing: they borrow from the nearest one that does
      const clear = []; for (let i = 0; i <= WIRE_S; i++) { _n.fromArray(b.C0, i * 3).sub(_c.fromArray(a.C0, i * 3)); const d = _n.length(), t = _n.dot(_t.fromArray(w.T0, i * 3)); if (d > 0.0015 && Math.abs(t) < 0.9 * d) clear.push(i); }
      w.from = Array.from({ length: WIRE_S + 1 }, (_, i) => clear.reduce((x, c) => (Math.abs(c - i) < Math.abs(x - i) ? c : x), clear[0] ?? i));
    }
    for (let i = 0; i <= WIRE_S; i++) {
      const j = (o + q * (WIRE_S + 1) + i) * 12, x = i * 3, { T, T0 } = w, u = across(w, i, T, a.C, b.C, _n), u0 = across(w, i, T0, a.C0, b.C0, _b);
      const nx = T[x + 1] * u.z - T[x + 2] * u.y, ny = T[x + 2] * u.x - T[x] * u.z, nz = T[x] * u.y - T[x + 1] * u.x, mx = T0[x + 1] * u0.z - T0[x + 2] * u0.y, my = T0[x + 2] * u0.x - T0[x] * u0.z, mz = T0[x] * u0.y - T0[x + 1] * u0.x;
      M[j] = T[x] * T0[x] + u.x * u0.x + nx * mx; M[j + 1] = T[x + 1] * T0[x] + u.y * u0.x + ny * mx; M[j + 2] = T[x + 2] * T0[x] + u.z * u0.x + nz * mx;
      M[j + 3] = T[x] * T0[x + 1] + u.x * u0.y + nx * my; M[j + 4] = T[x + 1] * T0[x + 1] + u.y * u0.y + ny * my; M[j + 5] = T[x + 2] * T0[x + 1] + u.z * u0.y + nz * my;
      M[j + 6] = T[x] * T0[x + 2] + u.x * u0.z + nx * mz; M[j + 7] = T[x + 1] * T0[x + 2] + u.y * u0.z + ny * mz; M[j + 8] = T[x + 2] * T0[x + 2] + u.z * u0.z + nz * mz;
      w.place(M, j, i);
    }
    girth += w.girth();
  });
  return girth;
}
function softPart(h) {   // unpack one part, once for both sides
  if (h.P) return h;
  const n = h.nv, SOFT_BYTES = h.bytes, d = new Uint16Array(SOFT_BYTES, h.o, n * 3), P = h.P = new Float32Array(n * 3); for (let c = 0; c < 3; c++) for (let i = 0, a = 0; i < n; i++) { a = (a + d[c * n + i]) & 65535; P[i * 3 + c] = h.b[c] + a * h.s; }
  const e = new Int16Array(SOFT_BYTES.slice(h.o + n * 6, h.o + n * 6 + h.ni * 2)), I = h.I = new Uint32Array(h.ni); for (let i = 0, a = 0; i < h.ni; i++) I[i] = a += e[i];
  const at = h.o + n * 6 + h.ni * 2, col = c => { const u = new Uint8Array(SOFT_BYTES, at + c * n, n), v = new Uint8Array(n); for (let i = 0, a = 0; i < n; i++) v[i] = a = (a + u[i]) & 255; return v; }, [ls, gs, a0, as] = h.l;
  h.uv = [col(0), col(1)].map(c => Float32Array.from(c, x => x * ls)); h.along = Float32Array.from(col(2), x => a0 + x * as); h.ten = col(3); h.grow = Float32Array.from(col(4), x => x * gs); h.bone = [col(5), col(6), col(7)]; h.share = [col(8), col(9), col(10)]; if (h.flat) h.uq = [col(11), col(12)]; h.width = Math.max(Math.max(...h.uv[0]), Math.max(...h.uv[1]));
  return h;
}
// what carries each point: rings of the nearest path or two, and up to three bones, as a list of (place in the matrix table, weight)
function softBind(h, wires) {
  if (h.bind) return h.bind;
  const n = h.nv, W = wires.length, R = WIRE_S + 1, start = new Uint32Array(n + 1), idx = [], wt = [];
  for (let i = 0; i < n; i++) {
    const x = h.P[i * 3], y = h.P[i * 3 + 1], z = h.P[i * 3 + 2]; let free = 1;
    for (let c = 0; c < 3; c++) { const w = h.share[c][i] / 255; if (w > 0.004) { idx.push(W * R + h.bone[c][i]); wt.push(w); free -= w; } }
    if (h.flat && free > 0.004) {   // a broad muscle: the two paths it lies between, at its place along them
      const q = h.uq[1][i] / 255 * (W - 1), a = Math.min(Math.floor(q), W - 2);
      for (const [k, w] of [[a, free * (a + 1 - q)], [a + 1, free * (q - a)]]) {
        const s = wires[k].k, x = h.uq[0][i] / 255 * (s.length - 1), b = Math.min(Math.floor(x), s.length - 2), at = (s[b] + (s[b + 1] - s[b]) * (x - b)) * WIRE_S, j = Math.min(Math.floor(at), WIRE_S - 1), u = at - j;
        if (w * (1 - u) > 0.004) { idx.push(k * R + j); wt.push(w * (1 - u)); } if (w * u > 0.004) { idx.push(k * R + j + 1); wt.push(w * u); }
      }
    } else if (W && free > 0.004) {
      const near = wires.map((w, k) => {
        const C = w.C0; let best = 1e9, at = 0;
        for (let j = 0; j < WIRE_S; j++) { const a = j * 3, dx = C[a + 3] - C[a], dy = C[a + 4] - C[a + 1], dz = C[a + 5] - C[a + 2], u = clamp(((x - C[a]) * dx + (y - C[a + 1]) * dy + (z - C[a + 2]) * dz) / (dx * dx + dy * dy + dz * dz), 0, 1), e = (C[a] + dx * u - x) ** 2 + (C[a + 1] + dy * u - y) ** 2 + (C[a + 2] + dz * u - z) ** 2; if (e < best) { best = e; at = j + u; } }
        return { k, at, d: Math.sqrt(best) + 1e-4 };
      }).sort((a, b) => a.d - b.d);
      const far = near[2]?.d ?? 1e9, use = near.slice(0, 2).map(q => ({ ...q, w: (1 / q.d) * (1 - q.d / far) + 1e-9 })), sum = use.reduce((a, q) => a + q.w, 0);
      for (const q of use) { const w = free * q.w / sum, j = Math.min(Math.floor(q.at), WIRE_S - 1), u = q.at - j; if (w * (1 - u) > 0.004) { idx.push(q.k * R + j); wt.push(w * (1 - u)); } if (w * u > 0.004) { idx.push(q.k * R + j + 1); wt.push(w * u); } }
    }
    let t = 0; for (let j = start[i]; j < wt.length; j++) t += wt[j]; for (let j = start[i]; j < wt.length; j++) wt[j] /= t; start[i + 1] = wt.length;
  }
  return (h.bind = { start, idx: Uint16Array.from(idx), wt: Float32Array.from(wt) });
}
// how fast the two fibre labels change over the surface at each point; the labels then have half of that taken off, for the shader to add back
function labelSlope(P, I, fib) {
  const n = P.length / 3, U = new Float32Array(n * 3), W = new Float32Array(n * 3), A = new Float32Array(n);
  for (let i = 0; i < I.length; i += 3) {
    const a = I[i], b = I[i + 1], c = I[i + 2]; _t.fromArray(P, b * 3).sub(_c.fromArray(P, a * 3)); _n.fromArray(P, c * 3).sub(_c); _b.crossVectors(_t, _n); const d = _b.lengthSq(); if (d < 1e-18) continue;
    const e = _n.clone().cross(_b), f = _b.clone().cross(_t), w = Math.sqrt(d);   // gradient of a label q = (qb - qa) * e + (qc - qa) * f, over d
    [[U, 1], [W, 2]].forEach(([G, k]) => { const p = fib[b * 4 + k] - fib[a * 4 + k], q = fib[c * 4 + k] - fib[a * 4 + k], x = (e.x * p + f.x * q) / w, y = (e.y * p + f.y * q) / w, z = (e.z * p + f.z * q) / w; for (const v of [a, b, c]) { G[v * 3] += x; G[v * 3 + 1] += y; G[v * 3 + 2] += z; } });
    A[a] += w; A[b] += w; A[c] += w;
  }
  for (let v = 0; v < n; v++) { const w = A[v] || 1; for (const [G, k] of [[U, 1], [W, 2]]) { let s = 0; for (let x = 0; x < 3; x++) { G[v * 3 + x] /= w; s += G[v * 3 + x] * P[v * 3 + x]; } fib[v * 4 + k] -= s / 2; } }
  return [U, W];
}
class Soft {   // one muscle on one side, all its parts in one mesh
  constructor(st, side, key = st.base, tissue = 'muscle') {   // key: which parts of 00-soft.js; midline parts belong to the right
    const s = side === 'L' ? -1 : 1, parts = this.parts = SOFT_PARTS.get(key).filter(h => ownPart(h, side)).map(softPart), nv = parts.reduce((a, h) => a + h.nv, 0), ni = parts.reduce((a, h) => a + h.ni, 0);
    const P = this.P = new Float32Array(nv * 3), I = new Uint32Array(ni), fib = new Float32Array(nv * 4), col = new Float32Array(nv * 3), tone = 0.86 + 0.28 * hashStr(st.base), belly = new THREE.Color(0x902a20), c = new THREE.Color();
    let v = 0, t = 0, m = 0; this.runs = [];
    parts.forEach((h, q) => {
      const shade = tone * (1 + (parts.length > 1 ? 0.1 * (hashStr(st.base + q) - 0.5) : 0)), gap = clamp(h.width / 16, 0.0013, 0.0042);
      for (let i = 0; i < h.nv; i++) {
        const j = (v + i) * 3, k = (v + i) * 4; P[j] = h.P[i * 3] * s; P[j + 1] = h.P[i * 3 + 1]; P[j + 2] = h.P[i * 3 + 2];
        fib[k] = h.along[i]; fib[k + 1] = h.uv[0][i] + q * 0.31; fib[k + 2] = h.uv[1][i]; fib[k + 3] = -gap;
        c.copy(belly).multiplyScalar(shade).lerp(C_TENDON, h.ten[i] / 255).toArray(col, j);
      }
      for (let i = 0; i < h.ni; i += 3) { I[t + i] = v + h.I[i]; I[t + i + 1] = v + h.I[i + (s < 0 ? 2 : 1)]; I[t + i + 2] = v + h.I[i + (s < 0 ? 1 : 2)]; }
      const wires = (h.w || []).map(w => new Wire(w, side, h.top)), bones = h.f.map(f => { const o = frameOf(f, side); o.updateMatrixWorld(true); return { o, undo: o.matrixWorld.clone().invert() }; }), size = wires.length * (WIRE_S + 1) + bones.length;
      if (side === 'L') softBind(h, wires.map(w => ({ k: w.k, C0: Float32Array.from(w.C0, (x, i) => (i % 3 ? x : -x)) }))); else softBind(h, wires);
      const used = new Set(h.bind.idx);   // a part also names bones it only lies near
      this.runs.push({ h, v, wires, bones: bones.filter((b, i) => { b.i = wires.length * (WIRE_S + 1) + i; return used.has(b.i); }), at: m }); v += h.nv; t += h.ni; m += size;
    });
    const g = this.geometry = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(P.slice(), 3).setUsage(THREE.DynamicDrawUsage)); g.setIndex(new THREE.BufferAttribute(I, 1)); g.computeVertexNormals();
    const [U, V2] = labelSlope(P, I, fib); g.setAttribute('fibU', new THREE.BufferAttribute(U, 3)); g.setAttribute('fibV', new THREE.BufferAttribute(V2, 3)); g.setAttribute('rest', new THREE.BufferAttribute(P, 3));
    this.N = g.attributes.normal.array.slice(); g.attributes.normal.setUsage(THREE.DynamicDrawUsage); g.setAttribute('fib', new THREE.BufferAttribute(fib, 4)); g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.boundingBox = new THREE.Box3(); g.boundingSphere = new THREE.Sphere(); g.computeBoundingBox = g.computeBoundingSphere = () => {};   // kept by update()
    this.M = new Float32Array(m * 12);
    this.carriers = [...new Set(this.runs.flatMap(r => [...r.wires.flatMap(w => [...w.frames, ...w.also.flat().map(a => a[0]), ...(w.gap ? [FR.C.thorax] : [])]), ...r.bones.map(b => b.o)]))]; this.shapedAt = this.carriers.map(() => new THREE.Matrix4());
    this.mesh = new THREE.Mesh(g, matFor(st, tissue)); this.mesh.userData.sid = st.id; this.mesh.userData.region = st.region; this.mesh.userData.soft = this; this.mesh.matrixAutoUpdate = false; tissueRoot.add(this.mesh); SOFTS.push(this); this.update(true);
  }
  // While its bones keep their places to one another, a muscle keeps its shape and is moved as one piece. Returns false when it has to be shaped anew.
  carry() {
    const { carriers, shapedAt, mesh } = this, move = _m4.copy(shapedAt[0]).invert().premultiply(carriers[0].matrixWorld);
    for (let i = 1; i < carriers.length; i++) { const a = _m5.multiplyMatrices(move, shapedAt[i]).elements, b = carriers[i].matrixWorld.elements; for (let j = 0; j < 16; j++) if (Math.abs(a[j] - b[j]) > 1e-6) return false; }
    const e = mesh.matrix.elements, still = move.elements.every((x, j) => Math.abs(x - e[j]) < 1e-7);
    if (!still) this.put(move); this.moved = !still; return true;
  }
  put(m) { this.mesh.matrix.copy(m); this.mesh.matrixWorld.copy(m); }   // the meshes' parent stands still at the origin
  settle() { return this.stale && this.update(); }   // catch up with the pose after being out of sight
  update(force = false) {
    this.stale = false; if (!force && this.carry()) return this.moved;
    const { M } = this; this.carriers.forEach((f, i) => this.shapedAt[i].copy(f.matrixWorld)); this.put(_m5.identity());
    for (const r of this.runs) {
      let b = 0; if (r.h.flat) b = updateSheet(r.wires, M, r.at); else r.wires.forEach((w, i) => { b += w.update(M, r.at + i * (WIRE_S + 1)); }); r.bulge = (r.wires.length ? b / r.wires.length : 1) * GIRTH.muscle;
      r.bones.forEach(({ o, undo, i }) => { const e = _m4.multiplyMatrices(o.matrixWorld, undo).elements, j = (r.at + i) * 12; for (let c = 0; c < 4; c++) for (let q = 0; q < 3; q++) M[j + c * 3 + q] = e[c * 4 + q]; });
    }
    const g = this.geometry, op = g.attributes.position.array, on = g.attributes.normal.array, { P, N } = this; let x0 = 1e9, y0 = 1e9, z0 = 1e9, x1 = -1e9, y1 = -1e9, z1 = -1e9;
    for (const r of this.runs) {
      const { start, idx, wt } = r.h.bind, grow = r.h.grow, k = r.bulge - 1, n = r.h.nv, o = r.at * 12;
      for (let i = 0; i < n; i++) {
        let a = 0, b = 0, c = 0, d = 0, e = 0, f = 0, p = 0, q = 0, s = 0, tx = 0, ty = 0, tz = 0;
        for (let j = start[i]; j < start[i + 1]; j++) { const w = wt[j], m = o + idx[j] * 12; a += M[m] * w; b += M[m + 1] * w; c += M[m + 2] * w; d += M[m + 3] * w; e += M[m + 4] * w; f += M[m + 5] * w; p += M[m + 6] * w; q += M[m + 7] * w; s += M[m + 8] * w; tx += M[m + 9] * w; ty += M[m + 10] * w; tz += M[m + 11] * w; }
        const v = (r.v + i) * 3, nx = N[v], ny = N[v + 1], nz = N[v + 2], h = grow[i] * k, x = P[v] + nx * h, y = P[v + 1] + ny * h, z = P[v + 2] + nz * h;
        const X = a * x + d * y + p * z + tx, Y = b * x + e * y + q * z + ty, Z = c * x + f * y + s * z + tz; op[v] = X; op[v + 1] = Y; op[v + 2] = Z;
        on[v] = a * nx + d * ny + p * nz; on[v + 1] = b * nx + e * ny + q * nz; on[v + 2] = c * nx + f * ny + s * nz;
        if (X < x0) x0 = X; if (X > x1) x1 = X; if (Y < y0) y0 = Y; if (Y > y1) y1 = Y; if (Z < z0) z0 = Z; if (Z > z1) z1 = Z;
      }
    }
    g.attributes.position.needsUpdate = g.attributes.normal.needsUpdate = true; g.boundingBox.min.set(x0, y0, z0); g.boundingBox.max.set(x1, y1, z1); g.boundingBox.getBoundingSphere(g.boundingSphere); return true;
  }
}

// ─── 2.9 Muscles ──────────────────────────────────────────────────────────
await stage(0.74, 'Attaching the muscles');
const C_TENDON = new THREE.Color(0xd8c6a9);
const drawn = (st, sw) => { if (!SOFT_PARTS.has(st.base)) return addSweepMesh(st, sw, 'muscle'); sw.struct = st; st.sweeps.push(sw); SWEEPS.push(sw); };   // a scanned muscle keeps its sweeps as lines of pull
function bellyW(t, tp, td) { if (t <= tp || t >= 1 - td) return 0; const u = (t - tp) / (1 - tp - td); return Math.pow(Math.sin(Math.PI * u), 0.75); }
for (const [base, M] of Object.entries(MUSCLES)) {
  for (const sd of SIDES) {
    const id = `${base}.${sd.k}`;
    const st = defStruct({ id, base, kind: 'muscle', layer: 'muscle', region: regionFor(M.region, sd.k), side: sd.k, info: M });
    const tone = 0.86 + 0.28 * hashStr(base);
    const belly = new THREE.Color(0x902a20).multiplyScalar(tone);
    (M.slips || []).forEach((sl, i) => {
      if (sl.sheet) {
        const cols = sl.sheet[0].map((_, j) => sl.sheet.map((row, r) => anchorAt(frameOf(sl.on[r], sd.k), V(row[j][0] * sd.s, row[j][1], row[j][2]))));
        const sw = new Sheet({
          cols, S: 40, R: 48, thick: sl.thick, flip: sd.s < 0,
          fray: u => sl.fray * (0.5 + 0.35 * Math.sin(u * 13) + 0.15 * Math.sin(u * 29 + 1)),   // the lower edge frays out into the chest fascia
          colorAt: t => C_TENDON.clone().lerp(belly, smooth(-0.05, 0.07, t) * smooth(-0.02, 0.03, 1 - t)),
        });
        sw.slip = sl; sw.slipIndex = i; drawn(st, sw); return;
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
      drawn(st, sw);
    });
    if (SOFT_PARTS.has(base)) new Soft(st, sd.k);
  }
}
// ─── 2.9a Scanned parts that are not muscles ──────────────────────────────
for (const sd of SIDES) { new Soft(STRUCT.get('skull'), sd.k, 'noseCartilage', 'cart'); for (let i = 1; i <= 10; i++) new Soft(STRUCT.get(`rib${i}.${sd.k}`), sd.k, 'costalCartilage' + i, 'cart'); }
new Soft(boneStruct('hyoid', 'hyoid', BONES.hyoid, 'head', 'C'), 'R', 'hyoid', 'bone');
new Soft(boneStruct('larynx', 'larynx', BONES.larynx, 'head', 'C', { layer: 'muscle' }), 'R', 'larynx', 'cart');   // shown with the soft tissue, not on the bare skeleton
for (const sd of SIDES) {   // eyeball: size and place from the scan; white, iris and pupil are painted by the angle from the line of sight
  const st = defStruct({ id: `eyeball.${sd.k}`, base: 'eyeball', kind: 'nerve', layer: 'nerve', also: ['muscle', 'skin'], region: 'head', side: sd.k, info: NERVES.eyeball });
  const g = new THREE.SphereGeometry(1, 72, 60); g.rotateX(Math.PI / 2); const p = g.attributes.position, c = new Float32Array(p.count * 3), o = new THREE.Color(), iris = new THREE.Color(0x4a2f1b), rim = new THREE.Color(0x1d130c), white = new THREE.Color(0xe8e2d8), pink = new THREE.Color(0xc99a8c);
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i), a = Math.acos(clamp(z, -1, 1)) / DEG, f = Math.atan2(y, x), streak = 0.75 + 0.5 * hashStr('i' + Math.round(f * 40)), lift = 1 + 0.085 * (1 - smooth(18, 32, a));   // the clear front window bulges a little
    if (a < 9.5) o.set(0x050404); else if (a < 26) o.copy(iris).multiplyScalar(streak * (1.5 - 0.6 * smooth(10, 24, a))).lerp(rim, smooth(21, 26, a)); else o.copy(rim).lerp(white, smooth(25, 29, a)).lerp(pink, 0.5 * smooth(60, 120, a));
    o.toArray(c, i * 3); p.setXYZ(i, x * lift, y * lift, z * lift);
  }
  g.setAttribute('color', new THREE.BufferAttribute(c, 3)); g.scale(0.0130, 0.0138, 0.0128); g.computeVertexNormals(); g.translate(sd.s * 0.0310, 1.6474, 0.0439); attachMesh(FR.C.head, g, st, 'eye');
  attachMesh(FR.C.head, tint(ell(0.0034, 0.0027, 0.0025, V(sd.s * 0.0180, 1.6469, 0.0508), 12), 0xb5655c), st, 'eye');   // the pink flesh in the inner corner
}
new Soft(defStruct({ id: 'diaphragm', base: 'diaphragm', kind: 'muscle', layer: 'muscle', region: 'thorax', side: 'C', info: DIAPHRAGM }), 'R');   // a dome under the lungs, one mesh for both sides

// ─── 2.10 Nerves ──────────────────────────────────────────────────────────
await stage(0.84, 'Laying nerves and vessels');
function nerveStruct(id, base, side) {
  const N = NERVES[base];
  return defStruct({ id, base, kind: 'nerve', layer: 'nerve', region: regionFor(N.region, side), side, info: N });
}
for (const [base, N] of Object.entries(NERVES)) if (SOFT_PARTS.has(base) && !N.central) for (const { k } of SIDES) new Soft(nerveStruct(`${base}.${k}`, base, k), k, base, 'nerve');   // laid between the scanned muscles by tools/bones/nerves.py
function inCanal(id, dx = 0, i = 0) {   // a point in the middle of the canal behind a vertebral body, measured on the scan
  const c = REAL_HEAD[VERT[id] ? 'vert.' + id : id].canal, f = VERT[id] ? VERT[id].pivot : pelvisF; return anchorAt(f, f.localToWorld(V(dx, c[i * 4 + 1], c[i * 4 + 2])));
}
{ // spinal cord + cauda equina, brain
  const st = nerveStruct('spinalCord', 'spinalCord', 'C');
  const anchors = [anchorAt(FR.C.head, AO.clone().add(V(0, 0.05, -0.016)))];
  const order = ['C1', 'C3', 'C4', 'C5', 'C6', 'C7', 'T1', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'T8', 'T9', 'T10', 'T11', 'T12', 'L1'];
  for (const id of order) { anchors.push(inCanal(id)); }
  const sw = new Sweep({ anchors, S: 80, R: 10, profile: t => { const r = 0.0052 * (t > 0.92 ? 1 - (t - 0.92) * 6 : 1) * (t > 0.08 && t < 0.25 ? 1.12 : 1); return [r, r * 0.85]; } });
  addSweepMesh(st, sw, 'nerve', { region: 'thorax' });
  const lumb = ['L1', 'L2', 'L3', 'L4', 'L5'];
  for (const dx of [-0.0025, 0, 0.0025]) {
    const an = lumb.map(id => inCanal(id, dx)); an.push(inCanal('sacrum', dx, 0), inCanal('sacrum', dx, 1));
    addSweepMesh(st, new Sweep({ anchors: an, S: 24, R: 6, profile: () => [0.0016, 0.0016] }), 'nerve', { region: 'core' });
  }
  const br = nerveStruct('brain', 'brain', 'C');
st.brain = br;   // its shape comes with the vessels, 2.11
}

// ─── 2.11 Vessels ─────────────────────────────────────────────────────────
// Course and width measured on the scan (tools/bones/vessels.py). A vessel that crosses a joint bends with it; one that stays on a single bone rides on it.
function rigidGeo(key, side) {   // parts that move with one bone, as one plain shape
  const s = side === 'L' ? -1 : 1, parts = (SOFT_PARTS.get(key) || []).filter(h => ownPart(h, side)).map(softPart); if (!parts.length) return null;
  const nv = parts.reduce((a, h) => a + h.nv, 0), ni = parts.reduce((a, h) => a + h.ni, 0), P = new Float32Array(nv * 3), I = new Uint32Array(ni); let v = 0, t = 0;
  for (const h of parts) { for (let i = 0; i < h.nv * 3; i += 3) { P[v * 3 + i] = h.P[i] * s; P[v * 3 + i + 1] = h.P[i + 1]; P[v * 3 + i + 2] = h.P[i + 2]; } for (let i = 0; i < h.ni; i += 3) { I[t + i] = v + h.I[i]; I[t + i + 1] = v + h.I[i + (s < 0 ? 2 : 1)]; I[t + i + 2] = v + h.I[i + (s < 0 ? 1 : 2)]; } v += h.nv; t += h.ni; }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(P, 3)); g.setIndex(new THREE.BufferAttribute(I, 1)); g.computeVertexNormals(); return g;
}
for (const [base, Vd] of Object.entries(VESSELS)) {
  if (!SOFT_PARTS.has(base)) continue;
  for (const sd of Vd.central ? [{ k: 'C' }] : SIDES) {
    const st = defStruct({ id: Vd.central ? base : `${base}.${sd.k}`, base, kind: Vd.kind, layer: Vd.kind, region: regionFor(Vd.region, sd.k), side: sd.k, info: Vd }), tissue = base === 'heart' ? 'heart' : Vd.colour || Vd.kind;
    for (const side of Vd.central ? ['R', 'L'] : [sd.k]) {
      const parts = SOFT_PARTS.get(base).filter(h => ownPart(h, side)); if (!parts.length) continue;
      if (parts.some(h => h.w || new Set(h.f).size > 1)) new Soft(st, side, base, tissue); else attachMesh(frameOf(parts[0].f[0], side), rigidGeo(base, side), st, tissue);
    }
  }
}
for (const side of ['R', 'L']) {   // brain: folded surface, stem and cerebellum; the white matter shows in a cut
  const st = STRUCT.get('brain');
  for (const [key, tissue] of [['brain', 'brain'], ['cerebellum', 'brain'], ['brainStem', 'white'], ['whiteMatter', 'whiteIn'], ['callosum', 'whiteIn']]) { const g = rigidGeo(key, side); if (g) attachMesh(FR.C.head, g, st, tissue); }
}

// ─── 2.12 Skin envelope (Layer 0) ─────────────────────────────────────────
await stage(0.88, 'Fitting the skin');
const SKIN_ST = defStruct({ id: 'skin', base: 'skin', kind: 'skin', layer: 'skin', region: 'body', side: 'C', info: SKIN });
// One scanned skin (00-skin.js, made by tools/bones/skin.py) that follows the joints: every vertex rides on up to four bones,
// weighted. It is cut into six pieces by body region, so each region can fade by itself; the pieces share their vertices.
// The work happens only while some of the skin can be seen (SKIN_MESH.dirty waits until then).
const SKIN_MESH = { dirty: true, girth: -1 };
new Soft(SKIN_ST, 'R', 'eyebrow', 'brow');
{
  const h = SKIN_HEAD, n = h.nv, bytes = await unpack(SKIN_DATA), d = new Uint16Array(bytes, 0, n * 3), P = new Float32Array(n * 3);
  for (let c = 0; c < 3; c++) for (let i = 0, a = 0; i < n; i++) { a = (a + d[c * n + i]) & 65535; P[i * 3 + c] = h.b[c] + a * h.s; }   // stored as differences
  const at = Math.ceil(n * 6 / 4) * 4, e = new Int32Array(bytes, at, h.ni), I = new Uint32Array(h.ni);
  for (let i = 0, a = 0; i < h.ni; i++) I[i] = a += e[i];
  const frameOf = {}; scene.traverse(o => { if (o.isMesh && o.userData.sid && !o.userData.inner && o.parent !== tissueRoot) frameOf[o.userData.sid] ??= o.parent; });   // the joint frame each bone hangs from
  const end = at + h.ni * 4, whole = new THREE.BufferGeometry();
  whole.setAttribute('position', new THREE.BufferAttribute(P, 3)); whole.setIndex(new THREE.BufferAttribute(I, 1)); whole.computeVertexNormals();
  const pos = new THREE.BufferAttribute(P.slice(), 3).setUsage(THREE.DynamicDrawUsage), nor = new THREE.BufferAttribute(new Float32Array(n * 3), 3).setUsage(THREE.DynamicDrawUsage);
  Object.assign(SKIN_MESH, { whole, scan: P.slice(), out: whole.attributes.normal.array.slice(), pos, nor, box: new THREE.Box3(), ball: new THREE.Sphere(),
    bone: new Uint8Array(bytes, end, n * 4), weight: new Uint8Array(bytes, end + n * 4, n * 4), fat: new Uint8Array(bytes, end + n * 8, n),
    frames: h.bones.map(b => frameOf[b]), undo: h.rest.map(m => new THREE.Matrix4().fromArray(m).invert()), mats: new Float32Array(h.bones.length * 12) });
  const parts = h.parts.map(([name, start, count]) => [name, I.slice(start, start + count)]), trunk = parts.find(p => p[0] === 'trunk')[1];
  // The skin of a leg ends at the fold of the buttock. Its hem, the hip on the same side, closes it when the leg is cut higher up.
  for (const [name, s] of [['llR', -1], ['llL', 1]]) parts.push([name, trunk.filter((_, i) => { const t = i - i % 3; return [0, 1, 2].every(c => P[trunk[t + c] * 3] * s > -1e-4 && P[trunk[t + c] * 3 + 1] < 1); }), true]);
  for (const [name, index, hem] of parts) {
    const g = new THREE.BufferGeometry(); g.setAttribute('position', pos); g.setAttribute('normal', nor); g.setIndex(new THREE.BufferAttribute(index, 1));
    g.boundingBox = SKIN_MESH.box; g.boundingSphere = SKIN_MESH.ball; g.computeBoundingBox = g.computeBoundingSphere = () => {};   // shared, kept by poseSkin()
    const m = new THREE.Mesh(g, matFor(SKIN_ST, 'skin')); m.userData.sid = 'skin'; m.userData.region = name; m.userData.hem = hem; m.matrixAutoUpdate = false;
    if (name === 'trunk') m.userData.regionFn = p => (p.y > 1.2 ? 'thorax' : 'core');
    skinRoot.add(m);
  }
}
// Round the shoulders and hips, blending between bones folds the skin over itself once the limb leaves its rest position.
// There the skin is let go and drawn tight again between the points around it, more the further the limb has turned.
const CREASES = [['humerus.R', 'vert.T12'], ['humerus.L', 'vert.T12'], ['femur.R', 'sacrum'], ['femur.L', 'sacrum']].map(([limb, trunk]) => {
  const K = SKIN_MESH, n = SKIN_HEAD.nv, I = K.whole.index.array, l = SKIN_HEAD.bones.indexOf(limb), t = SKIN_HEAD.bones.indexOf(trunk);
  const near = Array.from({ length: n }, () => new Set()), onLimb = K.frames.map(f => { while (f && f !== K.frames[l]) f = f.parent; return !!f; });
  for (let i = 0; i < I.length; i += 3) for (let c = 0; c < 3; c++) { const a = I[i + c], b = I[i + (c + 1) % 3]; near[a].add(b); near[b].add(a); }
  let free = new Float32Array(n);   // 0 = stays on its bones, 1 = let go: most where the limb and the trunk share a point, less with every step away
  for (let i = 0; i < n; i++) { let a = 0; for (let k = i * 4; k < i * 4 + 4; k++) if (onLimb[K.bone[k]]) a += K.weight[k] / 255; free[i] = Math.min(1, 6 * a * (1 - a)); }
  for (let r = 0; r < 16; r++) free = free.map((f, i) => { for (const j of near[i]) f = Math.max(f, free[j] - 0.06); return f; });
  const top = K.undo[l].clone().invert().elements[13];   // the skin over the joint keeps its shape; only the hollow under it opens and closes
  free = free.map((f, i) => f * (1 - 0.9 * smooth(top - 0.05, top, K.scan[i * 3 + 1])));
  const pts = Array.from(free.keys()).filter(i => free[i] > 0.02), inside = new Set(pts), faces = [];
  for (let i = 0; i < I.length; i += 3) if (inside.has(I[i]) || inside.has(I[i + 1]) || inside.has(I[i + 2])) faces.push(I[i], I[i + 1], I[i + 2]);
  return { l, t, pts, faces, free: pts.map(i => free[i]), near: pts.map(i => [...near[i]]), rest: K.undo[t].clone().multiply(K.undo[l].clone().invert()) };
});
function relaxSkin(p, q) {
  const K = SKIN_MESH, turn = m => new THREE.Quaternion().setFromRotationMatrix(m);
  for (const { l, t, pts, faces, free, near, rest } of CREASES) {
    const angle = turn(rest).angleTo(turn(K.frames[t].matrixWorld.clone().invert().multiply(K.frames[l].matrixWorld))) / DEG, much = smooth(10, 50, angle); if (!much) continue;
    for (let r = 0; r < 60; r++) for (let a = 0; a < pts.length; a++) {
      const N = near[a], w = free[a] * much, i = pts[a] * 3; let x = 0, y = 0, z = 0;
      for (const b of N) { x += p[b * 3]; y += p[b * 3 + 1]; z += p[b * 3 + 2]; }
      p[i] += (x / N.length - p[i]) * w; p[i + 1] += (y / N.length - p[i + 1]) * w; p[i + 2] += (z / N.length - p[i + 2]) * w;
    }
    const sum = new Map(pts.map(i => [i, [0, 0, 0]]));
    for (let f = 0; f < faces.length; f += 3) {
      const [a, b, c] = [faces[f] * 3, faces[f + 1] * 3, faces[f + 2] * 3], ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2], vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
      for (let k = 0; k < 3; k++) { const s = sum.get(faces[f + k]); if (s) { s[0] += uy * vz - uz * vy; s[1] += uz * vx - ux * vz; s[2] += ux * vy - uy * vx; } }
    }
    for (const [i, s] of sum) { const d = Math.hypot(...s) || 1; for (let c = 0; c < 3; c++) q[i * 3 + c] = s[c] / d; }
  }
}
function poseSkin(force = false) {
  const K = SKIN_MESH; if (!K.dirty || !(force || SKIN_ST.mats.some(m => m.visible))) return;
  K.dirty = false;
  const n = SKIN_HEAD.nv, P = K.whole.attributes.position, N = K.whole.attributes.normal, p = P.array, q = N.array, M = K.mats, m = new THREE.Matrix4();
  if (K.girth !== GIRTH.fat) {   // body mass changed: fill out from the scanned build, most at the belly and hips, hardly at the hands and head
    K.girth = GIRTH.fat;
    for (let i = 0; i < n; i++) { const o = GIRTH.fat * K.fat[i] / 255 + (GIRTH.muscle - 1) * 0.03; for (let c = i * 3; c < i * 3 + 3; c++) p[c] = K.scan[c] + K.out[c] * o; }
    K.whole.computeVertexNormals();
  }
  K.frames.forEach((f, b) => { const e = m.multiplyMatrices(f.matrixWorld, K.undo[b]).elements; for (let c = 0; c < 4; c++) for (let r = 0; r < 3; r++) M[b * 12 + c * 3 + r] = e[c * 4 + r]; });
  const op = K.pos.array, on = K.nor.array, B = K.bone, W = K.weight;
  for (let i = 0; i < n; i++) {
    const j = i * 3, x = p[j], y = p[j + 1], z = p[j + 2], u = q[j], v = q[j + 1], s = q[j + 2]; let X = 0, Y = 0, Z = 0, U = 0, R = 0, S = 0;
    for (let k = i * 4; k < i * 4 + 4 && W[k]; k++) {   // each bone carries the point its own way, and the weights mix the results; the heaviest comes first
      const w = W[k] / 255, a = B[k] * 12;
      X += w * (M[a] * x + M[a + 3] * y + M[a + 6] * z + M[a + 9]); U += w * (M[a] * u + M[a + 3] * v + M[a + 6] * s);
      Y += w * (M[a + 1] * x + M[a + 4] * y + M[a + 7] * z + M[a + 10]); R += w * (M[a + 1] * u + M[a + 4] * v + M[a + 7] * s);
      Z += w * (M[a + 2] * x + M[a + 5] * y + M[a + 8] * z + M[a + 11]); S += w * (M[a + 2] * u + M[a + 5] * v + M[a + 8] * s);
    }
    op[j] = X; op[j + 1] = Y; op[j + 2] = Z; on[j] = U; on[j + 1] = R; on[j + 2] = S;
  }
  relaxSkin(op, on);
  K.pos.needsUpdate = K.nor.needsUpdate = true; K.box.setFromArray(op); K.box.getBoundingSphere(K.ball);
}
