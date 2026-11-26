import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { exampleFolder, exampleScore, exampleTrack } from '../src/mft/example';
import { parseMidi } from '../src/lib/midi';
import { openTimeline } from '../src/mft/recording';
import { buildAcousticCast, buildAcousticFlightBlock, FLIGHT_BLOCK_SECONDS, FLIGHT_HZ } from '../src/mft/flightData';
import { validateMftLandscape } from './validate-mft-landscape';
import { openingFlightCue } from '../src/mft/visualSignals';

// Distinct source-side changes make swapped pitch classes, channel pooling, and
// use of the render clock in place of the source clock observable to this check.
async function makeReference(scratch: string) {
  const rate = 8000;
  const length = rate * 3;
  const wave = Buffer.alloc(44 + length * 4);
  wave.write('RIFF', 0); wave.writeUInt32LE(wave.length - 8, 4);
  wave.write('WAVEfmt ', 8); wave.writeUInt32LE(16, 16);
  wave.writeUInt16LE(1, 20); wave.writeUInt16LE(2, 22);
  wave.writeUInt32LE(rate, 24); wave.writeUInt32LE(rate * 4, 28);
  wave.writeUInt16LE(4, 32); wave.writeUInt16LE(16, 34);
  wave.write('data', 36); wave.writeUInt32LE(length * 4, 40);
  for (let i = 0; i < length; i++) {
    const seconds = i / rate;
    const a = seconds >= 0.2 && seconds < 1.2;
    const c = seconds >= 1.6;
    const amplitude = a || c ? 12000 * Math.sin(2 * Math.PI * (a ? 440 : 523.251) * seconds) : 0;
    wave.writeInt16LE(Math.round(amplitude), 44 + 4 * i);
    wave.writeInt16LE(c ? -Math.round(amplitude) : 0, 46 + 4 * i);
  }
  const wav = path.join(scratch, 'stereo-reference.wav');
  await writeFile(wav, wave);
  return {wav, original: new File([wave], 'stereo-reference.wav')};
}

export async function validateMftVisual(scratch: string, kit: string) {
  // The folder scene must work from a clean first visit before the user grants
  // filesystem access. Exercise the shipped example through its actual loader.
  const fetchBefore = globalThis.fetch;
  try {
    globalThis.fetch = async url => new Response(await readFile(path.join('public', String(url))));
    const example = await exampleFolder.prepare(exampleTrack);
    validateMftLandscape(example);
    const score = parseMidi(await exampleFolder.score(exampleScore));
    const opening = example.sampleVisual(12, 'causal');
    const openingCue = openingFlightCue(example, 'causal');
    assert.ok(openingCue > 0 && openingCue <= 8 && example.sampleVisual(openingCue, 'causal').levels.some(level => level > 0));
    assert.equal(openingFlightCue({ durationSeconds: 0.5, sampleVisual: () => example.sampleVisual(-1, 'causal') }, 'causal'), 0);
    assert.ok(score.notes.some(n => n.time < 12 && n.time + n.duration > 12));
    assert.ok(Math.max(...opening.chroma) > 0.1);
    assert.ok(opening.widths.some(v => v !== null));
    assert.notDeepEqual(opening.chroma, example.sampleVisual(21.5, 'causal').chroma);
    const first = buildAcousticFlightBlock(example, 'causal', 0);
    const second = buildAcousticFlightBlock(example, 'causal', 1);
    assert.ok(first.count > 0 && second.count > 0);
    assert.ok(first.birth.every(t => t < FLIGHT_BLOCK_SECONDS));
    assert.ok(second.birth.every(t => t >= FLIGHT_BLOCK_SECONDS && t < example.durationSeconds));
    assert.deepEqual(buildAcousticFlightBlock(example, 'causal', 0), first, 'Rewind reconstructs identical flight cues');
    const cast = buildAcousticCast(first);
    assert.equal(new Set(cast.channels).size, 4, 'The recorded example activates every authored cast role');
    assert.ok(cast.count < first.count && cast.matrices.every(Number.isFinite));
    assert.deepEqual(buildAcousticCast(first), cast);
    let samples = 0;
    const empty = buildAcousticFlightBlock({ sampleVisual(_seconds, alignment) {
      samples++;
      return example.sampleVisual(-1, alignment);
    } }, 'visual', 1800);
    assert.equal(empty.count, 0, 'Silence emits no acoustic accents');
    assert.equal(samples, FLIGHT_HZ * FLIGHT_BLOCK_SECONDS + 1, 'An arbitrary long seek only samples its local block');
  } finally {
    globalThis.fetch = fetchBefore;
  }
  const {wav, original} = await makeReference(scratch);
  for (const profile of ['combined', 'enriched']) {
    const folder = path.join(scratch, profile + '.mft');
    execFileSync(process.env.MFT_PYTHON || 'python3', ['-B', '-m', 'mftkit', 'build', wav, folder, '--profile', profile], {cwd: kit});
    const files: File[] = [];
    for (const entry of await readdir(folder, {recursive: true, withFileTypes: true})) {
      if (!entry.isFile()) continue;
      const filename = path.join(entry.parentPath, entry.name);
      const file = new File([await readFile(filename)], entry.name);
      Object.defineProperty(file, 'webkitRelativePath', {value: path.relative(scratch, filename)});
      files.push(file);
    }
    const timeline = await openTimeline(files, original, {verifyAll: true});
    const sample = timeline.sampleVisual;
    const silent = sample(0.1, 'causal');
    assert.equal(silent.chroma.length, 12);
    assert.ok([...silent.levels, ...silent.chroma, ...silent.attacks].every(v => v === 0));
    const a = sample(0.81, 'causal');
    const c = sample(2.41, 'causal');
    assert.equal(a.chroma.indexOf(Math.max(...a.chroma)), 9, '440 Hz lights pitch class A');
    assert.equal(c.chroma.indexOf(Math.max(...c.chroma)), 0, 'Opposed stereo C5 channels preserve pitch evidence');
    assert.equal(a.balance, -1, 'Left-only sound');
    assert.ok(Math.abs(c.balance!) < 1e-6, 'Balanced power despite opposite channel polarity');
    assert.ok(sample(0.24, 'visual').chroma.every(v => v === 0));
    assert.ok(sample(0.32, 'causal').chroma.every(v => v === 0));
    assert.ok(sample(0.32, 'visual').chroma[9] > 0.25, 'Centered pitch row is visible before its causal release');
    assert.ok(Math.max(...sample(0.248, 'causal').attacks) > 0.1, 'Attack remains visible after its 128-frame source hop');
    if (profile === 'enriched') {
      assert.ok(a.brightness! > 0 && a.brightness! < 1);
      assert.ok(c.widths[1]! > 0.99, 'The mid band is almost entirely stereo side energy');
      assert.ok(sample(2.41, 'causal').event);
    } else {
      assert.equal(a.brightness, null);
      assert.deepEqual(a.widths, [null, null, null]);
      assert.equal(a.motion, null);
      assert.equal(a.eventPulse, 0);
    }
    // Rewind after enough distinct frames to evict earlier cached samples.
    for (let i = 0; i < 550; i++) sample(i / 200, 'causal');
    assert.deepEqual(sample(0.81, 'causal'), a);
    assert.deepEqual(sample(-0.01, 'causal').levels, [0, 0, 0]);
  }
}
