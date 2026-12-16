import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { Ajv2020 } from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { describe, expect, it } from 'vitest';
import {
  RoleCatalog,
  exportScript,
  parseRoleLibrary,
  resolveScript,
  roleLibraryJsonSchema,
} from './index.js';

const root = new URL('../../../../', import.meta.url);
const readJson = (url: URL): unknown => JSON.parse(readFileSync(url, 'utf8'));

describe('role-library.schema.json', () => {
  it('is up to date (run `pnpm schema:generate`)', () => {
    const committed = readJson(new URL('config/schemas/role-library.schema.json', root));
    expect(committed).toEqual(roleLibraryJsonSchema());
  });

  it('accepts every bundled library', () => {
    const ajv = new Ajv2020({ strict: false });
    const validate = ajv.compile(roleLibraryJsonSchema());
    const dir = new URL('config/roles/', root);
    for (const file of readdirSync(dir).filter((f) => f.endsWith('.json'))) {
      expect(validate(readJson(new URL(file, dir))), file).toBe(true);
    }
  });
});

// The official schema is downloaded by `pnpm schema:fetch` (it cannot be vendored: the
// upstream repository has no license). Skipped when it has not been fetched.
const upstreamSchemaFile = new URL('.cache/script-schema.json', root);
const hasUpstreamSchema = existsSync(upstreamSchemaFile);

describe.skipIf(!hasUpstreamSchema)('official script-schema.json compatibility', () => {
  const ajv = new Ajv2020({ strict: false, allErrors: true });
  addFormats.default(ajv);
  const validate = hasUpstreamSchema ? ajv.compile(readJson(upstreamSchemaFile) as object) : null;

  const demo = parseRoleLibrary(readJson(new URL('config/roles/demo.json', root)), { id: 'demo' });
  if (!demo.ok) throw new Error(demo.errors.join('\n'));
  const catalog = new RoleCatalog([{ tier: 'demo', library: demo.value }]);

  const scripts: [string, URL][] = [
    ['config/scripts/demo.json', new URL('config/scripts/demo.json', root)],
    ...['homebrew.json', 'meta-night-order.json', 'legacy.json'].map((name): [string, URL] => [
      name,
      new URL(`./__fixtures__/${name}`, import.meta.url),
    ]),
  ];

  const expectValid = (data: unknown, label: string) => {
    const valid = validate!(data);
    expect(valid, `${label}: ${ajv.errorsText(validate!.errors)}`).toBe(true);
  };

  it.each(['config/scripts/demo.json', 'homebrew.json', 'meta-night-order.json'])(
    'input %s is valid against the official schema',
    (label) => expectValid(readJson(scripts.find(([l]) => l === label)![1]), label),
  );

  it.each(scripts)('strict exports of %s are valid against the official schema', (label, url) => {
    const resolved = resolveScript(readJson(url), catalog);
    if (!resolved.ok) throw new Error(resolved.errors.join('\n'));
    expectValid(exportScript(resolved.value, { strict: true }), `${label} (original)`);
    expectValid(exportScript(resolved.value, { strict: true, mode: 'full' }), `${label} (full)`);
  });

  it('rejects non-strict exports with extra fields (sanity check of the validator)', () => {
    const resolved = resolveScript(readJson(scripts[3]![1]), catalog);
    if (!resolved.ok) throw new Error(resolved.errors.join('\n'));
    expect(validate!(exportScript(resolved.value))).toBe(false);
  });
});
