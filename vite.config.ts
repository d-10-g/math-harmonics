import { browserKitPlugin } from './scripts/mft-browser.mjs';
import { mftLocalPlugin } from './scripts/mft-local.mjs';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import basicSsl from '@vitejs/plugin-basic-ssl';
import path from 'path';
import {defineConfig, loadEnv} from 'vite';
import fs from 'fs';

const pkg = JSON.parse(fs.readFileSync('./package.json', 'utf8'));

export default defineConfig(({mode}) => {
  const env = loadEnv(mode, '.', '');
  return {
    base: './',
    plugins: [browserKitPlugin(), mftLocalPlugin(), react(), tailwindcss(), {
      name: 'release-version',
      transformIndexHtml(html) {
        return html.replace('<title>Harmonic.OS', `<title>Harmonic.OS v${pkg.version}`);
      },
      generateBundle() {
        this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify({ version: pkg.version }) + '\n' });
      },
    }],
    build: {
      rollupOptions: {
        input: { main: path.resolve(__dirname, 'index.html'), dance: path.resolve(__dirname, 'dance.html') },
        output: {
          manualChunks(id: string) {
            // The lazy reader is used by both pages. Importing an entry chunk
            // here would mount the main studio over Cat Jam during extraction.
            if (id.endsWith('/mft/visualSignals.ts')) return 'measurements';
            if (id.includes('node_modules/three')) return 'three';
            if (id.includes('node_modules/mathjs')) return 'mathjs';
            if (id.includes('node_modules/react')) return 'react';
          },
        },
      },
    },
    define: {
      'process.env.GEMINI_API_KEY': JSON.stringify(env.GEMINI_API_KEY),
      __APP_VERSION__: JSON.stringify(pkg.version),
    },
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
      dedupe: ['three'],
    },
    server: {
      // HTTPS only when local mkcert files exist (CI and fresh clones have none).
      https: fs.existsSync('./.cert/key.pem') && fs.existsSync('./.cert/cert.pem')
        ? {
            key: fs.readFileSync('./.cert/key.pem'),
            cert: fs.readFileSync('./.cert/cert.pem'),
          }
        : undefined,
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
