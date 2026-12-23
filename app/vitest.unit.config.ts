import path from 'path'
import { defineConfig } from 'vitest/config'

// Pure-logic unit tests (policy engine, audit chain, storage) run in Node;
// component tests keep using the browser config in vite.config.ts.
export default defineConfig({
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, './src'),
    },
  },
  test: {
    environment: 'node',
    include: [
      'src/lib/policy.test.ts',
      'src/lib/audit.test.ts',
      'src/lib/policy-storage.test.ts',
      'src/lib/siem.test.ts',
      'src/lib/fields.test.ts',
      'src/lib/format.test.ts',
      'src/lib/invoice-text.test.ts',
    ],
  },
})
