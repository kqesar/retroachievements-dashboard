import { describe, expect, it } from 'vitest';
import { shouldAutoAcknowledge } from './live-seen.ts';

describe('shouldAutoAcknowledge', () => {
  it('acknowledges a live unlock watched with nothing pending', () => {
    expect(shouldAutoAcknowledge({ isLive: true, watching: true, unreadCount: 0 })).toBe(true);
  });

  it('counts the unlock as missed when the user is elsewhere', () => {
    expect(shouldAutoAcknowledge({ isLive: true, watching: false, unreadCount: 0 })).toBe(false);
  });

  it('never auto-sees a replayed backlog', () => {
    expect(shouldAutoAcknowledge({ isLive: false, watching: true, unreadCount: 0 })).toBe(false);
  });

  it('keeps counting once something is pending, so older unlocks are not swallowed', () => {
    expect(shouldAutoAcknowledge({ isLive: true, watching: true, unreadCount: 1 })).toBe(false);
  });
});
