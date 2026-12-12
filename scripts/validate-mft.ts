import { validatePerformance } from './validate-mft-performance';
import assert from 'node:assert/strict';
import { unzipSync } from 'fflate';
import { packageArchive } from '../src/mft/download';
import { validateMftVisual } from './validate-mft-visual';
import { validateMftFolder } from './validate-mft-folder';
import { createServer } from 'node:http';
import { createServer as createH2Server, connect } from 'node:http2';
import { once } from 'node:events';
import { localTimelineMiddleware } from './mft-local.mjs';
import { execFileSync } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { openTimeline } from '../src/mft/recording';

const scratch = await mkdtemp(path.join(tmpdir(), 'harmonic-mft-'));
try {
  const kit = path.join(scratch, 'kit');
  await cp('vendor/MFT-Kit', kit, { recursive: true, filter: file => path.basename(file) !== 'demo' });
  execFileSync(process.env.MFT_PYTHON || 'python3', ['-B', 'make_demo.py'], { cwd: kit });
  await validateMftVisual(scratch, kit);
  const demo = path.join(kit, 'demo');
  const folder = path.join(demo, 'Three bands.mft');
  const files: File[] = [];
  for (const entry of await readdir(folder, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const filename = path.join(entry.parentPath, entry.name);
    const file = new File([await readFile(filename)], entry.name);
    Object.defineProperty(file, 'webkitRelativePath', { value: path.relative(demo, filename) });
    files.push(file);
  }
  const original = new File([await readFile(path.join(demo, 'Three bands.wav'))], 'renamed.wav');
  await validateMftFolder(files, original);
  await validatePerformance(files, original);
  const timeline = await openTimeline(files, original);
  assert.equal(timeline.playbackFile, original);
  assert.deepEqual(timeline.sample(0, 'causal').levels, [0, 0, 0]);
  const first = timeline.sample(1.5, 'causal');
  assert.ok(first.levels.every(value => value > 0 && value <= 1));
  assert.ok(first.centroid > 0);
  assert.ok(first.width >= 0 && first.width <= 1);
  timeline.sample(5, 'visual');
  assert.deepEqual(timeline.sample(1.5, 'causal'), first);
  await assert.rejects(openTimeline(files), /original WAV/);
  await assert.rejects(openTimeline(files, new File(['wrong'], 'wrong.wav')), /SHA-256/);
  const spool = path.join(scratch, 'extraction');
  await mkdir(spool);
  const middleware = localTimelineMiddleware({temporaryParent: spool});
  // HTTPS Vite serves browser requests over h2, which replaces Host with :authority.
  const h2 = createH2Server((req, res) => { void middleware(req, res, () => res.end()); });
  h2.listen(0, '127.0.0.1');
  await once(h2, 'listening');
  const h2Address = h2.address();
  assert.ok(h2Address && typeof h2Address !== 'string');
  const authority = '127.0.0.1:' + h2Address.port;
  const session = connect('http://' + authority);
  try {
    const request = session.request({':method':'POST', ':path':'/__mft/build?name=bad.txt',
      ':authority':authority, origin:'http://' + authority, 'x-harmonics-mft':'1'});
    request.end();
    const [response] = await once(request,'response');
    assert.equal(response[':status'],400);
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    assert.match(JSON.parse(Buffer.concat(chunks).toString()).error,/WAV/);
  } finally {
    session.close();
    h2.close();
  }
  const server = createServer((req,res) => { void middleware(req,res,() => res.end()); });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  try {
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    const root = 'http://127.0.0.1:' + address.port;
    const headers = { 'X-Harmonics-MFT': '1' };
    const url = root + '/__mft/build?name=' + encodeURIComponent('Three bands #1.WAV');
    assert.equal((await fetch(url, {method:'POST'})).status,403);
    assert.equal((await fetch(url, {method:'POST', headers: {...headers, Origin:'https://elsewhere.invalid'}})).status,403);
    assert.equal((await fetch(root + '/__mft/build?name=..%2Fescape.wav', {method:'POST', headers})).status,400);
    assert.equal((await fetch(url, {method:'POST', headers, body: original.slice(0,24)})).status,400);
    assert.deepEqual(await readdir(spool), []);
    const built = await fetch(url, {method:'POST', headers, body:original});
    const prepared = await built.json();
    assert.equal(built.status, 200, prepared.error);
    assert.equal(prepared.packageName, 'Three bands #1.mft');
    const received = await Promise.all(prepared.files.map(async (entry: {url:string;name:string}) => {
      const result = await fetch(root + entry.url, {headers});
      assert.equal(result.status,200);
      const file = new File([await result.blob()], path.basename(entry.name));
      Object.defineProperty(file, 'webkitRelativePath', {value: entry.name});
      return file;
    }));
    const archive = await packageArchive(prepared.packageName, received);
    const entries = unzipSync(new Uint8Array(await archive.arrayBuffer()));
    assert.deepEqual(Object.keys(entries).sort(), received.map(file => file.webkitRelativePath).sort());
    const restored: File[] = [];
    for (const file of received) {
      const bytes = entries[file.webkitRelativePath];
      assert.deepEqual(bytes,new Uint8Array(await file.arrayBuffer()));
      const extracted = new File([bytes],file.name);
      Object.defineProperty(extracted,'webkitRelativePath',{value:file.webkitRelativePath});
      restored.push(extracted);
    }
    const client = await openTimeline(restored, original);
    assert.deepEqual(client.sample(1.5, 'causal'), first);
    await assert.rejects(openTimeline(received, new File(['wrong'],'wrong.wav')), /SHA-256/);
    assert.equal((await fetch(root + prepared.release, {method:'DELETE',headers})).status,200);
    assert.equal((await fetch(root + prepared.files[0].url, {headers})).status,404);
    assert.deepEqual(await readdir(spool), []);
  } finally {
    server.close();
  }
  console.log('MFT browser-file build, transfer, cleanup, reader, identity, measurements and seek checks passed.');
} finally {
  await rm(scratch, { recursive: true, force: true });
}
