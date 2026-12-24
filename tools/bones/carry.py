# Carry scanned soft tissue from the scan's pose onto this rig, so muscles and vessels keep touching the bones they touch in the scan.
# One smooth map for all parts: near a bone it is that bone's own fit, between bones a blend, so neighbours never cut into each other.
import json, os, re
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree
from fitlib import *
def weld(v, f):
    u, inv = np.unique(np.round(v * 1e6).astype(int), axis=0, return_inverse=True); f = inv.reshape(-1)[f]
    return u * 1e-6, f[(f[:, 0] != f[:, 1]) & (f[:, 1] != f[:, 2]) & (f[:, 0] != f[:, 2])]
class Carry:
    def __init__(self, root, fitd, rigd):   # root: scan folder (obj, obj2), fitd: fit.json and the export it was made from, rigd: export of the rig in the wanted pose
        self.fit = json.load(open(fitd + '/fit.json')); mats = lambda d: {s['id']: (s['tags'][0][0], np.array(s['tags'][0][4]).reshape(4, 4).T) for s in json.load(open(d + '/app.json')) if s['tags']}
        old, new = mats(fitd), mats(rigd); O = {}
        for x in os.listdir(root + '/obj'):
            if x.endswith('.obj') and 3150 <= int(re.sub(r'\D', '', x)) <= 3400: n, a, b = read_obj(f'{root}/obj/{x}'); O.setdefault(n.lower(), []).append((a, b))
        self.B = {}   # bone -> (scan points, triangles, search tree, move to the wanted pose, frame name)
        for k, F in self.fit.items():
            v, f = weld(*merge([p for n in F['names'] for p in O[n]])); D = new[k][1] @ np.linalg.inv(old[k][1])
            self.B[k] = (v, f, BVHTree.FromPolygons(v.tolist(), f.tolist()), D, new[k][0])
        for i, n in enumerate('first second third fourth fifth sixth seventh'.split(), 1):   # rib cartilage moves with its rib
            v, f = weld(*merge(O[f'right {n} costal cartilage'])); self.B[f'cart{i}.R'] = (v, f, BVHTree.FromPolygons(v.tolist(), f.tolist()), self.B[f'rib{i}.R'][3], new[f'rib{i}.R'][0])
        self.lo = {k: b[0].min(0) for k, b in self.B.items()}; self.hi = {k: b[0].max(0) for k, b in self.B.items()}
    def at(self, k): F = self.fit[k]; return np.array(F['A']), np.array(F['t'])
    def bone(self, k, v):   # where bone k takes points v
        base = k.replace('cart', 'rib') if k.startswith('cart') else k; A, t = self.at(base); p = v @ A.T + t; path = self.fit[base]['path']
        if path and not k.startswith('cart'): p = bend(p, np.array(path[0]), np.array(path[1]))
        elif path:   # the cartilage follows the front end of its rib and the edge of the breastbone
            a, b = np.array(path[0]), np.array(path[1]); As, ts = self.at('sternum'); q = v @ As.T + ts; c = self.B[k][0]; end = lambda s: c[c[:, 0] < np.quantile(c[:, 0], .06)].mean(0) if s else c[c[:, 0] > np.quantile(c[:, 0], .94)].mean(0)
            r0, r1 = end(True), end(False); u = np.clip(((v - r0) @ (r1 - r0)) / ((r1 - r0) @ (r1 - r0)), 0, 1)[:, None]; u = u * u * (3 - 2 * u); p = bend(p, a, b) * (1 - u) + q * u
        D = self.B[k][3]; return p @ D[:3, :3].T + D[:3, 3]
    def dist(self, k, v): t = self.B[k][2]; return np.array([t.find_nearest(Vector(q))[3] for q in v])
    def near(self, v, reach=.09):   # bones close enough to matter for these points
        a, b = v.min(0) - reach, v.max(0) + reach; return [k for k in self.B if (self.lo[k] < b).all() and (self.hi[k] > a).all()]
    def __call__(self, v, power=3.5, eps=.0025, only=None, skip=None):   # -> carried points, bone names, distances
        ks = [k for k in self.near(v) if (not only or re.match(only, k)) and not (skip and re.match(skip, k))]; D = np.stack([self.dist(k, v) for k in ks], 1)
        W = (D.min(1)[:, None] + eps) ** power / (D + eps) ** power; W /= W.sum(1)[:, None]; P = np.zeros_like(v)
        for i, k in enumerate(ks):
            m = W[:, i] > 1e-4
            if m.any(): P[m] += W[m, i:i + 1] * self.bone(k, v[m])
        return P / np.where(W > 1e-4, W, 0).sum(1)[:, None], ks, D
