import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { exampleFolder, exampleScore, exampleTrack } from '../src/mft/example';
import { createWeaveSignal, sampleWeaveSignal } from '../src/lib/harmonicWeave';
import { parseMidi } from '../src/lib/midi';
import { openTimeline } from '../src/mft/recording';
import { combineFlightScores, prepareMftFlightScore } from '../src/mft/flightData';
import { buildPrismScore, prismVisibleRange } from '../src/lib/prismTrail';
import { createFlightAutoPlan } from '../src/lib/flightAutoDirector';
import { createFlightAutoCastPlan } from '../src/lib/flightAutoCast';
import { validateMftLandscape } from './validate-mft-landscape';
import { openingFlightCue } from '../src/mft/visualSignals';

// Distinct source-side changes make swapped pitch classes, channel pooling, and
// use of the render clock in place of the source clock observable to this check.
async function makeReference(scratch: string, channels: number) {
  const rate = 8000;
  const length = rate * 3;
  const stride = channels * 2;
  const wave = Buffer.alloc(44 + length * stride);
  wave.write('RIFF', 0); wave.writeUInt32LE(wave.length - 8, 4);
  wave.write('WAVEfmt ', 8); wave.writeUInt32LE(16, 16);
  wave.writeUInt16LE(1, 20); wave.writeUInt16LE(channels, 22);
  wave.writeUInt32LE(rate, 24); wave.writeUInt32LE(rate * stride, 28);
  wave.writeUInt16LE(stride, 32); wave.writeUInt16LE(16, 34);
  wave.write('data', 36); wave.writeUInt32LE(length * stride, 40);
  for (let i = 0; i < length; i++) {
    const seconds = i / rate;
    const a = seconds >= 0.2 && seconds < 1.2;
    const c = seconds >= 1.6;
    const amplitude = a || c ? 12000 * Math.sin(2 * Math.PI * (a ? 440 : 523.251) * seconds) : 0;
    wave.writeInt16LE(Math.round(amplitude), 44 + stride * i);
    if (channels === 2) wave.writeInt16LE(c ? -Math.round(amplitude) : 0, 46 + stride * i);
  }
  const wav = path.join(scratch, channels + 'ch-reference.wav');
  await writeFile(wav, wave);
  return {wav, original: new File([wave], path.basename(wav))};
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
    assert.equal(openingFlightCue({ durationSeconds: 30, sampleVisual: () => example.sampleVisual(-1, 'causal') },
      'causal', { time: 14, duration: 0.5 }), 14.25, 'A silent lead-in previews a real event without advancing playback');
    assert.ok(score.notes.some(n => n.time < 12 && n.time + n.duration > 12));
    assert.ok(Math.max(...opening.chroma) > 0.1);
    assert.ok(opening.widths.some(v => v !== null));
    assert.notDeepEqual(opening.chroma, example.sampleVisual(21.5, 'causal').chroma);
    const measured = await prepareMftFlightScore(example, 'causal');
    assert.equal(measured.duration, example.durationSeconds);
    assert.deepEqual(measured.beats, []);
    assert.deepEqual(measured.programs, {});
    assert.deepEqual(measured.controls, []);
    assert.equal(new Set(measured.notes.map(n => n.channel)).size, 4, 'The bundled recording has four active roles');
    assert.ok(measured.notes.every((n, i, notes) => n.source === 'mft' && (i === 0 || notes[i-1].time <= n.time)
      && n.time >= 0 && n.duration > 0 && n.time + n.duration <= measured.duration && n.velocity > 0 && n.velocity <= 127));
    assert.equal(await prepareMftFlightScore(example, 'causal'), measured, 'Driver switches reuse the completed score');
    assert.notEqual(await prepareMftFlightScore(example, 'visual'), measured, 'Alignment has a distinct event timeline');
    const rebuilt = await prepareMftFlightScore({ ...example }, 'causal');
    assert.deepEqual(rebuilt.notes, measured.notes, 'Cold preparation reproduces all events including their durations');

    const combined = combineFlightScores(measured, score);
    const visual = await prepareMftFlightScore(example, 'visual');
    const cloth = createWeaveSignal();
    for (const input of [combined, visual, measured]) {
      const data = buildPrismScore(input, 1, false, 'pitch')!;
      for (const t of [12, 21.5, 2.314, 12]) {
        const row = example.sampleVisual(t, input === visual ? 'visual' : 'causal');
        assert.deepEqual(input.measurement!(t), row);
        sampleWeaveSignal(data, input, t, cloth);
        assert.deepEqual(cloth.pitch, new Float32Array(row.chroma));
        assert.deepEqual(cloth.bands.toArray(), row.levels);
        assert.equal(cloth.detail.x, Math.max(...row.attacks));
        assert.equal(cloth.detail.z, row.eventPulse);
        assert.ok(Math.abs(cloth.space.x - (row.balance ?? 0)) < 1e-6);
        assert.ok([...cloth.detail.toArray(), ...cloth.space.toArray()].every(Number.isFinite));
      }
    }
    const midiData = buildPrismScore(score, 1, false, 'pitch')!;
    sampleWeaveSignal(midiData, score, 12, cloth);
    assert.ok(cloth.pitch.some(value => value > 0));
    sampleWeaveSignal(midiData, score, -1, cloth);
    assert.ok(cloth.pitch.every(value => value === 0) && cloth.detail.length() === 0, 'No stale energy on rewind');
    const playedMidi = score.notes.filter(n => n.time < example.durationSeconds);
    assert.equal(combined.notes.filter(n => n.source === 'mft').length, measured.notes.length);
    assert.equal(combined.notes.filter(n => !n.source).length, playedMidi.length);
    assert.ok(combined.notes.every((n, i, notes) => (!i || n.time >= notes[i-1].time) && n.time + n.duration <= combined.duration));
    assert.deepEqual(combined.beats, score.beats.filter(t => t <= measured.duration));
    assert.deepEqual(combined.controls, score.controls.filter(c => c.time <= measured.duration));
    assert.deepEqual(combined.programs, score.programs);
    const oneChannel = { ...score, notes: [score.notes[0]], programs: { [score.notes[0].channel]: 41 }, controls: [] };
    const sparse = combineFlightScores(measured, oneChannel);
    assert.deepEqual(sparse.notes.filter(n => n.source).map(n => n.stereoWidth), measured.notes.map(n => n.stereoWidth));
    assert.ok(sparse.notes.every(n => !n.source || (n.channel !== oneChannel.notes[0].channel && sparse.channelLabels?.[n.channel])));
    for (const cue of sparse.notes) {
      if (cue.source && cue.track !== oneChannel.notes[0].channel) {
        assert.equal(cue.channel, cue.track, 'A free acoustic lane keeps its existing manual cast');
      }
    }
    const dense = { ...score, programs: Object.fromEntries(Array.from({length: 16}, (_, i) => [i, 7+i])),
      controls: Array.from({length: 16}, (_, channel) => ({ kind: 'volume' as const, value: 0, time: 0, channel })) };
    const collision = combineFlightScores(measured, dense);
    assert.deepEqual(collision.channelLabels, {}, 'A real MIDI lane keeps its program name even when an acoustic cue shares its cast');
    const rendered = buildPrismScore(collision, 1, false, 'chroma')!;
    assert.ok(collision.notes.every((n, i) => n.source ? rendered.velocity[i] > 0 : rendered.velocity[i] === 0),
      'Muted MIDI channels cannot mute measured cues sharing their cast');

    for (const input of [measured, combined]) {
      const data = buildPrismScore(input, 1, true, 'pitch')!;
      assert.equal(data.count, input.notes.length);
      assert.ok(data.matrices.every(Number.isFinite));
      const start = prismVisibleRange(data.birth, openingCue, 5, 256);
      assert.ok(start.end > start.start, 'Recording opens on a populated shared flight');
      assert.ok(prismVisibleRange(data.birth, 29, 5, 256).end > start.end);
      assert.deepEqual(prismVisibleRange(data.birth, openingCue, 5, 256), start);
      const direction = createFlightAutoPlan(input);
      assert.ok(direction.sections.length > 0);
      const cast = createFlightAutoCastPlan(input, direction);
      assert.equal(cast.channels.length, new Set(input.notes.map(n => n.channel)).size);
      assert.ok(cast.casts.length > 0);
    }
    const silentFrame = example.sampleVisual(-1, 'causal');
    const mixedWidths = await prepareMftFlightScore({ durationSeconds: 0.5, sampleVisual: seconds => seconds < 0 ? silentFrame : {
      ...silentFrame, levels: [0.8, 0.2, 0.6], widths: [null, 0, 1], chroma: [1, ...Array<number>(11).fill(0)],
    } }, 'causal');
    const widths = mixedWidths.notes.map(n => n.stereoWidth);
    assert.ok(Math.abs(widths[0]! - 0.75) < 1e-9, 'Pitch-class width weights the bands with a measurement');
    assert.deepEqual(widths.slice(1), [undefined, 0, 1], 'Band cues distinguish unknown width, in-phase stereo and side-only');
    assert.deepEqual((await prepareMftFlightScore({ durationSeconds: 2, sampleVisual: () => silentFrame }, 'causal')).notes, []);
    const abort = new AbortController();
    const long = { durationSeconds: 3600, sampleVisual: () => silentFrame };
    setTimeout(() => abort.abort(), 0);
    await assert.rejects(prepareMftFlightScore(long, 'causal', abort.signal), { name: 'AbortError' });
    await assert.rejects(prepareMftFlightScore(example, 'causal', abort.signal), { name: 'AbortError' });
  } finally {
    globalThis.fetch = fetchBefore;
  }
  for (const [profile, channels] of [['combined', 2], ['enriched', 2], ['enriched', 1]] as const) {
    const {wav, original} = await makeReference(scratch, channels);
    const folder = path.join(scratch, profile + '-' + channels + 'ch.mft');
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
    const events = (await prepareMftFlightScore(timeline, 'causal')).notes;
    const pitchCues = events.filter(n => n.channel === 0);
    if (channels === 1) {
      assert.ok(pitchCues.length > 0 && events.every(n => n.stereoWidth === undefined), 'Mono retains its pitch cues without a stereo width');
      continue;
    }
    assert.ok(pitchCues.some(n => n.time > 0.2 && n.time < 1.2 && n.pitch % 12 === 9 && n.pan === -1));
    assert.ok(pitchCues.some(n => n.time > 1.6 && n.pitch % 12 === 0 && Math.abs(n.pan!) < 1e-6));
    assert.ok(events.every(n => n.time >= 0.2), 'Leading silence emits no flight cues');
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
      assert.ok(pitchCues.some(n => n.time > 1.9 && n.pitch % 12 === 0 && n.stereoWidth! > 0.99));
      assert.ok(events.filter(n => n.channel > 0).every(n => n.stereoWidth === (sample(n.time, 'causal').widths[n.channel - 1] ?? undefined)));
      assert.ok(a.brightness! > 0 && a.brightness! < 1);
      assert.ok(c.widths[1]! > 0.99, 'The mid band is almost entirely stereo side energy');
      assert.ok(sample(2.41, 'causal').event);
    } else {
      assert.ok(events.every(n => n.stereoWidth === undefined), 'Combined-profile cues keep missing width unknown');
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
