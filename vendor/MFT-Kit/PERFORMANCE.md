# Performance profile · MFT Kit 1.5.0

A performance timeline adds 26 regular tracks and a list of estimated notes to the enriched recording. It uses the same recording clock for all three exports. The original audio and the analysis package stay separate from the exports.

## Try it

Open `player.html` from the kit folder. Choose `demo/Three bands.mft` and `demo/Three bands.wav`. The demo plays sixteen pulses a half second apart. At about seven seconds, the pulse readout should be close to 120 BPM. Try the timing switch while paused. The piano roll shows the preceding five seconds. Each horizontal bar follows a key, its shade reflects velocity, and the right edge is the playhead. The lower register is green, the middle register amber and the upper register violet. These colors mark pitch ranges. The separate ribbons above the transport show band energy.

To try your own recording, run these commands in the unpacked kit. Substitute your own paths. Give every output a fresh name.

```sh
python3 -B -m mftkit build "take.wav" "take.mft" --profile performance
python3 -B -m mftkit inspect "take.mft" --source "take.wav"
python3 -B -m mftkit export "take.mft" "take.mid"
python3 -B -m mftkit export "take.mft" "take.notes.csv"
python3 -B -m mftkit tracks "take.mft" "take.tracks.csv" --hz 20
```

- **MIDI** carries pitch, onset, duration, estimated velocity and a separate initial pitch bend for each simultaneous note. A sequencer can open the resulting Standard MIDI File. Keep playback at its file tempo to follow the recording. A fixed 120 BPM and 500 ticks per quarter encode milliseconds, independent of the measured pulse. The file is format 0 with one track. It reuses idle channels, skips percussion channel 10, sets a two-semitone bend range via RPN 0 and resets the wheel after each release. The channels convey independent bends and have no instrument assignments. For a synth that ignores channel bends, add `--no-bends`.
- **Note CSV** gives one row per candidate. It keeps all eight note fields described below, with onset, release and duration in seconds appended. Both note exports use estimated musical times, including the initial silence. They preserve the performance timing without beat quantization. To reduce brief or weak events, try `--min-strength 0.35 --min-duration-ms 150` on either export. The defaults retain all events.
- **Track CSV** samples every regular track at 1–100 Hz, default 20. It works with older profiles too. Each row starts with frame and seconds. The frame for sample i is floor(i × sample rate ÷ Hz), with EOF included once. Each column holds its most recent measurement. Empty cells mean no window has arrived. A numerical zero can be a measurement or a documented sentinel. Columns use the kind, or the full track ID for repeated kinds. Stereo channels use `_L` and `_R`. Mid/side uses `mid_rms` and `side_rms`. A stereo performance CSV has 98 columns including the two timing fields. For prerecorded visuals, add `--alignment visual`. For native resolution, read the original tracks directly.

## Reading musical evidence

A key uses MIDI numbering, with A4 = 69 at 440 Hz. A positive cents value means sharp. Convert a valid pair to Hz with `440 * 2 ** ((key - 69 + cents / 100) / 12)`. Pitch features use the strongest resolved peaks across the mix. The lead and bass labels describe registers. One instrument may cross the split, and a stronger accompaniment may occupy either register.

| Tracks in stored order | Interpretation |
|---|---|
| `lead_midi`, `lead_cents`, `lead_strength`, `lead_velocity` | Strongest key 48–103, offset −50 to +50 cents, relative support 0–1, level estimate 1–127. A zero key means absent. |
| `bass_midi`, `bass_cents`, `bass_strength`, `bass_velocity` | Same four quantities for keys 24–47. Zero fills all four fields when absent. |
| `active_pitches`, `pitch_span` | Retained peaks, 0–6 per window, and distance in semitones between outer keys. These instantaneous peaks precede note confirmation. |
| `pitch_center`, `pitch_spread` | Amplitude-weighted mean MIDI key and standard deviation in semitones. |
| `pitch_entropy` | Entropy of the amplitude distribution over pitch classes divided by log(12). A single class has zero entropy. |
| `tuning_cents`, `tuning_focus` | Circular mean of the residual cents and magnitude of the mean vector. A low focus makes an offset hard to interpret. Check for active pitches first. |
| `tonal_fraction` | Fraction of non-DC spectral power near qualifying peaks, including partials. |
| `chord_root`, `chord_quality` | Root 0–11 starting with C and a one-based quality index. Root −1 and quality 0 mean no label. |
| `chord_fit`, `chord_margin` | Support for the best complete template and its lead over the next candidate, both 0–1. Weak or ambiguous matches may retain scores without a label. |
| `attack_strength`, `release_strength` | Positive and negative changes in five bands of compressed level, each clipped to 0–1. Both can be positive together. |
| `attack_rate_hz` | Distinct local peaks per second over about two seconds. |
| `pulse_bpm`, `pulse_strength`, `pulse_phase` | Repeating attack rate, correlation-based support and phase in cycles at the end of a roughly six-second window. Zero BPM means insufficient rhythmic support. Phase zero is the estimated pulse, and a phase near one approaches the next pulse. |

Chord labels, in index order, are `major`, `minor`, `diminished`, `augmented`, `sus2`, `sus4`, `7`, `maj7`, `m7`, `m7b5` and `7sus4`. Each template needs every chord tone. The fit is its share of pitch weight, multiplied by 0.94 when the lowest class differs from the candidate root. A label requires fit ≥ 0.76 and margin ≥ 0.035. The descriptor carries the ordered names.

### Notes and the two clocks

The offline list is sorted by estimated onset, then key. Each row has eight fields.

| Field | Meaning |
|---|---|
| `on_frame`, `off_frame` | Estimated start and exclusive end on the source frame clock. |
| `on_available`, `off_available` | Earliest boundaries at which the two decisions can be used causally. |
| `key`, `velocity` | Integer key and estimated attack level. |
| `attack_cents`, `attack_strength` | Average pitch offset and relative support across the first two qualifying windows. Strength is a heuristic from 0 to 1. |

A note requires the same key in two consecutive windows. Onset is centered on the first. One missing window is bridged. Two misses end the note at the center of the first miss. A note still present in the final window runs to EOF. A final single miss releases at its center with confirmation at EOF. A candidate observed just once is discarded. The strongest velocity from the two confirming windows is retained.

Use `causal` for a system that must wait for evidence. Use `visual` when matching a prerecorded image to the estimated sound. The full event list and the note exports are offline data and contain future releases. For causal interaction, query active keys at the current playback frame. Both clocks use half-open intervals.

```python
from mftkit import NoteTrack, PlaybackTrack, TimelineReader, export_notes, export_tracks

with TimelineReader("demo/Three bands.mft") as reader:
    notes = NoteTrack(reader)
    pulse = PlaybackTrack(reader, reader.track_id("pulse_bpm"))
    # Read every native window, including its exact availability boundary.
    first = next(reader.iter_windows(reader.track_id("lead_midi")), None)

frame = int(6.75 * notes.rate)
print(notes.active_at(frame), notes.active_at(frame, alignment="visual"))
print(pulse.at_frame(frame), notes.events[:2])
```

```js
// With an open MFT.Recording and its playback element
const notes = await recording.loadPerformance();
const frame = recording.frameAt(audio.currentTime);
const keys = notes.activeAt(frame, "causal");
const past = Math.max(0, frame - 5 * recording.manifest.source.sample_rate_hz);
notes.between(past, frame, "visual", (key, velocity, start, end, active) => {
  drawNote(key, velocity, start, end, active);  // Your drawing callback
});
```

The callback clips the bars to the requested range. `notes.events` contains the offline list. `notes.chordLabels[quality - 1]` gives the display string for a positive quality index. Check for `recording.manifest.maps?.performance` before using these calls with older recordings.

## Implementation and storage

The 0.7.0 manifest extends 0.6.0. It retains the original 37 mono or 38 stereo descriptors as a prefix. Reconstruct the combined parent with just this prefix, the original source and analysis, and the appropriate combined schema. Every extra track is a single-column little-endian float64 array. The `performance` descriptor binds the source, combined parent, percussion payload, ordered hashes of the 26 additions, parameters, column order, row count and note payload hash. The canonical `maps/performance.json` payload has one key, `notes`. The map schema is `mfl-performance-map/0.1.0`. As with the previous format, a trusted manifest digest can pin the entire package.

For rate R, pitch window W is the smallest power of two covering 160 ms. Hop H is the nearest integer to R/20. The initial skip S is (3W/2) modulo H to align centers with the older spectral grid. Start j is S + jH. Count is max(0, 1 + floor((frames − S − W)/H)). Availability is start + W. At 44.1 kHz, W = 8,192, H = 2,205 and S = 1,263. A confirmed note typically appears about 143 ms after its estimated onset.

The first 20 tracks reuse channel-pooled Hann-windowed power spectra. Local maxima are interpolated in log power. Frequency, level, local prominence, tonal power and harmonic tests filter the peaks. Velocity approximates 127 + 40 log10(peak amplitude relative to full scale), rounded and clamped to 1–127. Strength combines the tonal fraction and amplitude relative to the strongest retained peak.

The final six tracks reuse the percussion analysis. Let B be R/100 rounded to the nearest frame and D the next power of two covering 20 ms. A group of K rows covers D + (K − 1)B frames, starting at zero. The two envelope tracks use K = 2 and a one-bucket hop. Attack rate uses K = 200 and a ten-bucket hop. Pulse uses K = 600 and a 25-bucket hop. A smoothed, centered attack sequence is compared with delayed copies at 32–101 buckets, with additional evidence at twice and three times each lag. The phase uses the distribution of attacks relative to the window end. The visual clock changes the presentation time, while the phase value still describes that end.

## Limits to listen for

Overlapping instruments, harmonics, sustain pedal, reverberation and noisy attacks can add false notes, obscure quieter notes or join repeated keys. Short notes may disappear. Estimate each isolated stem separately when instrument identity matters. Velocity depends on recording level. The bend captures the initial tuning only. Neither pedals nor instrument programs are recovered from the mix. Chord templates miss omitted tones and may follow passing notes. Pulse can take half or double time, vary in rubato or disappear entirely. It gives no meter or bar lines. Support values measure signal evidence and have no calibrated probability interpretation.

The tests use known synthetic pitches, offsets, gates, chords and pulses. A successful MIDI or CSV round trip confirms that export preserved the estimates. Musical accuracy on a particular performance still requires comparison with the recording or a trusted reference.
