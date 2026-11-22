import { defineConfig, type Plugin } from 'vite';
import { resolve } from 'node:path';
import * as fs from 'node:fs';
import * as esbuild from 'esbuild';

/**
 * Custom Vite plugin to bundle content scripts as standalone IIFEs.
 * Chrome Manifest V3 content scripts cannot use ESM imports;
 * bundling as standalone flat IIFE guarantees zero split-chunk import syntax errors.
 */
function standaloneContentScriptsPlugin(): Plugin {
  return {
    name: 'standalone-content-scripts',
    async writeBundle() {
      const outDir = resolve(__dirname, 'dist/content');
      fs.mkdirSync(outDir, { recursive: true });

      // 1. Bundle content script as standalone IIFE
      await esbuild.build({
        entryPoints: [resolve(__dirname, 'src/content/index.ts')],
        outfile: resolve(outDir, 'index.js'),
        bundle: true,
        format: 'iife',
        target: 'es2022',
        loader: {
          '.css': 'text',
        },
        sourcemap: false,
      });

      // 2. Bundle page bridge as standalone IIFE
      await esbuild.build({
        entryPoints: [resolve(__dirname, 'src/content/pageBridge.ts')],
        outfile: resolve(outDir, 'pageBridge.js'),
        bundle: true,
        format: 'iife',
        target: 'es2022',
        sourcemap: false,
      });

      // 3. Copy content/style.css
      const cssSrc = resolve(__dirname, 'src/content/style.css');
      if (fs.existsSync(cssSrc)) {
        fs.copyFileSync(cssSrc, resolve(outDir, 'style.css'));
      }

      // 4. Ensure popup/index.html is at dist/popup/index.html
      const nestedPopup = resolve(__dirname, 'dist/src/popup/index.html');
      if (fs.existsSync(nestedPopup)) {
        const popupDir = resolve(__dirname, 'dist/popup');
        fs.mkdirSync(popupDir, { recursive: true });
        const html = fs.readFileSync(nestedPopup, 'utf8');
        fs.writeFileSync(resolve(popupDir, 'index.html'), html);
        fs.rmSync(resolve(__dirname, 'dist/src'), { recursive: true, force: true });
      }
    },
  };
}

export default defineConfig({
  publicDir: 'public',
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    target: 'es2022',
    rollupOptions: {
      input: {
        popup: resolve(__dirname, 'src/popup/index.html'),
        background: resolve(__dirname, 'src/background/index.ts'),
      },
      output: {
        entryFileNames: (chunkInfo) => {
          if (chunkInfo.name === 'background') {
            return 'background/index.js';
          }
          return 'popup/[name].js';
        },
        chunkFileNames: 'chunks/[name]-[hash].js',
        assetFileNames: (assetInfo) => {
          if (assetInfo.names && assetInfo.names.some((n) => n.endsWith('.css'))) {
            return 'popup/popup.css';
          }
          return 'assets/[name]-[hash][extname]';
        },
      },
    },
  },
  plugins: [standaloneContentScriptsPlugin()],
});
