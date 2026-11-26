// Keep the classic upstream reader and its global API inside this lazy module.
import '../../vendor/MFT-Kit/mft.js';

import { chromaKinds, createVisualSampler, displayLevel, type Alignment, type SampledTrack, type TransitionTrack } from './visualSignals';
export type { Alignment } from './visualSignals';

interface Recording {
  manifest: {
    source: { sample_rate_hz: number; frame_count: number; channels: number };
    features: { kind: string; id: string }[];
    maps?: Record<string, unknown>;
  };
  playbackFile: File;
  frameAt(seconds: number): number;
  loadTrack(id: string): Promise<SampledTrack>;
  readMap(role: string): Promise<unknown>;
  loadAcoustics(): Promise<SampledTrack>;
  loadTransitions(): Promise<TransitionTrack>;
}
export async function openTimeline(files: File[], original?: File, options: { verifyAll?: boolean; signal?: AbortSignal } = {}) {
  const check = () => options.signal?.throwIfAborted();
  check();
  const kit = (globalThis as typeof globalThis & {
    MFT: { Recording: { open(files: File[], original?: File): Promise<Recording> } };
  }).MFT;
  const recording = await kit.Recording.open(files, original);
  const { features, maps, source } = recording.manifest;
  check();
  const used = new Set<string>();
  async function loadFeature(kind: string) {
    const descriptor = features.find(feature => feature.kind === kind);
    if (!descriptor) return null;
    check();
    used.add(descriptor.id);
    return recording.loadTrack(descriptor.id);
  }
  const bands = await Promise.all(['low', 'mid', 'high'].map(async band => {
    const track = await loadFeature('band_' + band);
    if (!track) throw new Error('Missing timeline track: band_' + band);
    return track;
  }));
  const attacks = [];
  for (const kind of ['attack_low', 'attack_mid', 'attack_high']) attacks.push(await loadFeature(kind));
  const chroma = [];
  for (const kind of chromaKinds) chroma.push(await loadFeature(kind));
  const acoustics = maps?.acoustics ? await recording.loadAcoustics() : null;
  const transitions = maps?.transitions ? await recording.loadTransitions() : null;
  if (options.verifyAll) {
    for (const descriptor of features) {
      check();
      if (!used.has(descriptor.id)) await recording.loadTrack(descriptor.id);
    }
    for (const role of Object.keys(maps ?? {})) {
      check();
      if (role !== 'acoustics' && role !== 'transitions') await recording.readMap(role);
    }
  }
  check();
  return {
    playbackFile: recording.playbackFile, source,
    durationSeconds: source.frame_count / source.sample_rate_hz,
    sampleVisual: createVisualSampler({
      frameAt: seconds => recording.frameAt(seconds), sampleRate: source.sample_rate_hz, channels: source.channels,
      bands, attacks, chroma, acoustics, transitions,
    }),
    sample(seconds: number, alignment: Alignment) {
      const frame = recording.frameAt(seconds);
      const levels = bands.map(track => displayLevel(track.atFrame(frame, alignment)));
      const acoustic = acoustics?.atFrame(frame, alignment);
      return { levels, centroid: acoustic?.[0], width: acoustic?.[7],
        shift: transitions?.atFrame(frame, alignment)?.[2],
        event: transitions?.latestEvent(frame, alignment)?.type };
    }
  };
}
