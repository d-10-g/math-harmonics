// Keep the classic upstream reader and its global API inside this lazy module.
import '../../vendor/MFT-Kit/mft.js';

export type Alignment = 'causal' | 'visual';
interface Track {
  atFrame(frame: number, alignment: Alignment): ArrayLike<number | null> | null;
}
interface Recording {
  manifest: {
    source: { sample_rate_hz: number; channels: number };
    features: { kind: string; id: string }[];
    maps?: Record<string, unknown>;
  };
  playbackFile: File;
  frameAt(seconds: number): number;
  loadTrack(id: string): Promise<Track>;
  readMap(role: string): Promise<unknown>;
  loadAcoustics(): Promise<Track>;
  loadTransitions(): Promise<Track & { latestEvent(frame: number, alignment: Alignment): { type: string } | null }>;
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
  const bands = await Promise.all(['band_low', 'band_mid', 'band_high'].map(kind => {
    const descriptor = features.find(feature => feature.kind === kind);
    if (!descriptor) throw new Error('Missing timeline track: ' + kind);
    used.add(descriptor.id);
    return recording.loadTrack(descriptor.id);
  }));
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
    sample(seconds: number, alignment: Alignment) {
      const frame = recording.frameAt(seconds);
      const levels = bands.map(track => {
        const row = track.atFrame(frame, alignment);
        let power = 0;
        if (!row?.length) return 0;
        for (let i = 0; i < row.length; i++) power += row[i] ** 2;
        return Math.min(1, Math.sqrt(Math.sqrt(power / row.length)) * 1.8);
      });
      const acoustic = acoustics?.atFrame(frame, alignment);
      return { levels, centroid: acoustic?.[0], width: acoustic?.[7],
        shift: transitions?.atFrame(frame, alignment)?.[2],
        event: transitions?.latestEvent(frame, alignment)?.type };
    }
  };
}
