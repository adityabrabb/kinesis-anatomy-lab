// Drive the app in headless Chrome: real clicks through the raycaster, lessons, numbers, console errors.
import { Browser, sleep } from './tools/cdp.mjs';
import { mkdirSync } from 'node:fs';
const size = process.argv[2] || '1440x900', [w, h] = size.split('x').map(Number);
const out = new URL(`./shots/${size}/`, import.meta.url).pathname.replace(/^\/([A-Z]:)/, '$1');
mkdirSync(out, { recursive: true });
const url = new URL('./kinesis-anatomy-lab.html', import.meta.url).href;
const b = await Browser.launch({ width: w, height: h, extraArgs: ['--force_high_performance_gpu'] });
const p = await b.newPage({ width: w, height: h });
const logs = [];
b.on(p.sessionId, 'Runtime.consoleAPICalled', e => { if (e.type === 'error' || e.type === 'warning') logs.push(e.type + ': ' + e.args.map(a => a.value ?? a.description).join(' ').slice(0, 300)); });
await p.goto(url, { settleMs: 500 });
for (let i = 0; i < 120 && !(await p.eval(`!!window.__kinesis && document.getElementById('loading').hidden`)); i++) await sleep(500);   // up to a minute on a busy machine
const ok = await p.eval('!!window.__kinesis');
console.log('booted:', ok, '| loading text:', await p.eval(`document.getElementById('loading').hidden ? 'hidden' : document.getElementById('loading').textContent`));
const shot = async n => { await sleep(1500); await p.screenshot({ path: out + n + '.jpg', quality: 80 }); };
const click = async (x, y) => {
  await p.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
  await p.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
  await p.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
};
const state = () => p.eval(`(() => { const k = window.__kinesis, R = k.mr(); return { level: k.NAV.level, region: k.NAV.region, sel: k.NAV.sel,
  joint: k.MECH.joint, F: R && R.F, tau: R && R.tau, cls: R && R.lever && R.lever.cls, eff: R && R.effBase, ok: R && R.ok, JRF: R && R.JRF, m: R && R.mEff, slice: k.NAV.sliceList.length }; })()`);
if (ok) {
  await shot('0-body');
  let pt = await p.eval(`window.__kinesis.project('humerus.R')`);
  await click(pt.x, pt.y); await shot('1-region'); console.log('after region click', await state());
  pt = await p.eval(`window.__kinesis.project('biceps.R', 0.55)`);
  await click(pt.x, pt.y); await shot('2-structure'); console.log('after structure click', await state());
  pt = await p.eval(`(() => { const r = [...document.querySelectorAll('[data-do=cut]')].find(e => e.offsetWidth).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
  await click(pt.x, pt.y); await shot('3-section'); console.log('after See inside', await state());
  await p.eval(`window.__kinesis.startLesson('elbow3')`); await sleep(2500); await shot('4-elbow-lesson'); console.log('elbow lesson', await state());
  await p.eval(`window.__kinesis.startLesson('tiptoe')`); await sleep(2000);
  console.log('tiptoe', await state());
  await p.eval(`window.__kinesis.startLesson('stance')`); await sleep(2000); await shot('5-stance'); console.log('stance', await state());
  await p.eval(`(async () => { const k = window.__kinesis; k.startLesson('lift'); })()`); await sleep(500);
  await p.eval(`document.getElementById('lNext').click()`); await sleep(2600); await shot('6-lift'); console.log('lift 60', await state());
  await p.eval(`window.__kinesis.startLesson('xsec')`); await sleep(3000); await shot('7-thigh-xsec'); console.log('xsec', await state());
  await p.eval(`window.__kinesis.startLesson('neck')`); await sleep(800); await p.eval(`document.getElementById('lNext').click()`); await sleep(2200); console.log('neck 45', await state());
  await p.eval(`window.__kinesis.startLesson('plexus')`); await sleep(2500); await shot('8-plexus'); console.log('plexus', await state());
  await p.eval(`document.getElementById('lExit').click();`); await sleep(1500);
  await p.eval(`window.__kinesis.API.joint('shoulder','R',{dof:'abd',load:2}); window.__kinesis.API.pose('R','shoulder',{abd:90},0);`); await sleep(500); console.log('shoulder abd 90 2kg', await state());
}
console.log('page errors:', p.consoleErrors);
console.log('console:', logs.slice(0, 20));
await b.close();
process.exit(0);
