
// ═══════════════════════════════════════════════════════════════════════════
//  Module 3 · Pose, biomechanics engine, overlays, navigation, interface.
// ═══════════════════════════════════════════════════════════════════════════
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const FORMATS = [];   // by decimals; making one is slow
const fmt = (v, d = 0) => (v == null || !isFinite(v)) ? '—' : (FORMATS[d] ??= new Intl.NumberFormat('en-GB', { minimumFractionDigits: d, maximumFractionDigits: d })).format(v);
const SEGNAME = { upperArm: 'Upper arm', forearm: 'Forearm', hand: 'Hand', thigh: 'Thigh', leg: 'Leg', foot: 'Foot' };
const KIND_LABEL = { bone: 'Bone', muscle: 'Muscle', nerve: 'Nerve', artery: 'Artery', vein: 'Vein', skin: 'Skin' };
const PLANE_HEX = { Sagittal: '#e5566f', Frontal: '#4a8ad6', Transverse: '#44a282' };
const LAYER_ORDER = { skin: 0, bone: 1, muscle: 2, nerve: 3, artery: 4, vein: 5 };

function structName(st) {
  const n = st.info?.name || st.id;
  return st.side === 'R' ? `${n} (right)` : st.side === 'L' ? `${n} (left)` : n;
}
function kindOf(st) { return st.info?.organ ? 'Organ' : st.base === 'brain' ? 'Organ' : KIND_LABEL[st.kind] || st.kind; }

// ─── 3.1 Pose ─────────────────────────────────────────────────────────────
const POSE = { R: {}, L: {}, C: {} };
const LIMB_JOINTS = ['shoulder', 'elbow', 'forearm', 'wrist', 'hip', 'knee', 'ankle'];
function resetPose() {
  for (const sd of SIDES) for (const j of LIMB_JOINTS) { POSE[sd.k][j] = {}; for (const d of JOINTS[j].dofs) POSE[sd.k][j][d.k] = d.def; }
  for (const j of ['neck', 'trunk']) { POSE.C[j] = {}; for (const d of JOINTS[j].dofs) POSE.C[j][d.k] = d.def; }
}
const _va = V();
function qAx(a, deg) { return new THREE.Quaternion().setFromAxisAngle(_va.set(a[0], a[1], a[2]).normalize(), deg * DEG); }
function setPivot(pv, list) {
  pv.quaternion.copy(pv.userData.base); pv.userData.dofQ = [];
  for (const it of list) { const q = it.q || qAx(it.axis, it.deg); pv.userData.dofQ.push({ k: it.k, axis: it.axis, q }); pv.quaternion.multiply(q); }
}
let POSE_DIRTY = true, MECH_DIRTY = true;
// The view is drawn only while something changes and for a second after, so a still page leaves the computer alone.
let AWAKE = 0;
function wake() { AWAKE = performance.now() + 1000; }
function applyPose() {
  const own = pv => pv.userData.axis.toArray();   // the measured line a hinge turns about
  for (const sd of SIDES) {
    const s = sd.s, F = FR[sd.k], P = POSE[sd.k];
    const A = P.shoulder.abd, Fx = P.shoulder.flex;
    const scapUp = (Math.max(0, A - 30) + Math.max(0, Fx - 60)) / 3;     // scapulohumeral rhythm 2:1 above 30°/60°
    const girdle = new THREE.Quaternion();
    for (const pv of [F.clav, F.scap]) { const q = qAx(pv.userData.axis.clone().normalize().toArray(), scapUp * pv.userData.axis.length()); setPivot(pv, [{ k: 'girdle', q }]); girdle.multiply(q); }
    setPivot(F.hum, [   // the arm's angles count from the trunk, whatever the shoulder blade does under it
      { k: 'girdle', q: girdle.invert() },
      { k: 'abd', axis: [0, 0, s], deg: A - LEAN },
      { k: 'flex', axis: [-1, 0, 0], deg: Fx },
      { k: 'rot', axis: [0, -s, 0], deg: P.shoulder.rot }]);
    setPivot(F.elb, [{ k: 'flex', axis: own(F.elb), deg: P.elbow.flex }]);
    setPivot(F.rad, [{ k: 'sup', axis: own(F.rad), deg: s * (85 - P.forearm.sup) }]);
    setPivot(F.hand, [{ k: 'dev', axis: [0, 0, s], deg: P.wrist.dev }, { k: 'flex', axis: [-1, 0, 0], deg: P.wrist.flex }]);
    const g = P.wrist.grip;
    for (const j of F.grip) setPivot(j.pv, [{ k: 'g', axis: j.axis, deg: Math.min(100, g * j.by) }]);
    setPivot(F.fem, [{ k: 'abd', axis: [0, 0, s], deg: P.hip.abd }, { k: 'flex', axis: [-1, 0, 0], deg: P.hip.flex }, { k: 'rot', axis: [0, -s, 0], deg: P.hip.rot }]);
    setPivot(F.tib, [{ k: 'flex', axis: own(F.tib), deg: P.knee.flex }]);
    setPivot(F.foot, [{ k: 'df', axis: own(F.foot), deg: P.ankle.df }]);
    setPivot(F.foot2, [{ k: 'inv', axis: own(F.foot2), deg: P.ankle.inv }]);
  }
  const nk = POSE.C.neck;
  JOINTS.neck.pivots.forEach(id => setPivot(FR.C[id], [{ k: 'lat', axis: [0, 0, 1], deg: nk.lat / 8 }, { k: 'flex', axis: [1, 0, 0], deg: nk.flex / 8 }, { k: 'rot', axis: [0, -1, 0], deg: nk.rot * (id === 'C1' ? 0.5 : 0.5 / 7) }]));
  const tr = POSE.C.trunk;
  JOINTS.trunk.pivots.forEach(id => setPivot(FR.C[id], [{ k: 'lat', axis: [0, 0, 1], deg: tr.lat / 5 }, { k: 'flex', axis: [1, 0, 0], deg: tr.flex / 5 }, { k: 'rot', axis: [0, -1, 0], deg: tr.rot / 5 }]));
  body.updateMatrixWorld(true); SPIN_AT++; wake();
  POSE_DIRTY = true; MECH_DIRTY = true;
}
function updateSoft(force = false) {
  for (const x of SWEEPS) if (x.update(force)) aoPass.dirty = true;
  for (const x of SOFTS) { x.stale = true; if (force && x.update(true)) aoPass.dirty = true; }
  SKIN_MESH.dirty = true;
}
// Muscles out of sight are not shaped until they are seen or measured (meshBox).
function settleSoft() { for (const x of SOFTS) { const u = x.mesh.material.userData; if ((u.target > 0 || u.cur > 0) && x.settle()) aoPass.dirty = true; } }
function dofAxisWorld(pv, k) {
  const q = pv.parent.getWorldQuaternion(new THREE.Quaternion()).multiply(pv.userData.base);
  for (const d of pv.userData.dofQ) { if (d.k === k) return V(d.axis[0], d.axis[1], d.axis[2]).normalize().applyQuaternion(q); q.multiply(d.q); }
  return null;
}
function dofFrameQuat(pv, k) {   // world orientation of the joint at this DOF = 0 (earlier DOFs applied)
  const q = pv.parent.getWorldQuaternion(new THREE.Quaternion()).multiply(pv.userData.base);
  for (const d of pv.userData.dofQ) { if (d.k === k) return q; q.multiply(d.q); }
  return q;
}

// ─── 3.2 Biomechanics engine ──────────────────────────────────────────────
const MECH = { joint: 'elbow', side: 'R', dof: 'flex', scenario: 'open', effort: 'biceps', mass: 70, height: 178, ext: {}, show: false };   // show: the arrows and the protractor are drawn
for (const j of JOINT_ORDER) MECH.ext[j] = JOINTS[j].ext ? JOINTS[j].ext.def : 0;
let MR = null;   // latest mechanics result
const wpos = (o, out = V()) => o.getWorldPosition(out);
function isDesc(o, pv) { while (o) { if (o === pv) return true; o = o.parent; } return false; }
const FL_PTS = [[1.27, 0], [1.7, 0.5], [2.0, 0.84], [2.64, 1], [2.81, 1], [4.2, 0]];   // human sarcomere (thick 1.65 µm, thin 1.27 µm)
function flCurve(SL) {
  if (SL <= FL_PTS[0][0] || SL >= FL_PTS[FL_PTS.length - 1][0]) return 0;
  for (let i = 0; i < FL_PTS.length - 1; i++) { const [a, fa] = FL_PTS[i], [b, fb] = FL_PTS[i + 1]; if (SL <= b) return fa + (fb - fa) * (SL - a) / (b - a); }
  return 0;
}
function forceLength(sw) {
  const L = sw.currentLength(), Lopt = sw.Lopt || sw.restLength || L, sl = sw.slip || { tp: 0.1, td: 0.1 };
  const fib = Math.max(0.2, 1 - (sl.tp || 0) - (sl.td || 0));
  const lam = clamp(1 + (L - Lopt) / (Lopt * fib), 0.42, 1.62);
  const SL = 2.72 * lam;
  return { lam, SL, f: flCurve(SL), L, Lopt };
}
// Signed moment arm of a muscle about one axis. The parts of a fan-shaped muscle can pull opposite ways (front and back deltoid),
// so only the parts that produce the needed torque count; their share of the muscle scales its force. need = 0 takes the stronger side.
function muscleArm(st, pv, C, ax, k, actsOn, need = 0) {
  const parts = [];
  for (const sw of st.sweeps) {
    const an = sw.anchors; let di = -1, pi = -1;
    for (let i = 0; i < an.length - 1; i++) {
      const d0 = isDesc(an[i], pv), d1 = isDesc(an[i + 1], pv);
      if (d0 !== d1) { di = d0 ? i : i + 1; pi = d0 ? i + 1 : i; break; }
    }
    if (di < 0) continue;
    const ai = actsOn === 'proximal' ? pi : di, oi = actsOn === 'proximal' ? di : pi;
    const P = wpos(an[ai]), Q = wpos(an[oi]), u = Q.clone().sub(P).normalize();
    let m = P.clone().sub(C).cross(u).dot(ax);
    const share = sw.slip?.share ?? 1, ref = actsOn === 'distal' ? sw.wrapRef?.get(`${pv.uuid}|${k}`) : 0;
    // The path is a straight line, but a real tendon wraps over the joint: it never swings behind the axis in deep flexion.
    if (ref) m = Math.sign(ref) * Math.max(m * Math.sign(ref), Math.abs(ref));
    parts.push({ w: share * Math.abs(m), share, P, u, sw, m, ins: wpos(an[actsOn === 'proximal' ? 0 : an.length - 1]) });
  }
  if (!parts.length) return null;
  const pull = s => parts.reduce((a, p) => a + (p.m * s > 0 ? p.w : 0), 0);
  const sgn = need && pull(Math.sign(need)) > 2e-4 ? Math.sign(need) : pull(1) >= pull(-1) ? 1 : -1;
  const used = parts.filter(p => p.m * sgn > 0); if (!used.length) return null;
  const share = used.reduce((a, p) => a + p.share, 0), all = parts.reduce((a, p) => a + p.share, 0);
  const best = used.reduce((a, p) => p.w > a.w ? p : a);
  const f = used.reduce((a, p) => a + p.share * forceLength(p.sw).f, 0) / share;
  return { ...best, m: sgn * pull(sgn) / share, part: share / all, f };
}
// Smallest arm each muscle part keeps, as a fraction (min) of its arm in a pose (at) where the straight path is a fair picture.
// Hinges: half of the mid-range arm. Deltoid: it lies over the round humeral head, so its arm hardly shrinks from the resting one.
const WRAPS = [{ jk: 'elbow', k: 'flex', at: 75, min: 0.5 }, { jk: 'knee', k: 'flex', at: 67, min: 0.5 }, { jk: 'shoulder', k: 'flex', at: 0, min: 0.9, only: 'deltoid' }];
function calibrateWrap() {
  for (const { jk, k, at, min, only } of WRAPS) for (const side of ['R', 'L']) {
    const d = JOINTS[jk].dofs.find(x => x.k === k), keep = POSE[side][jk][d.k];
    POSE[side][jk][d.k] = at; applyPose();
    const pv = frameOf(JOINTS[jk].pivot, side), C = wpos(pv), ax = dofAxisWorld(pv, d.k);
    for (const st of STRUCT.values()) if (st.kind === 'muscle' && st.side === side && (!only || st.base === only)) for (const sw of st.sweeps) {
      const arm = muscleArm({ sweeps: [sw] }, pv, C, ax, d.k, 'distal');
      if (arm) (sw.wrapRef ??= new Map()).set(`${pv.uuid}|${k}`, arm.m * min);
    }
    POSE[side][jk][d.k] = keep;
  }
  applyPose();
}
function mechPivot(J, side, dof) { return frameOf(dof.pivot || J.pivot, side); }
function computeMech() {
  const J = JOINTS[MECH.joint], central = !!J.central, side = central ? 'C' : MECH.side, s = side === 'R' ? -1 : 1;
  const closed = J.closed && MECH.scenario === J.closed.key ? J.closed : null;
  const dof = J.dofs.find(d => d.k === (closed ? closed.dof : MECH.dof)) || J.dofs[0];
  const R = { J, side, dof, closed };
  if (dof.axis === 'grip') { R.none = 'Finger flexion is modelled for anatomy and range of motion only.'; return R; }
  const pv = mechPivot(J, side, dof), C = wpos(pv), ax = dofAxisWorld(pv, dof.k);
  if (!ax) { R.none = 'No axis.'; return R; }
  if (dof.axis === 'pron') ax.multiplyScalar(-s);
  Object.assign(R, { pv, C, ax });
  const W = MECH.mass * G, loads = [], ext = MECH.ext[MECH.joint] || 0, other = side === 'R' ? 'L' : 'R';
  const seg = (label, a, frac, group = 'body') => loads.push({ label, P: wpos(a), F: V(0, -frac * W, 0), kind: group, mass: frac * MECH.mass });
  for (const k of (closed ? closed.loads : J.loads)) {
    if (SEGNAME[k]) seg(SEGNAME[k], COM[side][k], SEGMENT_MASS[k]);
    else if (k === 'extHand' && ext > 0) loads.push({ label: `${J.ext.label} (${fmt(ext, ext % 1 ? 1 : 0)} kg)`, P: wpos(COM[side].grip), F: V(0, -ext * G, 0), kind: 'ext', mass: ext });
    else if (k === 'extAnkle' && ext > 0) loads.push({ label: `Ankle weight (${fmt(ext)} kg)`, P: wpos(COM[side].ankleW), F: V(0, -ext * G, 0), kind: 'ext', mass: ext });
    else if (k === 'head') seg('Head', COM.C.head, SEGMENT_MASS.head);
    else if (k === 'HAT') {
      seg('Head & neck', COM.C.headNeck, SEGMENT_MASS.headNeck); seg('Thorax & abdomen', COM.C.trunkUpper, SEGMENT_MASS.trunkUpper);
      for (const sk of ['R', 'L']) for (const sg of ['upperArm', 'forearm', 'hand']) seg(`${sideName(sk)} ${SEGNAME[sg].toLowerCase()}`, COM[sk][sg], SEGMENT_MASS[sg]);
    }
    else if (k === 'extBox' && ext > 0) for (const sk of ['R', 'L']) loads.push({ label: `Box, ${sideName(sk).toLowerCase()} hand (${fmt(ext / 2, 1)} kg)`, P: wpos(COM[sk].grip), F: V(0, -ext / 2 * G, 0), kind: 'ext', mass: ext / 2 });
    else if (k === 'pelvisSeg') seg('Pelvis', COM.C.pelvisSeg, SEGMENT_MASS.pelvisSeg);
    else if (k === 'otherLeg') for (const sg of ['thigh', 'leg', 'foot']) seg(`${sideName(other)} ${SEGNAME[sg].toLowerCase()}`, COM[other][sg], SEGMENT_MASS[sg]);
    else if (k === 'GRF') loads.push({ label: 'Ground reaction under the ball of the foot', P: wpos(COM[side].mtHeads), F: V(0, W, 0), kind: 'grf', mass: MECH.mass });
  }
  let tau = 0; const Fsum = V(), Pw = V(); let Fmag = 0;
  for (const L of loads) { L.tau = L.P.clone().sub(C).cross(L.F).dot(ax); tau += L.tau; Fsum.add(L.F); const f = L.F.length(); Pw.addScaledVector(L.P, f); Fmag += f; }
  R.loads = loads; R.tau = tau; R.Fsum = Fsum; R.loadPt = Fmag > 0 ? Pw.multiplyScalar(1 / Fmag) : null;
  // grouped loads (for display): resultant of each kind
  R.groups = ['body', 'ext', 'grf'].map(kind => {
    const ls = loads.filter(l => l.kind === kind); if (!ls.length) return null;
    const F = V(), P = V(); let fm = 0, t = 0, m = 0;
    for (const l of ls) { F.add(l.F); const f = l.F.length(); P.addScaledVector(l.P, f); fm += f; t += l.tau; m += l.mass; }
    P.multiplyScalar(1 / fm);
    const rp = P.clone().sub(C).projectOnPlane(ax), Fp = F.clone().projectOnPlane(ax);
    const th = rp.lengthSq() > 1e-10 && Fp.lengthSq() > 1e-10 ? rp.angleTo(Fp) : 0;
    const label = kind === 'body' ? (ls.length === 1 ? ls[0].label : ls.length > 4 ? 'Body above the joint' : ls.map(l => l.label).join(' + ')) : kind === 'ext' ? (ls.length > 1 ? `Box (${fmt(m, 1)} kg)` : ls[0].label) : ls[0].label;
    return { kind, label, F, P, tau: t, r: rp.length(), Fp: Fp.length(), th, n: ls.length, mass: m };
  }).filter(Boolean);
  // muscles crossing the joint
  const actsOn = closed?.actsOn || 'distal', rows = [], need = -tau;
  for (const st of STRUCT.values()) {
    if (st.kind !== 'muscle' || !st.info.fmax) continue;
    if (!central && st.side !== side) continue;
    const arm = muscleArm(st, pv, C, ax, dof.k, actsOn, Math.abs(need) > 0.02 ? need : 0);
    if (!arm || Math.abs(arm.m) < 2e-4) continue;
    rows.push({ st, ...arm, fmax: st.info.fmax * arm.part, fl: { ...forceLength(arm.sw), f: arm.f }, cosP: Math.cos((st.info.pennation?.deg || 0) * DEG) });
  }
  const feas = r => Math.abs(need) > 0.02 && Math.sign(r.m) === Math.sign(need);
  let effBase = MECH.effort || closed?.effort;
  if (!effBase || effBase === 'auto' || !rows.some(r => r.st.base === effBase)) {
    const pick = rows.filter(feas).sort((a, b) => b.fmax * Math.abs(b.m) - a.fmax * Math.abs(a.m))[0] || rows.sort((a, b) => b.fmax * Math.abs(b.m) - a.fmax * Math.abs(a.m))[0];
    effBase = pick ? pick.st.base : null; R.auto = true;
  }
  R.effBase = effBase;
  const effRows = rows.filter(r => r.st.base === effBase);
  const bilateral = !!J.bilateral && dof.k === 'flex' && effRows.length > 1;
  R.bilateral = bilateral;
  let F = null, ok = false;
  if (effRows.length) {
    if (bilateral) { const m = effRows.reduce((a, r) => a + r.m, 0); R.mEff = m; ok = Math.abs(need) > 0.02 && Math.sign(m) === Math.sign(need); if (ok) F = need / m; R.effRows = effRows; }
    else { const r = effRows.filter(feas).sort((a, b) => Math.abs(b.m) - Math.abs(a.m))[0] || effRows[0]; R.mEff = r.m; ok = feas(r); if (ok) F = need / r.m; R.effRows = [r]; }
  } else R.effRows = [];
  R.F = F; R.ok = ok; R.need = need;
  const den = rows.filter(feas).reduce((a, r) => a + r.m * r.m * r.fmax * r.fmax, 0);
  for (const r of rows) {
    r.shared = feas(r) && den > 0 ? need * r.m * r.fmax * r.fmax / den : 0;
    r.role = (actsOn === 'proximal' ? -r.m : r.m) > 0 ? dof.pos : dof.neg;
    r.cap = r.fmax * r.cosP * Math.max(r.fl.f, 0.02);
  }
  R.rows = rows.sort((a, b) => Math.abs(b.shared) - Math.abs(a.shared) || Math.abs(b.m) - Math.abs(a.m));
  const pr = R.effRows[0];
  R.cap = pr ? pr.cap : 0; R.pct = ok && R.cap > 0 ? F / R.cap : null;
  if (ok) { const Fm = V(); for (const r of R.effRows) Fm.addScaledVector(r.u, F); R.JRF = Fsum.clone().add(Fm).length(); }
  // lever class, from the positions of fulcrum, effort and load projected into the plane of motion
  const fulc = closed?.fulcrum === 'mtHeads' ? wpos(COM[side].mtHeads) : C.clone();
  const loadPt = closed?.fulcrum === 'mtHeads' ? C.clone() : R.loadPt;
  if (pr && J.central && !ok) R.noLever = `${pr.st.info.name} is relaxed in this pose, so it has no lever to draw.`;
  else if (pr && loadPt) {
    // lever arms measured at right angles to the load (horizontal for gravity), as in the textbook picture;
    // when the load hangs in line with the joint, fall back to positions along the bone
    const effPt = J.central ? pr.P : pr.ins;
    const loadDir = closed?.fulcrum === 'mtHeads' || Fsum.lengthSq() < 1e-9 ? V(0, -1, 0) : Fsum.clone().normalize();
    let b = ax.clone().cross(loadDir), l = 0, e = 0, along = false;
    if (b.lengthSq() > 1e-6) { b.normalize(); l = loadPt.clone().sub(fulc).dot(b); if (l < 0) { b.negate(); l = -l; } e = effPt.clone().sub(fulc).dot(b); }
    if (J.central && ok) {   // head and trunk: gravity and the muscle both pull down, so to balance they sit on opposite sides
      l = Math.abs(tau) / Math.max(Fsum.length(), 1e-6); e = -Math.abs(R.mEff) / (bilateral ? effRows.length : 1);
    } else if (l < 0.01 || (!closed && !J.central && MECH.joint !== 'ankle')) {   // limbs: positions along the bone, the same in every pose
      const proj = p => p.clone().sub(ax.clone().multiplyScalar(p.clone().sub(fulc).dot(ax)));
      b = proj(loadPt).sub(fulc); l = b.length(); if (l < 1e-4) b = proj(effPt).sub(fulc); b.normalize();
      e = proj(effPt).sub(fulc).dot(b); along = true;
    }
    R.lever = { e, l, cls: e < 0 ? 1 : e > l ? 2 : 3, fulc, along };
  }
  R.loadArm = Math.abs(tau) / Math.max(Fsum.length(), 1e-6);
  return R;
}

// L_opt: the mid-range length of each muscle over its primary joint's range of motion
function calibrateLopt() {
  const saved = JSON.parse(JSON.stringify(POSE));
  const groups = new Map();
  for (const st of STRUCT.values()) {
    if (st.kind !== 'muscle' || !st.info.primary) continue;
    const p = st.info.primary, side = JOINTS[p.joint].central ? 'C' : st.side, key = `${p.joint}|${p.dof}|${side}`;
    if (!groups.has(key)) groups.set(key, { p, side, sweeps: [] });
    groups.get(key).sweeps.push(...st.sweeps);
  }
  for (const g of groups.values()) {
    const d = JOINTS[g.p.joint].dofs.find(x => x.k === g.p.dof);
    const mm = g.sweeps.map(() => [Infinity, -Infinity]);
    for (let i = 0; i <= 10; i++) {
      POSE[g.side][g.p.joint][g.p.dof] = d.min + (d.max - d.min) * i / 10;
      applyPose();
      g.sweeps.forEach((sw, k) => { const L = sw.currentLength(); mm[k][0] = Math.min(mm[k][0], L); mm[k][1] = Math.max(mm[k][1], L); });
    }
    g.sweeps.forEach((sw, k) => { sw.Lopt = (mm[k][0] + mm[k][1]) / 2; });
    Object.assign(POSE[g.side][g.p.joint], saved[g.side][g.p.joint]);
  }
  for (const k of Object.keys(saved)) for (const j of Object.keys(saved[k])) Object.assign(POSE[k][j], saved[k][j]);
  applyPose();
  calibrateWrap();
}

// ─── 3.3 Overlays: force vectors, moment arms, ROM protractor, planes ─────
const overlays = new THREE.Group();   // vectors, ruler, planes, section frame: a scene of their own, drawn last
const overlay = new THREE.Group(); overlays.add(overlay);
const ovMat = (color, opacity = 1) => new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthTest: false, depthWrite: false, side: THREE.DoubleSide });
const ovLine = (color, opacity = 1, dashed = false) => dashed
  ? new THREE.LineDashedMaterial({ color, transparent: true, opacity, depthTest: false, dashSize: 0.006, gapSize: 0.005 })
  : new THREE.LineBasicMaterial({ color, transparent: true, opacity, depthTest: false });
function label(cls, parent = overlay) {
  const el = document.createElement('div'); el.className = 'lbl3d ' + cls;
  const o = new CSS2DObject(el); o.center.set(0, 0.5); parent.add(o); return o;
}
class Arrow {
  constructor(color) {
    this.g = new THREE.Group(); this.g.renderOrder = 1000;
    this.shaft = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 1, 10).translate(0, 0.5, 0), ovMat(color));
    this.head = new THREE.Mesh(new THREE.ConeGeometry(1, 1, 16).translate(0, 0.5, 0), ovMat(color));
    this.shaft.renderOrder = this.head.renderOrder = 1000;
    this.g.add(this.shaft, this.head); overlay.add(this.g);
  }
  set(o, dir, len, w = 0.0032) {
    const hl = Math.min(len * 0.4, 0.028), hr = w * 3;
    this.g.position.copy(o); this.g.quaternion.setFromUnitVectors(V(0, 1, 0), dir.clone().normalize());
    this.shaft.scale.set(w, Math.max(len - hl, 0.001), w); this.head.position.y = Math.max(len - hl, 0); this.head.scale.set(hr, hl, hr);
    this.g.visible = true;
  }
}
const OV = {
  effort: new Arrow(0xff7a3d), effort2: new Arrow(0xff7a3d), loads: [new Arrow(0x5aa9ff), new Arrow(0x5aa9ff), new Arrow(0x5aa9ff)],
  fulcrum: new THREE.Mesh(new THREE.OctahedronGeometry(0.009), ovMat(0xf2f2f3)),
  armE: new THREE.Line(new THREE.BufferGeometry().setFromPoints([V(), V()]), ovLine(0xff7a3d, 0.95, true)),
  armL: new THREE.Line(new THREE.BufferGeometry().setFromPoints([V(), V()]), ovLine(0x5aa9ff, 0.95, true)),
  rvec: new THREE.Line(new THREE.BufferGeometry().setFromPoints([V(), V()]), ovLine(0xffffff, 0.5)),
  romFan: new THREE.Mesh(new THREE.BufferGeometry(), ovMat(0xffffff, 0.08)),
  romArc: new THREE.Line(new THREE.BufferGeometry(), ovLine(0xffffff, 0.95)),
  romEdge: new THREE.Line(new THREE.BufferGeometry(), ovLine(0xffffff, 0.35)),
  romNeedle: new THREE.Line(new THREE.BufferGeometry().setFromPoints([V(), V()]), ovLine(0xffffff, 0.9)),
  jplane: new THREE.Mesh(new THREE.CircleGeometry(1, 48), ovMat(0xffffff, 0.06)),
};
OV.fulcrum.renderOrder = 1001;
for (const k of ['fulcrum', 'armE', 'armL', 'rvec', 'romFan', 'romArc', 'romEdge', 'romNeedle', 'jplane']) { OV[k].renderOrder = 999; overlay.add(OV[k]); }
const LBL = { effort: label('effort'), loads: [label('load'), label('load'), label('load')], fulcrum: label('fulcrum'), rom: label('rom'), jplane: label('plane'), sel: label('sel') };
LBL.sel.center.set(0.5, 1);
const ROM_R = { shoulder: 0.11, elbow: 0.09, forearm: 0.05, wrist: 0.055, hip: 0.13, knee: 0.11, ankle: 0.075, neck: 0.085, trunk: 0.17 };
const forceLen = F => clamp(0.055 * Math.sqrt(Math.abs(F) / 50), 0.025, 0.42);   // arrow length ∝ √force
function setLine(line, pts) { line.geometry.setFromPoints(pts); if (line.material.isLineDashedMaterial) line.computeLineDistances(); }
function hideOverlay() {
  overlay.children.forEach(o => { if (!o.isCSS2DObject) o.visible = false; });
  for (const k of ['effort', 'fulcrum', 'rom', 'jplane']) LBL[k].visible = false;
  LBL.loads.forEach(l => (l.visible = false));
}
function updateOverlays() {
  hideOverlay();
  const R = MR;
  if (!R || R.none || !R.C || NAV.level === 0 || NAV.level === 3) return;
  const { C, ax, J, dof } = R;
  const showVec = OPTS.vectors && MECH.show, showRom = OPTS.rom && MECH.show;
  const measures = OPTS.numbers, terms = measures || LESSON.on;   // a lesson speaks of fulcrum, effort and load; otherwise everyday words tell what weighs how much, and how hard the muscle pulls
  const arm = m => measures ? ` · r⊥ ${fmt(Math.abs(m) * 100, 1)} cm` : '';
  const weight = g => g.kind === 'grf' ? `Ground ${fmt(g.F.length())} N` : `${g.kind === 'ext' ? J.ext.label.replace(/ in .*/, '') : 'Own weight'} ${fmt(g.mass, 1)} kg`;
  if (showVec) {
    OV.fulcrum.position.copy(R.lever?.fulc || C); OV.fulcrum.visible = true;
    LBL.fulcrum.position.copy(R.lever?.fulc || C).add(V(0.014, 0.0, 0)); LBL.fulcrum.visible = terms;
    LBL.fulcrum.element.textContent = 'Fulcrum' + (measures ? ` · ${R.closed?.fulcrum === 'mtHeads' ? 'ball of foot' : J.name.toLowerCase()}` : '');
    R.groups.forEach((g, i) => {
      if (i > 2) return;
      const dir = g.F.clone().normalize(), len = forceLen(g.F.length());
      const o = g.kind === 'grf' ? g.P.clone() : g.P.clone().addScaledVector(dir, -len);
      OV.loads[i].set(o, dir, len, 0.0028);
      LBL.loads[i].position.copy(o).add(V(0.012, 0, 0)); LBL.loads[i].visible = true;
      LBL.loads[i].element.textContent = terms ? `Load ${fmt(g.F.length())} N${arm(g.tau / g.F.length())}` : weight(g);
    });
    // load moment arm (largest torque group)
    const gMain = R.groups.slice().sort((a, b) => Math.abs(b.tau) - Math.abs(a.tau))[0];
    if (gMain && terms) {
      const d = gMain.F.clone().normalize(), foot = gMain.P.clone().addScaledVector(d, C.clone().sub(gMain.P).dot(d));
      setLine(OV.armL, [C, foot]); OV.armL.visible = true;
    }
    if (R.effRows?.length) {
      const F = R.ok ? Math.abs(R.F) : null, tip = r => r.P.clone().addScaledVector(r.u, forceLen(F ?? r.fmax * 0.05));
      R.effRows.slice(0, 2).forEach((r, i) => (i ? OV.effort2 : OV.effort).set(r.P, r.u, forceLen(F ?? r.fmax * 0.05), 0.0034));
      LBL.effort.position.copy(tip(R.effRows[0])).add(V(0.01, 0.006, 0)); LBL.effort.visible = true;
      LBL.effort.element.textContent = R.ok ? `${terms ? 'Effort' : 'Pull'} ${fmt(F)} N${arm(R.mEff / (R.bilateral ? R.effRows.length : 1))}` : 'Relaxed';
      const r = R.effRows[0], foot = r.P.clone().addScaledVector(r.u, C.clone().sub(r.P).dot(r.u));
      setLine(OV.armE, [C, foot]); setLine(OV.rvec, [C, r.P]); OV.armE.visible = OV.rvec.visible = terms;
    }
  }
  if (showRom) {
    const pv = R.pv, s = R.side === 'R' ? -1 : 1, rr = ROM_R[MECH.joint] || 0.09;
    const vals = POSE[R.side][MECH.joint];
    let cur = vals[dof.k];
    const limb = dof.k === 'flex' && { shoulder: ['GH', 'E'], elbow: ['E', 'W'], hip: ['H', 'K'], knee: ['K', 'A'] }[MECH.joint];   // bending counts from the limb's own line at rest
    const refLocal = limb ? POINTS[R.side][limb[1]].clone().sub(POINTS[R.side][limb[0]]) : dof.k === 'rot' ? V(0, 0, 1) : MECH.joint === 'ankle' && dof.k === 'df' ? V(0, 0, 1) : dof.k === 'sup' ? V(s, 0, 0) : (J.central ? V(0, 1, 0) : V(0, -1, 0));
    let ref0 = refLocal.clone().applyQuaternion(dofFrameQuat(pv, dof.k));
    if (dof.k === 'sup') ref0.applyAxisAngle(ax, 0);   // the reference already sits at the built supinated pose
    ref0.projectOnPlane(ax).normalize();
    const base = dof.k === 'sup' ? 85 : 0;
    const at = a => ref0.clone().applyAxisAngle(ax, (a - base) * DEG).multiplyScalar(rr).add(C);
    const fan = [], N = 48;
    for (let i = 0; i <= N; i++) { const a = dof.min + (dof.max - dof.min) * i / N; fan.push(C.clone(), at(a), at(dof.min + (dof.max - dof.min) * (i + 1) / N)); }
    fan.length -= 3;
    OV.romFan.geometry.dispose(); OV.romFan.geometry = new THREE.BufferGeometry().setFromPoints(fan); OV.romFan.visible = true;
    const edge = []; for (let i = 0; i <= N; i++) edge.push(at(dof.min + (dof.max - dof.min) * i / N));
    setLine(OV.romEdge, edge); OV.romEdge.visible = true;
    const arc = [], n2 = 32; for (let i = 0; i <= n2; i++) arc.push(at(0 + (cur - 0) * i / n2).sub(C).multiplyScalar(1.08).add(C));
    setLine(OV.romArc, arc); OV.romArc.visible = true;
    setLine(OV.romNeedle, [C, at(cur)]); OV.romNeedle.visible = true;
    LBL.rom.position.copy(at(cur).sub(C).multiplyScalar(1.25).add(C)); LBL.rom.visible = true;
    LBL.rom.element.textContent = `${measures ? (cur >= 0 ? dof.pos : dof.neg) + ' ' : ''}${fmt(Math.abs(cur))}°`;
    const col = PLANE_HEX[dof.plane] || '#ffffff';
    OV.jplane.material.color.set(col); OV.jplane.position.copy(C); OV.jplane.quaternion.setFromUnitVectors(V(0, 0, 1), ax); OV.jplane.scale.setScalar(rr * 1.45); OV.jplane.visible = LBL.jplane.visible = measures;
    LBL.jplane.position.copy(C).add(ref0.clone().applyAxisAngle(ax, -Math.PI / 2).multiplyScalar(rr * 1.5));
    LBL.jplane.element.textContent = `${dof.plane} plane`;
  }
}

// body planes (anatomical position reference)
const planesGroup = new THREE.Group(); planesGroup.visible = false; overlays.add(planesGroup);
{
  const mk = (w, h, col, pos, rot, name, lpos) => {
    const g = new THREE.Mesh(new THREE.PlaneGeometry(w, h), ovMat(col, 0.07)); g.position.copy(pos); g.rotation.set(...rot); g.renderOrder = 998;
    const e = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.PlaneGeometry(w, h)), ovLine(col, 0.55)); e.position.copy(pos); e.rotation.set(...rot); e.renderOrder = 998;
    planesGroup.add(g, e);
    const l = label('plane', planesGroup); l.position.copy(lpos); l.element.textContent = name; l.element.style.color = '#' + new THREE.Color(col).getHexString();
  };
  mk(0.62, 1.86, 0xe5566f, V(0, 0.93, 0), [0, Math.PI / 2, 0], 'Sagittal plane', V(0, 1.88, 0.2));
  mk(0.9, 1.86, 0x4a8ad6, V(0, 0.93, 0), [0, 0, 0], 'Frontal plane', V(0.36, 1.82, 0));
  mk(0.9, 0.62, 0x44a282, V(0, 1.02, 0), [-Math.PI / 2, 0, 0], 'Transverse plane', V(0.42, 1.02, 0.3));
}
// height ruler
const rulerGroup = new THREE.Group(); overlays.add(rulerGroup);
function buildRuler(top) {
  rulerGroup.clear();
  const x = -0.46, pts = [V(x, 0, 0), V(x, top, 0)];
  for (let y = 0; y <= top + 1e-6; y += 0.1) pts.push(V(x, y, 0), V(x + (Math.round(y * 10) % 5 === 0 ? 0.03 : 0.015), y, 0));
  pts.push(V(x, top, 0), V(x + 0.04, top, 0));
  const g = new THREE.BufferGeometry().setFromPoints(pts);
  const idx = [0, 1]; for (let i = 2; i < pts.length; i += 2) idx.push(i, i + 1); g.setIndex(idx);
  rulerGroup.add(new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: 0x55575c })));
  for (const y of [0, 0.5, 1.0, 1.5]) { const l = label('ruler', rulerGroup); l.position.set(x + 0.035, y, 0); l.element.textContent = `${fmt(y * 100)} cm`; }
  const lt = label('ruler', rulerGroup); lt.position.set(x + 0.045, top, 0); lt.element.textContent = `${fmt(top * 100)} cm`; lt.element.style.color = '#bdbdc0';
}
// section plane outline
const sectionViz = new THREE.Group(); sectionViz.visible = false; overlays.add(sectionViz);
{
  const sq = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.PlaneGeometry(1, 1)), ovLine(0xffffff, 0.6));
  const fill = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), ovMat(0xffffff, 0.03));
  sq.renderOrder = fill.renderOrder = 998; sectionViz.add(sq, fill);
}

// ─── 3.4 Navigation state: level 0 body · 1 region · 2 structure · 3 section
const NAV = { level: 0, region: null, sel: null, adj: new Set(), hoverSid: null, hoverRegion: null, section: null, sliceList: [] };
const LAYER_ON = { skin: true, bone: true, muscle: true, nerve: true, artery: true, vein: true };
let SKIN_OPACITY = 0.18;
const OPTS = { vectors: true, rom: true, planes: false, ruler: false, wire: false, numbers: false };
let DRAWER_TAB = 'anat';
const PICKABLES = [];
const _box2 = new THREE.Box3();
function meshBox(m, out = new THREE.Box3()) {
  m.userData.soft?.settle(); const g = m.geometry; if (!g.boundingBox) g.computeBoundingBox();
  return out.copy(g.boundingBox).applyMatrix4(m.matrixWorld);
}
function structBox(st) { const b = new THREE.Box3(); for (const m of st.meshes) if (!m.userData.inner) b.union(meshBox(m, _box2)); return b; }
function regionMatch(mesh, st, region) {
  if (!region) return false;
  if (mesh.userData.regionFn) return region === 'thorax' || region === 'core';
  return (mesh.userData.region || st.region) === region;
}
function regionBox(region) {
  const b = new THREE.Box3();
  for (const st of STRUCT.values()) { if (st.kind === 'skin') continue; for (const m of st.meshes) if (!m.userData.inner && regionMatch(m, st, region)) b.union(meshBox(m, _box2)); }
  return b;
}
function bodyBox() { poseSkin(true); const b = new THREE.Box3(); for (const m of SKIN_ST.meshes) b.union(meshBox(m, _box2)); return b; }
function computeAdj(st) {
  const set = new Set(), b = structBox(st).expandByScalar(0.01);
  for (const o of STRUCT.values()) {
    if (o === st || o.kind === 'skin') continue;
    if (o.meshes.some(m => !m.userData.inner && meshBox(m, _box2).intersectsBox(b))) set.add(o.id);
  }
  if (st.info?.nerve) { const n = STRUCT.get(`${st.info.nerve}.${st.side}`) || STRUCT.get(st.info.nerve); if (n) set.add(n.id); }
  return set;
}
function targetFor(st, mesh) {
  if (!LAYER_ON[st.layer] && !st.also?.some(l => LAYER_ON[l])) return { o: 0 };   // the eyes show with more than one layer
  if (st.info?.cover && NAV.level < 3 && st.id !== NAV.sel) return { o: 0 };
  if (mesh.userData.hem && NAV.level < 3) return { o: 0 };
  const L = NAV.level, base = st.kind === 'skin' ? SKIN_OPACITY : 1, inReg = regionMatch(mesh, st, NAV.region);
  const solid = base > 0.12;   // a fainter skin lets clicks through
  if (L === 0) return { o: base, pick: solid };
  if (L === 1) return { o: inReg ? base : (st.kind === 'skin' ? 0 : 0.05), pick: inReg && solid };
  if (L === 2) {
    if (st.id === NAV.sel) return { o: st.kind === 'skin' ? Math.max(0.85, base) : 1, pick: true, sel: true };
    if (NAV.adj.has(st.id)) return { o: OPTS.wire ? 0.3 : clamp(5 / NAV.adj.size, 0.06, 0.2), wire: OPTS.wire, pick: true };   // many neighbours: each fainter, or they add up to a veil
    return { o: inReg ? Math.min(base, 0.04) : 0, pick: false };
  }
  if (st.id === NAV.sel) return { o: 1, pick: true, sel: true };
  const near = inReg || NAV.adj.has(st.id);
  return { o: near ? 1 : 0, pick: near };
}
function applyVisibility() {
  aoPass.dirty = true;
  for (const st of STRUCT.values()) {
    if (NAV.level === 3) insideBone(st);
    for (const m of st.meshes) {
      const t = targetFor(st, m), ud = m.material.userData;
      ud.target = t.o; ud.pick = !!t.pick; ud.sel = !!t.sel; ud.wire = !!t.wire;
    }
    for (const m of st.innerMeshes) m.visible = NAV.level === 3 && LAYER_ON[st.layer];
  }
  CAP_ON.value = NAV.level === 3 ? 1 : 0; FACES_DIRTY = NAV.level === 3;
  rulerGroup.visible = OPTS.ruler && NAV.level === 0;
  planesGroup.visible = OPTS.planes;
  wake();
}
function frameBox(box, dir, fov = 30, dur = 1.15, pad = 1.12) {
  if (box.isEmpty()) return;
  const d = (dir ? V(...dir) : camera.position.clone().sub(controls.target)).normalize(), c = box.getCenter(V()), half = box.getSize(V()).multiplyScalar(pad / 2);
  const right = V(0, 1, 0).cross(d).normalize(), up = d.clone().cross(right), wide = viewShape(), tan = Math.tan(fov * DEG / 2); let dist = 0;
  for (let i = 0; i < 8; i++) {   // far enough for every corner, across and upwards: a tall body fills a tall screen
    const p = half.clone().multiply(V(i & 1 ? 1 : -1, i & 2 ? 1 : -1, i & 4 ? 1 : -1));
    dist = Math.max(dist, p.dot(d) + Math.max(Math.abs(p.dot(right)) / wide, Math.abs(p.dot(up))) / tan);
  }
  tweenCamera(c.clone().addScaledVector(d, dist), c, fov, dur);
}
// The camera flies on an arc about what it looks at, so it never passes through the body.
const FLIGHT = { t: 1 };
controls.addEventListener('start', () => gsap.killTweensOf(FLIGHT));   // a hand on the model takes over
function tweenCamera(pos, target, fov = camera.fov, dur = 1.1) {
  if (CALM.matches) dur = 0.01;
  const from = { target: controls.target.clone(), fov: camera.fov, ...new THREE.Spherical().setFromVector3(camera.position.clone().sub(controls.target)) };
  const to = new THREE.Spherical().setFromVector3(pos.clone().sub(target)), mix = THREE.MathUtils.lerp;
  const turn = THREE.MathUtils.euclideanModulo(to.theta - from.theta + Math.PI, 2 * Math.PI) - Math.PI;   // the short way round
  to.makeSafe(); target = target.clone(); Object.assign(GLIDE, { zoom: 0, theta: 0, phi: 0 });
  gsap.killTweensOf(FLIGHT); FLIGHT.t = 0;
  gsap.to(FLIGHT, { t: 1, duration: dur, ease: 'power3.inOut', onUpdate: () => {
    const t = FLIGHT.t; controls.target.lerpVectors(from.target, target, t);
    camera.position.setFromSphericalCoords(from.radius * (to.radius / from.radius) ** t, mix(from.phi, to.phi, t), from.theta + turn * t).add(controls.target);
    camera.fov = mix(from.fov, fov, t); camera.updateProjectionMatrix();
  } });
}
const BODY_VIEW = [0.27, 0.1, 1];
function frameLevel() {   // the whole body, the region or the part; a cut has a view of its own
  if (NAV.level === 0) frameBox(bodyBox(), BODY_VIEW);
  else if (NAV.level === 1) frameBox(regionBox(NAV.region), REGIONS[NAV.region].view, 28);
  else if (NAV.level === 2) { const b = structBox(STRUCT.get(NAV.sel)); frameBox(b.getSize(V()).length() < 0.06 ? b.expandByScalar(0.04) : b, null, 26, 1, 1.25); }
}
const endDemo = () => gsap.getById('demo')?.totalProgress(1);   // the limb showJoint() moves comes to rest before anything is measured
function goBody(frame = true) {
  endDemo();
  exitSection(); NAV.level = 0; NAV.region = null; NAV.sel = null; NAV.adj = new Set();
  setDrawer(false); applyVisibility(); renderAll(); if (frame) frameLevel();
}
function focusRegion(r, frame = true) {
  endDemo();
  exitSection(); NAV.level = 1; NAV.region = r; NAV.sel = null; NAV.adj = new Set();
  setDrawer(false); applyVisibility(); renderAll(); if (frame) frameLevel();
}
const BONE_JOINT = { humerus: 'shoulder', scapula: 'shoulder', clavicle: 'shoulder', ulna: 'elbow', radius: 'forearm', carpal: 'wrist', metacarpal: 'wrist', phalanx: 'wrist', femur: 'hip', hipBone: 'hip', patella: 'knee', tibia: 'knee', fibula: 'knee', talus: 'ankle', calcaneus: 'ankle', tarsal: 'ankle', metatarsal: 'ankle', toe: 'ankle', skull: 'neck', sacrum: 'trunk', coccyx: 'trunk' };
const REGION_JOINT = { head: 'neck', thorax: 'trunk', core: 'trunk', ulR: 'shoulder', ulL: 'shoulder', llR: 'hip', llL: 'hip' };
function mainMove(st) {   // the joint, and the movement in it, that shows a part at work: { joint, dof }, or null for what moves no joint
  if (st.kind === 'muscle') return st.info.primary || st.info.moves || null;
  const joint = st.kind === 'bone' && (st.base === 'vertebra' ? REGION_JOINT[st.region] : BONE_JOINT[st.base]);
  return joint ? { joint, dof: st.base === 'phalanx' ? 'grip' : undefined } : null;
}
function aimHere() {   // set the joint panel to the picked part, or to the main joint of the region
  const st = STRUCT.get(NAV.sel), move = st && mainMove(st);
  if (move) aimLab(move.joint, st.side, { dof: move.dof, effort: st.info.fmax && st.base });
  else if (NAV.region) aimLab(REGION_JOINT[NAV.region], NAV.region.at(-1));
}
function select(id, o = {}) {
  const st = STRUCT.get(id); if (!st) return;
  endDemo();
  if (!LESSON.on) setDrawer(true);
  const stay3 = NAV.level === 3 && o.keepSection;
  if (!stay3) exitSection();
  NAV.sel = id; NAV.level = stay3 ? 3 : 2;
  if (st.region !== 'body') NAV.region = st.region;
  NAV.adj = computeAdj(st);
  if (!LAYER_ON[st.layer]) { LAYER_ON[st.layer] = true; renderLayers(); }
  if (mainMove(st) || !labOpen()) aimHere();
  if (stay3) startSection({ orient: NAV.section.orient, offset: 0, keepCamera: true });
  applyVisibility(); renderAll();
  if (o.frame !== false && !stay3) frameLevel();
}
function principal(st) {
  const pts = [];
  for (const m of st.meshes) {
    if (m.userData.inner) continue;
    const p = m.geometry.attributes.position, step = Math.max(1, Math.floor(p.count / 300));
    for (let i = 0; i < p.count; i += step) pts.push(V().fromBufferAttribute(p, i).applyMatrix4(m.matrixWorld));
  }
  const c = V(); pts.forEach(p => c.add(p)); c.multiplyScalar(1 / pts.length);
  const M = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (const p of pts) { const d = [p.x - c.x, p.y - c.y, p.z - c.z]; for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) M[i][j] += d[i] * d[j]; }
  let v = V(0.3, 1, 0.2).normalize();
  for (let it = 0; it < 30; it++) { v = V(M[0][0] * v.x + M[0][1] * v.y + M[0][2] * v.z, M[1][0] * v.x + M[1][1] * v.y + M[1][2] * v.z, M[2][0] * v.x + M[2][1] * v.y + M[2][2] * v.z).normalize(); }
  return { center: c, axis: v, pts };
}
const SAVED_LAYERS = { v: null };
function startSection(o = {}) {
  const st = STRUCT.get(NAV.sel); if (!st) return;
  endDemo();
  const pc = principal(st);
  if (!SAVED_LAYERS.v) SAVED_LAYERS.v = { ...LAYER_ON };
  for (const k of ['bone', 'muscle', 'nerve', 'artery', 'vein']) LAYER_ON[k] = true;
  NAV.level = 3;
  NAV.section = { center: pc.center, axis: pc.axis, pts: pc.pts, orient: o.orient || 'perp', offset: o.offset ?? 0, sign: 0 };
  NAV.adj = computeAdj(st);
  applyVisibility();
  updateSectionPlane(true);
  renderLayers(); renderAll();
  if (!o.keepCamera) {
    const S = NAV.section, n = S.normal;
    const side = V(0, 1, 0).cross(n); if (side.lengthSq() < 1e-4) side.set(1, 0, 0); side.normalize();
    const dir = n.clone().negate().multiplyScalar(0.8).addScaledVector(side, 0.45).add(V(0, 0.3, 0)).normalize();
    const R = Math.max(0.09, S.half * 0.7, S.radius * 2.6);
    const dist = R / (Math.tan(24 * DEG / 2) * Math.min(viewShape(), 1));
    tweenCamera(S.point.clone().addScaledVector(dir, dist), S.point, 24, 1.1);
  }
}
// The cut faces. Every structure on the cut gets a flat face: its outline there, filled. Seen from the cut the face shows its back, which the
// tissue shader paints as cut tissue. Where scanned shapes overlap, the finer structure lies on top. Around a limb the skin's face stands for
// the fat; it lies deeper, which leaves the muscles in relief and the vessels open. An outline that is not closed is left out, but for the
// skin of a limb: it ends where the trunk begins, and straight lines close it there.
const FACES = new THREE.Group(), FACE_DEPTH = { artery: 0.0001, vein: 0.0001, nerve: 0.0001, bone: 0.0003, muscle: 0.0005, skin: 0.003 }; let FACES_DIRTY = false; scene.add(FACES);
function outlines(mesh, n, w, sheet) {   // outlines of a mesh on the plane n.p = w, in world space; sheet: open ones are joined, each end to the nearest start, by straight lines
  const P = mesh.geometry.attributes.position.array, I = mesh.geometry.index?.array, N = P.length / 3, M = mesh.matrixWorld.elements, loops = [], open = []; if (!I) return loops;
  const D = new Float32Array(N), key = (i, j) => Math.min(i, j) * N + Math.max(i, j), from = [], to = [], near = new Map();
  const at = e => { const i = Math.floor(e / N), j = e % N; return V().fromArray(P, i * 3).lerp(V().fromArray(P, j * 3), D[i] / (D[i] - D[j])).applyMatrix4(mesh.matrixWorld); };
  const a = n.x * M[0] + n.y * M[1] + n.z * M[2], b = n.x * M[4] + n.y * M[5] + n.z * M[6], c = n.x * M[8] + n.y * M[9] + n.z * M[10], d = n.x * M[12] + n.y * M[13] + n.z * M[14] - w;
  for (let i = 0; i < N; i++) D[i] = a * P[i * 3] + b * P[i * 3 + 1] + c * P[i * 3 + 2] + d;
  for (let t = 0; t < I.length; t += 3) {   // a triangle on the plane links the edge where the outline enters it to the edge where it leaves
    const i = I[t], j = I[t + 1], k = I[t + 2], x = D[i] > 0, y = D[j] > 0, z = D[k] > 0; if (x === y && y === z) continue;
    from.push(x && !y ? key(i, j) : y && !z ? key(j, k) : key(k, i)); to.push(!x && y ? key(i, j) : !y && z ? key(j, k) : key(k, i));
    for (const e of [from.at(-1), to.at(-1)]) near.has(e) ? near.get(e).push(from.length - 1) : near.set(e, [from.length - 1]);
  }
  const ends = sheet ? [...near].filter(([, l]) => l.length === 1).map(([e]) => e) : [], used = new Uint8Array(from.length);
  for (const start of [...ends, ...near.keys()]) {   // followed link by link, whichever way each triangle faces; the outline runs the way most of them do
    const loop = []; let e = start, way = 0;
    for (let l; (l = near.get(e).find(l => !used[l])) !== undefined;) { used[l] = 1; loop.push(at(e)); const ahead = from[l] === e; way += ahead ? 1 : -1; e = ahead ? to[l] : from[l]; }
    if (e !== start) loop.push(at(e));
    if (loop.length > 2) (e === start ? loops : open).push(way < 0 ? loop.reverse() : loop);
  }
  while (sheet && open.length) {
    const loop = open.pop();
    for (;;) {
      const end = loop.at(-1), next = open.reduce((a, l) => (l[0].distanceTo(end) < a[0].distanceTo(end) ? l : a), loop); if (next === loop) break;
      loop.push(...next); open.splice(open.indexOf(next), 1);
    }
    loops.push(loop);
  }
  return loops;
}
function cutFace(mesh, n, w, around) {   // the outlines filled, less the holes in them (the inside of a vessel); around: only the outline about this point
  const turn = new THREE.Quaternion().setFromUnitVectors(n, V(0, 0, 1)), pts = [], ix = [];
  const loops = outlines(mesh, n, w, !!around).map(world => { const flat = world.map(p => { const q = p.clone().applyQuaternion(turn); return new THREE.Vector2(q.x, q.y); }); return { world, flat, area: THREE.ShapeUtils.area(flat), holes: [] }; });
  const within = (p, L) => { let r = false; for (let i = 0, j = L.length - 1; i < L.length; j = i++) if (L[i].y > p.y !== L[j].y > p.y && p.x < (L[j].x - L[i].x) * (p.y - L[i].y) / (L[j].y - L[i].y) + L[i].x) r = !r; return r; };
  const out = Math.sign(loops.reduce((a, l) => (Math.abs(l.area) > Math.abs(a) ? l.area : a), 0)), outer = loops.filter(l => l.area * out > 0);   // holes run the other way round than the largest outline
  for (const l of loops) { if (l.area * out < 0) outer.find(o => within(l.flat[0], o.flat))?.holes.push(l); if (l.area * out > 0 === l.area < 0) { l.flat.reverse(); l.world.reverse(); } }
  const c = around?.clone().applyQuaternion(turn);
  for (const o of outer) {
    if (c && !within(c, o.flat)) continue;
    for (const [a, b, c] of THREE.ShapeUtils.triangulateShape(o.flat, o.holes.map(h => h.flat))) ix.push(a + pts.length, b + pts.length, c + pts.length);
    pts.push(...o.world, ...o.holes.flatMap(h => h.world));
  }
  if (!ix.length) return null;
  const g = new THREE.BufferGeometry().setFromPoints(pts); g.setAttribute('fib', new THREE.BufferAttribute(new Float32Array(pts.length * 4).fill(-9), 4)); g.setIndex(ix); return new THREE.Mesh(g, mesh.material);
}
function clearFaces() { for (const f of FACES.children) f.geometry.dispose(); FACES.clear(); FACES_DIRTY = false; }
function updateFaces() {
  clearFaces(); poseSkin(true); const { normal: n, point: p } = NAV.section, limb = /^[ul]l[RL]$/.test(NAV.region);
  for (const st of STRUCT.values()) for (const m of st.meshes) {
    if (!m.visible || m.material.userData.target < 0.5 || (st.kind === 'skin' && !limb) || !meshBox(m, _box2).intersectsPlane(clipPlane)) continue;
    const f = cutFace(m, n, p.dot(n) + (m.userData.inner ? 0.0002 : FACE_DEPTH[st.kind]), st.kind === 'skin' ? p : null); if (f) FACES.add(f);
  }
}
function updateSectionPlane(fresh = false) {
  const S = NAV.section; if (!S) return;
  aoPass.dirty = FACES_DIRTY = true;
  let n = S.orient === 'axial' ? V(0, 1, 0) : S.orient === 'sagittal' ? V(1, 0, 0) : S.orient === 'coronal' ? V(0, 0, 1) : S.axis.clone();
  let mn = Infinity, mx = -Infinity;
  for (const p of S.pts) { const d = p.clone().sub(S.center).dot(n); mn = Math.min(mn, d); mx = Math.max(mx, d); }
  const mid = (mn + mx) / 2, half = (mx - mn) / 2;
  const p = S.center.clone().addScaledVector(n, mid + S.offset * half * 0.9);
  // keep the half away from the viewer; for near-vertical cuts keep the lower half so the slice is seen from above
  if (fresh || !S.sign) S.sign = Math.abs(n.y) > 0.5 ? (n.y > 0 ? -1 : 1) : (n.dot(camera.position.clone().sub(p)) > 0 ? -1 : 1);
  n.multiplyScalar(S.sign);
  clipPlane.setFromNormalAndCoplanarPoint(n, p); CUT.value.set(n.x, n.y, n.z, clipPlane.constant - 0.0006);   // just under the cut faces of everything but skin
  let rad = 0; for (const q of S.pts) rad = Math.max(rad, q.clone().sub(p).projectOnPlane(n).length());
  Object.assign(S, { normal: n, point: p, half, radius: Math.min(rad, 0.25) });
  const size = Math.max(0.12, S.radius * 4.2);
  sectionViz.position.copy(p); sectionViz.quaternion.setFromUnitVectors(V(0, 0, 1), n); sectionViz.scale.setScalar(size); sectionViz.visible = true;
  // what the slice cuts through
  const list = [];
  for (const st of STRUCT.values()) {
    if (!LAYER_ON[st.layer]) continue;
    const hit = st.meshes.some(m => !m.userData.inner && m.material.userData.target > 0.5 && meshBox(m, _box2).intersectsPlane(clipPlane) && _box2.distanceToPoint(p) < size * 0.5);
    if (hit) list.push(st);
  }
  NAV.sliceList = list.sort((a, b) => LAYER_ORDER[a.layer] - LAYER_ORDER[b.layer] || structName(a).localeCompare(structName(b)));
}
function exitSection() {
  aoPass.dirty = true;
  if (NAV.level !== 3 && !NAV.section) return;
  NAV.section = null; clipPlane.set(V(0, -1, 0), 1000); sectionViz.visible = false; CAP_ON.value = 0; clearFaces();
  if (SAVED_LAYERS.v) { Object.assign(LAYER_ON, SAVED_LAYERS.v); SAVED_LAYERS.v = null; renderLayers(); }
  if (NAV.level === 3) NAV.level = 2;
}
function back() {
  if (NAV.level === 3) { exitSection(); NAV.level = 2; applyVisibility(); renderAll(); frameLevel(); }
  else if (NAV.level === 2 && NAV.region) focusRegion(NAV.region);
  else if (NAV.level > 0) goBody();
}
const labOnTop = () => labOpen() && !(LESSON.on && LESSON.lab && !SMALL.matches);   // where there is room, a lesson keeps the joint panel open itself
// What one step back closes, the topmost first: [is it open, close it]. Under these lie the levels of the body.
const COVERS = [
  [() => drawerOpen() && !isWide(), () => setDrawer(false)],
  [() => panelOpen() && isPhone(), () => app.classList.add('panel-closed')],
  [labOnTop, () => closeLab()],
  [() => LESSON.on && !led(), () => runStep()],   // a lesson gathers the model in before it ends
  [() => LESSON.on, () => endLesson()],
];
function stepOut() { const top = COVERS.find(([open]) => open()); if (top) top[1](); else back(); }

// ─── 3.5 Raycast pipeline ─────────────────────────────────────────────────
const TOUCH = matchMedia('(pointer: coarse)').matches, PRESS = TOUCH ? 'Tap' : 'Click', CALM = matchMedia('(prefers-reduced-motion: reduce)');
const raycaster = new THREE.Raycaster(), ndc = new THREE.Vector2();
function aim(x, y) {   // the picking ray through a point of the page
  const r = canvas.getBoundingClientRect();
  ndc.set(((x - r.left) / r.width) * 2 - 1, -((y - r.top) / r.height) * 2 + 1);
  raycaster.setFromCamera(ndc, camera);
}
function pickAt(x, y) {
  aim(x, y);
  const hits = raycaster.intersectObjects(PICKABLES, false);
  let beside = null, veil = null;   // a faded part of another region leads there; clicks pass through a translucent skin, which only tells the region of the whole body
  for (const h of hits) {
    const m = h.object, ud = m.material.userData;
    if (!m.visible || !m.material.visible || (!ud.pick && NAV.level !== 1)) continue;
    if (NAV.level === 3 && clipPlane.distanceToPoint(h.point) < 0) continue;
    const st = STRUCT.get(m.userData.sid); if (!st) continue;
    const region = m.userData.regionFn ? m.userData.regionFn(h.point) : (m.userData.region || st.region);
    const hit = { mesh: m, st, point: h.point, region, beside: !ud.pick };
    if (hit.beside) { if (st.kind !== 'skin') beside = beside || hit; continue; }
    if (st.kind === 'skin' && m.material.opacity < 0.6) { if (NAV.level === 0 || st.id === NAV.sel) veil = veil || hit; continue; }
    return hit;
  }
  return beside || veil;
}
function touchAt(x, y) {   // a fingertip covers more than a point: when it just misses, what lies closest round it is meant
  let hit = pickAt(x, y);
  for (let a = 0; a < 6 && !hit; a++) hit = pickAt(x + 12 * Math.cos(a * Math.PI / 3), y + 12 * Math.sin(a * Math.PI / 3));
  return hit;
}
const tooltip = $('#tooltip');
let hoverEvt = null, downEvt = null;
function setHover(hit, ev) {
  for (const st of STRUCT.values()) for (const m of st.mats) { m.userData.hover = false; m.userData.rhover = false; }
  NAV.hoverSid = null; NAV.hoverRegion = null;
  if (!hit) { tooltip.hidden = true; canvas.classList.remove('pointing'); return; }
  canvas.classList.add('pointing');
  const r = viewportEl.getBoundingClientRect();
  let html;
  if ((NAV.level === 0 || hit.beside) && REGIONS[hit.region]) {
    NAV.hoverRegion = hit.region;
    for (const st of STRUCT.values()) for (const m of st.meshes) if (regionMatch(m, st, hit.region)) m.material.userData.rhover = true;
    html = `<b>${esc(REGIONS[hit.region].name)}</b><div class="go">Click to look closer</div>`;
  } else {
    NAV.hoverSid = hit.st.id; for (const m of hit.st.mats) m.userData.hover = true;
    html = `<b>${esc(structName(hit.st))}</b><div class="k">${esc(kindOf(hit.st))}${hit.st.info?.latin ? ' · <i>' + esc(hit.st.info.latin) + '</i>' : ''}</div>${hit.st.id === NAV.sel ? '' : '<div class="go">Click to look closer</div>'}`;
  }
  tooltip.innerHTML = html; tooltip.hidden = false;
  const x = ev.clientX - r.left + 16, y = ev.clientY - r.top + 14;
  tooltip.style.left = Math.min(x, r.width - tooltip.offsetWidth - 8) + 'px';
  tooltip.style.top = Math.min(y, r.height - tooltip.offsetHeight - 8) + 'px';
}
function onClick(ev) {
  const hit = (ev.pointerType === 'touch' ? touchAt : pickAt)(ev.clientX, ev.clientY);
  if (!hit) return;
  setHover(null);
  if (NAV.level === 0) { if (REGIONS[hit.region]) focusRegion(hit.region); else select(hit.st.id); }
  else if (hit.beside) { if (REGIONS[hit.region]) focusRegion(hit.region); }
  else if (hit.st.id === NAV.sel) setDrawer(true, true);
  else select(hit.st.id, { keepSection: true });
}
canvas.addEventListener('pointerdown', e => { downEvt = e.button !== 0 || !e.isPrimary ? null : { x: e.clientX, y: e.clientY, t: performance.now() }; });
canvas.addEventListener('pointerup', e => {
  if (!downEvt) return;
  if (Math.hypot(e.clientX - downEvt.x, e.clientY - downEvt.y) < (e.pointerType === 'touch' ? 14 : 6) && performance.now() - downEvt.t < 600) onClick(e);
  downEvt = null;
});
canvas.addEventListener('pointermove', e => { if (e.pointerType === 'mouse') hoverEvt = e; });
canvas.addEventListener('pointerleave', () => { hoverEvt = null; setHover(null); });
canvas.addEventListener('dblclick', e => { if (!pickAt(e.clientX, e.clientY)) stepOut(); });
window.addEventListener('keydown', e => {
  if (e.key === 'Escape' && $('#panel').contains(e.target)) return void app.classList.add('panel-closed');
  if (e.target.matches('input:not([type=range]), select, textarea')) return;
  if (e.key === 'Escape') stepOut();
  else if (e.key === '/') { e.preventDefault(); openTool('atlas'); }
});
canvas.addEventListener('keydown', e => {   // turn and zoom without a mouse
  const turn = { ArrowLeft: [-0.12, 0], ArrowRight: [0.12, 0], ArrowUp: [0, -0.1], ArrowDown: [0, 0.1] }[e.key], zoom = { '+': 0.88, '=': 0.88, '-': 1.14 }[e.key];
  if (!turn && !zoom) return;
  e.preventDefault();
  gsap.killTweensOf(FLIGHT);
  if (turn) { GLIDE.theta += turn[0]; GLIDE.phi += turn[1]; } else { GLIDE.zoom += Math.log(zoom); GLIDE.at = null; }
});
// Wheel and keys add to a glide; every frame takes a share of what is left, so single steps run into one movement.
const GLIDE = { zoom: 0, theta: 0, phi: 0, at: null };   // zoom: log of the distance ratio; at: the pointer it closes in on
canvas.addEventListener('wheel', e => {
  e.preventDefault(); e.stopImmediatePropagation();   // OrbitControls would zoom in steps
  gsap.killTweensOf(FLIGHT);
  const px = clamp(e.deltaY * (e.deltaMode ? 33 : 1), -240, 240);   // some mice count lines
  GLIDE.zoom += px * (e.ctrlKey ? 0.008 : 0.0012); GLIDE.at = { x: e.clientX, y: e.clientY };   // ctrl: a pinch on a trackpad, which counts finely
}, { capture: true, passive: false });
function glide(dt) {
  const g = GLIDE; if (Math.abs(g.zoom) + Math.abs(g.theta) + Math.abs(g.phi) < 1e-4) return;
  const k = 1 - Math.exp(-dt * 12), T = controls.target, s = new THREE.Spherical().setFromVector3(camera.position.clone().sub(T));
  const ratio = clamp(s.radius * Math.exp(g.zoom * k), controls.minDistance, controls.maxDistance) / s.radius, pivot = T.clone();
  if (g.at) { aim(g.at.x, g.at.y); raycaster.ray.intersectPlane(new THREE.Plane().setFromNormalAndCoplanarPoint(camera.getWorldDirection(V()), T), pivot); }
  s.theta += g.theta * k; s.phi = clamp(s.phi + g.phi * k, 0.05, Math.PI - 0.05); camera.position.setFromSpherical(s).add(T);
  for (const p of [camera.position, T]) p.sub(pivot).multiplyScalar(ratio).add(pivot);
  g.zoom -= g.zoom * k; g.theta -= g.theta * k; g.phi -= g.phi * k;
}

// ─── 3.6 Material animation (fade, ghost, highlight) ─────────────────────
function animateMaterials(dt) {   // true while anything still fades
  const k = 1 - Math.exp(-dt * 9), ground = floor.material, shown = NAV.level < 2 ? 1 : 0; let busy = Math.abs(shown - ground.opacity) > 0.003;
  floor.userData.shadow.opacity = ground.opacity = busy ? ground.opacity + (shown - ground.opacity) * k : shown; floor.visible = ground.opacity > 0;
  for (const st of STRUCT.values()) for (const mat of st.mats) {
    const ud = mat.userData;
    if (ud.cur !== ud.target) busy = true;
    ud.cur += (ud.target - ud.cur) * k; if (NAV.level === 3 || Math.abs(ud.target - ud.cur) < 0.003) ud.cur = ud.target;   // a cut opens at once: half-faded tissue cannot be cut
    const o = ud.cur, tr = o < 0.995, solid = mat.visible && mat.depthWrite;
    mat.opacity = o; mat.visible = o > 0.008;
    if (mat.transparent !== tr) { mat.transparent = tr; mat.needsUpdate = true; }   // solid and see-through tissue use different shaders
    mat.depthWrite = o > 0.5;
    if (solid !== (mat.visible && mat.depthWrite)) aoPass.dirty = true;   // a structure entered or left the AO pre-pass
    const side = NAV.level !== 3 && st.kind !== 'skin' ? THREE.FrontSide : THREE.DoubleSide;   // the inner side of a surface is only drawn where a cut shows it
    if (mat.side !== side) { mat.side = side; mat.needsUpdate = true; }
    mat.wireframe = ud.wire;
    const e = ud.sel ? 0.06 : ud.hover ? 0.2 : ud.rhover ? 0.085 : 0, from = mat.emissive.r;
    if (from !== e) { const v = Math.abs(e - from) < 0.002 ? e : from + (e - from) * k; mat.emissive.setRGB(v, v * 0.93, v * 0.8); busy = true; }
  }
  return busy;
}

// ─── 3.7 Orientation gizmo (anatomical directions) ────────────────────────
const gScene = new THREE.Scene(), gCam = new THREE.PerspectiveCamera(32, 1, 0.1, 12), gLabels = [];
{
  const mkSprite = (txt, col, dir, big) => {
    const c = document.createElement('canvas'); c.width = 128; c.height = 64; const x = c.getContext('2d');
    x.font = `${big ? 700 : 600} 38px "Public Sans", system-ui, sans-serif`; x.fillStyle = col; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(txt, 64, 32);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, depthTest: false, transparent: true })); sp.scale.set(big ? 0.84 : 0.72, big ? 0.42 : 0.36, 1); gScene.add(sp);
    gLabels.push({ sp, dir });
  };
  const ax = [[V(0, 1, 0), 0xe5566f, 'Up', 'Down'], [V(0, 0, 1), 0x4a8ad6, 'Front', 'Back'], [V(1, 0, 0), 0x44a282, 'Left', 'Right']];
  for (const [d, col, a, b] of ax) {
    const g = new THREE.BufferGeometry().setFromPoints([d.clone().multiplyScalar(-0.75), d.clone().multiplyScalar(0.75)]);
    gScene.add(new THREE.Line(g, new THREE.LineBasicMaterial({ color: col })));
    const cone = new THREE.Mesh(new THREE.ConeGeometry(0.06, 0.16, 12), new THREE.MeshBasicMaterial({ color: col }));
    cone.position.copy(d.clone().multiplyScalar(0.78)); cone.quaternion.setFromUnitVectors(V(0, 1, 0), d); gScene.add(cone);
    mkSprite(a, '#' + new THREE.Color(col).getHexString(), d.clone(), true);
    mkSprite(b, '#a5a7ac', d.clone().negate(), false);
  }
}
function placeGizmoLabels(q) {   // beside the tip of its arm as seen on the screen; one on the line of sight, or behind a nearer one, fades out
  const right = V(1, 0, 0).applyQuaternion(q), up = V(0, 1, 0).applyQuaternion(q), near = V(0, 0, 1).applyQuaternion(q);
  for (const { sp, dir } of gLabels) {
    const a = dir.dot(near), x = dir.dot(right), y = dir.dot(up), s = Math.hypot(x, y) || 1;
    sp.position.copy(dir).multiplyScalar(0.86).addScaledVector(right, x / s * 0.32).addScaledVector(up, y / s * 0.2);
    sp.material.opacity = 1 - smooth(0.72, 0.93, Math.abs(a)) - smooth(0.3, 0.5, -a);
  }
}

// ─── 3.8 Interface ────────────────────────────────────────────────────────
const VIEW = { w: 1, h: 1 }, vpSize = () => VIEW;   // kept by resize(): asking the page mid-frame would make it lay itself out
const hudEl = $('#hud'), guideEl = $('#guide'), stackEl = $('#overlayStack');
// The model stands in the free part of the viewport: beside the lesson and section cards, above the guide, the joint panel or an open sheet.
// The frustum is widened by the covered strips (setViewOffset), the lens spans the free height, and the insets ease: whatever opens, the model glides aside and still fits.
const INSET = { L: 0, T: 0, R: 0, B: 0, tL: 0, tT: 0, tR: 0, tB: 0 };
const cardsOpen = () => [...stackEl.children].some(c => !c.hidden);
function targetInsets() {   // panels and cards cover the sides; on phones cards cover the top, and panels the lower part
  const { w, h } = vpSize(), phone = isPhone(), bar = $('#topbar').offsetHeight, cards = stackEl.offsetHeight, under = stackEl.offsetTop + cards + 12;
  const L = panelOpen() && !phone ? $('#panel').offsetWidth : 0, R = isWide() && drawerOpen() ? $('#drawer').offsetWidth : 0, side = L + stackEl.offsetWidth + 22;
  const low = cards && (phone || NAV.level === 3 && Math.min(w - L - R, h - under) > Math.min(w - side - R, h - bar));   // a cut is as wide as it is high: it goes below the cards where that leaves more room
  const T = low ? Math.min(under, h * 0.5) : bar, sheet = phone && (drawerOpen() ? $('#drawer') : panelOpen() && $('#panel'));
  const B = sheet && sheet.offsetTop ? h - sheet.offsetTop : Math.max(hudEl.offsetHeight, guideEl.offsetHeight) + 20;
  return { L: cards && !low ? side : L, T, R, B: Math.min(B, h * 0.75 - T) };   // a quarter of the height always stays free
}
function frameH(h, T, B) { return h + Math.abs(B - T); }   // projection height that centres the band between T and B (or width, between L and R)
function viewShape() {   // width of the free area, as a share of its height
  const { w, h } = vpSize(), { L, T, R, B } = targetInsets();
  return Math.max(0.12, (w - L - R) * 0.92 / (h - T - B));
}
function applyProjection() {
  const { w, h } = vpSize(), { L, T, R, B } = INSET, Wv = frameH(w, L, R), Hv = frameH(h, T, B);
  camera.aspect = Wv / Hv; camera.zoom = (h - T - B) / Hv; controls.panSpeed = h / (h - T - B);   // OrbitControls takes the lens to span the whole canvas
  camera.setViewOffset(Wv, Hv, Math.max(R - L, 0), Math.max(B - T, 0), w, h); camera.updateProjectionMatrix();
}
function easeInsets(dt) {
  const k = Math.min(1, dt * 7); let moved = false;
  for (const [c, t] of [['L', 'tL'], ['T', 'tT'], ['R', 'tR'], ['B', 'tB']]) {
    if (Math.abs(INSET[c] - INSET[t]) < 0.5) { if (INSET[c] !== INSET[t]) { INSET[c] = INSET[t]; moved = true; } continue; }
    INSET[c] += (INSET[t] - INSET[c]) * k; moved = true;
  }
  if (moved) applyProjection();
}
function resize() {
  const w = VIEW.w = viewportEl.clientWidth || 1, h = VIEW.h = viewportEl.clientHeight || 1, t = targetInsets();
  INSET.tL = t.L; INSET.tT = t.T; INSET.tR = t.R; INSET.tB = t.B; wake();
  viewportEl.style.setProperty('--left', t.L + 'px');   // the guide stands under the model
  const shown = $('#loading').hidden; if (!shown || CALM.matches) Object.assign(INSET, t);
  applyProjection();
  if (canvas.dataset.size === `${w}x${h}`) return;   // only cards or panels changed
  canvas.dataset.size = `${w}x${h}`; renderer.setSize(w, h, false); labelRenderer.setSize(w, h);
  const pr = renderer.getPixelRatio(); aoPass.setSize(w * pr, h * pr);
  if (shown) draw();   // a new size empties the canvas: fill it before the browser shows it
}
const onResize = new ResizeObserver(resize); for (const el of [viewportEl, hudEl, guideEl, stackEl, $('#panel')]) onResize.observe(el);

function term(t, text) { return `<span class="term" data-term="${esc(t)}" tabindex="0">${esc(text || t)}</span>`; }
const termTip = $('#termTip');
function showTerm(el) {
  const t = el.dataset.term, d = GLOSSARY[t]; if (!d) return;
  termTip.innerHTML = `<b>${esc(t)}</b><br>${esc(d)}`; termTip.hidden = false;
  const r = el.getBoundingClientRect();
  termTip.style.left = Math.max(8, Math.min(r.left, innerWidth - termTip.offsetWidth - 8)) + 'px';
  termTip.style.top = (r.bottom + 6 + termTip.offsetHeight > innerHeight ? r.top - termTip.offsetHeight - 6 : r.bottom + 6) + 'px';
}
document.addEventListener('mouseover', e => { const el = e.target.closest?.('[data-term]'); if (el) showTerm(el); else termTip.hidden = true; });
document.addEventListener('focusin', e => { const el = e.target.closest?.('[data-term]'); if (el) showTerm(el); });
document.addEventListener('focusout', () => { termTip.hidden = true; });

// rail + panels
const app = $('#app');
let TOOL = 'layers';
const PHONE = matchMedia('(max-width: 480px), (max-width: 760px) and (min-height: 480px)'), WIDE = matchMedia('(min-width: 1181px)');   // between the two the details slide over the view
const SMALL = matchMedia('(max-width: 760px), (max-height: 479px)');   // a phone, upright or on its side: no room for a lesson and the joint panel at once
const isPhone = () => PHONE.matches, isWide = () => WIDE.matches;
for (const q of [PHONE, WIDE]) q.addEventListener('change', syncChrome);
const panelOpen = () => !app.classList.contains('panel-closed'), drawerOpen = () => app.classList.contains('drawer-open'), labOpen = () => !hudEl.classList.contains('collapsed');
function syncChrome() {   // what stands round the model follows from what is open, whoever opened or closed it
  const home = NAV.level === 0 && !LESSON.on && !labOpen(), phone = isPhone();
  const beside = drawerOpen() || panelOpen() && !(phone && TOOL !== 'layers');   // on a phone Search and Lessons cover the whole view: under them all stays as it is
  $('#startCard').hidden = !home || beside; $('#topbar').hidden = NAV.level === 0 || led() || phone && (beside || labOpen());
  document.querySelectorAll('.rail-btn').forEach(b => b.setAttribute('aria-pressed', b.dataset.tool ? panelOpen() && b.dataset.tool === TOOL : home && !panelOpen()));
  const more = $('#lDetails');
  if (more) { more.hidden = !led() || NAV.level < 2 || isWide() && drawerOpen(); more.textContent = DRAWER_TAB === 'anat' ? 'Read more' : TABS[DRAWER_TAB]; }
  renderGuide();
}
new MutationObserver(() => { syncChrome(); resize(); }).observe(app, { attributes: true, attributeFilter: ['class'] });
const closePanelOnPhone = () => { if (isPhone()) app.classList.add('panel-closed'); };
function setDrawer(open, asked = false) {   // follows the selection where there is room beside the view; elsewhere only when asked for
  if (open && !asked && !isWide()) return;
  if (open && SMALL.matches) app.classList.add('panel-closed');   // no room for both
  app.classList.toggle('drawer-open', open);
}
const uncover = () => { if (!isWide()) setDrawer(false); };   // where the details lie over the model
function openTool(t) {
  if (t !== TOOL) $('#panelBody').scrollTop = 0;
  TOOL = t; app.classList.remove('panel-closed'); if (SMALL.matches) setDrawer(false);
  syncChrome();
  for (const k of ['layers', 'atlas', 'lessons']) $('#tool-' + k).hidden = k !== t;
  if (t === 'atlas' && !TOUCH) $('#q').focus();   // on a touch screen the keyboard would cover the list
}
document.querySelectorAll('.rail-btn[data-tool]').forEach(b => b.addEventListener('click', () => {
  if (TOOL === b.dataset.tool && panelOpen()) app.classList.add('panel-closed'); else openTool(b.dataset.tool);
}));
document.querySelector('.rail-btn[data-act="home"]').addEventListener('click', () => { closePanelOnPhone(); if (LESSON.on) endLesson(); else goHome(); });
$('#panelClose').addEventListener('click', () => app.classList.add('panel-closed'));
$('#drawerClose').addEventListener('click', () => setDrawer(false));

// The guide, at the lower edge: what can be done from here. For a picked part also what it is, unless the details beside the view say so.
const DO = {
  lessons: () => { openTool('lessons'); $('.lesson').focus({ preventScroll: true }); },
  out: () => stepOut(),
  lab: b => openLab(b.dataset.move),
  details: () => setDrawer(true, true),
  cut: () => { uncover(); if (NAV.level === 3) back(); else startSection(); },
};
document.addEventListener('click', e => { const b = e.target.closest?.('[data-do]'); if (b) DO[b.dataset.do](b); });
const doBtn = (what, text, main = false) => `<button class="btn${main ? ' primary' : ''}" data-do="${what}">${text}</button>`;
const partButtons = st => doBtn('cut', NAV.level === 3 ? 'Close the cut' : 'See inside') + (mainMove(st) && !led() ? doBtn('lab', 'See it move') : '');
const partCard = () => NAV.level >= 2 && !labOpen() && !led() && !(isWide() && drawerOpen());   // the guide is the card of the picked part
function guideHTML() {
  const st = STRUCT.get(NAV.sel), lab = doBtn('lab', 'Move a joint');
  if (labOpen()) return '';
  if (led()) return LESSON.lab ? lab : '';
  if (partCard()) return `<button class="close" data-do="out" aria-label="Close">×</button><h2>${esc(structName(st))}</h2><p>${esc(st.info.plain)}</p>${doBtn('details', 'Read more', true)}${partButtons(st)}`;
  if (NAV.level >= 2) return '';
  if (NAV.level === 1) return `<p>${PRESS} a muscle, bone or nerve</p>${drawerOpen() ? '' : doBtn('details', 'List all parts')}${lab}`;
  return (LESSON.on || panelOpen() && TOOL === 'lessons' ? '' : doBtn('lessons', 'Take a lesson', true)) + lab;
}
let GUIDE = '';
function renderGuide() {
  const html = guideHTML(); if (html === GUIDE) return;
  const held = guideEl.contains(document.activeElement) && document.activeElement.dataset.do;
  guideEl.innerHTML = GUIDE = html; guideEl.hidden = !html;
  if (held) (guideEl.querySelector(`[data-do="${held}"]`) || guideEl.querySelector('.btn'))?.focus({ preventScroll: true });
}

function renderLayers() {
  const el = $('#tool-layers');
  el.innerHTML = `
  <section class="sec"><h2>Layers</h2><div class="sub">Show or hide what the body is made of.</div>
    ${LAYERS.map(L => `<button class="layer" data-layer="${L.key}" aria-pressed="${LAYER_ON[L.key]}" style="color:${LAYER_HEX[L.key]}">
      <span class="sw"></span><span class="lbl">${L.name}</span><span class="switch"></span></button>
      ${L.key === 'skin' ? `<div class="slider-row"><span>Clear</span><input type="range" id="skinOp" min="0.04" max="1" step="0.01" value="${SKIN_OPACITY}" aria-label="Skin, from clear to solid"><span>Solid</span></div>` : ''}`).join('')}
    <button class="linkbtn" id="layersBack">Show everything again</button>
  </section>
  <details class="sec"><summary>Extras</summary>
    ${[['vectors', 'Force arrows'], ['rom', 'Range of motion'], ['planes', 'Anatomical planes'], ['ruler', 'Height ruler'], ['wire', 'Neighbours as wireframe']].map(([k, t]) => `<div class="switch-row"><span>${t}</span><button class="switch" role="switch" data-opt="${k}" aria-checked="${OPTS[k]}" aria-label="${t}"></button></div>`).join('')}
  </details>
  <details class="sec"><summary>What the colours mean</summary>
    <div class="legend">
      <i style="background:var(--bone)"></i><span>Bone (cut: compact bone)</span>
      <i style="background:#d9a743"></i><span>Yellow marrow (cut, shaft)</span>
      <i style="background:#bd5a4c"></i><span>Spongy bone with red marrow (cut, ends)</span>
      <i style="background:var(--cartilage)"></i><span>Cartilage and discs</span>
      <i style="background:var(--muscle)"></i><span>Muscle belly (contractile)</span>
      <i style="background:var(--tendon)"></i><span>Tendon and aponeurosis</span>
      <i style="background:var(--nerve)"></i><span>Nerve</span>
      <i style="background:var(--artery)"></i><span>Artery and heart</span>
      <i style="background:var(--vein)"></i><span>Vein</span>
      <i style="background:var(--fat)"></i><span>Subcutaneous fat (cut)</span>
      <i style="background:var(--effort)"></i><span>Pull of a muscle (effort)</span>
      <i style="background:var(--load)"></i><span>Weight, or push of the ground (load)</span>
    </div>
  </details>
`;
  const shown = () => { applyVisibility(); if (NAV.section) updateSectionPlane(); renderDrawer(); };
  $('#layersBack').addEventListener('click', () => { defaultLayers(); shown(); $('#layersBack').focus({ preventScroll: true }); });
  el.querySelectorAll('.layer').forEach(b => b.addEventListener('click', () => {
    const k = b.dataset.layer; LAYER_ON[k] = !LAYER_ON[k];
    if (SAVED_LAYERS.v) SAVED_LAYERS.v[k] = LAYER_ON[k];
    b.setAttribute('aria-pressed', LAYER_ON[k]); shown();
  }));
  el.querySelectorAll('[data-opt]').forEach(b => b.addEventListener('click', () => {
    const k = b.dataset.opt; OPTS[k] = !OPTS[k]; b.setAttribute('aria-checked', OPTS[k]); applyVisibility(); MECH_DIRTY = true;
  }));
  const so = $('#skinOp');
  so.addEventListener('input', () => { SKIN_OPACITY = +so.value;
    if (!LAYER_ON.skin) {   // turn the layer on without rebuilding the panel, which would drop the drag
      LAYER_ON.skin = true; if (SAVED_LAYERS.v) SAVED_LAYERS.v.skin = true;
      el.querySelector('.layer[data-layer="skin"]').setAttribute('aria-pressed', 'true');
    }
    applyVisibility();
  });
}
// Everyday names people type, matched to the structure's own name.
const COMMON_NAMES = [['clavicle', 'collarbone collar bone'], ['patella', 'kneecap knee cap'], ['tibia', 'shin bone shinbone'], ['scapula', 'shoulder blade'], ['femur', 'thigh bone thighbone'],
  ['mandible', 'jaw bone jawbone'], ['coccyx', 'tailbone tail bone'], ['sternum', 'breastbone breast bone'], ['calcaneus', 'heel bone'], ['ulnar nerve', 'funny bone'], ['gastrocnemius', 'calf'], ['rectus abdominis', 'abs six pack']];
function searchText(st) {
  const name = structName(st).toLowerCase(), common = COMMON_NAMES.filter(([n]) => name.includes(n)).map(c => c[1]);
  return [name, st.side === 'C' ? '' : sideName(st.side), ...common, st.info?.latin, st.info?.landmarks, st.info?.pulse, st.info?.innervation, st.info?.group].join(' ').toLowerCase();
}
function renderAtlas() {
  const el = $('#tool-atlas');
  const regionCounts = {}; for (const st of STRUCT.values()) regionCounts[st.region] = (regionCounts[st.region] || 0) + 1;
  el.innerHTML = `<section class="sec"><h2>Find a part</h2><input class="search" id="q" type="search" placeholder="Biceps, kneecap, pulse…" autocomplete="off" aria-label="Find a part"><div class="list" id="qres" style="margin-top:8px"></div></section>
  <section class="sec"><h2>Or look through a region</h2><div class="list">${Object.entries(REGIONS).map(([k, r]) => `<button data-region="${k}"><span class="dot" style="background:#bdbdc0"></span><span class="nm">${r.name}</span><span class="meta">${regionCounts[k] || 0} parts</span></button>`).join('')}</div></section>`;
  el.querySelectorAll('[data-region]').forEach(b => b.addEventListener('click', () => { closePanelOnPhone(); focusRegion(b.dataset.region); }));
  const q = $('#q'), res = $('#qres');
  const run = () => {
    const s = q.value.trim().toLowerCase();
    if (s.length < 2) { res.innerHTML = '<p class="small-note">Everyday and Latin names both work.</p>'; return; }
    const words = s.split(/\s+/), inName = st => words.some(w => (structName(st) + ' ' + COMMON_NAMES.filter(([n]) => structName(st).toLowerCase().includes(n)).map(c => c[1])).toLowerCase().includes(w));
    const hits = [...STRUCT.values()].filter(st => { const t = searchText(st); return words.every(w => t.includes(w)); }).sort((a, b) => inName(b) - inName(a)).slice(0, 40);
    res.innerHTML = hits.length ? hits.map(st => `<button data-sid="${st.id}"><span class="dot" style="background:${LAYER_HEX[st.layer]}"></span><span class="nm">${esc(structName(st))}</span><span class="meta">${kindOf(st)}</span></button>`).join('') : `<p class="small-note">Nothing matches "${esc(q.value)}". Try a bone, muscle or nerve name.</p>`;
    res.querySelectorAll('[data-sid]').forEach(b => b.addEventListener('click', () => { closePanelOnPhone(); select(b.dataset.sid); }));
  };
  q.addEventListener('input', run); run();
}
function renderLessons() {
  $('#tool-lessons').innerHTML = `<section class="sec"><h2>Lessons</h2><div class="sub">Pick one, then press Next: the model moves for you. ${PRESS} an underlined word to see what it means.</div>
    ${LESSONS.map(L => `<button class="lesson" data-lesson="${L.id}"><span class="t">${esc(L.title)}</span><span class="d">${esc(L.blurb)}</span><span class="m">${L.steps.length} steps</span></button>`).join('')}</section>
  <details class="sec"><summary>Words explained</summary><input class="search" id="gq" type="search" placeholder="Find a word" aria-label="Find a word"><dl class="gloss" id="glossList"></dl></details>
  <details class="sec"><summary>How to use this site</summary>
    <ol class="steps">
      <li><b>${PRESS} a body part</b> to look closer, then a <b>muscle, bone or nerve</b>.</li>
      <li><b>Read more</b> tells what it is and does.</li>
      <li><b>See inside</b> cuts it open.</li>
      <li><b>See it move</b> bends its joint and shows the force.</li>
      <li>The way back is at the top left; <b>Body</b> returns to the start.</li>
    </ol>
    <p class="small-note" style="margin-top:10px">${TOUCH ? 'Drag to turn, pinch to zoom, two fingers to move.' : 'Drag to turn, scroll to zoom, right-drag to move. On the keyboard: Tab to the model, then arrow keys, + and −; Esc goes back, / searches.'} An educational model built from textbook values, not for clinical decisions.</p>
    <button class="linkbtn" id="aboutBody">The body in numbers</button>
  </details>`;
  $('#aboutBody').addEventListener('click', () => { closePanelOnPhone(); goBody(); setDrawer(true, true); });
  document.querySelectorAll('[data-lesson]').forEach(b => b.addEventListener('click', () => startLesson(b.dataset.lesson)));
  const draw = () => { const s = $('#gq').value.trim().toLowerCase(); $('#glossList').innerHTML = Object.entries(GLOSSARY).filter(([k, v]) => (k + v).toLowerCase().includes(s)).map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('') || `<p class="small-note">No word matches "${esc($('#gq').value)}".</p>`; };
  $('#gq').addEventListener('input', draw); draw();
}

// top bar: the way here, each step a link
function renderTopbar() {
  const st = STRUCT.get(NAV.sel), path = [[0, 'Body'], NAV.region && [1, REGIONS[NAV.region].name], st && [2, structName(st)], [3, 'Inside']].filter(p => p && p[0] <= NAV.level), here = path.pop();
  $('#crumbs').innerHTML = path.map(([level, t]) => `<button data-crumb="${level}">${esc(t)}</button><span class="sep">›</span>`).join('') + `<h1>${esc(here[1])}</h1>`;
}
$('#crumbs').addEventListener('click', e => { const level = e.target.dataset.crumb; if (level) [goBody, () => focusRegion(NAV.region), back][level](); });
$('#backBtn').addEventListener('click', stepOut);

// start card: the way in, also without a mouse
$('#startCard').innerHTML = `<p class="site">Kinesis Anatomy Lab</p><h1>Look inside the human body</h1><p>${PRESS} a body part to look closer. Drag to turn, ${TOUCH ? 'pinch' : 'scroll'} to zoom.</p>
  <div class="contents">${Object.entries(REGIONS).map(([k, r]) => `<button data-start="${k}">${r.name}</button>`).join('')}</div>`;
$('#startCard').querySelectorAll('[data-start]').forEach(b => b.addEventListener('click', () => focusRegion(b.dataset.start)));

// section card
function renderSectionCard() {
  const el = $('#sectionCard');
  if (NAV.level !== 3 || !NAV.section) { el.hidden = true; return; }
  el.hidden = false;
  const S = NAV.section;
  el.innerHTML = `<button class="close" data-do="cut" aria-label="Close the cut">×</button><h3>Inside: ${esc(structName(STRUCT.get(NAV.sel)))}</h3>
    <div class="seg" role="group" aria-label="Direction of the cut">${[['perp', 'Straight across', 'At right angles to the part'], ['axial', 'Top view', 'Transverse plane'], ['sagittal', 'Side view', 'Sagittal plane'], ['coronal', 'Front view', 'Frontal plane']].map(([k, t, full]) => `<button data-orient="${k}" title="${full}" aria-pressed="${S.orient === k}">${t}</button>`).join('')}</div>
    <div class="slider-row"><label for="secOff">Move the cut</label><input type="range" id="secOff" min="-1" max="1" step="0.01" value="${S.offset}"></div>
    <p class="small-note">${PRESS} anything in the cut to see what it is.</p>`;
  el.querySelectorAll('[data-orient]').forEach(b => b.addEventListener('click', () => { S.orient = b.dataset.orient; S.sign = 0; updateSectionPlane(true); applyVisibility(); renderSectionCard(); renderDrawer(); $(`#sectionCard [data-orient="${S.orient}"]`).focus({ preventScroll: true }); }));
  const off = $('#secOff');
  off.addEventListener('input', () => { S.offset = +off.value; updateSectionPlane(); });
  off.addEventListener('change', renderDrawer);
}

// ─── Drawer ───────────────────────────────────────────────────────────────
function factRows(rows) { return `<dl class="facts">${rows.filter(r => r[1]).map(([k, v]) => `<div class="fact"><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl>`; }
function chipList(arr) { return arr && arr.length ? `<div class="chips">${arr.map(a => `<span>${esc(a)}</span>`).join('')}</div>` : ''; }
function nerveChip(st) {
  const n = st.info.nerve; if (!n) return '';
  const id = STRUCT.has(`${n}.${st.side}`) ? `${n}.${st.side}` : STRUCT.has(n) ? n : null;
  return id ? ` <button class="btn" style="height:24px;padding:0 10px;font-size:12px" data-goto="${id}">Show nerve</button>` : '';
}
function bsa() { return 0.007184 * Math.pow(MECH.mass, 0.425) * Math.pow(MECH.height, 0.725); }
function anatomyTab(st) {
  const I = st.info || {};
  const plain = `<div><div class="plain-label">In plain words</div><p class="plain">${esc(I.plain)}</p></div>`;
  const notes = `${I.clinical || I.injury ? `<div class="note"><h4>Clinical note</h4>${esc(I.clinical || I.injury)}</div>` : ''}${I.fact ? `<div class="note"><h4>Did you know</h4>${esc(I.fact)}</div>` : ''}`;
  if (st.kind === 'muscle') {
    const p = I.pennation;
    const slips = MUSCLES[st.base]?.slips;
    return plain + factRows([
      [term('Origin'), esc(I.origin)], [term('Insertion'), esc(I.insertion)],
      [term('Innervation'), `${esc(I.innervation)} · <span class="mono">${esc(I.roots)}</span>${nerveChip(st)}`],
      ['Blood supply', esc(I.blood)], ['Action', esc(I.action)],
      [term('Agonist', 'Agonists'), chipList(I.agonists)], [term('Antagonist', 'Antagonists'), chipList(I.antagonists)], [term('Synergist', 'Synergists'), chipList(I.synergists)],
      [term('Pennation angle', 'Pennation'), p ? `${esc(p.type)} · <span class="mono">${fmt(p.deg)}°</span> → tendon gets cos ${fmt(p.deg)}° = <span class="mono">${fmt(Math.cos(p.deg * DEG) * 100)}%</span> of fibre force` : ''],
      [term('PCSA'), I.pcsa ? `<span class="mono">${fmt(I.pcsa, 1)} cm²</span> (cadaver data)` : ''],
      ['Max force', I.fmax ? `<span class="mono">${fmt(I.fmax)} N</span> modelled maximum isometric force (OpenSim-style in-vivo scaling)` : ''],
      ['Parts', slips && slips.length > 1 ? slips.map(s => `${esc(s.n)} <span class="mono">${fmt(s.share * 100)}%</span>`).join(' · ') : ''],
    ]) + notes;
  }
  if (st.kind === 'bone') return plain + factRows([['Type', esc(I.type)], ['Landmarks', esc(I.landmarks)], ['Joints', esc(I.joints)]]) + notes;
  if (st.kind === 'nerve') return plain + factRows([['Roots', `<span class="mono">${esc(I.roots)}</span>`], ['Course', esc(I.course)], ['Motor', esc(I.motor)], ['Sensory', esc(I.sensory)]]) + notes;
  if (st.kind === 'artery' || st.kind === 'vein') return plain + factRows([['From', esc(I.from)], ['To', esc(I.to)], [st.kind === 'vein' ? 'Drains' : 'Supplies', esc(I.supplies)], ['Pulse point', esc(I.pulse)]]) + notes;
  if (st.kind === 'skin') return plain + factRows([['Layers', esc(I.layers)], ['Functions', esc(I.functions)], ['Thickness', esc(I.thickness)],
    ['Surface area', `<span class="mono">${fmt(bsa(), 2)} m²</span> for ${fmt(MECH.height)} cm, ${fmt(MECH.mass)} kg (Du Bois formula)`]]) + notes;
  return plain + notes;
}
function flChart(SL, f) {
  const W = 320, H = 150, L = 34, Rr = 10, T = 12, B = 30, x = v => L + (v - 1.2) / (4.4 - 1.2) * (W - L - Rr), y = v => T + (1 - v) * (H - T - B);
  const curve = FL_PTS.map(([a, b]) => `${x(a).toFixed(1)},${y(b).toFixed(1)}`).join(' ');
  const ticks = [1.5, 2, 2.5, 3, 3.5, 4].map(v => `<text x="${x(v)}" y="${H - 12}" fill="#8f9197" font-size="11" text-anchor="middle">${v}</text>`).join('');
  const grid = [0, 0.5, 1].map(v => `<line x1="${L}" x2="${W - Rr}" y1="${y(v)}" y2="${y(v)}" stroke="#2a292e" stroke-width="1"/><text x="${L - 6}" y="${y(v) + 4}" fill="#8f9197" font-size="11" text-anchor="end">${v * 100}%</text>`).join('');
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Force–length curve with the current sarcomere length">
    <rect x="${x(2.64)}" y="${T}" width="${x(2.81) - x(2.64)}" height="${H - T - B}" fill="#ffffff" opacity="0.06"/>
    ${grid}${ticks}<text x="${W - Rr}" y="${H - 1}" fill="#8f9197" font-size="11" text-anchor="end">sarcomere length (µm)</text>
    <polyline points="${curve}" fill="none" stroke="#c0362f" stroke-width="2"/>
    <line x1="${x(SL)}" x2="${x(SL)}" y1="${T}" y2="${H - B}" stroke="#ffffff" stroke-opacity="0.35" stroke-dasharray="3 3"/>
    <circle cx="${x(SL)}" cy="${y(f)}" r="4.5" fill="#ffffff"/>
    <text x="${Math.min(x(SL) + 7, W - 90)}" y="${Math.max(y(f) - 8, 22)}" fill="#ffffff" font-size="11.5">${fmt(SL, 2)} µm · ${fmt(f * 100)}%</text></svg>`;
}
function workingHTML(R) {
  if (!R || R.none || !R.groups) return '';
  const rows = R.groups.map(g => `<tr><td><span style="color:var(--load)">●</span> ${esc(g.label)}</td><td class="num">${fmt(g.r * 100, 1)}</td><td class="num">${fmt(g.Fp, 1)}</td><td class="num">${fmt(g.th / DEG)}°</td><td class="num">${fmt(Math.abs(g.tau), 2)}</td></tr>`);
  const eff = R.effRows[0];
  let effRow = '', effNote = '';
  if (eff) {
    const r = eff.P.clone().sub(R.C).projectOnPlane(R.ax), up = eff.u.clone().projectOnPlane(R.ax);
    const th = r.lengthSq() > 1e-10 && up.lengthSq() > 1e-10 ? r.angleTo(up) : 0;
    const n = R.bilateral ? R.effRows.length : 1, mEach = Math.abs(R.mEff) / n;
    effRow = `<tr class="eff"><td><span style="color:var(--effort)">●</span> <span>${esc(eff.st.info.name)}${R.bilateral ? ' ×' + n : ''}</span></td><td class="num">${fmt(r.length() * 100, 1)}</td><td class="num">${R.ok ? fmt(Math.abs(R.F) * up.length(), 1) : '0'}</td><td class="num">${fmt(th / DEG)}°</td><td class="num">${R.ok ? fmt(Math.abs(R.tau) / n, 2) : '0'}</td></tr>`;
    effNote = `Effort: r⊥ = r · sin θ = ${fmt(r.length() * 100, 1)} × sin ${fmt(th / DEG)}° = <span class="mono">${fmt(mEach * 100, 1)} cm</span>. ${R.ok ? `Balance: F = τ<sub>load</sub> ÷ r⊥ = ${fmt(Math.abs(R.tau), 2)} ÷ ${fmt(Math.abs(R.mEff), 4)} = <span class="mono">${fmt(Math.abs(R.F))} N</span>${R.bilateral ? ' per side' : ''}.` : 'It pulls the same way as the load, so it relaxes.'}`;
  }
  return `<div><div class="plain-label">Full working · ${term('Torque', 'τ')} = r · F · sin θ in the ${esc(R.dof.plane.toLowerCase())} plane</div>
  <table class="ma"><thead><tr><th>Force</th><th class="num">r cm</th><th class="num">F N</th><th class="num">θ</th><th class="num">τ N·m</th></tr></thead><tbody>
  ${rows.join('')}<tr><td>Total load torque</td><td></td><td></td><td></td><td class="num">${fmt(Math.abs(R.tau), 2)}</td></tr>${effRow}</tbody></table>
  <p class="small-note" style="margin-top:8px">r runs from the joint centre to where the force acts; θ is the angle between r and the force, both seen in the plane of motion. ${effNote}${R.JRF ? ` ${term('Joint reaction force')} ≈ <span class="mono">${fmt(R.JRF)} N</span> (${fmt(R.JRF / (MECH.mass * G), 1)}× body weight).` : ''}</p></div>`;
}
function maTable(R) {
  if (!R || R.none || !R.rows) return `<p class="small-note">${esc(R?.none || 'Choose a joint first.')}</p>`;
  const J = R.J, sideTxt = J.central ? '' : ` (${sideName(R.side).toLowerCase()})`;
  return workingHTML(R) + `<div><div class="plain-label">${esc(J.name)}${sideTxt} · ${esc(R.dof.pos)} / ${esc(R.dof.neg)} · every muscle crossing the joint</div>
  <table class="ma"><thead><tr><th>Muscle</th><th class="num">${term('Moment arm', 'r⊥')}</th><th class="num">Shared</th><th class="num">of max</th></tr></thead><tbody>
  ${R.rows.map(r => `<tr class="${R.effRows.includes(r) ? 'eff' : ''}"><td><span>${esc(structName(r.st))}</span><div class="role">${esc(r.role)} · ${r.shared > 0.5 ? 'working' : 'relaxed'}</div></td>
    <td class="num">${fmt(Math.abs(r.m) * 100, 1)} cm</td><td class="num">${r.shared > 0.5 ? fmt(r.shared) + ' N' : '0 N'}</td><td class="num">${r.shared > 0.5 ? fmt(r.shared / r.cap * 100) + '%' : '—'}</td></tr>`).join('')}
  </tbody></table>
  <p class="small-note" style="margin-top:8px">"Shared" splits the needed torque so that Σ(F/F<sub>max</sub>)² is smallest, a classic optimisation estimate of how the nervous system shares work. Muscles turning the joint the wrong way stay at 0 N.</p></div>`;
}
function mechTab(st) {
  let html = '';
  if (st.kind === 'muscle' && st.info.fmax) {
    const rows = [];
    for (const jk of JOINT_ORDER) {
      const J = JOINTS[jk], side = J.central ? 'C' : st.side;
      if (!J.central && side !== st.side) continue;
      for (const d of J.dofs) {
        if (d.axis === 'grip') continue;
        const pv = frameOf(d.pivot || J.pivot, side), ax = dofAxisWorld(pv, d.k); if (!ax) continue;
        if (d.axis === 'pron') ax.multiplyScalar(-(side === 'R' ? -1 : 1));
        const arm = muscleArm(st, pv, wpos(pv), ax, d.k, 'distal'); if (!arm || Math.abs(arm.m) < 2e-4) continue;
        rows.push({ J, jk, d, m: arm.m });
      }
    }
    const best = {}; for (const r of rows) if (!(Math.abs(best[r.jk]?.m) >= Math.abs(r.m))) best[r.jk] = r;   // the movement of each joint it has the most leverage on
    const fl = forceLength(st.sweeps.slice().sort((a, b) => (b.slip?.share || 0) - (a.slip?.share || 0))[0]);
    html += `<div><div class="plain-label">Joints it crosses, in this pose</div><table class="ma"><thead><tr><th>Joint</th><th>Action now</th><th class="num">r⊥</th></tr></thead><tbody>
      ${rows.map(r => `<tr><td>${esc(r.J.name)}</td><td>${esc(r.m > 0 ? r.d.pos : r.d.neg)}<div class="role">${esc(r.d.plane)} plane</div></td><td class="num">${fmt(Math.abs(r.m) * 100, 1)} cm</td></tr>`).join('') || '<tr><td colspan="3">No modelled joint.</td></tr>'}
      </tbody></table>
      <div class="d-actions">${Object.values(best).map(r => `<button class="btn" data-do="lab" data-move="${r.jk}.${r.d.k}">Move the ${esc(r.J.name.toLowerCase())}</button>`).join('')}</div></div>
    <div><div class="plain-label">${term('Force–length relationship', 'Force–length')} · main part</div>${flChart(fl.SL, fl.f)}
      <p class="small-note" style="margin-top:6px">Muscle path ${fmt(fl.L * 100, 1)} cm against ${fmt(fl.Lopt * 100, 1)} cm at mid-range. Available active force <span class="mono">${fmt(fl.f * 100)}%</span> of ${fmt(st.info.fmax)} N.</p></div>`;
  } else if (st.kind === 'bone') {
    const j = mainMove(st)?.joint;
    html += j ? `<div class="note"><h4>Joint for this bone</h4>${esc(JOINTS[j].full)}: ${esc(JOINTS[j].type)}.</div>` : '';
  } else html += `<p class="small-note">This part does not turn a joint in this model. The table below is for the ${esc(JOINTS[MECH.joint].name.toLowerCase())}.</p>`;
  return html + maTable(MR);
}
function svgSarcomere(SL) {
  const W = 320, H = 150, cx = W / 2, sc = 62, half = SL / 2 * sc, my = 1.65 / 2 * sc, ac = 1.27 * sc;
  let s = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Sarcomere at ${fmt(SL, 2)} micrometres">`;
  const z1 = cx - half, z2 = cx + half;
  for (const yy of [44, 62, 80, 98]) {
    s += `<line x1="${z1}" x2="${z1 + ac}" y1="${yy}" y2="${yy}" stroke="#8fc3e0" stroke-width="2"/><line x1="${z2}" x2="${z2 - ac}" y1="${yy}" y2="${yy}" stroke="#8fc3e0" stroke-width="2"/>`;
  }
  for (const yy of [53, 71, 89]) {
    s += `<rect x="${cx - my}" y="${yy - 3}" width="${my * 2}" height="6" rx="3" fill="#c0362f"/>`;
    for (let k = -6; k <= 6; k++) if (Math.abs(k) > 0) s += `<line x1="${cx + k * my / 7}" x2="${cx + k * my / 7 + (k > 0 ? 4 : -4)}" y1="${yy - 3}" y2="${yy - 8}" stroke="#e58a7f" stroke-width="1"/>`;
  }
  s += `<line x1="${z1}" x2="${z1}" y1="34" y2="108" stroke="#fff" stroke-width="2.5"/><line x1="${z2}" x2="${z2}" y1="34" y2="108" stroke="#fff" stroke-width="2.5"/><line x1="${cx}" x2="${cx}" y1="38" y2="104" stroke="#fff" stroke-opacity=".45" stroke-dasharray="2 3"/>`;
  const Iband = Math.max(0, SL - 1.65), Hz = Math.max(0, SL - 2 * 1.27);
  s += `<text x="${z1}" y="26" fill="#fff" font-size="11" text-anchor="middle">Z-disc</text><text x="${z2}" y="26" fill="#fff" font-size="11" text-anchor="middle">Z-disc</text><text x="${cx}" y="30" fill="#bdbdc0" font-size="11" text-anchor="middle">M-line</text>
    <line x1="${cx - my}" x2="${cx + my}" y1="118" y2="118" stroke="#c0362f"/><text x="${cx}" y="132" fill="#e58a7f" font-size="11" text-anchor="middle">A-band 1.65 µm (constant)</text>
    <text x="${z1 + 2}" y="146" fill="#8fc3e0" font-size="11">I-band ${fmt(Iband / 2, 2)} µm each side · H-zone ${fmt(Hz, 2)} µm</text></svg>`;
  return s;
}
const svgOsteon = () => {
  let s = `<svg viewBox="0 0 320 170" role="img" aria-label="Osteon cross-section"><rect width="320" height="170" fill="#1a191d"/>`;
  for (let r = 70; r > 8; r -= 9) s += `<circle cx="110" cy="85" r="${r}" fill="none" stroke="#e6dcc3" stroke-opacity="${0.35 + (70 - r) / 140}" stroke-width="3"/>`;
  s += `<circle cx="110" cy="85" r="8" fill="#c0362f"/>`;
  for (let k = 0; k < 26; k++) { const a = k * 0.73, r = 18 + (k % 6) * 9; const x = 110 + Math.cos(a) * r, y = 85 + Math.sin(a) * r; s += `<ellipse cx="${x}" cy="${y}" rx="3.2" ry="1.8" fill="#2a2420" transform="rotate(${a * 57.3} ${x} ${y})"/><line x1="${x}" y1="${y}" x2="${110 + Math.cos(a) * (r - 6)}" y2="${85 + Math.sin(a) * (r - 6)}" stroke="#2a2420" stroke-width=".8"/>`; }
  s += `<line x1="110" y1="85" x2="200" y2="40" stroke="#bdbdc0"/><text x="204" y="44" fill="#fff" font-size="11">Central (Haversian) canal</text>
  <line x1="150" y1="70" x2="200" y2="70" stroke="#bdbdc0"/><text x="204" y="74" fill="#fff" font-size="11">Lamellae (rings of collagen</text><text x="204" y="88" fill="#fff" font-size="11">and mineral)</text>
  <line x1="138" y1="104" x2="200" y2="112" stroke="#bdbdc0"/><text x="204" y="116" fill="#fff" font-size="11">Lacunae with osteocytes,</text><text x="204" y="130" fill="#fff" font-size="11">linked by canaliculi</text>
  <text x="12" y="162" fill="#8f9197" font-size="11">One osteon ≈ 0.2 mm across. Compact bone is built of millions.</text></svg>`;
  return s;
};
const svgNerve = () => {
  let s = `<svg viewBox="0 0 320 170" role="img" aria-label="Peripheral nerve cross-section"><rect width="320" height="170" fill="#1a191d"/><circle cx="105" cy="85" r="72" fill="#f5d572" fill-opacity=".18" stroke="#f0bf2e" stroke-width="3"/>`;
  const fas = [[80, 62, 22], [130, 66, 20], [92, 112, 20], [138, 110, 17], [60, 98, 12]];
  for (const [x, y, r] of fas) { s += `<circle cx="${x}" cy="${y}" r="${r}" fill="#2b2716" stroke="#f0bf2e" stroke-width="1.6"/>`; for (let k = 0; k < r * 1.6; k++) { const a = k * 2.4, rr = Math.sqrt(k / (r * 1.6)) * (r - 4); s += `<circle cx="${x + Math.cos(a) * rr}" cy="${y + Math.sin(a) * rr}" r="1.6" fill="#f6e2a0" stroke="#7a6420" stroke-width=".6"/>`; } }
  s += `<circle cx="112" cy="88" r="3" fill="#e0352f"/><line x1="170" y1="40" x2="206" y2="40" stroke="#bdbdc0"/><text x="210" y="44" fill="#fff" font-size="11">Epineurium (outer sheath)</text>
  <line x1="150" y1="66" x2="206" y2="72" stroke="#bdbdc0"/><text x="210" y="76" fill="#fff" font-size="11">Fascicle + perineurium</text>
  <line x1="141" y1="108" x2="206" y2="104" stroke="#bdbdc0"/><text x="210" y="108" fill="#fff" font-size="11">Axons in myelin</text><text x="210" y="122" fill="#fff" font-size="11">(endoneurium around each)</text>
  <line x1="115" y1="88" x2="206" y2="138" stroke="#bdbdc0"/><text x="210" y="142" fill="#fff" font-size="11">Vasa nervorum</text></svg>`;
  return s;
};
const svgVessel = kind => {
  const art = kind === 'artery';
  return `<svg viewBox="0 0 320 170" role="img" aria-label="${art ? 'Artery' : 'Vein'} wall layers"><rect width="320" height="170" fill="#1a191d"/>
  <circle cx="95" cy="85" r="68" fill="#d9a743" fill-opacity=".25"/><circle cx="95" cy="85" r="${art ? 60 : 62}" fill="${art ? '#b03a2e' : '#3f5fae'}"/>
  <circle cx="95" cy="85" r="${art ? 34 : 50}" fill="#e8b3a8"/><circle cx="95" cy="85" r="${art ? 31 : 48}" fill="${art ? '#5a1414' : '#1c2444'}"/>
  <line x1="150" y1="40" x2="186" y2="40" stroke="#bdbdc0"/><text x="190" y="44" fill="#fff" font-size="11">Tunica externa (adventitia)</text>
  <line x1="140" y1="70" x2="186" y2="72" stroke="#bdbdc0"/><text x="190" y="76" fill="#fff" font-size="11">Tunica media: ${art ? 'thick smooth' : 'thin smooth'}</text><text x="190" y="90" fill="#fff" font-size="11">muscle${art ? ' and elastic sheets' : ''}</text>
  <line x1="120" y1="108" x2="186" y2="112" stroke="#bdbdc0"/><text x="190" y="116" fill="#fff" font-size="11">Tunica intima (endothelium)</text>
  <text x="190" y="140" fill="#8f9197" font-size="11">${art ? 'Round, thick wall: high pressure.' : 'Thin wall, wide lumen, valves.'}</text>
  <text x="95" y="90" fill="#bdbdc0" font-size="11" text-anchor="middle">lumen</text></svg>`;
};
const svgSkin = () => `<svg viewBox="0 0 320 190" role="img" aria-label="Skin layers"><rect width="320" height="190" fill="#1a191d"/>
  <path d="M0 26 Q20 20 40 26 T80 26 T120 26 T160 26 T200 26" fill="none" stroke="#f3d9c4" stroke-width="10"/>
  <rect x="0" y="31" width="200" height="56" fill="#d7987d"/><rect x="0" y="87" width="200" height="90" fill="#efd27c"/>
  ${[20, 52, 84, 116, 148, 180].map((x, i) => `<ellipse cx="${x}" cy="${118 + (i % 2) * 22}" rx="15" ry="10" fill="#f6e3a3" stroke="#d1b25a"/>`).join('')}
  <path d="M60 8 L62 70" stroke="#3a2a20" stroke-width="2"/><ellipse cx="63" cy="74" rx="5" ry="8" fill="#a8664e"/><ellipse cx="74" cy="56" rx="6" ry="4" fill="#f0e2b0"/>
  <path d="M140 31 q-4 20 4 30 q8 10 -2 22 q-6 8 4 14" fill="none" stroke="#5aa9ff" stroke-width="2"/><circle cx="146" cy="98" r="6" fill="none" stroke="#5aa9ff" stroke-width="2"/>
  <ellipse cx="110" cy="40" rx="4" ry="6" fill="#f0bf2e"/><ellipse cx="178" cy="150" rx="9" ry="12" fill="none" stroke="#f0bf2e" stroke-width="2"/>
  <text x="208" y="28" fill="#fff" font-size="11">Epidermis</text><text x="208" y="62" fill="#fff" font-size="11">Dermis: collagen,</text><text x="208" y="76" fill="#fff" font-size="11">vessels, glands</text>
  <text x="208" y="128" fill="#fff" font-size="11">Hypodermis: fat lobules</text>
  <text x="8" y="186" fill="#8f9197" font-size="10.5">Hair follicle · sebaceous gland · sweat gland (blue) · touch (Meissner) and pressure (Pacinian) receptors (yellow)</text></svg>`;
const svgNeuron = () => `<svg viewBox="0 0 320 150" role="img" aria-label="Motor neuron"><rect width="320" height="150" fill="#1a191d"/>
  ${[[-40, -30], [-50, 5], [-35, 32], [-10, -40], [-15, 40]].map(([dx, dy]) => `<line x1="52" y1="75" x2="${52 + dx}" y2="${75 + dy}" stroke="#e3b6ac" stroke-width="2"/>`).join('')}
  <circle cx="52" cy="75" r="16" fill="#e3b6ac"/><circle cx="52" cy="75" r="6" fill="#7a3c33"/>
  <line x1="68" y1="75" x2="270" y2="75" stroke="#f0bf2e" stroke-width="2"/>
  ${[90, 128, 166, 204, 242].map(x => `<rect x="${x}" y="69" width="30" height="12" rx="6" fill="#f6e2a0" stroke="#c9a23a"/>`).join('')}
  ${[[285, 60], [290, 75], [285, 90]].map(([x, y]) => `<line x1="270" y1="75" x2="${x}" y2="${y}" stroke="#f0bf2e" stroke-width="2"/><circle cx="${x}" cy="${y}" r="4" fill="#f0bf2e"/>`).join('')}
  <text x="20" y="122" fill="#fff" font-size="11">Cell body</text><text x="110" y="58" fill="#fff" font-size="11">Myelin (Schwann cells)</text><text x="122" y="104" fill="#bdbdc0" font-size="11">gaps = nodes of Ranvier</text><text x="262" y="118" fill="#fff" font-size="11">Synapses</text>
  <text x="20" y="142" fill="#8f9197" font-size="11">Signals jump node to node at up to ~120 m/s.</text></svg>`;
function microTab(st) {
  let html = '';
  if (NAV.level === 3 && NAV.sliceList.length) {
    html += `<div><div class="plain-label">In this cut (${NAV.sliceList.length})</div><div class="list slice-list">${NAV.sliceList.map(o => `<button data-sid="${o.id}"><span class="dot" style="background:${LAYER_HEX[o.layer]}"></span><span class="nm">${esc(structName(o))}</span><span class="meta">${kindOf(o)}</span></button>`).join('')}</div></div>`;
  } else if (NAV.level === 2) html += `<div class="note"><b>See inside</b> cuts it open: the cut face shows what is drawn below.</div>`;
  if (st.kind === 'muscle') {
    const sw = st.sweeps.slice().sort((a, b) => (b.slip?.share || 0) - (a.slip?.share || 0))[0];
    const fl = sw ? forceLength(sw) : { SL: 2.7, f: 1 };
    html += `<div class="micro"><div class="plain-label">Live ${term('Sarcomere', 'sarcomere')} of this muscle</div>${svgSarcomere(fl.SL)}<p class="cap">Muscle → fascicle (seen on the cut face) → fibre (one cell, 10–100 µm wide) → myofibril (1–2 µm) → sarcomere. Actin (blue) slides over myosin (red). Now ${fmt(fl.SL, 2)} µm: ${fmt(fl.f * 100)}% of peak active force.</p></div>`;
  } else if (st.mats.some(m => m.userData.tissue === TISSUE.bone)) html += `<div class="micro"><div class="plain-label">Compact bone: the osteon</div>${svgOsteon()}<p class="cap">Long bones: a thin outer skin (periosteum), a ring of compact bone, a medullary cavity with yellow marrow, and spongy (trabecular) bone with red marrow at the ends, where blood cells are made.</p></div>`;
  else if (st.kind === 'nerve' && st.base !== 'eyeball') html += st.base === 'brain' || st.base === 'spinalCord' ? `<div class="micro"><div class="plain-label">The neuron</div>${svgNeuron()}<p class="cap">Grey matter holds cell bodies; white matter holds myelinated axons. In the cord grey matter is inside (an H shape), in the brain it is the outer cortex.</p></div>` : `<div class="micro"><div class="plain-label">Peripheral nerve in cross-section</div>${svgNerve()}<p class="cap">A nerve is a cable of fascicles. Each fascicle is a bundle of axons; myelin speeds conduction.</p></div>`;
  else if (st.kind === 'artery' || st.kind === 'vein') html += st.base === 'heart' ? `<div class="micro"><div class="plain-label">Heart wall</div><p class="cap">From inside to outside: endocardium, myocardium (the thick muscle), epicardium, all within the pericardial sac.</p></div>` : `<div class="micro"><div class="plain-label">${st.kind === 'artery' ? 'Artery' : 'Vein'} wall</div>${svgVessel(st.kind)}<p class="cap">Cut open in the section, the lumen shows as a dark hole inside the wall.</p></div>`;
  else if (st.kind === 'skin') html += `<div class="micro"><div class="plain-label">Skin layers</div>${svgSkin()}<p class="cap">Epidermal strata from deep to surface: basale, spinosum, granulosum, (lucidum on palms and soles), corneum. "Come, Let's Get Sun Burned" lists them from the top.</p></div>`;
  return html;
}
const TABS = { anat: 'About', mech: 'How it works', micro: 'Up close' };
function renderDrawer() {
  const el = $('#drawerBody'), st = STRUCT.get(NAV.sel);
  if (!st || NAV.level < 2) {
    const working = MECH.show && (OPTS.numbers || LESSON.on) ? maTable(MR) : '';
    if (NAV.level === 1 && NAV.region) {
      const list = [...STRUCT.values()].filter(o => o.region === NAV.region).sort((a, b) => LAYER_ORDER[a.layer] - LAYER_ORDER[b.layer] || structName(a).localeCompare(structName(b)));
      const groups = {}; list.forEach(o => (groups[o.layer] = groups[o.layer] || []).push(o));
      el.innerHTML = `<div class="d-head"><div class="d-kind"><span class="chip">Region</span><span>${list.length} parts</span></div><h2 class="d-title">${esc(REGIONS[NAV.region].name)}</h2></div>
        <div class="d-body">${working}<p class="plain">Pick a part here, or ${PRESS.toLowerCase()} it on the model.</p>
        ${Object.entries(groups).map(([k, arr]) => `<div><div class="plain-label">${LAYERS.find(l => l.key === k).name} · ${arr.length}</div><div class="list">${arr.map(o => `<button data-sid="${o.id}"><span class="dot" style="background:${LAYER_HEX[o.layer]}"></span><span class="nm">${esc(structName(o))}</span><span class="meta"></span></button>`).join('')}</div></div>`).join('')}</div>`;
    } else {
      const counts = {}; for (const o of STRUCT.values()) counts[o.layer] = (counts[o.layer] || 0) + 1;
      el.innerHTML = `<div class="d-head"><div class="d-kind"><span class="chip">Overview</span><span>Anatomical position</span></div><h2 class="d-title">The human body, layer by layer</h2></div>
        <div class="d-body">${working}
          <p class="plain">A model you can take apart: ${counts.bone} bones, ${counts.muscle} muscles, ${counts.nerve} nerves and ${counts.artery + counts.vein} vessels. Every joint moves, and the forces are worked out as it does.</p>
          ${factRows([
            ['Adult skeleton', '<span class="mono">206</span> bones: 80 axial, 126 appendicular'],
            ['Muscles', 'about <span class="mono">600</span> skeletal muscles; ~40% of body mass'],
            ['Surface area', `<span class="mono">${fmt(bsa(), 2)} m²</span> of skin (Du Bois, ${fmt(MECH.height)} cm, ${fmt(MECH.mass)} kg)`],
            ['Blood', `about <span class="mono">${fmt(MECH.mass * 0.07, 1)} L</span> (7% of body mass)`],
            ['Nerves', '31 pairs of spinal nerves, 12 pairs of cranial nerves'],
          ])}
        </div>`;
    }
  } else {
    const I = st.info || {};
    el.innerHTML = `<div class="d-head">
      <div class="d-kind"><span class="chip"><i style="background:${LAYER_HEX[st.layer]}"></i>${esc(kindOf(st))}</span><span>${[st.side !== 'C' && sideName(st.side) + ' side', I.group && esc(I.group)].filter(Boolean).join(' · ')}</span></div>
      <h2 class="d-title">${esc(structName(st))}</h2>${I.latin ? `<div class="d-latin">${esc(I.latin)}</div>` : ''}
      <div class="d-actions">${partButtons(st)}</div></div>
      <div class="tabs" role="tablist">${Object.entries(TABS).map(([k, t]) => `<button role="tab" data-tab="${k}" aria-selected="${DRAWER_TAB === k}">${t}</button>`).join('')}</div>
      <div class="d-body" id="dBody">${DRAWER_TAB === 'anat' ? anatomyTab(st) : DRAWER_TAB === 'mech' ? mechTab(st) : microTab(st)}</div>`;
    el.querySelectorAll('[data-tab]').forEach(b => b.addEventListener('click', () => { DRAWER_TAB = b.dataset.tab; renderDrawer(); el.querySelector(`[data-tab="${DRAWER_TAB}"]`)?.focus({ preventScroll: true }); }));
  }
  el.querySelectorAll('[data-sid]').forEach(b => b.addEventListener('click', () => { uncover(); select(b.dataset.sid, { keepSection: true }); }));
  el.querySelectorAll('[data-goto]').forEach(b => b.addEventListener('click', () => { uncover(); select(b.dataset.goto); }));
}

// ─── Joint panel ──────────────────────────────────────────────────────────
function crossingMuscles(J, side) {
  const out = new Map();
  for (const d of J.dofs) {
    if (d.axis === 'grip') continue;
    const pv = frameOf(d.pivot || J.pivot, J.central ? 'C' : side);
    for (const st of STRUCT.values()) {
      if (st.kind !== 'muscle' || !st.info.fmax) continue;
      if (!J.central && st.side !== side) continue;
      if (J.central && st.side === 'L' && STRUCT.has(st.base + '.R')) continue;
      if (st.sweeps.some(sw => { const an = sw.anchors; for (let i = 0; i < an.length - 1; i++) if (isDesc(an[i], pv) !== isDesc(an[i + 1], pv)) return true; return false; })) out.set(st.base, st.info.name);
    }
  }
  return [...out.entries()].sort((a, b) => a[1].localeCompare(b[1]));
}
function renderHUD() {
  const J = JOINTS[MECH.joint], side = J.central ? 'C' : MECH.side;
  $('#jointSel').innerHTML = JOINT_ORDER.map(k => `<option value="${k}" ${k === MECH.joint ? 'selected' : ''} title="${esc(JOINTS[k].full)}">${esc(JOINTS[k].name)}</option>`).join('');
  $('#sideSeg').innerHTML = J.central ? '' : ['R', 'L'].map(k => `<button data-side="${k}" aria-pressed="${MECH.side === k}">${sideName(k)}</button>`).join('');
  $('#chainSeg').innerHTML = J.closed ? [['open', 'Open chain'], [J.closed.key, J.closed.label]].map(([k, t]) => `<button data-sc="${k}" aria-pressed="${MECH.scenario === k}">${t}</button>`).join('') : '';
  const vals = POSE[side][MECH.joint];
  const closed = J.closed && MECH.scenario === J.closed.key;
  if (closed) MECH.dof = J.closed.dof;
  if (!J.dofs.some(d => d.k === MECH.dof)) MECH.dof = J.dofs[0].k;
  $('#poseCol').innerHTML = `<h3><span>Pose · ${esc(J.name)}${J.central ? '' : ' (' + sideName(side).toLowerCase() + ')'}</span><span>${term('Range of motion', 'ROM')}</span></h3>
    ${J.dofs.map(d => {
      const zero = (0 - d.min) / (d.max - d.min) * 100;
      return `<div class="dof ${d.k === MECH.dof ? 'active' : ''}" data-dof="${d.k}">
        <div class="top"><span class="way" id="dw-${d.k}"></span><span class="plane"><i style="display:inline-block;width:6px;height:6px;border-radius:50%;background:${PLANE_HEX[d.plane]};margin-right:4px;vertical-align:1px"></i>${d.plane}</span><span class="val" id="dv-${d.k}"></span></div>
        <div class="rangewrap"><input type="range" id="ds-${d.k}" min="${d.min}" max="${d.max}" step="1" value="${vals[d.k]}" aria-label="${d.say.join(' / ')}">${zero > 0 && zero < 100 ? `<span class="zero" style="left:calc(${zero}% + ${0.5 - zero / 100} * var(--thumb))"></span>` : ''}</div>
        <div class="norm">${esc(d.norm)}</div></div>`;
    }).join('')}
    ${MECH.joint === 'shoulder' ? '<div class="norm" id="rhythm" style="margin-top:2px"></div>' : ''}
    ${J.ext && !(closed && !J.closed.loads.some(k => k.startsWith('ext'))) ? `<div class="dof"><div class="top"><span class="name">${esc(J.ext.label)}</span><span class="val" id="extV"></span></div><input type="range" id="extS" min="0" max="${J.ext.max}" step="0.5" value="${MECH.ext[MECH.joint]}" aria-label="${esc(J.ext.label)}"></div>` : ''}
    <div class="dof mass"><div class="top"><span class="name">Body mass</span><span class="val" id="massV"></span></div><input type="range" id="massS" min="40" max="130" step="1" value="${MECH.mass}" aria-label="Body mass"></div>`;
  const effOpts = crossingMuscles(J, MECH.side);
  $('#torqueCol').innerHTML = `<h3><span>${term('Torque')} balance</span><select class="selectbox" id="effSel" aria-label="Effort muscle" style="height:26px;font-size:12px"><option value="auto">Effort: strongest that can hold</option>${effOpts.map(([b, n]) => `<option value="${b}" ${MECH.effort === b ? 'selected' : ''}>Effort: ${esc(n)}</option>`).join('')}</select></h3>
    <div id="answer"></div>`;
  $('#leverCol').innerHTML = `<h3><span>${term('Lever')} arms, drawn to scale</span></h3><svg id="leverSvg" viewBox="0 0 300 118" role="img" aria-label="Lever diagram"></svg><div id="leverTxt"></div>`;
  // wire up
  $('#sideSeg').querySelectorAll('[data-side]').forEach(b => b.addEventListener('click', () => { MECH.side = b.dataset.side; renderHUD(); MECH_DIRTY = true; $(`#sideSeg [data-side="${MECH.side}"]`)?.focus(); showJoint(); }));
  $('#chainSeg').querySelectorAll('[data-sc]').forEach(b => b.addEventListener('click', () => { MECH.scenario = b.dataset.sc; MECH.effort = MECH.scenario === 'open' ? (J.effort[MECH.dof] || 'auto') : J.closed.effort; renderHUD(); MECH_DIRTY = true; $(`#chainSeg [data-sc="${MECH.scenario}"]`)?.focus(); }));
  J.dofs.forEach(d => {
    const inp = $('#ds-' + d.k);
    const act = () => { gsap.killTweensOf(POSE[side][MECH.joint]); if (MECH.dof !== d.k && !closed) { MECH.dof = d.k; if (J.effort[d.k]) MECH.effort = J.effort[d.k]; document.querySelectorAll('.dof').forEach(x => x.classList.toggle('active', x.dataset.dof === d.k)); const es = $('#effSel'); if (es) es.value = MECH.effort; } };
    inp.addEventListener('input', () => { act(); POSE[side][MECH.joint][d.k] = +inp.value; applyPose(); syncHUD(); });
    inp.addEventListener('pointerdown', act); inp.addEventListener('focus', act);
  });
  $('#extS')?.addEventListener('input', e => { MECH.ext[MECH.joint] = +e.target.value; MECH_DIRTY = true; syncHUD(); });
  $('#massS').addEventListener('input', e => {
    MECH.mass = +e.target.value;
    setBuild(MECH.mass); updateSoft(true);   // the body fills out or slims down with the slider
    MECH_DIRTY = true; syncHUD();
    if (STRUCT.get(NAV.sel)?.kind === 'skin') { const sc = $('#drawerBody').scrollTop; renderDrawer(); $('#drawerBody').scrollTop = sc; }
  });
  $('#effSel').addEventListener('change', e => { MECH.effort = e.target.value; MECH_DIRTY = true; });
  syncHUD();
}
function aimLab(joint, side, o = {}) {   // set the panel to a joint: its first movement, or the one asked for
  const J = JOINTS[joint]; MECH.joint = joint; if (!J.central && /[RL]/.test(side)) MECH.side = side;
  MECH.scenario = o.scenario || 'open'; MECH.dof = o.dof || J.dofs[0].k; MECH.effort = o.effort || J.effort[MECH.dof] || 'auto';
  if (o.load != null) MECH.ext[joint] = o.load;
  renderHUD(); MECH_DIRTY = true;
}
function setHudCollapsed(c) {   // the arrows and the protractor come and go with the panel, but a lesson about a joint keeps them
  hudEl.classList.toggle('collapsed', c); MECH.show = !c || LESSON.on && LESSON.lab; MECH_DIRTY = true; syncChrome();
}
function showNumbers(on) {
  OPTS.numbers = on; hudEl.classList.toggle('simple', !on); $('#hudMore').textContent = on ? 'Hide the numbers' : 'Show the numbers'; MECH_DIRTY = true;
}
function openLab(move) {   // move: 'joint.dof', for another movement than the one that shows the picked part best
  const held = guideEl.contains(document.activeElement);
  uncover();
  if (move) { const [joint, dof] = move.split('.'), st = STRUCT.get(NAV.sel); aimLab(joint, st.side, { dof, effort: st.base }); }
  else if (!led()) aimHere();
  setHudCollapsed(false); if (held) $('#jointSel').focus({ preventScroll: true });   // the guide is gone
  if (!led()) showJoint();
}
function closeLab() {
  const held = hudEl.contains(document.activeElement);
  endDemo(); setHudCollapsed(true); if (!led()) frameLevel();
  if (held) guideEl.querySelector('[data-do="lab"]')?.focus({ preventScroll: true });
}
// Turn to the joint in the panel and move it there and back once: the slider goes along, and so explains itself.
const SEEN_FROM = { Sagittal: [1, 0.15, 0.4], Frontal: [0.1, 0.1, 1], Transverse: [0.35, 0.45, 1] };   // where each kind of movement shows best
function showJoint() {
  const J = JOINTS[MECH.joint], k = J.central ? 'C' : MECH.side, pose = POSE[k][MECH.joint], d = J.dofs.find(d => d.k === MECH.dof), region = regionFor(J.region, MECH.side);
  for (const t of gsap.getTweensOf(pose)) t.totalProgress(1);   // whatever still moves it arrives first
  const st = STRUCT.get(NAV.sel), own = st && (J.central || st.side === MECH.side) && (mainMove(st)?.joint === MECH.joint || MECH.effort === st.base);
  const inView = st ? own : NAV.region === region || J.central && REGION_JOINT[NAV.region] === MECH.joint;   // round a picked part the rest of the limb is hardly drawn
  if (!inView) focusRegion(region, false);
  const pv = frameOf(d.pivot || J.pivot, k), box = NAV.level >= 2 ? structBox(STRUCT.get(NAV.sel)) : new THREE.Box3(), from = pose[d.k], to = from + 0.7 * (d.max - from >= from - d.min ? d.max - from : d.min - from);
  for (const v of [to, from]) { pose[d.k] = v; applyPose(); box.union(_box2.setFromObject(pv)); }   // room for all that moves
  box.union(_box2.setFromCenterAndSize(wpos(pv), V(1, 1, 1).multiplyScalar(_box2.getSize(V()).length())));   // and for what it hangs on
  const [x, y, z] = SEEN_FROM[d.plane]; if (NAV.level < 3) frameBox(box, [k === 'R' ? -x : x, y, z], 28);
  if (!CALM.matches) gsap.to(pose, { id: 'demo', [d.k]: to, duration: 1.1, delay: 0.7, ease: 'sine.inOut', yoyo: true, repeat: 1, onUpdate: () => { applyPose(); syncHUD(); } });
}
$('#jointSel').addEventListener('change', e => { aimLab(e.target.value); showJoint(); });
$('#hudClose').addEventListener('click', closeLab);
$('#hudMore').addEventListener('click', () => showNumbers(!OPTS.numbers));
function movement(d, back) {   // in everyday words, then by its name
  const t = back ? d.neg : d.pos, k = { 'Radial deviation': 'Abduction', 'Ulnar deviation': 'Adduction', 'Finger flexion': 'Flexion' }[t] || t, name = t.toLowerCase().replace(/^(right|left) | to the (right|left)$/, '');
  return `<span class="name">${d.say[+back]}</span><span class="aka">${GLOSSARY[k] ? term(k, name) : esc(name)}</span>`;
}
function syncHUD() {
  const J = JOINTS[MECH.joint], side = J.central ? 'C' : MECH.side, vals = POSE[side][MECH.joint];
  for (const d of J.dofs) {
    const v = Math.round(vals[d.k]), way = $('#dw-' + d.k), inp = $('#ds-' + d.k), back = v < 0;
    if (way.back !== back) { way.back = back; way.innerHTML = movement(d, back); }
    $('#dv-' + d.k).textContent = `${Math.abs(v)}°`;
    if (document.activeElement !== inp) inp.value = v;
  }
  if (MECH.joint === 'shoulder' && $('#rhythm')) {
    const A = vals.abd, F = vals.flex, sc = (Math.max(0, A - 30) + Math.max(0, F - 60)) / 3;
    $('#rhythm').innerHTML = `${term('Scapulohumeral rhythm')}: glenohumeral <span class="mono">${fmt(A - Math.max(0, A - 30) / 3)}°</span> abduction, <span class="mono">${fmt(F - Math.max(0, F - 60) / 3)}°</span> flexion · scapula <span class="mono">${fmt(sc)}°</span> upward rotation`;
  }
  if ($('#extV')) $('#extV').textContent = `${fmt(MECH.ext[MECH.joint], 1)} kg`;
  if ($('#massV')) $('#massV').textContent = `${fmt(MECH.mass)} kg · ${fmt(MECH.mass * G)} N`;
}
function leverSVG(R) {
  const svg = $('#leverSvg'); if (!svg) return;
  if (!R || R.none || !R.lever || Math.abs(R.tau) < 0.03) {
    const lines = (R?.none || (Math.abs(R?.tau) >= 0.03 && R.noLever) || 'No load in this plane').match(/.{1,42}(\s|$)/g);   // SVG text does not wrap
    svg.innerHTML = lines.map((t, i) => `<text x="150" y="${60 + (i - (lines.length - 1) / 2) * 16}" fill="#8f9197" font-size="12" text-anchor="middle">${esc(t.trim())}</text>`).join(''); $('#leverTxt').innerHTML = ''; return; }
  let { e, l, cls, along } = R.lever;
  // open chain: draw the same perpendicular moment arms the summary quotes, as long as their order still shows this lever class
  if (!R.closed) {
    const mE = Math.abs(R.mEff) / (R.bilateral ? R.effRows.length : 1), mL = R.loadArm;
    if (mE > 1e-4 && mL > 1e-4 && (cls === 1 || (cls === 3) === (mE < mL))) { e = cls === 1 ? -mE : mE; l = mL; along = false; }
  }
  const ec = e * 100, lc = l * 100;
  const lo = Math.min(0, ec), hi = Math.max(lc, ec), pad = 26, W = 300, x = v => pad + (v - lo) / Math.max(hi - lo, 1e-3) * (W - 2 * pad);
  const by = 58, up = cls !== 1;
  const xe = x(ec), xl = x(lc), xf = x(0), tx = v => clamp(v, 52, W - 52);   // keep labels inside the frame
  const eTxt = `${fmt(Math.abs(ec), 1)} cm`, lTxt = `${fmt(lc, 1)} cm`;
  svg.innerHTML = `
    <line x1="${x(lo) - 6}" x2="${x(hi) + 6}" y1="${by}" y2="${by}" stroke="#e6dcc3" stroke-width="5" stroke-linecap="round"/>
    <path d="M${xf} ${by + 3} L${xf + 10} ${by + 21} L${xf - 10} ${by + 21} Z" fill="#f2f2f3"/>
    <text x="${xf}" y="${by + 35}" fill="#f2f2f3" font-size="11" text-anchor="middle">Fulcrum</text>
    <line x1="${xl}" x2="${xl}" y1="${by + 4}" y2="${by + 40}" stroke="#5aa9ff" stroke-width="2.5"/><path d="M${xl - 6} ${by + 32} L${xl} ${by + 44} L${xl + 6} ${by + 32} Z" fill="#5aa9ff"/>
    <text x="${tx(xl)}" y="${by + 56}" fill="#5aa9ff" font-size="12" text-anchor="middle">Load ${lTxt}</text>
    ${up ? `<line x1="${xe}" x2="${xe}" y1="${by - 4}" y2="${by - 38}" stroke="#ff7a3d" stroke-width="2.5"/><path d="M${xe - 6} ${by - 30} L${xe} ${by - 42} L${xe + 6} ${by - 30} Z" fill="#ff7a3d"/>`
          : `<line x1="${xe}" x2="${xe}" y1="${by - 40}" y2="${by - 4}" stroke="#ff7a3d" stroke-width="2.5"/><path d="M${xe - 6} ${by - 12} L${xe} ${by} L${xe + 6} ${by - 12} Z" fill="#ff7a3d"/>`}
    <text x="${tx(xe)}" y="${by - 46}" fill="#ff7a3d" font-size="12" text-anchor="middle">Effort ${eTxt}</text>`;
  const names = { 1: 'fulcrum in the middle', 2: 'load in the middle', 3: 'effort in the middle' };
  const ex = { 1: 'A see-saw.', 2: 'A wheelbarrow.', 3: 'Tweezers: speed and range over force.' };
  const ma = Math.abs(ec) / Math.max(lc, 1e-6);
  $('#leverTxt').innerHTML = `<div class="class-line">${term('Class ' + cls + ' lever')} <span>· ${names[cls]}</span></div>
    <div class="class-note">${ex[cls]} ${term('Mechanical advantage', 'MA')} <span class="mono">${fmt(ma, 2)}</span>${R.closed?.fulcrum === 'mtHeads' ? ` here, <span class="mono">${fmt(Math.abs(R.mEff) / Math.max(R.loadArm, 1e-6), 2)}</span> about the ankle` : ''}.${along ? ' Distances here are measured along the bone.' : ''}</div>`;
}
function answerHTML(R) {
  if (!R || R.none) return `<p class="small-note">${esc(R?.none || '')}</p>`;
  const J = R.J, dof = R.dof, eff = R.effRows[0], effName = eff ? eff.st.info.name : 'No muscle';
  const tauAbs = Math.abs(R.tau), toward = R.tau > 0 ? dof.pos : dof.neg;
  const formula = `<div class="eq">τ<sub>load</sub> = Σ r·F·sin θ = <b>${fmt(tauAbs, 2)} N·m</b> towards ${esc(toward.toLowerCase())}${R.ok ? `<br>F = τ ÷ r⊥ = ${fmt(tauAbs, 2)} ÷ ${fmt(Math.abs(R.mEff), 3)} m = <b>${fmt(Math.abs(R.F))} N</b>` : ''}</div><button class="linkbtn" data-showwork>Show the full working</button>`;
  if (tauAbs < 0.03) {
    const why = !R.groups.length ? 'No external load acts about this axis in this model. The table under How it works still lists every muscle\'s moment arm.'
      : Math.abs(R.ax.y) > 0.9 ? 'Gravity pulls straight down, parallel to this axis, so it cannot twist the joint. Rotators only work against resistance.'
      : 'The load hangs straight in line with the joint, so its moment arm and torque are almost zero. Move a slider to load the joint.';
    return `<div class="answer"><span class="big" style="color:#8f9197">0</span><span class="unit">N</span></div><div class="answer-sub">${why}</div>${formula}`;
  }
  if (!R.ok) {
    const working = R.rows.filter(r => r.shared > 0.5).slice(0, 3).map(r => r.st.info.name).join(', ') || 'none modelled';
    return `<div class="answer"><span class="big" style="color:#8f9197">0</span><span class="unit">N · ${esc(effName)} relaxed</span></div><div class="answer-sub">Gravity turns the joint towards ${esc(toward.toLowerCase())}, and ${esc(effName)} pulls the same way, so it is not needed. Working now: ${esc(working)}.</div>${formula}`;
  }
  const F = Math.abs(R.F), W = MECH.mass * G, ext = R.groups.find(g => g.kind === 'ext');
  const pct = R.pct, over = pct > 1;
  return `<div class="answer"><span class="big">${fmt(F)}</span><span class="unit">N${R.bilateral ? ' per side' : ''} · ${esc(effName)}</span></div>
    <div class="answer-sub"><span class="num">${fmt(F / G, 1)} kgf</span> · <span class="num">${fmt(F / W, 2)}×</span> body weight${ext ? ` · <span class="num">${fmt(F / ext.F.length(), 1)}×</span> the external load` : ''}</div>
    <div class="meter ${over ? 'over' : ''}"><i style="width:${clamp(pct * 100, 0, 100)}%"></i></div>
    <div class="small-note">${fmt(pct * 100)}% of its available force${over ? ': too much alone, so other muscles share it' : ''}.</div>${formula}`;
}
const pulls = m => `${m.name} ${/ and |(ors|oids|muscles)$/.test(m.name) ? 'pull' : 'pulls'}`;
function briefText(R) {   // the result in one line, without the measures
  if (!R || R.none) return R?.none || '';
  const eff = R.effRows[0], F = Math.abs(R.F);
  if (Math.abs(R.tau) < 0.03) return !R.groups.length || Math.abs(R.ax.y) > 0.9 ? 'Gravity does not turn the joint this way, so holding it takes no force.' : 'The weight is in line with the joint, so no muscle has to hold it.';
  if (!R.ok || !eff) return `Gravity turns the joint this way by itself${eff ? `, so ${eff.st.info.name} can relax` : ''}.`;
  return `<b>${pulls(eff.st.info)} ${fmt(F)}\u00a0N${R.bilateral ? ' on each side' : ''}</b>, as much as holding ${fmt(F / G, F < 98 ? 1 : 0)}\u00a0kg.`;
}
function findingText(R, html = true) {
  const b = s => html ? `<b>${s}</b>` : s;
  if (!R || R.none) return R?.none || '';
  const J = R.J, eff = R.effRows[0];
  if (Math.abs(R.tau) < 0.03) return !R.groups.length || Math.abs(R.ax.y) > 0.9 ? `${J.name}, ${R.dof.pos.toLowerCase()}: gravity cannot turn the joint about this axis here.` : `${J.name}: the load hangs in line with the joint, so no muscle needs to hold it.`;
  if (!R.ok || !eff) return `${J.name}: gravity turns the joint towards ${(R.tau > 0 ? R.dof.pos : R.dof.neg).toLowerCase()}; the selected muscle can relax.`;
  const F = Math.abs(R.F), W = MECH.mass * G, ext = R.groups.find(g => g.kind === 'ext');
  const mE = Math.abs(R.mEff) / (R.bilateral ? R.effRows.length : 1);
  const ref = ext ? `${fmt(F / ext.F.length(), 1)}× the ${ext.label.toLowerCase().replace(/ \(.*\)/, '')}` : `${fmt(F / W, 2)}× body weight`;
  let s = `${b(`${pulls(eff.st.info)} ${fmt(F)} N${R.bilateral ? ' on each side' : ''}`)}, ${ref}. Its moment arm is ${fmt(mE * 100, 1)} cm against the load's ${fmt(R.loadArm * 100, 1)} cm.`;
  if (R.JRF && (R.closed || MECH.joint === 'trunk')) s += ` Joint load ${fmt(R.JRF / W, 1)}× body weight.`;
  return s;
}
function updateHUDValues() {
  const R = MR;
  $('#finding').innerHTML = OPTS.numbers ? findingText(R) : briefText(R);
  if (!OPTS.numbers) return;   // the rest is hidden; showNumbers() has it filled
  const a = $('#answer');
  if (a) {
    a.innerHTML = answerHTML(R);
    a.querySelector('[data-showwork]')?.addEventListener('click', () => { DRAWER_TAB = 'mech'; setDrawer(true, true); renderDrawer(); $('#drawerBody').scrollTop = 0; });
  }
  leverSVG(R);
}

// ─── Lessons ──────────────────────────────────────────────────────────────
const LESSON = { on: false, L: null, i: 0, at: null, lab: false };   // at: where the step put the model, null while it does, '' to set the scene from the first step; lab: it uses the joint panel
const place = () => `${NAV.level} ${NAV.region} ${NAV.sel}`, led = () => LESSON.on && (LESSON.at ?? place()) === place();   // led: the visitor has not gone off on their own
function neutralPose() {
  for (const joints of Object.values(POSE)) for (const t of Object.values(joints)) gsap.killTweensOf(t);
  resetPose(); applyPose(); updateSoft();   // at once: what comes next frames on the shapes
}
function defaultLayers() {
  Object.assign(LAYER_ON, { skin: true, bone: true, muscle: true, nerve: true, artery: true, vein: true }); SKIN_OPACITY = 0.18; OPTS.planes = false;
  if (SAVED_LAYERS.v) SAVED_LAYERS.v = { ...LAYER_ON };
  renderLayers();
}
function goHome() {   // the whole standing body; the layers stay as they were chosen
  if (MECH.mass !== 70) { MECH.mass = 70; setBuild(70); updateSoft(true); }
  for (const j of JOINT_ORDER) MECH.ext[j] = JOINTS[j].ext ? JOINTS[j].ext.def : 0;
  OPTS.planes = false; DRAWER_TAB = 'anat'; renderLayers();
  neutralPose(); aimLab('elbow', 'R'); showNumbers(false); setHudCollapsed(true); goBody();
}
function startLesson(id) {
  const L = LESSONS.find(x => x.id === id); if (!L) return;
  Object.assign(LESSON, { on: true, L, i: 0, at: '' }); runStep();
}
function runStep() {
  const { L, i } = LESSON, st = L.steps[i], anew = !led();   // at the start, a step back, and after a detour
  if (anew) { LESSON.lab = false; neutralPose(); defaultLayers(); setHudCollapsed(true); setDrawer(false); app.classList.add('panel-closed'); applyVisibility(); }
  LESSON.at = null;
  const el = $('#lessonCard'); el.hidden = false;
  el.innerHTML = `<button class="close" id="lExit" aria-label="Close the lesson">×</button><div class="eyebrow">${esc(L.title)}</div><h3>${esc(st.t)}</h3><div class="body">${st.b}</div>${st.live ? '<div class="live" id="lessonLive"></div>' : ''}
    <div class="lesson-nav"><span class="count">${i + 1} of ${L.steps.length}</span><button class="linkbtn" id="lDetails" data-do="details"></button>
    ${i ? '<button class="btn" id="lPrev">Previous</button>' : ''}<button class="btn primary" id="lNext">${i < L.steps.length - 1 ? 'Next' : 'Finish'}</button></div>`;
  $('#lPrev')?.addEventListener('click', () => { LESSON.i--; LESSON.at = ''; runStep(); $(LESSON.i ? '#lPrev' : '#lNext').focus({ preventScroll: true }); });
  $('#lNext').addEventListener('click', () => { if (LESSON.i < L.steps.length - 1) { LESSON.i++; runStep(); $('#lNext').focus({ preventScroll: true }); } else endLesson(); });
  $('#lExit').addEventListener('click', endLesson);
  try { for (const s of L.steps.slice(anew ? 0 : i, i + 1)) s.run?.(); } catch (err) { console.error(err); }   // each step builds on those before it; after the card is filled, so the camera frames around it
  LESSON.at = place(); syncChrome();
  updateLessonLive();
}
function endLesson() { LESSON.on = false; $('#lessonCard').hidden = true; defaultLayers(); goHome(); }
function updateLessonLive() {
  if (!LESSON.on) return; const st = LESSON.L.steps[LESSON.i], el = $('#lessonLive');
  if (st.live && el) el.textContent = st.live();
}

// ─── API used by the lessons, and by the scripts through __kinesis ─────────────────────────────────────
const API = {
  planes(on) { OPTS.planes = on; applyVisibility(); renderLayers(); },
  view(dir, target, width, height) {   // from a direction, so that this much round the target fits the free area (metres)
    const t = V(...target), dist = Math.max(height, width / viewShape()) / 2 / Math.tan(15 * DEG);
    tweenCamera(t.clone().addScaledVector(V(...dir).normalize(), dist), t, 30, 1.2);
  },
  body() { goBody(); },
  focusRegion(r) { focusRegion(r); },
  select(id, o = {}) { select(id, o); },
  section(o = {}) { if (NAV.level === 3) { Object.assign(NAV.section, { orient: o.orient || NAV.section.orient, offset: o.offset ?? 0 }); NAV.section.sign = 0; updateSectionPlane(true); applyVisibility(); renderAll(); } else startSection(o); },
  joint(key, side, o) {
    aimLab(key, side, o); LESSON.lab = LESSON.on;
    setHudCollapsed(LESSON.on && SMALL.matches);
  },
  pose(side, joint, vals, dur = 0.9) {
    const tgt = POSE[side][joint];
    if (!dur || CALM.matches) { Object.assign(tgt, vals); applyPose(); syncHUD(); return; }
    gsap.to(tgt, { ...vals, duration: dur, ease: 'power2.inOut', overwrite: 'auto', onUpdate: () => { applyPose(); syncHUD(); } });
  },
  poseC(joint, vals, dur = 0.9) { API.pose('C', joint, vals, dur); },
  layers(o) {
    for (const [k, v] of Object.entries(o)) { if (k === 'skin') { LAYER_ON.skin = v > 0; if (v > 0 && v < 1) SKIN_OPACITY = v; } else LAYER_ON[k] = !!v; }
    if (SAVED_LAYERS.v) Object.assign(SAVED_LAYERS.v, LAYER_ON);
    renderLayers(); applyVisibility();
  },
  tab(name) { DRAWER_TAB = name; setDrawer(true); renderDrawer(); },
  liveLine() { return findingText(MR, false); },
  liveFormula() {
    const R = MR; if (!R || R.none || !R.ok) return findingText(R, false);
    return `Load torque ${fmt(Math.abs(R.tau), 1)} N·m ÷ moment arm ${fmt(Math.abs(R.mEff) * 100, 1)} cm = ${fmt(Math.abs(R.F))} N.${R.JRF ? ` The joint itself carries ${fmt(R.JRF)} N, ${fmt(R.JRF / (MECH.mass * G), 1)}× body weight.` : ''}`;
  },
  liveFL(id) {
    const st = STRUCT.get(id); if (!st) return '';
    const sw = st.sweeps.slice().sort((a, b) => (b.slip?.share || 0) - (a.slip?.share || 0))[0], fl = forceLength(sw);
    return `${st.info.name}: sarcomere ≈ ${fmt(fl.SL, 2)} µm · ${fmt(fl.f * 100)}% of peak active force`;
  },
};

function renderAll() { syncChrome(); renderTopbar(); renderDrawer(); renderSectionCard(); MECH_DIRTY = true; }

// Every step that stepOut() can take back is a step in the browser's history: the back gesture undoes it instead of leaving the page.
const depth = () => COVERS.filter(([open]) => open()).length + (LESSON.on ? 0 : NAV.level);
const TRAIL = { at: history.state?.depth ?? 0, leaving: false };
function syncHistory() {
  const to = depth(); if (TRAIL.leaving || to === TRAIL.at || !$('#loading').hidden) return;
  if (to < TRAIL.at) { TRAIL.leaving = true; history.go(to - TRAIL.at); }
  else while (TRAIL.at < to) history.pushState({ depth: ++TRAIL.at }, '');
}
window.addEventListener('popstate', e => {
  TRAIL.at = e.state?.depth ?? 0; if (TRAIL.leaving) { TRAIL.leaving = false; return; }
  while (depth() > TRAIL.at) stepOut();
});

// ─── 3.9 Boot + render loop ───────────────────────────────────────────────
let lastT = performance.now(), lastSlow = 0, drawerTimer = 0;
function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.05, (now - lastT) / 1000); lastT = now;
  if (POSE_DIRTY) { aoPass.dirty = true; updateSoft(false); POSE_DIRTY = false; MECH_DIRTY = true; if (NAV.section) updateSectionPlane(); }
  settleSoft();
  if (FACES_DIRTY && NAV.section) updateFaces();
  if (MECH_DIRTY) { MR = computeMech(); updateOverlays(); updateHUDValues(); MECH_DIRTY = false; wake(); drawerTimer = now; }
  if (drawerTimer && now - drawerTimer > 180) { drawerTimer = 0; if (DRAWER_TAB !== 'anat' || NAV.level < 2) { const sc = $('#drawerBody').scrollTop; renderDrawer(); $('#drawerBody').scrollTop = sc; } }
  if (now - lastSlow > 300) { lastSlow = now; updateLessonLive(); }
  if (hoverEvt) { setHover(pickAt(hoverEvt.clientX, hoverEvt.clientY), hoverEvt); hoverEvt = null; }
  easeInsets(dt); glide(dt); syncHistory();
  controls.update(); camera.updateMatrixWorld();
  const fading = animateMaterials(dt), moved = aoPass.cameraMoved(); poseSkin();
  if (moved) aoPass.dirty = true;
  if (fading || moved) wake();
  if (now < AWAKE) draw();
}
for (const e of ['pointermove', 'pointerdown', 'wheel', 'keydown', 'click', 'input']) window.addEventListener(e, wake, { capture: true, passive: true });
document.addEventListener('visibilitychange', wake);
function draw() {
  keyLight.target.position.copy(controls.target);
  const sel = NAV.level === 2 && STRUCT.get(NAV.sel); LBL.sel.visible = !!sel && !(isPhone() && partCard() && !panelOpen());   // there the guide has the name, as the card of a cut has
  if (sel) { const b = structBox(sel), name = structName(sel); LBL.sel.position.set((b.min.x + b.max.x) / 2, b.max.y + 0.012, (b.min.z + b.max.z) / 2); if (LBL.sel.element.textContent !== name) LBL.sel.element.textContent = name; }
  for (const o of scene.children) if (o !== body && o !== tissueRoot) o.updateMatrixWorld();   // those two move only with the joints: applyPose() and the muscles see to it
  overlays.updateMatrixWorld();
  const { w, h } = vpSize();
  renderer.setScissorTest(false);
  renderScene(w, h);
  labelRenderer.render(overlays, camera); spreadLabels();
  if (isPhone() && cardsOpen()) return;   // no room for the direction cross beside a card
  const gs = 112, gx = w - gs - 10 - INSET.R, gy = h - gs - $('#topbar').offsetHeight;
  gCam.position.set(0, 0, 5.6).applyQuaternion(camera.quaternion); gCam.quaternion.copy(camera.quaternion);
  placeGizmoLabels(gCam.quaternion);
  renderer.clearDepth(); renderer.setScissorTest(true);
  renderer.setScissor(gx, gy, gs, gs); renderer.setViewport(gx, gy, gs, gs);
  renderer.render(gScene, gCam); renderer.setScissorTest(false);
}

// Labels keep to the free part of the view and off each other: each gives way to those before it, up or down, to the nearest gap. One without a gap, or whose point is out of view, is left out.
const LABELS = [LBL.effort, ...LBL.loads, LBL.rom, LBL.fulcrum, LBL.sel, LBL.jplane, ...planesGroup.children.filter(o => o.isCSS2DObject)];   // the most telling first
function spreadLabels() {
  const { w, h } = vpSize(), top = INSET.T + 4, end = h - INSET.B - 4, left = INSET.L + 4, right = w - INSET.R - 4, placed = [];
  for (const o of LABELS) {
    const el = o.element, size = o.userData; if (el.style.display === 'none') continue;
    if (size.text !== el.textContent) Object.assign(size, { text: el.textContent, w: el.offsetWidth, h: el.offsetHeight });   // measured once per text
    const p = V().setFromMatrixPosition(o.matrixWorld).project(camera), px = (p.x + 1) / 2 * w, py = (1 - p.y) / 2 * h, x0 = px - o.center.x * size.w, y0 = py - o.center.y * size.h;
    const x = clamp(x0, left, right - size.w), y1 = clamp(y0, top, end - size.h);
    const near = placed.filter(q => x < q.x + q.w + 4 && q.x < x + size.w + 4), free = y => !near.some(q => y < q.y + q.h + 2 && q.y < y + size.h + 2);
    const y = [y1, ...near.flatMap(q => [q.y - size.h - 2, q.y + q.h + 2])].filter(y => y >= top && y <= end - size.h && free(y)).sort((a, b) => Math.abs(a - y1) - Math.abs(b - y1))[0];
    const out = y === undefined || px < left || px > right || py < top || py > end;
    el.style.opacity = out ? 0 : ''; if (out) continue;
    el.style.translate = `${x - x0}px ${y - y0}px`; placed.push({ x, y, w: size.w, h: size.h });
  }
}

// Layer 0: the body's inner tissue. Layer 1: skin.
// Skin is the outermost tissue, so outside a cross-section it is drawn as a shell over everything:
// inner tissue first (with its AO), then the depth is cleared and the skin is sorted only against itself.
// A translucent skin then veils every muscle evenly, and an opaque one covers them, wherever a muscle bulges.
raycaster.layers.enable(1);
const SHELL = { eyes: [], face: null };   // filled at the start, once every mesh is in its structure
function renderScene(w, h) {
  for (const m of SHELL.eyes) m.layers.set(NAV.level !== 3 && SHELL.face.visible && SHELL.face.opacity > 0.5 ? 1 : 0);   // under a solid skin the eyes belong to the shell, or its lids would show an empty socket
  const shell = NAV.level !== 3, covered = shell && SKIN_ST.meshes.every(m => m.userData.hem || m.material.opacity > 0.995);   // solid skin all over: nothing under it is drawn
  camera.layers.set(0); tissueRoot.visible = body.visible = !covered;
  if (shell && !covered) aoPass.compute(renderer);   // it would take a cut face for the bottom of a hole and darken it
  renderer.setRenderTarget(null); renderer.setViewport(0, 0, w, h); renderer.clear();
  if (!shell) camera.layers.enable(1);
  const whole = shell && !covered && SKIN_ST.meshes.every(m => m.userData.hem || m.material.visible);
  if (whole) outlineOnly();
  renderer.render(scene, camera);
  if (shell && !covered) aoPass.blendToScreen(renderer);
  if (whole) { renderer.state.buffers.stencil.setLocked(false); renderer.state.buffers.stencil.setTest(false); scene.background = OUTLINE.bg; floor.visible = OUTLINE.floor; }
  if (shell) {   // the skin alone: nothing below it is even looked at, but for eyes that belong to it
    const bg = scene.background; scene.background = null; tissueRoot.visible = false; body.visible = SHELL.eyes[0].layers.isEnabled(1);
    renderer.clearDepth(); camera.layers.set(1);
    if (!covered) {   // see-through skin: its depth first, so that only the nearest layer is painted, whatever order its pieces come in
      const { color, depth } = renderer.state.buffers;
      color.setMask(false); depth.setMask(true); color.setLocked(true); depth.setLocked(true); renderer.render(scene, camera); color.setLocked(false); depth.setLocked(false);
    }
    renderer.render(scene, camera);
    scene.background = bg; tissueRoot.visible = body.visible = true;
  }
  camera.layers.set(0); renderer.render(overlays, camera);
}
// In a deep bend a muscle can swell past the skin. While the whole skin shows, the tissue is therefore drawn only inside its outline:
// first the backdrop, then the outline into the stencil, which every draw after this has to pass.
const OUTLINE = { fill: new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, colorWrite: false, depthTest: false, depthWrite: false }), bg: null, floor: true };
function outlineOnly() {
  const st = renderer.state.buffers.stencil, gl = renderer.getContext();
  tissueRoot.visible = body.visible = false; renderer.render(scene, camera);
  OUTLINE.bg = scene.background; OUTLINE.floor = floor.visible; scene.background = null; floor.visible = false;
  st.setTest(true); st.setMask(0xff); st.setFunc(gl.ALWAYS, 1, 0xff); st.setOp(gl.REPLACE, gl.REPLACE, gl.REPLACE); st.setLocked(true);
  camera.layers.set(1); scene.overrideMaterial = OUTLINE.fill; renderer.render(scene, camera); scene.overrideMaterial = null; camera.layers.set(0);
  st.setLocked(false); st.setFunc(gl.EQUAL, 1, 0xff); st.setOp(gl.KEEP, gl.KEEP, gl.KEEP); st.setLocked(true);
  tissueRoot.visible = body.visible = true;
}
// The browser paints a panel when it first opens, which would hold up that glide. So both open for a moment while the page still loads, too faint to be seen.
async function firstPaint() {
  const open = on => { app.classList.toggle('panel-closed', !on); app.classList.toggle('drawer-open', on); for (const p of [$('#panel'), $('#drawer')]) p.style.opacity = on ? 0.01 : ''; };
  open(true);
  for (let i = 0; i < 4; i++) await new Promise(done => { requestAnimationFrame(done); setTimeout(done, 100); });   // a page in the background gets no frames
  open(false);
}
async function boot() {
  await stage(0.92, 'Setting the joints');
  for (const st of STRUCT.values()) for (const m of st.meshes) PICKABLES.push(m);
  scene.traverse(o => {   // index every anatomical mesh: id, metadata, bounding box
    if (o.isMesh && o.userData.sid) {
      const st = STRUCT.get(o.userData.sid); if (!st.meshes.includes(o)) st.meshes.push(o);
      if (!PICKABLES.includes(o)) PICKABLES.push(o);
      o.geometry.computeBoundingBox(); o.userData.bbox = o.geometry.boundingBox;
    }
  });
  // structures whose meshes sit in different regions get one material per mesh so they fade independently
  for (const st of STRUCT.values()) {
    const regs = new Set(st.meshes.map(m => m.userData.regionFn ? 'fn' : m.userData.region));
    if (regs.size > 1) {
      st.mats = [];
      for (const m of st.meshes) { const mm = tissueMaterial(m.material.userData.tissue); m.material = mm; st.mats.push(mm); }
    }
  }
  scene.matrixWorldAutoUpdate = false; scene.updateMatrixWorld(true);   // from here on draw() and applyPose() do it
  resetPose(); applyPose(); updateSoft(true);
  calibrateLopt(); updateSoft(true);
  for (const sw of SWEEPS) sw.restLength = sw.currentLength();
  window.__kinesis = {   // test and console handle
    API, NAV, MECH, POSE, STRUCT, select, startSection, focusRegion, back, pickAt, startLesson, mr: () => MR,
    renderer, aoPass, scene, overlays, camera, skin: SKIN_MESH, skinBones: SKIN_HEAD.bones, softs: SOFTS,
    project(id, t = 0.5) {   // screen point of a structure (sweep midpoint or mesh centre)
      const st = STRUCT.get(id), sw = st.sweeps[0]; let p;
      if (sw) { sw.readAnchors(); p = curveThrough(sw._pts).getPointAt(t); } else p = structBox(st).getCenter(V());
      const v = p.clone().project(camera), r = canvas.getBoundingClientRect();
      return { x: r.left + (v.x + 1) / 2 * r.width, y: r.top + (1 - v.y) / 2 * r.height };
    },
  };
  body.updateMatrixWorld(true);
  const top = bodyBox().max.y; MECH.height = Math.round(top * 100);
  buildRuler(top);
  for (const m of STRUCT.get('skin').meshes) { m.layers.set(1); if (m.userData.region === 'head') SHELL.face = m.material; }
  SHELL.eyes = ['R', 'L'].flatMap(k => STRUCT.get('eyeball.' + k).meshes);
  scene.traverse(o => { if (o.isLight) o.layers.enableAll(); });   // lights must reach every pass
  renderLayers(); renderAtlas(); renderLessons(); renderHUD(); setHudCollapsed(true);
  applyVisibility(); renderAll(); resize();   // the start card takes its room before the body is framed
  const b = bodyBox(); const sph = b.getBoundingSphere(new THREE.Sphere());
  controls.target.copy(sph.center); camera.position.copy(sph.center).add(V(...BODY_VIEW).normalize().multiplyScalar(4.2));
  frameBox(b, BODY_VIEW, 30, 0.01);
  await stage(0.97, 'Lighting the scene');
  await SHADERS_READY;
  compileTissue(THREE.FrontSide, true); compileTissue(THREE.DoubleSide, false);   // for the first click and the first cut
  requestAnimationFrame(frame);
  await firstPaint();
  $('#loading').hidden = true;
}
try { await boot(); } catch (err) {
  console.error(err);
  const l = $('#loading'); l.classList.add('err'); l.textContent = `The 3D model failed to start: ${err.message}. Try a browser with WebGL 2 enabled.`;
}
