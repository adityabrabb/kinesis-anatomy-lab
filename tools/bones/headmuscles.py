# Lay the head and neck muscles onto the real skull: blender -b -P headmuscles.py -- <obj dir> <teeth dir> <fit dir> <01-kb.js>
# Paths are given as landmarks read off the skull (metres, app coordinates, left side) and dropped onto its surface by ray casting.
import sys, os, json; sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree
from fitlib import *
obj, teeth, fitd, kb = sys.argv[sys.argv.index('--') + 1:]; O = {}
for d in (obj, teeth):
    for f in os.listdir(d):
        if f.endswith('.obj') and (d == teeth or 3190 <= int(re.sub(r'\D', '', f)) <= 3400): n, v, t = read_obj(f'{d}/{f}'); O.setdefault(n.lower(), []).append((v, t))
F = json.load(open(fitd + '/fit.json')); put = lambda v: v @ np.array(F['skull']['A']).T + F['skull']['t']
def tree(names): v, f = merge([p for n in names for p in O[n]]); return BVHTree.FromPolygons(put(v).tolist(), f.tolist())
ALL = tree(F['skull']['names'] + ['mandible'] + [n for n in O if 'tooth' in n]); JAW = tree(['mandible'])
def cast(o, d, T=ALL): h = T.ray_cast(Vector(o), Vector(d).normalized()); return None if h[0] is None else np.array(h[0])
def front(x, y, off): p = cast((x, y, .3), (0, 0, -1)); return p + [0, 0, off]
def back(x, y, off): p = cast((x, y, -.4), (0, 0, 1)); return p - [0, 0, off]
def side(y, z, off): p = cast((.3, y, z), (-1, 0, 0)); return p + [off, 0, 0]
P = {}
P['masseter'] = [[side(1.613, .014, .002), side(1.593, .001, .007), side(1.568, -.011, .002)], [side(1.622, -.006, .001), side(1.605, -.009, .005), side(1.587, -.014, .002)]]
P['temporalis'] = [[side(1.690, .012, .002), side(1.655, .012, .003), (.048, 1.629, .013), (.043, 1.607, .013)], [side(1.705, -.030, .002), side(1.660, -.010, .003), (.050, 1.631, .004), (.043, 1.607, .012)],
                   [side(1.680, -.075, .002), side(1.652, -.034, .003), (.053, 1.633, -.005), (.043, 1.607, .011)]]
P['frontalis'] = [[front(.013, 1.728, .0015), front(.013, 1.698, .0015), front(.0132, 1.670, .002)], [front(.036, 1.716, .0015), front(.036, 1.692, .0015), front(.034, 1.669, .002)]]
P['occipitalis'] = [[back(.030, 1.640, .0015), back(.033, 1.658, .0015), back(.033, 1.678, .0015)]]
def ring(up):   # round the rim of the orbit
    a = np.radians(np.linspace(180, 0, 7)) * (1 if up else -1); q = np.array([front(.0282 + .0190 * np.cos(t), 1.6400 + (.0235 if up else .0225) * np.sin(t), .0025) for t in a])
    z = q[:, 2].copy(); c = np.polyfit(q[:, 0], z, 2); q[:, 2] = np.maximum(z, np.polyval(c, q[:, 0])); return q   # bridge any dip into the socket
P['orbicularisOculi'] = [ring(True), ring(False)]
mouth = [[(0, 1.5830), (.012, 1.5815), (.021, 1.5772), (.0275, 1.5710)], [(0, 1.5600), (.012, 1.5606), (.021, 1.5642), (.0275, 1.5710)]]; m = [np.array([front(x, y, .0035) for x, y in r]) for r in mouth]
x = np.r_[m[0][:, 0], m[1][:, 0]]; c = np.polyfit(x ** 2, np.r_[m[0][:, 2], m[1][:, 2]], 1)
for r in m: r[:, 2] = np.polyval(c, r[:, 0] ** 2) + .0028
P['orbicularisOris'] = m; corner = m[0][3]
P['zygomaticusMajor'] = [[front(.045, 1.6085, .002), front(.0415, 1.597, .005), (np.array(front(.0415, 1.597, .005)) + corner) / 2 + [0, -.0005, .001], corner]]
P['buccinator'] = [[(.0345, 1.580, -.003), (.0385, 1.578, .012), (.0365, 1.5745, .026), corner]]
P['digastric'] = [[(.043, 1.607, -.045), (.036, 1.567, -.027), None], [None, (.012, 1.5365, .031), (.008, 1.5385, .040)]]
P['mylohyoid'] = [[(.012, 1.553, .029), (.007, 1.546, .0265), (.001, 1.5415, .0265)], [(.025, 1.560, .011), (.013, 1.548, .0145), (.001, 1.5405, .018)], [(.033, 1.570, -.004), (.02, 1.5515, .001), None]]
P['scm'] = [[None, None, None, (.0575, 1.581, -.043), (.0515, 1.612, -.0455)], [None, None, None, (.0595, 1.583, -.048), (.0525, 1.614, -.050)]]
P['semispinalisCapitis'] = {'head': back(.018, 1.624, .001)}; P['splenius'] = {'head': back(.042, 1.624, .001)}; P['trapezius'] = {'head': back(.012, 1.634, .002)}
s = open(kb, encoding='utf8', newline='').read(); fmt = lambda p: '%.4f, %.4f, %.4f' % tuple(p)
def body(name): i = re.search(r'^  %s: \{' % name, s, re.M).start(); j = re.search(r'^  \},', s[i:], re.M).end() + i; return i, j
one = r"\['([@\w]+)', ([-\d.]+), ([-\d.]+), ([-\d.]+)\]"
for name, spec in P.items():
    i, j = body(name); b = s[i:j]; k = -1; done = 0
    def line(mt):
        global k, done
        pts = re.findall(one, mt[0])
        if isinstance(spec, dict): return re.sub(r"\['head', [^\]]+\]", lambda _: "['head', %s]" % fmt(spec['head']), mt[0])
        k += 1
        if k >= len(spec): return mt[0]
        done += 1; old = ["['%s', %s, %s, %s]" % q for q in pts]
        return 'pts: [' + ', '.join(old[a] if p is None else "['head', %s]" % fmt(p) for a, p in enumerate(spec[k])) + ']'
    b2 = re.sub(r"pts: \[(?:%s(?:, )?)+\]" % one.replace('(', '(?:'), line, b); s = s[:i] + b2 + s[j:]; print(name, 'slips', done or 'head end')
# platysma: its upper rows wrap the lower border of the jaw
i, j = body('platysma'); b = s[i:j]; a = b.index('sheet: ') + 7; e = b.index(']]]', a) + 3; G = np.array(json.loads(b[a:e])); old = G.copy()
phi = np.radians(np.linspace(22, 112, 9)); rad = lambda y, t: cast((.3 * np.sin(t), y, .3 * np.cos(t)), (-np.sin(t), 0, -np.cos(t)), JAW)
def hit(y, t, off): p = rad(y, t); return p + off * np.array([np.sin(t), 0, np.cos(t)])
for c, t in enumerate(phi):
    y = 1.53
    while True:
        p = rad(y, t)
        if p is not None and np.hypot(p[0], p[2]) > .02 and p[0] * np.sin(t) + p[2] * np.cos(t) > .02: break
        y += .0005
    u = np.array([np.sin(t), 0, np.cos(t)]); G[15, c], G[16, c], G[17, c] = hit(y + .003, t, .0018), hit(y + .007, t, .0018), hit(y + .012, t, .0014)
    G[14, c] = hit(y + .001, t, 0) + [0, -.003, 0]; G[13, c] = G[14, c] - .006 * u + [0, -.0055, 0]
for r in (13, 14, 15, 16, 17): G[r, 1:-1] = (G[r, :-2] + 2 * G[r, 1:-1] + G[r, 2:]) / 4
for r, w in ((12, .62), (11, .32), (10, .12)): G[r] += w * (G[13] - old[13])
rows = '[\n' + ',\n'.join('          ' + json.dumps([[round(float(x), 4) for x in p] for p in r]) for r in G) + ']'; rows = rows.replace('\n', '\r\n') if '\r\n' in b else rows
s = s[:i] + b[:a] + rows + b[e:] + s[j:]; open(kb, 'w', encoding='utf8', newline='').write(s); print('platysma jaw rows moved by up to %.0f mm' % (1e3 * np.linalg.norm(G - old, axis=2).max()))
