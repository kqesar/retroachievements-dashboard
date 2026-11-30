/**
 * System notification banners for live unlocks.
 *
 * The chime in `sound.ts` is audible but ephemeral: it tells you *something*
 * happened, never what. A banner carries the badge, the achievement and the
 * game, and survives long enough to read — which is the whole point when the
 * dashboard is not the window you are looking at.
 */

const STORAGE_KEY = 'ra-dashboard.notifications';

export type TNotificationState = 'unsupported' | 'default' | 'granted' | 'denied';

export interface IUnlockNotification {
  key: string;
  title: string;
  points: number;
  badgeName: string | null;
  gameTitle: string;
  /** Empty, or omitted, when the unlock is the viewer's own. */
  username?: string;
}

export function notificationState(): TNotificationState {
  if (!('Notification' in globalThis)) return 'unsupported';
  return Notification.permission;
}

/**
 * Whether the user *wants* banners, which is not the same question as whether
 * the browser allows them.
 *
 * Keeping the two apart is what lets someone silence the dashboard for an
 * evening without revoking a site permission they would then have to dig out of
 * the browser's settings to restore.
 */
export function isNotificationsEnabled(): boolean {
  return globalThis.localStorage?.getItem(STORAGE_KEY) === 'true';
}

export function setNotificationsEnabled(enabled: boolean): void {
  globalThis.localStorage?.setItem(STORAGE_KEY, String(enabled));
}

/**
 * Asks the browser for permission, and records the answer as a preference.
 *
 * Must be called from a click handler: browsers reject
 * `Notification.requestPermission()` outside a user gesture, and a rejection
 * here is indistinguishable from the user saying no.
 */
export async function requestNotifications(): Promise<TNotificationState> {
  if (!('Notification' in globalThis)) return 'unsupported';

  try {
    const permission = await Notification.requestPermission();
    setNotificationsEnabled(permission === 'granted');
    return permission;
  } catch {
    return notificationState();
  }
}

/**
 * True when the dashboard is not the thing the user is currently looking at.
 * Its negation is what "watching" means everywhere else (see `live-seen.ts`).
 *
 * `visibilityState` alone is not enough: a tab can be visible in a window that
 * sits behind the emulator, which is exactly the situation a banner exists for.
 */
export function isBackgrounded(): boolean {
  return document.visibilityState === 'hidden' || !document.hasFocus();
}

/**
 * Raises one banner for an unlock, if the user asked for them and is looking
 * elsewhere.
 *
 * Deliberately silent: `playUnlockChime()` already fired for this same unlock,
 * and letting the OS add its own alert sound means every achievement makes two
 * noises.
 */
export function notifyUnlock(unlock: IUnlockNotification, onClick: () => void): void {
  if (!isNotificationsEnabled() || notificationState() !== 'granted') return;
  if (!isBackgrounded()) return;

  const details = unlock.username
    ? `${unlock.gameTitle} · ${unlock.username} · +${unlock.points}`
    : `${unlock.gameTitle} · +${unlock.points}`;

  try {
    const notification = new Notification(unlock.title, {
      body: details,
      icon: unlock.badgeName
        ? `https://media.retroachievements.org/Badge/${unlock.badgeName}.png`
        : undefined,
      // The unlock's natural key, so a replayed event replaces its banner
      // instead of stacking a second identical one.
      tag: unlock.key,
      silent: true,
    });

    notification.onclick = () => {
      globalThis.focus();
      notification.close();
      onClick();
    };
  } catch {
    // A banner is a nicety; never let it break the dashboard.
  }
}
