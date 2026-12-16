import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { ResolvedRole, RoomState, Team } from '@townsquare/shared';

const REPO_ROOT = new URL('../../../../../', import.meta.url);

/** The bundled demo script (botc.app JSON), as a storyteller would upload it. */
export const demoScript: unknown[] = JSON.parse(
  readFileSync(fileURLToPath(new URL('config/scripts/demo.json', REPO_ROOT)), 'utf8'),
);

/** Edition of the bundled demo role library. */
export const DEMO_EDITION_ID = 'lanternvale';

/**
 * Characters of a team on the loaded script. Characters with special rules are skipped
 * unless `withSpecials` is set, so the tests do not depend on a particular character.
 */
export function rolesOfTeam(
  state: RoomState,
  team: Team,
  options: { withSpecials?: boolean } = {},
): ResolvedRole[] {
  const roles = state.setup.script?.roles ?? [];
  return roles.filter(
    (r) => r.team === team && (options.withSpecials || !r.special || r.special.length === 0),
  );
}
