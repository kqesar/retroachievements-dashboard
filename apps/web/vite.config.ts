import { svelte } from '@sveltejs/vite-plugin-svelte';
import { defineConfig } from 'vite';
import { compression } from 'vite-plugin-compression2';

export default defineConfig({
  plugins: [
    svelte(),
    // Pre-compressing at build time means nginx only picks a file at request
    // time instead of spending CPU we do not have on a single vCore.
    compression({ algorithms: ['brotliCompress', 'gzip'], threshold: 1024 }),
  ],
  css: {
    modules: {
      localsConvention: 'camelCaseOnly',
      generateScopedName: '[name]__[local]__[hash:base64:5]',
    },
  },
  server: {
    host: '0.0.0.0',
    port: 5173,
    // Proxying /api keeps dev on the same origin as production, so
    // SameSite=Strict cookies and SSE behave identically in both.
    proxy: {
      '/api': {
        target: 'http://localhost:3000',
        changeOrigin: false,
        // SSE must not be buffered by the dev proxy either.
        configure: (proxy) => {
          proxy.on('proxyRes', (proxyRes) => {
            if (proxyRes.headers['content-type']?.includes('text/event-stream')) {
              proxyRes.headers['x-accel-buffering'] = 'no';
            }
          });
        },
      },
    },
  },
});
