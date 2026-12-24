# Muscles the scan does not have, shaped over the ones it does have: latissimus dorsi, rectus abdominis, internal oblique, transversus
# abdominis and the ligament below the kneecap. Each is a closed slab on a grid (s along the fibres, t across them), right side, app space.
import re
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree
SK = lambda x: np.clip(x, 0, 1) ** 2 * (3 - 2 * np.clip(x, 0, 1))
def blur(a, sy, sx):   # smooth a map, edges held
    for ax, s in ((0, sy), (1, sx)):
        if s <= 0: continue
        r = int(3 * s + 1); k = np.exp(-(np.arange(-r, r + 1) / s) ** 2 / 2); k /= k.sum(); b = np.pad(a, [(r, r) if i == ax else (0, 0) for i in (0, 1)], mode='edge'); a = np.apply_along_axis(lambda q: np.convolve(q, k, 'valid'), ax, b)
    return a
def fill(a):   # give empty cells the value of their nearest filled neighbours
    a = a.copy(); m = np.isfinite(a); v = np.where(m, a, 0); w = m.astype(float); g = v.copy(); h = w.copy(); s = 1.
    while (h < 1e-6).any() and s < 200: g, h = blur(v, s, s), blur(w, s, s); s *= 1.6; a = np.where(np.isfinite(a), a, np.where(h > 1e-4, g / np.maximum(h, 1e-9), np.nan)); 
    return np.where(np.isfinite(a), a, np.nanmean(a))
def close(a, ny, nx):   # span hollows narrower than this many cells
    def mx(b, n, ax, f): p = np.pad(b, [(n, n) if i == ax else (0, 0) for i in (0, 1)], mode='edge'); return f.reduce([np.take(p, np.arange(b.shape[ax]) + k, axis=ax) for k in range(2 * n + 1)])
    for f in (np.maximum, np.minimum): a = mx(mx(a, ny, 0, f), nx, 1, f)
    return a
def look(m, ys, xs, y, x):   # read a map between its grid points
    i = np.clip((y - ys[0]) / (ys[1] - ys[0]), 0, len(ys) - 1.001); j = np.clip((x - xs[0]) / (xs[1] - xs[0]), 0, len(xs) - 1.001); a, b = i.astype(int), j.astype(int); u, w = i - a, j - b
    return (m[a, b] * (1 - u) + m[a + 1, b] * u) * (1 - w) + (m[a, b + 1] * (1 - u) + m[a + 1, b + 1] * u) * w
def spline(P, n, ends=None):   # P: stations x across x 3 -> n points along, evenly spaced on average
    d = np.linalg.norm(np.diff(P, axis=0), axis=2).mean(1); k = np.r_[0, np.cumsum(np.maximum(d, 1e-5))]; k /= k[-1]; m = np.gradient(P, k, axis=0) if len(P) > 2 else np.repeat((P[1:] - P[:-1]), 2, 0); out = []
    for s in np.linspace(0, 1, n):
        i = min(np.searchsorted(k, s, side='right') - 1, len(k) - 2); h = k[i + 1] - k[i]; u = (s - k[i]) / h; out.append((2 * u ** 3 - 3 * u ** 2 + 1) * P[i] + (u ** 3 - 2 * u ** 2 + u) * h * m[i] + (-2 * u ** 3 + 3 * u ** 2) * P[i + 1] + (u ** 3 - u ** 2) * h * m[i + 1])
    return np.array(out)
def slab(O, I, ten, fibre=None):   # close two grids (s x t x 3) into one skin; returns points, triangles, fibre labels, distance along, tendon
    n, m = O.shape[:2]; idx = np.arange(n * m).reshape(n, m); q = lambda a, b, c, d: np.concatenate([np.stack([a, b, c], -1).reshape(-1, 3), np.stack([a, c, d], -1).reshape(-1, 3)])
    a, b, c, d = idx[:-1, :-1], idx[1:, :-1], idx[1:, 1:], idx[:-1, 1:]; F = [q(a, b, c, d), q(a, d, c, b) + n * m]
    rim = np.concatenate([idx[0], idx[1:, -1], idx[-1, -2::-1], idx[-2:0:-1, 0]]); nx = np.roll(rim, -1); F.append(q(rim, rim + n * m, nx + n * m, nx))
    P = np.vstack([O.reshape(-1, 3), I.reshape(-1, 3)]); F = np.vstack(F); mid = (O + I) / 2; L = np.r_[[np.zeros(m)], np.cumsum(np.linalg.norm(np.diff(mid, axis=0), axis=2), axis=0)]; W = np.r_['1', np.zeros((n, 1)), np.cumsum(np.linalg.norm(np.diff(mid, axis=1), axis=2), axis=1)]; w = W[np.argmax(W[:, -1])] if fibre is None else fibre
    lab = np.vstack([np.c_[np.tile(w, n), np.zeros(n * m)], np.c_[np.tile(w, n), np.full(n * m, .006)]])
    if np.einsum('ij,ij->i', P[F[:, 0]], np.cross(P[F[:, 1]], P[F[:, 2]])).sum() < 0: F = F[:, ::-1]
    return dict(p=P, f=F, lab=lab, along=np.r_[L.ravel(), L.ravel()], ten=np.r_[ten.ravel(), ten.ravel()])
class Made:
    def __init__(self, C, part):   # C: Carry, part(i): scan part i carried onto the app's bones
        self.C = C; self.part = part; self.bone = lambda rx: self.join([(C.bone(k, b[0]), b[1]) for k, b in C.B.items() if re.match(rx, k)])
        self.ys = np.arange(.88, 1.42, .004); self.ph = np.radians(np.arange(0, 181, 1.5)); self.trunk = None
    def join(self, L): V, F, n = [], [], 0; [(V.append(v), F.append(f)) for v, f in L]; o = np.cumsum([0] + [len(v) for v in V[:-1]]); return np.vstack(V), np.vstack([f + k for f, k in zip(F, o)])
    tree = lambda self, L: BVHTree.FromPolygons(*[x.tolist() for x in self.join(L)])
    def ring(self, T, inner=False, r0=.33):   # distance of a surface from the trunk's axis, by height and angle (0 = front, 90 = right side, 180 = back); inner: the last face met coming from outside
        R = np.full((len(self.ys), len(self.ph)), np.nan)
        for i, y in enumerate(self.ys):
            for j, a in enumerate(self.ph):
                d = Vector((np.sin(a), 0, -np.cos(a))); o = Vector((-np.sin(a) * r0, y, np.cos(a) * r0)); far = r0; hit = None
                while True:
                    h = T.ray_cast(o, d, far)
                    if h[0] is None: break
                    hit = (h[0].x ** 2 + h[0].z ** 2) ** .5; o = h[0] + d * 1e-5; far -= h[3]
                    if not inner: break
                if hit: R[i, j] = hit
        return R
    def walls(self):
        if self.trunk: return self.trunk
        p = self.part; back = [p(i) for i in (1541, 1526, 1527, 1528, 1534, 1535, 1544, 1451, 1459)]; bones = [self.bone(r'(rib|vert\.[TL]|sacrum|hipBone)')]; eo = p(1452)
        tr = self.ring(self.tree([p(1520), p(1554)]), inner=True); o = self.ring(self.tree([eo])); w = self.ring(self.tree(back + bones + [eo, p(1507), self.bone('scapula')])); self.trunk = dict(trap=tr, eo=o, back=w); return self.trunk
    def on(self, R, y, a): r = look(R, self.ys, self.ph, y, a); return np.stack([-r * np.sin(a), y, r * np.cos(a)], -1)
    def tube(self, P, r, flat=1., k=12):   # a closed round cord along a line of points; r: radius at each, flat: depth over height
        d = np.gradient(P, axis=0); d /= np.linalg.norm(d, axis=1)[:, None]; up = np.array([0, 1., 0]); a = np.cross(d, up); a /= np.linalg.norm(a, axis=1)[:, None] + 1e-9; b = np.cross(a, d); w = np.linspace(0, 2 * np.pi, k, endpoint=False); n = len(P)
        V = (P[:, None] + r[:, None, None] * (np.cos(w)[None, :, None] * a[:, None] * flat + np.sin(w)[None, :, None] * b[:, None])).reshape(-1, 3); i = np.arange((n - 1) * k).reshape(n - 1, k); j = np.roll(i, -1, 1); F = [np.stack(q, -1).reshape(-1, 3) for q in ((i, j, j + k), (i, j + k, i + k))]; V = np.vstack([V, P[:1], P[-1:]]); e = np.arange(k); g = np.roll(e, -1)
        F += [np.stack([np.full(k, n * k), g, e], -1), np.stack([np.full(k, n * k + 1), e + (n - 1) * k, g + (n - 1) * k], -1)]; F = np.vstack(F)
        if np.einsum('ij,ij->i', V[F[:, 0]] - P.mean(0), np.cross(V[F[:, 1]] - P.mean(0), V[F[:, 2]] - P.mean(0))).sum() < 0: F = F[:, ::-1]
        L = np.r_[0, np.cumsum(np.linalg.norm(np.diff(P, axis=0), axis=1))]; return dict(p=V, f=F, lab=np.zeros((len(V), 2)), along=np.r_[np.repeat(L, k), 0, L[-1]], ten=np.zeros(len(V)))
    def cartilage(self, i):   # ribs 8 to 10 have no cartilage of their own in the scan: each joins the one above
        if i == 7: c = self.C.bone('cart7.R', self.C.B['cart7.R'][0]); x = np.linspace(c[:, 0].min(), c[:, 0].max(), 26); return np.array([c[np.abs(c[:, 0] - q) < .006].mean(0) for q in x if (np.abs(c[:, 0] - q) < .006).any()])
        above = self.cartilage(i - 1); v = self.bone(r'rib%d\.' % i)[0]; ph = np.arctan2(-v[:, 0], v[:, 2]); E = v[ph < np.quantile(ph, .012)].mean(0); ax = above[:, 0]; lo, hi = ax.min(), ax.max(); k = int(np.abs(ax - np.clip(E[0] + .034, lo + .3 * (hi - lo), hi - .06 * (hi - lo))).argmin()); T = above[k] + [0, -.0040 if i == 8 else -.0020, 0]
        s = np.linspace(0, 1, 30)[:, None]; B = E + (T - E) * .5 + [0, -.004, .003]; E = E - (B - E) / np.linalg.norm(B - E) * .004; return (1 - s) ** 2 * E + 2 * s * (1 - s) * B + s ** 2 * T
    def cartilages(self, i):
        P = self.cartilage(i); v = self.bone(r'rib%d\.' % i)[0]; d = P[3] - P[0]; d /= np.linalg.norm(d); q = v[np.linalg.norm(v - P[4], axis=1) < .012] - P[4]; a = np.cross(d, [0, 1., 0]); a /= np.linalg.norm(a); b = np.cross(a, d); h, w = [np.quantile(np.abs(q @ e), .92) + .0005 for e in (b, a)]; h = np.clip(h, .0042, .0072); s = np.linspace(0, 1, len(P))
        r = h * (1 - .30 * SK(s / .8)) * np.sqrt(np.clip(1 - np.clip((s - .72) / .285, 0, 1) ** 2, .02, 1)); r[:3] *= [.80, .94, .99]; return self.tube(P, r, np.clip(w / h, .5, 1.))
    def nuchae(self):   # the ligament between the two halves of the trapezius: a pale ridge down the back of the neck, over the spine tips
        t = self.tree([self.part(1521), self.part(1554)]); b = self.tree([self.bone(r'(vert\.(C|T1)|skull)')]); top = self.part(1521)[0][:, 1].max(); n, m = 56, 9; y = np.linspace(1.438, top - .001, n); see = lambda T, xs: np.array([min([h.z for h in (T.ray_cast(Vector((x, q, -.35)), Vector((0, 0, 1)), .5)[0] for x in xs) if h] or [np.nan]) for q in y])
        a, c = see(t, (-.0015, -.003, -.005)), see(b, (0., .0015, -.0015)); a = fill(a[:, None]); a = blur(a, 1.5, 0)[:, 0]; z = np.fmin(a, c + .0002) - .0007
        for _ in range(6): z = np.minimum(blur(z[:, None], 1.6, 0)[:, 0], np.fmin(a, c + .0002) - .0005)
        u = np.linspace(0, 1, m); s = np.linspace(0, 1, n); w = .0034 + .0022 * SK((s - .82) / .18) + .0020 * SK((.15 - s) / .15); x = .0003 - (w[:, None] + .0003) * u; e = .0052 * u ** 3.5; O = np.stack([x, np.repeat(y[:, None], m, 1), z[:, None] + e], -1); I = O.copy(); I[..., 2] = np.maximum(O[..., 2] + .0008, z[:, None] + .0045); return slab(O, I, np.ones((n, m)))
    def latissimus(self):
        W = self.walls(); raw = close(fill(W['back']), 1, 1); R = blur(close(raw, 5, 6), 1.6, 2.2)
        off = (.0018 + .0024 * SK((1.07 - self.ys) / .05))[:, None]
        for _ in range(5): R = blur(np.maximum(R, raw + off), .8, .8)
        b0 = np.nan_to_num(W['back'][:, -3:]).max(1); tips = np.max([np.roll(b0, a) for a in (-1, 0, 1)], 0)[:, None]; R[:, -4:] = np.maximum(R[:, -4:], tips + .0010)   # over the spine tips
        n, m, k = 54, 27, 14; t = np.linspace(0, 1, m)
        # origins: spines T7 to the sacrum, then along the iliac crest to its highest point at the side
        hb = self.bone('hipBone')[0]; ang = np.degrees(np.arctan2(-hb[:, 0], hb[:, 2])); ca = np.arange(158, 110, -4.); cy = np.array([hb[np.abs(ang - a) < 3][:, 1].max() for a in ca])
        w = np.linspace(0, 1, 11)[1:-1]; Oy = np.r_[np.linspace(1.305, .943, 44), .943 + (cy[0] - .943) * w - .020 * np.sin(np.pi * w), cy]; Oa = np.r_[np.full(44, 180.06), 180 + (ca[0] - 180) * w - 7 * np.sin(np.pi * w), ca]; X = np.stack([-.14 * np.radians(180 - Oa), Oy], 1); L = np.r_[0, np.cumsum(np.linalg.norm(np.diff(X, axis=0), axis=1))]; L /= L[-1]
        oy, oa = np.interp(t, L, Oy), np.radians(np.interp(t, L, Oa)); dy, da = 1.308 - .043 * t, np.radians(131 - 20 * t)   # where the fibres leave the wall of the chest
        u = np.linspace(0, 1, k)[:, None]; y = oy + (dy - oy) * u - .012 * np.sin(np.pi * u) * (1 - t); a = oa + (da - oa) * u ** (1 + .5 * t); wall = self.on(R, y, a)
        L3 = lambda p, q: np.array(p) + t[:, None] * (np.array(q) - np.array(p))
        end = np.stack([L3((-.136, 1.318, -.087), (-.1415, 1.292, -.047)), L3((-.153, 1.336, -.062), (-.1515, 1.325, -.036)), L3((-.164, 1.352, -.044), (-.1585, 1.360, -.027)), L3((-.1755, 1.367, -.0275), (-.1735, 1.398, -.0225))])   # round the lower edge of teres major to its front, turning over on the way
        M = spline(np.concatenate([wall, end]), n); s = np.linspace(0, 1, n)[:, None]
        N = np.cross(np.gradient(M, axis=0), np.gradient(M, axis=1)); N /= np.linalg.norm(N, axis=2)[..., None] + 1e-12; mid = M[n // 3, m // 2]; N *= np.sign((N[n // 3, m // 2] * np.array([mid[0], 0, mid[2]])).sum())
        fl = np.interp(t, [0, .3, .62, .8, 1], [.05, .13, .22, .10, .03]); fl = fl + .012 * np.sin(np.arange(m) * 2.1) + .008 * np.sin(np.arange(m) * 4.7); belly = SK((s - fl) / .07) * (1 - SK((s - .86) / .07)); edge = np.sqrt(np.clip(1 - (2 * t - 1) ** 8, 0, 1))
        th = .0011 + belly * (.0026 + .0022 * t + .0050 * SK((s - .45) / .3)) * edge; lift = .0006 - .0032 * (1 - SK(s / .018)) * SK((179 - np.degrees(oa)) / 8)   # its edge goes into the bone, so no loose rim shows
        O, I = M + N * (th + lift)[..., None], M + N * np.broadcast_to(lift, th.shape)[..., None]; mid_ = np.degrees(oa) > 179.5; O[0, mid_, 0] = I[0, mid_, 0] = .00015   # the two sides meet over the spine
        tr = look(np.where(np.isfinite(W['trap']), W['trap'], 9.), self.ys, self.ph, M[..., 1], np.arctan2(-M[..., 0], M[..., 2])); tr = np.where(tr > 1, 9., tr)   # stay under the trapezius
        for G, gap in ((O, .0004), (I, .0012)): r = np.hypot(G[..., 0], G[..., 2]); f = np.minimum(1, (tr - gap) / r); G[..., 0] *= f; G[..., 2] *= f
        last = int(np.abs(np.linalg.norm(M - wall[-1], axis=2)).mean(1).argmin())
        stops = [*np.linspace(0, last, 6).astype(int), n - 1]; wires = [[('hum' if i == n - 1 else '', M[i, j]) for i in stops] for j in np.linspace(0, m - 1, 14).astype(int)]   # each fibre: up the wall of the trunk, then free to the arm
        uq = np.stack(np.broadcast_arrays(np.interp(np.arange(n), stops, np.linspace(0, 1, len(stops)))[:, None], t), -1).reshape(-1, 2); return dict(slab(O, I, 1 - belly), wires=wires, uq=np.vstack([uq, uq]))
    def front(self, L, xs, ys):   # frontmost z of some surfaces on a flat grid
        T = self.tree(L); Z = np.full((len(ys), len(xs)), np.nan)
        for i, y in enumerate(ys):
            for j, x in enumerate(xs):
                h = T.ray_cast(Vector((x, y, .4)), Vector((0, 0, -1)), .4)[0]
                if h: Z[i, j] = h.z
        return Z
    edge = staticmethod(lambda y: -np.interp(y, [.904, .938, .987, 1.045, 1.102, 1.180, 1.247, 1.305], [.024, .034, .046, .058, .066, .073, .079, .080]))   # linea semilunaris: the outer border of the rectus
    def rectus(self):
        ys = np.arange(.89, 1.33, .004); xs = np.linspace(-.1, 0, 41); eo = fill(self.front([self.part(1452)], xs, ys)); rb = self.front([self.bone(r'(rib|cart|sternum)')], xs, ys); ribs = np.where(np.isfinite(rb), rb, -1)
        n, m = 84, 21; v = np.linspace(0, 1, n)[:, None]; u = np.linspace(0, 1, m); c = np.clip((u - .1) / .9, 0, 1); pz = self.front([self.part(1464), self.part(1446)], xs, ys); low = np.array([min([y for y, z in zip(ys, q) if np.isfinite(z) and y > 1.2] or [1.33]) for q in pz.T]); low = blur(low[None], 0, 1.5)[0]; top = np.clip(np.interp(-.0035 - c * .0765, xs, low) + .009, 1.255, 1.322); top = blur(top[None], 0, 1.)[0]; y = .906 + (top - .906) * v   # ends higher at the side, on the fifth rib, than at the breastbone
        alba = .0050 * np.interp(y, [.906, 1.0, 1.1, 1.3], [.25, .35, 1.0, 1.5]); wavy = .0009 * np.sin(y * 90) + .0004 * np.sin(y * 213); x = np.where(u < .1, .0003 - alba * u / .1, .0003 - alba + (self.edge(y) + wavy + alba) * c)
        base = blur(eo, 2.2, 1.6); base = np.maximum(base, blur(np.where(ribs > 0, ribs + .0045, eo), 2.0, 1.6)); z = look(base, ys, xs, y, x)
        band = np.array([1.100, 1.166, 1.232]); r = np.random.default_rng(4); zig = np.array([np.interp(c, np.linspace(0, 1, 8), r.uniform(-1, 1, 8)) for _ in band]); d = (y[None] - (band[:, None] + .0045 * zig + .010 * (c - .4) * np.array([-.3, .5, 1.2])[:, None])[:, None]); d = np.abs(d).min(0) + .0025 * SK((c - .93) / .07)
        flesh = SK((u - .085) / .045); round_ = np.clip(1 - np.abs(2 * c - 1) ** 2.6, 0, 1) ** .8; pack = np.sqrt(SK(d / .020)); tp = SK((y - .906) / .03) * SK((top - y) / .035)
        out = z + .0004 + flesh * round_ * (.0010 + .0040 * pack) * (.25 + .75 * tp); th = .0011 + flesh * round_ * (.0050 + .0040 * pack) * (.3 + .7 * tp); inn = out - th
        rz = look(blur(np.where(ribs > 0, ribs, -.2), .6, .6), ys, xs, y, x); inn = np.minimum(np.maximum(inn, rz + .0006), out - .0008); ten = np.maximum(np.maximum(1 - flesh, 1 - SK((d - .0012) / .0026)), 1 - SK((y - .906) / .022)); ten = np.maximum(ten, 1 - SK((top - y) / .012))
        sunk = np.where(rz > 0, rz, z - .0045) - .0022; k = SK((top - y) / .017); out = sunk + (out - sunk) * k; inn = np.minimum(inn, out - .0012)   # the upper end dives into the cartilage
        g = lambda q: np.stack([x, y, q], -1); return slab(g(out), g(inn), ten)
    def flank(self, inner):   # internal oblique (inner = 0) or transversus abdominis (inner = 1), under the outer oblique
        W = self.walls(); R = blur(close(fill(W['eo']), 2, 3), 2.2, 2.2); bk = blur(close(fill(W['back']), 4, 5), 2, 2); a = self.ph[None]; mix = SK((np.degrees(a) - 112) / 22); R = R * (1 - mix) + np.minimum(bk, R + .004) * mix; hb = self.bone('hipBone')[0]; ang = np.degrees(np.arctan2(-hb[:, 0], hb[:, 2])); crest = lambda g: np.array([hb[np.abs(ang - q) < 3.5][:, 1].max() for q in g])
        n, m = 30, 34; t = np.linspace(0, 1, m); semi = lambda y: np.arctan2(-self.edge(y) + .002, look(R, self.ys, self.ph, y, np.full(np.shape(y), .5)))
        if inner:   # nearly level fibres from the back and flank to the front
            y0 = np.linspace(1.235, .99, m); y1 = np.linspace(1.225, .935, m); a0 = np.radians(np.interp(y0, [.99, 1.04, 1.07, 1.235], [72, 86, 146, 140])); a1 = semi(y1) + .02; rise = .0
        else:   # fanning up and forwards from the iliac crest
            g = np.interp(t, [0, .12, .75, 1], [150, 144, 80, 42]); y0 = np.where(g > 77, crest(np.maximum(g, 77)) - .002, np.interp(g, [42, 77], [.925, 1.008])); y0 = blur(y0[None], 0, 1.2)[0]; a0 = np.radians(g); y1 = np.interp(t, [0, .3, .55, .8, 1], [1.155, 1.195, 1.165, 1.035, .924]); a1 = np.where(t < .3, np.radians(np.interp(t, [0, .3], [128, 62])), semi(y1) + .02); rise = .012
        u = np.linspace(0, 1, n)[:, None]; y = y0 + (y1 - y0) * u + rise * np.sin(np.pi * u) * t; an = a0 + (a1 - a0) * u; r = look(R, self.ys, self.ph, y, an); sh = np.sqrt(np.clip(1 - (2 * t - 1) ** 10, 0, 1)); belly = SK(u / .1) * (1 - SK((u - (.80 if not inner else .74)) / .1)) * sh
        top = r - (.0052 if not inner else .0102); th = .001 + .0034 * belly * (.7 if inner else 1); P = lambda q: np.stack([-q * np.sin(an), y, q * np.cos(an)], -1); return slab(P(top - .0017 + th / 2), P(top - .0017 - th / 2), 1 - belly)
    def kneeligament(self):   # from the kneecap to the bump on the shin: a band pulled tight over both bones, its first fibres running down over the front of the kneecap
        pa, ti = self.bone('patella')[0], self.bone('tibia')[0]; T = self.tree([self.bone('patella'), self.bone('tibia')]); lo, hi = pa[:, 1].min(), pa[:, 1].max(); y1 = lo - .040; q = ti[(np.abs(ti[:, 1] - lo + .026) < .004)]; bump = q[q[:, 2].argmax()][0]; mid = pa[:, 0].mean()
        n, m = 40, 17; t = np.linspace(-1, 1, m); y = np.linspace(hi - .003, y1, n); s = np.linspace(0, 1, n); a = np.clip((hi - y) / (hi - lo + .026), 0, 1); x0 = mid + (bump - mid) * SK(a); half = np.interp(y, [y1, lo - .026, lo, lo + .012], [.0085, .0118, .0138, .0165]); near = [pa[np.abs(pa[:, 1] - q) < .003] for q in y]; half = np.array([min(h, np.ptp(p[:, 0]) / 2 - .0015) if len(p) and q > lo + .008 else h for h, p, q in zip(half, near, y)]); x0 = np.array([(p[:, 0].min() + p[:, 0].max()) / 2 if len(p) and q > lo + .008 else x for x, p, q in zip(x0, near, y)]); x0, half = blur(x0[:, None], 2, 0)[:, 0], blur(half[:, None], 1.5, 0)[:, 0]; X = x0[:, None] + half[:, None] * t; Z = np.full((n, m), np.nan)
        for i in range(n):
            for j in range(m):
                h = T.ray_cast(Vector((X[i, j], y[i], .3)), Vector((0, 0, -1)), .5)[0]
                if h: Z[i, j] = h.z
        Z = fill(Z); tight = Z.copy()
        for j in range(m):   # the outline a string takes over the bones
            H = []
            for p in zip(-y, Z[:, j]):
                while len(H) > 1 and (H[-1][0] - H[-2][0]) * (p[1] - H[-2][1]) >= (H[-1][1] - H[-2][1]) * (p[0] - H[-2][0]): H.pop()
                H.append(p)
            tight[:, j] = np.interp(-y, *zip(*H))
        tight = blur(tight, 1.0, 1.2); free = blur((tight - Z > .0012).astype(float), 1.5, 1.5); side = np.abs(t)[None]; ends = SK(s / .10)[:, None] * SK((1 - s) / .14)[:, None]
        front = tight + .0010 - .0026 * SK((side - .62) / .38) - .0030 * (1 - ends) - .0012 * free * side ** 2; back = np.minimum(front - .0022, tight - .0008 - .0040 * free * (1 - side ** 4)); g = lambda z: np.stack([X, np.repeat(y[:, None], m, 1), z], -1); return slab(g(front), g(back), np.ones((n, m)))
