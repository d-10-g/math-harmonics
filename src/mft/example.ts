import type { MusicFolder } from './folder';

export const exampleTrack = 'Rite of Spring.wav';
export const exampleScore = 'The Rite of Spring.mid';

// The PCM excerpt and its verified package travel together. The score is already in the library.
export const exampleFolder: MusicFolder = {
  name: 'the bundled example',
  tracks: [exampleTrack],
  scores: [exampleScore],
  async prepare(_, progress, signal) {
    progress?.('Opening The Rite of Spring…');
    const response = await fetch('./demo/mft/rite-excerpt.zip', { signal });
    if (!response.ok) throw Error('The bundled MFT example could not be loaded.');
    const { unzipSync } = await import('fflate');
    const entries = unzipSync(new Uint8Array(await response.arrayBuffer()));
    const audio = new File([entries[exampleTrack]], exampleTrack, { type: 'audio/wav' });
    const files = Object.entries(entries).filter(([path]) => path.startsWith('Rite of Spring.mft/')).map(([path, bytes]) => {
      const file = new File([bytes], path.split('/').pop()!);
      Object.defineProperty(file, 'webkitRelativePath', { value: path });
      return file;
    });
    const { openTimeline } = await import('./recording');
    const timeline = await openTimeline(files, audio, { verifyAll: true, signal });
    return {
      ...timeline, packageStatus: 'The Rite of Spring · 32-second excerpt · ZIP includes the playback WAV',
      downloadPackage: async () => (await import('./download')).downloadPackage('Rite of Spring.mft', files, audio),
    };
  },
  async score() {
    const response = await fetch('./demo/library/rite-of-spring.mid');
    if (!response.ok) throw Error('The example MIDI score could not be loaded.');
    return response.arrayBuffer();
  },
};
