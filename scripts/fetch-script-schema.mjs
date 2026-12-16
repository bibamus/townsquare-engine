// Downloads the official botc.app script schema into .cache/ (not committed: the upstream
// repository has no license). Used by the compatibility tests.
//   pnpm schema:fetch            -> pinned commit
//   pnpm schema:fetch --ref main -> latest version (to check for upstream changes)
import { mkdirSync, writeFileSync } from 'node:fs';

const PINNED_REF = 'f10cd02e3401af227ce406287eaae7bb99a06a42';

const refIndex = process.argv.indexOf('--ref');
const ref = refIndex >= 0 ? process.argv[refIndex + 1] : PINNED_REF;
const url = `https://raw.githubusercontent.com/ThePandemoniumInstitute/botc-release/${ref}/script-schema.json`;

const res = await fetch(url, { signal: AbortSignal.timeout(15_000) });
if (!res.ok) {
  console.error(`Failed to download ${url}: HTTP ${res.status}`);
  process.exit(1);
}
const schema = await res.json();

const dir = new URL('../.cache/', import.meta.url);
mkdirSync(dir, { recursive: true });
writeFileSync(new URL('script-schema.json', dir), `${JSON.stringify(schema, null, 2)}\n`);
writeFileSync(new URL('script-schema.ref', dir), `${ref}\n`);
console.log(`Saved script schema (${ref}) to .cache/script-schema.json`);
