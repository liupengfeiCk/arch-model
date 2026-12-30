import { defineConfig } from 'vitest/config'
export default defineConfig({
  test: {
    include: [
      'tests/standalone/**/*.spec.ts',
      'tests/dto-review.spec.ts',
      'tests/board-state.spec.ts',
      'tests/selection-context.spec.ts',
    ],
    testTimeout: 30_000,
    hookTimeout: 30_000,
    maxWorkers: 3,
  },
})
