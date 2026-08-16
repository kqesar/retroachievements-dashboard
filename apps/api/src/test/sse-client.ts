export interface IReceivedFrame {
  id: number | null;
  event: string | null;
  data: unknown;
}

/**
 * A minimal EventSource for tests.
 *
 * `app.inject()` buffers the whole response and only resolves once it ends, so
 * it can never observe a stream that stays open by design. These tests therefore
 * talk to a real listening socket — which is also the only way to prove that
 * nothing between the route and the wire buffers the stream.
 */
export class SseTestClient {
  readonly #controller: AbortController;
  readonly #reader: ReadableStreamDefaultReader<Uint8Array>;
  readonly #decoder = new TextDecoder();
  readonly #frames: IReceivedFrame[] = [];
  #buffer = '';
  /** Raw text kept so a test can assert on comments and the retry preamble. */
  #raw = '';

  private constructor(
    reader: ReadableStreamDefaultReader<Uint8Array>,
    controller: AbortController,
  ) {
    this.#reader = reader;
    this.#controller = controller;
  }

  static async connect(
    url: string,
    options: { cookie?: string; lastEventId?: number } = {},
  ): Promise<SseTestClient> {
    const headers: Record<string, string> = { accept: 'text/event-stream' };
    if (options.cookie) headers.cookie = options.cookie;
    if (options.lastEventId !== undefined) {
      headers['last-event-id'] = String(options.lastEventId);
    }

    const controller = new AbortController();
    const response = await fetch(url, { headers, signal: controller.signal });

    if (!response.ok || !response.body) {
      controller.abort();
      throw new Error(`stream refused with ${response.status}`);
    }

    return new SseTestClient(response.body.getReader(), controller);
  }

  get raw(): string {
    return this.#raw;
  }

  get frames(): readonly IReceivedFrame[] {
    return this.#frames;
  }

  /**
   * Reads until `predicate` matches a frame. Rejects on timeout rather than
   * hanging, so a broken stream fails the test instead of stalling the suite.
   */
  async waitFor(
    predicate: (frame: IReceivedFrame) => boolean,
    timeoutMs = 3000,
  ): Promise<IReceivedFrame> {
    const existing = this.#frames.find(predicate);
    if (existing) return existing;

    const deadline = Date.now() + timeoutMs;

    while (Date.now() < deadline) {
      const chunk = await this.#readChunk(deadline - Date.now());
      if (chunk === null) break;

      for (const frame of this.#consume(chunk)) {
        this.#frames.push(frame);
        if (predicate(frame)) return frame;
      }
    }

    throw new Error(
      `timed out after ${timeoutMs}ms waiting for a frame; received: ${JSON.stringify(this.#frames)}`,
    );
  }

  /** Collects whatever arrives within `ms`, then returns. Used for absence checks. */
  async drain(ms: number): Promise<void> {
    const deadline = Date.now() + ms;
    while (Date.now() < deadline) {
      const chunk = await this.#readChunk(deadline - Date.now());
      if (chunk === null) return;
      for (const frame of this.#consume(chunk)) this.#frames.push(frame);
    }
  }

  close(): void {
    this.#controller.abort();
    void this.#reader.cancel().catch(() => {
      // The socket is already gone; nothing to release.
    });
  }

  async #readChunk(timeoutMs: number): Promise<string | null> {
    if (timeoutMs <= 0) return null;

    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), timeoutMs);
    });

    try {
      const result = await Promise.race([this.#reader.read(), timeout]);
      if (result === null || result.done) return null;
      const text = this.#decoder.decode(result.value, { stream: true });
      this.#raw += text;
      return text;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  /** Splits the buffer on the blank line that terminates an SSE frame. */
  *#consume(chunk: string): Generator<IReceivedFrame> {
    this.#buffer += chunk;

    let separator = this.#buffer.indexOf('\n\n');
    while (separator !== -1) {
      const block = this.#buffer.slice(0, separator);
      this.#buffer = this.#buffer.slice(separator + 2);

      const frame = parseFrame(block);
      if (frame) yield frame;

      separator = this.#buffer.indexOf('\n\n');
    }
  }
}

function parseFrame(block: string): IReceivedFrame | null {
  let id: number | null = null;
  let event: string | null = null;
  const dataLines: string[] = [];

  for (const line of block.split('\n')) {
    // Comments (heartbeats) and the retry preamble carry no event.
    if (line.startsWith(':') || line.startsWith('retry:')) continue;

    if (line.startsWith('id:')) id = Number(line.slice(3).trim());
    else if (line.startsWith('event:')) event = line.slice(6).trim();
    else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
  }

  if (dataLines.length === 0) return null;

  return { id, event, data: JSON.parse(dataLines.join('\n')) };
}
