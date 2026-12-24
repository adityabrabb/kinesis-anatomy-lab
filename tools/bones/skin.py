# Real skin for the rig: blender -b -P skin.py -- <obj dir> <obj2 dir> <fit dir> <export of the current app: export.mjs <dir> bone,skin,muscle,artery,vein,nerve anat> <out js>
# Outer surface of the BodyParts3D skin, right half mirrored; carried from the scan's pose to the app's by the bone fits,
# then drawn over the soft tissue and weighted to the joint frames.
import sys, os, json, zlib, base64, heapq; sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np, bpy, bmesh
from mathutils import Vector
from mathutils.bvhtree import BVHTree
from mathutils.kdtree import KDTree
from fitlib import *
obj, obj2, fitd, nowd, out = sys.argv[sys.argv.index('--') + 1:]
def weld(v, f): u, inv = np.unique(np.round(v * 1e6).astype(int), axis=0, return_inverse=True); f = inv.reshape(-1)[f]; return u * 1e-6, f[(f[:, 0] != f[:, 1]) & (f[:, 1] != f[:, 2]) & (f[:, 0] != f[:, 2])]
def compact(v, f): k, g = np.unique(f, return_inverse=True); return v[k], g.reshape(-1, 3)
def fnorm(v, f): n = np.cross(v[f[:, 1]] - v[f[:, 0]], v[f[:, 2]] - v[f[:, 0]]); return n / (np.linalg.norm(n, axis=1)[:, None] + 1e-15)
def vnorm(v, f): n = np.zeros_like(v); w = np.cross(v[f[:, 1]] - v[f[:, 0]], v[f[:, 2]] - v[f[:, 0]]); [np.add.at(n, f[:, i], w) for i in range(3)]; return n / (np.linalg.norm(n, axis=1)[:, None] + 1e-15)
def edges(f): return np.unique(np.sort(np.vstack([f[:, [0, 1]], f[:, [1, 2]], f[:, [2, 0]]]), axis=1), axis=0)
def smooth(x, E, it, w=.5, mask=None):   # average over mesh neighbours
    d = np.bincount(E.ravel(), minlength=len(x)).astype(float); d[d == 0] = 1; x = x.copy(); y = x if x.ndim > 1 else x[:, None]
    for _ in range(it):
        s = np.zeros_like(y); np.add.at(s, E[:, 0], y[E[:, 1]]); np.add.at(s, E[:, 1], y[E[:, 0]]); z = y + w * (s / d[:, None] - y); y = z if mask is None else np.where(mask[:, None], z, y)
    return y if x.ndim > 1 else y[:, 0]
def pieces(f, n):
    p = np.arange(n)
    while True:
        q = p.copy(); np.minimum.at(q, f.ravel(), np.repeat(p[f].min(1), 3)); q = q[q]
        if (q == p).all(): return p
        p = q
keepfile = fitd + '/outer.npz'   # the first step is slow and never changes, so its result is kept
if os.path.exists(keepfile): z = np.load(keepfile); v, f = z['v'], z['f']
else:
    _, v, f = read_obj(obj + '/FJ2810.obj'); v, f = weld(v, f)
    # the scan is a thin shell: keep faces that can see the outside
    bvh = BVHTree.FromPolygons(v.tolist(), f.tolist()); r = np.random.default_rng(3); D = r.normal(size=(18, 3)); D /= np.linalg.norm(D, axis=1)[:, None]
    N, C = fnorm(v, f), v[f].mean(1)
    if np.einsum('ij,ij->i', v[f[:, 0]], np.cross(v[f[:, 1]], v[f[:, 2]])).sum() < 0: f = f[:, ::-1]; N = -N
    see = np.array([any(bvh.ray_cast(Vector(c + n * 4e-4), Vector(d if d @ n > 0 else -d))[0] is None for d in D) for c, n in zip(C, N)])
    EV = np.zeros(len(v)); cnt = np.zeros(len(v)); [np.add.at(EV, f[:, i], see) for i in range(3)]; [np.add.at(cnt, f[:, i], 1) for i in range(3)]; sc = smooth(EV / np.maximum(cnt, 1), edges(f), 6); keep = sc[f].mean(1) > .5
    g = f[keep]; p = pieces(g, len(v)); lab, c = np.unique(p[g[:, 0]], return_counts=True); g = g[p[g[:, 0]] == lab[c.argmax()]]; v, f = compact(v, g); print('outer surface', len(f), 'of', len(keep), 'triangles')
    np.savez(keepfile, v=v, f=f)
# ears are a separate mesh
ear = [read_obj(f'{obj2}/{x}') for x in os.listdir(obj2) if 'External ear' in open(f'{obj2}/{x}', errors='replace').read(900)]; print('ear meshes', len(ear), [len(e[2]) for e in ear])
F = json.load(open(fitd + '/fit.json')); O = {}; raw = json.load(open(nowd + '/app.json')); now = load_app(nowd)
rest = {d: {s['id']: np.array(s['tags'][0][4]).reshape(4, 4).T for s in json.load(open(d + '/app.json')) if s['id'] in F} for d in (fitd, nowd)}
for k in F: D = rest[nowd][k] @ np.linalg.inv(rest[fitd][k]); F[k]['A'] = D[:3, :3] @ F[k]['A']; F[k]['t'] = D[:3, :3] @ F[k]['t'] + D[:3, 3]   # from the joints the fit was made on to those of the app
for x in os.listdir(obj):
    if x.endswith('.obj') and 3150 <= int(re.sub(r'\D', '', x)) <= 3400: n, a, b = read_obj(f'{obj}/{x}'); O.setdefault(n.lower(), []).append((a, b))
B = {k: merge([q for n in F[k]['names'] for q in O[n]]) for k in F}; mid = np.mean([B[k][0][:, 0].mean() for k in B if k.startswith('vert')])
EYE, EYE_R = (np.array([-.0310, 1.6474, .0439]) - F['skull']['t']) @ np.linalg.inv(F['skull']['A']).T, .0138 / 1.03   # the app's eyeball, seen in the scan
# cut down the middle, keep the right half
bm = bmesh.new(); vs = [bm.verts.new(q) for q in v]; [bm.faces.new([vs[i] for i in t]) for t in f]
bmesh.ops.bisect_plane(bm, geom=bm.verts[:] + bm.edges[:] + bm.faces[:], dist=1e-6, plane_co=(mid, 0, 0), plane_no=(1, 0, 0), clear_outer=True)
def walls(jobs):   # close the sides of a cut: each path runs from the first to the last vertex of its chain, the wall lies across it
    faces = []
    for path, chain, move in jobs:
        for q in path[1:-1]: q.co.x += move
        faces.append(bm.faces.new(path + chain[-2:0:-1]))
    rim = {e for x in faces for e in x.edges}; t = bmesh.ops.triangulate(bm, faces=faces)['faces']; bmesh.ops.subdivide_edges(bm, edges=list({e for x in t for e in x.edges} - rim), cuts=4)
def trace(a, z, edges):   # walk along edges from a to z, setting off downwards
    out = [a, min((e.other_vert(a) for e in a.link_edges if e in edges), key=lambda q: q.co.y)]
    while out[-1] is not z: out.append(next(e.other_vert(out[-1]) for e in out[-1].link_edges if e in edges and (len(out) < 2 or e.other_vert(out[-1]) is not out[-2])))
    return out
def ends(edges): c = {}; [c.__setitem__(q, c.get(q, 0) + 1) for e in edges for q in e.verts]; return sorted([q for q in c if c[q] == 1], key=lambda q: -q.co.z)
def bridge(a, z): return [a] + [bm.verts.new(a.co.lerp(z.co, k / 8)) for k in range(1, 8)] + [z]
# the scan's upper arm is fused to the chest far below the real armpit: cut it free, up to just under the shoulder joint
SEAM = .65   # how far from the arm bone to the ribs the armpit is cut: past the triceps and biceps, short of the latissimus
hv = B['humerus.R'][0]; gy = hv[:, 1].max() - .078; h1 = hv[np.abs(hv[:, 1] - gy) < .006][:, 0].max(); r1 = np.vstack([B[k][0] for k in B if k.startswith('rib')]); r2 = r1[np.abs(r1[:, 1] - gy) < .006][:, 0].min(); gx = h1 + SEAM * (r2 - h1)
st = BVHTree.FromPolygons(v.tolist(), f.tolist()); gap = []
for z in np.arange(hv[:, 2].min() - .06, hv[:, 2].max() + .06, .004):   # for each depth, the highest place where arm and chest are still apart, and the middle of that gap
    best = None
    for y in np.arange(hv[:, 1].min() + .06, gy - .01, .002):
        o, xs = Vector((-.5, y, z)), []
        while len(xs) < 3:
            h = st.ray_cast(o, Vector((1, 0, 0)))
            if h[0] is None or h[0].x > mid - .02: break
            xs.append(h[0].x); o = h[0] + Vector((1e-4, 0, 0))
        if len(xs) == 3 and xs[0] < hv[:, 0].mean(): best = (z, y, (xs[1] + xs[2]) / 2)
    if best: gap.append(best)
gap = np.array(gap); print('gap', gap[::3].round(3).tolist(), 'freed up to', round(gx, 3), round(gy, 3))
yf = lambda q: np.interp(q.co.z, gap[:, 0], gap[:, 1])
def bend(q): y0 = yf(q); return np.interp(q.co.z, gap[:, 0], gap[:, 2]) * (1 - (t := np.clip((q.co.y - y0) / (gy - y0), 0, 1))) + gx * t
def near(y1): t = [x for x in bm.faces if all(abs(q.co.x - bend(q)) < .04 and yf(q) - .01 < q.co.y < y1 for q in x.verts)]; return t + list({e for x in t for e in x.edges}) + list({q for x in t for q in x.verts})
bmesh.ops.bisect_plane(bm, geom=near(gy + .03), dist=1e-6, plane_co=(0, gy, 0), plane_no=(0, 1, 0)); geom = near(gy + .02)
for q in bm.verts: q.co.x -= bend(q)   # straighten the gap, cut, and bend back
bmesh.ops.bisect_plane(bm, geom=geom, dist=1e-6, plane_co=(0, 0, 0), plane_no=(1, 0, 0)); seam = [e for e in bm.edges if all(abs(q.co.x) < 5e-6 and yf(q) - .012 < q.co.y < gy + 5e-6 for q in e.verts)]
bmesh.ops.split_edges(bm, edges=seam); rim2 = [e for e in bm.edges if e.is_boundary and all(abs(q.co.x) < 5e-6 and q.co.y < gy + 5e-6 and q.co.y > yf(q) - .012 for q in e.verts)]
side = {k: {e for e in rim2 if e.link_faces[0].calc_center_median().x * k > 0} for k in (1, -1)}
for q in bm.verts: q.co.x += bend(q)
print('armpit seam', len(seam), 'edges')
tops = [ends(side[k]) for k in (1, -1)]; ga, gz = tops[0][0], tops[0][-1]
pa = {k: trace(ga, gz, side[k]) for k in side}; ch = bridge(ga, gz); walls([(pa[k], ch, 5e-4 * k) for k in pa])
# between the legs the scan is replaced by a plain surface, lofted from the edge of the thigh to a curve under the pelvis
hb = B['hipBone.R'][0]; fr = hb[hb[:, 0] > mid - .03]; ps = fr[fr[:, 2].argmax()]; want = fr[:, 1].min() - .012; back = hb[:, 2].min() + .3 * np.ptp(hb[:, 2])
base = min(q.co.y for q in bm.verts if abs(q.co.x - mid) < 2e-5 and q.co.y > want - .25) - .012   # the thighs part below this
roof = lambda z: np.interp(z, [back, ps[2]], [want + .01, ps[1] + .02])
gone = [x for x in bm.faces if any(q.co.x > mid - .042 and base < q.co.y < roof(q.co.z) for q in x.verts)]; bmesh.ops.delete(bm, geom=gone, context='FACES')
seen, best = set(), []
for x in bm.faces:   # keep the body, drop loose scraps
    if x in seen: continue
    run, stack = [], [x]; seen.add(x)
    while stack: t = stack.pop(); run.append(t); more = [y for e in t.edges for y in e.link_faces if y not in seen]; seen.update(more); stack += more
    best = max(best, run, key=len)
keepf = set(best); bmesh.ops.delete(bm, geom=[x for x in bm.faces if x not in keepf], context='FACES'); bmesh.ops.delete(bm, geom=[q for q in bm.verts if not q.link_faces], context='VERTS')
edge = {e for e in bm.edges if e.is_boundary and not all(abs(q.co.x - mid) < 2e-5 for q in e.verts) and all(q.co.y < ps[1] + .08 for q in e.verts)}
le = ends(edge); print('base %.3f roof %.3f %.3f' % (base, want, ps[1])); print('between the legs: %d faces out, edge %d, ends' % (len(gone), len(edge)), [np.round(q.co, 3).tolist() for q in le]); path = trace(le[0], le[-1], edge)
X = np.array([q.co[:] for q in path]); t = np.r_[0, np.cumsum(np.linalg.norm(np.diff(X, axis=0), axis=1))]; t = (t / t[-1])[:, None]; low = np.array([mid, 2 * want - (X[0, 1] + X[-1, 1]) / 2, (X[0, 2] + X[-1, 2]) / 2]); C = (1 - t) ** 2 * X[0] + 2 * t * (1 - t) * low + t ** 2 * X[-1]; prev = path
for r in range(1, 13):
    cur = [path[0]] + [bm.verts.new(X[k] + (C[k] - X[k]) * r / 12) for k in range(1, len(path) - 1)] + [path[-1]]
    for q in cur[1:-1] if r == 12 else []: q.co.x = mid
    for k in range(len(path) - 1): c = list(dict.fromkeys([prev[k], prev[k + 1], cur[k + 1], cur[k]])); bm.faces.new(c)
    prev = cur
def rims(): return [e for e in bm.edges if e.is_boundary and not all(abs(q.co.x - mid) < 2e-5 for q in e.verts)]
def loops():   # separate openings
    left, out = set(rims()), []
    while left:
        run, stack = [], [left.pop()]
        while stack:
            e = stack.pop(); run.append(e)
            for q in e.verts:
                for g in q.link_edges:
                    if g in left: left.remove(g); stack.append(g)
        out.append(run)
    return out
for run in loops():   # turn the edge of the eyelids in against the eyeball; close any other opening with rings of points shrinking to its middle
    ring = {}; [ring.setdefault(a, []).append(b) for e in run for a, b in (tuple(e.verts), tuple(e.verts)[::-1])]
    if any(len(x) != 2 for x in ring.values()): print('odd opening', len(run)); continue
    a = run[0].verts[0]; order = [a, ring[a][0]]
    while True:
        n = [x for x in ring[order[-1]] if x is not order[-2]][0]
        if n is a: break
        order.append(n)
    X = np.array([q.co[:] for q in order]); c = X.mean(0); nn = np.linalg.svd(X - c)[2][2]; nn = nn if nn[2] > 0 else -nn; size = np.linalg.norm(X - c, axis=1).max(); prev = order; eye = np.linalg.norm(c - EYE) < .02; print('opening', len(order), 'points, %.0f mm wide at' % (2e3 * size), c.round(3))
    for r in (.97, .9) if eye else (.85, .7, .55, .4, .25, .1):
        cur = [bm.verts.new(EYE + (x - EYE) / np.linalg.norm(x - EYE) * EYE_R * r if eye else c + (x - c) * r + nn * (.22 * size * (1 - r * r))) for x in X]
        for k in range(len(cur)): k2 = (k + 1) % len(cur); bm.faces.new([prev[k], prev[k2], cur[k2], cur[k]])
        prev = cur
    if not eye: bm.faces.new(prev)
bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:]); bmesh.ops.triangulate(bm, faces=bm.faces[:])
bm.verts.index_update(); v = np.array([q.co[:] for q in bm.verts]); f = np.array([[q.index for q in t.verts] for t in bm.faces]); bm.free()
E = edges(f); on = np.abs(v[:, 0] - mid) < 2e-5
def relax(sel, it):   # flatten a patch, holding its border and keeping middle points on the middle
    global v; v = smooth(v, E, it, .7, sel); v[on, 0] = mid
rel = v - [mid, ps[1], ps[2]]; groin = (np.abs(rel[:, 0]) < .062) & (rel[:, 1] < .012) & (rel[:, 1] > -.17) & (rel[:, 2] > -.035); hold = smooth(groin.astype(float), E, 3) > .5; relax(hold, 150); print('groin patch', hold.sum(), 'points')
r = np.linalg.norm(v - EYE, axis=1)[:, None]; v = np.where((r < EYE_R * 1.03) & ~np.isclose(r, EYE_R * .97, atol=1e-6) & ~np.isclose(r, EYE_R * .9, atol=1e-6), EYE + (v - EYE) / r * EYE_R * 1.03, v)   # the lids lie on the eyeball, not in it
if ear:   # the part of the ear that stands clear of the head, as one piece
    a, b = weld(*merge([(x[1], x[2]) for x in ear])); b = b[a[b].mean(1)[:, 0] < mid]; a, b = compact(a, b); ht = BVHTree.FromPolygons(v.tolist(), f.tolist()); hc = np.array([0, *B['skull'][0].mean(0)[1:]]) + [mid, 0, 0]
    def clear(q): h = ht.ray_cast(Vector(hc), Vector(q - hc)); return np.linalg.norm(q - hc) - (h[3] if h[0] is not None else 0)
    up = np.array([clear(q) for q in a]); b = b[up[b].max(1) > -.0015]; pp = pieces(b, len(a)); lab, c = np.unique(pp[b[:, 0]], return_counts=True); b = b[pp[b[:, 0]] == lab[c.argmax()]]; a, b = compact(a, b); print('ear', len(b), 'triangles'); v, f = merge([(v, f), (a, b)])
# simplify: more detail on face, ears and hands
def simplify(v, f, n):
    me = bpy.data.meshes.new('m'); me.from_pydata((v * 100).tolist(), [], f.tolist()); ob = bpy.data.objects.new('m', me); bpy.context.scene.collection.objects.link(ob)
    vg = ob.vertex_groups.new(name='d'); hand = np.linalg.norm(v[:, None] - B['mc3.R'][0].mean(0), axis=2).min(1) < .13; fine = hand | (v[:, 1] > B['mandible'][0][:, 1].min() - .01)
    vg.add(np.where(fine)[0].tolist(), .35, 'REPLACE'); vg.add(np.where(~fine)[0].tolist(), 1, 'REPLACE'); vg.add(np.where(np.linalg.norm(v - EYE, axis=1) < .022)[0].tolist(), .06, 'REPLACE')
    m = ob.modifiers.new('d', 'DECIMATE'); m.ratio = n / len(f); m.use_collapse_triangulate = True; m.vertex_group = 'd'; m.vertex_group_factor = 1
    ev = ob.evaluated_get(bpy.context.evaluated_depsgraph_get()).to_mesh(); V = np.zeros(len(ev.vertices) * 3); ev.vertices.foreach_get('co', V); ev.calc_loop_triangles(); T = np.zeros(len(ev.loop_triangles) * 3, int); ev.loop_triangles.foreach_get('vertices', T); return V.reshape(-1, 3) / 100, T.reshape(-1, 3)
v, f = simplify(v, f, 32000); on = np.abs(v[:, 0] - mid) < 2e-4; v[on, 0] = mid; E = edges(f); print('half skin', len(v), 'points', len(f), 'triangles')
# carry it from the scan's pose to the app's
def dist(P, Q):   # from each point of P to the closest of Q
    t = KDTree(len(Q)); [t.insert(q, i) for i, q in enumerate(Q)]; t.balance(); return np.array([t.find(q)[2] for q in P])
def walk(*seeds):   # distance along the skin from one point
    nb = [[] for _ in v]; [(nb[a].append((b, d)), nb[b].append((a, d))) for (a, b), d in zip(E.tolist(), np.linalg.norm(v[E[:, 0]] - v[E[:, 1]], axis=1).tolist())]
    g = np.full(len(v), 9.); g[list(seeds)] = 0; q = [(0., int(x)) for x in seeds]
    while q:
        d, a = heapq.heappop(q)
        if d > g[a]: continue
        for b, w in nb[a]:
            if d + w < g[b]: g[b] = d + w; heapq.heappush(q, (d + w, b))
    return g
def span(k): x = B[k][0]; w = np.linalg.eigh(np.cov((x - x.mean(0)).T))[1][:, 2]; return np.ptp((x - x.mean(0)) @ w)
def tip(k, frm): x = B[k][0]; x = x[np.linalg.norm(x - B[frm][0].mean(0), axis=1).argmax()]; return np.linalg.norm(v - x, axis=1).argmin()
hand_len = span('ph3p.R') + span('ph3m.R') + span('ph3d.R') + span('mc3.R') + .03; fore = hand_len + span('ulna.R'); armlen = fore + span('humerus.R'); garm = walk(tip('ph3d.R', 'mc3.R'))
gf = {i: walk(tip(f'ph{i}d.R', f'mc{i}.R')) for i in range(1, 6)}; free = {i: span(f'ph{i}d.R') + (span(f'ph{i}m.R') if i > 1 else 0) + .45 * span(f'ph{i}p.R') for i in gf}; root = {i: free[i] + .8 * span(f'ph{i}p.R') for i in gf}
hum = span('humerus.R'); cuff = walk(*np.where((garm > fore + .3 * hum) & (garm < fore + .45 * hum))[0])   # from a ring round the middle of the upper arm
isfree = np.any([gf[i] < free[i] for i in gf], 0)
def allowed(k):   # which skin may ride on bone k, so neighbours across a gap (finger to finger, hand to thigh) never mix
    m = re.match(r'ph(\d)', k)
    if m: i = int(m[1]); return (gf[i] < root[i]) & ~np.any([gf[j] < free[j] for j in gf if j != i], 0)
    if re.match(r'(radius|ulna|scaphoid|lunate|triq|pisi|trap|capi|hama|mc)', k): return (garm < fore + .07) & ~isfree
    if k == 'humerus.R': return (garm > fore - .12) & (cuff < .75 * hum)
    return garm > fore + .55 * span('humerus.R')
trunk = (garm > armlen) & (v[:, 1] > B['femur.R'][0][:, 1].max() - .06) & (v[:, 1] < B['vert.T9'][0][:, 1].mean())
sigma = lambda s: np.where(garm < hand_len, .004, np.where(trunk, .024, s))[:, None]
# the armpit: cut level with it, the arm falls off as a piece of its own, and what stays is chest however near the arm bone is
def cut(y): g = f[(v[f][:, :, 1] < y).all(1)]; p = pieces(g, len(v)); return p == p[tip('ph3d.R', 'mc3.R')]
lo, hi = B['ulna.R'][0][:, 1].max(), B['humerus.R'][0][:, 1].max()
while hi - lo > .001: y = (lo + hi) / 2; lo, hi = (lo, y) if (cut(y) & on).any() else (y, hi)
armside = cut(lo); print('armpit in the scan at %.3f, arm piece %d points' % (lo, armside.sum())); deep = 4 * np.maximum(0, lo + .02 - v[:, 1]); chestside = np.where(armside, 0, deep) * (garm > fore)
def soften(D, sig, it, ks): D = D + np.stack([1.2 * np.maximum(0, cuff - .42 * hum) + chestside if k == 'humerus.R' else 0 * cuff for k in ks], 1) + 50. * ~np.stack([allowed(k) for k in ks], 1); sig = sigma(sig); W = np.exp(-(D - D.min(1)[:, None]) / sig); W /= W.sum(1)[:, None]; W = smooth(W, E, it); return W / W.sum(1)[:, None]
chest = [k for k in B if re.match(r'(rib|sternum|vert\.T)', k)]; G = [(k, [k]) for k in B if k not in chest and k != 'mandible'] + [('rib5.R', chest)]
pts = lambda ks: np.vstack([sample(*B[k], 260 if len(ks) == 1 else 70) for k in ks]); W = soften(np.array([dist(v, pts(ks + (['mandible'] if k == 'skull' else []))) for k, ks in G]).T, .010, 14, [k for k, _ in G])
A = np.array([F[k]['A'] for k, _ in G]); T = np.array([F[k]['t'] for k, _ in G]); U, sg, Vt = np.linalg.svd(A); R = U @ Vt; St = np.einsum('nji,nj,njk->nik', Vt, sg, Vt)
u, _, vt = np.linalg.svd(np.einsum('vb,bij->vij', W, R)); u[np.linalg.det(u @ vt) < 0, :, 2] *= -1; Rb, Sb = u @ vt, np.einsum('vb,bij->vij', W, St)
def onaxis(k):
    q = B[k][0]; w = np.linalg.eigh(np.cov((q - q.mean(0)).T))[1][:, 2]; z = (q - q.mean(0)) @ w; return q.mean(0) + np.clip((v - q.mean(0)) @ w, z.min(), z.max())[:, None] * w
limb = ('humerus', 'radius', 'ulna', 'femur', 'tibia', 'fibula', 'ph', 'mc'); K = np.zeros_like(v)
for i, (k, _) in enumerate(G): K += W[:, i:i + 1] * (onaxis(k) if k.startswith(limb) else v)
K = smooth(K, E, 4); P = np.einsum('vij,vj->vi', Rb @ Sb, v - K) + np.einsum('vb,vbi->vi', W, np.einsum('bij,vj->vbi', A, K) + T[None])
P[on, 0] = 0; P[:, 0] = np.where(on, 0, np.minimum(P[:, 0], -1e-4))
def soft(x, zone, it): return smooth(x, E, it, .6, zone)   # even out a patch, holding its border
low = np.interp(v[:, 2], gap[:, 0], gap[:, 1]); up = np.clip((v[:, 1] - low) / (gy - low), 0, 1); mids = np.interp(v[:, 2], gap[:, 0], gap[:, 2]) * (1 - up) + gx * up
pit = (np.abs(v[:, 0] - mids) < .022) & (v[:, 1] > low - .03) & (v[:, 1] < gy + .02) & (v[:, 2] > gap[0, 0] - .03) & (v[:, 2] < gap[-1, 0] + .03)
legs = (v[:, 0] > mid - .055) & (v[:, 1] > base - .03) & (v[:, 1] < roof(v[:, 2]) + .02); print('smoothed walls: armpit %d, legs %d points' % (pit.sum(), legs.sum()))
P = soft(P, legs, 10); P = soft(P, pit, 60); P[on, 0] = 0; P[~on, 0] = np.minimum(P[~on, 0], -1e-4)
# the skin lies over everything under it: where a muscle, vessel or nerve of the app comes out, or nearly, the skin round it is moved outwards
def cover(P, tissue, it=6, most=.016):
    n = len(P); at = np.vstack([p for p, _ in tissue]); room = np.concatenate([np.full(len(p), g) for p, g in tissue]); P0, live, face = P, np.arange(len(at)), np.vstack([f, f[:, ::-1] + n])
    for k in range(it):
        t = BVHTree.FromPolygons(np.vstack([P, P * [-1, 1, 1]]).tolist(), face.tolist()); need = np.zeros(n); deep = np.zeros(len(live))
        for j, i in enumerate(live):
            c, m, q, d = t.find_nearest(Vector(at[i])); w = winds(t, at[i]) if d < .03 else 1
            deep[j] = d + room[i] if w < 1 else -1 if w > 1 or (Vector(at[i]) - c).dot(m) > 0 else room[i] - d   # in a fold: covered twice, or the wall next to it is that of the neighbour
            if deep[j] > 0: a = face[q] % n; need[a] = np.maximum(need[a], deep[j])
        print('cover: step %d, %d points, worst %.1f mm' % (k, (deep > 0).sum(), max(deep.max(), 0) * 1000)); live = live[(deep > -.012) | (deep == -1)]
        if deep.max() < 2e-4: break
        need = np.maximum(need, smooth(need, E, 3)); N = vnorm(P, f); N[on, 0] = 0; N = smooth(N, E, 2); N /= np.linalg.norm(N, axis=1)[:, None]; move = smooth(P + N * need[:, None] - P0, E, 1); size = np.linalg.norm(move, axis=1)[:, None]
        P = P0 + move * np.minimum(1, most / (size + 1e-12)); P[on, 0] = 0; P[~on, 0] = np.minimum(P[~on, 0], -1e-4)
    return P
def winds(t, p):   # how often the skin winds round p, the middle of three rays: 0 outside, 2 where two parts overlap in a fold
    n = []
    for d in (Vector((.31, .17, .935)).normalized(), Vector((-.52, .11, .847)).normalized(), Vector((.13, -.21, -.969)).normalized()):
        q, m = Vector(p), 0
        while (h := t.ray_cast(q, d))[0] is not None: m += 1 if h[1].dot(d) > 0 else -1; q = h[0] + d * 1e-5
        n.append(m)
    return sorted(n)[1]
bytes_ = open(nowd + '/app.bin', 'rb').read(); under = [(np.frombuffer(bytes_, '<f4', s['np'] * 3, s['p']).reshape(-1, 3).astype(float), .0022 if s['kind'] == 'muscle' else .001) for s in raw if s['kind'] in ('muscle', 'artery', 'vein', 'nerve') and not re.match(r'(eyeball|orbicularisOculi|brain)|.*\.L$', s['id'])]
blend = lambda x, much, it: x + (smooth(x, E, it) - x) * np.clip(much, 0, 1)[:, None]   # evened out, fading at the edge
P = blend(P, (1 + P[:, 0] / .04) * (P[:, 2] < 0) * np.clip((P[:, 1] - .98) / .05, 0, 1) * np.clip((1.52 - P[:, 1]) / .05, 0, 1), 14); P[on, 0] = 0   # or the two halves would meet in a ridge down the back
P = cover(P, [(p[p[:, 0] < .001], g) for p, g in under])
P = blend(P, smooth(pit.astype(float), E, 6) * 2, 4)   # the folds of the armpit, uneven where arm and chest were pushed apart
# joint weights
B2 = {s['id']: now[s['id']] for s in raw if s['id'] in F}; fr = {}
for k in B2: fr.setdefault(B2[k][2][0][0], []).append(k)
names = list(fr); W2 = soften(np.array([dist(v, np.vstack([sample(*B[k], 260 if len(fr[n]) == 1 else 90) for k in fr[n]])) for n in names]).T, .012, 9, [fr[n][0] for n in names])   # measured in the scan's pose, where the hands hang clear of the thighs
W2 = soft(W2, legs, 6); W2 = soft(W2, pit, 25); W2 /= W2.sum(1)[:, None]
# fat: how far (relative) each part of the body fills out
amt = lambda n: 1 if n in ('pelvis', 'T12') or re.match(r'L\d', n) else .62 if n.startswith('fem') else .4 if n.startswith(('hum', 'tib', 'scap')) else .22 if n.startswith(('C', 'elb', 'rad')) else .1
fat = smooth(W2 @ np.array([amt(n) for n in names]), E, 20)
def region(b): return 'head' if b in ('skull',) or b.startswith('vert.C') else 'ul' + b[-1] if re.match(r'(humerus|ulna|radius|scaphoid|lunate|triq|pisi|trap|capi|hama|mc|ph|scapula|clavicle)', b) else 'll' + b[-1] if re.match(r'(femur|tibia|fibula|patella|talus|calc|navi|cub|cun|mt|toe)', b) else 'trunk'
rn = ['head', 'trunk', 'ulR', 'ulL', 'llR', 'llL']
# the triangles on the border of two regions are divided along it, so a region shown alone ends in a clean line
R = smooth(np.array([W2[:, [region(fr[n][0]) == r for n in names]].sum(1) for r in rn]).T, E, 6)
def divide(f, g, near=.12):   # the triangles f divided where g changes sign, and the new points: between a and b, t of the way. A border that all but meets a point is led through it
    a, b = np.unique(np.sort(np.vstack([f[:, [0, 1]], f[:, [1, 2]], f[:, [2, 0]]]), 1), axis=0).T; g = g.copy()
    c = g[a] * g[b] < 0; t = g[a][c] / (g[a] - g[b])[c]; g[a[c][t < near]] = 0; g[b[c][t > 1 - near]] = 0
    c = g[a] * g[b] < 0; a, b = a[c], b[c]; t = g[a] / (g[a] - g[b]); new = {e: len(g) + k for k, e in enumerate(zip(a.tolist(), b.tolist()))}; out = []
    for i, j, k in f.tolist():
        ring = [p for q in ((i, j), (j, k), (k, i)) for p in (q[0], new.get((min(q), max(q)))) if p is not None]
        while len(ring) > 3 and ring[0] < len(g): ring = ring[1:] + ring[:1]   # a fan from a new point has every piece on one side
        out += [[ring[0], ring[n], ring[n + 1]] for n in range(1, len(ring) - 1)]
    return np.array(out), a, b, t
n = len(P)
for k in range(len(rn)):
    f, a, b, t = divide(f, R[:, k] - np.delete(R, k, 1).max(1)); on = np.r_[on, on[a] & on[b]]
    P, W2, R, fat = [np.concatenate([x, (x[a].T * (1 - t) + x[b].T * t).T]) for x in (P, W2, R, fat)]
tr = R[f].sum(1).argmax(1); print('region borders:', len(P) - n, 'points added')
# mirror to the left
twin = np.arange(len(P)) + len(P); keepL = ~on; idx = np.where(on, np.arange(len(P)), 0); idx[keepL] = len(P) + np.arange(keepL.sum()); V = np.vstack([P, P[keepL] * [-1, 1, 1]]); Fc = np.vstack([f, idx[f][:, ::-1]]); tr = np.r_[tr, np.array([0, 1, 3, 2, 5, 4])[tr]]
bones = [fr[n][0] for n in names]; left = [b[:-1] + 'L' if b.endswith('.R') else b for b in bones]; allb = bones + [b for b in left if b not in bones]; m = {b: i for i, b in enumerate(allb)}
WW = np.zeros((len(V), len(allb))); WW[:len(P), :len(bones)] = W2; q = W2[keepL]
for i, b in enumerate(left): WW[len(P):, m[b]] += q[:, i]
for i, b in enumerate(left):   # points on the midline share both sides
    if b != bones[i]: s = WW[:len(P), i] * on / 2; WW[:len(P), i] -= s; WW[:len(P), m[b]] += s
top = np.argsort(-WW, axis=1)[:, :4]; tw = np.take_along_axis(WW, top, 1); tw /= tw.sum(1)[:, None]; tb8 = np.floor(tw * 255).astype(int); tb8[:, 0] += 255 - tb8.sum(1); Fat = np.r_[fat, fat[keepL]]
o = np.argsort(tr, kind='stable'); Fc, tr = Fc[o], tr[o]
o0, s = V.min(0), np.ptp(V, 0).max() / 65535; Q = np.round((V - o0) / s).astype(np.int64); dq = np.diff(Q, axis=0, prepend=0).astype('<u2').T.tobytes(); fi = Fc.ravel(); blob = dq + b'\0' * (-len(dq) % 4) + np.diff(fi, prepend=0).astype('<i4').tobytes() + top.astype('u1').tobytes() + tb8.astype('u1').tobytes() + np.clip(Fat * 255, 0, 255).astype('u1').tobytes()
z = zlib.compressobj(9, zlib.DEFLATED, -15); c = z.compress(blob) + z.flush(); mats = {s['id']: s['tags'][0][4] for s in raw}
head = {'nv': len(V), 'ni': len(fi), 'b': [round(float(x), 6) for x in o0], 's': float(s), 'bones': allb, 'rest': [[round(x, 6) for x in mats[b]] for b in allb], 'parts': [[n, int((tr < i).sum() * 3), int((tr == i).sum() * 3)] for i, n in enumerate(rn)]}
open(out, 'w', encoding='utf8').write('// Generated by tools/bones/skin.py. Skin surface: BodyParts3D, (c) The Database Center for Life Science, licensed under CC Attribution 4.0 International;\n// fitted to this rig, simplified, mirrored and smoothed.\nconst SKIN_HEAD = ' + json.dumps(head, separators=(',', ':')) + ';\nconst SKIN_DATA = \'' + base64.b64encode(c).decode() + '\';\n')
print('skin', len(V), 'points', len(Fc), 'triangles', os.path.getsize(out) // 1024, 'KB; joints', len(allb), head['parts'])
