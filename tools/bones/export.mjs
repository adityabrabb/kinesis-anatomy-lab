// Dump every bone and skin mesh of the app in world space at rest: <out>/app.json (index) + app.bin (float32 xyz, uint32 tri)
// node export.mjs <out dir> [kinds, default bone,skin] [anat: palms forward, the pose the rig is built in]
// wires = the paths of a muscle, nerve or vessel: the joint frame and place of every anchor, and the rings along it (centre, n, b, tangent, two radii)
import { Browser, sleep } from '../cdp.mjs';
import { writeFileSync } from 'node:fs';
const out = process.argv[2], kinds = (process.argv[3] || 'bone,skin').split(','), anat = process.argv[4] === 'anat', b = await Browser.launch({ width: 800, height: 600, extraArgs: ['--force_high_performance_gpu'] }), p = await b.newPage({ width: 800, height: 600 });
await p.goto(new URL('../../kinesis-anatomy-lab.html', import.meta.url).href, { settleMs: 500 });
for (let i = 0; i < 120 && !(await p.eval(`!!window.__kinesis && document.getElementById('loading').hidden`)); i++) await sleep(500);
const ids = await p.eval(`(()=>{const k=__kinesis;for(const sv of Object.values(k.POSE))for(const j of Object.values(sv))for(const d in j)j[d]=0;for(const q of ['R','L']){k.POSE[q].shoulder.abd=5;if(${anat})k.POSE[q].forearm.sup=85}k.API.pose('R','elbow',{flex:0},0);k.scene.updateMatrixWorld(true);return [...k.STRUCT.values()].filter(s=>${JSON.stringify(kinds)}.includes(s.kind)).map(s=>s.id)})()`);
const idx = [], bufs = []; let off = 0;
for (const id of ids) {
  const r = await p.eval(`(()=>{const s=__kinesis.STRUCT.get(${JSON.stringify(id)}),P=[],I=[];let base=0;const tags=[];for(const m of s.meshes){if(m.userData.inner||(s.innerMeshes||[]).includes(m))continue;const g=m.geometry,a=g.attributes.position,e=m.matrixWorld.elements;for(let i=0;i<a.count;i++){const x=a.getX(i),y=a.getY(i),z=a.getZ(i);P.push(e[0]*x+e[4]*y+e[8]*z+e[12],e[1]*x+e[5]*y+e[9]*z+e[13],e[2]*x+e[6]*y+e[10]*z+e[14])}const ix=g.index;const n=ix?ix.count:a.count;for(let i=0;i<n;i++)I.push(base+(ix?ix.getX(i):i));tags.push([m.parent&&m.parent.name,base,a.count,I.length/3,Array.from(m.parent.matrixWorld.elements)]);base+=a.count}
    const enc=u=>{const c=new Uint8Array(u.buffer);let t='';for(let i=0;i<c.length;i+=32768)t+=String.fromCharCode.apply(null,c.subarray(i,i+32768));return btoa(t)};tags.sort((a,b)=>(a[0]==='soft-tissue')-(b[0]==='soft-tissue'));return {kind:s.kind,p:enc(new Float32Array(P)),i:enc(new Uint32Array(I)),tags,wires:s.sweeps.map(w=>({on:w.anchors.map(q=>q.parent.name),at:w.anchors.map(q=>q.getWorldPosition(q.position.clone()).toArray()),share:w.slip&&w.slip.share,tp:w.slip&&w.slip.tp,td:w.slip&&w.slip.td,rings:w.geometry.userData.frames&&Array.from(w.geometry.userData.frames)}))}})()`);
  const P = Buffer.from(r.p, 'base64'), I = Buffer.from(r.i, 'base64'); idx.push({ id, kind: r.kind, p: off, np: P.length / 12, i: off + P.length, nt: I.length / 12, tags: r.tags, wires: r.wires }); off += P.length + I.length; bufs.push(P, I);
}
writeFileSync(out + '/app.bin', Buffer.concat(bufs)); writeFileSync(out + '/app.json', JSON.stringify(idx)); console.log(idx.length, 'structures', (off / 1e6).toFixed(1), 'MB', p.consoleErrors); await b.close(); process.exit(0);
