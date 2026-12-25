import { defineConfig } from 'vitest/config';

// 发布在 https://nguxw.github.io/wangxia/ 下；用相对路径，换到别的子路径或被 iframe 嵌入也能工作。
export default defineConfig({
  base: './',
  build: {
    target: 'es2022',
    assetsInlineLimit: 2048,
    chunkSizeWarningLimit: 900,
  },
  server: { host: '127.0.0.1' },
  test: { include: ['tests/**/*.test.ts', 'server/**/*.test.ts'], environment: 'node' },
});
