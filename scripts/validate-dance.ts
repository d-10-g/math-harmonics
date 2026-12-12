import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { parseMidi, type ParsedMidi } from '../src/lib/midi';
import { MIDI_LIBRARY } from '../src/lib/musicLibrary';
import { arrange, pocketGroove, beatAt, noteName, type Part } from '../src/dance/score';
import { dancePose, samplePart } from '../src/dance/choreography';
import { renderScore } from '../src/dance/synth';
import { LivePads } from '../src/dance/player';
import { makeStage } from '../src/dance/stage';

const track = pocketGroove(),
  show = arrange(track);
assert.deepEqual(
  show.auto.map((p) => p.id),
  ['auto', 'auto', 'auto'],
);
assert.deepEqual(
  show.auto.map((p) => [...new Set(p.notes.map((n) => n.channel))]),
  [[0], [1], [9]],
);
assert.deepEqual(
  show.auto.map((p) => p.notes[0].style),
  ['bass', 'keys', 'drums'],
);
assert.equal(noteName(60), 'C4');
const wav = renderScore(track);
const pcm = new Int16Array(wav, 44);
assert.ok(Math.abs(pcm.length / 32000 - track.duration) < 0.001);
const rms = Math.sqrt(pcm.reduce((a, s) => a + s * s, 0) / pcm.length) / 32768;
assert.ok(rms > 0.045 && rms < 0.5, 'Generated backing track is audible with headroom');
const single: ParsedMidi = { ...track, controls: [], notes: [], duration: 4 };
const note = { time: 0.33, duration: 0.27, pitch: 60, velocity: 115, channel: 1, track: 0 };
const repeated = [44, 46, 60, 60, 60, 60, 60, 60, 65, 67].map((pitch, time) => ({ ...note, pitch, time }));
assert.deepEqual(
  arrange({ ...single, notes: repeated }).auto.map((v) => v.notes.length),
  [8, 1, 1],
);
const duet = arrange({ ...single, notes: [{ ...note, time: 0, channel: 9, pitch: 36 }, ...repeated] });
assert.deepEqual(
  duet.auto.map((v) => [...new Set(v.notes.map((n) => n.channel))]),
  [[1], [1], [9]],
);
assert.equal(duet.auto.flatMap((v) => v.notes).length, repeated.length + 1);
function voice(patch: number, pitch = 60, velocity = 115, duration = 0.27) {
  return arrange({ ...single, notes: [{ ...note, pitch, velocity, duration }], programs: { 1: patch } }).channels[0];
}
assert.equal(samplePart(voice(4), 0.25).pulse, 0);
assert.ok(samplePart(voice(33), 0.46).kick > 0.7);
assert.equal(samplePart(voice(4), 0.46).kick, 0);
assert.ok(samplePart(voice(40), 0.46).roll > 0.7);
assert.ok(samplePart(voice(61), 0.46).snap > 0.7);
assert.ok(samplePart(voice(4), 0.46).accent > samplePart(voice(4, 60, 40), 0.46).accent);
const held = voice(4, 60, 105, 3);
assert.deepEqual(samplePart(held, 2.6).sounding, [60]);
assert.deepEqual(samplePart(held, 3.9).sounding, []);
const pedal = arrange({
  ...single,
  notes: [note],
  controls: [
    { time: 0.5, channel: 1, kind: 'sustain', value: 1 },
    { time: 1.67, channel: 1, kind: 'sustain', value: 0 },
  ],
}).channels[0];
assert.deepEqual(samplePart(pedal, 1.6).sounding, [60]);
assert.deepEqual(samplePart(pedal, 1.7).sounding, []);
const chord = arrange({ ...single, notes: [note, { ...note, pitch: 76 }, { ...note, pitch: 48 }] }).channels[0];
const r = samplePart(chord, 0.49);
assert.equal(r.strikes.length, 3);
assert.ok(r.chord > 0.5 && r.left > 0.5 && r.right > 0.5, 'Both paws respond to the chord');
assert.equal(samplePart(chord, 3.5).sustain, 0);
const loud = samplePart(voice(4), 0.49);
const silent = samplePart(voice(4), 0.1);
const raised = dancePose(1, 0.49, 1.25, loud, 1, 'disco');
const rest = dancePose(1, 0.49, 1.25, silent, 1, 'disco');
assert.ok(
  raised.arms.some((arm, i) => arm.paw.distanceTo(rest.arms[i].paw) > 0.75),
  'One accented note must visibly change the silhouette',
);

for (const entry of MIDI_LIBRARY) {
  const score = parseMidi(Uint8Array.from(readFileSync(entry.mid.replace('./', 'public/'))).buffer);
  const routed = arrange(score);
  const assigned = routed.auto.flatMap((p) => p.notes);
  assert.equal(new Set(assigned).size, score.notes.length);
  assert.equal(assigned.length, score.notes.length);
  for (const lane of routed.auto) assert.ok(lane.notes.every((n, i) => i === 0 || n.time >= lane.notes[i - 1].time));
  assert.ok(routed.auto.every((p) => p.notes.length > 0));
  if (routed.channels.length >= 3) {
    for (const c of routed.channels) assert.equal(routed.auto.filter((p) => p.notes.includes(c.notes[0])).length, 1);
  }
}
function pose(v: Part, i: number, t: number) {
  return dancePose(i, t, beatAt(show, t), samplePart(v, t), 1, 'freestyle');
}
for (const [i, v] of show.auto.entries()) {
  let prior = pose(v, i, 0),
    ground = 0,
    air = 0,
    turn = 0,
    high = 0,
    low = 4;
  const saved = pose(v, i, 2.73);
  for (let frame = 1; frame < track.duration * 60; frame++) {
    const p = pose(v, i, frame / 60);
    const heights = p.legs.map((l) => l.foot.y);
    assert.ok(Math.min(...heights) >= 0.14);
    if (Math.min(...heights) < 0.144) ground++;
    if (Math.min(...heights) > 0.3) air++;
    if (p.spin > 1 && p.spin < 5) turn++;
    high = Math.max(high, p.head.y);
    low = Math.min(low, p.head.y);
    assert.ok(p.head.distanceTo(prior.head) < 0.2, 'Continuous head motion');
    for (const [j, arm] of p.arms.entries()) {
      assert.ok(arm.paw.distanceTo(prior.arms[j].paw) < 0.42, 'No one-frame chord cutoffs');
      assert.ok(arm.paw.distanceTo(arm.shoulder) <= 1.071);
    }
    prior = p;
  }
  assert.ok(ground > 950 && air > 0 && turn > 0 && high - low > 0.6);
  assert.deepEqual(pose(v, i, 2.73), saved, 'Rewinding reproduces the entire pose');
}
const pads = new LivePads();
function send(...bytes: number[]) {
  pads.midi({ data: Uint8Array.from(bytes) } as MIDIMessageEvent);
}
send(144, 41, 100);
send(144, 60, 108);
send(153, 36, 120);
assert.deepEqual(
  pads.hits.map((h) => h[0].note.pitch),
  [41, 60, 36],
);
send(128, 41, 10);
send(144, 60, 0);
assert.ok(pads.hits[0][0].note.duration < 1 && pads.hits[1][0].note.duration < 1);
const stage = makeStage(),
  media = { currentTime: 0 };
const frame = (t: number) => {
  media.currentTime = t;
  stage.update(
    {
      audio: media as HTMLMediaElement,
      score: show,
      parts: show.auto,
      move: 'freestyle',
      energy: 1,
      focus: -1,
      live: [[], [], []],
      freePlay: false,
    },
    0,
    false,
  );
  const bodies: number[][] = [];
  for (const { cat } of stage.lanes) {
    const shapes: number[] = [];
    cat.root.traverse((node) => {
      if (!(node instanceof THREE.Mesh)) return;
      const attribute = node.geometry.getAttribute('position');
      if (attribute.usage !== THREE.DynamicDrawUsage) return;
      for (const value of attribute.array) {
        assert.ok(Number.isFinite(value));
        shapes.push(value);
      }
    });
    assert.ok(shapes.length > 3500, 'Real deforming torso, legs, arms and tail meshes');
    bodies.push(shapes);
  }
  return bodies;
};
const base = frame(0.2),
  moved = frame(1.07);
base.forEach((b, i) => assert.ok(b.some((v, k) => Math.abs(v - moved[i][k]) > 0.45)));
assert.deepEqual(frame(0.2), base);
stage.dispose();
console.log(
  'PASS Cat Jam. 3 deforming dancers, ' +
    track.notes.length +
    ' musical events, all ' +
    MIDI_LIBRARY.length +
    ' scores, chords, velocity, sustain, foot contacts, jumps, turns, rewind, live note routing and audio.',
);
