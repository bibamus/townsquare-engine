import { hasPublicReminders, type ChatMessage, type RoomState } from '@townsquare/shared';

/** Checks that a player only receives public chat and their own whispers. */
export function chatViolations(message: ChatMessage, playerId: string): string[] {
  if (message.channel === 'public') return [];
  if (message.senderId === playerId || message.recipientId === playerId) return [];
  return [`whisper ${message.id} between other players leaked (viewer ${playerId})`];
}

/**
 * Checks that a player's view contains nothing the player may not know. Returns a list of
 * human-readable violations (empty when the view is fine).
 */
export function playerViewViolations(state: RoomState, playerId: string): string[] {
  const violations: string[] = [];
  const fail = (msg: string) =>
    violations.push(`${msg} (phase ${state.game.phase}, viewer ${playerId})`);
  const roles = new Map(
    [...(state.setup.script?.roles ?? []), ...state.setup.tokens].map((r) => [r.id, r]),
  );
  const ended = state.game.phase === 'ended';
  const ownSeat = state.setup.seats.find((s) => s.playerId === playerId);

  if (state.setup.storyteller !== undefined) fail('storyteller setup view sent to a player');

  for (const seat of state.setup.seats) {
    if ('diesAtDawn' in seat) fail(`pending death of seat ${seat.id} leaked`);
  }
  for (const seat of ended ? [] : state.setup.seats) {
    // At the end of the game everyone sees the full grimoire.
    const own = seat.playerId === playerId;
    if ('drunk' in seat || 'poisoned' in seat) fail(`status markers of seat ${seat.id} leaked`);
    if (!own && seat.alignment !== undefined) fail(`alignment of seat ${seat.id} leaked`);
    if (!own && seat.roleId !== undefined && roles.get(seat.roleId)?.team !== 'traveller') {
      fail(`role of seat ${seat.id} leaked`);
    }
    if (seat.revealedRoleId !== undefined) fail(`reveal of seat ${seat.id} leaked`);
    for (const reminder of seat.reminders) {
      const role = reminder.roleId === null ? undefined : roles.get(reminder.roleId);
      if (!role || !hasPublicReminders(role)) fail(`private reminder on seat ${seat.id} leaked`);
    }
  }

  for (const message of state.game.info) {
    if (message.playerId !== playerId) fail(`info message ${message.id} for someone else leaked`);
    if (message.grimoire?.seats.some((s) => 'diesAtDawn' in s)) {
      fail(`pending death in grimoire snapshot ${message.id} leaked`);
    }
  }

  for (const nomination of state.game.nominations) {
    if (!nomination.hidden) continue;
    const foreign = Object.keys(nomination.hands).filter((id) => id !== ownSeat?.id);
    if (foreign.length > 0) fail(`hidden hands of nomination ${nomination.id} leaked`);
    if (nomination.status !== 'closed' && nomination.tally !== undefined) {
      fail(`tally of running hidden nomination ${nomination.id} leaked`);
    }
  }

  for (const invite of state.voice.invites) {
    if (invite.fromId !== playerId && invite.toId !== playerId) {
      fail(`voice invite ${invite.id} between other players leaked`);
    }
  }

  if (ended && state.setup.seats.some((s) => s.roleId === undefined)) {
    fail('the grimoire was not revealed at the end of the game');
  }
  return violations;
}
