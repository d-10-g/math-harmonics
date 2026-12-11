import type { MftVisualFrame } from '../mft/visualSignals';
import type { MidiControl } from './midi';

/** A timed visual cue. Pitch (0–127) places the cue in the flight and velocity
 * (1–127) sets its intensity. A measured cue uses a display register. MIDI
 * notes carry their original octave, articulation, track and channel. */
export interface FlightEvent {
  time: number;
  duration: number;
  pitch: number;
  velocity: number;
  track: number;
  channel: number;
  source?: 'mft';
  /** Stereo energy balance for measured cues, from left (−1) to right (+1). */
  pan?: number;
  /** Stereo side-power fraction (0–1), averaged by band level for pitch-class cues. */
  stereoWidth?: number;
}

/** Shared input to Prism geometry, casting and direction. A parsed MIDI file
 * already satisfies this interface. Only a score with an authored MIDI stream
 * supplies quarter-note beats, instrument programs or MIDI controllers. */
export interface FlightScore {
  /** Direct playhead sample, independent of the sparser visual event lanes. */
  measurement?: (time: number) => MftVisualFrame;
  notes: FlightEvent[];
  duration: number;
  beats: number[];
  programs: Record<number, number>;
  controls: MidiControl[];
  channelLabels?: Readonly<Record<number, string>>;
}
