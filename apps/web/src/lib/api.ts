import type { ApiErrorResponse, ErrorCode, RoomSummary, SessionInfo } from '@townsquare/shared';

export class ApiError extends Error {
  constructor(
    readonly code: ErrorCode | 'NETWORK_ERROR',
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

async function request<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError('NETWORK_ERROR', 'Could not reach the server');
  }
  const data: unknown = await res.json().catch(() => undefined);
  if (!res.ok) {
    const error = (data as Partial<ApiErrorResponse> | undefined)?.error;
    throw new ApiError(
      error?.code ?? 'INTERNAL_ERROR',
      error?.message ?? `Request failed (${res.status})`,
    );
  }
  return data as T;
}

export const api = {
  createRoom: (name: string) => request<SessionInfo>('POST', '/api/rooms', { name }),
  getRoom: (code: string) => request<RoomSummary>('GET', `/api/rooms/${encodeURIComponent(code)}`),
  joinRoom: (code: string, name: string) =>
    request<SessionInfo>('POST', `/api/rooms/${encodeURIComponent(code)}/join`, { name }),
};
