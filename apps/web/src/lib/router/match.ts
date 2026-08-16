export interface IRouteMatch {
  path: string;
  params: Record<string, string>;
}

/**
 * Compiles a route pattern into a regex.
 *
 * Supports `:name` and optional `:name?` segments — deliberately no more than
 * that. If nested routes or typed params ever become necessary, the right move
 * is to reconsider SvelteKit rather than grow this file (see docs/development.md).
 */
export function compilePattern(pattern: string): { regex: RegExp; keys: string[] } {
  const keys: string[] = [];

  const source = pattern
    .split('/')
    .filter((segment) => segment.length > 0)
    .map((segment) => {
      if (!segment.startsWith(':')) return `/${escapeLiteral(segment)}`;

      const optional = segment.endsWith('?');
      keys.push(segment.slice(1, optional ? -1 : undefined));
      return optional ? '(?:/([^/]+))?' : '/([^/]+)';
    })
    .join('');

  return { regex: new RegExp(`^${source || '/'}/?$`), keys };
}

function escapeLiteral(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function matchRoute(pattern: string, pathname: string): IRouteMatch | null {
  const { regex, keys } = compilePattern(pattern);
  const result = regex.exec(pathname);
  if (!result) return null;

  const params: Record<string, string> = {};
  keys.forEach((key, index) => {
    const value = result[index + 1];
    if (value !== undefined) params[key] = decodeURIComponent(value);
  });

  return { path: pathname, params };
}

/** Finds the first matching pattern, in declaration order. */
export function resolveRoute<T extends { path: string }>(
  routes: readonly T[],
  pathname: string,
): { route: T; params: Record<string, string> } | null {
  for (const route of routes) {
    const matched = matchRoute(route.path, pathname);
    if (matched) return { route, params: matched.params };
  }
  return null;
}
