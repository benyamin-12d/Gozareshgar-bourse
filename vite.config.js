import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'));

export default defineConfig({
  base: './',
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
  },
  server: {
    // host: true برای تست روی گوشی در شبکهٔ محلی؛ در شبکه‌های نامطمئن غیرفعال کنید.
    host: true,
    port: 5173,
    // در توسعهٔ محلی هر هدری مجاز است؛ برای دستگاه‌های مشخص از allowedHosts فهرست‌شده استفاده کنید.
    allowedHosts: true,
  },
  preview: {
    host: true,
    port: 4173,
    allowedHosts: true,
  },
  build: {
    target: 'es2022',
    outDir: 'dist',
    assetsInlineLimit: 0,
    sourcemap: false,
  },
  worker: {
    format: 'es',
  },
});
