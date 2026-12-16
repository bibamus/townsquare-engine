export * from './chat.js';
export * from './game.js';
export * from './grimoire.js';
export * from './ids.js';
export * from './protocol.js';
export * from './rooms.js';
export * from './script/index.js';
export * from './voice.js';

export const APP_NAME = 'Townsquare Engine';

export interface HealthResponse {
  status: 'ok';
  name: string;
  version: string;
}
