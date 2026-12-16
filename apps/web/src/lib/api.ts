import type {
  ApiErrorResponse,
  ErrorCode,
  RoleCatalogResponse,
  RoomSummary,
  SessionInfo,
} from '@townsquare/shared';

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
  getRoles: () => request<RoleCatalogResponse>('GET', '/api/roles'),
};

/** Max size of scripts / role libraries loaded in the browser. */
export const MAX_JSON_BYTES = 5 * 1024 * 1024;

/**
 * Fetches a script or role library JSON in the browser (never via the server, so the
 * server cannot be abused to reach internal hosts). The remote host must allow CORS.
 */
export async function fetchJson(url: string): Promise<unknown> {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error('Invalid URL');
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Only http(s) URLs are supported');
  }
  let res: Response;
  try {
    res = await fetch(parsed, { headers: { Accept: 'application/json' } });
  } catch {
    throw new Error('Could not download the file (the host may not allow cross-origin requests)');
  }
  if (!res.ok) throw new Error(`Download failed (HTTP ${res.status})`);
  const text = await res.text();
  return parseJsonText(text);
}

export function parseJsonText(text: string): unknown {
  if (text.length > MAX_JSON_BYTES) throw new Error('The file is too large');
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new Error('The file is not valid JSON');
  }
}
