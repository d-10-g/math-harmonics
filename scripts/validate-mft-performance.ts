import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { packageArchive } from '../src/mft/download';
import { audioSelection } from '../src/mft/folder';
import { prepareMftFlightScore } from '../src/mft/flightData';
import { defaults, mapTimeline } from '../src/mft/performance';
import { danceRecording } from '../src/dance/recording';
import { openTimeline } from '../src/mft/recording';
import { pcmWave } from '../src/mft/browserBuild';

export async function validatePerformance(files: File[], original: File) {
  const source = await openTimeline(files, original, { verifyAll: true });
  const { bank } = source;
  assert.equal(source.schema, '0.7.0');
  assert.equal(bank.descriptors.length, 64);
  assert.ok(bank.notes && bank.notes.events.length > 0);
  const rate = source.source.sample_rate_hz;
  const spec = bank.descriptors.find((d) => d.kind === 'lead_midi')!;
  assert.ok(spec.grid.first_start_frame > 0);
  for (const clock of ['causal', 'visual'] as const) {
    const first =
      spec.grid.first_start_frame +
      (clock === 'causal' ? spec.required_source_offset_frames : Math.floor(spec.grid.window_frames / 2));
    assert.equal(bank.values('lead_midi', (first - 0.5) / rate, clock), null);
    assert.ok(bank.values('lead_midi', (first + 0.5) / rate, clock));
    const intervals = bank.intervals(clock);
    assert.equal(
      intervals[0].time,
      (clock === 'causal' ? bank.notes.events[0].on_available : bank.notes.events[0].on_frame) / rate,
    );
    const mapped = mapTimeline(source, defaults);
    const flight = await prepareMftFlightScore(mapped, clock);
    assert.deepEqual(
      flight.notes
        .filter((n) => n.channel >= 4)
        .map((n) => [Math.round(n.time * rate), Math.round(n.duration * rate), n.pitch, n.velocity]),
      intervals.map((n) => [Math.round(n.time * rate), Math.round(n.duration * rate), n.pitch, n.velocity]),
    );
    assert.ok(flight.notes.every((n, i, a) => !i || a[i - 1].time <= n.time));
    const cats = danceRecording(source, clock);
    assert.deepEqual(
      cats.auto.map((p) => p.name),
      ['Bass notes', 'Upper notes', 'Attacks'],
    );
    assert.ok(cats.auto[0].notes.every((n) => n.pitch < 48));
    assert.ok(cats.auto[1].notes.every((n) => n.pitch >= 48));
    assert.ok(cats.auto[2].notes.every((n) => n.style === 'drums'));
    const short = danceRecording({ ...source, durationSeconds: 0.001 }, clock);
    assert.equal(short.auto.length, 3);
    assert.ok(short.auto.every((p) => !p.notes.length));
    const before = mapped.sampleVisual(6.8, clock);
    mapped.sampleVisual(7.7, clock);
    assert.deepEqual(mapped.sampleVisual(6.8, clock), before);
  }
  assert.ok(Math.abs(bank.read('pulse_bpm', 7, 'causal') - 120) < 0.5);
  assert.equal(bank.intensity('pitch_change_60s', 7, 'causal'), null);
  assert.equal(bank.pulse(1, 'causal'), 0);
  for (const d of bank.descriptors) {
    const v = bank.intensity(d.kind, source.durationSeconds, 'causal');
    if (d.shape[0]) assert.ok(v != null && v >= 0 && v <= 1, d.kind);
  }
  const spectrum = mapTimeline(source, { ...defaults, mode: 'spectrum' });
  assert.deepEqual(spectrum.sampleVisual(7.1, 'causal'), source.sampleVisual(7.1, 'causal'));
  const motions = ['performance', 'rhythm', 'spectrum'] as const;
  const mixes = motions.map((mode) => mapTimeline(source, { ...defaults, mode }));
  assert.ok(
    [1.2, 2.06, 6.55, 7.08].some(
      (t) =>
        JSON.stringify(mixes[0].sampleVisual(t, 'causal').chroma) !==
        JSON.stringify(mixes[2].sampleVisual(t, 'causal').chroma),
    ),
  );
  assert.notDeepEqual(mixes[1].sampleVisual(7.05, 'causal').chroma, mixes[2].sampleVisual(7.05, 'causal').chroma);
  for (const target of ['lift', 'twist', 'spark'] as const) {
    const mapped = mapTimeline(source, { ...defaults, feature: 'pulse_bpm', target });
    assert.notDeepEqual(mapped.sampleVisual(7.29, 'causal'), mixes[0].sampleVisual(7.29, 'causal'), target);
  }
  const wav = new File([original], 'Three bands.wav');
  const zipped = new File([await packageArchive('Three bands.mft', files, wav)], 'Three bands.mft.zip');
  const restored = await audioSelection(zipped).prepare(zipped.name);
  assert.deepEqual(restored.bank.notes?.events, bank.notes.events);
  const wrong = new File(['wrong'], wav.name);
  const bad = new File([await packageArchive('Three bands.mft', files, wrong)], zipped.name);
  await assert.rejects(audioSelection(bad).prepare(bad.name), /SHA-256/);
  const mono = pcmWave(
    {
      numberOfChannels: 1,
      length: 5,
      sampleRate: 24000,
      getChannelData: () => new Float32Array([-1, -0.5, 0, 0.5, 1]),
    },
    'clip.mp3',
  );
  assert.equal(mono.name, 'clip.mp3.analysis.wav');
  assert.deepEqual(Array.from(new Int16Array(await mono.arrayBuffer(), 44)), [-32768, -16384, 0, 16384, 32767]);
  const supplied = JSON.parse(readFileSync('vendor/MFT-Kit/demo/Three bands.mft/manifest.json', 'utf8'));
  assert.equal(supplied.schema_version, source.schema);
  assert.equal(supplied.features.length, bank.descriptors.length);
  console.log(
    'PASS MFT 1.5 performance, nonzero timing offsets, 64 features, exact note intervals, cat roles, response modes, archive reuse and mismatch rejection.',
  );
}
