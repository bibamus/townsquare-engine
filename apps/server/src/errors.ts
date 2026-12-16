import type { ErrorCode } from '@townsquare/shared';

const STATUS_BY_CODE: Record<ErrorCode, number> = {
  VALIDATION_ERROR: 400,
  INVALID_SCRIPT: 400,
  INVALID_LIBRARY: 400,
  ROLE_NOT_FOUND: 404,
  SEAT_NOT_FOUND: 404,
  SETUP_FAILED: 409,
  INVALID_PHASE: 409,
  NOT_ALLOWED: 409,
  VOICE_UNAVAILABLE: 503,
  RATE_LIMITED: 429,
  SERVER_FULL: 503,
  INVALID_SESSION: 401,
  FORBIDDEN: 403,
  ROOM_NOT_FOUND: 404,
  PLAYER_NOT_FOUND: 404,
  NOT_FOUND: 404,
  NAME_TAKEN: 409,
  ROOM_FULL: 409,
  INTERNAL_ERROR: 500,
};

export class AppError extends Error {
  readonly status: number;

  constructor(
    readonly code: ErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'AppError';
    this.status = STATUS_BY_CODE[code];
  }

  toBody() {
    return { code: this.code, message: this.message };
  }
}
