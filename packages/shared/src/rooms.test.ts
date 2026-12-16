import { describe, expect, it } from 'vitest';
import { createRoomRequestSchema, playerNameSchema, roomCodeSchema } from './rooms.js';

describe('playerNameSchema', () => {
  it('trims names', () => {
    expect(playerNameSchema.parse('  Alice  ')).toBe('Alice');
  });

  it.each(['', '   ', 'x'.repeat(25)])('rejects %j', (name) => {
    expect(playerNameSchema.safeParse(name).success).toBe(false);
  });
});

describe('roomCodeSchema', () => {
  it('normalises case and whitespace', () => {
    expect(roomCodeSchema.parse(' abc234 ')).toBe('ABC234');
  });

  it.each(['ABC23', 'ABC2345', 'ABC10O', 'AB-234'])('rejects %j', (code) => {
    expect(roomCodeSchema.safeParse(code).success).toBe(false);
  });
});

describe('createRoomRequestSchema', () => {
  it('requires a name', () => {
    expect(createRoomRequestSchema.safeParse({}).success).toBe(false);
  });
});
