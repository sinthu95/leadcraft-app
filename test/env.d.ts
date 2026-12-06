import type { D1Migration } from '@cloudflare/vitest-plugin';
import type { Env as AppEnvBindings } from '../src/lib/core';
declare global {
  namespace Cloudflare {
    interface Env extends AppEnvBindings {
      TEST_MIGRATIONS: D1Migration[];
    }
  }
}
export {};
