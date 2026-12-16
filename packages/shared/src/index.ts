export * from './protocol.js';
export * from './rooms.js';

export const APP_NAME = 'Townsquare Engine';

export interface HealthResponse {
  status: 'ok';
  name: string;
  version: string;
}

/**
 * Normalises a character ID so legacy variants (`village_elder`, `Village Elder`)
 * match the official format (`villageelder`).
 */
export function normalizeId(id: string): string {
  return id.toLowerCase().replace(/[^a-z0-9]/g, '');
}
