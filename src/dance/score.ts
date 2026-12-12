import { gmInstrumentName, notesWithSustain, type MidiNote, type ParsedMidi } from '../lib/midi';

export const CATS = [
  { name: 'Pepper', color: '#58ebcc', key: 'A', channel: 0, notes: [36, 39, 43, 46] },
  { name: 'Sunny', color: '#ffb555', key: 'S', channel: 1, notes: [72, 75, 79, 82] },
  { name: 'Luna', color: '#da9aff', key: 'D', channel: 9, notes: [38, 36, 41, 46] },
];

export const noteName = (pitch: number) =>
  ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'][pitch % 12] + (Math.floor(pitch / 12) - 1);

// An original 16-bar call and response. Both the audio renderer and the
// dancers consume these events, including the swung sixteenths and rests.
export function pocketGroove(): ParsedMidi {
  const bpm = 112,
    step = 60 / bpm;
  const notes: MidiNote[] = [];
  const chords = [
    [36, 58, 63, 67, 74],
    [32, 60, 63, 67, 70],
    [41, 60, 63, 68, 72],
    [31, 59, 62, 65, 69],
  ];
  const hooks = [
    [75, 79, 82, 79, 77, 75],
    [79, 77, 75, 72, 70, 72],
    [80, 84, 82, 80, 79, 75],
    [77, 74, 71, 74, 77, 79],
  ];
  for (let bar = 0; bar < 16; bar++) {
    const chord = chords[bar % 4],
      hook = hooks[bar % 4];
    const add = (at: number, channel: number, pitch: number, length: number, velocity: number) => {
      const swing = at % 2 === 1 ? 0.12 : 0;
      notes.push({
        time: (bar * 4 + (at + swing) / 4) * step,
        duration: (length * step) / 4,
        track: channel,
        channel,
        pitch,
        velocity,
      });
    };
    const drop = bar === 7 || bar === 15;
    const kicks = drop ? [0, 3, 6, 10] : bar % 2 ? [0, 6, 9, 11] : [0, 3, 7, 8, 14];
    for (const at of kicks) add(at, 9, 36, 1, at % 4 ? 98 : 123);
    for (const at of drop ? [4, 10, 12, 13, 14, 15] : [4, 12]) add(at, 9, 38, 1, at % 4 ? 74 : 113);
    for (let at = 0; at < (drop ? 10 : 16); at += 2) add(at, 9, at === 14 ? 46 : 42, 1, at % 4 ? 66 : 39);
    const bass = chord[0];
    for (const [at, interval, len] of [
      [0, 0, 2.65],
      [3, 12, 0.78],
      [6, 7, 1.35],
      [8, 0, 1.7],
      [11, 10, 0.75],
      [12, 12, 1.38],
      [14, 7, 1.4],
    ]) {
      if (drop && at > 8) break;
      add(at, 0, bass + interval, len, at % 4 ? 87 : 117);
    }
    for (const at of drop ? [0, 6] : bar % 2 ? [2, 7, 10] : [0, 6, 11]) {
      for (const pitch of chord.slice(1)) add(at, 1, pitch, at === 6 ? 3 : 1.64, at === 6 ? 69 : 56);
    }
    const rhythm = bar % 4 < 2 ? [2, 5, 7, 10, 12, 14] : [0, 3, 6, 9, 10, 14];
    rhythm.forEach((at, i) => {
      if ((drop && at > 10) || ((bar === 4 || bar === 12) && at < 8)) return;
      add(at, 1, hook[(i + (bar >= 8 ? 2 : 0)) % 6], i % 3 ? 1.35 : 2.4, i % 3 ? 86 : 106);
    });
  }
  return {
    bpm,
    duration: step * 64,
    beats: Array.from({ length: 65 }, (_, i) => i * step),
    notes: notes.sort((a, b) => a.time - b.time),
    controls: [],
    programs: { 0: 33, 1: 4, 9: 0 },
    trackCount: 3,
  };
}

export type Style = 'bass' | 'drums' | 'keys' | 'strings' | 'brass';
export function styleFor(channel: number, patch?: number): Style {
  if (channel === 9 || patch === 47 || (patch >= 112 && patch <= 119)) return 'drums';
  if ((patch >= 32 && patch <= 39) || patch === 43 || patch === 58) return 'bass';
  if (patch >= 40 && patch <= 55) return 'strings';
  if (patch >= 56 && patch <= 79) return 'brass';
  return 'keys';
}

export type Cue = MidiNote & { style: Style; side: number; turn?: number };
export type Part = {
  id: string;
  name: string;
  notes: Cue[];
  sustain: Map<number, Cue[]>;
  turns: Cue[];
  center: number;
};
export type Arrangement = { beats: number[]; bpm: number; duration: number; auto: Part[]; channels: Part[] };

function part(id: string, name: string, notes: Cue[]): Part {
  const sustain = new Map<number, Cue[]>();
  const turns: Cue[] = [];
  // A long chord can start well before the local attack window. Index only
  // the continuation, so an arbitrary seek never replays the whole piece.
  for (const note of notes) {
    // Keep one turn at a time, even when several channels share a dancer.
    const previous = turns.at(-1);
    if (note.turn && (!previous || previous.time + previous.turn! + 1 < note.time)) turns.push(note);
    if (note.duration < 0.85) continue;
    for (let sec = Math.floor(note.time + 1.25); sec <= note.time + note.duration + 0.4; sec++) {
      if (!sustain.has(sec)) sustain.set(sec, []);
      sustain.get(sec)!.push(note);
    }
  }
  const center = notes.reduce((a, b) => a + b.pitch, 0) / Math.max(1, notes.length);
  return { id, name, notes, sustain, turns, center };
}

export function arrange(midi: ParsedMidi): Arrangement {
  if (!midi.notes.length) throw new Error('No notes in this score.');
  const all: Cue[] = [];
  const voices = new Map<number, Cue[]>();
  const turns = new Map<number, number>();
  const attacks = new Map<number, { time: number; side: number }>();
  for (const n of notesWithSustain(midi)) {
    const style = styleFor(n.channel, midi.programs[n.channel]);
    const prior = attacks.get(n.channel);
    const side = !prior ? 1 : n.time - prior.time < 0.025 ? prior.side : -prior.side;
    attacks.set(n.channel, { time: n.time, side });
    const note: Cue = { ...n, style, side };
    // A strong attack near a phrase boundary can start a turn. Stagger
    // instruments so the whole cast never performs the same turn in unison.
    const shift = style === 'bass' ? 0 : style === 'drums' ? 8 : 4;
    const beat = beatAt(midi, n.time) + shift;
    if (beat % 16 >= 14 && n.velocity >= 85 && Math.floor(beat / 16) !== turns.get(n.channel)) {
      note.turn = Math.max(0.61, Math.min(1.16, 104 / midi.bpm));
      turns.set(n.channel, Math.floor(beat / 16));
    }
    if (!voices.has(n.channel)) voices.set(n.channel, []);
    voices.get(n.channel)!.push(note);
    all.push(note);
  }
  const channels = [...voices]
    .sort(([a], [b]) => a - b)
    .map(([channel, notes]) =>
      part(String(channel), gmInstrumentName(channel, midi.programs[channel]) + ' · ' + (channel + 1), notes),
    );
  const lanes: Cue[][] = [[], [], []];
  const labels: string[][] = [[], [], []];
  const preferredLane = (voice: Part) => ({ bass: 0, keys: 1, drums: 2, brass: 2, strings: 1 })[voice.notes[0].style];
  if (channels.length >= 3) {
    // Keep whole instruments together. The busiest specialist gets its
    // preferred dancer first. Fill any empty roles before doubling up.
    const sorted = [...channels].sort((a, b) => b.notes.length - a.notes.length);
    for (const [i, voice] of sorted.entries()) {
      const preferred = preferredLane(voice);
      const free = [0, 1, 2].filter((k) => !labels[k].length);
      const eligible = free.length === sorted.length - i ? free : [0, 1, 2];
      const cost = (k: number) => lanes[k].length + (k === preferred ? 0 : voice.notes.length * 0.7);
      const target = eligible.sort((a, b) => cost(a) - cost(b))[0];
      lanes[target] = lanes[target].concat(voice.notes);
      labels[target].push(voice.name.split(' · ')[0]);
    }
    for (const lane of lanes) lane.sort((a, b) => a.time - b.time);
  } else if (channels.length === 2) {
    // A duet keeps the kit (or bass, then the sparser voice) on one cat.
    // The other instrument gets two dancers, split at a pitch boundary.
    const lead =
      channels.find((v) => v.notes[0].style === 'drums') ??
      channels.find((v) => v.notes[0].style === 'bass') ??
      (channels[0].notes.length <= channels[1].notes.length ? channels[0] : channels[1]);
    const pair = channels[0] === lead ? channels[1] : channels[0];
    const solo = preferredLane(lead);
    const [lo, hi] = [0, 1, 2].filter((i) => i !== solo);
    lanes[solo] = lead.notes;
    labels[solo].push(lead.name);
    const pitches = pair.notes.map((n) => n.pitch).sort((a, b) => a - b);
    const same = pitches[0] === pitches.at(-1);
    const split = Math.min(pitches[Math.floor(pitches.length / 2)], pitches.at(-1)! - 1);
    pair.notes.forEach((n, i) => lanes[(same ? i % 2 === 0 : n.pitch <= split) ? lo : hi].push(n));
    labels[lo].push(pair.name + (same ? ' · odd' : ' · low'));
    labels[hi].push(pair.name + (same ? ' · even' : ' · high'));
  } else {
    // Piano and other single-part scores stay polyphonic. Split at pitch
    // quantiles rather than sending every attack to all three characters.
    const pitches = all.map((n) => n.pitch).sort((a, b) => a - b);
    const unique = [...new Set(pitches)];
    const low = Math.min(pitches[Math.floor(pitches.length / 3)], unique[Math.max(0, unique.length - 3)]);
    const high = Math.min(
      Math.max(pitches[Math.floor((pitches.length * 2) / 3)], unique[unique.indexOf(low) + 1] ?? low),
      unique[unique.length - 2] ?? low,
    );
    for (const [i, n] of all.entries()) {
      const lane = unique.length < 3 ? i % 3 : n.pitch <= low ? 0 : n.pitch <= high ? 1 : 2;
      lanes[lane].push(n);
    }
    (unique.length < 3 ? ['First hit', 'Second hit', 'Third hit'] : ['Low notes', 'Mid notes', 'High notes']).forEach(
      (s, i) => labels[i].push(s),
    );
  }
  const auto = lanes.map((lane, i) =>
    part('auto', labels[i].length > 1 ? labels[i][0] + ' +' + (labels[i].length - 1) : labels[i][0], lane),
  );
  return { beats: midi.beats, duration: midi.duration, bpm: midi.bpm, auto, channels };
}

export function upperBound<T>(rows: T[], time: number, get: (row: T) => number) {
  let lo = 0,
    hi = rows.length;
  while (lo < hi) {
    const i = (lo + hi) >>> 1;
    if (get(rows[i]) <= time) lo = i + 1;
    else hi = i;
  }
  return lo;
}
export function beatAt(score: Pick<Arrangement, 'beats' | 'bpm'>, time: number) {
  const beats = score.beats;
  const i = Math.max(0, upperBound(beats, time, (n) => n) - 1);
  const step = (beats[i + 1] ?? (beats[i] ?? 0) + 60 / score.bpm) - (beats[i] ?? 0);
  return i + (time - (beats[i] ?? 0)) / Math.max(0.04, step);
}
