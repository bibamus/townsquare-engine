// Validates role library files: pnpm roles:validate [file-or-dir ...] (default: config/roles)
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { basename, extname, join } from 'node:path';
import { parseRoleLibrary } from '@townsquare/shared';

const args = process.argv.slice(2);
const targets = args.length > 0 ? args : ['config/roles'];

const files = targets.flatMap((target) =>
  statSync(target).isDirectory()
    ? readdirSync(target)
        .filter((f) => extname(f) === '.json')
        .map((f) => join(target, f))
    : [target],
);

let failed = false;
for (const file of files) {
  let json: unknown;
  try {
    json = JSON.parse(readFileSync(file, 'utf8'));
  } catch (err) {
    failed = true;
    console.error(`✗ ${file}: invalid JSON (${(err as Error).message})`);
    continue;
  }
  const result = parseRoleLibrary(json, { id: basename(file, '.json') });
  if (!result.ok) {
    failed = true;
    console.error(`✗ ${file}`);
    for (const error of result.errors) console.error(`    ${error}`);
    continue;
  }
  const { id, roles, editions } = result.value;
  console.log(`✓ ${file}: library "${id}", ${roles.length} roles, ${editions.length} editions`);
  for (const warning of result.warnings) console.warn(`    warning: ${warning}`);
}

if (files.length === 0) console.warn('No role library files found.');
process.exitCode = failed ? 1 : 0;
