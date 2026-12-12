import { parseMidi, type ParsedMidi } from '../lib/midi';
import { MIDI_LIBRARY } from '../lib/musicLibrary';
import { pocketGroove, arrange, CATS, type Arrangement, type Cue } from './score';
import { addVoice, RATE } from './synth';
import type { LiveHit } from './choreography';

import type { Prepared, Progress } from '../mft/folder';
import { exampleFolder, exampleTrack } from '../mft/example';
import { danceRecording } from './recording';

export type Track = { recording?: Prepared; id: string; name: string; audio: string; score: Arrangement };
export const DEMO = 'pocket';
export const DEMO_NAME = 'Pocket Groove';
export const MFT_DEMO = 'mft';
export const MFT_DEMO_NAME = 'The Rite of Spring · MFT excerpt';

function synthesize(score: ParsedMidi, signal: AbortSignal): Promise<string> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./audio.worker.ts', import.meta.url), { type: 'module' });
    const abort = () => {
      worker.terminate();
      reject(signal.reason);
    };
    const done = () => {
      worker.terminate();
      signal.removeEventListener('abort', abort);
    };
    signal.addEventListener('abort', abort, { once: true });
    worker.onerror = () => {
      done();
      reject(Error('Audio synthesis failed. Try a MIDI and audio pair.'));
    };
    worker.onmessage = ({ data }) => {
      done();
      if (data.error) reject(Error(data.error));
      else resolve(URL.createObjectURL(new Blob([data.audio], { type: 'audio/wav' })));
    };
    worker.postMessage(score);
  });
}
export async function loadTrack(
  id: string,
  signal: AbortSignal,
  files: File[] = [],
  progress: Progress = () => {},
): Promise<Track> {
  if (id === 'recording' || id === MFT_DEMO) {
    const { audioSelection } = await import('../mft/folder');
    const folder = id === MFT_DEMO ? exampleFolder : audioSelection(files[0]);
    const recording = await folder.prepare(id === MFT_DEMO ? exampleTrack : files[0].name, progress, signal);
    signal.throwIfAborted();
    const score = danceRecording(recording, 'visual');
    const name = id === MFT_DEMO ? MFT_DEMO_NAME : files[0].name;
    return { id, name, score, recording, audio: URL.createObjectURL(recording.playbackFile) };
  }
  const builtIn = MIDI_LIBRARY.find((t) => t.id === id);
  let midi: ParsedMidi, name: string, audioFile: File | undefined;
  if (id === DEMO) {
    midi = pocketGroove();
    name = DEMO_NAME;
  } else if (builtIn) {
    const resp = await fetch(builtIn.mid, { signal });
    if (!resp.ok) throw Error('Could not load this score.');
    midi = parseMidi(await resp.arrayBuffer());
    name = builtIn.name;
  } else {
    const scores = files.filter((f) => /\.midi?$/i.test(f.name));
    const audio = files.filter((f) => /\.(mp3|wav|m4a|ogg|aac|flac)$/i.test(f.name));
    if (scores.length !== 1 || audio.length > 1 || files.length !== scores.length + audio.length)
      throw Error('Choose one .mid or .midi file and optionally its matching audio file.');
    midi = parseMidi(await scores[0].arrayBuffer());
    name = scores[0].name.replace(/\.midi?$/i, '');
    audioFile = audio[0];
  }
  signal.throwIfAborted();
  const score = arrange(midi);
  const audio = builtIn?.audio ?? (audioFile ? URL.createObjectURL(audioFile) : await synthesize(midi, signal));
  return { id, name, audio, score };
}

export function releaseTrack(t: Track | undefined) {
  if (t?.audio.startsWith('blob:')) URL.revokeObjectURL(t.audio);
}

// Pads and incoming MIDI use wall time, so they are playable while the
// arrangement is paused. Incoming MIDI is read only, never echoed to a port.
export class LivePads {
  context?: AudioContext;
  hits: LiveHit[][] = [[], [], []];
  count = [0, 0, 0];
  private output?: GainNode;
  private muted = true;
  private keys = new Map<string, LiveHit>();
  enableSound() {
    this.context ??= new AudioContext();
    if (!this.output) {
      this.output = this.context.createGain();
      this.output.gain.value = this.muted ? 0 : 0.7;
      this.output.connect(this.context.destination);
    }
    void this.context.resume().catch(() => {});
  }
  setMuted(muted: boolean) {
    this.muted = muted;
    if (this.output) this.output.gain.value = muted ? 0 : 0.7;
  }
  press(i: number, pitch?: number, velocity = 112, channel?: number) {
    const now = performance.now() / 1000;
    const cat = CATS[i],
      j = this.count[i]++;
    const note: Cue = {
      time: 0,
      track: i,
      velocity,
      pitch: pitch ?? cat.notes[j % 4],
      channel: channel ?? cat.channel,
      duration: channel == null ? 0.19 : 8,
      side: j % 2 ? 1 : -1,
      style: i === 2 && (channel == null || channel === 9) ? 'drums' : i === 0 ? 'bass' : 'keys',
    };
    const live = { note, at: now };
    if (channel != null) {
      this.release(channel, note.pitch);
      this.keys.set(channel + '-' + note.pitch, live);
    }
    this.hits[i] = [
      live,
      ...this.hits[i].filter((h) => now - h.at < Math.max(h.note.duration + 0.41, 1.26)).slice(0, 47),
    ];
    const ctx = this.context;
    if (!ctx || !this.output || this.muted) return;
    const buf = ctx.createBuffer(1, RATE, RATE);
    addVoice(buf.getChannelData(0), 0, note.pitch, velocity, 0.28, note.style, note.style === 'drums');
    const source = ctx.createBufferSource();
    source.buffer = buf;
    source.connect(this.output);
    source.start();
  }
  release(channel: number, pitch: number) {
    const key = channel + '-' + pitch;
    const held = this.keys.get(key);
    if (!held) return;
    held.note.duration = Math.max(0.06, Math.min(8, performance.now() / 1000 - held.at));
    this.keys.delete(key);
  }
  midi = (e: MIDIMessageEvent) => {
    if (!e.data || e.data.length < 3) return;
    const [cmd, pitch, v] = e.data,
      channel = cmd & 15,
      type = cmd & 240;
    if (type === 128 || (type === 144 && !v)) this.release(channel, pitch);
    else if (type === 144) this.press(channel === 9 ? 2 : pitch < 52 ? 0 : pitch < 73 ? 1 : 2, pitch, v, channel);
  };
}
