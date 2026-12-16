// Fails if any production dependency uses a license outside the MIT-compatible allow list.
import { execFileSync, execSync } from 'node:child_process';

const ALLOWED = new Set([
  'MIT',
  'MIT-0',
  'ISC',
  '0BSD',
  'BSD-2-Clause',
  'BSD-3-Clause',
  'Apache-2.0',
  'BlueOak-1.0.0',
  'Unlicense',
  'CC0-1.0',
]);

// SPDX expressions like "(MIT OR Apache-2.0)" pass if any alternative is allowed.
function isAllowed(license) {
  return license
    .replace(/[()]/g, '')
    .split(/\s+OR\s+/i)
    .some((alt) => alt.split(/\s+AND\s+/i).every((part) => ALLOWED.has(part.trim())));
}

function runPnpm(args) {
  // Prefer the pnpm binary that invoked this script (avoids needing a shell on Windows).
  const execPath = process.env.npm_execpath;
  if (execPath) {
    const [cmd, cmdArgs] = /\.[cm]?js$/.test(execPath)
      ? [process.execPath, [execPath, ...args]]
      : [execPath, args];
    return execFileSync(cmd, cmdArgs, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  }
  return execSync(`pnpm ${args.join(' ')}`, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
}

const byLicense = JSON.parse(runPnpm(['licenses', 'list', '--recursive', '--prod', '--json']));

const violations = [];
for (const [license, packages] of Object.entries(byLicense)) {
  if (isAllowed(license)) continue;
  for (const pkg of packages) {
    violations.push(`${pkg.name}@${[pkg.versions ?? pkg.version].flat().join(', ')}: ${license}`);
  }
}

if (violations.length > 0) {
  console.error('Disallowed licenses found:\n' + violations.map((v) => `  - ${v}`).join('\n'));
  process.exit(1);
}
console.log(
  `All production dependency licenses allowed (${Object.keys(byLicense).join(', ') || 'none'}).`,
);
