# blender -b -P joints.py -- <scan root> <fit dir> <export of the rig: bone anat> <out dir>
# Places the scanned skeleton on the rig and finds its joints. The whole body stands as it stood in the scan, at one size; only the arms are straightened,
# each at its own joint, because the rig counts elbow and wrist from a straight arm. So all bones keep their shape and meet as they do in the scan.
# Writes fit.json (place of every bone, for pack.py and carry.py) and rig.json (centre and hinge line of every joint, for section 2.6 of 02-engine.js).
import sys, os, json, re; sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
from fitlib import *
from carry import *
root, fitd, rigd, out = sys.argv[sys.argv.index('--') + 1:][:4]; C = Carry(root, fitd, rigd); fit = C.fit

# ─── The few numbers that are chosen ───
SIZE = 1.03              # the scanned person made 3% larger: 1.76 m tall
HIP = (.920, -.030)      # height and depth of the hip joints on the rig, metres
MIDDLE = -.0007          # sideways place of the plane in which the scan mirrors onto itself
LEAN = 5.                # upper arm away from the body at rest, degrees (10 in the scan)

# ─── Reading joints off the bones, in the scan ───
def normals(v, f):
    n = np.zeros_like(v); c = np.cross(v[f[:, 1]] - v[f[:, 0]], v[f[:, 2]] - v[f[:, 0]]); [np.add.at(n, f[:, i], c) for i in range(3)]; return n / (np.linalg.norm(n, axis=1)[:, None] + 1e-12)
def touch(a, b, r=.004):   # points of bone a that face bone b across the joint, and which way they look
    v, f = C.B[a][:2]; d = C.dist(b, v); m = d < max(d.min() + .003, r); return v[m], normals(v, f)[m]
def between(a, b): p, q = touch(a, b)[0], touch(b, a)[0]; return (p.mean(0) + q.mean(0)) / 2
def sphere(p): return np.linalg.lstsq(np.c_[2 * p, np.ones(len(p))], (p ** 2).sum(1), rcond=None)[0][:3]   # middle of a ball joint
def hinge(p, n, like=(1, 0, 0)):   # middle and direction of the line a hinge surface turns about: the one line that all its normals run through
    o = p.mean(0); A, B = np.cross(n, (p - o) / .01), -n; keep = np.ones(len(p), bool)   # the normal n at p meets the line through a along u when u.(n x p) = n.(a x u)
    for _ in range(4):
        Q = np.linalg.qr(B[keep])[0]; u = np.linalg.svd(A[keep] - Q @ (Q.T @ A[keep]), full_matrices=False)[2][-1]; m = -np.linalg.lstsq(B[keep], A[keep] @ u, rcond=None)[0]
        e = np.abs(A @ u + B @ m); keep = e < max(2.5 * np.median(e), 1e-3)   # leave out points beside the joint surface
    return o + np.cross(u, m) * .01, u * np.sign(u @ np.array(like, float))
def ends(k):   # upper and lower end of a small long bone
    v = C.B[k][0]; c = v.mean(0); t = (v - c) @ np.linalg.svd(v - c, full_matrices=False)[2][0]; a, b = v[t < np.quantile(t, .08)].mean(0), v[t > np.quantile(t, .92)].mean(0); return (a, b) if a[1] > b[1] else (b, a)
J = {'hum': sphere(touch('humerus.R', 'scapula.R', .006)[0]), 'fem': sphere(touch('femur.R', 'hipBone.R', .006)[0]), 'clav': between('clavicle.R', 'sternum'), 'scap': between('scapula.R', 'clavicle.R'), 'rad': sphere(touch('humerus.R', 'radius.R', .007)[0])}
v, f = C.B['femur.R'][:2]; n = normals(v, f); m = (v[:, 1] < v[:, 1].min() + .036) & (n[:, 2] < -.35) & (np.abs(n[:, 0]) < .5); J['tib'] = hinge(v[m], n[m])   # the round backs of the condyles
J['elb'] = hinge(*touch('humerus.R', 'ulna.R', .005)); J['foot'] = hinge(*touch('talus.R', 'tibia.R', .005)); J['foot2'] = between('talus.R', 'calcaneus.R')
v = C.B['ulna.R'][0]; p, n = touch('ulna.R', 'radius.R', .005); m = p[:, 1] < v[:, 1].min() + .04; J['ulnarHead'] = hinge(p[m], n[m], (0, 1, 0))[0]
J['hand'] = sphere(np.vstack([touch(k, 'radius.R')[0] for k in ('scaphoid.R', 'lunate.R')]))
for i in range(4):   # fingers: a ball joint at the knuckle, hinges below it
    b = [f'mc{i + 2}.R'] + [f'ph{i + 2}{c}.R' for c in 'pmd']; J[f'pip{i}'], J[f'dip{i}'] = hinge(*touch(b[1], b[2])), hinge(*touch(b[2], b[3])); J[f'mcp{i}'] = (sphere(touch(b[0], b[1])[0]), J[f'pip{i}'][1])
J['tmcp'], J['tip'] = hinge(*touch('mc1.R', 'ph1p.R')), hinge(*touch('ph1p.R', 'ph1d.R'))
SP = ['skull'] + [f'vert.C{i}' for i in range(1, 8)] + [f'vert.T{i}' for i in range(1, 13)] + [f'vert.L{i}' for i in range(1, 6)] + ['sacrum']
D = [read_obj(f'{root}/obj/{x}')[1] for x in os.listdir(root + '/obj') if x.endswith('.obj') and 3202 <= int(re.sub(r'\D', '', x)) <= 3224]
for a, b in zip(SP, SP[1:]):   # the spine bends about the middle of each disc; the top two joints have none
    d = [d for d in D if C.dist(a, d).min() < .002 and C.dist(b, d).min() < .002]; J[a] = ((d[0].min(0) + d[0].max(0)) / 2 if d else between(a, b)) * [0, 1, 1] + [MIDDLE, 0, 0]
mid = lambda k: J[k][0] if isinstance(J[k], tuple) else J[k]

# ─── Where everything goes: (turn, shift) for the body and for each part of the arm, right side ───
def about(p, u, deg):   # turn about the line through p along u
    u = np.asarray(u, float); u = u / np.linalg.norm(u); K = np.array([[0, -u[2], u[1]], [u[2], 0, -u[0]], [-u[1], u[0], 0]]); a = np.radians(deg); R = np.eye(3) + np.sin(a) * K + (1 - np.cos(a)) * K @ K; return R, p - R @ p
then = lambda g, h: (g[0] @ h[0], g[0] @ h[1] + g[1]); go = lambda g, p: g[0] @ p + g[1]   # first h, then g
STAY = (np.eye(3), np.zeros(3)); tilt = lambda d: np.degrees(np.arctan2(d[2], -d[1])); lean = lambda d: np.degrees(np.arctan2(-d[0], -d[1]))   # forward and sideways slope of something that hangs
d = mid('elb') - J['hum']; upper = about(J['hum'], (1, 0, 0), tilt(d)); d = upper[0] @ d; upper = then(about(J['hum'], (0, 0, 1), lean(d) - LEAN), upper)   # arm at the side, straight down seen from the side
e, u, w = go(upper, mid('elb')), upper[0] @ J['elb'][1], go(upper, J['hand']); angle = min(np.arange(-40, 40, .05), key=lambda a: abs(tilt(go(about(e, u, a), w) - e))); fore = then(about(e, u, angle), upper)   # elbow straight
a, b = ends('mc3.R'); w = go(fore, J['hand']); hand = then(about(w, (1, 0, 0), tilt(fore[0] @ (b - a))), fore)   # hand in line with the forearm
part = lambda k: upper if k == 'humerus.R' else fore if re.match(r'(ulna|radius)', k) else hand if re.match(r'(mc\d|ph\d|scaphoid|lunate|triquetrum|pisiform|trapez|capitate|hamate)', k) else STAY
o = np.array([MIDDLE, J['fem'][1], J['fem'][2]]); base = np.array([0, *HIP]); place = lambda g: (SIZE * g[0], base + SIZE * (g[1] - o))

# ─── Results ───
OF = {'elb': upper, 'rad': fore, 'ulnarHead': fore, 'hand': fore}; RIG = {}
for k in J:   # joint centres and hinge lines on the rig
    g = OF.get(k, hand if re.match(r'(mcp|pip|dip|tmcp|tip)', k) else STAY); A, t = place(g); RIG[k.replace('vert.', '').replace('skull', 'head')] = [(A @ mid(k) + t).round(4).tolist()] + ([(g[0] @ J[k][1]).round(3).tolist()] if isinstance(J[k], tuple) else [])
print('elbow straightened by %.1f degrees; joints of the rig:' % abs(angle)); print(' | '.join('%s %s' % (k, ' '.join(map(str, v))) for k, v in RIG.items()))
for a, b in (('humerus.R', 'ulna.R'), ('humerus.R', 'radius.R'), ('radius.R', 'scaphoid.R'), ('radius.R', 'lunate.R')):   # did straightening keep the joint closed?
    p = touch(a, b)[0]; ga, gb = part(a), part(b); q = (ga[0] @ p.T).T + ga[1]; q = (q - gb[1]) @ gb[0]; print('%s-%s: joint space %.1f mm in the scan, now %.1f' % (a, b, C.dist(b, p).mean() * 1e3, C.dist(b, q).mean() * 1e3))
for k in fit:   # back into the pose of the first fit, which is how pack.py and carry.py read it
    M = np.eye(4); M[:3, :3], M[:3, 3] = place(part(k)); G = np.linalg.inv(C.B[k][3]) @ M; fit[k]['A'], fit[k]['t'], fit[k]['path'] = G[:3, :3].tolist(), G[:3, 3].tolist(), None
os.makedirs(out, exist_ok=True); json.dump(fit, open(out + '/fit.json', 'w')); json.dump(RIG, open(out + '/rig.json', 'w'))
v = np.vstack([C.B[k][0] for k in ('calcaneus.R', 'mt1.R', 'mt5.R')]); A, t = place(STAY); print('sole %.1f mm above the floor, top of the skull %.0f mm' % (((v @ A.T + t)[:, 1].min()) * 1e3, (C.B['skull'][0] @ A.T + t)[:, 1].max() * 1e3))
