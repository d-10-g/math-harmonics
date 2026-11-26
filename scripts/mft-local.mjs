// Loopback transport for the portable Python kit. The browser owns the user's directory.
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream, rmSync } from 'node:fs';
import { mkdtemp, readdir, realpath, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';

const kit = path.resolve('vendor/MFT-Kit');
const prefix = '/__mft/';
const maxSourceBytes = 1024 ** 3; // Upstream source limit.
const scratchDirs = new Set();
process.once('exit', () => {
  for (const dir of scratchDirs) rmSync(dir, {recursive: true, force: true});
});

async function discard(dir) {
  await rm(dir, {recursive: true, force: true});
  scratchDirs.delete(dir);
}

function buildPackage(source, destination, signal) {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    // The kit starts its own worker and, for imported audio, a decoder. Stop the
    // process group on disconnect so a superseded selection stops using CPU.
    const child = spawn(process.env.MFT_PYTHON || 'python3',
      ['-B', '-m', 'mftkit', 'build', source, destination],
      {cwd: kit, stdio: ['ignore', 'ignore', 'pipe'], detached: process.platform !== 'win32'});
    const cancel = () => {
      if (!child.pid) return;
      try {
        if (process.platform === 'win32') child.kill();
        else process.kill(-child.pid, 'SIGTERM');
      } catch (error) { if (error.code !== 'ESRCH') child.kill(); }
    };
    signal.addEventListener('abort', cancel, {once: true});
    let message = '';
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', chunk => { message = (message + chunk).slice(-8192); });
    child.on('error', reject);
    child.once('close', code => {
      signal.removeEventListener('abort', cancel);
      if (code === 0) resolve();
      else reject(Error(message.trim() || 'MFT extraction stopped.'));
    });
  });
}

async function inventory(dir, base = '') {
  const members = [];
  for (const entry of await readdir(dir, {withFileTypes: true})) {
    const relative = base + entry.name;
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) members.push(...await inventory(file, relative + '/'));
    else if (entry.isFile()) members.push({relative, file});
    else throw Error('Unexpected MFT package member.');
  }
  return members;
}

function allowed(req) {
  // Vite negotiates HTTP/2 on HTTPS. Browsers send :authority instead of Host.
  const host = req.headers[':authority'] ?? req.headers.host ?? '';
  const origin = req.headers.origin;
  return /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(host) &&
    ['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress) &&
    req.headers['x-harmonics-mft'] === '1' &&
    (!origin || origin === 'https://' + host || origin === 'http://' + host);
}

export function localTimelineMiddleware({temporaryParent = tmpdir()} = {}) {
  const packages = new Map();
  let building = 0;
  async function release(token) {
    const pkg = packages.get(token);
    if (!pkg) return;
    packages.delete(token);
    clearTimeout(pkg.expiry);
    await discard(pkg.dir);
  }
  function extend(token, pkg) {
    clearTimeout(pkg.expiry);
    pkg.expiry = setTimeout(() => {
      void release(token).catch(error => console.error('MFT cleanup failed', error));
    }, 30 * 60 * 1000);
    pkg.expiry.unref();
  }
  return async (req, res, next) => {
    if (!req.url?.startsWith(prefix)) return next();
    function json(status, data) {
      if (res.destroyed) return;
      res.writeHead(status, {'Content-Type': 'application/json', 'Cache-Control': 'no-store'});
      res.end(JSON.stringify(data));
    }
    if (!allowed(req)) return json(403, {error: 'Use the local Harmonic.OS preview.'});
    const url = new URL(req.url, 'http://localhost');
    const [action, token, id] = url.pathname.slice(prefix.length).split('/');
    try {
      if (action === 'build' && req.method === 'POST') {
        const name = url.searchParams.get('name') || '';
        if (!/\.(wav|mp3|m4a|aiff?|aifc)$/i.test(name) || /[\\/\x00-\x1f\x7f]/.test(name))
          return json(400, {error: 'Choose a WAV, MP3, M4A or AIFF file.'});
        if (Number(req.headers['content-length']) > maxSourceBytes)
          return json(413, {error: 'MFT Kit supports recordings up to 1 GiB.'});
        if (building + packages.size >= 8)
          return json(429, {error: 'Other timelines are being prepared. Try again when they finish.'});
        const extension = path.extname(name).toLowerCase();
        const packageName = name.replace(/\.wav$/i, '') + '.mft';
        const controller = new AbortController();
        res.once('close', () => { if (!res.writableEnded) controller.abort(); });
        building++;
        let dir;
        try {
          dir = await mkdtemp(path.join(await realpath(temporaryParent), 'harmonics-extract-'));
          scratchDirs.add(dir);
          const source = path.join(dir, 'input' + extension);
          const destination = path.join(dir, 'result.mft');
          let size = 0;
          await pipeline(req, async function* (chunks) {
            for await (const chunk of chunks) {
              size += chunk.length;
              if (size > maxSourceBytes) throw Error('Recording exceeds the 1 GiB limit.');
              yield chunk;
            }
          }, createWriteStream(source, {flags: 'wx', mode: 0o600}), {signal: controller.signal});
          await buildPackage(source, destination, controller.signal);
          await rm(source);
          const members = await inventory(destination);
          controller.signal.throwIfAborted();
          const key = randomUUID();
          const pkg = {dir, members, expiry: undefined};
          packages.set(key, pkg);
          extend(key, pkg);
          dir = undefined; // Ownership transfers to the download grant.
          return json(200, {packageName, release: prefix + 'package/' + key,
            files: members.map(({relative}, i) => ({name: packageName + '/' + relative,
              url: prefix + 'file/' + key + '/' + i}))});
        } finally {
          building--;
          if (dir) await discard(dir);
        }
      }
      const pkg = packages.get(token);
      if (!pkg) return json(404, {error: 'Package unavailable.'});
      if (action === 'package' && req.method === 'DELETE') {
        await release(token);
        return json(200, {released: true});
      }
      if (action !== 'file' || req.method !== 'GET' || !/^\d+$/.test(id) || !pkg.members[id])
        return json(404, {error: 'Package member unavailable.'});
      extend(token, pkg);
      const {file} = pkg.members[id];
      const info = await stat(file);
      res.writeHead(200, {'Content-Type':'application/octet-stream', 'Content-Length':info.size, 'Cache-Control':'no-store'});
      await pipeline(createReadStream(file), res);
    } catch (error) {
      if (!res.headersSent) json(400, {error: error.message});
      else res.destroy();
    }
  };
}

export function mftLocalPlugin() {
  const install = server => { server.middlewares.use(localTimelineMiddleware()); };
  return {name: 'local-mft-kit', configureServer: install, configurePreviewServer: install};
}
