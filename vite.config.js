// The web app lives in web/ and is built into dist/, which the server serves.
// In development, `npm run dev:web` proxies the API, point data and live socket to a running server (TP_DEV_SERVER).
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig } from 'vite';

// The version and the public repository shown in the app come from package.json (one place to change them).
const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'));
const repoUrl = String(pkg.repository?.url ?? pkg.repository ?? '').replace(/^git\+/, '').replace(/\.git$/, '');

const server = process.env.TP_DEV_SERVER || 'http://127.0.0.1:3400';

export default defineConfig({
  root: 'web',
  base: '/',
  define: { __TP_VERSION__: JSON.stringify(pkg.version), __TP_REPO__: JSON.stringify(repoUrl) },
  build: {
    outDir: resolve('dist'),
    emptyOutDir: true,
    sourcemap: true,
    rollupOptions: {
      input: { index: resolve('web/index.html'), login: resolve('web/login.html') },
    },
  },
  server: {
    proxy: {
      '/api': server,
      '/data': server,
      '/ws': { target: server.replace(/^http/, 'ws'), ws: true },
    },
  },
});
