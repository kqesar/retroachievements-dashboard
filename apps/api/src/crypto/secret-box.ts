import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';

const VERSION = 1;
const IV_LENGTH = 12; // 96 bits, the size GCM is specified for
const TAG_LENGTH = 16;
const KEY_LENGTH = 32;

/**
 * AES-256-GCM envelope for third-party secrets (RetroAchievements API keys).
 *
 * Scope, stated honestly: this protects a leaked database file, volume snapshot
 * or backup — by far the most likely exposure on a personal VPS. It does *not*
 * protect against an attacker who holds the running server, because unattended
 * polling requires the process to decrypt without human involvement. See
 * docs/security.md.
 */
export class SecretBox {
  readonly #key: Buffer;

  constructor(masterSecret: string) {
    if (masterSecret.length < 32) {
      throw new Error('CREDENTIALS_SECRET must be at least 32 characters');
    }
    // HKDF separates the storage key from the configured secret, so the same
    // secret could later derive other keys for other purposes without reuse.
    this.#key = Buffer.from(
      hkdfSync(
        'sha256',
        Buffer.from(masterSecret),
        Buffer.alloc(0),
        'ra-dashboard:secret-box:v1',
        KEY_LENGTH,
      ),
    );
  }

  /**
   * `context` is authenticated but not encrypted. Binding a ciphertext to its
   * owner means a row copied onto another user fails to decrypt instead of
   * silently handing over someone else's key.
   */
  encrypt(plaintext: string, context: string): string {
    const iv = randomBytes(IV_LENGTH);
    const cipher = createCipheriv('aes-256-gcm', this.#key, iv);
    cipher.setAAD(Buffer.from(context, 'utf8'));

    const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();

    return Buffer.concat([Buffer.of(VERSION), iv, tag, ciphertext]).toString('base64url');
  }

  /** Returns null on any tampering, wrong context, or unknown version. */
  decrypt(envelope: string, context: string): string | null {
    try {
      const raw = Buffer.from(envelope, 'base64url');
      if (raw.length < 1 + IV_LENGTH + TAG_LENGTH) return null;
      if (raw[0] !== VERSION) return null;

      const iv = raw.subarray(1, 1 + IV_LENGTH);
      const tag = raw.subarray(1 + IV_LENGTH, 1 + IV_LENGTH + TAG_LENGTH);
      const ciphertext = raw.subarray(1 + IV_LENGTH + TAG_LENGTH);

      const decipher = createDecipheriv('aes-256-gcm', this.#key, iv);
      decipher.setAAD(Buffer.from(context, 'utf8'));
      decipher.setAuthTag(tag);

      return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
    } catch {
      // GCM authentication failure lands here — an expected outcome, not a bug.
      return null;
    }
  }
}

/** Context string binding an encrypted RA key to the account that owns it. */
export function raKeyContext(dashboardUserId: number): string {
  return `ra-api-key:user:${dashboardUserId}`;
}

/** Last four characters, for display. Never reveals enough to be useful. */
export function maskApiKey(apiKey: string): string {
  return `••••${apiKey.slice(-4)}`;
}
