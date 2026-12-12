import { renderScore } from './synth';
import { notesWithSustain, type ParsedMidi } from '../lib/midi';

self.onmessage = ({ data }: MessageEvent<ParsedMidi>) => {
  try {
    const audio = renderScore({ ...data, notes: notesWithSustain(data) });
    self.postMessage({ audio }, { transfer: [audio] });
  } catch (e) {
    self.postMessage({ error: e instanceof Error ? e.message : 'Unable to synthesize this score.' });
  }
};
