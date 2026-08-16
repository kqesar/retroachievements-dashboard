export interface ICandidateKey {
  dashboardUserId: number;
  /** True when this account is that user's own primary RA account. */
  isOwner: boolean;
  status: 'valid' | 'invalid' | 'missing';
}

export interface ISelectedKey {
  dashboardUserId: number;
}

/**
 * Chooses which subscriber's API key polls a given RA account.
 *
 * An account followed by several people has several usable keys. The owner's is
 * preferred — it is their own account — and otherwise the load is spread
 * round-robin so no single subscriber's quota carries everyone.
 *
 * There is deliberately no system-wide fallback key: when every subscriber's
 * key is rejected the account simply stops being polled and its subscribers are
 * told. A shared fallback would mask the problem and push the cost onto a third
 * party. See docs/security.md.
 */
export function selectKey(
  candidates: readonly ICandidateKey[],
  rotationCounter: number,
): ISelectedKey | null {
  const usable = candidates.filter((candidate) => candidate.status === 'valid');
  if (usable.length === 0) return null;

  const owner = usable.find((candidate) => candidate.isOwner);
  if (owner) return { dashboardUserId: owner.dashboardUserId };

  const index = Math.abs(rotationCounter) % usable.length;
  // `usable` is non-empty, so this index always resolves.
  const chosen = usable[index] ?? usable[0];
  return chosen ? { dashboardUserId: chosen.dashboardUserId } : null;
}

/** True when nobody can poll this account any more and users need telling. */
export function isStranded(candidates: readonly ICandidateKey[]): boolean {
  return candidates.length > 0 && candidates.every((candidate) => candidate.status !== 'valid');
}
