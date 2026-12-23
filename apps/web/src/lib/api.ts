import type { ApiError } from '@logkestrel/shared';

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

/** Reads a server-sent event stream from a POST, which EventSource can't send. */
export async function* postStream(
  path: string,
  body: unknown,
): AsyncGenerator<{ event: string; data: unknown }> {
  const response = await send('POST', withParams(path), body);
  if (!response.ok) throw await toError(response);
  if (!response.body) return;
  let buffer = '';
  for await (const chunk of readText(response.body)) {
    buffer += chunk;
    const messages = buffer.split('\n\n');
    buffer = messages.pop() ?? '';
    for (const message of messages) {
      const event = /^event: (.*)$/m.exec(message)?.[1];
      const data = /^data: (.*)$/m.exec(message)?.[1];
      if (event && data) yield { event, data: JSON.parse(data) };
    }
  }
}

/** Safari can't iterate a ReadableStream directly yet. */
async function* readText(stream: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return;
    yield decoder.decode(value, { stream: true });
  }
}

async function send(method: string, url: string, body?: unknown, signal?: AbortSignal): Promise<Response> {
  try {
    return await fetch(url, {
      method,
      signal: signal ?? null,
      ...(body !== undefined && {
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      }),
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new RequestError(0, 'offline', "Can't reach the LogKestrel API. Check that it's running");
  }
}

async function toError(response: Response): Promise<RequestError> {
  const data = (await response.json().catch(() => null)) as ApiError | null;
  const { code = 'unknown', message = `The server answered ${response.status}` } = data?.error ?? {};
  return new RequestError(response.status, code, message);
}

async function request<T>(method: string, url: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  const response = await send(method, url, body, signal);
  if (response.status === 204) return undefined as T;
  if (!response.ok) throw await toError(response);
  return (await response.json()) as T;
}

export const api = {
  get: <T>(path: string, params?: Params, signal?: AbortSignal) =>
    request<T>('GET', withParams(path, params), undefined, signal),
  post: <T>(path: string, body: unknown = {}) => request<T>('POST', withParams(path), body),
  put: <T>(path: string, body: unknown) => request<T>('PUT', withParams(path), body),
  delete: (path: string) => request<void>('DELETE', withParams(path)),
};
