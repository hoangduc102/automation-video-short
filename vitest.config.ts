import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    // Scenario tests use real SQLite files and real loopback sockets.
    pool: 'forks',
  },
});
