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
  const swapLazyChunksPlugin: esbuild.Plugin = {
    name: 'swap-lazy-chunks',
    setup(build) {
      build.onResolve({ filter: /lazyChunks(\.ts)?$/ }, () => ({
        path: resolve(__dirname, 'src/platform/lazyChunksBundle.ts'),
      }));
    },
  };

  return {
    name: 'standalone-content-scripts',
    async writeBundle() {
      const outDir = resolve(__dirname, 'dist/content');
      const chunksDir = resolve(outDir, 'chunks');
      fs.mkdirSync(chunksDir, { recursive: true });

      // 1. Bundle core content script as standalone IIFE (lazy chunks stay external)
      await esbuild.build({
        entryPoints: [resolve(__dirname, 'src/content/index.ts')],
        outfile: resolve(outDir, 'index.js'),
        bundle: true,
        minify: true,
        format: 'iife',
        target: 'es2022',
        plugins: [swapLazyChunksPlugin],
        sourcemap: false,
      });

      // 2. Bundle lazy ESM chunks into dist/content/chunks/
      const lazyEntries = [
        { entry: 'src/content/ui/traceModal.ts', out: 'traceModal.js' },
        { entry: 'src/content/ui/messageLogsModal.ts', out: 'messageLogsModal.js' },
        { entry: 'src/content/ui/keystoreView.ts', out: 'keystoreView.js' },
        { entry: 'src/common/xmlToXsd.ts', out: 'xmlToXsd.js' },
        { entry: 'src/content/ui/commandPalette.ts', out: 'commandPalette.js' },
        { entry: 'src/content/ui/snippetsModal.ts', out: 'snippetsModal.js' },
        { entry: 'src/content/ui/dataStoresModal.ts', out: 'dataStoresModal.js' },
        { entry: 'src/content/ui/deepSearchModal.ts', out: 'deepSearchModal.js' },
        { entry: 'src/content/ui/credentialsModal.ts', out: 'credentialsModal.js' },
        { entry: 'src/content/ui/converterModal.ts', out: 'converterModal.js' },
      ];
      await Promise.all(
        lazyEntries.map((item) =>
          esbuild.build({
            entryPoints: [resolve(__dirname, item.entry)],
            outfile: resolve(chunksDir, item.out),
            bundle: true,
            minify: true,
            format: 'esm',
            target: 'es2022',
            define: {
              __IH_CHROME_BUNDLE__: 'true',
            },
            sourcemap: false,
          })
        )
      );

      // 3. Bundle page bridge as standalone IIFE
      await esbuild.build({
        entryPoints: [resolve(__dirname, 'src/content/pageBridge.ts')],
        outfile: resolve(outDir, 'pageBridge.js'),
        bundle: true,
        minify: true,
        format: 'iife',
        target: 'es2022',
        sourcemap: false,
      });

      // 4. Emit minified content CSS files (page + Shadow DOM stylesheets)
      const cssFiles = [
        { src: 'src/content/style.css', out: 'style.css' },
        { src: 'src/content/ui/drawer.css', out: 'drawer.css' },
        { src: 'src/content/ui/traceModal.css', out: 'traceModal.css' },
      ];
      await Promise.all(
        cssFiles.map(async (f) => {
          const cssSrc = resolve(__dirname, f.src);
          if (!fs.existsSync(cssSrc)) return;
          const raw = await fs.promises.readFile(cssSrc, 'utf8');
          const min = await esbuild.transform(raw, { loader: 'css', minify: true });
          await fs.promises.writeFile(resolve(outDir, f.out), min.code, 'utf8');
        })
      );

      // 5. Move Vite nested HTML entry (popup) to top-level dist folder
      const nestedPopupHtml = resolve(__dirname, 'dist/src/popup/index.html');
      if (fs.existsSync(nestedPopupHtml)) {
        const destDir = resolve(__dirname, 'dist/popup');
        fs.mkdirSync(destDir, { recursive: true });
        fs.writeFileSync(resolve(destDir, 'index.html'), fs.readFileSync(nestedPopupHtml, 'utf8'));
      }
      fs.rmSync(resolve(__dirname, 'dist/src'), { recursive: true, force: true });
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
          if (chunkInfo.name === 'background') return 'background/index.js';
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
