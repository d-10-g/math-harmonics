import type { MidiNote } from '../lib/midi';
import type { Prepared } from '../mft/folder';
import type { Alignment } from '../mft/visualSignals';
import { arrange, type Arrangement } from './score';

// These are visual roles, never an assertion that the recording contains
// a particular instrument. The backing track always comes from the file.
const names: Record<number, string> = {
  0: 'Bass notes',
  1: 'Upper notes',
  9: 'Attacks',
  2: 'Low band',
  3: 'Mid band',
  4: 'High band',
};
export function danceRecording(
  timeline: Pick<Prepared, 'bank' | 'durationSeconds' | 'sampleVisual'>,
  clock: Alignment,
): Arrangement {
  const { bank, durationSeconds: duration } = timeline;
  const notes: MidiNote[] = [];
  const emit = (time: number, length: number, channel: number, pitch: number, strength: number) => {
    if (time >= duration) return;
    notes.push({
      time,
      duration: Math.min(duration - time, length),
      channel,
      track: channel,
      pitch,
      velocity: Math.max(1, Math.min(127, Math.round(127 * Math.sqrt(strength)))),
    });
  };
  for (const n of bank.intervals(clock)) {
    emit(n.time, n.duration, n.pitch < 48 ? 0 : 1, n.pitch, (0.68 * n.velocity) / 127 + 0.32 * n.strength);
  }
  let last = -1;
  for (const hit of bank.attacks(clock)) {
    if (hit.time - last < 0.095) continue; // One gesture for a coincident flux/rise pair.
    const row = timeline.sampleVisual(hit.time, clock);
    const power = row.attacks.map((v, i) => v + 0.3 * row.levels[i]);
    const band = power.indexOf(Math.max(...power));
    emit(hit.time, 0.14, 9, [36, 38, 42][band], 0.2 + Math.min(0.8, hit.strength));
    last = hit.time;
  }
  // Independent band choreography also works for unpitched material and
  // the kit's long-form combined profile. All gates look backward in time.
  const prior = [-1, -1, -1],
    beats = [0];
  let previous = timeline.sampleVisual(-1, clock);
  let bpm = 112;
  for (let tick = 0; tick < duration * 20; tick++) {
    const t = tick / 20;
    const row = timeline.sampleVisual(t, clock);
    for (let i = 0; i < 3; i++) {
      const level = row.levels[i],
        attack = row.attacks[i],
        elapsed = t - prior[i];
      if (
        elapsed < 0.135 ||
        (attack < 0.13 && (level < 0.045 || (level < previous.levels[i] + 0.07 && elapsed < 0.48)))
      )
        continue;
      emit(t, 0.12 + 0.34 * level, 2 + i, [36, 60, 79][i] + Math.round(8 * level), 0.1 + 1.2 * level + 0.65 * attack);
      prior[i] = t;
    }
    previous = row;
    const tempo = bank.read('pulse_bpm', t, clock);
    if (tempo) bpm += 0.1 * (tempo - bpm);
    if (t >= beats.at(-1)! + 60 / bpm) beats.push(beats.at(-1)! + 60 / bpm);
  }
  // A very short clip may end before the first causal analysis window.
  // Keep the original audio and pads playable without inventing any hits.
  if (!notes.length)
    return {
      beats,
      bpm,
      duration,
      channels: [],
      auto: [0, 1, 2].map(() => ({
        id: 'auto',
        name: 'No accents',
        notes: [],
        turns: [],
        sustain: new Map(),
        center: 60,
      })),
    };
  const score = arrange({
    notes: notes.sort((a, b) => a.time - b.time),
    duration,
    controls: [],
    beats,
    bpm,
    trackCount: 6,
    programs: { 0: 33, 1: 4, 9: 0, 2: 33, 3: 40, 4: 61 },
  });
  for (const part of score.channels) part.name = names[Number(part.id)];
  const find = (id: number) => score.channels.find((p) => p.id === String(id));
  score.auto = [0, 1, 9].map((id, i) => find(id) ?? find(2 + i) ?? score.channels[i % score.channels.length]);
  return score;
}
