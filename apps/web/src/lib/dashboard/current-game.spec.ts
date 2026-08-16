import { describe, expect, it } from 'vitest';
import { selectCurrentGames } from './current-game.ts';

interface ITestProgress {
  accountId: number;
  gameId: number;
  gameTitle: string;
}

const progress = (accountId: number, gameId: number, gameTitle: string): ITestProgress => ({
  accountId,
  gameId,
  gameTitle,
});

describe('selectCurrentGames', () => {
  it('prefers the game of the most recent achievement over the newest progress row', () => {
    // The meta-set is newest-first, exactly the case that used to win.
    const rows = [
      progress(1, 900, 'Achievement of the Week 2019 - Evergreen'),
      progress(1, 42, 'Chrono Trigger'),
    ];

    const selected = selectCurrentGames([1], rows, new Map([[1, 42]]));

    expect(selected.get(1)?.gameTitle).toBe('Chrono Trigger');
  });

  it('falls back to the newest progress row when the account has no achievement', () => {
    const rows = [progress(1, 900, 'Evergreen'), progress(1, 42, 'Chrono Trigger')];

    const selected = selectCurrentGames([1], rows, new Map());

    expect(selected.get(1)?.gameTitle).toBe('Evergreen');
  });

  it('falls back when the achievement names a game with no progress row', () => {
    // Happens while the progress fetch for a freshly touched game is still
    // pending — the card must not go blank in the meantime.
    const rows = [progress(1, 900, 'Evergreen')];

    const selected = selectCurrentGames([1], rows, new Map([[1, 42]]));

    expect(selected.get(1)?.gameTitle).toBe('Evergreen');
  });

  it('never borrows another account’s progress row for the same game', () => {
    const rows = [progress(2, 42, 'Chrono Trigger (other player)')];

    // Account 1 unlocked something in game 42 but has no row of its own yet.
    const selected = selectCurrentGames([1, 2], rows, new Map([[1, 42]]));

    expect(selected.has(1)).toBe(false);
    expect(selected.get(2)?.gameTitle).toBe('Chrono Trigger (other player)');
  });

  it('resolves each account independently', () => {
    const rows = [
      progress(1, 900, 'Evergreen'),
      progress(2, 900, 'Evergreen'),
      progress(1, 42, 'Chrono Trigger'),
      progress(2, 77, 'Super Metroid'),
    ];

    const selected = selectCurrentGames(
      [1, 2],
      rows,
      new Map([
        [1, 42],
        [2, 77],
      ]),
    );

    expect(selected.get(1)?.gameTitle).toBe('Chrono Trigger');
    expect(selected.get(2)?.gameTitle).toBe('Super Metroid');
  });

  it('omits an account with no progress at all', () => {
    const selected = selectCurrentGames([1], [], new Map([[1, 42]]));

    expect(selected.has(1)).toBe(false);
  });

  it('ignores accounts that are not tracked', () => {
    const rows = [progress(99, 42, 'Not Displayed')];

    const selected = selectCurrentGames([1], rows, new Map());

    expect(selected.size).toBe(0);
  });
});
