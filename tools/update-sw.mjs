// Rewrites the ASSETS list and bumps the cache version in app/sw.js from the files on disk.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
const dir = new URL('../app/', import.meta.url);
const top = readdirSync(dir).filter(f => /\.(html|css|js|webmanifest|png)$/.test(f) && f !== 'sw.js').sort();
const clips = readdirSync(new URL('clips/', dir)).sort().flatMap(v => readdirSync(new URL(`clips/${v}/`, dir)).filter(f => f.endsWith('.m4a')).sort().map(f => `clips/${v}/${f}`));
const list = [...top, ...clips].map(f => `  '${f}',`).join('\n');
let s = readFileSync(new URL('sw.js', dir), 'utf8');
s = s.replace(/const ASSETS = \[[\s\S]*?\];/, `const ASSETS = [\n${list}\n];`);
s = s.replace(/const CACHE = 'tennis-v(\d+)';/, (_, n) => `const CACHE = 'tennis-v${Number(n) + 1}';`);
writeFileSync(new URL('sw.js', dir), s);
console.log(`sw assets: ${top.length + clips.length}`);
