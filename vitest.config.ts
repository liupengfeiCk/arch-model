import { defineConfig } from 'vitest/config'
export default defineConfig({
  test: {
    include: [
      'tests/standalone/**/*.spec.ts',
      'tests/dto-review.spec.ts',
      'tests/board-state.spec.ts',
      'tests/selection-context.spec.ts',
      'tests/session-directory.spec.ts',
      'tests/svg-anchor-navigation.spec.tsx',
    ],
    testTimeout: 30_000,
    hookTimeout: 30_000,
    maxWorkers: 3,
  },
})
