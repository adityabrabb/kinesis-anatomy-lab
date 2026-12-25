// Join the modules into the page. Two forms:
//   kinesis-anatomy-lab.html  one self-contained file that opens from disk
//   dist/                     for the web: a small page that shows at once and loads the 8 MB of anatomy with a progress bar
import { readFileSync, writeFileSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const dir = dirname(fileURLToPath(import.meta.url)), dist = join(dir, 'dist');
const js = ['00-bones.js', '00-lab.js', '00-skin.js', '00-soft.js', '00-tubes.js', '01-kb.js', '02-engine.js', '03-app.js'].map(f => readFileSync(join(dir, f), 'utf8')).join('\n');
const doors = ['look', 'move', 'learn'].map(k => ({ k, bytes: readFileSync(join(dir, 'doors', k + '.webp')) }));
const page = (script, src) => doors.reduce((html, d) => html.replace(`@@${d.k}@@`, src(d)), readFileSync(join(dir, 'shell.html'), 'utf8')).replace('/*@@JS@@*/', () => script);
writeFileSync(join(dir, 'bundle.mjs'), js);
writeFileSync(join(dir, 'kinesis-anatomy-lab.html'), page(js, d => 'data:image/webp;base64,' + d.bytes.toString('base64')));

const name = `app.${createHash('sha256').update(js).digest('hex').slice(0, 10)}.js`;   // named by content, so browsers can keep it for good
mkdirSync(dist, { recursive: true });
for (const f of readdirSync(dist)) if (/^app\.\w+\.js$/.test(f) && f !== name) rmSync(join(dist, f));
writeFileSync(join(dist, name), js);
for (const d of doors) writeFileSync(join(dist, d.k + '.webp'), d.bytes);
writeFileSync(join(dist, 'index.html'), page(`
try {
  const r = await fetch('./${name}'); if (!r.ok) throw new Error('the server answered ' + r.status);
  const parts = [], reader = r.body.getReader(); let got = 0;
  for (let c; !(c = await reader.read()).done;) { parts.push(c.value); got += c.value.length; progress(0.6 * got / ${Buffer.byteLength(js)}); }
  await import(URL.createObjectURL(new Blob(parts, { type: 'text/javascript' })));
} catch (err) {
  console.error(err);
  const l = document.getElementById('loading'); l.classList.add('err'); l.textContent = 'The body could not be loaded. Check your connection and reload the page.';
}
`, d => d.k + '.webp'));
console.log('built', (js.length / 1024).toFixed(0) + ' KB of script');
