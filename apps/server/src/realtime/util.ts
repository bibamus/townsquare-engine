import type { z } from 'zod';
import { AppError } from '../errors.js';

export const roomChannel = (code: string) => `room:${code}`;
export const playerChannel = (playerId: string) => `player:${playerId}`;

export function parsePayload<T extends z.ZodType>(schema: T, payload: unknown): z.infer<T> {
  const parsed = schema.safeParse(payload);
  if (!parsed.success) throw new AppError('VALIDATION_ERROR', 'Invalid payload');
  return parsed.data;
}
