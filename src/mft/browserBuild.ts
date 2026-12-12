// Static hosting has no extractor process. Decode compressed audio once and
// bind *both* the player and the saved timeline to those exact PCM bytes.
import type { Progress } from './folder';

const memoryLimit = 256 * 1024 * 1024;
const tooLarge =
  'This recording exceeds the browser analysis budget. Build it with the offline kit and open its music folder.';
export const audioTypes = '.wav,.mp3,.m4a,.aiff,.aif,.aifc,.flac,.ogg,.aac,.zip';

type PcmInput = Pick<AudioBuffer, 'numberOfChannels' | 'length' | 'sampleRate' | 'getChannelData'>;
export function pcmWave(audio: PcmInput, name: string): File {
  const channels = audio.numberOfChannels;
  if (channels < 1 || channels > 2) throw Error('Select a mono or stereo recording.');
  const size = audio.length * channels * 2;
  if (size + 44 > memoryLimit) throw Error(tooLarge);
  const data = new ArrayBuffer(44 + size);
  const v = new DataView(data);
  const word = (i: number, n: number) => v.setUint16(i, n, true);
  const long = (i: number, n: number) => v.setUint32(i, n, true);
  const tag = (i: number, s: string) => new Uint8Array(data, i, 4).set(new TextEncoder().encode(s));
  tag(0, 'RIFF');
  long(4, size + 36);
  tag(8, 'WAVE');
  tag(12, 'fmt ');
  long(16, 16);
  word(20, 1);
  word(22, channels);
  long(24, audio.sampleRate);
  long(28, audio.sampleRate * channels * 2);
  word(32, 2 * channels);
  word(34, 16);
  tag(36, 'data');
  long(40, size);
  for (let ch = 0; ch < channels; ch++) {
    const samples = audio.getChannelData(ch);
    for (let i = 0; i < samples.length; i++) {
      v.setInt16(
        44 + (i * channels + ch) * 2,
        Math.max(-32768, Math.min(32767, Math.round(32768 * samples[i]))),
        true,
      );
    }
  }
  return new File([data], name + '.analysis.wav', { type: 'audio/wav' });
}

interface Output {
  path: string;
  data: Uint8Array<ArrayBuffer>;
}
export async function browserBuild(input: File, progress: Progress, signal?: AbortSignal) {
  if (input.size > memoryLimit) throw Error(tooLarge);
  let audio = input;
  if (!/\.wav$/i.test(input.name)) {
    progress('Decoding ' + input.name + ' to a 24 kHz analysis WAV…');
    const ctx = new OfflineAudioContext(2, 1, 24000);
    const decoded = await ctx.decodeAudioData(await input.arrayBuffer()).catch(() => {
      throw Error(
        'The browser could not decode this recording. Try a PCM WAV or MP3, or open a prebuilt music folder.',
      );
    });
    signal?.throwIfAborted();
    audio = pcmWave(decoded, input.name);
  }
  signal?.throwIfAborted();
  progress('Starting MFT Kit 1.5.0 on this device…');
  const members = await new Promise<Output[]>((resolve, reject) => {
    const worker = new Worker(new URL('./mft-1.5.0/worker.js', document.baseURI));
    const stop = () => {
      worker.terminate();
      signal?.removeEventListener('abort', cancel);
    };
    const cancel = () => {
      stop();
      reject(signal?.reason);
    };
    signal?.addEventListener('abort', cancel, { once: true });
    worker.onmessage = ({ data }) => {
      if (data.status) {
        progress(data.status);
        return;
      }
      stop();
      if (data.error) reject(Error(data.error));
      else resolve(data.files);
    };
    worker.onerror = () => {
      stop();
      reject(Error('Could not start the browser extractor. Reload the page and try again.'));
    };
    worker.postMessage(audio);
  });
  const name = audio.name.replace(/\.wav$/i, '') + '.mft';
  const files = members.map(({ path, data }) => {
    const file = new File([data], path.split('/').pop()!);
    Object.defineProperty(file, 'webkitRelativePath', { value: name + '/' + path });
    return file;
  });
  return { files, audio, name };
}
