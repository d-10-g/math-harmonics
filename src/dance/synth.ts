import type { ParsedMidi } from '../lib/midi';
import { styleFor, type Style } from './score';

export const RATE = 32000;
const TAU = Math.PI * 2;

// One voice, shared by the live pads and the score renderer. Trigger noise
// is seeded to keep rerenders of the same score sample-identical.
export function addVoice(
  samples: Float32Array,
  start: number,
  pitch: number,
  velocity: number,
  duration: number,
  style: Style,
  kit = false,
) {
  const freq = 440 * 2 ** ((pitch - 69) / 12);
  const w = TAU * freq;
  const gain = 0.24 * (velocity / 127) ** 1.4;
  const bass = style === 'bass',
    pad = style === 'strings',
    horn = style === 'brass';
  const release = bass ? 0.075 : 0.24;
  const kick = kit && (pitch === 36 || pitch === 35);
  const snare = kit && [37, 38, 39, 40].includes(pitch);
  const hat = kit && (pitch === 42 || pitch === 44 || pitch >= 46);
  const length = kit ? 0.44 : duration + release;
  let noise = 57101 + pitch,
    prev = 0,
    low = 0;
  const end = Math.min(samples.length, start + Math.floor(length * RATE));
  for (let i = start; i < end; i++) {
    const t = (i - start) / RATE;
    let sound: number;
    if (kit) {
      noise = (Math.imul(1664525, noise) + 1013904223) | 0;
      const white = noise / 2147483648;
      const high = white - prev;
      prev = white;
      low += 0.56 * (white - low);
      if (kick)
        sound =
          2.25 * Math.sin(TAU * (50 * t + 1.42 * (1 - Math.exp(-72 * t)))) * Math.exp(-13 * t) +
          0.55 * high * Math.exp(-550 * t);
      else if (snare)
        sound =
          (low * 1.6 + 0.38 * high) * Math.exp(-19 * t) +
          0.8 * Math.sin(TAU * (176 * t + 0.26 * (1 - Math.exp(-120 * t)))) * Math.exp(-34 * t);
      else if (hat) sound = 0.54 * high * Math.exp(-(pitch === 46 ? 15 : 56) * t);
      else sound = 1.55 * Math.sin(1.9 * w * t + 3 * (1 - Math.exp(-24 * t))) * Math.exp(-13 * t);
      sound *= Math.min(1, t * 1600, (length - t) * 80);
    } else {
      const a = w * t;
      const envelope = Math.min(1, t / (pad ? 0.062 : 0.005)) * Math.exp((-Math.max(0, t - duration) * 5) / release);
      if (bass) {
        const phase = a + 0.17 * (1 - Math.exp(-105 * t));
        sound =
          (1.05 * Math.sin(phase) + 0.45 * Math.sin(2 * phase) + 0.32 * Math.sin(3 * phase) * Math.exp(-12 * t)) *
          Math.exp(-1.45 * t);
      } else if (pad || horn) {
        const vibrato = a + 0.13 * Math.sin(TAU * 5 * t);
        sound =
          0.54 * Math.sin(vibrato) +
          0.31 * Math.sin(a * 1.004) +
          (horn ? 0.34 : 0.18) * Math.sin(2 * vibrato) +
          0.08 * Math.sin(3 * vibrato);
      } else {
        sound =
          Math.exp(-1.85 * t) *
          (0.88 * Math.sin(a + (0.25 + (0.85 * velocity) / 127) * Math.sin(2 * a) * Math.exp(-6 * t)) +
            0.23 * Math.sin(2.006 * a) +
            0.09 * Math.sin(4.01 * a) * Math.exp(-13 * t));
      }
      sound *= envelope;
    }
    samples[i] += gain * sound;
  }
  return end - start;
}

// Produce a local, seekable backing track for MIDI files without a recording.
// Runs off the UI thread. Bound both allocations and polyphonic rendering work.
export function renderScore(score: ParsedMidi): ArrayBuffer {
  if (score.duration > 900 || score.notes.length > 100000)
    throw Error('For large scores, select the matching audio file alongside the MIDI.');
  const pcm = new Float32Array(Math.ceil(RATE * score.duration));
  let work = 0;
  for (const n of score.notes) {
    work += addVoice(
      pcm,
      Math.floor(n.time * RATE),
      n.pitch,
      n.velocity,
      n.duration,
      styleFor(n.channel, score.programs[n.channel]),
      n.channel === 9,
    );
    if (work > RATE * 4000) throw Error('For dense scores, select the matching audio file alongside the MIDI.');
  }
  const buffer = new ArrayBuffer(44 + 2 * pcm.length);
  const out = new DataView(buffer);
  const tag = (offset: number, name: string) => new Uint8Array(buffer, offset, 4).set(new TextEncoder().encode(name));
  const word = (offset: number, n: number) => out.setUint16(offset, n, true);
  const long = (offset: number, n: number) => out.setUint32(offset, n, true);
  tag(0, 'RIFF');
  long(4, buffer.byteLength - 8);
  tag(8, 'WAVE');
  tag(12, 'fmt ');
  long(16, 16);
  word(20, 1);
  word(22, 1);
  long(24, RATE);
  long(28, RATE * 2);
  word(32, 2);
  word(34, 16);
  tag(36, 'data');
  long(40, pcm.length * 2);
  for (let i = 0; i < pcm.length; i++) {
    const fade = Math.min(1, (pcm.length - i) / 400);
    out.setInt16(44 + i * 2, 30000 * fade * Math.tanh(pcm[i] * 1.75), true);
  }
  return buffer;
}
