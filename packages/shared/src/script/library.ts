import type { z } from 'zod';
import { normalizeId } from '../ids.js';
import {
  characterSchema,
  normalizeTeam,
  roleLibraryObjectSchema,
  scriptMetaSchema,
  type CharacterInput,
  type Edition,
  type LibraryJinx,
  type NightOrderSpecial,
  type Role,
  type RoleLibrary,
} from './schema.js';

export type ParseResult<T> =
  { ok: true; value: T; warnings: string[] } | { ok: false; errors: string[] };

export function formatIssues(issues: readonly z.core.$ZodIssue[], prefix = ''): string[] {
  return issues.map((issue) => {
    const path = issue.path.map(String).join('.');
    return `${prefix}${path ? `${path}: ` : ''}${issue.message}`;
  });
}

const ABSOLUTE_URL = /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i;

function resolveImage(image: string, baseUrl: string | undefined): string {
  if (!baseUrl || ABSOLUTE_URL.test(image) || image.startsWith('/')) return image;
  try {
    return new URL(image, baseUrl).href;
  } catch {
    return image;
  }
}

/** Converts a validated character into a {@link Role} (normalised id/team, resolved images). */
export function toRole(input: CharacterInput, imageBaseUrl?: string): Role {
  const { id, team, ability, image, jinxes, ...rest } = input;
  const role: Role = {
    ...rest,
    id: normalizeId(id),
    team: normalizeTeam(team),
    ability: ability ?? '',
  };
  if (image !== undefined) {
    role.image = Array.isArray(image)
      ? image.map((i) => resolveImage(i, imageBaseUrl))
      : resolveImage(image, imageBaseUrl);
  }
  if (jinxes) role.jinxes = jinxes.map((j) => ({ ...j, id: normalizeId(j.id) }));
  return role;
}

/**
 * Parses a role library file: either our library object format or a plain array of
 * characters (e.g. an exported homebrew script or a legacy `roles.json`).
 */
export function parseRoleLibrary(
  input: unknown,
  fallback: { id: string; name?: string },
): ParseResult<RoleLibrary> {
  const warnings: string[] = [];

  if (Array.isArray(input)) {
    const roles: Role[] = [];
    const errors: string[] = [];
    input.forEach((item, index) => {
      if (scriptMetaSchema.safeParse(item).success) return;
      const parsed = characterSchema.safeParse(item);
      if (!parsed.success) {
        errors.push(...formatIssues(parsed.error.issues, `[${index}] `));
        return;
      }
      roles.push(toRole(parsed.data));
    });
    if (errors.length > 0) return { ok: false, errors };
    const library = finalize(
      {
        id: fallback.id,
        name: fallback.name ?? fallback.id,
        priority: 0,
        editions: [],
        roles,
        nightOrderSpecials: [],
        jinxes: [],
        aliases: {},
      },
      warnings,
    );
    return { ok: true, value: library, warnings };
  }

  const parsed = roleLibraryObjectSchema.safeParse(input);
  if (!parsed.success) return { ok: false, errors: formatIssues(parsed.error.issues) };
  const data = parsed.data;

  const aliases: Record<string, string> = {};
  for (const [from, to] of Object.entries(data.aliases ?? {})) {
    aliases[normalizeId(from)] = normalizeId(to);
  }

  const library = finalize(
    {
      id: data.id,
      name: data.name,
      version: data.version,
      priority: data.priority ?? 0,
      editions: (data.editions ?? []).map((e) => ({
        ...e,
        id: normalizeId(e.id),
        roles: e.roles?.map(normalizeId),
      })),
      roles: data.roles.map((r) => toRole(r, data.imageBaseUrl)),
      nightOrderSpecials: (data.nightOrderSpecials ?? []).map((s) => ({
        ...s,
        id: normalizeId(s.id),
        image:
          s.image === undefined
            ? undefined
            : Array.isArray(s.image)
              ? s.image.map((i) => resolveImage(i, data.imageBaseUrl))
              : resolveImage(s.image, data.imageBaseUrl),
      })),
      jinxes: (data.jinxes ?? []).map((j) => ({ ...j, a: normalizeId(j.a), b: normalizeId(j.b) })),
      aliases,
    },
    warnings,
  );
  return { ok: true, value: library, warnings };
}

function finalize(library: RoleLibrary, warnings: string[]): RoleLibrary {
  const byId = new Map<string, Role>();
  for (const role of library.roles) {
    if (!role.id) {
      warnings.push(`Skipped a character with an empty id ("${role.name}")`);
      continue;
    }
    if (byId.has(role.id)) warnings.push(`Duplicate character id "${role.id}" (last one wins)`);
    byId.set(role.id, role);
  }
  for (const edition of library.editions) {
    for (const id of edition.roles ?? []) {
      const canonical = library.aliases[id] ?? id;
      if (!byId.has(canonical)) {
        warnings.push(`Edition "${edition.id}" references unknown character "${id}"`);
      }
    }
  }
  return { ...library, roles: [...byId.values()] };
}

// ---------------------------------------------------------------------------
// Merging
// ---------------------------------------------------------------------------

export type LibraryTier = 'room-library' | 'operator-library' | 'demo';
const TIER_RANK: Record<LibraryTier, number> = {
  demo: 0,
  'operator-library': 1,
  'room-library': 2,
};

export interface LibraryLayer {
  tier: LibraryTier;
  library: RoleLibrary;
}

export interface CatalogRole {
  role: Role;
  /** Highest-ranked tier/library that contributed to this role. */
  source: LibraryTier;
  libraryId: string;
}

export interface CatalogEdition extends Edition {
  libraryId: string;
}

/**
 * The merged view over several role libraries. Libraries are ranked by tier
 * (room > operator > demo), then by `priority`, then by load order; definitions with
 * the same ID are merged field by field with the higher-ranked library winning.
 */
export class RoleCatalog {
  private readonly roleMap = new Map<string, CatalogRole>();
  private readonly specialMap = new Map<string, NightOrderSpecial>();
  private readonly editionMap = new Map<string, CatalogEdition>();
  private readonly aliasMap = new Map<string, string>();
  private readonly jinxMap = new Map<string, LibraryJinx>();

  constructor(readonly layers: readonly LibraryLayer[]) {
    const ordered = layers
      .map((layer, index) => ({ layer, index }))
      .sort(
        (x, y) =>
          TIER_RANK[x.layer.tier] - TIER_RANK[y.layer.tier] ||
          x.layer.library.priority - y.layer.library.priority ||
          x.index - y.index,
      )
      .map((x) => x.layer);

    for (const { tier, library } of ordered) {
      for (const [from, to] of Object.entries(library.aliases)) this.aliasMap.set(from, to);
      for (const role of library.roles) {
        const prev = this.roleMap.get(role.id);
        this.roleMap.set(role.id, {
          role: prev ? { ...prev.role, ...role } : role,
          source: tier,
          libraryId: library.id,
        });
      }
      for (const special of library.nightOrderSpecials) {
        const prev = this.specialMap.get(special.id);
        this.specialMap.set(special.id, prev ? { ...prev, ...special } : special);
      }
      for (const edition of library.editions) {
        this.editionMap.set(edition.id, { ...edition, libraryId: library.id });
      }
      for (const jinx of library.jinxes) this.jinxMap.set(pairKey(jinx.a, jinx.b), jinx);
    }
  }

  /** Returns a new catalog with an additional layer (e.g. a per-room library). */
  with(layer: LibraryLayer | undefined): RoleCatalog {
    return layer ? new RoleCatalog([...this.layers, layer]) : this;
  }

  /** Normalises an ID and applies aliases. */
  canonicalId(id: string): string {
    const normalized = normalizeId(id);
    return this.aliasMap.get(normalized) ?? normalized;
  }

  get(id: string): CatalogRole | undefined {
    return this.roleMap.get(this.canonicalId(id));
  }

  getSpecial(id: string): NightOrderSpecial | undefined {
    return this.specialMap.get(this.canonicalId(id));
  }

  getEdition(id: string): CatalogEdition | undefined {
    return this.editionMap.get(normalizeId(id));
  }

  roles(): CatalogRole[] {
    return [...this.roleMap.values()];
  }

  editions(): CatalogEdition[] {
    return [...this.editionMap.values()];
  }

  nightOrderSpecials(): NightOrderSpecial[] {
    return [...this.specialMap.values()];
  }

  jinxes(): LibraryJinx[] {
    return [...this.jinxMap.values()];
  }
}

export function pairKey(a: string, b: string): string {
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}
