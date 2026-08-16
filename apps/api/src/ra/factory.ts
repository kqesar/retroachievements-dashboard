import type { TConfig } from '../config.ts';
import { HttpRaClient } from './http-client.ts';
import { MockRaClient } from './mock-client.ts';
import type { IRaClient } from './types.ts';

/**
 * Everything RA-related goes through the `IRaClient` port, so flipping RA_MOCK
 * swaps the entire integration. That is what lets the whole real-time path be
 * developed without spending API quota on every file-watch restart.
 */
export function createRaClient(config: TConfig): IRaClient {
  return config.raMock ? new MockRaClient() : new HttpRaClient();
}
