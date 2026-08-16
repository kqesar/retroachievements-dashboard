import { describe, expect, it } from 'vitest';
import { maskApiKey, raKeyContext, SecretBox } from './secret-box.ts';

const SECRET = 'a'.repeat(48);
const OTHER_SECRET = 'b'.repeat(48);
const CONTEXT = raKeyContext(1);

describe('SecretBox', () => {
  it('round-trips a value', () => {
    const box = new SecretBox(SECRET);
    const sealed = box.encrypt('RA_API_KEY_VALUE', CONTEXT);
    expect(box.decrypt(sealed, CONTEXT)).toBe('RA_API_KEY_VALUE');
  });

  it('never leaves the plaintext visible in the envelope', () => {
    const box = new SecretBox(SECRET);
    const sealed = box.encrypt('SUPERSECRET', CONTEXT);
    expect(sealed).not.toContain('SUPERSECRET');
    expect(Buffer.from(sealed, 'base64url').toString('utf8')).not.toContain('SUPERSECRET');
  });

  it('produces a different envelope every time', () => {
    const box = new SecretBox(SECRET);
    // A fresh random IV per call: identical keys must not be correlatable
    // across rows by comparing ciphertexts.
    expect(box.encrypt('same', CONTEXT)).not.toBe(box.encrypt('same', CONTEXT));
  });

  it('handles unicode and empty values', () => {
    const box = new SecretBox(SECRET);
    expect(box.decrypt(box.encrypt('clé-éàü-🎮', CONTEXT), CONTEXT)).toBe('clé-éàü-🎮');
    expect(box.decrypt(box.encrypt('', CONTEXT), CONTEXT)).toBe('');
  });

  it('rejects a different master secret', () => {
    const sealed = new SecretBox(SECRET).encrypt('value', CONTEXT);
    expect(new SecretBox(OTHER_SECRET).decrypt(sealed, CONTEXT)).toBeNull();
  });

  it('rejects a mismatched context, so a row cannot be moved between users', () => {
    const box = new SecretBox(SECRET);
    const sealed = box.encrypt('value', raKeyContext(1));
    expect(box.decrypt(sealed, raKeyContext(2))).toBeNull();
  });

  it('rejects a tampered ciphertext', () => {
    const box = new SecretBox(SECRET);
    const raw = Buffer.from(box.encrypt('value', CONTEXT), 'base64url');
    const last = raw.length - 1;
    raw.writeUInt8(raw.readUInt8(last) ^ 0xff, last);
    expect(box.decrypt(raw.toString('base64url'), CONTEXT)).toBeNull();
  });

  it('rejects a tampered authentication tag', () => {
    const box = new SecretBox(SECRET);
    const raw = Buffer.from(box.encrypt('value', CONTEXT), 'base64url');
    raw.writeUInt8(raw.readUInt8(14) ^ 0xff, 14); // inside the tag, which starts at offset 13
    expect(box.decrypt(raw.toString('base64url'), CONTEXT)).toBeNull();
  });

  it('rejects an unknown envelope version', () => {
    const box = new SecretBox(SECRET);
    const raw = Buffer.from(box.encrypt('value', CONTEXT), 'base64url');
    raw[0] = 99;
    expect(box.decrypt(raw.toString('base64url'), CONTEXT)).toBeNull();
  });

  it('rejects malformed input without throwing', () => {
    const box = new SecretBox(SECRET);
    expect(box.decrypt('', CONTEXT)).toBeNull();
    expect(box.decrypt('not-base64!!!', CONTEXT)).toBeNull();
    expect(box.decrypt('AAAA', CONTEXT)).toBeNull();
  });

  it('refuses a master secret that is too short to be safe', () => {
    expect(() => new SecretBox('too-short')).toThrow(/at least 32/);
  });
});

describe('maskApiKey', () => {
  it('reveals only the last four characters', () => {
    expect(maskApiKey('abcdefghij3f2a')).toBe('••••3f2a');
  });
});
