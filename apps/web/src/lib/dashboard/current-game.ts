interface IAccountGame {
  accountId: number;
  gameId: number;
}

/**
 * Chooses the game to display on each player's card.
 *
 * The obvious answer — the most recently updated progress row — is wrong in
 * practice. The poller refreshes progress for every game an unlock touches, and
 * RetroAchievements meta-sets ("Achievement of the Week - Evergreen") are
 * touched constantly without anyone playing them, so they win the
 * "latest updated" race and the card names a game the player never launched.
 *
 * The last achievement actually earned is the honest signal, so it picks the
 * game. The most recently updated row stays as the fallback: an account whose
 * last unlock has scrolled out of the capped ticker, or one with no achievement
 * yet, still shows something rather than nothing.
 *
 * @param progress Ordered most-recently-updated first.
 * @param lastAchievementGameId Game of each account's most recent achievement.
 */
export function selectCurrentGames<TProgress extends IAccountGame>(
  accountIds: readonly number[],
  progress: readonly TProgress[],
  lastAchievementGameId: ReadonlyMap<number, number>,
): Map<number, TProgress> {
  const latestPerAccount = new Map<number, TProgress>();
  const byAccountAndGame = new Map<string, TProgress>();

  for (const entry of progress) {
    const key = `${entry.accountId}:${entry.gameId}`;
    // Keep the first occurrence: the list is already newest-first.
    if (!byAccountAndGame.has(key)) byAccountAndGame.set(key, entry);
    if (!latestPerAccount.has(entry.accountId)) latestPerAccount.set(entry.accountId, entry);
  }

  const selected = new Map<number, TProgress>();

  for (const accountId of accountIds) {
    const playedGameId = lastAchievementGameId.get(accountId);
    const played =
      playedGameId === undefined ? undefined : byAccountAndGame.get(`${accountId}:${playedGameId}`);

    const chosen = played ?? latestPerAccount.get(accountId);
    if (chosen) selected.set(accountId, chosen);
  }

  return selected;
}
