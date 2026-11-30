export interface ILiveSeenContext {
  /** Newer than the snapshot; a replayed backlog is never auto-seen. */
  isLive: boolean;
  /** Tab visible and window focused: the user is looking at the feed. */
  watching: boolean;
  /** Unlocks currently counted as missed. */
  unreadCount: number;
}

/**
 * Whether a freshly received unlock should advance the read marker instead of
 * counting as missed.
 *
 * The marker is a single cursor: moving it to this unlock also marks everything
 * before it as seen. That is only honest when nothing older is still pending,
 * hence the `unreadCount === 0` condition. Otherwise the unlock counts as missed
 * and the user catches up explicitly.
 */
export function shouldAutoAcknowledge({
  isLive,
  watching,
  unreadCount,
}: ILiveSeenContext): boolean {
  return isLive && watching && unreadCount === 0;
}
