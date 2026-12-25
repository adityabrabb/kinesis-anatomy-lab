// Drive the app in headless Chrome: real clicks on the doors, the body and the buttons, all the way in and back out, then every lesson.
import { Browser, sleep } from './tools/cdp.mjs';
import { mkdirSync } from 'node:fs';
const size = process.argv[2] || '1440x900', [w, h] = size.split('x').map(Number), quick = process.argv[3] === 'quick';
const out = new URL(`./shots/${size}/`, import.meta.url).pathname.replace(/^\/([A-Z]:)/, '$1');
mkdirSync(out, { recursive: true });
const b = await Browser.launch({ width: w, height: h, extraArgs: ['--force_high_performance_gpu'] });
const p = await b.newPage({ width: w, height: h });
const logs = []; let bad = 0;
b.on(p.sessionId, 'Runtime.consoleAPICalled', e => { if (e.type === 'error' || e.type === 'warning') logs.push(e.type + ': ' + e.args.map(a => a.value ?? a.description).join(' ').slice(0, 300)); });
await p.goto(process.env.URL || new URL('./kinesis-anatomy-lab.html', import.meta.url).href, { settleMs: 700 });
let n = 0;
const shot = async name => { await sleep(1700); await p.screenshot({ path: `${out}${String(n++).padStart(2, '0')}-${name}.jpg`, quality: 82 }); };
const check = async (what, js) => { const v = await p.eval(js); if (v !== true) { bad++; console.log('FAIL', what, v); } };
const click = async (x, y) => { for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await p.send('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: type === 'mouseMoved' ? 0 : 1 }); };
const press = async sel => {   // a real click, so a covered button is found out
  const at = await p.eval(`(() => { const e = [...document.querySelectorAll(${JSON.stringify(sel)})].find(e => e.offsetWidth); if (!e) return null; e.scrollIntoView({ block: 'nearest' }); const r = e.getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + r.height / 2, t = document.elementFromPoint(x, y); return { x, y, hit: !!t && (e.contains(t) || t.contains(e)) }; })()`);
  if (!at || !at.hit) { bad++; console.log('FAIL cannot press', sel, at); return; }
  await click(at.x, at.y); await sleep(1300);
};
const body = async (id, t) => { const at = await p.eval(`window.__kinesis.project('${id}', ${t ?? 0.5})`); await click(at.x, at.y); await sleep(1500); };
const at = (room, back, level) => check(`at ${room}/${back}/${level}`, `(() => { const s = [document.getElementById('app').dataset.room, document.querySelector('#back span').textContent, window.__kinesis.NAV.level].join('/'); return s === '${room}/${back}/${level}' || s; })()`);
const wide = () => check('nothing sticks out sideways', `(() => { const e = document.querySelector('#sideBody'); return e.scrollWidth <= e.clientWidth + 1 || e.scrollWidth + '>' + e.clientWidth; })()`);

await shot('start');
await press('.door.look');   // while it may still load
for (let i = 0; i < 160 && !(await p.eval(`!!window.__kinesis && document.getElementById('loading').hidden`)); i++) await sleep(500);
await sleep(800); await at('look', 'Start', 0); await wide(); await shot('look');
await body('humerus.R'); await at('look', 'Whole body', 1); await wide(); await shot('region');
await body('biceps.R', 0.55); await at('look', 'Right arm', 2); await wide(); await shot('part');
await press('[data-do=cut]'); await at('look', 'Biceps brachii', 3); await wide(); await shot('cut');
await press('#back'); await at('look', 'Right arm', 2);
await press('[data-do=lab]'); await at('move', 'Biceps brachii', 2); await sleep(2600); await wide(); await shot('part-moves');
await press('#back'); await at('look', 'Right arm', 2);
await press('#back'); await at('look', 'Whole body', 1);
await press('#back'); await at('look', 'Start', 0);
await press('.door.move'); await at('move', 'Start', 0); await wide(); await shot('move');
await press('[data-joint=knee]'); await sleep(3000); await at('move', 'Start', 1);
await p.eval(`(() => { const s = document.querySelector('#ds-flex'); s.value = 80; s.dispatchEvent(new Event('input')); })()`); await shot('knee');
await press('#hudMore'); await wide(); await shot('numbers'); await press('#hudMore');
await press('.door.learn'); await at('learn', 'Start', 0); await wide(); await shot('learn');
await press('[data-lesson=elbow3]'); await sleep(1500); await wide(); await shot('lesson');
await press('#lNext'); await at('learn', 'All lessons', 2);
await body('triceps.R'); await sleep(800); await shot('detour');
await check('a detour offers the way back', `document.querySelector('#back span').textContent === 'Back to the lesson'`);
await press('#back'); await at('learn', 'All lessons', 2);
await press('#back'); await at('learn', 'Start', 0);
await p.eval('history.back()'); await sleep(900); await check('the browser goes back to the start', `document.getElementById('app').dataset.room === ''`);
if (!quick) for (const id of await p.eval(`[...document.querySelectorAll('[data-lesson]')].map(b => b.dataset.lesson)`)) {
  await p.eval(`window.__kinesis.startLesson('${id}')`); await sleep(2200); await wide();
  for (let k = 1; ; k++) { await shot(`${id}-${k}`); const last = await p.eval(`document.querySelector('#lNext').textContent === 'Finish'`); await press('#lNext'); if (last) break; await sleep(700); await wide(); }
  await at('learn', 'Start', 0);
}
console.log(size, bad ? bad + ' checks failed' : 'all checks passed', '| page errors:', p.consoleErrors, '| console:', logs.slice(0, 10));
await b.close();
process.exit(bad ? 1 : 0);
