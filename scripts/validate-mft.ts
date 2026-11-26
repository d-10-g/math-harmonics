import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { localTimelineMiddleware } from './mft-local.mjs';
import { execFileSync } from 'node:child_process';
import { cp, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { openTimeline } from '../src/mft/recording';

const scratch = await mkdtemp(path.join(tmpdir(), 'harmonic-mft-'));
try {
  const kit = path.join(scratch, 'kit');
  await cp('vendor/MFT-Kit', kit, { recursive: true });
  execFileSync(process.env.MFT_PYTHON || 'python3', ['-B', 'make_demo.py'], { cwd: kit });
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
  // Exercise the local preview route with a granted temp folder in place of the OS dialog.
  await cp(path.join(demo, 'Three bands.wav'), path.join(demo, 'New recording.wav'));
  await writeFile(path.join(demo,'New recording.mid'), new Uint8Array([77,84,104,100]));
  const middleware = localTimelineMiddleware(async () => demo);
  const server = createServer((req,res) => { void middleware(req,res,() => res.end()); });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  try {
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    const root = 'http://127.0.0.1:' + address.port + '/__mft/';
    const headers = { 'X-Harmonics-MFT': '1' };
    const post = (route: string) => fetch(root+route,{method:'POST',headers});
    assert.equal((await fetch(root+'folder',{method:'POST'})).status,403);
    const grant = await (await post('folder')).json();
    assert.deepEqual(grant.tracks,['New recording.wav','Three bands.wav']);
    assert.deepEqual(grant.scores,['New recording.mid']);
    const route = 'prepare/'+grant.key+'/0';
    const prepared = await (await post(route)).json();
    assert.equal(prepared.packageName,'New recording.mft');
    const manifest = path.join(demo,prepared.packageName,'manifest.json');
    const before = await stat(manifest);
    const reused = await (await post(route)).json();
    assert.equal(reused.packageName,prepared.packageName);
    assert.equal((await stat(manifest)).mtimeMs,before.mtimeMs);
    const entry = reused.files.find(f=>f.name.endsWith('/manifest.json'));
    const response = await fetch(new URL(entry.url,root),{headers});
    assert.equal((await response.json()).schema_version,'0.6.0');
    await writeFile(path.join(demo,'New recording.wav'),'wrong audio');
    assert.equal((await post(route)).status,400);
    assert.equal((await stat(manifest)).mtimeMs,before.mtimeMs);
  } finally {
    server.close();
  }
  console.log('MFT extractor, reader, source identity, stereo measurements and seek checks passed.');
} finally {
  await rm(scratch, { recursive: true, force: true });
}
