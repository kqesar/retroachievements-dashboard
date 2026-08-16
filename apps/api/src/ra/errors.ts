export type TRaErrorKind =
  /** The API key was rejected — the only kind that should mark a key invalid. */
  'unauthorized' | 'rate_limited' | 'not_found' | 'network' | 'unexpected';

export class RaApiError extends Error {
  readonly kind: TRaErrorKind;
  readonly status: number | null;

  constructor(kind: TRaErrorKind, message: string, status: number | null = null) {
    super(message);
    this.name = 'RaApiError';
    this.kind = kind;
    this.status = status;
  }

  /**
   * Transient failures must never downgrade a user's stored key: an outage
   * would otherwise flag every account as broken and stop polling entirely.
   */
  get invalidatesCredentials(): boolean {
    return this.kind === 'unauthorized';
  }

  get isRetryable(): boolean {
    return this.kind === 'network' || this.kind === 'rate_limited';
  }
}
