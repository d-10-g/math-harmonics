import assert from 'node:assert/strict';
import * as THREE from 'three';
import { buildPrismPath, buildPrismScore, samplePrismPose, prismInstanceBudget, prismVisibleRange } from '../src/lib/prismTrail';
import type { ParsedMidi } from '../src/lib/midi';
import type { FlightScore } from '../src/lib/flightScore';

const p = new THREE.Vector3(), q = new THREE.Quaternion();
const guide = buildPrismPath(90);
const first = buildPrismPath(0, guide, 0, 4, 1);
const second = buildPrismPath(0, guide, 1, 4, 1);
const repeat = buildPrismPath(0, guide, 0, 4, 1);
assert.deepEqual(first.positions, repeat.positions, 'Channel integration is deterministic');
assert.notDeepEqual(first.positions, second.positions, 'Channels follow independent paths');
for (const table of [guide, first, second]) {
  for (const time of [-2, 0, 0.025, 14.123, 89, 1000, NaN]) {
    samplePrismPose(table, time, p, q);
    assert(p.toArray().every(Number.isFinite));
    assert(q.toArray().every(Number.isFinite));
    assert(Math.abs(q.length() - 1) < 1e-6, 'Interpolated orientation stays normalized');
  }
  samplePrismPose(table, 14.123, p, q);
  const seek = [...p.toArray(), ...q.toArray()];
  samplePrismPose(table, 70, p, q);
  samplePrismPose(table, 14.123, p, q);
  assert.deepEqual([...p.toArray(), ...q.toArray()], seek, 'Seeking does not depend on playback history');
}
for (const table of [first, second]) {
  // Independently integrated steering has different headings, not just a
  // translated copy of the guide. It remains within the scene's view scale.
  assert.notDeepEqual(table.quaternions, guide.quaternions);
  for (let i = 0; i < table.count; i += 20) {
    const a = new THREE.Vector3().fromArray(table.positions, i * 3);
    const b = new THREE.Vector3().fromArray(guide.positions, i * 3);
    assert(a.distanceTo(b) < 30, 'Channel steering stays bounded around the guide');
  }
}
assert(buildPrismPath(12 * 60 * 60).count <= 40003, 'Long score path memory is bounded');
const midi: ParsedMidi = {
  notes: [
    { time: 2, duration: 0.4, pitch: 72, velocity: 100, channel: 0, track: 1 },
    { time: 0, duration: 0.1, pitch: 60, velocity: 80, channel: 0, track: 0 },
    { time: 1, duration: 1, pitch: 64, velocity: 90, channel: 1, track: 1 },
    { time: 0.3, duration: 0.1, pitch: 67, velocity: 90, channel: 0, track: 0 },
  ],
  controls: [ { time: 0.05, channel: 0, kind: 'sustain', value: 1 }, { time: 0.7, channel: 0, kind: 'sustain', value: 0 } ],
  duration: 3, beats: [], bpm: 120, trackCount: 2, programs: {},
};
const originalNotes = [...midi.notes];
for (const shape of ['spectrum', 'sphere', 'crystal', 'torus', 'knot', 'mesh', 'glb', 'mixed'] as const) {
  for (const mode of ['full', 'pitch', 'chroma', 'length'] as const) {
    const score = buildPrismScore(midi, 5, true, mode, 1.3, shape)!;
    assert.equal(score.count, midi.notes.length);
    assert.deepEqual(Array.from(score.channels), [0, 0, 1, 0], 'Sorted channel identities follow their note matrices');
    assert.deepEqual(Array.from(score.pitches), [60, 67, 64, 72]);
    assert.deepEqual(Array.from(score.birth), [0, Math.fround(0.3), 1, 2]);
    for (const values of [score.matrices, score.birth, score.duration, score.velocity, score.hue, score.crowd]) {
      assert(values.every(Number.isFinite), `${shape}/${mode} data is finite`);
    }
    assert(score.duration[0] > 0.69, 'Sustain pedal extends the painted stroke');
    assert.equal(score.crowd[0], 1, 'Crowding uses sorted per-channel times');
    assert.equal(score.crowd[1], 1);
    assert.deepEqual(midi.notes, originalNotes, 'Precomputation does not mutate caller MIDI');
  }
}
assert.equal(buildPrismScore({ ...midi, notes: [] }, 5, true, 'full'), null);
const event = { time: 0.1, duration: 0.2, pitch: 60, velocity: 88, channel: 0, track: 0 };
const measured = { ...event, source: 'mft' as const, pan: -1 };
const combined: FlightScore = {
  duration: 2, beats: [], programs: {}, controls: [], notes: [event, measured],
};
const render = (score: FlightScore) => buildPrismScore(score, 5, true, 'chroma')!;
const plain = render(combined);
const withControls = render({ ...combined, controls: [
  { time: 0, channel: 0, kind: 'sustain', value: 1 },
  { time: 0, channel: 0, kind: 'bend', value: 1 },
  { time: 0, channel: 0, kind: 'pan', value: 1 },
  { time: 1, channel: 0, kind: 'sustain', value: 0 },
] });
assert(withControls.duration[0] > plain.duration[0], 'The authored note follows its pedal');
assert.notDeepEqual(withControls.matrices.slice(0, 16), plain.matrices.slice(0, 16));
assert.equal(withControls.duration[1], plain.duration[1], 'A measured cue keeps its release');
assert.deepEqual(withControls.matrices.slice(16), plain.matrices.slice(16), 'Authored controls leave a measured cue on the same lane alone');
const otherSide = render({ ...combined, notes: [event, { ...measured, pan: 1 }] });
assert.notDeepEqual(otherSide.matrices.slice(28, 31), plain.matrices.slice(28, 31), 'Stereo balance moves a measured cue');

// Project simultaneous births onto the plane across a bend in the guide.
// The acoustic image and the pan should move laterally, without flattening
// musical time along the guide or moving the companion MIDI note.
function formation(stereoWidth: number | undefined, perChannel: boolean, spread = 5, divergence = 1, pan = 0) {
  const time = 17.5;
  const measuredNotes = [60, 38, 57, 80].map((pitch, channel) => ({
    ...measured, time, pitch, channel, pan, stereoWidth,
  }));
  const notes = [...measuredNotes, { ...event, time, pitch: 72 }];
  const data = buildPrismScore({ ...combined, duration: 18, notes }, spread, perChannel, 'chroma', divergence, 'mixed')!;
  const origin = new THREE.Vector3(), orientation = new THREE.Quaternion();
  samplePrismPose(data.table, time, origin, orientation);
  orientation.invert();
  const points = measuredNotes.map((_, i) => new THREE.Vector3().fromArray(data.matrices, 16 * i + 12)
    .sub(origin).applyQuaternion(orientation));
  const radius = points.reduce((total, point) => total + Math.hypot(point.x, point.y), 0);
  return { points, radius, midiMatrix: data.matrices.slice(16 * measuredNotes.length) };
}
for (const split of [false, true]) {
  const narrow = formation(0, split), wide = formation(1, split);
  const legacy = formation(undefined, split);
  assert(narrow.radius < legacy.radius && legacy.radius < wide.radius, 'Missing width gives a compact neutral formation');
  assert(Math.abs(wide.radius / narrow.radius - 0.58 / 0.24) < 1e-4, 'The measured stereo width changes the lateral envelope');
  assert.deepEqual(narrow.midiMatrix, wide.midiMatrix, 'MFT width leaves the MIDI matrix untouched in Both');
  assert(formation(0.5, split, 8).radius > formation(0.5, split, 2).radius, 'Note spacing remains adjustable');
  const right = formation(0, split, 5, 1, 1);
  narrow.points.forEach((point, i) => {
    assert(Math.abs(point.z - wide.points[i].z) < 1e-5, 'Stereo width preserves forward depth');
    assert(Math.abs(right.points[i].x - point.x - 1.2) < 1e-5, 'Balance shifts even narrowly focused sound');
    assert(Math.abs(right.points[i].y - point.y) < 1e-5, 'Balance moves sound along the horizontal axis');
  });
}
assert(formation(0.5, true, 5, 2).radius > formation(0.5, true, 5, 0).radius, 'Split acoustic paths respond to divergence');
assert.deepEqual(formation(0.5, false, 5, 2), formation(0.5, false, 5, 0), 'A single canvas ignores split-path divergence');
assert.deepEqual(prismVisibleRange([0, 1, 2, 3, 4], -1, 0, 8), { start: 0, end: 0 });
assert.deepEqual(prismVisibleRange([0, 1, 2, 3, 4], 2, 0, 8), { start: 0, end: 3 }, 'Birth on seek time is visible');
assert.deepEqual(prismVisibleRange([0, 1, 2, 3, 4], 4, 0, 2), { start: 3, end: 5 }, 'Budget retains most recent notes');
assert.deepEqual(prismVisibleRange([0, 1, 2, 3, 4], 4, 1.5, 8), { start: 3, end: 5 }, 'Finite history removes expired notes');
assert(prismInstanceBudget(100000) < prismInstanceBudget(200), 'Detailed meshes use smaller history windows');
console.log('PASS: bounded channel paths, deterministic seeking, normalized poses, score order, sustain, stereo width and pan, measured/MIDI controller isolation, crowding, all shapes/colors, visible windows and geometry budgets.');
