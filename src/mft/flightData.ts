import type { FlightEvent, FlightScore } from '../lib/flightScore';
import type { ParsedMidi } from '../lib/midi';
import type { Alignment, MftVisualFrame, MftVisualTimeline } from './visualSignals';

// Sample within the measured attack envelope (75 ms). The clock is anchored at
// source time zero so cold preparation and a seek describe identical events.
const HZ = 16;
const laneLabels: Readonly<Record<number, string>> = {
  0: 'Pitch classes', 1: 'Low band', 2: 'Mid band', 3: 'High band',
  4: 'Estimated bass', 5: 'Estimated upper notes',
};
// These display positions distinguish band accents. They are not detected notes.
const bandPositions = [38, 57, 80];
const scoreCache = new WeakMap<MftVisualTimeline, Partial<Record<Alignment, FlightScore>>>();

// Chroma pools evidence across octaves. Weight the available band widths by
// their measured display levels without assigning a pitch class to an octave.
function pitchClassWidth(row: MftVisualFrame) {
  let total = 0, weighted = 0;
  for (let band = 0; band < row.widths.length; band++) {
    const width = row.widths[band];
    if (width === null) continue;
    total += row.levels[band];
    weighted += row.levels[band] * width;
  }
  return total > 0 ? weighted / total : undefined;
}

export async function prepareMftFlightScore(timeline: MftVisualTimeline, alignment: Alignment,
  signal?: AbortSignal): Promise<FlightScore> {
  signal?.throwIfAborted();
  const cached = scoreCache.get(timeline)?.[alignment];
  if (cached) return cached;
  const duration = timeline.durationSeconds;
  if (duration == null || !Number.isFinite(duration) || duration < 0) throw new Error('Missing recording duration');

  const notes: FlightEvent[] = [];
  const intervals = timeline.performanceEvents?.(alignment) ?? [];
  const lastPitch = Array<number>(12).fill(-Infinity);
  const lastBand = [-Infinity, -Infinity, -Infinity];
  let previous = timeline.sampleVisual(-1, alignment);
  let sliceStart = performance.now();
  for (let tick = 0; tick < Math.ceil(duration * HZ); tick++) {
    if (performance.now() - sliceStart >= 7) {
      await new Promise<void>(resolve => setTimeout(resolve, 0));
      signal?.throwIfAborted();
      sliceStart = performance.now();
    }
    const time = tick / HZ;
    const row = timeline.sampleVisual(time, alignment);
    const emit = (lane: number, pitch: number, strength: number, length: number, stereoWidth?: number) => {
      notes.push({ time, duration: Math.min(length, duration - time), pitch,
        velocity: Math.max(1, Math.min(127, Math.round(strength * 127))), channel: lane,
        track: lane, source: 'mft', pan: row.balance ?? 0, stereoWidth });
    };
    // The two strongest rising classes can speak together. Restrike sustained
    // evidence more slowly and let sparse secondary classes breathe.
    let first = -1, second = -1, high = -Infinity, next = -Infinity;
    for (let pitch = 0; pitch < row.chroma.length; pitch++) {
      const strength = row.chroma[pitch];
      const salience = strength + 0.8 * Math.max(0, strength - previous.chroma[pitch]);
      if (salience > high) { second = first; next = high; first = pitch; high = salience; }
      else if (salience > next) { second = pitch; next = salience; }
    }
    const attack = Math.max(...row.attacks);
    for (const pitch of intervals.length ? [] : [first, second]) {
      if (pitch < 0) continue;
      const strength = row.chroma[pitch];
      if (strength < 0.1 || strength < 0.55 * row.chroma[first]) continue;
      const rise = strength - previous.chroma[pitch];
      const interval = rise >= 0.13 ? 0.1875 : pitch === first ? 0.75 : 1.375;
      if (time - lastPitch[pitch] < interval) continue;
      lastPitch[pitch] = time;
      emit(0, 60 + pitch, 0.72 * strength + 0.24 * attack + 0.18 * row.eventPulse,
        0.18 + strength * 0.65, pitchClassWidth(row));
    }
    // An attack or a sustained active band drives its own cast lane, including
    // packages with only band-energy tracks. All gates use present/past evidence.
    for (let band = 0; band < 3; band++) {
      const level = row.levels[band], transient = row.attacks[band];
      const accent = transient >= 0.25 && transient - previous.attacks[band] >= 0.12;
      const swell = level >= 0.12 && (level - previous.levels[band] > 0.10 || time - lastBand[band] >= 1.5);
      if ((!accent && !swell) || time - lastBand[band] < 0.25) continue;
      lastBand[band] = time;
      const strength = Math.min(1, 0.62 * transient + 0.60 * level + 0.15 * row.eventPulse);
      const width = row.widths[band] ?? undefined;
      emit(1 + band, bandPositions[band], strength, 0.14 + 0.45 * strength + 0.08 * (width ?? 0), width);
    }
    previous = row;
  }
  signal?.throwIfAborted();
  // Actual estimated keys retain their octave, duration and release clock.
  // Separate them from display-only chroma and from any companion MIDI.
  for (const n of intervals) {
    if (performance.now() - sliceStart >= 7) {
      await new Promise<void>(resolve => setTimeout(resolve, 0));
      signal?.throwIfAborted();
      sliceStart = performance.now();
    }
    const row = timeline.sampleVisual(n.time, alignment);
    const lane = n.pitch < 48 ? 4 : 5;
    notes.push({time:n.time, duration:Math.min(n.duration,duration-n.time), pitch:n.pitch, velocity:n.velocity,
      channel:lane, track:lane, source:'mft', pan:row.balance ?? 0, stereoWidth:pitchClassWidth(row)});
  }
  if (intervals.length) notes.sort((a,b) => a.time - b.time);
  const score: FlightScore = { measurement: time => timeline.sampleVisual(time, alignment), notes, duration, beats: [], programs: {}, controls: [], channelLabels: laneLabels };
  scoreCache.set(timeline, { ...scoreCache.get(timeline), [alignment]: score });
  return score;
}

/** Mix two event sources against the recording's media clock. Prefer unused
 * cast channels for acoustic roles, including in a sparse MIDI allocation.
 * With a full cast they share appearance, while the source tag keeps the
 * recording independent of the score's pedals, pitch bends and expression. */
export function combineFlightScores(acoustic: FlightScore, midi: ParsedMidi): FlightScore {
  const { duration } = acoustic;
  const occupied = new Set([...Object.keys(midi.programs).map(Number), ...midi.controls.map(c => c.channel)]);
  for (const note of midi.notes) occupied.add(note.channel);
  const roles = [...new Set(acoustic.notes.map(note => note.channel))].sort((a, b) => a - b);
  // Preserve a role's manual cast when its own lane is still available. Only
  // move conflicting roles, and never move one onto another active role.
  const spare = Array.from({ length: 16 }, (_, channel) => channel)
    .filter(channel => !occupied.has(channel) && !roles.includes(channel));
  const channels = new Map<number, number>();
  const channelLabels: Record<number, string> = {};
  for (const role of roles) {
    const channel = occupied.has(role) ? spare.shift() ?? role : role;
    channels.set(role, channel);
    if (!occupied.has(channel) && acoustic.channelLabels?.[role]) channelLabels[channel] = acoustic.channelLabels[role];
  }

  // Both inputs are time ordered. Preserve authored order at ties and clip
  // a longer companion score to the actual recording without mutating it.
  const notes: FlightEvent[] = [];
  let ai = 0, mi = 0;
  while (ai < acoustic.notes.length || (mi < midi.notes.length && midi.notes[mi].time < duration)) {
    const m = midi.notes[mi], a = acoustic.notes[ai];
    if (m && m.time < duration && (!a || m.time <= a.time)) {
      notes.push(m.time + m.duration <= duration ? m : { ...m, duration: duration - m.time });
      mi++;
    } else {
      notes.push({ ...a, channel: channels.get(a.channel)! });
      ai++;
    }
  }
  return { measurement: acoustic.measurement, notes, duration, beats: midi.beats.filter(t => t <= duration),
    controls: midi.controls.filter(c => c.time <= duration), programs: midi.programs, channelLabels };
}
