import { describe, expect, it } from 'vitest';
import { ROOM_CODE_ALPHABET, ROOM_CODE_LENGTH } from '@townsquare/shared';
import { RoomManager } from './room-manager.js';

const setup = (maxPlayers = 20) => {
  const manager = new RoomManager({ maxPlayers });
  const st = manager.createRoom('Story');
  return { manager, st, code: st.roomCode };
};

describe('RoomManager', () => {
  it('creates a room with the creator as storyteller', () => {
    const { manager, st, code } = setup();
    expect(code).toMatch(new RegExp(`^[${ROOM_CODE_ALPHABET}]{${ROOM_CODE_LENGTH}}$`));
    expect(st.sessionToken.length).toBeGreaterThanOrEqual(40);
    expect(manager.getState(code, st.playerId)).toEqual({
      code,
      storytellerId: st.playerId,
      maxPlayers: 20,
      participants: [{ id: st.playerId, name: 'Story', role: 'storyteller', connected: false }],
      setup: {
        script: null,
        seats: [],
        tokens: [],
        distribution: null,
        storyteller: { scriptWarnings: [], assignmentWarnings: [], roomLibrary: null },
      },
      game: {
        phase: 'setup',
        nightNumber: 0,
        dayNumber: 0,
        nominations: [],
        block: null,
        voteThreshold: 0,
        info: [],
      },
    });
  });

  it('generates unique room codes', () => {
    const manager = new RoomManager({ maxPlayers: 20 });
    const codes = new Set(Array.from({ length: 200 }, () => manager.createRoom('x').roomCode));
    expect(codes.size).toBe(200);
  });

  it('lets players join in order and resolves their sessions', () => {
    const { manager, code } = setup();
    const a = manager.joinRoom(code, 'Alice');
    const b = manager.joinRoom(code, 'Bob');
    expect(manager.getState(code, a.playerId).participants.map((p) => p.name)).toEqual([
      'Story',
      'Alice',
      'Bob',
    ]);
    expect(manager.resolveSession(b.sessionToken)).toEqual({
      roomCode: code,
      playerId: b.playerId,
    });
    expect(manager.getSummary(code)).toEqual({ code, playerCount: 2, maxPlayers: 20 });
    expect(a.sessionToken).not.toBe(b.sessionToken);
  });

  it('rejects unknown rooms, duplicate names and full rooms', () => {
    const { manager, code } = setup(1);
    expect(() => manager.joinRoom('ZZZZZZ', 'Alice')).toThrow(
      expect.objectContaining({ code: 'ROOM_NOT_FOUND' }),
    );
    expect(() => manager.joinRoom(code, ' story ')).toThrow(
      expect.objectContaining({ code: 'NAME_TAKEN' }),
    );
    manager.joinRoom(code, 'Alice');
    expect(() => manager.joinRoom(code, 'Bob')).toThrow(
      expect.objectContaining({ code: 'ROOM_FULL' }),
    );
  });

  it('tracks presence across multiple connections', () => {
    const { manager, st, code } = setup();
    const connected = () => manager.getState(code, st.playerId).participants[0]?.connected;
    manager.connect(code, st.playerId);
    manager.connect(code, st.playerId);
    manager.disconnect(code, st.playerId);
    expect(connected()).toBe(true);
    manager.disconnect(code, st.playerId);
    expect(connected()).toBe(false);
  });

  it('removes a leaving player and invalidates their session', () => {
    const { manager, code } = setup();
    const a = manager.joinRoom(code, 'Alice');
    expect(manager.leave(code, a.playerId)).toEqual({ roomClosed: false, affectedPlayerIds: [] });
    expect(manager.resolveSession(a.sessionToken)).toBeUndefined();
    expect(manager.disconnect(code, a.playerId)).toBe(false);
    // Name is free again.
    expect(() => manager.joinRoom(code, 'Alice')).not.toThrow();
  });

  it('closes the room when the storyteller leaves', () => {
    const { manager, st, code } = setup();
    const a = manager.joinRoom(code, 'Alice');
    expect(manager.leave(code, st.playerId)).toEqual({
      roomClosed: true,
      affectedPlayerIds: [a.playerId],
    });
    expect(manager.roomCount).toBe(0);
    expect(manager.resolveSession(a.sessionToken)).toBeUndefined();
    expect(manager.resolveSession(st.sessionToken)).toBeUndefined();
  });

  it('only allows the storyteller to kick other players', () => {
    const { manager, st, code } = setup();
    const a = manager.joinRoom(code, 'Alice');
    const b = manager.joinRoom(code, 'Bob');
    expect(() => manager.kick(code, a.playerId, b.playerId)).toThrow(
      expect.objectContaining({ code: 'FORBIDDEN' }),
    );
    expect(() => manager.kick(code, st.playerId, st.playerId)).toThrow(
      expect.objectContaining({ code: 'FORBIDDEN' }),
    );
    expect(() => manager.kick(code, st.playerId, 'nope')).toThrow(
      expect.objectContaining({ code: 'PLAYER_NOT_FOUND' }),
    );
    manager.kick(code, st.playerId, b.playerId);
    expect(manager.resolveSession(b.sessionToken)).toBeUndefined();
    expect(manager.getState(code, st.playerId).participants).toHaveLength(2);
  });

  it('gives every player a seat and restricts setup to the storyteller', () => {
    const { manager, st, code } = setup();
    const a = manager.joinRoom(code, 'Alice');
    const b = manager.joinRoom(code, 'Bob');
    const seats = () => manager.getState(code, st.playerId).setup.seats.map((s) => s.playerId);
    expect(seats()).toEqual([a.playerId, b.playerId]);
    manager.leave(code, a.playerId);
    expect(seats()).toEqual([b.playerId]);

    expect(() => manager.setupFor(code, b.playerId)).toThrow(
      expect.objectContaining({ code: 'FORBIDDEN' }),
    );
    expect(manager.setupFor(code, st.playerId)).toBeDefined();
    expect(manager.getState(code, b.playerId).setup.storyteller).toBeUndefined();
  });
});
