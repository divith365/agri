import { defineConfig } from 'vitest/config';
import path from 'node:path';

export default defineConfig({
  resolve: {
    alias: {
      '@agri/shared': path.resolve(import.meta.dirname, 'shared/src/index.ts'),
      '@agri/api': path.resolve(import.meta.dirname, 'api/src/index.ts')
    }
  },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts']
  }
});
