// Skin check: bends each joint and lists where skin edges stretch far beyond their rest length (a tear or a flap). node tools/stretch.mjs
import { Browser, sleep } from 'file:///C:/Users/adity/.claude/skills/art-director/taste/scripts/lib/cdp.mjs';
const root = process.cwd().split('\\').join('/') + '/', b = await Browser.launch({ width: 800, height: 600, extraArgs: ['--force_high_performance_gpu'] }), p = await b.newPage({ width: 800, height: 600 });
await p.goto('file:///' + root + 'kinesis-anatomy-lab.html', { settleMs: 500 });
for (let i = 0; i < 120 && !(await p.eval(`!!window.__kinesis && document.getElementById('loading').hidden`)); i++) await sleep(500);
await p.eval(`__kinesis.API.layers({skin:1})`);
for (const [joint, dof, deg] of [['shoulder', 'abd', 90], ['shoulder', 'flex', 120], ['elbow', 'flex', 130], ['hip', 'flex', 100], ['hip', 'abd', 35], ['knee', 'flex', 120], ['ankle', 'df', 15]]) {
  await p.eval(`__kinesis.API.pose('R','${joint}',{${dof}:${deg}},0)`); await sleep(500);
  console.log(joint, dof, deg, await p.eval(`(()=>{const K=__kinesis.skin,B=__kinesis.skinBones,o=K.pos.array,r=K.whole.attributes.position.array,I=K.whole.index.array,L=(a,i,j)=>Math.hypot(a[i*3]-a[j*3],a[i*3+1]-a[j*3+1],a[i*3+2]-a[j*3+2]),bad=[];
    for(let t=0;t<I.length;t++){const i=I[t],j=I[t%3===2?t-2:t+1],d=L(o,i,j)-L(r,i,j);if(i<j&&d>.02&&d>L(r,i,j))bad.push([d,i,j])}bad.sort((a,b)=>b[0]-a[0]);
    const n=i=>[0,1,2].map(c=>r[i*3+c].toFixed(2)).join(' ')+' ('+[0,1].map(k=>B[K.bone[i*4+k]]+' '+K.weight[i*4+k]).join(', ')+')';return bad.length+' stretched'+bad.slice(0,3).map(([d,i,j])=>'\\n   +'+(d*1000|0)+' mm  '+n(i)+' - '+n(j)).join('')})()`));
  await p.eval(`__kinesis.API.pose('R','${joint}',{${dof}:0},0)`);
}
console.log('errors:', p.consoleErrors); await b.close(); process.exit(0);
