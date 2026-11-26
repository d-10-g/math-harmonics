import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cp, mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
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
  console.log('MFT extractor, reader, source identity, stereo measurements and seek checks passed.');
} finally {
  await rm(scratch, { recursive: true, force: true });
}
