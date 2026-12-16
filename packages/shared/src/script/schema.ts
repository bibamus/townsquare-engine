import { z } from 'zod';

/**
 * Zod schemas for the botc.app / Script Tool script format and our role library format.
 *
 * These mirror the official `script-schema.json` structurally but are deliberately more
 * lenient (extra fields are preserved, legacy spellings accepted) so that any script that
 * works on botc.app also loads here. Concrete characters are never defined in code.
 */

export const TEAMS = [
  'townsfolk',
  'outsider',
  'minion',
  'demon',
  'traveller',
  'fabled',
  'loric',
] as const;
export type Team = (typeof TEAMS)[number];

/** Teams distributed via the setup table (the bag). */
export const BAG_TEAMS = ['townsfolk', 'outsider', 'minion', 'demon'] as const;
export type BagTeam = (typeof BAG_TEAMS)[number];
/** Characters that occupy a seat and can be handed out to players. */
export const SEAT_TEAMS: readonly Team[] = [...BAG_TEAMS, 'traveller'];
/** Non-player characters shown as grimoire tokens. */
export const TOKEN_TEAMS: readonly Team[] = ['fabled', 'loric'];

export type Alignment = 'good' | 'evil';
export function teamAlignment(team: Team): Alignment | undefined {
  if (team === 'townsfolk' || team === 'outsider') return 'good';
  if (team === 'minion' || team === 'demon') return 'evil';
  return undefined;
}

/** Accepts the legacy `traveler` spelling; normalise with {@link normalizeTeam}. */
export const teamInputSchema = z.enum([...TEAMS, 'traveler']);
export function normalizeTeam(team: z.infer<typeof teamInputSchema>): Team {
  return team === 'traveler' ? 'traveller' : team;
}

export const SPECIAL_TYPES = [
  'selection',
  'ability',
  'signal',
  'vote',
  'reveal',
  'player',
  'reminder',
] as const;
export const SPECIAL_NAMES = [
  'grimoire',
  'pointing',
  'ghost-votes',
  'distribute-roles',
  'bag-disabled',
  'bag-duplicate',
  'evil-duplicate',
  'good-duplicate',
  'multiplier',
  'hidden',
  'replace-character',
  'player',
  'card',
  'open-eyes',
  'public',
] as const;

/** Unknown types/names are accepted (forward compatibility) and reported as warnings. */
export const specialSchema = z.looseObject({
  type: z.string(),
  name: z.string(),
  value: z.union([z.string(), z.number()]).optional(),
  time: z.string().optional(),
  global: z.string().optional(),
});
export type Special = z.infer<typeof specialSchema>;

export const roleJinxSchema = z.looseObject({ id: z.string(), reason: z.string() });
export type RoleJinx = z.infer<typeof roleJinxSchema>;

const imageSchema = z.union([z.string(), z.array(z.string()).max(3)]);

/** Fields of a character except id/name/team/ability (all optional). */
const characterFields = {
  image: imageSchema.optional(),
  edition: z.string().optional(),
  flavor: z.string().optional(),
  firstNight: z.number().optional(),
  firstNightReminder: z.string().optional(),
  otherNight: z.number().optional(),
  otherNightReminder: z.string().optional(),
  reminders: z.array(z.string()).optional(),
  remindersGlobal: z.array(z.string()).optional(),
  setup: z.boolean().optional(),
  jinxes: z.array(roleJinxSchema).optional(),
  special: z.array(specialSchema).optional(),
};

/** The known character keys of the official schema (used for strict export). */
export const CHARACTER_KEYS: readonly string[] = [
  'id',
  'name',
  'image',
  'team',
  'edition',
  'ability',
  'flavor',
  'firstNight',
  'firstNightReminder',
  'otherNight',
  'otherNightReminder',
  'reminders',
  'remindersGlobal',
  'setup',
  'jinxes',
  'special',
];

export const META_KEYS: readonly string[] = [
  'id',
  'name',
  'author',
  'logo',
  'hideTitle',
  'background',
  'almanac',
  'bootlegger',
  'firstNight',
  'otherNight',
];

export const ID_MAX_LENGTH = 100;
const idSchema = z.string().trim().min(1, 'id must not be empty').max(ID_MAX_LENGTH);

/** A complete character definition (role library entry or homebrew script character). */
export const characterSchema = z.looseObject({
  id: idSchema,
  name: z.string().min(1),
  team: teamInputSchema,
  ability: z.string().optional(),
  ...characterFields,
});
export type CharacterInput = z.infer<typeof characterSchema>;

/**
 * A character object inside a script. Only `id` is required: objects without
 * `name`/`team` override or reference a library character (e.g. deprecated `{ "id": "x" }`).
 */
export const scriptCharacterSchema = z.looseObject({
  id: idSchema,
  name: z.string().optional(),
  team: teamInputSchema.optional(),
  ability: z.string().optional(),
  ...characterFields,
});
export type ScriptCharacterInput = z.infer<typeof scriptCharacterSchema>;

export const META_ID = '_meta';

export const scriptMetaSchema = z.looseObject({
  id: z.literal(META_ID),
  name: z.string().optional(),
  author: z.string().optional(),
  logo: z.string().optional(),
  hideTitle: z.boolean().optional(),
  background: z.string().optional(),
  almanac: z.string().optional(),
  bootlegger: z.array(z.string()).optional(),
  firstNight: z.array(z.string()).optional(),
  otherNight: z.array(z.string()).optional(),
});
export type ScriptMeta = z.infer<typeof scriptMetaSchema>;

/** Normalised character: legacy team spelling fixed, id normalised. Extra fields are kept. */
export interface Role {
  id: string;
  name: string;
  team: Team;
  ability: string;
  image?: string | string[];
  edition?: string;
  flavor?: string;
  firstNight?: number;
  firstNightReminder?: string;
  otherNight?: number;
  otherNightReminder?: string;
  reminders?: string[];
  remindersGlobal?: string[];
  setup?: boolean;
  jinxes?: RoleJinx[];
  special?: Special[];
  [extra: string]: unknown;
}

// ---------------------------------------------------------------------------
// Role library
// ---------------------------------------------------------------------------

export const nightOrderSpecialSchema = z.looseObject({
  id: idSchema,
  name: z.string().min(1),
  image: imageSchema.optional(),
  firstNight: z.number().optional(),
  firstNightReminder: z.string().optional(),
  otherNight: z.number().optional(),
  otherNightReminder: z.string().optional(),
});
export type NightOrderSpecial = z.infer<typeof nightOrderSpecialSchema>;

export const editionSchema = z.looseObject({
  id: idSchema,
  name: z.string().min(1),
  author: z.string().optional(),
  roles: z.array(z.string()).optional(),
});
export type Edition = z.infer<typeof editionSchema>;

export const libraryJinxSchema = z.looseObject({
  a: z.string(),
  b: z.string(),
  reason: z.string(),
});
export type LibraryJinx = z.infer<typeof libraryJinxSchema>;

export const roleLibraryObjectSchema = z.looseObject({
  $schema: z.string().optional(),
  id: idSchema,
  name: z.string().min(1),
  version: z.string().optional(),
  /** Higher wins when IDs collide between libraries of the same source tier. */
  priority: z.number().int().optional(),
  /** Base URL for relative `image` paths. */
  imageBaseUrl: z.string().optional(),
  editions: z.array(editionSchema).optional(),
  roles: z.array(characterSchema),
  nightOrderSpecials: z.array(nightOrderSpecialSchema).optional(),
  jinxes: z.array(libraryJinxSchema).optional(),
  /** Maps alternative/legacy IDs to the canonical ID. */
  aliases: z.record(z.string(), z.string()).optional(),
});

/** A role library is either an object (see above) or a plain array of characters. */
export const roleLibraryInputSchema = z.union([
  roleLibraryObjectSchema,
  z.array(z.union([scriptMetaSchema, characterSchema])),
]);

export interface RoleLibrary {
  id: string;
  name: string;
  version?: string;
  priority: number;
  editions: Edition[];
  roles: Role[];
  nightOrderSpecials: NightOrderSpecial[];
  jinxes: LibraryJinx[];
  /** Normalised alias → normalised canonical ID. */
  aliases: Record<string, string>;
}

// ---------------------------------------------------------------------------
// Rules
// ---------------------------------------------------------------------------

export const teamDistributionSchema = z.object({
  townsfolk: z.number().int().min(0),
  outsider: z.number().int().min(0),
  minion: z.number().int().min(0),
  demon: z.number().int().min(0),
});
export type TeamDistribution = z.infer<typeof teamDistributionSchema>;

export const setupTableSchema = z.object({
  $schema: z.string().optional(),
  description: z.string().optional(),
  rows: z
    .array(teamDistributionSchema.extend({ players: z.number().int().min(1) }))
    .min(1)
    .refine(
      (rows) => rows.every((r) => r.townsfolk + r.outsider + r.minion + r.demon === r.players),
      'Each row must add up to its player count',
    ),
});
export type SetupTable = z.infer<typeof setupTableSchema>;

export function lookupDistribution(
  table: SetupTable,
  players: number,
): TeamDistribution | undefined {
  const row = table.rows.find((r) => r.players === players);
  if (!row) return undefined;
  const { townsfolk, outsider, minion, demon } = row;
  return { townsfolk, outsider, minion, demon };
}

export function hasSpecial(role: Pick<Role, 'special'>, type: string, name: string): boolean {
  return role.special?.some((s) => s.type === type && s.name === name) ?? false;
}
