import type { RoleCatalog } from './library.js';
import type { Role, ScriptMeta, Team } from './schema.js';

export type NightKind = 'firstNight' | 'otherNight';

export interface NightOrderEntry {
  id: string;
  name: string;
  /** `special` entries are steps such as dusk/minion info/dawn from `nightOrderSpecials`. */
  kind: 'role' | 'special';
  team?: Team;
  reminder: string;
}

export interface NightOrder {
  firstNight: NightOrderEntry[];
  otherNight: NightOrderEntry[];
}

const REMINDER_KEY = {
  firstNight: 'firstNightReminder',
  otherNight: 'otherNightReminder',
} as const;

/**
 * Builds the night order. An explicit `_meta.firstNight` / `_meta.otherNight` array
 * overrides the numeric `firstNight` / `otherNight` values of the characters.
 */
export function buildNightOrder(
  roles: readonly Role[],
  meta: ScriptMeta,
  catalog: RoleCatalog,
  warnings: string[],
): NightOrder {
  return {
    firstNight: buildNight('firstNight', roles, meta, catalog, warnings),
    otherNight: buildNight('otherNight', roles, meta, catalog, warnings),
  };
}

function buildNight(
  kind: NightKind,
  roles: readonly Role[],
  meta: ScriptMeta,
  catalog: RoleCatalog,
  warnings: string[],
): NightOrderEntry[] {
  const roleById = new Map(roles.map((r) => [r.id, r]));
  const roleEntry = (role: Role): NightOrderEntry => ({
    id: role.id,
    name: role.name,
    kind: 'role',
    team: role.team,
    reminder: role[REMINDER_KEY[kind]] ?? '',
  });

  const explicit = meta[kind];
  if (explicit) {
    const entries: NightOrderEntry[] = [];
    const seen = new Set<string>();
    for (const rawId of explicit) {
      const id = catalog.canonicalId(rawId);
      if (!id || seen.has(id)) continue;
      seen.add(id);
      const role = roleById.get(id);
      if (role) {
        entries.push(roleEntry(role));
        continue;
      }
      if (catalog.get(id)) {
        warnings.push(`_meta.${kind} lists "${rawId}", which is not on the script`);
        continue;
      }
      const special = catalog.getSpecial(id);
      entries.push({
        id,
        name: special?.name ?? rawId,
        kind: 'special',
        reminder: special?.[REMINDER_KEY[kind]] ?? '',
      });
    }
    return entries;
  }

  const numbered: { order: number; entry: NightOrderEntry }[] = [];
  for (const special of catalog.nightOrderSpecials()) {
    const order = special[kind];
    if (typeof order === 'number' && order > 0) {
      numbered.push({
        order,
        entry: {
          id: special.id,
          name: special.name,
          kind: 'special',
          reminder: special[REMINDER_KEY[kind]] ?? '',
        },
      });
    }
  }
  for (const role of roles) {
    const order = role[kind];
    if (typeof order === 'number' && order > 0) numbered.push({ order, entry: roleEntry(role) });
  }
  // Array.prototype.sort is stable, so ties keep specials first, then script order.
  return numbered.sort((a, b) => a.order - b.order).map((n) => n.entry);
}
