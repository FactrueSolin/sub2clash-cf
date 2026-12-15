import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: {
      // vitest（node 环境）无 workerd 的 cloudflare:workers 模块；测试用空基类替身。
      // 类型检查仍用 @cloudflare/workers-types 的真实声明，alias 只影响测试运行时。
      'cloudflare:workers': fileURLToPath(
        new URL('./test/stubs/cloudflare-workers.ts', import.meta.url),
      ),
    },
  },
  test: {
    include: ['test/**/*.test.ts'],
    environment: 'node',
  },
});
