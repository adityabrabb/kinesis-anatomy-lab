// Concatenate the modules into one self-contained HTML file (and dist/index.html for deploys).
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const dir = dirname(fileURLToPath(import.meta.url));
const src = ['00-bones.js', '00-skin.js', '00-soft.js', '00-tubes.js', '01-kb.js', '02-engine.js', '03-app.js'].map(f => readFileSync(join(dir, f), 'utf8')).join('\n');
const js = src;
writeFileSync(join(dir, 'bundle.mjs'), js);
const shell = readFileSync(join(dir, 'shell.html'), 'utf8');
const html = shell.replace('/*@@JS@@*/', () => js);
writeFileSync(join(dir, 'kinesis-anatomy-lab.html'), html);
mkdirSync(join(dir, 'dist'), { recursive: true });
writeFileSync(join(dir, 'dist', 'index.html'), html);
console.log('built', (js.length / 1024).toFixed(0) + ' KB of script');
