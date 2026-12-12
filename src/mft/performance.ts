import type {
  Alignment,
  Bands,
  MftVisualFrame,
  MftVisualTimeline,
  SampledTrack,
  TransitionTrack,
} from './visualSignals';

export interface Descriptor {
  kind: string;
  id: string;
  unit: string;
  shape: [number, number];
  value_range?: [number, number];
  required_source_offset_frames: number;
  grid: { first_start_frame: number; window_frames: number; hop_frames: number };
}
export interface Estimate {
  key: number;
  velocity: number;
  on_available: number;
  off_available: number;
  on_frame: number;
  off_frame: number;
  attack_strength: number;
  attack_cents: number;
}
export interface Estimates {
  events: Estimate[];
  chordLabels: string[];
}
export type ResponseMode = 'performance' | 'rhythm' | 'spectrum';
export type Target = 'lift' | 'twist' | 'spark';
export interface Mapping {
  mode: ResponseMode;
  feature: string;
  target: Target;
}
export const defaults: Mapping = { mode: 'performance', feature: '', target: 'lift' };
export const pitchClasses = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];
export const keyName = (key: number) => pitchClasses[key % 12] + (Math.floor(key / 12) - 1);
export const trackLabel = (kind: string) =>
  kind
    .replace(/_/g, ' ')
    .replace(/^./, (c) => c.toUpperCase())
    .replace(/midi/i, 'MIDI')
    .replace(/bpm/i, 'BPM')
    .replace(/hz/i, 'Hz');
const unit = (v: number) => Math.min(1, Math.max(0, v));

export function featureBank(
  descriptors: Descriptor[],
  tracks: Map<string, SampledTrack>,
  frameAt: (seconds: number) => number,
  rate: number,
  length: number,
  notes: Estimates | null,
  transitions: TransitionTrack | null,
) {
  const descriptorsByKind = new Map(descriptors.map((d) => [d.kind, d]));
  function values(kind: string, seconds: number, clock: Alignment) {
    if (!kind || seconds < 0 || !Number.isFinite(seconds)) return null;
    return tracks.get(kind)?.atFrame(frameAt(seconds), clock) ?? null;
  }
  function read(kind: string, seconds: number, clock: Alignment) {
    return values(kind, seconds, clock)?.[0] ?? 0;
  }
  function intensity(kind: string, seconds: number, clock: Alignment) {
    const row = values(kind, seconds, clock);
    const desc = descriptorsByKind.get(kind);
    if (!row || !desc) return null;
    const value =
      row.length > 1 ? Math.hypot(...Array.from(row, (n) => n ?? 0)) / Math.sqrt(row.length) : (row[0] ?? 0);
    if (kind === 'chord_root') return value < 0 ? 0 : (1 + value) / 12;
    if (desc.unit === 'linear_full_scale') return unit(2.6 * Math.sqrt(Math.abs(value)));
    return unit(Math.abs(value) / (desc.value_range?.[1] || 1));
  }
  // The kit's pulse phase refers to the end of the analysis window, even
  // when showing a centered measurement. Reconstruct its phase at this frame.
  function pulse(seconds: number, clock: Alignment) {
    const d = descriptorsByKind.get('pulse_bpm');
    const bpm = read('pulse_bpm', seconds, clock);
    if (!bpm || !d) return 0;
    const { first_start_frame, hop_frames, window_frames } = d.grid;
    const frame = frameAt(seconds);
    const first =
      first_start_frame + (clock === 'causal' ? d.required_source_offset_frames : Math.floor(window_frames / 2));
    const i = Math.min(d.shape[0] - 1, Math.floor((frame - first) / hop_frames));
    const end = first_start_frame + i * hop_frames + window_frames;
    const phase = read('pulse_phase', seconds, clock) + ((frame - end) * bpm) / (60 * rate);
    return Math.pow(0.5 + 0.5 * Math.cos(2 * Math.PI * phase), 6) * read('pulse_strength', seconds, clock);
  }
  function description(seconds: number, clock: Alignment, feature = '') {
    const v = (k: string) => read(k, seconds, clock);
    const root = v('chord_root'),
      quality = v('chord_quality'),
      bpm = v('pulse_bpm');
    const row = values(feature, seconds, clock);
    return [
      v('bass_midi') ? 'Bass ' + keyName(v('bass_midi')) : '',
      v('lead_midi') ? 'Lead ' + keyName(v('lead_midi')) : '',
      root >= 0 && quality && notes ? pitchClasses[root] + ' ' + notes.chordLabels[quality - 1] : '',
      bpm ? '≈ ' + Math.round(bpm) + ' BPM' : '',
      feature &&
        trackLabel(feature) +
          ' ' +
          (row ? Array.from(row, (n) => (n == null ? '—' : Number(n.toFixed(4)))).join(' / ') : '—'),
    ]
      .filter(Boolean)
      .join(' · ');
  }
  function attacks(clock: Alignment) {
    return (transitions?.eventsBetween?.(-1, length, clock) ?? [])
      .filter((e) => e.type === 'attack_rise' || e.type === 'attack_flux')
      .map((e) => ({
        time: (clock === 'causal' ? e.available_frame : e.estimated_frame) / rate,
        strength: e.strength,
      }));
  }
  function intervals(clock: Alignment) {
    return (notes?.events ?? [])
      .map((n) => {
        const start = clock === 'causal' ? n.on_available : n.on_frame;
        const end = clock === 'causal' ? n.off_available : n.off_frame;
        return {
          time: start / rate,
          duration: (end - start) / rate,
          pitch: n.key,
          velocity: n.velocity,
          strength: n.attack_strength,
          cents: n.attack_cents,
        };
      })
      .filter((n) => n.duration > 0)
      .sort((a, b) => a.time - b.time);
  }
  return { descriptors, notes, values, read, intensity, pulse, description, intervals, attacks };
}
export type FeatureBank = ReturnType<typeof featureBank>;

// Keep the source timeline immutable. Changes to this mix never reload audio,
// alter measured rows, or advance playback while a new flight is prepared.
export function mapTimeline(source: MftVisualTimeline & { bank: FeatureBank }, mix: Mapping): MftVisualTimeline {
  const bank = source.bank;
  const mode = bank.notes ? mix.mode : 'spectrum';
  const caches = { causal: new Map<number, MftVisualFrame>(), visual: new Map<number, MftVisualFrame>() };
  return {
    durationSeconds: source.durationSeconds,
    performanceEvents: mode === 'performance' ? bank.intervals : undefined,
    sampleVisual(t, clock) {
      const row = source.sampleVisual(t, clock);
      if (t < 0 || (mode === 'spectrum' && !mix.feature)) return row;
      const cache = caches[clock];
      const existing = cache.get(t);
      if (existing) return existing;
      const read = (key: string) => bank.read(key, t, clock);
      const live = mode !== 'spectrum';
      const groove = mode === 'rhythm';
      const accent = live
        ? Math.max(
            bank.pulse(t, clock),
            read('attack_strength'),
            0.65 * bank.read('attack_strength', t - 0.02, clock),
            0.5 * read('release_strength'),
          )
        : 0;
      const mod = bank.intensity(mix.feature, t, clock) ?? 0;
      const spark = mix.target === 'spark' ? mod : 0;
      const lift = mix.target === 'lift' ? mod : 0;
      const twist = mix.target === 'twist' ? mod : 0;
      const chroma = row.chroma.map((c) => unit(c * (groove ? 0.48 + accent : 1) * (1 + lift)));
      if (mode === 'performance') {
        for (const part of ['bass', 'lead']) {
          const key = read(part + '_midi');
          if (key) chroma[key % 12] = Math.max(chroma[key % 12], unit(0.93 * read(part + '_strength') + 0.22 * lift));
        }
        const root = read('chord_root');
        if (root >= 0 && read('chord_quality')) chroma[root] = Math.max(chroma[root], read('chord_fit'));
      }
      const spread = live ? read('pitch_span') / 79 : 0;
      const torsion = live ? (read('tuning_cents') / 50) * read('tuning_focus') : 0;
      const flash = Math.max(accent * (groove ? 1 : 0.7), spark);
      const result: MftVisualFrame = {
        ...row,
        chroma,
        lift,
        twist,
        levels: row.levels.map((l) => unit(l * (1 + lift + (groove ? accent : 0)))) as Bands<number>,
        attacks: row.attacks.map((a, i) => unit(Math.max(a, flash * (0.45 + row.levels[i])))) as Bands<number>,
        motion: unit((row.motion ?? 0) + 0.42 * spread + 0.85 * twist),
        balance: Math.max(-1, Math.min(1, (row.balance ?? 0) + 0.22 * torsion + 0.65 * twist)),
        eventPulse: Math.max(row.eventPulse, flash),
      };
      if (cache.size >= 512) cache.delete(cache.keys().next().value!);
      cache.set(t, result);
      return result;
    },
  };
}
