import { apiErrorSchema } from '@ra-dashboard/contracts';
// Mirrors the shared contracts, which are built on the tree-shakable entry
// point; importing the classic one here would pull the full builder back in.
import type { ZodMiniType } from 'zod/mini';
import { PASSWORD_CHANGE_PATH } from '../router/guard.ts';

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

/**
 * Raised when the server answers with a payload the contract does not describe.
 *
 * Deliberately distinct from `ApiError`: that one means the server said no,
 * this one means the server said something we cannot trust. Callers handling
 * 4xx should not swallow a broken contract as if it were a business error.
 */
export class ContractError extends Error {
  readonly path: string;

  constructor(path: string, issues: string) {
    super(`Unexpected response shape from ${path}: ${issues}`);
    this.name = 'ContractError';
    this.path = path;
  }
}

interface IRequestOptions<T = unknown> extends Omit<RequestInit, 'body'> {
  body?: unknown;
  timeoutMs?: number;
  /**
   * Validates the response before it reaches the caller.
   *
   * Without it, `return payload as T` is an assertion nobody checks — which is
   * how a login response missing `raKeyStatus` reached the onboarding guard as
   * `undefined` and disabled it silently. TypeScript cannot help here: its
   * types are gone by the time this code runs.
   */
  schema?: ZodMiniType<T>;
}

/**
 * Single choke point for HTTP calls.
 *
 * `fetch` resolves on 4xx/5xx instead of rejecting, so every caller would
 * otherwise have to remember `res.ok`. Throwing here makes that impossible to
 * forget. Live data arrives over SSE, so this layer stays deliberately small —
 * see docs/architecture.md for the threshold that would justify Axios.
 */
export async function request<T>(path: string, options: IRequestOptions<T> = {}): Promise<T> {
  const { body, timeoutMs = DEFAULT_TIMEOUT_MS, headers, schema, ...rest } = options;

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
    if (response.status === 403 && isPasswordChangeRequired(payload)) redirectToPasswordChange();
    throw new ApiError(response.status, describeError(payload, response), payload);
  }

  if (!schema) return payload as T;

  const result = schema.safeParse(payload);
  if (!result.success) {
    // Only the paths and the reasons — never the received value. Responses
    // carry usernames and session details, and this string ends up in consoles
    // and error reports.
    const issues = result.error.issues
      .map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.code}`)
      .join(', ');
    throw new ContractError(path, issues);
  }
  return result.data;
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

/**
 * The status alone is not enough: a 403 also means "wrong current password" on
 * the change-password route, so only the contract's code identifies this one.
 */
function isPasswordChangeRequired(payload: unknown): boolean {
  const parsed = apiErrorSchema.safeParse(payload);
  return parsed.success && parsed.data.code === 'password_change_required';
}

/**
 * Normally unreachable, since the router guard keeps a flagged user on that
 * screen. It covers the client's copy of the session going stale. A full load
 * rather than an in-app navigation, like the 401 path: the session is re-read
 * from /auth/me, which is the server's word on the flag.
 */
function redirectToPasswordChange(): void {
  if (globalThis.location?.pathname === PASSWORD_CHANGE_PATH) return;
  const next = encodeURIComponent(globalThis.location.pathname + globalThis.location.search);
  globalThis.location.assign(`${PASSWORD_CHANGE_PATH}?next=${next}`);
}
