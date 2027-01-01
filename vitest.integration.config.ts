import { readdirSync, readFileSync } from 'node:fs';
import { cloudflareTest } from '@cloudflare/vitest-plugin';
import { defineConfig } from 'vitest/config';

// The migration files are the schema under test, so they are applied as they ship.
const migration = readdirSync('migrations').sort().map((f) => readFileSync(`migrations/${f}`, 'utf8')).join('\n');

export default defineConfig({
  plugins: [
    cloudflareTest({
      main: './worker/index.ts',
      miniflare: {
        compatibilityDate: '2026-12-01',
        compatibilityFlags: ['nodejs_compat'],
        d1Databases: { DB: 'test' },
        bindings: {
          MIGRATION: migration,
          OWNER_ACCESS_KEY: 'integration-test-access-key-0001',
          ANTHROPIC_API_KEY: 'test-only',
          ANTHROPIC_BASE_URL: 'https://ai.test',
          AI_PROVIDER: 'anthropic',
          AI_TIMEOUT_MS: '300',
          DAILY_EXTRACTION_LIMIT: '1000',
        },
      },
    }),
  ],
  test: { include: ['tests/integration/**/*.test.ts'] },
});
