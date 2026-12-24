# blender -b -P pack.py -- <obj dir> <teeth dir> <fit dir> <out js>: fitted bones -> decimated, joint-local, 16-bit, deflated, base64
import sys, os, json, zlib, base64; sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np, bpy, bmesh, openvdb
from mathutils import Vector
from mathutils.bvhtree import BVHTree
from fitlib import *
obj, teeth, fitd, out = sys.argv[sys.argv.index('--') + 1:]
O = {}
for d in (obj, teeth):
    for f in os.listdir(d):
        i = int(re.sub(r'\D', '', f) or 0)
        if f.endswith('.obj') and (d == teeth or 3150 <= i <= 3400): n, v, t = read_obj(f'{d}/{f}'); O.setdefault(n.lower(), []).append((v, t))
fit = json.load(open(fitd + '/fit.json')); app = load_app(fitd)
def weld(v, f):
    u, inv = np.unique(np.round(v * 1e6).astype(int), axis=0, return_inverse=True); f = inv.reshape(-1)[f]
    return u * 1e-6, f[(f[:, 0] != f[:, 1]) & (f[:, 1] != f[:, 2]) & (f[:, 0] != f[:, 2])]
def decimate(v, f, target):
    v, f = weld(v, f)
    if len(f) <= target: return v, f
    me = bpy.data.meshes.new('m'); me.from_pydata((v * 100).tolist(), [], f.tolist()); me.validate(); ob = bpy.data.objects.new('m', me); bpy.context.scene.collection.objects.link(ob)
    m = ob.modifiers.new('d', 'DECIMATE'); m.ratio = target / len(f); m.use_collapse_triangulate = True
    ev = ob.evaluated_get(bpy.context.evaluated_depsgraph_get()).to_mesh(); V = np.zeros(len(ev.vertices) * 3); ev.vertices.foreach_get('co', V)
    ev.calc_loop_triangles(); F = np.zeros(len(ev.loop_triangles) * 3, int); ev.loop_triangles.foreach_get('vertices', F); bpy.data.objects.remove(ob)
    return V.reshape(-1, 3) / 100, F.reshape(-1, 3)
cap = lambda k: {'hipBone.R': 9000, 'femur.R': 6500, 'scapula.R': 6500, 'sacrum': 7000, 'tibia.R': 5000, 'humerus.R': 5000, 'sternum': 3500, 'mandible': 9000}.get(k, 2400 if k.startswith('rib') else 3600)
mat = lambda t: np.array(t[4]).reshape(4, 4).T
# inside a bone: a thin hard shell filled with spongy bone; in a long bone the shaft is a thick-walled tube round the marrow
LONG = {'humerus.R': (.17, .80), 'ulna.R': (.24, .84), 'radius.R': (.20, .80), 'femur.R': (.20, .80), 'tibia.R': (.20, .82), 'fibula.R': (.16, .84)}   # where the marrow space starts and ends, as shares of the length
SHELL = lambda k: 0 if re.match(r'(skull|mandible|toe|ph)', k) else {'femur.R': .0022, 'tibia.R': .0021, 'humerus.R': .0018, 'sacrum': .0016, 'hipBone.R': .0016, 'scapula.R': .0014}.get(k, .0013)
def inside(v, f, k):   # -> [(name, points, triangles)] of the spongy bone and the marrow
    d = SHELL(k)
    if not d: return []
    h = .0009 if k in LONG or k in ('hipBone.R', 'sacrum') else .0007; T = openvdb.createLinearTransform(voxelSize=h); g = openvdb.FloatGrid.createLevelSetFromPolygons(v.astype(np.float32), triangles=f.astype(np.uint32), transform=T, halfWidth=14 if k in LONG else 4)
    lo, hi = [np.round(x / h).astype(int) + s * 3 for x, s in ((v.min(0), -1), (v.max(0), 1))]; a = np.zeros(hi - lo + 1, np.float32); g.copyToArray(a, ijk=tuple(int(x) for x in lo)); out_ = []
    def surface(b, n, name):
        if (b < 0).sum() < 60: return
        q = openvdb.FloatGrid(4 * h); q.transform = T; q.copyFromArray(np.clip(b, -4 * h, 4 * h).astype(np.float32), ijk=tuple(int(x) for x in lo)); p, t3, t4 = q.convertToPolygons(isovalue=0., adaptivity=0.); F_ = np.vstack([t3.reshape(-1, 3), t4[:, [0, 1, 2]], t4[:, [0, 2, 3]]]).astype(int)
        if len(F_) < 12: return
        V_, F_ = decimate(p.astype(float), F_, n)
        if np.einsum('ij,ij->i', V_[F_[:, 0]], np.cross(V_[F_[:, 1]], V_[F_[:, 2]])).sum() < 0: F_ = F_[:, ::-1]
        out_.append((name, V_, F_))
    if k not in LONG: surface(a + d, 320 if k.startswith(('rib', 'mt', 'mc')) else 1300 if k in ('hipBone.R', 'sacrum', 'scapula.R') else 520 if k.startswith('vert') else 400, 'spongy'); return out_
    ax = int(np.argmax(np.ptp(v, 0))); y = (np.arange(a.shape[ax]) * h - 3 * h) / np.ptp(v[:, ax]); s0, s1 = LONG[k]; sh = [1, 1, 1]; sh[ax] = -1
    deep = -np.array([min(np.take(a, j, ax).min(), 0) for j in range(a.shape[ax])]); deep = np.convolve(np.pad(deep, 6, mode='edge'), np.ones(13) / 13, 'valid')   # half the width of the bone at each height
    mid = np.clip(np.minimum(y - s0, s1 - y) / .07, 0, 1); mid = mid * mid * (3 - 2 * mid); wall = d + (np.maximum(deep * .5, d) - d) * mid; wall = wall.reshape(sh); L = np.ptp(v[:, ax]); e = (np.maximum(s0 + .03 - y, y - s1 + .03) * L).reshape(sh)
    surface(np.maximum(a + wall, -e - .004), 1800, 'spongy'); surface(np.maximum(a + wall + .0002, e), 900, 'marrow'); return out_
# the canal behind each vertebral body, for the spinal cord
def canal(v, f):   # in the scan, where the person stands upright -> height, depth, width
    T = BVHTree.FromPolygons(v.tolist(), f.tolist()); c = []
    for s in np.linspace(.12, .88, 25):
        y = v[:, 1].min() + s * np.ptp(v[:, 1]); z, H = v[:, 2].max() + .01, []
        while len(H) < 12:
            q = T.ray_cast(Vector((MIDDLE + .0006, y, z)), Vector((0, 0, -1)))
            if q[0] is None: break
            H.append(q[0][2]); z = q[0][2] - 1e-5
        for a, b in zip(H[1::2], H[2::2]):
            if .010 < a - b < .036: c.append((y, b + (a - b) * (.36 if a - b > .024 else .5), a - b))   # in the atlas the peg of the axis takes the front part
    return np.median(np.array(c), 0) if len(c) > 1 else None
def rounded(v, f):   # split every triangle in four and bow the new edges to the curve their ends suggest (the scan keeps some long bones very coarse)
    n = np.zeros_like(v); c = np.cross(v[f[:, 1]] - v[f[:, 0]], v[f[:, 2]] - v[f[:, 0]]); [np.add.at(n, f[:, i], c) for i in range(3)]; n /= np.linalg.norm(n, axis=1)[:, None] + 1e-15
    E, at = np.unique(np.sort(np.vstack([f[:, [0, 1]], f[:, [1, 2]], f[:, [2, 0]]]), axis=1), axis=0, return_inverse=True); a, b = v[E[:, 0]], v[E[:, 1]]; na, nb = n[E[:, 0]], n[E[:, 1]]; d = b - a
    mid = (a + b) / 2 - ((d * na).sum(1)[:, None] * na - (d * nb).sum(1)[:, None] * nb) / 8; i, j, k = at.reshape(3, -1) + len(v); A, B, C_ = f.T
    return np.vstack([v, mid]), np.vstack([np.c_[A, i, k], np.c_[i, B, j], np.c_[k, j, C_], np.c_[i, j, k]])
def halve(v, f, p, side):   # the part of a closed shape above (1) or below (-1) a level cut, closed again
    bm = bmesh.new(); vs = [bm.verts.new(x) for x in v * 100]; [bm.faces.new([vs[i] for i in t]) for t in f if len(set(t)) == 3]
    r = bmesh.ops.bisect_plane(bm, geom=bm.verts[:] + bm.edges[:] + bm.faces[:], plane_co=p * 100, plane_no=(0, side, 0), clear_inner=True); bmesh.ops.holes_fill(bm, edges=[e for e in bm.edges if e.is_boundary]); bmesh.ops.triangulate(bm, faces=bm.faces[:]); bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    bm.verts.index_update(); V_ = np.array([x.co[:] for x in bm.verts]) / 100; F_ = np.array([[x.index for x in q.verts] for q in bm.faces]); bm.free(); return V_, F_
MIDDLE = -.0007   # sideways place of the plane in which the scan mirrors onto itself
SACRAL = np.array([[MIDDLE, .907, .0445], [MIDDLE, .878, .017]])   # scan space: the way into the sacral canal, and a point further down (the scan is solid there)
TAIL = np.array([0, .8185, .008])   # scan space: where the sacrum meets the tailbone
DISC = dict(zip([f'vert.C{i}' for i in range(2, 8)] + [f'vert.T{i}' for i in range(1, 13)] + [f'vert.L{i}' for i in range(1, 6)], [3202, 3213, 3218, 3219, 3220, 3221, 3222, 3223, 3224, 3203, 3204, 3205, 3206, 3207, 3208, 3209, 3210, 3211, 3212, 3214, 3215, 3216, 3217])); SPINE = list(DISC) + ['sacrum']
head, blob, off, tot = {}, [], 0, 0
def put(key, v, f, Mi):
    global off, tot
    p = v @ Mi[:3, :3].T + Mi[:3, 3]
    if np.linalg.det(Mi[:3, :3]) < 0: f = f[:, ::-1]
    o, s = p.min(0), np.ptp(p, 0).max() / 65535; q = np.round((p - o) / s).astype('<u2'); wide = len(p) > 65535
    # neighbouring vertices share numbers -> smaller file: store differences
    dq = np.diff(q.astype(np.int64), axis=0, prepend=0).astype('<u2').T.tobytes(); fi = f.reshape(-1); df = np.diff(fi, prepend=0).astype('<i4' if wide else '<i2' if np.abs(np.diff(fi, prepend=0)).max() < 32768 else '<i4'); b = dq + (b'\0' * (-len(dq) % 4)) + df.tobytes(); b += b'\0' * (-len(b) % 4)
    head[key] = {'o': off, 'nv': len(p), 'ni': len(fi), 'w': int(df.itemsize == 4), 'b': [round(float(x), 6) for x in o], 's': float(s)}; blob.append(b); off += len(b); tot += len(f)
for k, F in fit.items():
    A, t = np.array(F['A']), np.array(F['t']); parts = [p for n in F['names'] for p in O[n]]
    if k == 'skull': parts = [decimate(v, f, max(1500, int(len(f) * .55))) for v, f in parts]; v, f = merge(parts)
    else:
        v, f = merge(parts); area = np.linalg.norm(np.cross(v[f[:, 1]] - v[f[:, 0]], v[f[:, 2]] - v[f[:, 0]]), axis=1).sum() / 2
        if area / len(f) > 6.8e-6: v, f = rounded(*weld(v, f))
        v, f = decimate(v, f, cap(k))
    v = v @ A.T + t
    if F['path']: v = bend(v, np.array(F['path'][0]), np.array(F['path'][1]))
    M = mat(app[k][2][0]); more = []
    if k == 'sacrum':   # the scan has the tailbone in one piece with it: part them at the narrowest place
        whole = v, f; v, f = halve(v, f, TAIL @ A.T + t, 1); a, b = halve(*whole, TAIL @ A.T + t, -1); put('coccyx', a, b, np.linalg.inv(M)); put('coccyx#spongy', *inside(a, b, 'coccyx')[0][1:], np.linalg.inv(M))
    put(k, v, f, np.linalg.inv(M))
    for n, a, b in inside(v, f, k): put(f'{k}#{n}', a, b, np.linalg.inv(M)); more.append(n)
    if k in DISC:   # a disc follows the vertebra above at its top and the one below at its bottom
        _, dv, df = read_obj(f'{obj}/FJ{DISC[k]}.obj'); dv, df = weld(dv, df); n = np.linalg.eigh(np.cov(dv.T))[1][:, 0]; n *= np.sign(n[1]); s = (dv - dv.mean(0)) @ n; w = np.clip((s - np.quantile(s, .05)) / (np.quantile(s, .95) - np.quantile(s, .05)), 0, 1)[:, None]; L_ = fit[SPINE[SPINE.index(k) + 1]]
        low = dv @ np.array(L_['A']).T + np.array(L_['t']); dv, df = decimate((dv @ A.T + t) * w + low * (1 - w), df, 900); c_ = dv.mean(0); dv = c_ + (dv - c_) * [.982, 1, .982]; put(k + '#disc', dv, df, np.linalg.inv(M))
    if k.startswith('vert.'):
        q = canal(*weld(*merge(parts))); Mi = np.linalg.inv(M)
        if q is not None: head[k]['canal'] = [round(float(x), 5) for x in (Mi[:3, :3] @ (A @ np.array([MIDDLE, q[0], q[1]]) + t) + Mi[:3, 3])] + [round(float(q[2]), 4)]
        else: print('no canal found', k)
    if k == 'sacrum': head[k]['canal'] = [round(float(x), 5) for q in SACRAL @ A.T + t for x in [*(np.linalg.inv(M)[:3, :3] @ q + np.linalg.inv(M)[:3, 3]), .01]]
    if k.endswith('.R'):   # the left bone is the right one mirrored: store only the matrix that carries it over
        Ml = mat(app[k[:-1] + 'L'][2][0]); mm = [round(float(x), 6) for x in (np.linalg.inv(Ml) @ np.diag([-1, 1, 1, 1]) @ M).T.reshape(-1)]
        for e in [''] + ['#' + n for n in more]: head[k[:-1] + 'L' + e] = {'of': k + e, 'm': mm}
    if k in ('skull', 'mandible'):
        w = 'upper' if k == 'skull' else 'lower'; tt = [p for n, ps in O.items() if 'tooth' in n and w in n for p in ps]; print(k, 'teeth', len(tt))
        if tt: v, f = merge([decimate(a, b, 420) for a, b in tt]); put(k + '#teeth', v @ A.T + t, f, np.linalg.inv(M))
raw = b''.join(blob); z = zlib.compressobj(9, zlib.DEFLATED, -15); c = z.compress(raw) + z.flush()
open(out, 'w', encoding='utf8').write('// Generated by tools/bones/pack.py. Bone shapes: BodyParts3D, (c) The Database Center for Life Science, licensed under CC Attribution 4.0 International;\n// fitted to this rig, simplified and mirrored.\nconst REAL_HEAD = ' + json.dumps(head, separators=(',', ':')) + ';\nconst REAL_DATA = \'' + base64.b64encode(c).decode() + '\';\n')
print('bones', len(head), 'triangles stored', tot, 'file KB', os.path.getsize(out) // 1024)
