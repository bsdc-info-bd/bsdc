import { defineConfig } from 'vitest/config';
import path from 'node:path';

export default defineConfig({
  resolve: {
    alias: {
      '@undal/shared-types': path.resolve(__dirname, 'packages/shared-types/src/index.ts'),
      '@undal/shared-math': path.resolve(__dirname, 'packages/shared-math/src/index.ts'),
      '@undal/shared-auth': path.resolve(__dirname, 'packages/shared-auth/src/index.ts')
    }
  },
  test: {
    include: ['tests/ts-financial/**/*.test.ts']
  }
});
