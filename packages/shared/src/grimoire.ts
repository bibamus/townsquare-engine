import { hasSpecial, teamAlignment, type Alignment, type Role } from './script/index.js';

export const REMINDER_TEXT_MAX_LENGTH = 40;
export const MAX_REMINDERS_PER_SEAT = 20;

/** A reminder token placed on a seat. `roleId` is `null` for custom storyteller notes. */
export interface ReminderToken {
  id: string;
  roleId: string | null;
  text: string;
}

/** A player's private notes about a seat: the character they suspect and own reminder tokens. */
export interface SeatNote {
  roleId?: string;
  reminders: ReminderToken[];
}

export interface ReminderOption {
  roleId: string;
  text: string;
  /** From `remindersGlobal` (available even if the character is not in play). */
  global: boolean;
}

/** Characters with the `reminder`/`public` special have reminder tokens everyone can see. */
export function hasPublicReminders(role: Pick<Role, 'special'>): boolean {
  return hasSpecial(role, 'reminder', 'public');
}

export function isRoleReminder(role: Pick<Role, 'reminders' | 'remindersGlobal'>, text: string) {
  return (
    (role.reminders?.includes(text) ?? false) || (role.remindersGlobal?.includes(text) ?? false)
  );
}

/**
 * Reminder tokens the storyteller can place: `reminders` of the characters in play and
 * `remindersGlobal` of every character (deduplicated per character).
 */
export function reminderOptions(
  roles: readonly Role[],
  inPlay: ReadonlySet<string>,
): ReminderOption[] {
  const options: ReminderOption[] = [];
  for (const role of roles) {
    const seen = new Set<string>();
    const add = (text: string, global: boolean) => {
      if (seen.has(text)) return;
      seen.add(text);
      options.push({ roleId: role.id, text, global });
    };
    if (inPlay.has(role.id)) for (const text of role.reminders ?? []) add(text, false);
    for (const text of role.remindersGlobal ?? []) add(text, true);
  }
  return options;
}

/**
 * Picks the token image for a character. An `image` array holds the regular and flipped
 * alignment icons; for travellers it holds unaligned, good and evil icons.
 */
export function tokenImage(
  role: Pick<Role, 'image' | 'team'>,
  alignment?: Alignment,
): string | undefined {
  const { image } = role;
  if (!Array.isArray(image)) return image || undefined;
  if (role.team === 'traveller') {
    const index = alignment === 'good' ? 1 : alignment === 'evil' ? 2 : 0;
    return image[index] ?? image[0];
  }
  const natural = teamAlignment(role.team);
  const flipped = alignment !== undefined && natural !== undefined && alignment !== natural;
  return (flipped ? image[1] : undefined) ?? image[0];
}

/** The alignment a seat effectively has (an override, else the team's default). */
export function effectiveAlignment(
  role: Pick<Role, 'team'> | undefined,
  alignment?: Alignment,
): Alignment | undefined {
  return alignment ?? (role ? teamAlignment(role.team) : undefined);
}
