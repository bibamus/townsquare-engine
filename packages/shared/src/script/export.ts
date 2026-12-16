import type { ResolvedRole, ResolvedScript, ScriptEntry } from './resolve.js';
import { CHARACTER_KEYS, META_KEYS, normalizeTeam } from './schema.js';

export interface ExportOptions {
  /**
   * `original` (default) reproduces the uploaded script (IDs normalised, extra fields kept).
   * `full` writes every resolved character as a complete definition.
   */
  mode?: 'original' | 'full';
  /**
   * Only emit fields known to the official schema, and expand partial character
   * overrides into complete definitions, so the result validates against
   * `script-schema.json`.
   */
  strict?: boolean;
}

function pick(value: Record<string, unknown>, keys: readonly string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of keys) if (value[key] !== undefined) out[key] = value[key];
  return out;
}

function fullCharacter(role: ResolvedRole, strict: boolean): Record<string, unknown> {
  const rest: Record<string, unknown> = { ...role };
  delete rest.source;
  return strict ? pick(rest, CHARACTER_KEYS) : rest;
}

/** Exports a resolved script back to the botc.app / Script Tool JSON format. */
export function exportScript(script: ResolvedScript, options: ExportOptions = {}): unknown[] {
  const { mode = 'original', strict = false } = options;
  const roleById = new Map(script.roles.map((r) => [r.id, r]));

  const exportEntry = (entry: ScriptEntry): unknown => {
    if (entry.kind === 'meta') return strict ? pick(entry.value, META_KEYS) : entry.value;

    const id = entry.kind === 'id' ? entry.id : entry.value.id;
    const role = roleById.get(id);
    const expand =
      role !== undefined &&
      role.source !== 'placeholder' &&
      (mode === 'full' || (strict && entry.kind === 'character'));
    if (expand) return fullCharacter(role, strict);

    if (entry.kind === 'id') return entry.deprecatedObject ? { id } : id;
    const value: Record<string, unknown> = { ...entry.value };
    if (value.team === 'traveler') value.team = normalizeTeam('traveler');
    return strict ? pick(value, CHARACTER_KEYS) : value;
  };

  return script.entries.map(exportEntry);
}
