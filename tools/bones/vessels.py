# Blood vessels, nerves, heart and brain for the rig: blender -b -P vessels.py -- <scan root: obj, obj2> <fit dir> <export of the rig: bone,muscle anat> <out js> [only these keys]
# A scanned vessel is a thin bent tube of uneven triangles. Here its centre line and width are measured, carried onto the app's bones, and a clean
# tube is swept along them (hollow where it is wide enough), so it stays round when a joint bends. Heart and brain keep their scanned surfaces.
import sys, os, json, heapq, re, time, pickle, collections; sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree
from fitlib import *
from carry import *
parts_of = lambda e: [x for w in (e.get('t', '') + ' ' + e.get('b', '')).split() for x in w.split('>') if x[0] != '~']
def path_of(root, i):
    for d in ('obj2', 'obj'):
        p = f'{root}/{d}/FJ{i}.obj'
        if os.path.exists(p): return p
    raise SystemExit('no scan part %s' % i)
def part(root, i, mirror=False):   # a scan part, corners joined; mirror: a left part turned into a right one
    _, v, f = read_obj(path_of(root, i)); v, f = weld(v, f)
    if mirror: v = v * [-1, 1, 1]; f = f[:, ::-1]
    return v, f
def refine(v, f, L):   # cut long edges in half until none is longer than L (one length, or one for each point)
    for _ in range(14):
        e = np.stack([f, np.roll(f, -1, 1)], 2); long_ = np.linalg.norm(v[e[..., 0]] - v[e[..., 1]], axis=2) > (L if np.isscalar(L) else np.minimum(L[e[..., 0]], L[e[..., 1]]))
        if not long_.any(): break
        k = np.sort(e[long_], axis=1); u, inv = np.unique(k, axis=0, return_inverse=True); mid = np.full(long_.shape, -1); mid[long_] = len(v) + inv.ravel(); v = np.vstack([v, v[u].mean(1)])
        if not np.isscalar(L): L = np.r_[L, L[u].min(1)]
        c = long_.sum(1); out = [f[c == 0]]
        for r in range(3):
            g, m = np.roll(f, -r, 1), np.roll(mid, -r, 1); o = m >= 0; a = (c == 1) & o[:, 0]; b = (c == 2) & o[:, 0] & o[:, 1]
            for s, T in ((a, [(g[:, 0], m[:, 0], g[:, 2]), (m[:, 0], g[:, 1], g[:, 2])]), (b, [(m[:, 0], g[:, 1], m[:, 1]), (g[:, 0], m[:, 0], m[:, 1]), (g[:, 0], m[:, 1], g[:, 2])])): out += [np.stack(t, 1)[s] for t in T]
        s = c == 3; out += [np.stack(t, 1)[s] for t in ((f[:, 0], mid[:, 0], mid[:, 2]), (mid[:, 0], f[:, 1], mid[:, 1]), (mid[:, 2], mid[:, 1], f[:, 2]), (mid[:, 0], mid[:, 1], mid[:, 2]))]; f = np.vstack(out)
    return v, f
def split(n, E):   # connected pieces
    p = np.arange(n)
    while True:
        q = p.copy(); m = np.minimum(p[E[:, 0]], p[E[:, 1]]); np.minimum.at(q, E[:, 0], m); np.minimum.at(q, E[:, 1], m); q = q[q]
        if (q == p).all(): return p
        p = q
def reach(n, nb, s):   # distance along the surface from point s
    d = np.full(n, 1e9); d[s] = 0; h = [(0., s)]
    while h:
        x, i = heapq.heappop(h)
        if x > d[i]: continue
        for j, w in nb[i]:
            y = x + w
            if y < d[j]: d[j] = y; heapq.heappush(h, (y, j))
    return d
def skeleton(v, f):   # centre lines of a tube with branches: [(points, radius at each)], branches start on the line they leave
    comp = split(len(v), np.vstack([f[:, :2], f[:, 1:]])); cr = np.cross(v[f[:, 1]] - v[f[:, 0]], v[f[:, 2]] - v[f[:, 0]]); area = np.linalg.norm(cr, axis=1) / 2; vol = (v[f[:, 0]] * cr).sum(1) / 6; w0 = comp[f[:, 0]]
    rad = np.clip(2 * np.abs(np.bincount(w0, vol, len(v))) / (np.bincount(w0, area, len(v)) + 1e-12), 2.5e-4, .02); v, f = refine(v, f, .75 * rad[comp])   # width of a tube: twice its volume over its surface
    E = np.unique(np.sort(np.vstack([f[:, [0, 1]], f[:, [1, 2]], f[:, [2, 0]]]), axis=1), axis=0); L = np.linalg.norm(v[E[:, 0]] - v[E[:, 1]], axis=1); nb = [[] for _ in v]
    for (a, b), w in zip(E.tolist(), L.tolist()): nb[a].append((b, w)); nb[b].append((a, w))
    comp = split(len(v), E); out = []; cr = np.cross(v[f[:, 1]] - v[f[:, 0]], v[f[:, 2]] - v[f[:, 0]]); area = np.linalg.norm(cr, axis=1) / 2; vol = (v[f[:, 0]] * cr).sum(1) / 6
    for c in np.unique(comp):
        m = np.where(comp == c)[0]; mf = comp[f[:, 0]] == c
        if len(m) < 8: continue
        A = area[mf].sum(); r0 = max(2 * abs(vol[mf].sum()) / A, 2e-4); d = reach(len(v), nb, m[0]); s = m[d[m].argmax()]; d = reach(len(v), nb, s); e = E[comp[E[:, 0]] == c]; h = 1.7 * r0; b = np.full(len(v), -1); b[m] = (d[m] / h).astype(int)
        same = b[e[:, 0]] == b[e[:, 1]]; g = split(len(v), e[same]); ids, inv = np.unique(g[m], return_inverse=True); node = np.full(len(v), -1); node[m] = inv; k = len(ids); P = np.zeros((k, 3)); cnt = np.bincount(inv, minlength=k); [np.add.at(P[:, x], inv, v[m][:, x]) for x in range(3)]; P /= cnt[:, None]
        G = [set() for _ in range(k)]
        for a, q in np.unique(np.sort(node[e[~same]], axis=1), axis=0).tolist(): G[a].add(q); G[q].add(a)
        # drop stubs: ends that are only a few points of the wall
        for _ in range(3):
            for a in range(k):
                if len(G[a]) == 1:
                    q = next(iter(G[a]))
                    if len(G[q]) > 2 or cnt[a] < 4: G[q].discard(a); G[a].clear()
        deg = [len(x) for x in G]; seen = set(); chains = []
        starts = [a for a in range(k) if deg[a] and deg[a] != 2] or [next((a for a in range(k) if deg[a]), 0)]
        for a in starts:
            for q in list(G[a]):
                if (a, q) in seen: continue
                ch = [a, q]; seen |= {(a, q), (q, a)}
                while deg[ch[-1]] == 2 and ch[-1] != a:
                    nx = [x for x in G[ch[-1]] if x != ch[-2]]
                    if not nx: break
                    seen |= {(ch[-1], nx[0]), (nx[0], ch[-1])}; ch.append(nx[0])
                chains.append(ch)
        pts = {n: v[m][inv == n] for n in {x for ch in chains for x in ch}}
        for ch in chains:
            Q = P[ch]; t = np.gradient(Q, axis=0) if len(Q) > 1 else np.zeros_like(Q); t /= np.linalg.norm(t, axis=1)[:, None] + 1e-12; R = []
            for n, q, u in zip(ch, Q, t): w = pts[n] - q; w -= (w @ u)[:, None] * u; R.append(np.linalg.norm(w, axis=1).mean())
            R = np.array(R); j0, j1 = deg[ch[0]] > 2, deg[ch[-1]] > 2; ln = np.linalg.norm(np.diff(Q, axis=0), axis=1).sum(); med = np.median(R[1:-1] if len(R) > 4 else R)
            if (j0 != j1) and ln < 2.6 * max(R[0] if j0 else R[-1], med): continue   # a bump, not a branch
            R = np.minimum(R, 1.35 * med) if len(R) > 5 and np.ptp(R) > .9 * med and med < .003 else R
            if j0: R[0] = R[min(2, len(R) - 1)]
            if j1: R[-1] = R[max(-3, -len(R))]
            out.append([Q, R, j0, j1])
    return out
def lines(root, cache, i):   # centre lines of part i, measured once and kept
    p = f'{cache}/{i}.pkl'
    if os.path.exists(p): return pickle.load(open(p, 'rb'))
    v, f = part(root, i.lstrip('m'), i[0] == 'm'); K = skeleton(v, f); cr = np.cross(v[f[:, 1]] - v[f[:, 0]], v[f[:, 2]] - v[f[:, 0]]); r = 2 * abs((v[f[:, 0]] * cr).sum() / 6) / (np.linalg.norm(cr, axis=1).sum() / 2)
    big = max(K, key=lambda q: len(q[0])); g = np.clip(r / np.median(big[1]), 1, 1.7) if len(K) < 4 else 1.25; K = [(q[0], q[1] * g, q[2], q[3]) for q in K]; os.makedirs(cache, exist_ok=True); pickle.dump(K, open(p + '.tmp%d' % os.getpid(), 'wb')); os.replace(p + '.tmp%d' % os.getpid(), p); return K
if sys.argv[sys.argv.index('--') + 1] == 'lines':   # -- lines <scan root> <fit dir> <share> <of>: measure one share of the parts, so several can run side by side
    root, fitd, a, b = sys.argv[sys.argv.index('--') + 2:][:4]; src = open(__file__, encoding='utf8').read(); exec(src[src.index('\nSUB = '):src.index('\nSOLID = ')]); ids = {x for L in V.values() for e in L for x in parts_of(e)}
    size = lambda i: max([os.path.getsize(f'{root}/{d}/FJ{i.lstrip("m")}.obj') for d in ('obj', 'obj2') if os.path.exists(f'{root}/{d}/FJ{i.lstrip("m")}.obj')] or [0]); todo = sorted((i for i in ids if size(i)), key=lambda i: -size(i))[int(a)::int(b)]
    for i in todo: lines(root, fitd + '/lines', i)
    print('LINES', len(todo)); sys.exit()
root, fitd, rigd, out = sys.argv[sys.argv.index('--') + 1:][:4]; only = (sys.argv[sys.argv.index('--') + 5:] + [''])[0]; T0 = time.time()
from softpack import Pack
from nerves import lay
SK = lambda x: np.clip(x, 0, 1) ** 2 * (3 - 2 * np.clip(x, 0, 1)); norm = lambda a: a / (np.linalg.norm(a, axis=-1)[..., None] + 1e-12)
# key: what it is made of. who: 0 both sides, 1 right or midline only, 2 left only. t: main lines, parts joined end to end with > (m = left part, mirrored;
# ~name = a stretch the scan does not have, points in the app's space); b: branches
SUB = '1725 1937 2303 2307 2308 2309 2284 2276 2278 2209'; NECK = {   # x, y, z, radius: laid through the free space between the scanned neck muscles, the vein outside and behind the artery
 'carotid': [(-.0185, 1.504, -.003, .0037), (-.0197, 1.512, -.0105, .0037), (-.0205, 1.521, -.0125, .0037), (-.0212, 1.530, -.0105, .0037), (-.0228, 1.539, -.008, .0038), (-.0252, 1.5465, -.0062, .0040), (-.0290, 1.553, -.0048, .0034), (-.0325, 1.559, -.0035, .0026)],
 'external': [(-.0262, 1.5475, -.0045, .0024), (-.0300, 1.557, .003, .0023), (-.0365, 1.565, .004, .0022), (-.0415, 1.573, -.001, .0022), (-.0455, 1.584, -.0095, .0021), (-.0485, 1.598, -.0155, .0020), (-.0505, 1.614, -.0175, .0018)],
 'jugular': [(-.0262, 1.5105, .0035, .0043), (-.0285, 1.517, -.0065, .0044), (-.0288, 1.526, -.0125, .0044), (-.0285, 1.536, -.0148, .0042), (-.0295, 1.546, -.0168, .0042), (-.0308, 1.557, -.0180, .0042), (-.0322, 1.570, -.0160, .0040), (-.0328, 1.584, -.0185, .0040), (-.0300, 1.598, -.0168, .0040), (-.0315, 1.611, -.0145, .0038), (-.0345, 1.6215, -.0145, .0034)],
}
V = {
 'aorta': [dict(who=1, t='3413>3411>3427', b='1961 1967 3636'), dict(who=2, b='m1975 m3632')], 'brachiocephalic': [dict(who=1, t='3417')],
 'carotid': [dict(who=1, t='3564>~carotid>1682', b='~external'), dict(who=2, t='m3483>~carotid>1682', b='~external')], 'jugular': [dict(who=1, t='3585>~jugular'), dict(who=2, t='m3485>~jugular')],
 'subclavian': [dict(t='2268', b='2263 2282 2304 2361 2298 2273 2305 1938 2264 2291 2292'), dict(who=1, t='3579', b=SUB), dict(who=2, t='m3479', b=SUB)],
 'brachialA': [dict(t='2271', b='2277 2262 2362 2373 2267')], 'radialA': [dict(t='2294', b='2295 2283 2279 2289 2371 2372 2342 2363 2347')],
 'ulnarA': [dict(t='2310', b='2293 2311 2275 2266 2297 2288 2300 2343 2344 2345 2370 2364 2365 2366 2367 2368 2369 2346')],
 'iliacA': [dict(who=1, t='3565>3567', b='3569'), dict(who=2, t='m3464>m3466', b='m3468')], 'femoralA': [dict(t='2143', b='2203 2195 2158 2057 2137 2127')], 'poplitealA': [dict(t='2170', b='2150 2152 2162 2166 2167')],
 'postTibialA': [dict(t='2172', b='2197 2159 2164 2169 2179 2206 2196 2204 2205')], 'antTibialA': [dict(t='2130>2055', b='2131 2133 2163 2136 2141')],
 'svc': [dict(who=1, t='3645', b='3583 3482 3416 3434 1981 1994 1991 1993'), dict(who=2, b='m1985')], 'subclavianV': [dict(t='2269', b='2285 2274 2299 2302 2306 2265'), dict(who=1, t='3587'), dict(who=2, t='m3486')],
 'ivc': [dict(who=1, t='3659>3441', b='3635'), dict(who=2, b='m3631')], 'iliacV': [dict(who=1, t='3566>3568', b='3570 3571 3572'), dict(who=2, t='m3465>m3484', b='m3469 m3470 m3471')],
 'cephalic': [dict(t='2272', b='2280')], 'basilic': [dict(t='2270')], 'medianCubital': [dict(t='2287', b='2286')], 'brachialV': [dict(t='2341 2296 2312', b='2281 2301 2290 2350 2353 2354 2355 2356 2357 2358 2359 2360 2349 2351 2352')],
 'femoralV': [dict(t='2144>2171', b='2135 2201 2202 2151 2153 2181 2182')], 'greatSaphenous': [dict(t='2145', b='2061 2062 2199 2198')], 'smallSaphenous': [dict(t='2176')], 'tibialV': [dict(t='2173 2193 2200', b='2132 2129 2160 2165 2207 2175')],
 'coronaryA': [dict(who=1, b=' '.join(map(str, [*range(2631, 2655), 2667, 2668, *range(2670, 2678), *range(2692, 2701), *range(2714, 2724)])))],
 'cardiacV': [dict(who=1, b=' '.join(map(str, [2655, 2656, *range(2657, 2667), *range(2678, 2692), *range(2701, 2714), *range(2725, 2734)])))],
}
SOLID = {   # surfaces kept as scanned, each moving with one bone: key: (who, bone, share of the triangles kept, parts)
 'heart': (1, 'heart', .35, '2428 2438 2439'), 'pulmonaryTrunk': (1, 'heart', .35, '2966 3019 2924'), 'pulmonaryVeins': (1, 'heart', .5, '2925 2933 2944 2950 2955 3020 3040'),
 'brain': (0, 'skull', .35, '1733 1740 1745 1747 1749 1784 1786 1788 1790 1792 1798 1801 1834 1836 1842 1794 1838 1840 1793'), 'brainStem': (0, 'skull', .3, '1822 1831 1817 1821 1827 1819 1820'), 'cerebellum': (0, 'skull', .3, '1830'), 'whiteMatter': (0, 'skull', .12, '1806'), 'callosum': (1, 'skull', .12, '1742'),
}
C = Carry(root, fitd, rigd); frame = lambda n: 'thorax' if re.fullmatch(r'T\d+', n) else n if re.fullmatch(r'(pelvis|head|[LC]\d)', n) else n[:-1]
UP = dict(L5='pelvis', L4='L5', L3='L4', L2='L3', L1='L2', thorax='L1', C7='thorax', C6='C7', C5='C6', C4='C5', C3='C4', C2='C3', C1='C2', head='C1', scap='thorax', clav='thorax', hum='scap', elb='hum', rad='elb', hand='rad', tmcp='hand', tip='tmcp', fem='pelvis', tib='fem', foot='tib', foot2='foot', pat='fem')
for i in range(4): UP['mcp%d' % i] = 'hand'; UP['pip%d' % i] = 'mcp%d' % i; UP['dip%d' % i] = 'pip%d' % i
mats = {s['id']: np.array(s['tags'][0][4]).reshape(4, 4).T for s in json.load(open(rigd + '/app.json')) if s['tags']}; FR, HOME = {}, {}   # bones and centre of each joint frame
for k, b in C.B.items():
    if re.match(r'(patella|mandible|hyoid)', k): continue
    n = frame(b[4]); FR.setdefault(n, []).append((C.bone(k, b[0]), b[1])); HOME.setdefault(n, mats[k.replace('cart', 'rib')][:3, 3])
FR.pop('clav'); FRL = FR; FR = {n: BVHTree.FromPolygons(*[x.tolist() for x in merge(L)]) for n, L in FR.items()}; NAMES = sorted(FR)   # not the collarbone: the vessels under it lie on the first rib
limb = lambda n: 'arm' if re.match(r'(hum|elb|rad|hand|mcp|pip|dip|tmcp|tip)', n) else 'leg' if re.match(r'(fem|tib|foot|pat)', n) else 'hip' if re.match(r'(pelvis|L\d)', n) else ''
KEEP = {'arm': ('arm', ''), 'leg': ('leg', 'hip'), '': ('hip', '')}   # what a vessel of each limb can follow: a hand hangs beside the hip, but nothing in it moves with the hip
def chain_up(n): r = [n]; [r.append(UP[r[-1]]) for _ in range(20) if r[-1] in UP]; return r
def between(a, b):   # joints passed on the way from frame a to frame b
    A, B = chain_up(a), chain_up(b); top = next((x for x in A if x in B), None); return [x for x in A[:A.index(top)] + B[:B.index(top)]] if top else []
there = lambda i: any(os.path.exists(f'{root}/{d}/FJ{i.lstrip("m")}.obj') for d in ('obj', 'obj2')); need = [i for i in sorted({i for L in V.values() for e in L for i in parts_of(e)}) if there(i)]; LINES = {i: lines(root, fitd + '/lines', i) for i in need}
# one smooth move from the scan to the app for all of them, so vessels that touch still touch
solid_v = {i: part(root, i) for w, b, s, L in SOLID.values() if b == 'heart' for i in L.split()}; hv = np.vstack([v for v, f in solid_v.values()]); hs = hv[np.random.default_rng(1).permutation(len(hv))[:900]]; hq = C(hs, only=r'(sternum|cart|rib[2-8]|vert\.T)')[0]; HA, Ht = affine(hs, hq, .9, 1.1)
hb = BVHTree.FromPolygons(*[x.tolist() for x in merge(list(solid_v.values()))]); mark = [need, *(os.path.getmtime(p) for p in (fitd + '/fit.json', rigd + '/app.json'))]; kept_ = fitd + '/moved.pkl'; LINE = pickle.load(open(kept_, 'rb')) if os.path.exists(kept_) else [None]
if LINE[0] != mark:
    ALL = np.vstack([q[0] for i in need for q in LINES[i]]); of = np.concatenate([np.full(sum(len(q[0]) for q in LINES[i]), k) for k, i in enumerate(need)]); _, ks, D = C(ALL[::4]); side = np.array([limb(frame(C.B[k][4])) for k in ks])[D.argmin(1)]
    vote = lambda k: next((g for g, n in collections.Counter(side[of[::4] == k]).most_common() if g in ('arm', 'leg') and n > .25 * (of[::4] == k).sum()), ''); LIMB = {i: vote(k) for k, i in enumerate(need)}; at = np.array([LIMB[i] for i in need])[of]; move = np.zeros_like(ALL)
    for g, L in KEEP.items(): move[at == g] = C(ALL[at == g], only='(%s)$' % '|'.join(re.escape(k) for k, b in C.B.items() if limb(frame(b[4])) in L))[0] - ALL[at == g]
    near_heart = SK(1 - np.array([hb.find_nearest(Vector(p))[3] for p in ALL]) / .03)[:, None]; move = move * (1 - near_heart) + (ALL @ HA.T + Ht - ALL) * near_heart; new = np.zeros_like(ALL)
    for g in KEEP:
        o = np.where(at == g)[0]; o = o[np.argsort(ALL[o, 1])]; A_, m_ = ALL[o], move[o]
        for a in range(0, len(o), 500):   # smoothed over about 8 mm, among neighbours in height only
            q = A_[a:a + 500]; lo, hi = np.searchsorted(A_[:, 1], [q[0, 1] - .024, q[-1, 1] + .024]); w = np.exp(-((q[:, None] - A_[None, lo:hi]) ** 2).sum(2) / (2 * .008 ** 2)); new[o[a:a + 500]] = q + (w @ m_[lo:hi]) / w.sum(1)[:, None]
    n = 0; LINE = [mark, {}]
    for i in need:
        LINE[1][i] = []
        for q in LINES[i]: LINE[1][i].append((new[n:n + len(q[0])], q[1], LIMB[i])); n += len(q[0])
    pickle.dump(LINE, open(kept_, 'wb'))
LINE = LINE[1]; NERVE, more = lay(rigd, LINE, [(v @ HA.T + Ht, f) for v, f in solid_v.values()]); V.update(more)
arc = lambda P: np.r_[0, np.cumsum(np.linalg.norm(np.diff(P, axis=0), axis=1))]
def gauss(a, x, s):   # smooth values along a line, ends held
    w = np.exp(-((x[:, None] - x[None]) / s) ** 2 / 2); q = (w @ a) / w.sum(1).reshape(-1, *[1] * (a.ndim - 1)); e = SK(np.minimum(x, x[-1] - x) / (2 * s)).reshape(-1, *[1] * (a.ndim - 1)); return a * (1 - e) + q * e
def onto(P, q):   # nearest place on a line: point, distance, place along
    a, d = P[:-1], np.diff(P, axis=0); u = np.clip(((q - a) * d).sum(1) / ((d * d).sum(1) + 1e-15), 0, 1); c = a + u[:, None] * d; e = np.linalg.norm(c - q, axis=1); i = int(e.argmin()); return c[i], e[i], i + u[i]
BOX = {n: (np.min([v.min(0) for v, f in L], 0), np.max([v.max(0) for v, f in L], 0)) for n, L in FRL.items()}
def lead(P, g):   # which frame each point belongs to, and how clearly; g: the limb
    D = np.full((len(P), len(NAMES)), 1.); lo, hi = P.min(0) - .12, P.max(0) + .12
    for c, n in enumerate(NAMES):
        if limb(n) in KEEP[g] and (BOX[n][0] < hi).all() and (BOX[n][1] > lo).all(): D[:, c] = [FR[n].find_nearest(Vector(p))[3] for p in P]
    w = 1 / (D + .004) ** 4; w /= w.sum(1)[:, None]; return w.argmax(1), w.max(1), w
def wire(P, g):   # points that carry a line: on the bones it runs along, none close to a joint, where it swings from one bone to the next
    F, clear, w = lead(P, g); s = arc(P); n = len(P); free = np.zeros(n, bool); runs = []; i = 0
    while i < n:
        j = i
        while j + 1 < n and F[j + 1] == F[i]: j += 1
        runs.append([i, j, NAMES[F[i]]]); i = j + 1
    own = [i for i, r in enumerate(runs) if limb(r[2]) == g]; runs = [r for i, r in enumerate(runs) if limb(r[2]) == g or not g or not own or not own[0] < i < own[-1]]   # it leaves its limb only once
    runs = [r for r in runs if s[r[1]] - s[r[0]] > .009 or len(runs) == 1] or [[0, n - 1, NAMES[np.bincount(F).argmax()]]]
    joined = [runs[0]]
    for r in runs[1:]: joined[-1][1:2] = [r[1]] if r[2] == joined[-1][2] else [joined[-1][1]]; joined += [] if r[2] == joined[-1][2] else [r]
    runs = joined
    for a, b in zip(runs, runs[1:]):
        for j in between(a[2], b[2]):
            if re.match(r'[LC]\d|thorax|head', j): continue
            c, d, k = onto(P, HOME[j])
            if d < .075: free |= np.abs(s - np.interp(k, np.arange(n), s)) < np.clip(1.45 * d, .007, .055)
    A = [(runs[0][2], 0)]
    for a, b, nme in runs:
        ok = [k for k in range(a, b + 1) if not free[k] and .006 < s[k] < s[-1] - .006]
        if not ok: continue
        pick = [ok[0]]
        for k in ok[1:]:
            if s[k] - s[pick[-1]] > .055: pick.append(k)
        if s[ok[-1]] - s[pick[-1]] > .015: pick.append(ok[-1])
        A += [(nme, k) for k in pick]
    A.append((runs[-1][2], n - 1)); return A, len(runs) > 1
def cut(P, R, tol=.07, far=.009):   # as few rings as keep the shape
    s = arc(P); k = [0]; i = 0
    while i < len(P) - 1:
        j = i + 1
        while j + 1 < len(P) and s[j + 1] - s[i] < max(far, 2.2 * R[i]):
            q = P[i + 1:j + 1]; d = norm(P[j + 1] - P[i]); e = q - P[i]; e = np.linalg.norm(e - (e @ d)[:, None] * d, axis=1).max(); t = np.abs(np.interp(s[i + 1:j + 1], [s[i], s[j + 1]], [R[i], R[j + 1]]) - R[i + 1:j + 1]).max()
            if max(e, t) > tol * R[i] + .00006: break
            j += 1
        k.append(j); i = j
    return k
def tube(P, R, hollow):   # round tube, closed and rounded at the ends -> points, triangles, place along
    k = 16 if R.max() > .006 else 12 if R.max() > .0032 else 10 if R.max() > .0019 else 8 if R.max() > .0010 else 6; s = arc(P); T = norm(np.gradient(P, axis=0)); a = norm(np.cross(T[0], [0, 1., .13] if abs(T[0][1]) < .9 else [1., 0, 0])); N = [a]
    for i in range(1, len(P)): v = N[-1] - (N[-1] @ T[i]) * T[i]; N.append(norm(v))
    N = np.array(N); B = np.cross(T, N); w = np.linspace(0, 2 * np.pi, k, endpoint=False); ring = lambda q, r, n, b: q[:, None] + r[:, None, None] * (np.cos(w)[None, :, None] * n[:, None] + np.sin(w)[None, :, None] * b[:, None])
    def shell(P, R, N, B, round_):
        if round_: e = np.array([.92, .55]); P = np.vstack([P[:1] - T[:1] * R[0] * np.array([[.75]]), P[:1] - T[:1] * R[0] * .35, P, P[-1:] + T[-1:] * R[-1] * .35, P[-1:] + T[-1:] * R[-1] * .75]); R = np.r_[R[0] * .55, R[0] * .92, R, R[-1] * .92, R[-1] * .55]; N = np.vstack([N[:1]] * 2 + [N] + [N[-1:]] * 2); B = np.vstack([B[:1]] * 2 + [B] + [B[-1:]] * 2)
        n = len(P); V_ = ring(P, R, N, B).reshape(-1, 3); i = np.arange((n - 1) * k).reshape(n - 1, k); j = np.roll(i, -1, 1); F = [np.stack(q, -1).reshape(-1, 3) for q in ((i, j, j + k), (i, j + k, i + k))]; e = np.arange(k); g = np.roll(e, -1); V_ = np.vstack([V_, P[:1], P[-1:]])
        F += [np.stack([np.full(k, n * k), g, e], -1), np.stack([np.full(k, n * k + 1), e + (n - 1) * k, g + (n - 1) * k], -1)]; L = arc(P); return V_, np.vstack(F)[:, ::-1], np.r_[np.repeat(L, k), 0, L[-1]]
    V_, F, L = shell(P, R, N, B, True)
    if np.einsum('ij,ij->i', V_[F[:k, 0]] - P[0], np.cross(V_[F[:k, 1]] - V_[F[:k, 0]], V_[F[:k, 2]] - V_[F[:k, 0]])).sum() < 0: F = F[:, ::-1]
    if hollow and len(P) > 3: a, b, c = shell(P, R * .72, N, B, False); b = b if np.sign(np.einsum('ij,ij->i', a[b[:k, 0]] - P[0], np.cross(a[b[:k, 1]] - a[b[:k, 0]], a[b[:k, 2]] - a[b[:k, 0]])).sum()) < 0 else b[:, ::-1]; F = np.vstack([F, b + len(V_)]); V_ = np.vstack([V_, a]); L = np.r_[L, c]
    return V_, F, L
def join(chains):   # main line: parts end to end; short gaps and overlaps are closed
    P, R = chains[0][:2]
    if len(chains) > 1:
        q = chains[1][0]; P, R = (P[::-1], R[::-1]) if min(np.linalg.norm(P[0] - q[0]), np.linalg.norm(P[0] - q[-1])) < min(np.linalg.norm(P[-1] - q[0]), np.linalg.norm(P[-1] - q[-1])) else (P, R)
    for q, r, *_ in chains[1:]:
        if np.linalg.norm(P[-1] - q[-1]) < np.linalg.norm(P[-1] - q[0]): q, r = q[::-1], r[::-1]
        d = norm(P[-1] - P[-min(4, len(P))]); k = 0
        while k < len(q) - 3 and ((q[k] - P[-1]) @ d < .001 and np.linalg.norm(q[k] - P[-1]) < .03): k += 1
        P, R = np.vstack([P, q[k:]]), np.r_[R, r[k:]]
    return P, R
def even(P, R, step):   # points at even steps, the line and its width smoothed
    s = arc(P); s = s + np.arange(len(s)) * 1e-9; n = max(int(s[-1] / step), 4); x = np.linspace(0, s[-1], n + 1); P = np.c_[tuple(np.interp(x, s, P[:, c]) for c in range(3))]; R = np.interp(x, s, R); return gauss(P, x, 1.6 * step + .8 * np.median(R)), gauss(np.maximum(gauss(R, x, 3 * step), .0006), x, 3 * step)
pk, report = Pack(), []; bad = []
def vessel(key, e):
    who = e.get('who', 0); M_, B_ = [], []   # main lines and branches in the app's space
    get = lambda i: LINE.get(i, []) if i[0] != '~' else NERVE[i[1:]] if i[1:] in NERVE else [(np.array(NECK[i[1:]], float)[:, :3], np.array(NECK[i[1:]], float)[:, 3], '')]
    for t in e.get('t', '').split():
        ids = [x for x in t.split('>') ]; ch = [sorted(get(i), key=lambda q: -len(q[0])) for i in ids]; M_.append((*join([c[0] for c in ch]), max(c[0][2] for c in ch)))
        for c in ch: B_ += c[1:]
    for i in e.get('b', '').split():
        B_ += get(i)
    hollow = bool(e.get('t')) and not e.get('solid'); step = .0016
    M_ = [(*even(P, R, step if R.max() < .004 else .003), g) for P, R, g in M_]; Vs, Fs, Ls, Lk, n0 = [], [], [], [], 0; W = []; kept = [q[:2] for q in M_]
    ride = []   # for each kept line, how much every joint frame carries each of its points; what is missing from 1 follows the paths
    def on(n, name): S = np.zeros((n, len(NAMES))); S[:, NAMES.index(name)] = 1; return S
    def emit(P, R, hollow, lock=None):   # sweep it; lock: it moves with one bone, so longer rings will do
        k = cut(P, R, far=.009 if lock is None else .014); v, f, l = tube(P[k], R[k], hollow and R.max() > .0013); return v, f, l
    def add(v, f, l, S):
        nonlocal n0; Vs.append(v); Fs.append(f + n0); Ls.append(l); Lk.append(S); n0 += len(v)
    for P, R, g in M_:
        A, bends = wire(P, g); L = arc(P)[-1]
        if not bends: v, f, l = emit(P, R, hollow); add(v, f, l, on(len(v), A[0][0])); ride.append(on(len(P), A[0][0])); continue
        ride.append(np.zeros((len(P), len(NAMES))))
        # a long line gets a path of its own for each half, cut where it lies along one bone
        cuts = [0, len(P) - 1]; s = arc(P)
        while max(np.diff(s[cuts])) > .42:
            g = int(np.diff(s[cuts]).argmax()); lo, hi = s[cuts[g]], s[cuts[g + 1]]; inner = [k for (n1, k), (n2, k2) in zip(A[1:-1], A[2:-1]) if n1 == n2 and lo + .1 < s[k] < hi - .1] or [k for n1, k in A[1:-1] if lo + .08 < s[k] < hi - .08]
            if not inner: break
            cuts.insert(g + 1, min(inner, key=lambda k: abs(s[k] - (lo + hi) / 2)))
        for a, b in zip(cuts, cuts[1:]): an = [(n, k) for n, k in A if a <= k <= b]; W.append([(n, P[k]) for n, k in an]); v, f, l = emit(P[a:b + 1], R[a:b + 1], hollow); add(v, f, l, np.zeros((len(v), len(NAMES))))
    todo = sorted(B_, key=lambda q: -arc(q[0])[-1]); own = []
    for _ in range(4):   # branches start on what they leave, main lines first
        rest = []
        for P, R, g in todo:
            e0, e1 = [min(((onto(q, P[x]), k) for k, (q, r) in enumerate(kept)), key=lambda z: z[0][1], default=((None, 9., 0), -1)) for x in (0, -1)]
            if e1[0][1] < e0[0][1]: P, R, e0, e1 = P[::-1], R[::-1], e1, e0
            r0 = np.interp(e0[0][2], np.arange(len(kept[e0[1]][1])), kept[e0[1]][1]) if kept else 0
            if e0[0][1] < r0 + .0045 and _ < 3 or _ == 3:
                hit = e0[0][1] < r0 + .0045
                if hit and e0[0][1] > 1e-5: P = np.vstack([e0[0][0], P]); R = np.r_[R[0], R]
                if e1[0][1] < .004 and hit and arc(P)[-1] > .02: P = np.vstack([P, e1[0][0]]); R = np.r_[R, R[-1]]   # an arch: it ends on another one
                if arc(P)[-1] < .003: continue
                P, R = even(P, R, .0012); kept.append((P, R)); own.append((P, R, e0 if hit else None, g))
            else: rest.append((P, R, g))
        todo = rest
    pieces_ = []
    for P, R, root_, g in own:
        A, bends = wire(P, g)
        if bends and arc(P)[-1] > .02: pieces_.append((P, R, A)); ride.append(np.vstack([on(1, A[int(np.abs(np.array([k for _, k in A]) - i).argmin())][0]) for i in range(len(P))])); continue
        n = max(set(x for x, _ in A), key=lambda x: sum(y == x for y, _ in A)); F, clear, w = lead(P[::4], g); n = NAMES[w.sum(0).argmax()]; v, f, l = emit(P, R, False, 1)
        def shares(x):   # it leaves its parent with whatever carries the parent there, and is on its own bone 3 cm on
            if not root_: return on(len(x), n)
            t = SK(x / min(.03, .6 * arc(P)[-1]))[:, None]; q = ride[root_[1]]; return t * on(len(x), n) + (1 - t) * q[min(int(round(root_[0][2])), len(q) - 1)]
        add(v, f, l, shares(l)); ride.append(shares(arc(P)))
    def pack(Vs, Fs, Ls, Lk, W):
        v, f, l, S = np.vstack(Vs), np.vstack(Fs), np.concatenate(Ls), np.vstack(Lk); used = np.where(S.max(0) > .004)[0]; names = [NAMES[u] for u in used] or ['thorax']; names += names[:1] * (3 - len(names))
        U = np.zeros((len(v), len(names))); U[:, :len(used)] = S[:, used]; top = np.argsort(-U, axis=1, kind='stable')[:, :3]; tw = np.take_along_axis(U, top, 1); tw *= (S.sum(1) / np.maximum(tw.sum(1), 1e-9))[:, None]
        pk.add(key, v, f, np.zeros((len(v), 2)), l, np.zeros(len(v)), np.zeros(len(v)), names, top, tw, W or None, who); return len(f)
    tris = pack(Vs, Fs, Ls, Lk, W) if Vs else 0
    for P, R, A in pieces_: v, f, l = emit(P, R, False); tris += pack([v], [f], [l], [np.zeros((len(v), len(NAMES)))], [[(n, P[k]) for n, k in A]])
    report.append((key, 'who', who, 'main', len(M_), 'branches', len(own), 'bending', len(pieces_), 'paths', [' '.join(p[0] for p in w) for w in W], 'triangles', tris))
import bpy
def decimate(v, f, n):
    me = bpy.data.meshes.new('m'); me.from_pydata((v * 100).tolist(), [], f.tolist()); ob = bpy.data.objects.new('m', me); bpy.context.scene.collection.objects.link(ob); m = ob.modifiers.new('d', 'DECIMATE'); m.ratio = min(1, n / len(f)); m.use_collapse_triangulate = True
    ev = ob.evaluated_get(bpy.context.evaluated_depsgraph_get()).to_mesh(); V_ = np.zeros(len(ev.vertices) * 3); ev.vertices.foreach_get('co', V_); ev.calc_loop_triangles(); F = np.zeros(len(ev.loop_triangles) * 3, int); ev.loop_triangles.foreach_get('vertices', F); bpy.data.objects.remove(ob); return V_.reshape(-1, 3) / 100, F.reshape(-1, 3)
def solid(key, who, bone, keep, ids):
    n = 0
    for i in ids.split():
        v, f = part(root, i.lstrip('m'), i[0] == 'm'); full = len(f)
        if (v[f[:, 0]] * np.cross(v[f[:, 1]], v[f[:, 2]])).sum() < 0: f = f[:, ::-1]
        v, f = decimate(v, f, max(int(full * keep), 300)); p = v @ HA.T + Ht if bone == 'heart' else C.bone(bone, v); z = np.zeros(len(p)); one = np.zeros((len(p), 3)); one[:, 0] = 1; pk.add(key, p, f, np.zeros((len(p), 2)), z, z, z, ['thorax' if bone == 'heart' else 'head'] * 3, np.zeros((len(p), 3), int), one, None, who); n += len(f); report.append((key, i, full, len(f), np.round(p.min(0), 3).tolist(), np.round(p.max(0), 3).tolist()))
want = set(only.split(',')) if only else None
for key, L in V.items():
    if want and key not in want: continue
    for e in L:
        try: vessel(key, e)
        except Exception: import traceback; bad.append((key, e.get('who', 0), traceback.format_exc().strip().splitlines()[-4:]))
for key, a in SOLID.items():
    if not want or key in want: solid(key, *a)
for b in bad: print('FAILED', *b)
if bad: sys.exit(1)
kb = pk.write(out, 'vessels.py')
s = open(out, encoding='utf8').read().replace('SOFT_HEAD', 'TUBE_HEAD').replace('SOFT_DATA', 'TUBE_DATA'); open(out, 'w', encoding='utf8', newline='\n').write(s)
for r in report: print(*r)
print('parts', len(pk.head), 'triangles', pk.tot, 'KB', kb, 'seconds %.0f' % (time.time() - T0))
