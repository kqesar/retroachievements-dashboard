import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PASSWORD_CHANGE_PATH } from '../router/guard.ts';
import { ApiError, request } from './client.ts';

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('request on a refused call', () => {
  const assign = vi.fn();

  beforeEach(() => {
    vi.stubGlobal('location', { pathname: '/history', search: '?player=1', assign });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    assign.mockReset();
  });

  it('sends the user to the password screen on a password_change_required refusal', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        jsonResponse(403, {
          code: 'password_change_required',
          message: 'Password change required',
        }),
      ),
    );

    await expect(request('/dashboard/snapshot')).rejects.toBeInstanceOf(ApiError);
    expect(assign).toHaveBeenCalledWith(
      `${PASSWORD_CHANGE_PATH}?next=${encodeURIComponent('/history?player=1')}`,
    );
  });

  // The change-password route answers a wrong current password with a plain
  // 403. Redirecting on the status alone would yank the user off the form.
  it('leaves any other 403 to the caller', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse(403, { message: 'Current password is incorrect' })),
    );

    const failure = request('/auth/change-password', { method: 'POST', body: {} });
    await expect(failure).rejects.toMatchObject({ status: 403 });
    expect(assign).not.toHaveBeenCalled();
  });
});
