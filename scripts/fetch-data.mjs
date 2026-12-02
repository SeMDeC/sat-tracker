// Usage: node scripts/fetch-data.mjs [outDir]
//   PREV_SITE_URL  base URL of the already published site; its data/ is the fallback when CelesTrak refuses
//   STRICT=1       exit with an error if any group could not be obtained at all
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildRelay } from './relay.mjs';

const outDir = process.argv[2] ?? 'public/data';
const prevBase = process.env.PREV_SITE_URL?.replace(/\/+$/, '');
const strict = process.env.STRICT === '1';

const { files, manifest, warnings, missing } = await buildRelay({
  fetchFn: fetch,
  prevBase,
  delayMs: 1500,
});

mkdirSync(outDir, { recursive: true });
for (const [group, records] of Object.entries(files)) {
  writeFileSync(join(outDir, `${group}.json`), JSON.stringify(records));
}
writeFileSync(join(outDir, 'manifest.json'), JSON.stringify(manifest));

for (const [group, meta] of Object.entries(manifest.groups)) {
  const ageMin = Math.round((manifest.generatedAt - meta.fetchedAt) / 60_000);
  console.log(`${group.padEnd(9)} ${String(meta.count).padStart(6)} records  ${meta.origin}  (${ageMin} min old)`);
}
const onActions = process.env.GITHUB_ACTIONS === 'true';
for (const w of warnings) console.log(onActions ? `::warning::${w}` : `warning: ${w}`);

if (missing.length > 0) {
  const msg = `no data for: ${missing.join(', ')}`;
  console.error(onActions ? `::error::${msg}` : msg);
  if (strict) process.exit(1);
}
