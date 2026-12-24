# Scanned muscles for the rig: blender -b -P soft.py -- <scan root: obj, obj2> <fit dir> <export of the rig: bone,muscle anat> <out js> [only these keys, comma separated]
# Right side and midline only; the app mirrors them. Each part is carried onto the app's bones (carry.py), simplified, given a fibre
# direction, a tendon tint and its share of growth when the muscle bulges, and tied to what moves it: nearby bones where it is
# attached, and in between a path (wire) of points that ride on the joints.
import sys, os, json, time; sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np, bpy, bmesh
from fitlib import *
from carry import *
from made import Made
from face import Face
from softpack import Pack
root, fitd, rigd, out = sys.argv[sys.argv.index('--') + 1:][:4]; only = (sys.argv[sys.argv.index('--') + 1:] + [''])[4] if len(sys.argv[sys.argv.index('--') + 1:]) > 4 else ''; T0 = time.time()
CP = r'(scaph|lunate|triq|pisi|trap|capi|hama)'; TA = r'(calc|navi|cub|cun)'; RB = r'(rib|cart|sternum)'
# key: [(scan file, from, to, options)]. from / to: the bones a part is attached to. Options:
#   w  which of the muscle's own paths (01-kb.js slips) move this part; or g, a path of its own: frame, frame:share of the length, frame@height
#   root  all paths start together, where the muscle is fixed to this bone
#   strands  a path through every few centimetres of a broad flat muscle, worked out from its own shape (2: it also starts from the midline of the back; 3: it starts at its front edge)
#   wall  moves with the wall of the trunk, level by level (2: only its part against the trunk)
#   top  lies over the other muscles of the trunk and slides on them
#   b  fleshy attachment all along the bone; r  rides on nearby bones only, no path; n  detail (1 = normal)
#   end  (bones, height): the part is cut off at this height and its last stretch runs into those bones
#   tp, td  tendon at the start and the end, as shares of the length, for parts whose own shape does not show it; ten  all tendon
P = {
 'deltoid': [(1468, 'clav', 'hum', dict(w=[0, 1], sheet=(.05, -.035, -.14), strands=1, step=.05, ease=.02)), (1467, 'scap', 'hum', dict(w=[1, 2, 3, 4], sheet=(.05, -.035, -.14), strands=1, step=.05)), (1513, 'scap', 'hum', dict(w=[5, 6], sheet=(.05, -.035, -.14), strands=1, step=.05))],
 'biceps': [(1478, 'scap', 'rad', dict(w=[0])), (1512, 'scap', 'rad', dict(w=[1]))],
 'triceps': [(1479, 'scap', 'ulna', dict(w=[0])), (1477, 'hum', 'ulna', dict(w=[1], b=1)), (1480, 'hum', 'ulna', dict(w=[2], b=1))],
 'brachialis': [(1486, 'hum', 'ulna', dict(b=1))], 'brachioradialis': [(1487, 'hum', 'rad', {})],
 'wristFlexors': [(1496, 'hum', 'mc|trap', dict(w=[0])), (1473, 'hum|ulna', 'pisi|hama|mc5', dict(w=[1])), (1518, 'ulna', 'pisi|hama|mc5', dict(w=[1], b=1))],
 'wristExtensors': [(1490, 'hum', 'mc2', dict(w=[0])), (1489, 'hum', 'mc3', dict(w=[1])), (1472, 'hum|ulna', 'mc5', dict(w=[2])), (1517, 'ulna', 'mc5', dict(w=[2]))],
 'supraspinatus': [(1506, 'scap', 'hum', dict(b=1))], 'infraspinatus': [(1500, 'scap', 'hum', dict(b=1, sheet=(0, 0)))], 'teresMinor': [(1508, 'scap', 'hum', {})], 'teresMajor': [(1507, 'scap', 'hum', {})],
 'subscapularis': [(1504, 'scap', 'hum', dict(b=1))], 'coracobrachialis': [(1488, 'scap', 'hum', {})], 'anconeus': [(1485, 'hum', 'ulna', {})],
 'pronatorTeres': [(1474, 'hum', 'rad', {}), (1516, 'ulna', 'rad', dict(g='elb:0 rad:1'))], 'palmarisLongus': [(1502, 'hum', 'zz', dict(tp=.04, td=.6))],
 'fingerFlexors': [(1475, 'hum|ulna|rad', 'ph[2-5]', dict(root='hum')), (1499, 'hum|ulna|rad', 'ph[2-5]', dict(root='hum'))], 'fingerExtensors': [(1492, 'hum', 'ph[2-5]', dict(root='hum')), (1491, 'hum', 'ph5', dict(w=[3], root='hum'))],
 'thumbExtensors': [(1484, 'ulna|rad', 'mc1|trapezium', dict(w=[0])), (1494, 'rad', 'ph1p', dict(w=[1]))],
 'thenar': [(1483, CP, 'ph1p', dict(w=[0])), (1469, CP, 'ph1p', dict(w=[1])), (1514, CP, 'ph1p', dict(w=[1])), (1501, CP, 'mc1', dict(w=[2]))],
 'adductorPollicis': [(1481, 'capi|mc[23]', 'ph1p', {}), (1515, 'mc3', 'ph1p', {})],
 'hypothenar': [(1466, 'pisi', 'ph5p', dict(w=[0])), (1470, 'hama', 'ph5p', dict(w=[1])), (1482, 'hama', 'mc5', dict(w=[2]))], 'dorsalInterossei': [(1509, 'mc', 'ph.p', {})],
 'pecMajor': [(1447, 'clav', 'hum', dict(w=[0, 1], sheet=(0, -.05), strands=1, top=1, n=2.2, ease=.012)), (1464, RB, 'hum', dict(w=[2, 3, 4, 5, 6, 7], strands=1, top=1, n=1.1, sheet=(0, -.05), only='sternum|rib|cart|hum|clav', ease=.015)), (1446, RB, 'hum', dict(w=[8], top=1, sheet=(0, -.05)))],
 'trapezius': [('nuchae', r'vert\.C|skull', 'zz', dict(r=1)), (1521, 'skull|vert', 'clav|scap', dict(w=[0, 1], fa='skull', mid=.5, sheet=(.06, .02), strands=2, only='skull|vert|clav|scap', ease=.02)), (1554, 'vert', 'scap', dict(w=[2, 3, 4, 5], strands=2, sheet=(0, 0), top=1)), (1520, 'vert', 'scap', dict(w=[6, 7, 8, 9], strands=2, sheet=(0, 0), top=1))],
 'extOblique': [(1452, 'rib', 'hipBone', dict(n=1.3, apo=1, sheet=(0, 0), att=.15, wall=1))],
 'latissimus': [('latissimus', 'vert|sacrum|hipBone', 'hum', dict(b=1, sheet=(0, 0)))], 'rectusAbdominis': [('rectus', 'hipBone', RB, dict(w=[0, 1, 2, 3], chain=1))],
 'internalOblique': [('flank0', 'hipBone', 'rib', dict(b=1, wall=1))], 'transversusAbdominis': [('flank1', 'hipBone', 'rib', dict(like='internalOblique', b=1, wall=1))], 'platysma': [('platysma', 'mandible', 'clav|' + RB, dict(g='head C4 C6 thorax thorax', strands=1, sheet=(0, 0), b=1, even=1, over=(1595, 1521, 1447, 1464, 1468, 1596, 1586, 1592, 1593, 1594, 1532, 1545, 1538)))],
 'frontalis': [('frontalis', 'skull', 'zz', dict(r=1))], 'occipitalis': [('occipitalis', 'skull', 'zz', dict(r=1))], 'temporalis': [('temporalis', 'skull|mandible', 'zz', dict(r=1))], 'masseter': [('masseter', 'skull|mandible', 'zz', dict(r=1))],
 'orbicularisOculi': [('oculi', 'skull', 'zz', dict(r=1))], 'orbicularisOris': [('oris', 'skull|mandible', 'zz', dict(r=1))], 'zygomaticusMajor': [('zygomaticus', 'skull|mandible', 'zz', dict(r=1))], 'buccinator': [('buccinator', 'skull|mandible', 'zz', dict(r=1))], 'faceSmall': [('small', 'skull|mandible', 'zz', dict(r=1))],
 'erector': [(i, r'(sacrum|hipBone|vert|rib)', 'zz', dict(r=1, n=.7, wall=1)) for i in (1526, 1527, 1528, 1534, 1535, 1544)] + [(1533, r'(vert|skull)', 'zz', dict(r=1, n=.7))],
 'serratusAnterior': [(1459, 'rib', 'scap', dict(n=1.2, sheet=(0, 0), strands=3, att=.3))], 'rhomboids': [(1537, 'vert', 'scap', dict(w=[0], sheet=(0, 0))), (1536, 'vert', 'scap', dict(w=[1, 2, 3], strands=1, sheet=(0, 0)))],
 'scm': [(1595, 'sternum|clav', 'skull', dict(n=1.3, fl=1, tp=.10, only='sternum|clav|skull|vert', ease=.02))], 'splenius': [(1545, 'vert', 'skull', {}), (1546, r'vert', 'zz', dict(r=1))],
 'scaleneAnterior': [(1592, 'vert', 'rib', {})], 'scaleneMiddle': [(1593, 'vert', 'rib', {})], 'scalenePosterior': [(1594, 'vert', 'rib', {})], 'levatorScapulae': [(1532, 'vert', 'scap', {})],
 'semispinalisCapitis': [(1538, 'vert', 'skull', {})], 'sternohyoid': [(1596, 'sternum|clav', 'zz', dict(fl=1, only='sternum|vert|mandible|skull|clav'))], 'omohyoid': [(1586, 'scap', 'zz', dict(chain=1, fl=1, only='scap|vert|mandible|skull'))], 'digastric': [(1579, 'skull', 'zz', dict(near=1)), (1556, 'zz', 'mandible', dict(near=1)), (1581, 'zz', 'zz', dict(near=1, ten=1))],
 'mylohyoid': [(1583, 'mandible', 'zz', {})],
 'gluteusMax': [(1418, 'hipBone|sacrum|coccyx', 'femur', dict(sheet=(0, .02), strands=1))], 'gluteusMed': [(1419, 'hipBone', 'femur', dict(b=1, sheet=(0, 0), strands=1))], 'iliopsoas': [(1431, 'vert', 'femur', dict(w=[0])), (1422, 'hipBone', 'femur', dict(w=[1], b=1))],
 'rectusFemoris': [(1433, 'hipBone', 'patella', {}), ('kneeligament', 'patella|tibia', 'zz', dict(r=1))], 'vastusLat': [(1442, 'femur', 'patella', dict(b=1))], 'vastusMed': [(1443, 'femur', 'patella', dict(b=1))], 'vastusInt': [(1441, 'femur', 'patella', dict(b=1))],
 'sartorius': [(1434, 'hipBone', 'tibia', {})], 'adductorLongus': [(1402, 'hipBone', 'femur', {})], 'adductorMagnus': [(1403, 'hipBone', 'femur', {}), (1404, 'hipBone', 'femur', dict(w=[0]))],
 'bicepsFemoris': [(1395, 'hipBone', 'fibula|tibia', dict(w=[0])), (1444, 'femur', 'fibula|tibia', dict(w=[1]))], 'semitendinosus': [(1436, 'hipBone', 'tibia', {})], 'semimembranosus': [(1435, 'hipBone', 'tibia', {})],
 'gastrocnemius': [(1397, 'femur', 'zz', dict(g='fem tib@.44 tib@.35 tib')), (1394, 'femur', 'zz', dict(g='fem tib@.44 tib@.35 tib')), (1405, 'zz', 'calc', dict(g='tib tib@.14 foot2@.06 foot2', ten=1))], 'soleus': [(1437, 'tibia|fibula', 'calc', dict(b=1))],
 'tibialisAnterior': [(1439, 'tibia', 'cunMed|mt1', dict(b=1))], 'fibularisLongus': [(1410, 'fibula|tibia', 'cunMed|mt1', dict(b=1))],
 'gluteusMin': [(1420, 'hipBone', 'femur', dict(g='pelvis:0 fem:1', b=1, n=.6))], 'piriformis': [(1428, 'sacrum', 'femur', dict(g='pelvis:0 fem:1'))],
 'deepRotators': [(1426, 'hipBone', 'femur', dict(g='pelvis:0 pelvis:.6 fem:1', b=1)), (1417, 'hipBone', 'femur', dict(g='pelvis:0 fem:1')), (1416, 'hipBone', 'femur', dict(g='pelvis:0 fem:1')), (1425, 'hipBone', 'femur', dict(g='pelvis:0 fem:1', b=1)), (1432, 'hipBone', 'femur', dict(g='pelvis:0 fem:1'))],
 'tensorFasciaeLatae': [(1438, 'hipBone', 'zz', dict(g='pelvis fem')), (1423, 'zz', 'tibia', dict(g='pelvis fem@.8 fem@.56 tib', ten=1, end=('tibia', .446)))],
 'pectineus': [(1427, 'hipBone', 'femur', dict(g='pelvis:0 fem:1'))], 'gracilis': [(1421, 'hipBone', 'tibia', dict(g='pelvis fem@.72 fem@.56 tib@.452 tib'))], 'adductorBrevis': [(1401, 'hipBone', 'femur', dict(g='pelvis:0 fem:1'))],
 'popliteus': [(1430, 'femur', 'tibia', dict(g='fem:0 tib:.4 tib:1'))], 'plantaris': [(1429, 'femur', 'calc', dict(g='fem tib@.417 tib@.242 tib@.109 foot2'))], 'tibialisPosterior': [(1440, 'tibia|fibula', TA + '|mt', dict(g='tib tib@.242 tib@.089 foot2@.044 foot2', b=1))],
 'toeFlexors': [(1414, 'tibia', 'toe', dict(g='tib tib@.242 tib@.089 foot2@.044 foot2', b=1)), (1415, 'fibula', 'toe', dict(g='tib tib@.242 tib@.089 foot2@.044 foot2', b=1))],
 'toeExtensors': [(1406, 'tibia|fibula', 'toe', dict(g='tib tib@.242 tib@.094 foot2@.0605 foot2', b=1)), (1408, 'fibula', 'toe1', dict(g='tib tib@.242 tib@.094 foot2@.0605 foot2', b=1)), (1411, 'fibula', 'mt5', dict(g='tib tib@.099 foot2'))],
 'fibularisBrevis': [(1409, 'fibula', 'mt5', dict(g='tib tib@.191 tib@.0735 foot2@.039 foot2', b=1))],
 'footSole': [(i, TA + '|mt|toe', 'zz', dict(r=1)) for i in (1400, 1413, 1390, 1412, 1393, 1396, 1398, 1445, 1391, 1399, 1383, 1385, 1387, 1389, 1384, 1386, 1388, 1407)],
 'deepFingerFlexors': [(1497, 'ulna', 'ph[2-5]', dict(like='fingerFlexors', b=1)), (1498, 'rad', 'ph1', dict(g='rad rad@.969 rad@.91 hand@.862 tmcp@.835 tip', b=1))],
 'pronatorQuadratus': [(1503, 'ulna', 'rad', dict(g='elb:0 rad:1'))], 'supinator': [(1505, 'hum|ulna', 'rad', dict(g='elb:0 rad:1'))],
 'extensorPollicisLongus': [(1495, 'ulna', 'ph1', dict(g='elb rad@.937 hand@.868 tmcp@.835 tip')), (1493, 'ulna', 'ph2', dict(g='elb rad@.937 hand@.872 hand@.845 mcp0@.805 pip0'))],
 'lumbricals': [(1510, 'mc|ph', 'zz', dict(r=1)), (1511, 'mc|ph', 'zz', dict(r=1))],
 'pectoralisMinor': [(1456, 'rib', 'scap', dict(g='thorax:0 scap:1'))], 'subclavius': [(1460, 'cart1|rib1|clav', 'zz', dict(r=1, only='cart1|rib1|clav', ease=.02))],
 'intercostals': [(1451, RB, 'zz', dict(r=1, n=.55, slant=1, sheet=(0, 0))), (1455, RB, 'zz', dict(r=1, n=.45, slant=-1, sheet=(0, 0)))],
 'serratusPosterior': [(1541, 'rib|vert', 'zz', dict(r=1, wall=1)), (1542, 'rib|vert', 'zz', dict(r=1))],
 'transversospinales': [(i, r'(vert|rib|sacrum|skull)', 'zz', dict(r=1, n=.6)) for i in (1540, 1539, 1525, 1524, 1522, 1462, 1463)],
 'suboccipitals': [(i, r'(vert.C[12]|skull)', 'zz', dict(r=1)) for i in (1584, 1585, 1589, 1590)], 'longusCapitis': [(i, r'(vert.C|skull)', 'zz', dict(r=1)) for i in (1582, 1588, 1591)],
 'sternothyroid': [(1597, 'sternum|vert.C[4-7]', 'zz', dict(r=1)), (1599, 'vert.C[3-5]', 'zz', dict(r=1))], 'stylohyoid': [(1598, 'skull|vert.C3', 'zz', dict(r=1)), (1580, 'mandible|vert.C3', 'zz', dict(r=1))],
 'diaphragm': [(3131, RB + '|vert', 'zz', dict(r=1, dome=1, both=1, n=.6))],
 # not muscles: cartilage of the nose, the hyoid bone, the voice box and the windpipe, the eyebrows
 'noseCartilage': [(2554, 'skull', 'zz', dict(r=1, n=1.6)), (2558, 'skull', 'zz', dict(r=1, n=1.6)), (2557, 'skull', 'zz', dict(r=1, both=1))],
 'hyoid': [(2772, r'(vert\.C[345]|mandible)', 'zz', dict(r=1, both=1, n=3))], 'larynx': [(2808, r'vert\.C[4567]', 'zz', dict(r=1, both=1, n=2)), (2769, r'vert\.C[4567]', 'zz', dict(r=1, both=1, n=2)), (2541, r'vert\.(C[567]|T[1-6])', 'zz', dict(r=1, both=1, n=1.3)), (2539, r'vert\.T[3-6]', 'zz', dict(r=1, both=1)), (2450, r'vert\.T[3-6]', 'zz', dict(r=1, both=1))],
 'eyebrow': [(2812, 'skull', 'zz', dict(r=1, both=1, n=16))],
 **{'costalCartilage%d' % i: [(j, 'sternum|rib', 'zz', dict(r=1, n=2.2, **{'as': 'cart%d.R' % i}))] for i, j in zip(range(1, 8), range(3333, 3347, 2))}, **{'costalCartilage%d' % i: [('cartilage%d' % i, 'rib', 'zz', dict(r=1))] for i in (8, 9, 10)},
}
from mathutils import Vector
from mathutils.kdtree import KDTree
SK = lambda x: np.clip(x, 0, 1) ** 2 * (3 - 2 * np.clip(x, 0, 1))
def edges(f): return np.unique(np.sort(np.vstack([f[:, [0, 1]], f[:, [1, 2]], f[:, [2, 0]]]), axis=1), axis=0)
def smooth(x, E, it, w=.5):
    d = np.bincount(E.ravel(), minlength=len(x)).astype(float); d[d == 0] = 1; y = (x if x.ndim > 1 else x[:, None]).astype(float)
    for _ in range(it):
        s = np.stack([np.bincount(E[:, 0], y[E[:, 1], c], len(y)) + np.bincount(E[:, 1], y[E[:, 0], c], len(y)) for c in range(y.shape[1])], 1); y = y + w * (s / d[:, None] - y)
    return y if x.ndim > 1 else y[:, 0]
def pieces(f, n):
    p = np.arange(n)
    while True:
        q = p.copy(); np.minimum.at(q, f.ravel(), np.repeat(p[f].min(1), 3)); q = q[q]
        if (q == p).all(): return p
        p = q
def thicken(v, f, least=.0012):   # thin torn edges: hold the two faces apart, or simplifying lets them cross
    N = vnorm(v, f); T = BVHTree.FromPolygons(v.tolist(), f.tolist()); push = np.zeros(len(v))
    for i in range(len(v)):
        d = T.ray_cast(Vector(v[i] - N[i] * 2e-5), Vector(-N[i]), least)[3]
        if d is not None: push[i] = (least - d) / 2
    return v + N * smooth(push, edges(f), 2)[:, None]
def ease(s, p, f, ar, hold, L):   # let the move from the scan's pose change gradually, over about L metres; the attachments (hold) stay exactly on their bones
    K, _ = stiff(s, f); w = ar * (1 + 60 * hold); K = K * L * L; K[np.arange(len(s)), np.arange(len(s))] += w + 1e-12; return s + dense(K, w[:, None] * (p - s))
def front(p):   # the foremost edge of a muscle that wraps round the chest, level by level
    a = np.arctan2(-p[:, 0], p[:, 2]); z = np.minimum((p[:, 1] - p[:, 1].min()) / np.ptp(p[:, 1]) * 9, 8).astype(int); return a < np.array([np.quantile(a[z == k], .08) if (z == k).any() else -9 for k in range(9)])[z]
def level(v, f, y):   # the part of a closed shape above a height, closed again
    bm = bmesh.new(); vs = [bm.verts.new(x) for x in v * 100]; [bm.faces.new([vs[i] for i in t]) for t in f if len(set(t)) == 3]
    bmesh.ops.bisect_plane(bm, geom=bm.verts[:] + bm.edges[:] + bm.faces[:], plane_co=(0, y * 100, 0), plane_no=(0, 1, 0), clear_inner=True); bmesh.ops.holes_fill(bm, edges=[e for e in bm.edges if e.is_boundary]); bmesh.ops.triangulate(bm, faces=bm.faces[:])
    bm.verts.index_update(); V = np.array([x.co[:] for x in bm.verts]) / 100; F = np.array([[x.index for x in q.verts] for q in bm.faces]); bm.free(); return V, F
def into(p, w, ks):   # draw points, as far as w says, to just under the surface of the nearest of these bones
    bonedist(p); T = [_near[k][2] for k in ks]; p = p.copy()
    for j in np.where(w > .01)[0]:
        q, _, _, d = min((t.find_nearest(Vector(p[j])) for t in T), key=lambda h: h[3]); q = np.array(q); p[j] += w[j] * (q - (p[j] - q) / (d + 1e-9) * .0009 - p[j])
    return p
def compact(v, f): k, g = np.unique(f, return_inverse=True); return v[k], g.reshape(-1, 3), k
def tri(v, f): n = np.cross(v[f[:, 1]] - v[f[:, 0]], v[f[:, 2]] - v[f[:, 0]]); a = np.linalg.norm(n, axis=1); return n / (a[:, None] + 1e-15), a / 2
def vnorm(v, f): n, a = tri(v, f); m = np.zeros_like(v); [np.add.at(m, f[:, i], n * a[:, None]) for i in range(3)]; return m / (np.linalg.norm(m, axis=1)[:, None] + 1e-15)
def decimate(v, f, n):
    if len(f) <= n: return v, f
    me = bpy.data.meshes.new('m'); me.from_pydata((v * 100).tolist(), [], f.tolist()); ob = bpy.data.objects.new('m', me); bpy.context.scene.collection.objects.link(ob)
    m = ob.modifiers.new('d', 'DECIMATE'); m.ratio = n / len(f); m.use_collapse_triangulate = True
    ev = ob.evaluated_get(bpy.context.evaluated_depsgraph_get()).to_mesh(); V = np.zeros(len(ev.vertices) * 3); ev.vertices.foreach_get('co', V); ev.calc_loop_triangles(); F = np.zeros(len(ev.loop_triangles) * 3, int); ev.loop_triangles.foreach_get('vertices', F); bpy.data.objects.remove(ob); return V.reshape(-1, 3) / 100, F.reshape(-1, 3)
def catmull(P, n=45):   # the same centripetal curve three.js draws, at n evenly spaced points
    P = np.array(P, float)
    if len(P) == 2: return P[0] + np.linspace(0, 1, n)[:, None] * (P[1] - P[0])
    Q = np.vstack([2 * P[0] - P[1], P, 2 * P[-1] - P[-2]]); out = []
    for i in range(1, len(Q) - 2):
        a, b, c, d = Q[i - 1:i + 3]; t = np.maximum([np.linalg.norm(y - x) ** .5 for x, y in ((a, b), (b, c), (c, d))], 1e-4); m1 = ((b - a) / t[0] - (c - a) / (t[0] + t[1]) + (c - b) / t[1]) * t[1]; m2 = ((c - b) / t[1] - (d - b) / (t[1] + t[2]) + (d - c) / t[2]) * t[1]
        u = np.linspace(0, 1, 40, endpoint=i == len(Q) - 3)[:, None]; out.append(b + m1 * u + (3 * (c - b) - 2 * m1 - m2) * u ** 2 + (2 * (b - c) + m1 + m2) * u ** 3)
    X = np.vstack(out); L = np.r_[0, np.cumsum(np.linalg.norm(np.diff(X, axis=0), axis=1))]; return np.c_[tuple(np.interp(np.linspace(0, L[-1], n), L, X[:, k]) for k in range(3))]
def project(x, C):   # closest place on each curve: share of the length (runs past 0 and 1 beyond the ends), distance
    a, b = C[:-1], C[1:]; d = b - a; u = np.clip(((x[:, None] - a[None]) * d[None]).sum(2) / (d * d).sum(1)[None], 0, 1); q = a[None] + u[..., None] * d[None]; e = np.linalg.norm(x[:, None] - q, axis=2); i = e.argmin(1); k = np.arange(len(x)); t = (i + u[k, i]) / len(a)
    L = np.linalg.norm(d, axis=1).sum(); t0 = ((x - C[0]) @ (C[1] - C[0])) / np.linalg.norm(C[1] - C[0]) / L; t1 = 1 + ((x - C[-1]) @ (C[-1] - C[-2])) / np.linalg.norm(C[-1] - C[-2]) / L
    return np.where(t <= 1e-6, np.minimum(t0, 0), np.where(t >= 1 - 1e-6, np.maximum(t1, 1), t)), e[k, i]
frame = lambda n: 'thorax' if re.fullmatch(r'T\d+', n) else n if re.fullmatch(r'(pelvis|head|[LC]\d)', n) else n[:-1]   # frame names as the app's anchors use them, without the side
C = Carry(root, fitd, rigd); app = {s['id']: s for s in json.load(open(rigd + '/app.json'))}; HY = None
_near = {}
def carried(i): _, v, f = scan(i); v, f = weld(v, f); v, f = decimate(v, f, 9000); v, f, _ = compact(v, f); return C(v)[0], f
M = Made(C, carried); face_ = []
def face(what):   # shapes cut from the scan's face, in the scan's own space
    if not face_: _, v, f = read_obj(root + '/obj/FJ2810.obj'); face_.append(Face(weld(v, f), merge([C.B[k][:2] for k in ('skull', 'mandible')]), merge([weld(*scan(j)[1:]) for j in (1595, 1521, 1596, 1586, 1468, 1447, 1464, 1579, 1556)] + [C.B[bonesof('clav')[0]][:2]])))
    return dict(getattr(face_[0], what)(), scan=1)
SHAPE = dict(nuchae=M.nuchae, cartilage8=lambda: M.cartilages(8), cartilage9=lambda: M.cartilages(9), cartilage10=lambda: M.cartilages(10), **{k: (lambda k=k: face(k)) for k in ('oculi', 'oris', 'frontalis', 'occipitalis', 'temporalis', 'masseter', 'buccinator', 'small', 'zygomaticus', 'platysma')}, latissimus=M.latissimus, rectus=M.rectus, flank0=lambda: M.flank(0), flank1=lambda: M.flank(1), kneeligament=M.kneeligament)
def bonedist(p):   # distances to the app's own bones, for shapes made in the app's space
    ks, D = [], []
    for k, b in C.B.items():
        if k not in _near: q = C.bone(k, b[0]); _near[k] = (q.min(0) - .09, q.max(0) + .09, BVHTree.FromPolygons(q.tolist(), b[1].tolist()))
        lo, hi, t = _near[k]
        if (p.max(0) > lo).all() and (p.min(0) < hi).all(): ks.append(k); D.append([t.find_nearest(x)[3] for x in p.tolist()])
    return ks, np.array(D).T
def bonesof(rx): return [k for k in C.B if re.match(rx, k)]
def scan(i):
    for d in ('obj2', 'obj'):
        p = f'{root}/{d}/FJ{i}.obj'
        if os.path.exists(p): return read_obj(p)
    raise SystemExit('no scan part %s' % i)
def dense(K, B): return np.linalg.solve(K, B)
def hats(v, f):   # gradient of each corner's hat function, per triangle
    n, a = tri(v, f); g = np.stack([np.cross(n, v[f[:, 2]] - v[f[:, 1]]), np.cross(n, v[f[:, 0]] - v[f[:, 2]]), np.cross(n, v[f[:, 1]] - v[f[:, 0]])], 1) / (2 * a[:, None, None] + 1e-15); return g, a, n
def stiff(v, f, D=None, eps=1.):   # matrix of the integral of (D.grad)^2 + eps |grad|^2
    g, a, n = hats(v, f); K = np.zeros((len(v), len(v))); M = eps * np.einsum('tic,tjc->tij', g, g)
    if D is not None: q = np.einsum('tic,tc->ti', g, D); M = M + q[:, :, None] * q[:, None, :]
    M *= a[:, None, None]; [np.add.at(K, (f[:, i], f[:, j]), M[:, i, j]) for i in range(3) for j in range(3)]; return K, g
def wires_for(key, o, v, t_only=None):   # first guess of the paths, as [(frame, xyz), ...]
    W = [w for w in app.get((o.get('like') or key) + '.R', {}).get('wires', [])]
    if 'g' in o or not W: return None
    W = [W[i] for i in o['w']] if 'w' in o else W; W = [[(frame(a), np.array(p)) for a, p in zip(w['on'], w['at'])] for w in W]
    if o.get('chain'): W = [sum([W[0]] + [w[1:] for w in W[1:]], [])]
    if o.get('near'): d = [project(v, catmull([p for _, p in w]))[1].mean() for w in W]; W = [W[int(np.argmin(d))]]
    if o.get('like') == 'fingerFlexors': W = [w + [(w[-1][0].replace('pip', 'dip'), w[-1][1] + [0, -.045, 0])] for w in W]
    return W
def snap(W, v, ar):   # pull every point of a path onto the middle of the tissue around it
    for it in range(4):
        T, D = zip(*[project(v, catmull([p for _, p in w])) for w in W]); T, D = np.array(T), np.array(D); own = (D + 1e-4).argmin(0); new = []
        for k, w in enumerate(W):
            cur = catmull([p for _, p in w]); L = np.linalg.norm(np.diff(cur, axis=0), axis=1).sum(); P = np.array([p for _, p in w]); m = own == k
            if m.sum() < 6: new.append(w); continue
            t, x, a = T[k][m], v[m], ar[m]; lo, hi = np.quantile(t, .004), np.quantile(t, .996); tk = np.r_[0, np.cumsum(np.linalg.norm(np.diff(P, axis=0), axis=1))]; tk = tk / tk[-1]; tk[0], tk[-1] = lo, hi; tk[1:-1] = np.clip(tk[1:-1], lo + .02, hi - .02); q = []
            for j, s in enumerate(tk):
                h = max(.006 / L, .02)
                while True:
                    g = np.exp(-((t - s) / h) ** 2) * a
                    if (g > a * .3).sum() >= 5 or h > .5: break
                    h *= 1.4
                c = (g[:, None] * x).sum(0) / g.sum(); u = cur[min(44, int(np.clip(s, 0, 1) * 44) + 1)] - cur[max(0, int(np.clip(s, 0, 1) * 44) - 1)]; u /= np.linalg.norm(u); base = np.array([np.interp(np.clip(s, 0, 1) * 44, np.arange(45), cur[:, i]) for i in range(3)]) + u * L * (s - np.clip(s, 0, 1)); d = c - base; q.append(base + d - u * (d @ u))
            new.append([(w[j][0], q[j]) for j in range(len(w))])
        W = new
    return W
LEVELS = ['pelvis', 'L5', 'L4', 'L3', 'L2', 'L1', 'thorax']; _rims = []
def storey(p):   # 0 to 6: how far up from the pelvis to the rib cage a place in the wall of the trunk lies, all the way round
    if not _rims:
        phi = lambda v: np.degrees(np.arctan2(-v[:, 0], v[:, 2])); g = np.arange(0, 181, 3.); hb, rb = M.bone('hipBone')[0], M.bone(r'(rib|cart|sternum)')[0]
        low = np.array([hb[np.abs(phi(hb) - a) < 4][:, 1].max() if 78 <= a <= 157 else np.nan for a in g]); low = np.interp(g, [0, 25, *g[np.isfinite(low)], 170, 180], [.912, .915, *low[np.isfinite(low)], 1.021, 1.021])
        up = np.array([rb[np.abs(phi(rb) - a) < 4][:, 1].min() if 12 <= a <= 150 else np.nan for a in g]); up = np.interp(g, [0, *g[np.isfinite(up)], 165, 180], [1.283, *up[np.isfinite(up)], 1.180, 1.187]); sm = lambda y: np.convolve(np.pad(y, 2, mode='edge'), [.1, .2, .4, .2, .1], 'valid'); _rims[:] = g, sm(low), sm(up), phi
    g, low, up, phi = _rims; a = phi(p); y0, y1 = np.interp(a, g, low), np.interp(a, g, up); return 6 * np.clip((p[:, 1] - y0) / np.maximum(y1 - y0, .03), 0, 1)
def rides(x, among=None, reach=.02):   # the joint frame a place in soft tissue moves with: that of the nearest bone; in the wall of the belly, away from all bones, a level of the spine
    d, k = min((_near[k][2].find_nearest(Vector(x))[3], k) for k in (among or _near) if k in _near)
    if among: return frame(C.B[k][4]) if d < reach else rides(x)
    return LEVELS[int(round(storey(np.array([x]))[0]))] if d > .025 and .96 < x[1] < 1.22 and abs(x[0]) < .16 else frame(C.B[k][4])
def shared(W):   # paths of a broad muscle: a place away from all bones is carried by the two ends of its path between them, not by the nearest bone alone
    out = []
    for w in W:
        P = np.array([x for _, x in w]); T = np.r_[0, np.cumsum(np.linalg.norm(np.diff(P, axis=0), axis=1))]; T /= T[-1]; new = [w[0]]
        for t, (fr, x) in zip(T[1:-1], w[1:-1]):
            s = .9 * SK((min(_near[k][2].find_nearest(Vector(x))[3] for k in _near) - .008) / .02); mix = [q for q in ((w[0][0], s * (1 - t)), (w[-1][0], s * t)) if q[0] != fr and q[1] > .02]
            new.append(((fr, *[z for q in mix for z in q]) if mix else fr, x))
        out.append(new + [w[-1]])
    return out
def strands(p, f, ar, comp, a, b, eye, places=0, step=.03, gap=.028):   # paths of a broad flat muscle, side by side: a: where it starts, b: where it ends, eye: a point inside the body, places: how many along each (0: by its length)
    m = np.where(comp == np.bincount(comp, ar).argmax())[0]; loc = np.full(len(p), -1); loc[m] = np.arange(len(m)); fl = loc[f[np.isin(f[:, 0], m)]]; q, a, b, w = p[m], a[m], b[m] & ~a[m], ar[m]
    if not (a.any() and b.any()) or len(m) > 4200: return None, None
    K, g = stiff(q, fl); big = np.abs(np.diag(K)).max(); H = K.copy(); H[np.arange(len(m)), np.arange(len(m))] += np.where(a | b, 1e3 * big, 0) + 1e-9; u = dense(H, 1e3 * big * b.astype(float))   # 0 at the start, 1 at the end
    G = np.einsum('tic,ti->tc', g, u[fl]); G /= np.linalg.norm(G, axis=1)[:, None] + 1e-12; n, at = tri(q, fl); out = np.where((vnorm(q, fl) * (q - eye(q))).sum(1) >= 0, 1, -1); n = n * np.sign(out[fl].sum(1))[:, None]; X = np.cross(n, G); r = np.zeros(len(m)); [np.add.at(r, fl[:, z], (g[:, z] * X).sum(1) * at) for z in range(3)]
    K[np.arange(len(m)), np.arange(len(m))] += 1e-7 * big; v = dense(K, r); o = np.argsort(v); share = np.empty(len(m)); share[o] = (np.cumsum(w[o]) - w[o] / 2) / w.sum(); wide = np.quantile(v, .97) - np.quantile(v, .03); k = int(np.clip(round(wide / gap), 2, 10)); W = []
    line = lambda i, N: (lambda band: np.array([(lambda c: (c[:, None] * q).sum(0) / c.sum())(band * np.exp(-((u - z) * N / .8) ** 2)) for z in np.linspace(0, 1, N)]))(np.exp(-((share - (i + .5) / k) * k / .6) ** 2) * w); size = lambda P: np.linalg.norm(np.diff(P, axis=0), axis=1).sum()
    N = places or int(np.clip(round(np.mean([size(line(i, 9)) for i in range(k)]) / step), 3, 7)); own = np.full(len(p), -1); own[m] = np.arange(len(m)); rest = np.where(own < 0)[0]
    if len(rest): T = KDTree(len(m)); [T.insert(x, i) for i, x in enumerate(q.tolist())]; T.balance(); own[rest] = [T.find(x)[1] for x in p[rest].tolist()]
    uq = np.c_[np.clip(u, 0, 1), np.clip(share * k - .5, 0, k - 1) / (k - 1)]; nn, T = vnorm(q, fl), BVHTree.FromPolygons(q.tolist(), fl.tolist())   # the two faces of the sheet move as one: a point shares its place with the one behind it
    hit = [T.ray_cast(Vector(x - z * 1e-4), Vector(-z), .025) for x, z in zip(q, nn)]; back = np.array([uq[fl[h[2]]].mean(0) if h[0] is not None else y for h, y in zip(hit, uq)]); uq = smooth((uq + back) / 2, edges(fl), 2)
    return [[('', x) for x in line(i, N)] for i in range(k)], uq[own]   # the paths; for every point its place along (0 to 1) and across them
pk, report = Pack(), []
AREA = {}
def build(key, i, frm, to, o):
    made = SHAPE[i]() if isinstance(i, str) else None
    if made: v, f = made['p'], made['f']
    else: _, v, f = scan(i); v, f = weld(v, f)
    if made: s, full, a, n = v, len(f), tri(v, f)[1].sum(), 0
    else:
     v, f, _ = compact(v, f); full = len(f); at_ = tri(v, f)[1]; a = at_.sum(); cc = pieces(f, len(v))[f[:, 0]]; share = np.bincount(cc, at_, len(v)); keep_ = share[cc] > 5e-4 * a
     v, f, _ = compact(v, f[keep_])   # crumbs left by the scan
     n = int(np.clip((190 + 62000 * a) * o.get('n', 1), 140, 7000)); v = v if o.get('ten') or len(v) < 60 else thicken(v, f); s, f = decimate(v, f, n); s, f, _ = compact(s, f)
    if np.einsum('ij,ij->i', s[f[:, 0]], np.cross(s[f[:, 1]], s[f[:, 2]])).sum() < 0: f = f[:, ::-1]
    A, B = bonesof(frm), bonesof(to); p, ks, D = (s, *bonedist(s)) if made and 'scan' not in made else C(s, only=o.get('only')); need = [k for k in A + B if k not in ks]
    if o.get('both'): keep = s[f].mean(1)[:, 0] < 1
    E = edges(f)
    folds = 0.
    if not made and 'as' not in o:
        n0, ta = tri(s, f); ar = np.zeros(len(s)); [np.add.at(ar, f[:, c], ta / 3) for c in range(3)]; ends = [ks.index(k) for k in A + B if k in ks]; hold = 1 - SK((D[:, ends].min(1) - .0015) / .003) if ends else np.zeros(len(s)); p = ease(s, p, f, ar, hold, o.get('ease', .006)); folds = 100 * ta[(n0 * tri(p, f)[0]).sum(1) < 0].sum() / ta.sum()
    if o.get('end'): p, f = level(p, f, o['end'][1]); s = p; ks, D = bonedist(p); E = edges(f); p = into(p, SK((o['end'][1] + .016 - p[:, 1]) / .016), bonesof(o['end'][0]))
    if not made and not o.get('r') and [k for k in A + B if k in ks]:   # thin ragged rims on a bone: let them run into it
        N = vnorm(p, f); T = BVHTree.FromPolygons(p.tolist(), f.tolist()); th = np.array([T.ray_cast(Vector(p[j] - N[j] * 2e-4), Vector(-N[j]))[3] or .05 for j in range(len(p))]); ends = [k for k in A + B if k in ks]; d = D[:, [ks.index(k) for k in ends]].min(1)
        p = into(p, smooth((1 - SK((th - .0013) / .0016)) * (1 - SK((d - .0008) / .0022)), E, 2), ends)
    if o.get('as'): p = C.bone(o['as'], s)   # moves exactly with one bone
    if o.get('apo'):   # its flat tendon runs on in front of the rectus: cut it at the outer border of that muscle, with the cut edge tucked behind
        y = p[:, 1]; m = (p[:, 2] > 0) & (y < 1.350); xe = M.edge(y); q = m & (p[:, 0] > xe - .012) & (p[:, 0] < xe + .009); by_ = np.arange(.88, 1.35, .01); zc = np.array([np.median(p[q & (np.abs(y - b) < .012), 2]) if (q & (np.abs(y - b) < .012)).sum() > 3 else np.nan for b in by_]); g_ = np.isfinite(zc); zc_ = zc
        cut = m & (p[:, 0] > xe + .008); p[:, 2] -= .0050 * SK((p[:, 0] - xe + .001) / .006) * m; yt = y[m & (np.abs(p[:, 0] - xe - .003) < .006)].max() - .004; yc = np.minimum(np.round(y / .005) * .005, yt); p[cut] = np.c_[M.edge(yc) + .008, yc, np.interp(yc, by_[g_], zc_[g_]) - .0065][cut]
        p, g_ = np.unique(np.round(p, 7), axis=0, return_inverse=True); f = g_.ravel()[f]; f = f[tri(p, f)[1] > 1e-9]; p, f, _ = compact(p, f); s = p; ks, D = bonedist(p); E = edges(f)
    if o.get('even'): p = s + smooth(p - s, E, 60)   # a wide thin sheet: carry it as one, not bone by bone
    if o.get('over'):   # a sheet over other muscles: lift it clear of them, and let its back edge lie down on them
        T = M.tree([carried(j) for j in o['over']] + [M.bone('clavicle')]); h = len(p) // 2; n0 = vnorm(p, f)[:h]; tk = np.linalg.norm(p[:h] - p[h:], axis=1); hit = [T.ray_cast(Vector(p[j] + n0[j] * .025), Vector(-n0[j]), .06) for j in range(h)]; lift = np.array([.025 - q[3] + tk[j] + .0007 if q[0] is not None else -.02 for j, q in enumerate(hit)]); e = E[(E < h).all(1)]
        lift = np.maximum(lift, -.013 * made['rear']); up = smooth(lift, e, 8)
        for _ in range(12): up = smooth(np.maximum(up, lift), e, 2)
        p = p + np.tile(up[:, None] * n0, (2, 1))
    N = vnorm(p, f); ta = tri(p, f)[1]; ar = np.zeros(len(p)); [np.add.at(ar, f[:, c], ta / 3) for c in range(3)]; comp = pieces(f, len(p))
    da = D[:, [ks.index(k) for k in A if k in ks]] if [k for k in A if k in ks] else np.full((len(p), 1), 9.); db = D[:, [ks.index(k) for k in B if k in ks]] if [k for k in B if k in ks] else np.full((len(p), 1), 9.)
    # paths
    W = uq = None
    if not o.get('r'):
        uq = made.get('uq') if made else None; W = [[(f_ or LEVELS[int(round(storey(np.array([x]))[0]))], x) for f_, x in w] for w in made['wires']] if made and 'wires' in made else None
        if o.get('strands'):
            dy, z0, x0 = (*o['sheet'], 0)[:3]; own_ = o['g'].split() if 'g' in o else []; W, uq = strands(p, f, ar, comp, *((p[:, 1] > np.quantile(p[:, 1], .95), p[:, 1] < np.quantile(p[:, 1], .05)) if own_ else (front(p) if o['strands'] == 3 else (da.min(1) < .003) | (p[:, 0] > -.006 if o['strands'] == 2 else False), db.min(1) < .003)), places=len(own_), step=o.get('step', .03), eye=lambda q: np.c_[np.full(len(q), x0), q[:, 1] - dy, np.full(len(q), z0)])
            W = [[(own_[j] if own_ else '', x) for j, (_, x) in enumerate(w)] for w in W] if W else None
        W = W or wires_for(key, o, p)
        if W is None:   # its own path: along the line from one attachment to the other
            tok = [re.match(r'([A-Za-z0-9]+)(?:([:@])([\d.]+))?$', x).groups() for x in o['g'].split()]; near = lambda d: ar * (d.min(1) < d.min() + .002)
            ca, cb = [(w[:, None] * p).sum(0) / w.sum() for w in (near(da), near(db))] if da.min() < 1 and db.min() < 1 else (p[p[:, 1].argmax()], p[p[:, 1].argmin()])
            ax = (cb - ca) / np.linalg.norm(cb - ca); x = p @ ax; ys = p[:, 1]; pt = []
            for j, (fr, kind, val) in enumerate(tok):
                if kind == '@' or (kind is None): y = float(val) if val else (ys.max() - .004 if j == 0 else ys.min() + .003); g = np.exp(-((ys - y) / .008) ** 2) * ar; pt.append((fr, (g[:, None] * p).sum(0) / g.sum()))
                else: z = x.min() + (.03 + .94 * float(val)) * np.ptp(x); g = np.exp(-((x - z) / (.06 * np.ptp(x) + .002)) ** 2) * ar; pt.append((fr, (g[:, None] * p).sum(0) / g.sum()))
            W = [pt]
        if not (made and 'wires' in made):
            bonedist(p); W = W if o.get('strands') else snap(W, p, ar); near_ = [[k for k in x if k in _near] for x in (A, B)]; lie = near_[0] + near_[1] if o.get('b') else near_[0] if o.get('strands') == 3 else None
            if o.get('root'): d_ = D[:, ks.index(next(k for k in ks if re.match(o['root'], k)))]; g_ = ar * (d_ < d_.min() + .002); W = [[(w[0][0], (g_[:, None] * p).sum(0) / g_.sum()), *w[1:]] for w in W]
            if 'g' not in o: W = [[(rides(x, near_[0]) if j == 0 and near_[0] else rides(x, near_[1]) if j == len(w) - 1 and near_[1] else rides(x, lie, .035), x) for j, (_, x) in enumerate(w)] for w in W]
    if uq is not None and not made: W = shared(W)
    if W: cur = [catmull([q for _, q in w]) for w in W]; TT, DD = [np.array(x) for x in zip(*[project(p, c) for c in cur])]; near = DD.argmin(0); t = TT[near, np.arange(len(p))]; om = 1 / (DD + .002) ** 3; om /= om.sum(0); t = (om * TT).sum(0) if len(W) > 1 else t; lens = np.array([np.linalg.norm(np.diff(c, axis=0), axis=1).sum() for c in cur]); length = float(lens.mean())
    else: t = None
    # which way the fibres run: down the paths, leaning from one attachment to the other
    dirs = np.zeros_like(p); S = np.zeros(len(p))
    if W:
        for k, c in enumerate(cur): d = np.gradient(c, axis=0); d /= np.linalg.norm(d, axis=1)[:, None]; j = np.clip(TT[k] * 44, 0, 44); dirs += om[k][:, None] * np.c_[tuple(np.interp(j, np.arange(45), d[:, z]) for z in range(3))]
    hasA, hasB = (D[:, [ks.index(k) for k in bonesof(o['fa']) if k in ks]] if o.get('fa') else da).min(1) < .003, db.min(1) < .003   # fa: the only bones the fibres start from
    if W: hasA &= t < (.85 if o.get('b') else .4); hasB &= t > .6; hasA |= t < np.quantile(t, .01) + .01; hasB |= t > np.quantile(t, .99) - .01
    for c in np.unique(comp):
        m = np.where(comp == c)[0]
        if len(m) < 4: continue
        fc = f[np.isin(f[:, 0], m)]; loc = np.full(len(p), -1); loc[m] = np.arange(len(m)); fl = loc[fc]; q = p[m]
        if not W:   # no path: the long axis of the piece
            cv = q - q.mean(0); w = np.linalg.eigh((cv * ar[m][:, None]).T @ cv)[1][:, 2]; w = w * np.sign(w[1]) * -1 if abs(w[1]) > .2 else w * np.sign(w[0]); dirs[m] = w
            if o.get('slant'):   # between the ribs: across from rib to rib, leaning forwards (outer layer) or backwards (inner layer)
                nn = N[m]; fw = np.cross(nn, [0, 1., 0]); fw /= np.linalg.norm(fw, axis=1)[:, None] + 1e-9; fw *= np.where(fw[:, 2] * np.sign(1) > 0, 1, -1)[:, None]; dirs[m] = -np.array([0, 1., 0]) + fw * 1.0 * o['slant']
            if o.get('dome'): d = q - np.array([0, q[:, 1].max(), q[:, 2].mean()]); dirs[m] = d
            x = q @ w; S[m] = (x - x.min()) / (np.ptp(x) + 1e-9); continue
        ha, hb = hasA[m], hasB[m]
        if ha.any() and hb.any() and len(m) < 4200:
            K, g = stiff(q, fl); pin = 1e3 * np.abs(np.diag(K)).max(); val = np.where(hb & ~ha, 1., 0.); held = ha | hb
            if o.get('mid'): z = (q[:, 0] > -.007) & ~held; val[z] = o['mid'] * (q[z, 1].max() - q[z, 1]) / np.ptp(q[z, 1]); held |= z   # fibres also leave the midline, slanting down
            K[np.arange(len(m)), np.arange(len(m))] += np.where(held, pin, 0) + 1e-9; sol = dense(K, pin * val * held); G = np.einsum('tic,ti->tc', g, sol[fl]); mg = np.linalg.norm(G, axis=1); G = G / (np.median(mg) + 1e-12); G *= (np.minimum(1, 1.2 / (np.linalg.norm(G, axis=1) + 1e-9)))[:, None]
            gv = np.zeros_like(q); an = tri(q, fl)[1]; [np.add.at(gv, fl[:, z], G * an[:, None]) for z in range(3)]; gv /= (3 * ar[m])[:, None] + 1e-15; dirs[m] = (0 if o.get('mid') else .45) * dirs[m] + smooth(gv, edges(fl), 3)
    for _ in range(6): dirs -= (dirs * N).sum(1)[:, None] * N; dirs /= np.linalg.norm(dirs, axis=1)[:, None] + 1e-9; dirs = smooth(dirs, E, 1)
    dirs -= (dirs * N).sum(1)[:, None] * N; dirs /= np.linalg.norm(dirs, axis=1)[:, None] + 1e-9
    # thickness behind each point, and how far that other side is from the bones
    tr = BVHTree.FromPolygons(p.tolist(), f.tolist()); th = np.zeros(len(p)); far = np.zeros(len(p)); dm = D.min(1)
    for j in range(len(p)):
        h = tr.ray_cast(Vector(p[j] - N[j] * 2e-4), Vector(-N[j]))
        if h[0] is not None: th[j] = min(h[3], .06); far[j] = dm[f[h[2]]].mean()
    # a label for every fibre, constant along it: where it crosses the widest part of the muscle, in metres on a flat grid
    lab = np.zeros((len(p), 2)); tl = t if t is not None else S; bins = np.linspace(0, 1, 26); h, _ = np.histogram(np.clip(tl, 0, 1), bins, weights=ar * th); wide = np.sqrt(np.convolve(np.pad(h, 2, mode='edge'), [.1, .2, .4, .2, .1], 'valid'))   # width of the whole muscle along its length, from its cross-section
    for c in np.unique(comp):
        m = np.where(comp == c)[0]
        if len(m) < 4: continue
        fl = np.full(len(p), -1); fl[m] = np.arange(len(m)); fc = fl[f[np.isin(f[:, 0], m)]]; q = p[m]; tc = tl[m]; hc, _ = np.histogram(np.clip(tc, 0, 1), bins, weights=ar[m]); mid = .5 * (bins[:-1] + bins[1:])[np.argmax(np.convolve(np.pad(hc, 3, mode='edge'), np.ones(7) / 7, 'valid'))]; mid = np.clip(mid, .25, .7); wd = .03
        while (np.abs(tc - mid) < wd).sum() < 8 and wd < 1: wd *= 1.3
        seed = np.abs(tc - mid) < wd; dc = dirs[m]; ax = (dc[seed] * ar[m][seed][:, None]).sum(0); ax /= np.linalg.norm(ax) + 1e-9; X = q - q[seed].mean(0); X = X - (X @ ax)[:, None] * ax; w, V = np.linalg.eigh(np.cov(X[seed].T) if seed.sum() > 3 else np.eye(3)); L0 = X @ V[:, [2, 1]]
        if len(m) > 4200: lab[m] = L0; continue
        if o.get('sheet'):   # a broad flat muscle: the stream function of its fibres, the same on both faces, so bundles keep one width
            dy, z0, x0 = (*o['sheet'], 0)[:3]; away = np.where((N[m] * (q - np.c_[np.full(len(m), x0), q[:, 1] - dy, np.full(len(m), z0)])).sum(1) >= 0, 1, -1); K, g = stiff(q, fc); nn, at = tri(q, fc); nn = nn * np.sign(away[fc].sum(1))[:, None]; dt = dc[fc].mean(1); G = np.cross(nn, dt); G /= np.linalg.norm(G, axis=1)[:, None] + 1e-9; rhs = np.zeros(len(m)); [np.add.at(rhs, fc[:, z], (g[:, z] * G).sum(1) * at) for z in range(3)]; K[np.arange(len(m)), np.arange(len(m))] += 1e-7 * np.abs(np.diag(K)).max(); lab[m] = np.c_[dense(K, rhs), .006 * (away < 0)]; continue
        Df = dc[fc].mean(1); nn = tri(q, fc)[0]; Df -= (Df * nn).sum(1)[:, None] * nn; Df /= np.linalg.norm(Df, axis=1)[:, None] + 1e-9; K, _ = stiff(q, fc, Df, 4e-3); mu = np.where(seed, ar[m] * 4e4, ar[m] * 1e-3); K[np.arange(len(m)), np.arange(len(m))] += mu; lab[m] = dense(K, mu[:, None] * L0)
    # tendon: where the muscle has narrowed to a cord, and a thin pale edge where flesh meets bone
    if o.get('ten'): ten = np.ones(len(p))
    else:
        ten = np.zeros(len(p))
        if W and not o.get('fl'):
            r = wide / np.sort(wide)[-3:].mean(); val = np.interp(np.clip(t, 0, 1), (bins[:-1] + bins[1:]) / 2, r); ten = 1 - SK((val - .26) / .2)
        for z, u in ((o.get('tp'), t), (o.get('td'), 1 - t if W else 0)): ten = np.maximum(ten, 1 - SK((u - z + .04) / .08)) if z else ten
        att = np.minimum(da.min(1), db.min(1)); ten = np.maximum(ten, o.get('att', .75) * (1 - SK((att - .0012) / .0045)) * (SK((.2 - t) / .06) + SK((t - .8) / .06)) if W else .4 * (1 - SK((att - .0008) / .002)))
        if o.get('dome'): y = p[:, 1]; ten = np.maximum(ten, SK((y - np.quantile(y, .86)) / .012))
    if o.get('apo'): x, y = p[:, 0], p[:, 1]; b = -np.interp(y, [.987, 1.022, 1.055, 1.118, 1.199, 1.26], [.16, .135, .108, .094, .083, .080]); ten = np.maximum(ten, SK((x - b + .006 * np.sin(y * 260) + .004 * np.sin(y * 610)) / .014))   # its flat tendon in front
    if made: ten = made['ten']; lab = made['lab']
    ten = smooth(ten, E, 1)
    # growth: most of it on the side away from the bone
    grow = smooth(np.where(th > 0, th * dm / (dm + far + 1e-4), 0) * (1 - ten), E, 3)
    # what moves it
    allowed = A + B if (o.get('r') or o.get('b')) else None; fr = [frame(C.B[k][4]) for k in ks]; names = sorted(set(fr)); names += names[:1] * (3 - len(names)); lock = np.zeros((len(p), len(names)))
    if o.get('r'):   # shares by nearness, over the bones named
        ki = [j for j, k in enumerate(ks) if k in A]; w = 1 / (D[:, ki] + .003) ** 3
        for z, j in enumerate(ki): lock[:, names.index(fr[j])] += w[:, z]
        lock = smooth(lock / lock.sum(1)[:, None], E, 2)
    else:
        for j, k in enumerate(ks):
            if k not in A + B: continue
            gate = np.ones(len(p)); s_ = lens[near]; hold = np.minimum(.03, .3 * s_); gate = np.minimum(gate, SK(1.5 - t * s_ / hold) if k in A and k not in B and not o.get('b') else 1); gate = np.minimum(gate, SK(1.5 - (1 - t) * s_ / hold) if k in B and k not in A else 1)   # held only at its ends, unless it is fleshy all along the bone; lock[:, names.index(fr[j])] = np.maximum(lock[:, names.index(fr[j])], gate * (1 - SK((D[:, j] - .001) / .008)))
        lam = lock.max(1); sq = lock ** 2; lock = lam[:, None] * sq / (sq.sum(1)[:, None] + 1e-12); lock = smooth(lock, E, 2)
    if o.get('wall'):   # part of the wall of the trunk: every level of the spine carries its share
        z = storey(p); wl = np.maximum(0, 1 - np.abs(z[:, None] - np.arange(7))); part = 1 - SK((np.linalg.norm(p[:, [0, 2]], axis=1) - .145) / .03) if o['wall'] == 2 else np.ones(len(p)); lock = lock * (1 - part[:, None]) * (o['wall'] == 2)
        for j, n_ in enumerate(LEVELS):
            if n_ not in names: names.append(n_); lock = np.c_[lock, np.zeros(len(p))]
            lock[:, names.index(n_)] += wl[:, j] * part
        lock = smooth(lock, E, 2)
    top = np.argsort(-lock, axis=1)[:, :3]; tw = np.take_along_axis(lock, top, 1)
    if o.get('r') or o.get('wall') == 1: tw /= tw.sum(1)[:, None]
    # pack
    along = t * length if t is not None else S * .1; pk.add(key, p, f, lab, along, ten, grow, names, top, tw, W, 1 if o.get('both') else 0, uq if W else None, bool(o.get('top'))); report.append((key, i, full, len(f), round(a * 1e4), len(np.unique(comp)), 'wires %d' % len(W) if W else 'rides', 'attached from %d to %d' % ((da.min(1) < .003).sum(), (db.min(1) < .003).sum()), need[:3], 'folded %.1f%%' % folds, 'tendon %.0f%%' % (100 * (ar * ten).sum() / ar.sum())))
want = set(only.split(',')) if only else None; bad = []
for key, parts in P.items():
    if want and key not in want: continue
    for i, frm, to, o in parts:
        try: build(key, i, frm, to, o)
        except Exception as e: import traceback; bad.append((key, i, traceback.format_exc().strip().splitlines()[-3:]))
for b in bad: print('FAILED', *b)
if bad: sys.exit(1)
kb = pk.write(out, 'soft.py')
for r in report: print(*r)
print('parts', len(pk.head), 'triangles', pk.tot, 'KB', kb, 'seconds %.0f' % (time.time() - T0))
