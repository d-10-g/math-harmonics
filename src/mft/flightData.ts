import * as THREE from 'three';
import { buildPrismPath, type PrismScoreData } from '../lib/prismTrail';
import type { Alignment, MftVisualFrame, MftVisualTimeline } from './visualSignals';

export const FLIGHT_BLOCK_SECONDS = 16;
export const FLIGHT_SPEED = 3;
export const FLIGHT_HZ = 8;
const emptyPath = buildPrismPath(0); // Only the MIDI camera director uses path tables.

// Adjacent lanes are a fifth apart. The lanes weave at different depths;
// measured pitch and bass lift the path, and stereo balance displaces it laterally.
export function acousticLane(pitch: number, time: number, row: MftVisualFrame, out: THREE.Vector3,
  previous: MftVisualFrame = row) {
  const lane = (pitch * 7 % 12) / 11;
  const phase = lane * 6.8 + time * .44;
  const width = row.widths[1] ?? 0;
  return out.set(
    (lane - .5) * (15 + 2 * width) + 1.9 * Math.sin(phase) + .7 * ((row.balance ?? 0) + (previous.balance ?? 0)),
    3.4 * Math.cos(phase) + 1.16 * Math.sin(1.7 * phase) + .57 * (row.chroma[pitch] + previous.chroma[pitch]) + .55 * row.levels[0],
    1.4 * Math.sin(phase) + width * .8,
  );
}

// Produce the event buffers understood by the original flight effects directly.
// Events come from strong/rising pitch classes and band attacks. The channel
// field identifies a rendering lane; it carries no instrument or octave claim.
export function buildAcousticFlightBlock(timeline: MftVisualTimeline, alignment: Alignment, block: number): PrismScoreData {
  const start = block * FLIGHT_BLOCK_SECONDS;
  const matrices: number[] = [], birth: number[] = [], velocity: number[] = [];
  const hues: number[] = [], lanes: number[] = [], lengths: number[] = [];
  const transform = new THREE.Object3D();
  let previous = timeline.sampleVisual(start - 1 / FLIGHT_HZ, alignment);
  const blockLength = Math.min(FLIGHT_BLOCK_SECONDS, (timeline.durationSeconds ?? Infinity) - start);
  const emit = (time: number, lane: number, energy: number, hue: number, length: number) => {
    transform.scale.set(.36 + energy * .6, .5 + energy * .88, .64 + energy);
    transform.updateMatrix();
    matrices.push(...transform.matrix.elements);
    birth.push(time); velocity.push(energy); hues.push(hue); lanes.push(lane); lengths.push(length);
  };
  for (let tick = 0; tick < blockLength * FLIGHT_HZ; tick++) {
    const offset = tick / FLIGHT_HZ;
    const time = start + offset;
    const row = timeline.sampleVisual(time, alignment);
    const attack = Math.max(...row.attacks);
    const ranked = row.chroma.map((strength, pitch) => ({
      pitch, strength, rise: Math.max(0, strength - previous.chroma[pitch]),
    })).sort((a, b) => (b.strength + .8 * b.rise) - (a.strength + .8 * a.rise));
    for (const [rank, voice] of ranked.slice(0, 2).entries()) {
      const { pitch, strength, rise } = voice;
      if (strength < .1 || strength < .55 * ranked[0].strength) continue;
      // Preserve sustained pitches at a lower display density. The cadence is
      // anchored to the source clock, including at the seam between two blocks.
      if (rise < .21 && (start * FLIGHT_HZ + tick) % (rank === 0 ? 6 : 11) !== 0) continue;
      acousticLane(pitch, time, row, transform.position, previous);
      transform.position.z += offset * FLIGHT_SPEED;
      const azimuth = Math.atan2(transform.position.y, transform.position.x);
      transform.rotation.set(.3 * Math.sin(time + pitch), .25 * Math.cos(azimuth), azimuth - Math.PI / 2);
      const energy = Math.min(1, .72 * strength + .24 * attack + .18 * row.eventPulse);
      emit(time, pitch, energy, (pitch / 12 + .56) % 1, .18 + strength * .65);
    }
    // Percussive events have their own three center lanes. They also support a
    // recording with energy/attack measurements and no pitch-class evidence.
    for (let b = 0; b < 3; b++) {
      const rise = row.attacks[b] - previous.attacks[b];
      const bandOnly = ranked[0].strength < .1 && row.levels[b] > .12
        && (start * FLIGHT_HZ + tick + b * 3) % 8 === 0;
      if (!bandOnly && (rise < .20 || row.attacks[b] < .25)) continue;
      const power = Math.min(1, .65 * row.attacks[b] + .55 * row.levels[b]);
      transform.position.set((b - 1) * 3.7 + 1.15 * Math.sin(time * .48 + b) + (row.balance ?? 0),
        -.2 + 1.9 * Math.sin(time * .57 + b * 1.8), offset * FLIGHT_SPEED - 2);
      transform.rotation.set(.3, time * .3 + b, .65 * b);
      emit(time, 12 + b, power, [.08, .79, .53][b], .14 + .37 * power);
    }
    previous = row;
  }
  return {
    matrices: Float32Array.from(matrices), birth: Float32Array.from(birth), duration: Float32Array.from(lengths),
    velocity: Float32Array.from(velocity), hue: Float32Array.from(hues), crowd: new Float32Array(birth.length),
    channels: Uint8Array.from(lanes), pitches: Uint8Array.from(lanes), table: emptyPath, count: birth.length, fit: 1,
  };
}

// Give the four roles in the authored MIDI cast breathing room. Each entry is
// the first measured accent for that role after its refractory interval; a
// future measurement can never decide whether an earlier accent gets a form.
export function buildAcousticCast(data: PrismScoreData): PrismScoreData {
  const selected: number[] = [];
  const lastBirth = [-Infinity, -Infinity, -Infinity, -Infinity];
  const roles: number[] = [];
  for (let i = 0; i < data.count; i++) {
    const lane = data.channels[i];
    const role = lane >= 12 ? 2 : lane % 4;
    if (data.birth[i] - lastBirth[role] < 2 || data.velocity[i] < .13) continue;
    selected.push(i); roles.push(role); lastBirth[role] = data.birth[i];
  }
  const matrices = new Float32Array(selected.length * 16);
  const pose = new THREE.Object3D(), matrix = new THREE.Matrix4();
  for (const [j, i] of selected.entries()) {
    matrix.fromArray(data.matrices, i * 16).decompose(pose.position, pose.quaternion, pose.scale);
    const role = roles[j];
    pose.position.x = (role - 1.5) * 4.5 + .22 * pose.position.x;
    pose.position.y = .57 * pose.position.y + Math.sin(role * 1.65 + data.birth[i] * .23) * 2;
    pose.position.z += 2.5;
    pose.scale.setScalar(2.8 + 2.4 * data.velocity[i]);
    pose.updateMatrix();
    matrices.set(pose.matrix.elements, j * 16);
  }
  return {
    ...data, count: selected.length, matrices, birth: Float32Array.from(selected, i => data.birth[i]),
    duration: Float32Array.from(selected, i => data.duration[i]), velocity: Float32Array.from(selected, i => data.velocity[i]),
    hue: Float32Array.from(selected, i => data.hue[i]), channels: Uint8Array.from(roles),
    pitches: Uint8Array.from(selected, i => data.pitches[i]), crowd: new Float32Array(selected.length),
  };
}
