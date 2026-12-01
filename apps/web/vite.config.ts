import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { brotliCompressSync, constants, gzipSync } from 'node:zlib';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import pkg from './package.json' with { type: 'json' };

/**
 * Brotli and gzip copies of every text file, made once at build time at the best level. The
 * server sends them as they are (no compression work per request).
 */
function precompress(): Plugin {
  const text = /\.(js|css|html|svg|json|webmanifest|txt)$/;
  return {
    name: 'jm-precompress',
    apply: 'build',
    enforce: 'post',
    // After the files are on disk: Vite rewrites chunks (preload lists) until the very end of
    // generateBundle, so compressing earlier would ship stale code in the .br/.gz copies.
    writeBundle(opts) {
      const dir = opts.dir as string;
      const files: string[] = [];
      const walk = (d: string) => {
        for (const e of readdirSync(d, { withFileTypes: true })) {
          const p = join(d, e.name);
          if (e.isDirectory()) walk(p);
          else if (text.test(e.name)) files.push(p);
        }
      };
      walk(dir);
      for (const p of files) {
        const raw = readFileSync(p);
        if (raw.length < 1024) continue;
        const br = brotliCompressSync(raw, {
          params: {
            [constants.BROTLI_PARAM_QUALITY]: 11,
            [constants.BROTLI_PARAM_SIZE_HINT]: raw.length,
          },
        });
        const gz = gzipSync(raw, { level: 9 });
        if (br.length < raw.length) writeFileSync(`${p}.br`, br);
        if (gz.length < raw.length) writeFileSync(`${p}.gz`, gz);
      }
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), precompress()],
  define: { 'import.meta.env.VITE_APP_VERSION': JSON.stringify(pkg.version) },
  build: {
    outDir: 'dist',
    // Strict CSP (img-src/font-src 'self'): never inline assets as data: URIs.
    assetsInlineLimit: 0,
    sourcemap: false,
    target: 'es2022',
    chunkSizeWarningLimit: 900,
    rollupOptions: {
      output: {
        // React and the router change rarely: their own file stays cached across releases.
        manualChunks: (id) =>
          /node_modules[\\/](react|react-dom|scheduler|react-router|react-router-dom)[\\/]/.test(id)
            ? 'react'
            : undefined,
      },
    },
  },
  server: {
    port: 5173,
    proxy: {
      // The API checks Origin on writes against APP_ORIGIN (http://localhost:3000 in dev).
      '/api': {
        target: 'http://127.0.0.1:3000',
        changeOrigin: false,
        headers: { origin: 'http://localhost:3000' },
      },
    },
  },
});
