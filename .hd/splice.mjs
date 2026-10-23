// usage: node .hd/splice.mjs  -> replaces the skull block in 02-engine.js with .hd/block.js
import { readFileSync, writeFileSync } from 'node:fs';
const s = readFileSync('02-engine.js', 'utf8');
const a = s.indexOf('// skull, mandible'), b = s.indexOf('// rib cage, sternum');
if (a < 0 || b < 0) throw new Error('markers');
writeFileSync('02-engine.js', s.slice(0, a) + readFileSync('.hd/block.js', 'utf8') + s.slice(b));
console.log('spliced');
