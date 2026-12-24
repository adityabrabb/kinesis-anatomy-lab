# Courses of the limb nerves. The scan has none, so each is laid along the artery or bone it runs beside in the body and then settles
# into the nearest gap between the scanned bones, muscles and vessels.
import json, re
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree
from mathutils.kdtree import KDTree
# nerve: (limb, lines); line: (name, radius in mm, stops). The first line is the nerve itself, the others leave it.
# A stop is a point in mm (outwards, up, front) or (scan part, from, to, outwards, up, front): beside that vessel, from and to being shares of its length from the top.
ROOTS = [('C5', 2.1, [(16, 1538, -36), (30, 1524, -25), (46, 1497, -20)]), ('C6', 2.3, [(17, 1522, -36), (34, 1508, -24), (46, 1497, -20)]), ('C7', 2.4, [(17, 1504, -38), (36, 1494, -24), (54, 1483, -20)]),
         ('C8', 2.2, [(17, 1486, -42), (38, 1480, -24), (56, 1473, -17)]), ('T1', 1.9, [(18, 1468, -46), (38, 1469, -30), (56, 1473, -17)])]
CORDS = [('upper', 2.6, [(46, 1497, -20), (70, 1482, -17), (92, 1464, -12), (113, 1454, -8), (133, 1441, -9)]), ('middle', 2.6, [(54, 1483, -20), (72, 1476, -19), (92, 1460, -20), (113, 1447, -23), (135, 1434, -23)]),
         ('lower', 2.6, [(56, 1473, -17), (74, 1467, -13), (93, 1452, -15), (113, 1439, -14), (131, 1430, -13)]), ('upperBack', 1.7, [(70, 1482, -17), (90, 1466, -18), (113, 1447, -23)]), ('lowerBack', 1.7, [(74, 1467, -13), (92, 1456, -19), (113, 1447, -23)]), ('middleFront', 1.7, [(72, 1476, -19), (92, 1465, -14), (113, 1454, -8)])]
NERVES = {
 'brachialPlexus': ('', CORDS + ROOTS),
 'musculocutaneous': ('arm', [('', 1.5, [(133, 1441, -9), (147, 1410, -10), (158, 1370, -22), (172, 1320, -22), (186, 1265, -18), (197, 1200, -14), (208, 1165, -17), (219, 1120, -18), (226, 1060, -27), (230, 980, -30), (232, 920, -30)])]),
 'axillary': ('arm', [('', 1.7, [(135, 1434, -23), (143, 1416, -29), (157, 1409, -40), (176, 1407, -48), (194, 1410, -42), (203, 1411, -26), (200, 1409, -12)])]),
 'radial': ('arm', [('', 2.1, [(135, 1434, -23), (147, 1400, -31), (153, 1370, -38), ('2277', .15, 1, 3, 0, -2), ('2262', .2, .6, 3, 0, 0), (209, 1185, -29), (212, 1160, -19), (214, 1128, -20), ('2294', .2, .62, 5, 0, 0), (231, 940, -38), (237, 905, -43), (242, 868, -44)]),
                    ('deep', 1.4, [(214, 1128, -20), (220, 1105, -30), (220, 1085, -44), (211, 1060, -55), (205, 1000, -55), (206, 930, -55)])]),
 'median': ('arm', [('', 2.3, [(133, 1441, -9), (146, 1407, -15), ('2271', .1, .45, 2, 0, 5), ('2271', .6, .9, -5, 0, 2), (187, 1140, -18), (197, 1100, -26), (201, 1040, -28), (204, 980, -26), (208, 925, -24), (206, 890, -27), (205, 866, -33)]),
                    ('root', 1.7, [(146, 1407, -15), (138, 1420, -12), (131, 1430, -13)]), ('thumb', .8, [(206, 872, -31), (225, 862, -27), (244, 846, -25), (256, 818, -17), (263, 797, -15)]), ('index', .7, [(206, 868, -33), (222, 845, -35), ('2363', .1, 1, 2, 0, 1)]),
                    ('first', .8, [(205, 866, -33), ('2343', 0, 1, 1, 0, 1), ('2364', .1, 1, -1, 0, 2)]), ('firstBack', .6, [(219, 822, -42), ('2365', .1, 1, 1, 0, 2)]), ('second', .8, [(205, 866, -33), ('2344', 0, 1, 1, 0, 1), ('2367', .1, 1, -1, 0, 2)]), ('secondBack', .6, [(199, 823, -40), ('2366', .1, 1, 1, 0, 2)])]),
 'ulnar': ('arm', [('', 1.9, [(131, 1430, -13), (143, 1398, -22), ('2271', .12, .5, -7, 0, -4), ('2373', .15, .85, -1, 0, -3), (164, 1165, -57), (165, 1146, -55), (173, 1122, -45), (178, 1090, -40), ('2310', .35, .95, -5, 0, 0), (187, 868, -28)]),
                   ('little', .7, [(187, 868, -28), ('2370', .15, 1, -1, 0, 2)]), ('third', .8, [(187, 868, -28), ('2345', .1, 1, 1, 0, 1), ('2368', .1, 1, -1, 0, 2)]), ('thirdBack', .6, [(183, 829, -30), ('2369', .1, 1, 1, 0, 2)]), ('deep', .9, [(189, 886, -26), (190, 874, -37), (205, 871, -39), (222, 869, -38)])]),
 'femoral': ('leg', [('', 3., [(24, 1095, -40), (38, 1060, -30), (52, 1015, -20), (62, 970, -4), (66, 935, 24), (66, 905, 31), (62, 878, 31)]), ('saphenous', 1.2, [(62, 878, 31), ('2143', .18, .8, 5, 0, 4), (44, 560, -8), (36, 510, -16), ('2145', .7, .95, 3, 0, 0)]),
                     ('lateral', 1.4, [(65, 890, 30), ('2057', .02, .8, 3, 0, 1)]), ('medial', 1.3, [(62, 878, 31), (62, 780, 30), (62, 680, 20), (62, 600, 10)]), ('root2', 1.6, [(38, 1060, -30), (26, 1068, -38), (20, 1062, -46)]), ('root1', 1.6, [(24, 1095, -40), (20, 1122, -46)])]),
 'obturator': ('leg', [('', 1.6, [(22, 1085, -42), (30, 1040, -42), (36, 990, -44), (41, 950, -28), (45, 903, -10), (50, 860, 2), (52, 800, 6), (48, 740, 0)]), ('back', 1.2, [(45, 903, -10), (52, 850, -14), (54, 780, -14), (50, 700, -14)])]),
 'sciatic': ('leg', [('', 5., [(38, 985, -78), (54, 948, -80), (74, 918, -78), (80, 870, -72), (82, 800, -60), (80, 700, -52), (78, 610, -50)]), ('S1', 2.4, [(54, 948, -80), (38, 962, -84), (24, 972, -88)]), ('S2', 2., [(60, 940, -80), (38, 948, -90), (20, 950, -98)])]),
 'tibial': ('leg', [('', 2.9, [(78, 610, -50), ('2170', .1, .75, 2, 0, -14), (91, 385, -62), ('2172', .2, .92, 5, 0, -7), (68, 46, -28)]), ('medialPlantar', 1.4, [(68, 46, -28), ('2164', .2, .6, 2, 0, -1), (77, 38, 12), (82, 33, 38), (86, 26, 62)]),
                    ('lateralPlantar', 1.3, [(68, 46, -28), ('2159', .2, .9, 0, 0, -3), (118, 28, 22), (124, 23, 50)]), ('sural', 1.1, [(83, 470, -66), ('2176', .25, .95, 4, 0, -1)])]),
 'commonFibular': ('leg', [('', 2.3, [(78, 610, -50), (92, 560, -58), (104, 505, -64), (113, 465, -60), (120, 425, -50), (115, 405, -38), ('2130', .2, .95, 4, 0, 2), (84, 76, 2), (95, 64, 34), (98, 50, 66)]),
                           ('superficial', 1.7, [(116, 408, -40), (117, 380, -36), (117, 320, -30), (119, 250, -28), (108, 180, -31), (98, 137, -27), (95, 120, -17), (93, 100, -6), (101, 80, 13), (106, 60, 42), (112, 45, 72)])]),
}
PHRENIC = {1: [(18, 1550, -34), (31, 1520, -13), (43, 1490, -9), (42, 1462, -4), (36, 1410, 8), (44, 1340, 12), (48, 1285, 15)], 2: [(18, 1550, -34), (31, 1520, -13), (43, 1490, -9), (42, 1462, -4), (44, 1410, 18), (72, 1340, 34), (82, 1285, 34)]}   # the heart lies to the left
arc = lambda P: np.r_[0, np.cumsum(np.linalg.norm(np.diff(P, axis=0), axis=1))]
RAYS = [Vector(q).normalized() for q in ((1, .13, .21), (-.17, .2, 1), (.23, 1, -.11))]
def inside(t, p):   # most rays leave through an odd number of walls
    odd = 0
    for d in RAYS:
        q, n = p.copy(), 0
        while n < 40:
            h = t.ray_cast(q, d)
            if h[0] is None: break
            n += 1; q = h[0] + d * 1e-5
        odd += n % 2
    return odd >= 2
class Room:   # everything a nerve has to pass between; solids: other shapes (points, triangles)
    def __init__(self, rigd, vessels, solids):
        raw = open(rigd + '/app.bin', 'rb').read(); self.shapes = []
        for s in json.load(open(rigd + '/app.json')):
            if s['id'].endswith('.L') or re.match(r'(skin|platysma|eye)', s['id']): continue
            v = np.frombuffer(raw, '<f4', s['np'] * 3, s['p']).reshape(-1, 3).astype(float); self.add(v, np.frombuffer(raw, '<u4', s['nt'] * 3, s['i']).reshape(-1, 3), .0012 if s['tags'] else .0002)
        for v, f in solids: self.add(v, f, .0005)
        P = np.vstack([p for p, r in vessels]); self.r = np.concatenate([r for p, r in vessels]); self.kd = KDTree(len(P)); [self.kd.insert(p, i) for i, p in enumerate(P)]; self.kd.balance()
    def add(self, v, f, gap): self.shapes.append((v.min(0) - .012, v.max(0) + .012, BVHTree.FromPolygons(v.tolist(), f.tolist()), gap))
    def push(self, p, r, near):   # the way out of whatever is too close
        q = Vector(p); out = np.zeros(3)
        for t, gap in near:
            c, n, i, d = t.find_nearest(q, .03)
            if c is None: continue
            w = q - c; inn = w.dot(n) < 0 and inside(t, q)
            if inn: out += np.array(-w.normalized()) * (d + r + gap)
            elif d < r + gap: out += np.array(w.normalized()) * (r + gap - d)
        for c, i, d in self.kd.find_n(q, 1):
            if d < r + self.r[i] + .0003: out += np.array((q - c).normalized()) * (r + self.r[i] + .0003 - d)
        return out
    def settle(self, P, r):   # ends stay; points move out of what they touch, neighbours along with them, so the line bends gently
        n = max(int(arc(P)[-1] / .004), 6); s = arc(P); x = np.linspace(0, s[-1], n + 1); P = np.c_[tuple(np.interp(x, s, P[:, c]) for c in range(3))]; ease = lambda A, sig: (lambda w: (w @ A) / w.sum(1)[:, None])(np.exp(-((x[:, None] - x[None]) / sig) ** 2 / 2)); stay = np.clip(np.minimum(x, x[-1] - x) / .02, 0, 1)[:, None]
        P0 = P * (1 - stay) + ease(P, .010) * stay; P = P0; D = np.zeros_like(P); near = [[(t, g) for lo, hi, t, g in self.shapes if (lo < p).all() and (hi > p).all()] for p in P]
        for k in range(45):
            m = np.array([self.push(p, r, near[i]) if 0 < i < n else np.zeros(3) for i, p in enumerate(P)]); l = np.linalg.norm(m, axis=1)[:, None]; m *= np.minimum(1, .0015 / (l + 1e-12))
            D = ease(D + m, .012) * np.clip(np.minimum(x, x[-1] - x) / .012, 0, 1)[:, None]; D *= np.minimum(1, .009 / (np.linalg.norm(D, axis=1)[:, None] + 1e-12)); P = P0 + D
        return P
def lay(rigd, lines, solids):   # -> {'nerve' or 'nerve.branch': (points, radii)}, table entries; lines: carried vessel lines by scan part
    top = lambda i: (lambda P: P if P[0, 1] > P[-1, 1] else P[::-1])(max(lines[i], key=lambda q: len(q[0]))[0])
    def stops(L):
        out = []
        for q in L:
            if isinstance(q[0], str): P = top(q[0]); s = arc(P) / arc(P)[-1]; u = np.linspace(q[1], q[2], 9); out.append(np.c_[tuple(np.interp(u, s, P[:, c]) for c in range(3))] + np.array([-q[3], q[4], q[5]]) / 1000)
            else: out.append(np.array([[-q[0], q[1], q[2]]]) / 1000)
        return np.vstack(out)
    room = Room(rigd, [(q[0], q[1]) for i, L in lines.items() if i[0] != 'm' for q in L], solids); laid, table = {}, {}
    def put(name, P, r, limb): P = room.settle(P, r / 1000); laid[name] = [(P, np.full(len(P), r / 1000), limb)]; return P
    for k, (limb, L) in NERVES.items():
        for j, (n, r, st) in enumerate(L):
            P = stops(st)
            if j and k != 'brachialPlexus': m = laid[k + '.'][0][0]; P[0] = m[np.linalg.norm(m - P[0], axis=1).argmin()]
            put(k + '.' + n, P, r, limb)
        table[k] = [dict(t='~%s.%s' % (k, L[0][0]), b=' '.join('~%s.%s' % (k, n) for n, *_ in L[1:]), solid=1)]
    table['phrenic'] = []
    for who, st in PHRENIC.items(): put('phrenic.%d' % who, stops(st), .9, ''); table['phrenic'].append(dict(who=who, t='~phrenic.%d' % who, solid=1))
    return laid, table
