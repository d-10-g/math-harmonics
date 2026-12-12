// Serve the same pinned Python runtime and kit on Vite and static Pages.
// The worker is only requested when a recording needs browser extraction.
import { readFileSync, readdirSync } from 'node:fs';
import { zipSync } from 'fflate';

export function browserKitPlugin() {
  const prefix = 'mft-1.5.0/';
  let cache;
  function assets() {
    if (cache) return cache;
    const runtime = 'vendor/MFT-Kit/mftkit/_runtime/';
    const kit = { 'browser.py': readFileSync('src/mft/browser.py') };
    for (const path of readdirSync(runtime, { recursive: true })) {
      if (/\.(py|json)$/.test(path)) kit[path.replaceAll('\\', '/')] = readFileSync(runtime + path);
    }
    cache = new Map([
      ['kit.zip', zipSync(kit, { mtime: new Date(2000, 0, 1) })],
      ['worker.js', readFileSync('src/mft/extract.worker.js')],
    ]);
    for (const name of [
      'pyodide.js',
      'pyodide.asm.js',
      'pyodide.asm.wasm',
      'python_stdlib.zip',
      'pyodide-lock.json',
    ]) {
      cache.set(name, readFileSync('node_modules/pyodide/' + name));
    }
    return cache;
  }
  return {
    name: 'browser-mft-kit',
    configureServer(server) {
      server.watcher.on('change', (file) => {
        if (/browser\.py$|extract\.worker\.js$|MFT-Kit\//.test(file)) cache = undefined;
      });
      server.middlewares.use('/' + prefix, (req, res, next) => {
        const name = req.url.split('?')[0].slice(1);
        const data = assets().get(name);
        if (!data) return next();
        res.setHeader(
          'Content-Type',
          name.endsWith('.js')
            ? 'text/javascript'
            : name.endsWith('.wasm')
              ? 'application/wasm'
              : name.endsWith('.json')
                ? 'application/json'
                : 'application/zip',
        );
        res.end(data);
      });
    },
    generateBundle() {
      for (const [name, source] of assets()) this.emitFile({ type: 'asset', fileName: prefix + name, source });
    },
  };
}
