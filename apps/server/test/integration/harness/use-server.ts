import { afterAll, afterEach, beforeAll, expect } from 'vitest';
import { startServer, type StartServerOptions, type TestServer } from './server.js';
import { closeAllClients } from './test-client.js';

/**
 * Starts one server per test file. After each test every client is disconnected and the
 * test fails if any player received information they may not see.
 */
export function useServer(options?: StartServerOptions): { readonly server: TestServer } {
  let server: TestServer | undefined;
  beforeAll(async () => {
    server = await startServer(options);
  });
  afterEach(() => {
    expect(closeAllClients(), 'hidden information leaked to players').toEqual([]);
  });
  afterAll(async () => {
    await server?.close();
  });
  return {
    get server() {
      if (!server) throw new Error('The server is not running');
      return server;
    },
  };
}
