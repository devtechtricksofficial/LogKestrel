import type { ApiError } from '@tailboard/shared';

export class RequestError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

type Params = Record<string, string | number | null | undefined>;

export function withParams(path: string, params: Params = {}): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) if (value != null) search.set(key, String(value));
  return search.size ? `/api${path}?${search}` : `/api${path}`;
}

async function request<T>(method: string, url: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, {
      method,
      signal: signal ?? null,
      ...(body !== undefined && {
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      }),
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new RequestError(0, 'offline', "Can't reach the Tailboard API. Check that it's running");
  }
  if (response.status === 204) return undefined as T;
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    const { code = 'unknown', message = `The server answered ${response.status}` } =
      (data as ApiError | null)?.error ?? {};
    throw new RequestError(response.status, code, message);
  }
  return data as T;
}

export const api = {
  get: <T>(path: string, params?: Params, signal?: AbortSignal) =>
    request<T>('GET', withParams(path, params), undefined, signal),
  post: <T>(path: string, body: unknown = {}) => request<T>('POST', withParams(path), body),
  put: <T>(path: string, body: unknown) => request<T>('PUT', withParams(path), body),
  delete: (path: string) => request<void>('DELETE', withParams(path)),
};
