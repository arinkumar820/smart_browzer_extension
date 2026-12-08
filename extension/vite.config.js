import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Remove crossorigin attributes (unnecessary inside chrome-extension://)
 * and copy static MV3 extension files into dist/.
 */
function chromeExtensionBuildPlugin() {
  return {
    name: 'chrome-extension-build',
    transformIndexHtml(html) {
      return html.replace(/\s+crossorigin(?:="[^"]*")?/gi, '');
    },
    closeBundle() {
      const outDir = path.resolve(import.meta.dirname, 'dist');
      const staticFiles = [
        'manifest.json',
        'background.js',
        'tab-manager.js',
        'content.js',
        'content/page-reader.js',
        'content/action-executor.js'
      ];
      for (const file of staticFiles) {
        const src = path.resolve(import.meta.dirname, file);
        const dest = path.resolve(outDir, file);
        if (fs.existsSync(src)) {
          fs.mkdirSync(path.dirname(dest), { recursive: true });
          fs.copyFileSync(src, dest);
        }
      }
    }
  };
}

export default defineConfig({
  base: './',
  plugins: [react(), tailwindcss(), chromeExtensionBuildPlugin()],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    rollupOptions: {
      input: {
        sidepanel: path.resolve(import.meta.dirname, 'sidepanel.html')
      }
    }
  }
});
