import type { SessionInfo } from '@townsquare/shared';

const sessionKey = (roomCode: string) => `tse:session:${roomCode}`;
const LAST_NAME_KEY = 'tse:lastName';

export function loadSession(roomCode: string): SessionInfo | undefined {
  try {
    const raw = localStorage.getItem(sessionKey(roomCode));
    if (!raw) return undefined;
    const value = JSON.parse(raw) as Partial<SessionInfo>;
    if (
      value.roomCode === roomCode &&
      typeof value.playerId === 'string' &&
      typeof value.sessionToken === 'string'
    ) {
      return value as SessionInfo;
    }
  } catch {
    // Corrupt entry: fall through and remove it.
  }
  localStorage.removeItem(sessionKey(roomCode));
  return undefined;
}

export function saveSession(session: SessionInfo): void {
  localStorage.setItem(sessionKey(session.roomCode), JSON.stringify(session));
}

export function clearSession(roomCode: string): void {
  localStorage.removeItem(sessionKey(roomCode));
}

export function loadLastName(): string {
  return localStorage.getItem(LAST_NAME_KEY) ?? '';
}

export function saveLastName(name: string): void {
  localStorage.setItem(LAST_NAME_KEY, name);
}
