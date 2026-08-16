import type { IStoredEvent } from './store.ts';

export interface ISseConnection {
  dashboardUserId: number;
  /** Accounts this connection is allowed to receive events for. */
  accountIds: Set<number>;
  write: (chunk: string) => boolean;
  close: () => void;
}

/** Bounded on purpose: an unbounded connection map is a memory leak on 2 GB. */
const MAX_CONNECTIONS = 64;
const HEARTBEAT_MS = 25_000;

/**
 * In-process fan-out for Server-Sent Events.
 *
 * Deliberately not backed by Redis: a single API instance is the design, and a
 * broker would cost more RAM than the whole application. The trade-off is that
 * the app does not scale horizontally — documented in docs/architecture.md.
 */
export class SseHub {
  readonly #connections = new Set<ISseConnection>();
  #heartbeat: NodeJS.Timeout | null = null;

  get size(): number {
    return this.#connections.size;
  }

  /** Returns false when the connection cap is reached. */
  add(connection: ISseConnection): boolean {
    if (this.#connections.size >= MAX_CONNECTIONS) return false;

    this.#connections.add(connection);
    this.#ensureHeartbeat();
    return true;
  }

  remove(connection: ISseConnection): void {
    this.#connections.delete(connection);
    if (this.#connections.size === 0 && this.#heartbeat) {
      clearInterval(this.#heartbeat);
      this.#heartbeat = null;
    }
  }

  /**
   * Writes an event only to connections subscribed to the account it concerns.
   * Account-less events (poller status) go to everyone.
   */
  broadcast(event: IStoredEvent): void {
    const frame = formatFrame(event);

    for (const connection of this.#connections) {
      if (event.raAccountId !== null && !connection.accountIds.has(event.raAccountId)) continue;
      if (!connection.write(frame)) this.#drop(connection);
    }
  }

  /** Applies a subscription change without forcing the client to reconnect. */
  updateSubscriptions(dashboardUserId: number, accountIds: Set<number>): void {
    for (const connection of this.#connections) {
      if (connection.dashboardUserId === dashboardUserId) {
        connection.accountIds = new Set(accountIds);
      }
    }
  }

  closeAll(): void {
    for (const connection of this.#connections) connection.close();
    this.#connections.clear();
    if (this.#heartbeat) {
      clearInterval(this.#heartbeat);
      this.#heartbeat = null;
    }
  }

  #drop(connection: ISseConnection): void {
    this.#connections.delete(connection);
    try {
      connection.close();
    } catch {
      // Already torn down by the client; nothing to do.
    }
  }

  /**
   * Comment-only keep-alive. Without it, an idle stream is silently dropped by
   * nginx (or any intermediary) long before anything interesting happens.
   */
  #ensureHeartbeat(): void {
    if (this.#heartbeat) return;
    this.#heartbeat = setInterval(() => {
      for (const connection of this.#connections) {
        if (!connection.write(': ping\n\n')) this.#drop(connection);
      }
    }, HEARTBEAT_MS);
    this.#heartbeat.unref();
  }
}

export function formatFrame(event: IStoredEvent): string {
  const data = JSON.stringify({
    id: event.id,
    type: event.type,
    raAccountId: event.raAccountId,
    createdAt: event.createdAt,
    payload: event.payload,
  });
  return `id: ${event.id}\nevent: ${event.type}\ndata: ${data}\n\n`;
}
