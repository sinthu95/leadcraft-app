import { defineConfig } from 'vitest/config';
import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-plugin';

export default defineConfig(async () => {
  const migrations = await readD1Migrations('./migrations');
  return {
    plugins: [
      cloudflareTest({
        wrangler: { configPath: './wrangler.jsonc' },
        miniflare: {
          bindings: { TEST_MIGRATIONS: migrations, DEMO_MODE: 'true', SESSION_SECRET: 'test-secret' },
        },
      }),
    ],
    test: { setupFiles: ['./test/setup.ts'] },
  };
});
