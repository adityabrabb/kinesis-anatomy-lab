// Close-up screenshots of the built page: node tools/looks.mjs <spec.json>, run from the project folder (works in worktrees).
// spec = [{name, mode: skin|bone|muscle|vessel|nerve|full|ghost, at: structId or [x,y,z], dir: [x,y,z], dist, js?, pick?: [[x, y], ...]}] -> shots/look/<name>.jpg
import { Browser, sleep } from './cdp.mjs';
import { readFileSync, mkdirSync } from 'node:fs';
const spec = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const root = process.cwd().split('\\').join('/') + '/';
const out = root + 'shots/look/'; mkdirSync(out, { recursive: true });
const [w, h] = (process.env.W || '1000x1000').split('x').map(Number);
const L = {
  skin: '{skin:1,bone:false,muscle:false,nerve:false,artery:false,vein:false}',
  bone: '{skin:0,bone:true,muscle:false,nerve:false,artery:false,vein:false}',
  muscle: '{skin:0,bone:true,muscle:true,nerve:false,artery:false,vein:false}',
  full: '{skin:0,bone:true,muscle:true,nerve:true,artery:true,vein:true}',
  vessel: '{skin:0,bone:true,muscle:false,nerve:false,artery:true,vein:true}',
  nerve: '{skin:0,bone:true,muscle:false,nerve:true,artery:false,vein:false}',
  ghost: '{skin:0.35,bone:true,muscle:true,nerve:false,artery:false,vein:false}',
};
const b = await Browser.launch({ width: w, height: h, extraArgs: ['--force_high_performance_gpu'] });
const p = await b.newPage({ width: w, height: h });
await p.goto('file:///' + root + 'kinesis-anatomy-lab.html', { settleMs: 500 });
for (let i = 0; i < 120 && !(await p.eval(`!!window.__kinesis && document.getElementById('loading').hidden`)); i++) { if (p.consoleErrors.length) { console.log('did not start:', p.consoleErrors); await b.close(); process.exit(1); } await sleep(500); }   // up to a minute on a busy machine
await p.eval(`document.head.insertAdjacentHTML('beforeend', '<style>#app * { visibility: hidden !important } #gl { visibility: visible !important; position: fixed !important; inset: 0 !important }</style>')`);   // the body alone, without the interface
for (const s of spec) {
  const r = await p.eval(`(() => { const k = window.__kinesis, T = k.THREE_V;
    k.API.layers(${L[s.mode] || L.muscle});
    if (${s.mode === 'skin'}) { const e = document.getElementById('skinOp'); if (e) { e.value = 1; e.dispatchEvent(new Event('input')); } }
    ${s.js || ''}
    if (${!s.dir}) return 'as opened';
    let t = ${JSON.stringify(s.at)};
    if (typeof t === 'string') { const st = k.STRUCT.get(t); if (!st) return 'missing ' + t; const bx = new st.meshes[0].geometry.constructor();
      const box = { min: [1e9,1e9,1e9], max: [-1e9,-1e9,-1e9] }; st.meshes.forEach(m => { m.updateMatrixWorld(true); m.geometry.computeBoundingBox(); const bb = m.geometry.boundingBox.clone().applyMatrix4(m.matrixWorld); ['x','y','z'].forEach((a,i) => { box.min[i] = Math.min(box.min[i], bb.min[a]); box.max[i] = Math.max(box.max[i], bb.max[a]); }); });
      t = box.min.map((v, i) => (v + box.max[i]) / 2); }
    k.API.view(${JSON.stringify(s.dir)}, ${s.dist}, t); return t.map(v => +v.toFixed(3)).join(','); })()`);
  await sleep(2600);
  await p.screenshot({ path: out + s.name + '.jpg', quality: 85 });
  console.log(s.name, r, s.pick ? await p.eval(`JSON.stringify(${JSON.stringify(s.pick)}.map(q => window.__kinesis.pickAt(...q)?.st?.id ?? null))`) : '');   // pick: what is drawn at these pixels
}
console.log('errors:', p.consoleErrors);
await b.close(); process.exit(0);
