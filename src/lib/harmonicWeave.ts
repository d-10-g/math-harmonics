import * as THREE from 'three';
import type { FlightScore } from './flightScore';
import { prismLowerBound, type PrismScoreData } from './prismTrail';

const unit = (n: number | null | undefined, fallback = 0) =>
  n != null && Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : fallback;

export function createWeaveSignal() {
  return {
    pitch: new Float32Array(12),
    bands: new THREE.Vector3(),
    // Attack, harmonic motion, event pulse and spectral flatness.
    detail: new THREE.Vector4(),
    // Balance, stereo spread, brightness and harmonic shift.
    space: new THREE.Vector4(),
  };
}

/** Read the selected MFT alignment at the actual playhead. MIDI-only flights
 * use the same visual vocabulary with score registers and held note envelopes.
 * No state integration, including on backward seeks or in a paused headset. */
export function sampleWeaveSignal(data: PrismScoreData, score: FlightScore, time: number, out: ReturnType<typeof createWeaveSignal>) {
  const { pitch, bands, detail, space } = out;
  const row = score.measurement?.(time);
  if (row) {
    for (let i = 0; i < 12; i++) pitch[i] = unit(row.chroma[i]);
    bands.set(unit(row.levels[0]), unit(row.levels[1]), unit(row.levels[2]));
    detail.set(unit(Math.max(...row.attacks)), unit(row.motion), unit(row.eventPulse), Math.sqrt(unit(row.flatness)));
    let width = 0, weight = 0;
    for (let i = 0; i < 3; i++) {
      if (row.widths[i] == null) continue;
      width += unit(row.widths[i]) * bands.getComponent(i);
      weight += bands.getComponent(i);
    }
    space.set(2 * unit(((row.balance ?? 0) + 1) / 2, .5) - 1, weight ? width / weight : .25,
      unit(row.brightness, .5), row.event === 'harmonic_shift' ? detail.z : 0);
    return;
  }
  pitch.fill(0); bands.setScalar(0); detail.setScalar(0);
  const end = prismLowerBound(data.birth, time, true);
  // Fixed upper bound even for stacked orchestral chords.
  for (let i = end - 1; i >= Math.max(0, end - 128); i--) {
    const age = time - data.birth[i], note = data.pitches[i], v = unit(data.velocity[i]);
    const level = v * Math.exp(-2.3 * Math.max(0, age - data.duration[i]));
    const band = note < 50 ? 0 : note < 72 ? 1 : 2;
    pitch[note % 12] = Math.max(pitch[note % 12], level);
    bands.setComponent(band, Math.max(bands.getComponent(band), level));
    detail.x = Math.max(detail.x, v * Math.exp(-6 * age));
  }
  space.set(0, .3, .35 + .4 * bands.z, 0);
}
