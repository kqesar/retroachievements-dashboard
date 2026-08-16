/**
 * Per-key token bucket.
 *
 * RetroAchievements quotas apply per API key, which is precisely why every
 * dashboard user brings their own: ten people means ten budgets instead of one
 * shared bottleneck. Each key therefore gets its own bucket.
 *
 * It also doubles as the signal for abuse detection — a key suddenly draining
 * its bucket is visible for free.
 */
export class TokenBucket {
  readonly #capacity: number;
  readonly #refillPerMs: number;
  #tokens: number;
  #lastRefill: number;

  constructor(capacity: number, refillPerSecond: number, now: number = Date.now()) {
    this.#capacity = capacity;
    this.#refillPerMs = refillPerSecond / 1000;
    this.#tokens = capacity;
    this.#lastRefill = now;
  }

  /** Consumes one token if available. Returns false when the caller must wait. */
  tryConsume(now: number = Date.now()): boolean {
    this.#refill(now);
    if (this.#tokens < 1) return false;
    this.#tokens -= 1;
    return true;
  }

  /** Milliseconds until a token frees up; 0 when one is available now. */
  msUntilAvailable(now: number = Date.now()): number {
    this.#refill(now);
    if (this.#tokens >= 1) return 0;
    return Math.ceil((1 - this.#tokens) / this.#refillPerMs);
  }

  get available(): number {
    return this.#tokens;
  }

  #refill(now: number): void {
    const elapsed = now - this.#lastRefill;
    if (elapsed <= 0) return;
    this.#tokens = Math.min(this.#capacity, this.#tokens + elapsed * this.#refillPerMs);
    this.#lastRefill = now;
  }
}

export class BucketRegistry {
  readonly #buckets = new Map<string, TokenBucket>();
  readonly #capacity: number;
  readonly #refillPerSecond: number;

  constructor(capacity = 8, refillPerSecond = 2) {
    this.#capacity = capacity;
    this.#refillPerSecond = refillPerSecond;
  }

  for(keyId: string, now: number = Date.now()): TokenBucket {
    let bucket = this.#buckets.get(keyId);
    if (!bucket) {
      bucket = new TokenBucket(this.#capacity, this.#refillPerSecond, now);
      this.#buckets.set(keyId, bucket);
    }
    return bucket;
  }

  /** Drops buckets for keys that no longer exist, keeping memory bounded. */
  retain(activeKeyIds: ReadonlySet<string>): void {
    for (const keyId of this.#buckets.keys()) {
      if (!activeKeyIds.has(keyId)) this.#buckets.delete(keyId);
    }
  }
}
