import {
  formatIssues,
  pairKey,
  type LibraryTier,
  type ParseResult,
  type RoleCatalog,
} from './library.js';
import { buildNightOrder, type NightOrder } from './night-order.js';
import {
  META_ID,
  SPECIAL_NAMES,
  SPECIAL_TYPES,
  normalizeTeam,
  scriptCharacterSchema,
  scriptMetaSchema,
  type Role,
  type ScriptMeta,
} from './schema.js';

/** Generous upper bound (the official schema allows 201 items). */
export const MAX_SCRIPT_ITEMS = 500;
const OFFICIAL_MIN_ITEMS = 5;
const OFFICIAL_MAX_ITEMS = 201;
export const DEFAULT_SCRIPT_NAME = 'Custom Script';

export type RoleSource = LibraryTier | 'inline' | 'placeholder';

export interface ResolvedRole extends Role {
  /** Where the definition came from; `placeholder` for unknown IDs. */
  source: RoleSource;
}

/** Normalised script items in their original order, used for lossless export. */
export type ScriptEntry =
  | { kind: 'meta'; value: Record<string, unknown> }
  | { kind: 'id'; id: string; deprecatedObject: boolean }
  | { kind: 'character'; value: Record<string, unknown> & { id: string } };

export interface ScriptJinx {
  a: string;
  b: string;
  reason: string;
}

export interface ResolvedScript {
  meta: ScriptMeta & { name: string };
  /** In script order, without duplicates. */
  roles: ResolvedRole[];
  /** Jinxes where both characters are on the script. */
  jinxes: ScriptJinx[];
  nightOrder: NightOrder;
  warnings: string[];
  entries: ScriptEntry[];
}

const KNOWN_SPECIAL_TYPES = new Set<string>(SPECIAL_TYPES);
const KNOWN_SPECIAL_NAMES = new Set<string>(SPECIAL_NAMES);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Parses a botc.app / Script Tool script and resolves every entry against the role
 * catalog. Unknown IDs become placeholders (with a warning) instead of failing.
 */
export function resolveScript(input: unknown, catalog: RoleCatalog): ParseResult<ResolvedScript> {
  if (!Array.isArray(input)) {
    return { ok: false, errors: ['A script must be a JSON array'] };
  }
  if (input.length === 0) return { ok: false, errors: ['The script is empty'] };
  if (input.length > MAX_SCRIPT_ITEMS) {
    return { ok: false, errors: [`A script may contain at most ${MAX_SCRIPT_ITEMS} items`] };
  }

  const errors: string[] = [];
  const warnings: string[] = [];
  const rawEntries: ScriptEntry[] = [];

  input.forEach((item: unknown, index) => {
    const label = `Item ${index + 1}`;
    if (typeof item === 'string') {
      const id = catalog.canonicalId(item);
      if (!id) warnings.push(`${label}: ignored invalid character ID "${item}"`);
      else rawEntries.push({ kind: 'id', id, deprecatedObject: false });
      return;
    }
    if (!isPlainObject(item)) {
      errors.push(`${label}: must be a character ID string or an object`);
      return;
    }
    if (item.id === META_ID) {
      const parsed = scriptMetaSchema.safeParse(item);
      if (!parsed.success) errors.push(...formatIssues(parsed.error.issues, `${label} (_meta) `));
      else rawEntries.push({ kind: 'meta', value: parsed.data });
      return;
    }
    const parsed = scriptCharacterSchema.safeParse(item);
    if (!parsed.success) {
      const name = typeof item.id === 'string' ? ` (${item.id})` : '';
      errors.push(...formatIssues(parsed.error.issues, `${label}${name}: `));
      return;
    }
    const id = catalog.canonicalId(parsed.data.id);
    if (!id) {
      warnings.push(`${label}: ignored invalid character ID "${parsed.data.id}"`);
      return;
    }
    const keys = Object.keys(parsed.data);
    if (keys.length === 1) {
      rawEntries.push({ kind: 'id', id, deprecatedObject: true });
    } else {
      rawEntries.push({ kind: 'character', value: { ...parsed.data, id } });
    }
  });

  if (errors.length > 0) return { ok: false, errors };

  if (input.length < OFFICIAL_MIN_ITEMS || input.length > OFFICIAL_MAX_ITEMS) {
    warnings.push(
      `Official scripts have ${OFFICIAL_MIN_ITEMS}–${OFFICIAL_MAX_ITEMS} items; this one has ${input.length}`,
    );
  }

  let meta: ScriptMeta | undefined;
  const entries: ScriptEntry[] = [];
  const roles: ResolvedRole[] = [];
  const seen = new Set<string>();

  for (const entry of rawEntries) {
    if (entry.kind === 'meta') {
      if (meta) {
        warnings.push('Ignored a duplicate _meta entry');
        continue;
      }
      meta = entry.value as ScriptMeta;
      entries.push(entry);
      continue;
    }
    const id = entry.kind === 'id' ? entry.id : entry.value.id;
    if (seen.has(id)) {
      warnings.push(`Ignored duplicate character "${id}"`);
      continue;
    }
    seen.add(id);
    entries.push(entry);
    const role = resolveEntry(entry, catalog);
    if (role.source === 'placeholder') {
      warnings.push(`Unknown character "${id}" – added as a placeholder`);
    }
    for (const special of role.special ?? []) {
      if (!KNOWN_SPECIAL_TYPES.has(special.type) || !KNOWN_SPECIAL_NAMES.has(special.name)) {
        warnings.push(
          `Character "${id}" uses an unknown special feature (${special.type}/${special.name})`,
        );
      }
    }
    roles.push(role);
  }

  const resolvedMeta = {
    ...(meta ?? { id: META_ID }),
    name: meta?.name?.trim() || DEFAULT_SCRIPT_NAME,
  };
  return {
    ok: true,
    value: {
      meta: resolvedMeta,
      roles,
      jinxes: collectJinxes(roles, catalog),
      nightOrder: buildNightOrder(roles, resolvedMeta, catalog, warnings),
      warnings,
      entries,
    },
    warnings,
  };
}

function resolveEntry(
  entry: Exclude<ScriptEntry, { kind: 'meta' }>,
  catalog: RoleCatalog,
): ResolvedRole {
  const id = entry.kind === 'id' ? entry.id : entry.value.id;
  const library = catalog.get(id);

  if (entry.kind === 'id') {
    if (library) return { ...library.role, id, source: library.source };
    return placeholder(id, {});
  }

  const { team, jinxes, ...inline } = entry.value as Partial<Role> & { team?: string };
  const overrides: Partial<Role> = { ...inline, id };
  if (team !== undefined)
    overrides.team = normalizeTeam(team as Parameters<typeof normalizeTeam>[0]);
  if (jinxes) overrides.jinxes = jinxes.map((j) => ({ ...j, id: catalog.canonicalId(j.id) }));

  if (library) return { ...library.role, ...overrides, id, source: 'inline' };
  if (overrides.name && overrides.team) {
    return {
      ...overrides,
      id,
      name: overrides.name,
      team: overrides.team,
      ability: overrides.ability ?? '',
      source: 'inline',
    };
  }
  return placeholder(id, overrides);
}

function placeholder(id: string, partial: Partial<Role>): ResolvedRole {
  return {
    ...partial,
    id,
    name: partial.name || `Unknown (${id})`,
    team: partial.team ?? 'townsfolk',
    ability: partial.ability ?? '',
    source: 'placeholder',
  };
}

function collectJinxes(roles: readonly Role[], catalog: RoleCatalog): ScriptJinx[] {
  const onScript = new Set(roles.map((r) => r.id));
  const jinxes = new Map<string, ScriptJinx>();
  for (const role of roles) {
    for (const jinx of role.jinxes ?? []) {
      const other = catalog.canonicalId(jinx.id);
      const key = pairKey(role.id, other);
      if (other !== role.id && onScript.has(other) && !jinxes.has(key)) {
        jinxes.set(key, { a: role.id, b: other, reason: jinx.reason });
      }
    }
  }
  for (const jinx of catalog.jinxes()) {
    const a = catalog.canonicalId(jinx.a);
    const b = catalog.canonicalId(jinx.b);
    const key = pairKey(a, b);
    if (onScript.has(a) && onScript.has(b) && !jinxes.has(key)) {
      jinxes.set(key, { a, b, reason: jinx.reason });
    }
  }
  return [...jinxes.values()];
}
