// Gives the built service worker a version of its own, so each deploy installs a fresh worker and cache.
// Run after `vite build`: node scripts/stamp-sw.mjs [distDir=dist]
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const dist = process.argv[2] ?? 'dist';
const file = join(dist, 'sw.js');
const source = readFileSync(file, 'utf8');
if (!source.includes("'__BUILD__'")) throw new Error(`${file} has no __BUILD__ placeholder to replace`);
const version = Date.now().toString(36);
writeFileSync(file, source.replace("'__BUILD__'", `'${version}'`));
console.log(`service worker version ${version}`);
