import { describe, expect, it } from 'vitest';
import { BucketRegistry, TokenBucket } from './token-bucket.ts';

const T0 = 1_000_000;

describe('TokenBucket', () => {
  it('starts full', () => {
    const bucket = new TokenBucket(5, 1, T0);
    for (let i = 0; i < 5; i += 1) expect(bucket.tryConsume(T0)).toBe(true);
    expect(bucket.tryConsume(T0)).toBe(false);
  });

  it('refills over time at the configured rate', () => {
    const bucket = new TokenBucket(2, 2, T0);
    bucket.tryConsume(T0);
    bucket.tryConsume(T0);
    expect(bucket.tryConsume(T0)).toBe(false);

    // 2 tokens per second, so 500ms buys exactly one.
    expect(bucket.tryConsume(T0 + 500)).toBe(true);
  });

  it('never refills past capacity', () => {
    const bucket = new TokenBucket(3, 10, T0);
    bucket.tryConsume(T0);
    expect(bucket.tryConsume(T0 + 60_000)).toBe(true);
    expect(bucket.available).toBeLessThanOrEqual(3);
  });

  it('reports how long the caller must wait', () => {
    const bucket = new TokenBucket(1, 1, T0);
    expect(bucket.msUntilAvailable(T0)).toBe(0);
    bucket.tryConsume(T0);
    expect(bucket.msUntilAvailable(T0)).toBeGreaterThan(0);
    expect(bucket.msUntilAvailable(T0)).toBeLessThanOrEqual(1000);
  });

  it('ignores a clock that moves backwards', () => {
    const bucket = new TokenBucket(2, 1, T0);
    bucket.tryConsume(T0);
    expect(() => bucket.tryConsume(T0 - 10_000)).not.toThrow();
    expect(bucket.available).toBeLessThanOrEqual(2);
  });
});

describe('BucketRegistry', () => {
  it('gives each key its own budget', () => {
    // Quotas are per API key, so one user exhausting theirs must not throttle
    // anybody else.
    const registry = new BucketRegistry(1, 1);
    expect(registry.for('user-1', T0).tryConsume(T0)).toBe(true);
    expect(registry.for('user-1', T0).tryConsume(T0)).toBe(false);
    expect(registry.for('user-2', T0).tryConsume(T0)).toBe(true);
  });

  it('returns the same bucket for a given key', () => {
    const registry = new BucketRegistry(2, 1);
    expect(registry.for('user-1', T0)).toBe(registry.for('user-1', T0));
  });

  it('drops buckets for keys that no longer exist', () => {
    const registry = new BucketRegistry(1, 1);
    const before = registry.for('gone', T0);
    before.tryConsume(T0);

    registry.retain(new Set(['still-here']));

    // A fresh bucket, so the drained state is gone with the removed key.
    expect(registry.for('gone', T0).tryConsume(T0)).toBe(true);
  });
});
