// Ad-hoc look: node shot.mjs <WxH> <name> "<js to run after boot>" [settle ms]
import { Browser, sleep } from 'file:///C:/Users/adity/.claude/skills/art-director/taste/scripts/lib/cdp.mjs';
import { mkdirSync } from 'node:fs';
const [size = '1440x900', name = 'look', js = '', settle = '2500'] = process.argv.slice(2);
const [w, h] = size.split('x').map(Number);
const out = new URL('./shots/look/', import.meta.url).pathname.replace(/^\/([A-Z]:)/, '$1');
mkdirSync(out, { recursive: true });
const b = await Browser.launch({ width: w, height: h });
const p = await b.newPage({ width: w, height: h });
const logs = [];
b.on(p.sessionId, 'Runtime.consoleAPICalled', e => { if (e.type === 'error' || e.type === 'warning') logs.push(e.type + ': ' + e.args.map(a => a.value ?? a.description).join(' ').slice(0, 300)); });
await p.goto(process.env.URL || new URL('./kinesis-anatomy-lab.html', import.meta.url).href, { settleMs: 9000 });
if (js) { const r = await p.eval(`(async () => { ${js} })()`); if (r !== undefined) console.log('eval:', r); }
await sleep(+settle);
await p.screenshot({ path: out + name + '.jpg', quality: 85 });
console.log('fps:', await p.eval(`new Promise(r => { let n = 0; const t0 = performance.now(); const f = () => { n++; if (performance.now() - t0 < 1500) requestAnimationFrame(f); else r(Math.round(n / (performance.now() - t0) * 1000)); }; requestAnimationFrame(f); })`));
console.log('errors:', p.consoleErrors, logs.slice(0, 10));
await b.close();
process.exit(0);
