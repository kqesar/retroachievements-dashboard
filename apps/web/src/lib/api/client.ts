const DEFAULT_TIMEOUT_MS = 10_000;

export class ApiError extends Error {
  readonly status: number;
  readonly body: unknown;

  constructor(status: number, message: string, body: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.body = body;
  }
}

interface IRequestOptions extends Omit<RequestInit, 'body'> {
  body?: unknown;
  timeoutMs?: number;
}

/**
 * Single choke point for HTTP calls.
 *
 * `fetch` resolves on 4xx/5xx instead of rejecting, so every caller would
 * otherwise have to remember `res.ok`. Throwing here makes that impossible to
 * forget. Live data arrives over SSE, so this layer stays deliberately small —
 * see docs/architecture.md for the threshold that would justify Axios.
 */
export async function request<T>(path: string, options: IRequestOptions = {}): Promise<T> {
  const { body, timeoutMs = DEFAULT_TIMEOUT_MS, headers, ...rest } = options;

  const response = await fetch(`/api${path}`, {
    ...rest,
    // Session cookie is HttpOnly; it must ride along on every call.
    credentials: 'include',
    signal: options.signal ?? AbortSignal.timeout(timeoutMs),
    headers: {
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

  const payload = await parseBody(response);

  if (!response.ok) {
    if (response.status === 401) redirectToLogin();
    throw new ApiError(response.status, describeError(payload, response), payload);
  }

  return payload as T;
}

async function parseBody(response: Response): Promise<unknown> {
  if (response.status === 204) return null;
  const contentType = response.headers.get('content-type') ?? '';
  if (!contentType.includes('application/json')) return await response.text();
  try {
    return await response.json();
  } catch {
    return null;
  }
}

function describeError(payload: unknown, response: Response): string {
  if (payload && typeof payload === 'object' && 'message' in payload) {
    return String((payload as { message: unknown }).message);
  }
  return `${response.status} ${response.statusText}`;
}

function redirectToLogin(): void {
  if (globalThis.location?.pathname === '/login') return;
  const next = encodeURIComponent(globalThis.location.pathname + globalThis.location.search);
  globalThis.location.assign(`/login?next=${next}`);
}
