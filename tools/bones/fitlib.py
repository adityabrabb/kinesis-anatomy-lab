# Shared helpers: read BodyParts3D OBJ files and the app's exported meshes, and register one onto the other.
import json, os, re
import numpy as np
def read_obj(path):
    V, F, name = [], [], ''
    for l in open(path, encoding='utf8', errors='replace'):
        if l.startswith('v '): V.append([float(x) for x in l.split()[1:4]])
        elif l.startswith('f '):
            i = [int(t.split('/')[0]) - 1 for t in l.split()[1:]]
            F += [[i[0], i[k], i[k + 1]] for k in range(1, len(i) - 1)]
        elif l.startswith('# English name'): name = l.split(':', 1)[1].strip()
    v = np.array(V, float)
    return name, np.c_[v[:, 0], v[:, 2], -v[:, 1]] * 1e-3, np.array(F, int)   # mm, z up, front = -y  ->  m, y up, front = +z
def load_app(d):   # first mesh of each structure is its bone; discs and rib cartilage follow and are left out
    raw = open(d + '/app.bin', 'rb').read(); out = {}
    for s in json.load(open(d + '/app.json')):
        out[s['id']] = (np.frombuffer(raw, '<f4', s['np'] * 3, s['p']).reshape(-1, 3).astype(float), np.frombuffer(raw, '<u4', s['nt'] * 3, s['i']).reshape(-1, 3).astype(int), s['tags'])
        v, f, t = out[s['id']]; n = t[0][2] if s['id'] != 'skin' and len(t) > 1 else len(v); m = t[1][3] if n < len(v) else len(f); k0 = t[0][3] if n < len(v) else len(f)
        out[s['id']] = (v[:n], f[:k0], t)
    return out
def rib_path(v, c, n=24, floating=None):   # centre line of a rib from spine to front, as n points evenly spaced along it; c = chest centre
    a = np.unwrap(np.sort(np.arctan2(v[:, 0] - c[0], -(v[:, 2] - c[2])))); th = np.arctan2(v[:, 0] - c[0], -(v[:, 2] - c[2])); th = np.where(th > 0.9, th - 2 * np.pi, th)
    if floating if floating is not None else (v[:, 0].min() < -.02 and np.ptp(v[:, 0]) < .13 and np.linalg.norm(np.ptp(v, 0)) < .145):   # floating ribs: short and nearly straight, so measure along their length
        w = np.linalg.eigh(np.cov(v.T))[1][:, 2]; th = (v - v.mean(0)) @ (w * -np.sign(w[0]))
    e = np.linspace(np.quantile(th, .0008), np.quantile(th, .9992), 34); P = np.array([v[np.abs(th - m) < (e[1] - e[0]) * .8].mean(0) for m in e if (np.abs(th - m) < (e[1] - e[0]) * .8).sum() > 2])
    P[1:-1] = (P[:-2] + 2 * P[1:-1] + P[2:]) / 4; L = np.r_[0, np.cumsum(np.linalg.norm(np.diff(P, axis=0), axis=1))]
    return np.c_[tuple(np.interp(np.linspace(0, L[-1], n), L, P[:, i]) for i in range(3))]
def bend(v, p, q):   # carry points along path p over to path q, keeping each cross-section's shape
    i, _ = nearest(v, p); a = np.clip(i, 1, len(p) - 2); out = np.zeros_like(v); w = np.zeros(len(v))
    T = lambda P, j: (P[np.clip(j + 1, 0, len(P) - 1)] - P[np.clip(j - 1, 0, len(P) - 1)]); step = np.linalg.norm(p[1] - p[0])
    for o in (-2, -1, 0, 1, 2):
        j = np.clip(a + o, 0, len(p) - 1); tp, tq = [x / np.linalg.norm(x, axis=1)[:, None] for x in (T(p, j), T(q, j))]
        d = v - p[j]; c = (tp * tq).sum(1)[:, None]; x = np.cross(tp, tq); r = d + np.cross(x, d) + np.cross(x, np.cross(x, d)) / (1 + c)   # swing tangent to tangent
        g = np.exp(-((v - p[j]) ** 2).sum(1) / (2 * (1.2 * step) ** 2)) + 1e-9; out += g[:, None] * (q[j] + r); w += g
    return out / w[:, None]
def merge(parts):
    V, F, n = [], [], 0
    for v, f in parts: V.append(v); F.append(f + n); n += len(v)
    return np.vstack(V), np.vstack(F)
def sample(v, f, n, seed=1):   # points spread evenly by area
    r = np.random.default_rng(seed); a, b, c = v[f[:, 0]], v[f[:, 1]], v[f[:, 2]]
    w = np.linalg.norm(np.cross(b - a, c - a), axis=1); i = r.choice(len(f), n, p=w / w.sum())
    s, t = np.sqrt(r.random(n))[:, None], r.random(n)[:, None]
    return a[i] * (1 - s) + b[i] * s * (1 - t) + c[i] * s * t
def nearest(A, B):   # for each A the index of and distance to the closest B
    d = (A * A).sum(1)[:, None] + (B * B).sum(1)[None] - 2 * A @ B.T; i = d.argmin(1)
    return i, np.sqrt(np.maximum(d[np.arange(len(A)), i], 0))
def similarity(X, Y):
    mx, my = X.mean(0), Y.mean(0); U, D, Vt = np.linalg.svd((Y - my).T @ (X - mx) / len(X)); E = np.eye(3); E[2, 2] = np.sign(np.linalg.det(U @ Vt))
    R = U @ E @ Vt; s = np.trace(np.diag(D) @ E) / ((X - mx) ** 2).sum(1).mean(); return s * R, my - s * R @ mx
def affine(X, Y, lo, hi):   # least-squares affine whose stretch stays between lo and hi times the mean
    mx, my = X.mean(0), Y.mean(0); A = np.linalg.lstsq(X - mx, Y - my, rcond=None)[0].T
    U, D, Vt = np.linalg.svd(A); g = np.exp(np.log(np.maximum(D, 1e-6)).mean()); A = U @ np.diag(np.clip(D, lo * g, hi * g)) @ Vt
    return A, my - A @ mx
def pairs(X, Y, trim):
    i, d = nearest(X, Y); j, e = nearest(Y, X); k, m = d <= np.quantile(d, trim), e <= np.quantile(e, trim)
    return np.vstack([np.arange(len(X))[k][:, None] * [1, 0] + np.c_[np.zeros(k.sum(), int), i[k]], np.c_[j[m], np.arange(len(Y))[m]]])
def register(X, Y, A, t, lo=0.85, hi=1.18, trim=0.85, sim=25, aff=25):
    for it in range(sim + aff):
        P = pairs(X @ A.T + t, Y, trim); a, b = X[P[:, 0]], Y[P[:, 1]]
        A, t = similarity(a, b) if it < sim else affine(a, b, lo, hi)
    Z = X @ A.T + t; return A, t, (np.sqrt((nearest(Z, Y)[1] ** 2).mean()) + np.sqrt((nearest(Y, Z)[1] ** 2).mean())) / 2
