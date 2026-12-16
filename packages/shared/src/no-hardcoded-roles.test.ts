import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parseRoleLibrary } from './index.js';

/**
 * Guard: concrete characters must only exist in role library JSON files, never in source
 * code. Tests and fixtures are exempt.
 */
const root = fileURLToPath(new URL('../../../', import.meta.url));
const SOURCE_DIRS = ['apps/server/src', 'apps/web/src', 'packages/shared/src'];

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) return entry === '__fixtures__' ? [] : sourceFiles(path);
    return /\.(ts|tsx)$/.test(entry) && !/\.test\.tsx?$/.test(entry) ? [path] : [];
  });
}

describe('no hard-coded roles', () => {
  it('keeps character IDs and names out of the source code', () => {
    const libDir = join(root, 'config/roles');
    const terms = readdirSync(libDir)
      .filter((f) => f.endsWith('.json'))
      .flatMap((f) => {
        const parsed = parseRoleLibrary(JSON.parse(readFileSync(join(libDir, f), 'utf8')), {
          id: f,
        });
        return parsed.ok ? parsed.value.roles.flatMap((r) => [r.id, r.name]) : [];
      });
    expect(terms.length).toBeGreaterThan(0);

    const pattern = new RegExp(
      `\\b(${terms.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})\\b`,
      'i',
    );
    const offenders = SOURCE_DIRS.flatMap((dir) => sourceFiles(join(root, dir))).flatMap((file) => {
      const match = pattern.exec(readFileSync(file, 'utf8'));
      return match ? [`${file.slice(root.length)}: "${match[1]}"`] : [];
    });
    expect(offenders).toEqual([]);
  });
});
