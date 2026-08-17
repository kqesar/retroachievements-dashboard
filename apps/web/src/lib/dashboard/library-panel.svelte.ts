/**
 * Whether the collapsed library panel is expanded on player cards.
 *
 * Module-level rather than per-card state: this is one preference — "do I want
 * library figures on my dashboard?" — not one per tracked account. Keeping it
 * inside each `<details>` meant toggling one card left its neighbours closed
 * until the next reload.
 */

const STORAGE_KEY = 'ra-dashboard.library-open';

let open = $state(globalThis.localStorage?.getItem(STORAGE_KEY) === 'true');

export function isLibraryPanelOpen(): boolean {
  return open;
}

export function setLibraryPanelOpen(next: boolean): void {
  if (next === open) return;
  open = next;
  globalThis.localStorage?.setItem(STORAGE_KEY, String(next));
}
