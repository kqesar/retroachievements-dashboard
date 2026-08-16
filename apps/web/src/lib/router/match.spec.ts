import { describe, expect, it } from 'vitest';
import { matchRoute, resolveRoute } from './match.ts';

describe('matchRoute', () => {
  it('matches a static route', () => {
    expect(matchRoute('/dashboard', '/dashboard')).toEqual({ path: '/dashboard', params: {} });
  });

  it('tolerates a trailing slash', () => {
    expect(matchRoute('/dashboard', '/dashboard/')).not.toBeNull();
  });

  it('matches the root', () => {
    expect(matchRoute('/', '/')).not.toBeNull();
  });

  it('rejects a different path', () => {
    expect(matchRoute('/dashboard', '/history')).toBeNull();
  });

  it('rejects a deeper path', () => {
    expect(matchRoute('/dashboard', '/dashboard/extra')).toBeNull();
  });

  it('captures a required parameter', () => {
    expect(matchRoute('/history/:username', '/history/kqesar')?.params).toEqual({
      username: 'kqesar',
    });
  });

  it('requires a required parameter to be present', () => {
    expect(matchRoute('/history/:username', '/history')).toBeNull();
  });

  it('matches an optional parameter both ways', () => {
    expect(matchRoute('/history/:username?', '/history')?.params).toEqual({});
    expect(matchRoute('/history/:username?', '/history/kqesar')?.params).toEqual({
      username: 'kqesar',
    });
  });

  it('decodes percent-encoded parameters', () => {
    expect(matchRoute('/history/:username', '/history/foo%20bar')?.params).toEqual({
      username: 'foo bar',
    });
  });

  it('does not let a parameter swallow a slash', () => {
    expect(matchRoute('/history/:username', '/history/a/b')).toBeNull();
  });
});

describe('resolveRoute', () => {
  const routes = [
    { path: '/' },
    { path: '/login' },
    { path: '/history/:username?' },
    { path: '/:rest' },
  ] as const;

  it('returns the first match in declaration order', () => {
    expect(resolveRoute(routes, '/login')?.route.path).toBe('/login');
  });

  it('falls through to a catch-all for unknown paths', () => {
    expect(resolveRoute(routes, '/nope')?.route.path).toBe('/:rest');
  });

  it('exposes the captured params', () => {
    expect(resolveRoute(routes, '/history/kqesar')?.params).toEqual({ username: 'kqesar' });
  });

  it('returns null when nothing matches', () => {
    expect(resolveRoute([{ path: '/only' }], '/other')).toBeNull();
  });
});
