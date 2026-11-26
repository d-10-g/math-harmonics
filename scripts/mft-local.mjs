// Local preview/dev transport for the portable kit. Folder grants are scoped to this process.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readdir, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
const run = promisify(execFile);
const audio = /\.(wav|mp3|m4a|aiff?|aifc)$/i;
const midi = /\.midi?$/i;
const kit = path.resolve('vendor/MFT-Kit');
async function chooseFolder() {
  const mac = process.platform === 'darwin';
  try {
    const result = mac
      ? await run('/usr/bin/osascript', ['-e', 'activate', '-e', 'POSIX path of (choose folder with prompt "Choose your music folder")'])
      : await run('zenity', ['--file-selection', '--directory', '--title=Choose your music folder']);
    return result.stdout.replace(/\r?\n$/, '');
  } catch (error) {
    if (mac ? error.stderr?.includes('(-128)') : error.code === 1) return null;
    throw error;
  }
}
export function localTimelineMiddleware(pick = chooseFolder) {
  const folders = new Map();
  return async (req, res, next) => {
    const prefix = '/__mft/';
    if (!req.url?.startsWith(prefix)) return next();
    const json = (status, data) => { res.writeHead(status, {'Content-Type':'application/json','Cache-Control':'no-store'}); res.end(JSON.stringify(data)); };
    const host = req.headers.host ?? '';
    const origin = req.headers.origin;
    if (!/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(host) ||
        !['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress) ||
        req.headers['x-harmonics-mft'] !== '1' || (origin && origin !== 'https://'+host && origin !== 'http://'+host))
      return json(403,{error:'Use the local Harmonic.OS preview.'});
    try {
      const [action, token, id] = req.url.slice(prefix.length).split('/');
      if (action === 'folder' && req.method === 'POST') {
        const selected = await pick();
        if (!selected) return json(200,null);
        const root = await realpath(selected);
        const entries = await readdir(root,{withFileTypes:true});
        const tracks = entries.filter(e=>e.isFile() && audio.test(e.name)).map(e=>e.name).sort();
        const scores = entries.filter(e=>e.isFile() && midi.test(e.name)).map(e=>e.name).sort();
        const key = randomUUID();
        if (folders.size >= 32) folders.delete(folders.keys().next().value);
        folders.set(key,{root,tracks,scores,files:new Map()});
        return json(200,{key,name:path.basename(root),tracks,scores});
      }
      const folder = folders.get(token);
      if (!folder) return json(404,{error:'Select the music folder again.'});
      const grant = (file, name) => {
        const key = randomUUID();
        folder.files.set(key,file);
        return {name, url:prefix+'file/'+token+'/'+key};
      };
      if (action === 'prepare' && req.method === 'POST') {
        const name = folder.tracks[id];
        if (typeof name !== 'string' || !/^\d+$/.test(id)) throw Error('Unknown audio selection.');
        const source = path.join(folder.root,name);
        if (await realpath(source) !== source) throw Error('Audio selection changed. Select the folder again.');
        const {stdout} = await run(process.env.MFT_PYTHON || 'python3',['-B','-m','mftkit','ensure',source],{cwd:kit});
        const pkg = stdout.replace(/\r?\n$/, '');
        if (path.dirname(pkg) !== folder.root || await realpath(pkg) !== pkg) throw Error('Invalid package location.');
        const files = [];
        async function collect(dir) {
          for (const e of await readdir(dir,{withFileTypes:true})) {
            const full = path.join(dir,e.name);
            if (e.isDirectory()) await collect(full);
            else if (e.isFile()) files.push(grant(full,path.relative(folder.root,full)));
          }
        }
        await collect(pkg);
        return json(200,{original:grant(source,name),files,packageName:path.basename(pkg)});
      }
      let file;
      if (action === 'score' && /^\d+$/.test(id) && folder.scores[id]) file = path.join(folder.root,folder.scores[id]);
      if (action === 'file') file = folder.files.get(id);
      if (req.method !== 'GET' || !file || await realpath(file) !== file) return json(404,{error:'File unavailable.'});
      const info = await stat(file);
      res.writeHead(200,{'Content-Type':'application/octet-stream','Content-Length':info.size,'Cache-Control':'no-store'});
      await pipeline(createReadStream(file),res);
    } catch (error) {
      if (!res.headersSent) json(400,{error:error.stderr?.trim() || error.message});
      else res.destroy();
    }
  };
}
export function mftLocalPlugin() {
  const install = server => { server.middlewares.use(localTimelineMiddleware()); };
  return {name:'local-mft-kit',configureServer:install,configurePreviewServer:install};
}
