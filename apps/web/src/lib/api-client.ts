import type { ApiErrorResponse, ApiSuccessResponse } from '@opspulse/shared-types';

const API_BASE = import.meta.env.VITE_API_BASE_URL ?? '/api/v1';

let inMemoryAccessToken: string | null = null;
let refreshInFlight: Promise<string | null> | null = null;

export function setAccessToken(token: string | null): void {
  inMemoryAccessToken = token;
}

export function getAccessToken(): string | null {
  return inMemoryAccessToken;
}

export class ApiClientError extends Error {
  public readonly status: number;
  public readonly code: string;
  public readonly requestId?: string;
  public readonly details?: Array<{ field?: string; message: string; code?: string }>;

  constructor(
    status: number,
    code: string,
    message: string,
    requestId?: string,
    details?: Array<{ field?: string; message: string; code?: string }>,
  ) {
    super(message);
    this.status = status;
    this.code = code;
    this.requestId = requestId;
    this.details = details;
  }
}

async function attemptRefreshToken(): Promise<string | null> {
  if (refreshInFlight) {
    return refreshInFlight;
  }

  refreshInFlight = (async () => {
    try {
      const response = await fetch(`${API_BASE}/auth/refresh`, {
        method: 'POST',
        credentials: 'include',
      });
      if (!response.ok) {
        inMemoryAccessToken = null;
        return null;
      }
      const json = (await response.json()) as ApiSuccessResponse<{
        accessToken: string;
      }>;
      inMemoryAccessToken = json.data.accessToken;
      return json.data.accessToken;
    } catch {
      inMemoryAccessToken = null;
      return null;
    } finally {
      refreshInFlight = null;
    }
  })();

  return refreshInFlight;
}

export async function apiFetch<T, M = Record<string, unknown>>(
  path: string,
  options: RequestInit & { skipAuthRefresh?: boolean } = {},
): Promise<ApiSuccessResponse<T, M>> {
  const { skipAuthRefresh, headers: customHeaders, ...rest } = options;

  const makeRequest = async (token: string | null): Promise<Response> => {
    const headers = new Headers(customHeaders);
    if (!headers.has('Content-Type') && rest.body) {
      headers.set('Content-Type', 'application/json');
    }
    if (token) {
      headers.set('Authorization', `Bearer ${token}`);
    }

    return fetch(`${API_BASE}${path}`, {
      ...rest,
      headers,
      credentials: 'include',
    });
  };

  let response = await makeRequest(inMemoryAccessToken);

  if (response.status === 401 && !skipAuthRefresh) {
    const refreshed = await attemptRefreshToken();
    if (refreshed) {
      response = await makeRequest(refreshed);
    }
  }

  if (!response.ok) {
    let errorPayload: ApiErrorResponse | null = null;
    try {
      errorPayload = (await response.json()) as ApiErrorResponse;
    } catch {
      // Ignore non-JSON error bodies
    }

    throw new ApiClientError(
      response.status,
      errorPayload?.error?.code ?? 'HTTP_ERROR',
      errorPayload?.error?.message ?? `Request failed with status ${response.status}`,
      errorPayload?.error?.requestId,
      errorPayload?.error?.details,
    );
  }

  return (await response.json()) as ApiSuccessResponse<T, M>;
}

export interface SseClientHandlers {
  onOpen?: () => void;
  onEvent: (eventName: string, data: unknown) => void;
  onError?: (err: Error) => void;
}

export function openAuthorizedSseStream(
  path: string,
  handlers: SseClientHandlers,
): () => void {
  const controller = new AbortController();

  void (async () => {
    try {
      let token = inMemoryAccessToken;
      if (!token) {
        token = await attemptRefreshToken();
      }
      const headers = new Headers();
      if (token) {
        headers.set('Authorization', `Bearer ${token}`);
      }

      const response = await fetch(`${API_BASE}${path}`, {
        method: 'GET',
        headers,
        credentials: 'include',
        signal: controller.signal,
      });

      if (!response.ok || !response.body) {
        throw new Error(`SSE connection failed (HTTP ${response.status})`);
      }

      handlers.onOpen?.();

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (!controller.signal.aborted) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        let boundaryIdx = buffer.indexOf('\n\n');
        while (boundaryIdx !== -1) {
          const frame = buffer.slice(0, boundaryIdx);
          buffer = buffer.slice(boundaryIdx + 2);

          let eventName = 'message';
          const dataLines: string[] = [];
          for (const rawLine of frame.split('\n')) {
            if (rawLine.startsWith(':')) continue;
            if (rawLine.startsWith('event:')) {
              eventName = rawLine.slice(6).trim();
            } else if (rawLine.startsWith('data:')) {
              dataLines.push(rawLine.slice(5).trim());
            }
          }

          if (dataLines.length > 0) {
            try {
              const parsed = JSON.parse(dataLines.join('\n')) as unknown;
              handlers.onEvent(eventName, parsed);
            } catch {
              // Ignore non-JSON frame
            }
          }
          boundaryIdx = buffer.indexOf('\n\n');
        }
      }
    } catch (err) {
      if (!controller.signal.aborted) {
        handlers.onError?.(err instanceof Error ? err : new Error('SSE stream disconnected'));
      }
    }
  })();

  return () => {
    controller.abort();
  };
}
