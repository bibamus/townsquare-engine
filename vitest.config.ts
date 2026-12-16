import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

// Resolve workspace packages to their TypeScript sources (see "source" export condition).
const resolve = { conditions: ['source'] };
const ssr = { resolve: { conditions: ['source'], externalConditions: ['source'] } };

export default defineConfig({
  test: {
    projects: [
      { resolve, ssr, test: { name: 'shared', root: 'packages/shared', environment: 'node' } },
      { resolve, ssr, test: { name: 'server', root: 'apps/server', environment: 'node' } },
      {
        resolve,
        plugins: [react()],
        test: { name: 'web', root: 'apps/web', environment: 'jsdom' },
      },
    ],
  },
});
