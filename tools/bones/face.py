# Muscles of the face, scalp, jaw and the sheet over the neck. The scan has none, so each is cut from the space between its real skin and its
# real skull: at the right depth under the skin, between the right landmarks, with the fibres running the right way. Scan space, right side
# (x below zero); the scan's own numbers in metres: height y, forwards z. Every shape is a slab from made.py.
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree
from made import SK, blur, slab, spline
from fitlib import merge
class Face:
    def __init__(self, skin, skull, neck):   # (points, triangles) of the skin, of the skull with the jaw, and of the muscles and collarbone under the neck sheet
        v, f = skin; self.U = BVHTree.FromPolygons(neck[0].tolist(), neck[1].tolist()); k = (v[f][:, :, 1] > 1.2).all(1); self.sv = v; self.S = BVHTree.FromPolygons(v.tolist(), f[k].tolist()); self.K = BVHTree.FromPolygons(skull[0].tolist(), skull[1].tolist())
    def cast(self, T, o, d, far=.5): h = T.ray_cast(Vector(o), Vector(d), far)[0]; return None if h is None else np.array(h)
    def grid(self, X, Y, dirs, T=None):   # look at a surface along one direction over a grid; gaps are filled from the sides
        d = np.array(dirs, float); P = np.full(X.shape + (3,), np.nan); T = T or self.S
        for i in np.ndindex(X.shape): o = np.array([X[i], Y[i], .4]) if d[2] else np.array([-.25, Y[i], X[i]]); h = self.cast(T, o, d); P[i] = h if h is not None else np.nan
        return P
    def normals(self, P, out): N = np.cross(np.gradient(P, axis=0), np.gradient(P, axis=1)); N /= np.linalg.norm(N, axis=2)[..., None] + 1e-12; return N * np.where((N * out).sum(-1) >= 0, 1, -1)[..., None]
    def clear(self, P, N, gap):   # keep a surface at least this far outside the bone
        for i in np.ndindex(P.shape[:2]):
            q, n, _, d = self.K.find_nearest(Vector(P[i]), .02)
            if q is None: continue
            s = (P[i] - np.array(q)) @ np.array(n); P[i] += np.array(n) * max(0, gap - s) if s < gap else 0
        return P
    def front(self, X, Y, depth, th, ten, out=(0, 0, 1), sm=1.2, gap=.0004, sink=0, ball=0):   # a patch seen from the front, given depth under the skin and thickness; sink: share of the way down to the bone; ball: the inner face rests on the eyeball
        P = self.grid(X, Y, (0, 0, -1)); z = P[..., 2]; m = np.isnan(z); z = np.where(m, np.nanmean(z), z); P = np.stack([X, Y, blur(z, sm, sm)], -1); N = self.normals(P, np.array(out, float)); depth = np.broadcast_to(depth, X.shape)
        if np.any(sink):
            far = np.array([[self.K.ray_cast(Vector(P[i, j]), Vector(-N[i, j]), .03)[3] or np.nan for j in range(X.shape[1])] for i in range(X.shape[0])]); far = blur(np.where(np.isnan(far), depth + .006, far), 1, 1); depth = depth + np.maximum(far - th - .0004 - depth, 0) * np.broadcast_to(sink, X.shape)
        O = P - N * depth[..., None]; I = O - N * np.broadcast_to(th, X.shape)[..., None]
        if ball:
            q = 1 - ((X + .0315) / .0127) ** 2 - ((Y - 1.5180) / .0131) ** 2; z = .1385 + .0127 * np.sqrt(np.clip(q, 0, 1)); on = SK(q / .25); O[..., 2] = np.maximum(O[..., 2], (z + .0011) * on + O[..., 2] * (1 - on)); I[..., 2] = np.where(q > 0, np.minimum(I[..., 2], z + .0002) * on + I[..., 2] * (1 - on), I[..., 2])
        I = self.clear(I, N, gap); O = self.clear(O, N, gap + .0007); return slab(O, I, np.broadcast_to(ten, X.shape))
    def strap(self, a, b, wa, wb, depth, th, n=18, m=7, bow=(0, 0), tp=.12, td=.05, sm=1., root=1, tip=1.):   # a flat band from a (on the bone, if root) to b (in the skin), x and y seen from the front; tip: width left at a
        a, b, bow = np.array(a), np.array(b), np.array(bow); s = np.linspace(0, 1, n)[:, None]; t = np.linspace(-1, 1, m)[None]; d = (b - a) / np.linalg.norm(b - a); q = np.array([-d[1], d[0]]); w = (wa + (wb - wa) * s) / 2 * (tip + (1 - tip) * SK(s / .4)); c = [a[i] + (b[i] - a[i]) * s + bow[i] * np.sin(np.pi * s) for i in (0, 1)]
        X, Y = [c[i] + q[i] * w * t for i in (0, 1)]; pr = np.sqrt(np.clip(1 - t ** 4, 0, 1)) * np.sin(np.pi * np.clip(s, .015, .985)) ** .55; return self.front(np.minimum(X, -.0002), Y, depth, .0002 + th * pr, np.maximum(1 - SK(s / tp) if tp else 0 * s, 1 - SK((1 - s) / td) if td else 0 * s), sm=sm, sink=(1 - SK(s / .38)) if root else 0)
    def oculi(self):   # rings from the edge of the eyelids to beyond the rim of the orbit, starting and ending at the inner corner of the eye
        a = np.radians(np.linspace(-179.5, 179.5, 72))[:, None]; t = np.linspace(0, 1, 15)[None]; c, s = np.cos(a), np.sin(a); up = s > 0
        ix, iy = -.0326 - .0140 * c, 1.5180 + np.where(up, .0060, .0054) * np.sign(s) * np.abs(s) ** (1.15 + .25 * (c < 0)) + .0008 * c; ox, oy = -.0335 - .0290 * c - .0015 * (c > 0) * c, 1.5185 + np.where(up, .0265, .0265) * s
        e = t ** .85; X, Y = ix + (ox - ix) * e, iy + (oy - iy) * e; X = np.minimum(X, -.0118 - .002 * np.abs(s)); prof = SK(t / .1) * SK((1 - t) / .3)
        return self.front(X, Y, .0009 + .0014 * t, .0003 + .0017 * prof, np.maximum(1 - SK((180 - np.degrees(np.abs(a))) / 15), 0) * np.ones_like(t), sm=1.6, sink=SK((t - .55) / .45) * .85, ball=1)
    def oris(self):   # round the mouth: from the middle of the upper lip past the corner to the middle of the lower lip
        a = np.radians(np.linspace(90, -90, 42))[:, None]; t = np.linspace(0, 1, 11)[None]; c, s = np.cos(a), np.sin(a); ix, iy = -.0252 * c ** .8, 1.4573 + .0011 * np.sign(s) * np.abs(s) ** .5; ox, oy = -.0365 * c ** .75, 1.4573 + np.where(s > 0, .0195, .0165) * s
        X, Y = ix + (ox - ix) * t, iy + (oy - iy) * t; X = np.where(np.abs(np.degrees(a)) > 89.9, .0002, X); prof = np.sqrt(np.clip(1 - (2 * t - 1) ** 6, 0, 1)) * SK((1 - t) / .45) ** .8; return self.front(X, Y, .0010 + .0010 * t ** 2, .0003 + .0034 * prof, np.zeros_like(X), sm=1.5, sink=SK((t - .55) / .45) * .7)
    def dome(self, psi, lam, depth, th, ten, sink=0):   # over the skull: psi from the forehead (0) over the top (90) to the back (180), lam away from the midline
        c0 = np.array([0, 1.545, .08]); P, B = np.zeros(psi.shape + (3,)), np.zeros(psi.shape + (3,)); d = np.stack([-np.sin(lam), np.cos(lam) * np.sin(psi), np.cos(lam) * np.cos(psi)], -1)
        for i in np.ndindex(psi.shape): h, k = self.cast(self.S, c0 + d[i] * .3, -d[i], .28), self.cast(self.K, c0 + d[i] * .3, -d[i], .28); P[i] = h if h is not None else np.nan; B[i] = k if k is not None else np.nan
        r, b = [np.linalg.norm(q - c0, axis=-1) for q in (P, B)]; b = np.where(np.isnan(b), np.nanmin(b), b); b = blur(b, .7, .7); o = blur(np.where(np.isnan(r), np.nanmean(r), r), 1, 1) - depth; o = np.maximum(o - np.maximum(o - b - th - .0006, 0) * sink, b + th + .0004) - .0016 * SK((np.degrees(lam) - lam.max() * 57.3 + 4) / 4); return slab(c0 + d * o[..., None], c0 + d * (o - th)[..., None], np.broadcast_to(ten, psi.shape))
    def frontalis(self):
        l = np.linspace(.12, 52, 24)[None]; e = -6.5 + 5 * SK((l - 32) / 18) + 1.0 * np.sin(np.radians(l * 33)) + 2 * SK((7 - l) / 7); g = np.linspace(0, 1, 46)[:, None]; p = e + (96 - e) * g ** 1.25; top = 41 + 5 * np.sin(np.radians(l * 5)) + 1.2 * np.sin(np.radians(l * 40)) - 14 * SK((6 - l) / 6)
        belly = (1 - SK((p - top) / 9)) * (1 - SK((l - 46) / 5)) * SK((l - .30 * np.clip(p - 9, 0, 40) + .6) / 2.2 + (p < 9)); return self.dome(np.radians(p), np.radians(np.broadcast_to(l, p.shape)), .0019, .0004 + .0017 * belly * SK((p - e) / 7), 1 - belly, SK((l - 34) / 17) * np.ones_like(p))
    def occipitalis(self):
        l = np.linspace(.12, 50, 22)[None]; end = 197 - 3 * SK((l - 25) / 20); g = np.linspace(0, 1, 40)[:, None]; p = 95.6 + (end - 95.6) * (1 - (1 - g) ** 1.25); top = 166 + 3 * np.sin(np.radians(l * 7)) + 1.2 * np.sin(np.radians(l * 40))
        belly = SK((p - top) / 6) * (1 - SK((p - end + 2.5) / 2.5)) * SK((l - 7) / 6) * (1 - SK((l - 41) / 6)); return self.dome(np.radians(p), np.radians(np.broadcast_to(l, p.shape)), .0024, .0006 + .0017 * belly, 1 - belly, SK((l - 34) / 15) * np.ones_like(p))
    def temporalis(self):   # a fan from the side of the skull, passing inside the cheek arch to the front prong of the jaw
        L = np.array([[.1475, 1.536], [.1435, 1.552], [.134, 1.571], [.116, 1.586], [.092, 1.594], [.064, 1.592], [.040, 1.578], [.026, 1.556], [.026, 1.534], [.044, 1.522], [.064, 1.5165]]); k = np.r_[0, np.cumsum(np.linalg.norm(np.diff(L, axis=0), axis=1))]; k /= k[-1]; m, n = 26, 26; t = np.linspace(0, 1, m); O = np.c_[np.interp(t, k, L[:, 0]), np.interp(t, k, L[:, 1])]; O = np.c_[blur(O[:, :1], .8, 0), blur(O[:, 1:], .8, 0)]
        G = np.c_[.1375 - .029 * t, 1.5235 - .0015 * t]; E = np.c_[.1375 - .0075 * t, 1.4985 - .001 * t]   # through the gap behind the arch, then onto the prong
        s = np.linspace(0, 1, n - 6)[:, None]; Z, Y = [O[:, i] + (G[:, i] - O[:, i]) * s for i in (0, 1)]; Y = Y + .006 * np.sin(np.pi * s) * SK((t - .55) / .3); b = self.grid(Z, Y, (1, 0, 0), self.K)[..., 0]; sk = self.grid(Z, Y, (1, 0, 0))[..., 0]; b = blur(np.where(np.isnan(b), np.nanmean(b), b), 1, 1); sk = blur(np.where(np.isnan(sk), np.nanmean(sk), sk), 1.2, 1.2)
        want = .0012 + .0085 * SK(s / .55) * (.75 + .25 * np.cos(np.pi * (t - .15))); o = np.minimum(np.maximum(b - want, sk + .0034), b - .0011); I = np.stack([b - .0004, Y, Z], -1); Q = np.stack([o, Y, Z], -1)
        u = np.linspace(0, 1, 7)[1:, None]; low = lambda a, x: np.stack([a[..., 0] + (x - a[..., 0]) * SK(u), Y[-1] + (E[:, 1] - Y[-1]) * u, Z[-1] + (E[:, 0] - Z[-1]) * u], -1); Q = np.concatenate([Q, low(np.broadcast_to(Q[-1][None], (6, m, 3)), -.0505)]); I = np.concatenate([I, low(np.broadcast_to(I[-1][None], (6, m, 3)), -.0480)])
        r = np.linspace(0, 1, n)[:, None]; return slab(Q, I, np.maximum(1 - SK(r / .05), SK((r - .70 - .07 * np.sin(t * 25)) / .2)) * np.ones_like(t))
    def side(self, Z, Y):   # skin and bone seen from the right: x of each over a grid of z and y, gaps filled and smoothed
        b, k = self.grid(Z, Y, (1, 0, 0), self.K)[..., 0], self.grid(Z, Y, (1, 0, 0))[..., 0]; return [blur(np.where(np.isnan(q), np.nanmean(q), q), w, w) for q, w in ((b, .6), (k, 1.2))]
    def masseter(self):   # from the lower edge of the cheek arch, down and back over the outside of the jaw to its angle
        n, m = 30, 19; t = np.linspace(0, 1, m); s = np.linspace(0, 1, n)[:, None]; O = np.c_[.1530 - .0510 * t, 1.4850 + .0195 * np.sin(np.clip(t * 1.25, 0, 1) * np.pi / 2)]; E = np.c_[.1320 - .0335 * t, 1.4425 + .0165 * t ** 1.8]; Z, Y = [O[:, i] + (E[:, i] - O[:, i]) * s for i in (0, 1)]; Z = Z + .0030 * np.sin(np.pi * s) * (1 - 2 * t); b, sk = self.side(Z, Y)
        chord = b[:2].min(0) + (b[-2:].min(0) - b[:2].min(0)) * s; b = blur(np.minimum(b, np.where(s < .9, chord, b)), 1.4, 1); w = np.sqrt(np.clip(1 - np.abs(2 * t - 1) ** 2.3, 0, 1)) ** .9; e = np.sin(np.pi * np.clip(s, 0, 1)) ** .6; body = .0084 * w * e; o = np.maximum(b - .0008 - body, sk + .0034 + .0045 * (1 - w)); o = np.minimum(o, b - .0006); bury = np.maximum(1 - SK(s / .05), 1 - SK((1 - s) / .04)); o = o + bury * .0012; seam = SK(1 - np.abs(t - .60 + .25 * s) / .05) * SK((s - .06) / .1) * SK((.75 - s) / .2); o = o + .0010 * seam   # a shallow groove between the front part and the deeper back part
        ten = np.maximum(1 - SK((s - .08 - .10 * np.sin(t * 17) ** 2 - .08 * (1 - t)) / .18), 1 - SK((1 - s) / .05)); return slab(np.stack([o, Y, Z], -1), np.stack([np.maximum(b + .0008, o + .0010), Y, Z], -1), ten * np.ones_like(t))
    def buccinator(self):   # the wall of the cheek: from both jaws beside the back teeth to the corner of the mouth
        n, m = 26, 15; s = np.linspace(0, 1, n)[:, None]; t = np.linspace(-1, 1, m); Z = np.broadcast_to(.1230 + .0420 * s, (n, m)); Y = 1.4605 - .0025 * s + t * (.0165 - .0100 * s ** 1.6); b, sk = self.side(Z, Y); f = np.abs(t); d = .0125 - .0092 * SK((s - .30) / .7); o = sk + d; o = np.maximum(np.minimum(o, b - .0012), sk + .0022); on = SK((f - .72) / .28) * (1 - SK((s - .55) / .3)); o = o * (1 - on) + np.maximum(b - .0010, o) * on
        th = .0004 + .0024 * np.sqrt(np.clip(1 - f ** 5, 0, 1)); O, I = np.stack([o, Y, Z], -1), np.stack([o + th, Y, Z], -1); return slab(O, I, np.maximum(1 - SK(s / .08), .8 * on) * np.ones_like(t))
    def small(self):   # the little straps that move the brows, nose and lips
        c = (-.0272, 1.4582); st = self.strap; J = [st((-.0508, 1.4945), c, .0062, .0052, .0024, .0026, bow=(-.0012, 0)) for _ in range(0)]
        J += [st((-.0440, 1.4915), (-.0185, 1.4672), .0042, .0040, .0022, .0018), st((-.0300, 1.4990), (-.0150, 1.4685), .0125, .0075, .0030, .0019), st((-.0098, 1.5165), (-.0138, 1.4745), .0038, .0055, .0018, .0016, bow=(-.0008, 0)),
              st((-.0185, 1.4830), (-.0008, 1.4985), .0070, .0115, .0014, .0012, td=.25), st((-.0026, 1.5140), (-.0046, 1.5400), .0046, .0088, .0014, .0010, tp=.25, td=0), st((-.0100, 1.5375), (-.0320, 1.5420), .0050, .0036, .0050, .0014, tip=.4),
              st((-.0570, 1.4640), (-.0280, 1.4580), .0100, .0048, .0024, .0011, tp=0, root=0, tip=.12), st((-.0330, 1.4335), (-.0280, 1.4570), .0220, .0055, .0020, .0021), st((-.0225, 1.4345), (-.0110, 1.4500), .0150, .0110, .0034, .0018), st((-.0055, 1.4450), (-.0064, 1.4335), .0070, .0100, .0022, .0030, tp=.05, td=0)]
        return self.join(J)
    def zygomaticus(self): return self.strap((-.0512, 1.4945), (-.0270, 1.4584), .0072, .0055, .0022, .0030, bow=(-.0010, 0), n=20)
    def join(self, L):
        o = np.cumsum([0] + [len(a['p']) for a in L[:-1]]); g = {k: np.concatenate([a[k] for a in L]) for k in ('p', 'along', 'ten')}; g['f'] = np.vstack([a['f'] + i for a, i in zip(L, o)]); g['lab'] = np.vstack([a['lab'] + [j * .013, 0] for j, a in enumerate(L)]); return g
    def platysma(self):   # a thin sheet under the skin of the neck, from the jaw over the collarbone
        n, m = 58, 32; t = np.linspace(0, 1, m); A = lambda *q: np.stack([np.interp(t, [0, .5, 1], [p[i] for p in q]) for i in range(3)], 1)
        G = np.stack([A((-.0075, 1.4270, .1660), (-.0420, 1.4460, .1400), (-.0560, 1.4640, .1020)), A((-.0080, 1.4150, .1450), (-.0420, 1.4200, .1150), (-.0560, 1.4300, .0750)), A((-.0110, 1.3850, .1180), (-.0480, 1.3850, .0900), (-.0620, 1.3950, .0450)), A((-.0220, 1.3350, .1150), (-.0580, 1.3400, .0900), (-.0820, 1.3500, .0450)), A((-.0420, 1.2850, .1350), (-.0820, 1.2920, .1150), (-.1160, 1.3000, .0850))])
        M = spline(G, n); P, N = np.zeros_like(M), np.zeros_like(M)
        for i in np.ndindex(M.shape[:2]): q, w, _, _ = self.S.find_nearest(Vector(M[i])); P[i] = q; N[i] = w
        for a in range(3): P[..., a] = blur(P[..., a], 1.5, 1.2); N[..., a] = blur(N[..., a], 2, 2)
        N /= np.linalg.norm(N, axis=2)[..., None]; c = np.array([0, 0, .06]); r = P - c; r[..., 1] = 0; N *= np.where((N * r).sum(-1) >= 0, 1, -1)[..., None]; s = np.linspace(0, 1, n)[:, None]; e = 1 - .07 * np.sin(t * 40) ** 2; pr = np.sqrt(np.clip(1 - (2 * t - 1) ** 10, 0, 1)); th = .0003 + .0008 * pr * SK(s / .06) * SK((e - s) / .1)
        lie = np.array([[self.U.ray_cast(Vector(P[i, j] + N[i, j] * .003), Vector(-N[i, j]), .03)[3] or .03 for j in range(m)] for i in range(n)]) - .003; pad = np.pad(lie, 2, mode='edge'); lie = np.min([pad[a:a + n, b:b + m] for a in range(5) for b in range(5)], axis=0)   # how deep the nearest muscle lies, here and just around
        rear = SK((t - .55) / .45) * (1 - SK((.10 - s) / .10)) + 0 * s; deep = np.minimum(.0016, blur(lie, 1.5, 1.5) - th - .0006)
        O = P - N * np.maximum(deep, -.0008)[..., None]; return dict(slab(O, O - N * th[..., None], np.maximum(1 - SK(s / .05), SK((s - e + .13) / .13))), rear=rear.ravel())
