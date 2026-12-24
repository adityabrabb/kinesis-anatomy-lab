# blender -b -P fit.py -- <obj dir> <app export dir> <out dir>
import sys, os, json, time; sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
from fitlib import *
obj, appd, out = sys.argv[sys.argv.index('--') + 1:]; T0 = time.time()
O = {}
for f in os.listdir(obj):
    if f.endswith('.obj') and 3150 <= int(re.sub(r'\D', '', f)) <= 3400: n, v, t = read_obj(f'{obj}/{f}'); O.setdefault(n.lower(), []).append((v, t))
app = load_app(appd)
ordn = 'first second third fourth fifth sixth seventh eighth ninth tenth eleventh twelfth'.split()
M = {'sacrum': ['sacrum'], 'hipBone.R': ['right hip bone'], 'sternum': ['manubrium', 'body of sternum', 'xiphoid process'], 'vert.C1': ['atlas'], 'vert.C2': ['axis']}
for i in range(3, 8): M[f'vert.C{i}'] = [ordn[i - 1] + ' cervical vertebra']
for i in range(1, 13): M[f'vert.T{i}'] = [ordn[i - 1] + ' thoracic vertebra']; M[f'rib{i}.R'] = [f'right {ordn[i - 1]} rib']
for i in range(1, 6): M[f'vert.L{i}'] = [ordn[i - 1] + ' lumbar vertebra']; M[f'mc{i}.R'] = [f'right {ordn[i - 1]} metacarpal bone']; M[f'mt{i}.R'] = [f'right {ordn[i - 1]} metatarsal bone']
for b in 'clavicle scapula humerus ulna radius scaphoid lunate pisiform trapezium trapezoid capitate hamate femur patella tibia fibula talus calcaneus'.split(): M[b + '.R'] = ['right ' + b]
M.update({'triquetrum.R': ['right triquetral'], 'navicular.R': ['navicular bone of right foot'], 'cuboid.R': ['right cuboid bone'], 'cunMed.R': ['right medial cuneiform bone'], 'cunInt.R': ['right intermediate cuneiform bone'], 'cunLat.R': ['right lateral cuneiform bone']})
ph = {'p': 'proximal', 'm': 'middle', 'd': 'distal'}
for i, n in enumerate(['thumb', 'index finger', 'middle finger', 'ring finger', 'little finger'], 1):
    for k in ph: M[f'ph{i}{k}.R'] = [f'{ph[k]} phalanx of right {n}']
for i, n in enumerate(['big toe', 'second toe', 'third toe', 'fourth toe', 'little toe'], 1):
    for k in ph: M[f'toe{i}{k}.R'] = [f'{ph[k]} phalanx of right {n}']
for k in ('ph1m.R', 'toe1m.R'): del M[k]
M['skull'] = ['frontal bone', 'occipital bone', 'sphenoid bone', 'ethmoid', 'vomer'] + [f'{s} {b}' for s in ('right', 'left') for b in ('parietal bone', 'temporal bone', 'maxilla', 'zygomatic bone', 'nasal bone', 'palatine bone', 'lacrimal bone', 'inferior nasal concha')]
M['mandible'] = ['mandible']
gone = {k: [n for n in v if n not in O] for k, v in M.items()}; print('missing names', {k: v for k, v in gone.items() if v}); print('unmatched names', sorted(set(O) - {n for v in M.values() for n in v} - {n for n in O if n.startswith('left') or ' left ' in n or 'disk' in n or 'cartilage' in n}))
print('app bones without a match', [i for i in app if not i.endswith('.L') and i not in M])
src = {k: [p for n in v for p in O.get(n, [])] for k, v in M.items()}; src = {k: v for k, v in src.items() if v and k in app}
# rough placement: one similarity from all bone centres (left/right check included)
ks = [k for k in src if k not in ('skull', 'mandible')]; cs, ca = np.array([merge(src[k])[0].mean(0) for k in ks]), np.array([app[k][0].mean(0) for k in ks])
G, gt = similarity(cs, ca); print('global scale %.3f, centre rms %.1f mm, right femur x %.3f' % (np.cbrt(np.linalg.det(G)), 1e3 * np.sqrt((((cs @ G.T + gt) - ca) ** 2).sum(1).mean()), merge(src['femur.R'])[0][:, 0].mean()))
g = np.cbrt(np.linalg.det(G)); res = {}; paths = {}; rows = []
SM = {k: merge(v) for k, v in src.items()}
ctr = lambda ks: (np.array([SM[k][0].mean(0) for k in ks]), np.array([app[k][0].mean(0) for k in ks]))
hand = [k for k in src if re.match(r'(mc\d|scaphoid|lunate|triquetrum|pisiform|trapezium|trapezoid|capitate|hamate)', k)]
foot = [k for k in src if re.match(r'(mt\d|talus|calcaneus|navicular|cuboid|cun)', k)]
R_hand, R_foot = [(lambda A: A / np.cbrt(np.linalg.det(A)))(similarity(*ctr(q))[0]) for q in (hand, foot)]
tilt = lambda R: np.degrees(np.arccos(np.clip((np.trace(R) - 1) / 2, -1, 1))); print('hand turned %.0f deg, foot %.0f deg' % (tilt(R_hand), tilt(R_foot)))
def axis(v): w = np.linalg.eigh(np.cov(v.T)); return w[1][:, 2], w[0][2] / w[0][1]
def swing(a, b):   # smallest rotation taking unit a to unit b
    c = a @ b; x = np.cross(a, b); K = np.array([[0, -x[2], x[1]], [x[2], 0, -x[0]], [-x[1], x[0], 0]]); return np.eye(3) + K + K @ K / (1 + c)
# chest: ribs, sternum and thoracic spine move as one piece, so rib spacing and joints stay natural
chest = [k for k in src if re.match(r'(rib\d+\.R|sternum|vert\.T)', k)]
def cage(get):   # both sides, so the fit cannot lean
    P = []
    for k in chest: v, f = get(k); P.append((v, f)); P += [(v * [-1, 1, 1], f)] if k.startswith('rib') else []
    return P
mid = np.mean([SM[f'vert.T{i}'][0][:, 0].mean() for i in range(1, 13)])
X = np.vstack([sample(v, f, 90) for v, f in cage(lambda k: (SM[k][0] - [mid, 0, 0], SM[k][1]))]); Y = np.vstack([sample(v, f, 90) for v, f in cage(lambda k: app[k][:2])])
s0 = np.linalg.norm(np.ptp(Y, 0)) / np.linalg.norm(np.ptp(X, 0)); CA, ct, e = register(X, Y, np.eye(3) * s0, Y.mean(0) - s0 * X.mean(0), .8, 1.25, .9, 10, 20); ct = ct - CA @ [mid, 0, 0]
print('chest as one piece: error %.1f mm, stretch %s' % (e * 1e3, np.round(np.linalg.svd(CA)[1], 2)))
def unit(ks, R, name):   # carpals + metacarpals, tarsals + metatarsals: one piece, so the small joints keep their real contact
    x = np.vstack([sample(*SM[k], 130) for k in ks]); y = np.vstack([sample(*app[k][:2], 130) for k in ks]); a, b = ctr(ks); A0, t0 = similarity(a, b)
    A, t, e = register(x, y, A0, t0, .85, 1.18, .92, 8, 18); print(name, 'as one piece: error %.1f mm, stretch %s' % (e * 1e3, np.round(np.linalg.svd(A)[1] / g, 2))); return A, t
U_hand, U_foot = unit(hand, R_hand, 'hand'), unit(foot, R_foot, 'foot')
for k in src:
    if k == 'mandible': continue
    v, f = SM[k]; av, af, tags = app[k]
    if k == 'skull': v, f = merge(src['skull'] + src['mandible']); av, af = merge([app['skull'][:2], app['mandible'][:2]])
    n = 1500 if k in ('skull', 'hipBone.R', 'scapula.R') else 600; X, Y = sample(v, f, n), sample(av, af, n); note = ''
    if k.startswith('rib') or k == 'sternum':
        A, t = CA, ct; Z = X @ A.T + t
        if k != 'sternum':
            c = np.array([0, 0, Y[:, 2].mean()]); pq = (rib_path(v @ A.T + t, c), rib_path(av, c)); paths[k] = [x.tolist() for x in pq]; Z = bend(Z, *pq)
        else: A, t, e = register(X, Y, CA, ct, .85, 1.18, .85, 14, 14); Z = X @ A.T + t
        e = (np.sqrt((nearest(Z, Y)[1] ** 2).mean()) + np.sqrt((nearest(Y, Z)[1] ** 2).mean())) / 2
    elif k in hand or k in foot:
        A, t = U_hand if k in hand else U_foot; Z = X @ A.T + t; e = (np.sqrt((nearest(Z, Y)[1] ** 2).mean()) + np.sqrt((nearest(Y, Z)[1] ** 2).mean())) / 2
    else:
        R0 = R_hand if k in hand or k == 'radius.R' or k.startswith('ph') else R_foot if k in foot or k.startswith('toe') else np.eye(3)
        ax, el = axis(X @ R0.T); ay, _ = axis(Y); ay = ay * np.sign(ax @ ay)
        if el > 4 and ax @ ay > .6: R0 = swing(ax, ay) @ R0
        r = np.sqrt(((Y - Y.mean(0)) ** 2).sum(1).mean() / ((X - X.mean(0)) ** 2).sum(1).mean()); A0 = R0 * r; t0 = Y.mean(0) - A0 @ X.mean(0)
        A, t, e = register(X, Y, A0, t0, *((.95, 1.06) if k == 'skull' else (.85, 1.18)), sim=14, aff=14)
        U, _, Vt = np.linalg.svd(A)
        if tilt(U @ Vt @ R0.T) > 22: A, t = A0, t0; Z = X @ A.T + t; e = (np.sqrt((nearest(Z, Y)[1] ** 2).mean()) + np.sqrt((nearest(Y, Z)[1] ** 2).mean())) / 2; note = 'kept rough pose'
    size = np.ptp(av, 0).max(); res[k] = (A, t); rows.append((e / size, k, e * 1e3, size * 1e3, np.linalg.svd(A)[1] / g, 0, len(f), note))
    if k == 'skull': res['mandible'] = (A, t)
# ankle: raise the arch until the top of the talus meets the shin bone; the sole stays on the floor
P = lambda k: SM[k][0] @ res[k][0].T + res[k][1]
tal, tib, sole = P('talus.R'), P('tibia.R'), min(P(k)[:, 1].min() for k in foot); top = tal[tal[:, 1].argmax()]
roof = tib[(np.hypot(tib[:, 0] - top[0], tib[:, 2] - top[2]) < .009) & (tib[:, 1] < .2)][:, 1].min(); s = (roof - .002 - sole) / (top[1] - sole); print('ankle gap %.1f mm, arch raised x%.2f' % ((roof - top[1]) * 1e3, s))
for k in foot: A, t = res[k]; D = np.diag([1, s, 1]); res[k] = (D @ A, D @ t + [0, sole * (1 - s), 0])
# metacarpals and metatarsals: lean each one so its head sits on the knuckle the finger turns about
for i in range(1, 6):
    for k, nxt in ((f'mc{i}.R', f'ph{i}p.R'), (f'mt{i}.R', f'toe{i}p.R')):
        u = app[nxt][0].mean(0) - app[k][0].mean(0); u /= np.linalg.norm(u); end = lambda v, q: v[(v @ u) > np.quantile(v @ u, q)].mean(0)
        v = P(k); h, b = end(v, .93), -end(-v, .93) if False else v[(v @ u) < np.quantile(v @ u, .07)].mean(0); d = end(app[k][0], .93) - h; L = (h - b) @ u; A, t = res[k]; B = np.eye(3) + np.outer(d, u) / L
        res[k] = (B @ A, B @ t - d * (b @ u) / L)
# fingers and toes: each bone starts where the one before it ends and reaches as far as the app's bone does
for digit, root in [(f'ph{i}', f'mc{i}.R') for i in range(1, 6)] + [(f'toe{i}', f'mt{i}.R') for i in range(1, 6)]:
    prev = root
    for q in 'pmd':
        k = f'{digit}{q}.R'
        if k not in res: continue
        A, t = res[k]; av = app[k][0]; u = av.mean(0) - app[prev][0].mean(0); u /= np.linalg.norm(u); w = axis(av)[0]; w = w * np.sign(w @ u); u = w if w @ u > .8 else u
        z = (SM[k][0] @ A.T + t) @ u; pv = (SM[prev][0] @ res[prev][0].T + res[prev][1]); near = pv[np.linalg.norm(np.cross(pv - av.mean(0), u), axis=1) < .006]
        lo = (near if len(near) > 5 else pv) @ u; lo = lo.max() + .0003; hi = max((av @ u).max(), lo + .7 * np.ptp(z)); s = np.clip((hi - lo) / np.ptp(z), .7, 1.45)
        B = np.eye(3) + (s - 1) * np.outer(u, u); res[k] = (B @ A, B @ t + u * (lo - s * z.min())); prev = k
json.dump({k: {'A': a.tolist(), 't': t.tolist(), 'names': M[k], 'path': paths.get(k)} for k, (a, t) in res.items()}, open(out + '/fit.json', 'w'))
print('triangles total', sum(r[6] for r in rows)); print('worst fits: bone, error mm, size mm, stretch vs body, tris')
for r in sorted(rows, reverse=True)[:26]: print('%-12s %5.1f of %4.0f  %s  %6d %s' % (r[1], r[2], r[3], np.round(r[4], 2), r[6], r[7]))
print('median error mm %.2f' % np.median([r[2] for r in rows]), 'time %.0f s' % (time.time() - T0))
