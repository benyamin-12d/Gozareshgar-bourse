import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.test.js'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json-summary', 'html'],
      include: ['src/**/*.js'],
      exclude: [
        'src/main.js',
        'src/app.js',
        'src/db/worker.js',
        'src/workers/queueBackfillWorker.js',
        'src/types.js',
        'src/styles/**',
      ],
      thresholds: {
        lines: 70,
        functions: 60,
        branches: 60,
        statements: 70,
        'src/domain/**': { lines: 85 },
        'src/conditions/**': { lines: 85 },
        'src/utils/**': { lines: 80 },
        'src/db/repository.js': { lines: 90 },
        'src/db/migrations.js': { lines: 90 },
        'src/db/sql.js': { lines: 90 },
        'src/app/actions.js': { lines: 60 },
        'src/app/services/queueService.js': { lines: 75 },
        'src/app/services/marketService.js': { lines: 75 },
        'src/app/services/watchlistService.js': { lines: 75 },
      },
    },
  },
});
