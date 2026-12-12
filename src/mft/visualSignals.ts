// Display gains live here so desktop and XR interpret the same recording identically.
export type Alignment = 'causal' | 'visual';
export type Bands<T> = [T, T, T];

export interface MftVisualFrame {
  readonly lift?: number;
  readonly twist?: number;
  readonly levels: Bands<number>;
  readonly attacks: Bands<number>;
  /** C, C#, ... B. Each value preserves the absolute strength of that pitch-class measurement. */
  readonly chroma: readonly number[];
  readonly widths: Bands<number | null>;
  readonly brightness: number | null;
  readonly balance: number | null;
  readonly flatness: number | null;
  readonly motion: number | null;
  readonly event: string | null;
  readonly eventPulse: number;
}
export interface MftVisualTimeline {
  readonly performanceEvents?: import('./performance').FeatureBank['intervals'];
  readonly durationSeconds?: number;
  sampleVisual(seconds: number, alignment: Alignment): MftVisualFrame;
}

// Give a newly opened recording a real, inspectable flight before the first
// play. Prefer the opening eight seconds. After a long silent lead-in, preview
// the first real event. The media transport never uses this preview time.
export function openingFlightCue(timeline: MftVisualTimeline, alignment: Alignment,
  firstEvent?: { time: number; duration: number }): number {
  const end = Math.min(8, timeline.durationSeconds ?? 8);
  let cue = 0, strongest = 0;
  for (let i = 1; i <= 24; i++) {
    const time = end * i / 24;
    const row = timeline.sampleVisual(time, alignment);
    const energy = Math.max(...row.chroma) + 0.4 * Math.max(...row.attacks) + 0.2 * Math.max(...row.levels);
    // Favor a passage with some audible history to draw behind its active pitches.
    const strength = energy * Math.min(1, time / 3);
    if (strength > strongest) { strongest = strength; cue = time; }
  }
  return firstEvent ? Math.max(cue, firstEvent.time + Math.min(0.25, firstEvent.duration)) : cue;
}

export const chromaKinds = ['c', 'cs', 'd', 'ds', 'e', 'f', 'fs', 'g', 'gs', 'a', 'as', 'b']
  .map(pitch => 'chroma_' + pitch);

export interface SampledTrack {
  atFrame(frame: number, alignment: Alignment): ArrayLike<number | null> | null;
}
interface MeasuredEvent {
  type: string;
  estimated_frame: number;
  available_frame: number;
  strength: number;
}
export interface TransitionTrack extends SampledTrack {
  eventsBetween?(previous: number, frame: number, alignment: Alignment): MeasuredEvent[];
  latestEvent(frame: number, alignment: Alignment): MeasuredEvent | null;
}

interface VisualTracks {
  sampleRate: number;
  channels: number;
  frameAt: (seconds: number) => number;
  bands: SampledTrack[];
  attacks: (SampledTrack | null)[];
  chroma: (SampledTrack | null)[];
  acoustics: SampledTrack | null;
  transitions: TransitionTrack | null;
}

const neutral: MftVisualFrame = {
  levels: [0, 0, 0], attacks: [0, 0, 0], chroma: Array<number>(12).fill(0),
  widths: [null, null, null], balance: null, brightness: null,
  flatness: null, motion: null, event: null, eventPulse: 0,
};

export function channelRms(row: ArrayLike<number | null> | null | undefined): number {
  if (!row?.length) return 0;
  let power = 0;
  for (let i = 0; i < row.length; i++) power += (row[i] ?? 0) ** 2;
  return Math.sqrt(power / row.length);
}

export function displayLevel(row: ArrayLike<number | null> | null) {
  return Math.min(1, 1.8 * Math.sqrt(channelRms(row)));
}

// Sample the actual 128-frame attack grid over the preceding 75 ms. A transient between
// animation frames still reaches the scene. The finite envelope reconstructs on any seek.
function attackEnvelope(track: SampledTrack | null, frame: number, alignment: Alignment, releaseFrames: number) {
  if (!track) return 0;
  let peak = 0;
  for (let age = 0; age < releaseFrames && age <= frame; age += 128) {
    const value = channelRms(track.atFrame(frame - age, alignment));
    peak = Math.max(peak, value * (1 - age / releaseFrames) ** 2);
  }
  return Math.min(1, 3 * Math.sqrt(peak));
}

export function createVisualSampler(tracks: VisualTracks): MftVisualTimeline['sampleVisual'] {
  // Cached integer frames let history at fixed music-time positions survive animation ticks.
  // Separate caches preserve strict availability when the listener changes alignment.
  const caches = { causal: new Map<number, MftVisualFrame>(), visual: new Map<number, MftVisualFrame>() };
  const releaseFrames = Math.round(tracks.sampleRate * 0.075);
  return (seconds, alignment) => {
    if (!Number.isFinite(seconds) || seconds < 0) return neutral;
    const frame = tracks.frameAt(seconds);
    const cache = caches[alignment];
    const cached = cache.get(frame);
    if (cached) return cached;

    const rows = tracks.bands.map(track => track.atFrame(frame, alignment));
    const levels: Bands<number> = [displayLevel(rows[0]), displayLevel(rows[1]), displayLevel(rows[2])];
    const attacks = (index: number) => attackEnvelope(tracks.attacks[index], frame, alignment, releaseFrames);
    const chroma = tracks.chroma.map(track => Math.min(1, 4 * Math.sqrt(channelRms(track?.atFrame(frame, alignment)))));
    const acoustic = tracks.acoustics?.atFrame(frame, alignment);
    let balance = acoustic?.[5] ?? null;
    if (!tracks.acoustics && tracks.channels === 2) {
      // Combined packages still have exact left/right power via the three RMS projections.
      const left = rows.reduce((sum, row) => sum + (row?.[0] ?? 0) ** 2, 0);
      const right = rows.reduce((sum, row) => sum + (row?.[1] ?? 0) ** 2, 0);
      if (left + right > 1e-12) balance = (right - left) / (right + left);
    }
    const centroid = acoustic?.[0];
    const event = tracks.transitions?.latestEvent(frame, alignment);
    let pulse = 0;
    if (event) {
      const eventFrame = alignment === 'causal' ? event.available_frame : event.estimated_frame;
      const decay = Math.max(0, 1 - (frame - eventFrame) / (0.45 * tracks.sampleRate));
      pulse = decay ** 2 * Math.min(1, Math.sqrt(event.strength));
    }
    const result: MftVisualFrame = {
      levels, attacks: [attacks(0), attacks(1), attacks(2)], chroma, balance,
      widths: [acoustic?.[7] ?? null, acoustic?.[8] ?? null, acoustic?.[9] ?? null],
      brightness: centroid == null ? null : Math.min(1, Math.max(0, Math.log2(Math.max(30, centroid) / 30) / 9)),
      flatness: acoustic?.[3] ?? null, motion: tracks.transitions?.atFrame(frame, alignment)?.[0] ?? null,
      event: event?.type ?? null, eventPulse: pulse,
    };
    if (cache.size >= 512) cache.delete(cache.keys().next().value!);
    cache.set(frame, result);
    return result;
  };
}
