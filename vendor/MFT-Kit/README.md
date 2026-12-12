# MFT Kit 1.5.0

Build a musical timeline from WAV, MP3, M4A or AIFF, then play the audio and visualize its measurements together. The kit runs offline and includes its extractor, calibrations, readers and a playable example.

## New in 1.5.0

The **performance** profile adds 26 regular tracks and a note list. The kit now measures 64 regular tracks for stereo or 63 for mono. The new tracks cover lead and bass pitch, tuning, velocity, harmony, pitch distribution, attacks, releases and pulse. Each note carries both its estimated timing and the time that the evidence becomes available.

The [performance guide](PERFORMANCE.md) explains the estimates, exports and limitations. Use the note stream as a starting point for transcription or as input to a visual instrument. Overlapping sounds can create false pitches or hide real ones.

## Play the example

1. Unzip the kit. The full ZIP includes a synthetic demo with its MIDI, notes and track CSVs. In the runtime ZIP, run `python3 -B make_demo.py` once from the kit directory to generate it, or choose your own MFT and original WAV. Open `player.html` in a desktop browser with local directory selection and Web Crypto support. Keep the two adjacent JavaScript files beside it.
2. Click **Choose MFT folder** and select the **Three bands.mft** directory inside `demo`. Click **Choose original WAV** and select **Three bands.wav**. Either selection can come first. Directory access is local to the page.
3. Press Play. The green, amber and violet ribbons show two seconds of low-, mid- and high-band energy. The five-second piano roll follows the estimated notes. Use **Track at playhead** to inspect any regular track. The readouts show spectral shape, crest factor, stereo measurements, harmonic motion and the latest acoustic event. Try pausing, dragging the playhead backward and changing playback speed. **Strict causal** uses the first available frame. **Perceptual center** uses the center of a measurement window or the estimated occurrence of an event.

You can select an existing corpus package and the matching original WAV in the same way. The player checks the WAV's SHA-256 before enabling playback. A renamed byte-identical file works. Re-encoding a recording gives it a different identity.

For a package imported from MP3, M4A or AIFF, choose the `.mft` folder and press Play. It includes a verified copy of the exact decoded audio used for analysis.

## Export the demo

From the unpacked kit, run any of these commands. The destinations must be new files outside the package. The first two commands require the performance profile. The last works on older packages as well.

```sh
python3 -B -m mftkit export "demo/Three bands.mft" "result.mid"
python3 -B -m mftkit export "demo/Three bands.mft" "notes.csv"
python3 -B -m mftkit tracks "demo/Three bands.mft" "tracks.csv" --hz 20
```

## Create a package

The Python tools use Python 3.12+ with POSIX descriptor-relative file operations (macOS or Linux; use WSL on Windows). Importing MP3, unprotected AAC or Apple Lossless M4A, or AIFF (`.aiff`, `.aif`, `.aifc`) uses Apple's installed audio tools on macOS. The resulting packages can be read and played on other platforms. Enter the unpacked kit directory and run either build example with your own paths.

```sh
python3 -B -m mftkit build "/path/to/My Song.wav" "/path/to/My Song.mft"
python3 -B -m mftkit build "/path/to/My Song.m4a" "/path/to/My Song.m4a.mft"
python3 -B -m mftkit inspect "/path/to/My Song.m4a.mft" --source "/path/to/My Song.m4a"
```

Choose an existing writable parent and a new destination. Move the resulting directory as a unit. The original can live anywhere. `inspect --source` verifies the supplied original against the package's source identity. `--wav` remains an alias.

| Default `--profile auto` | Package | Contents |
|---|---|---|
| Through 60:00, inclusive | Performance 0.7.0 | All enriched measurements, plus 26 tracks and timed notes |
| Over 60:00 through 2:00:00, inclusive | Combined 0.5.0 for integer PCM, 0.5.1 for float | Numerical tracks, including attack bands, chroma, rhythm and slower measurements; the maps list is empty |

Choose `--profile performance` to require 0.7.0. For compatibility with Kit 1.4 readers, choose `--profile enriched` (0.6.0) or `--profile combined` (0.5.x). These older profiles keep 38 regular tracks for stereo and 37 for mono. Duration is measured in analysis frames. The kit supports mono/stereo audio at 8–192 kHz. WAV inputs use classic PCM16, PCM24 or supported finite IEEE float32. The 1 GiB limits for source files and decoded WAVs and the 256 MiB timeline payload limit can be reached before two hours. One hour of 48 kHz stereo float32 exceeds the decoded WAV limit. Auto chooses by duration. Combined supports a faster numerical-only build at any supported duration. `inspect` reports the actual schema, tracks and map names.

Both performance and enriched builds include the combined feature bank, acoustic and percussion maps, and musical-context and pitch estimates where applicable. The kit selects render-specific calibrations by exact WAV hash. Newly imported files ordinarily use the general calibration. The original audio stays untouched. Imports record the original hash, Apple's decoder and macOS build, and the inner timeline digest. The inner timeline pins the float32 playback WAV and its frame clock. The decoder's returned frame zero defines time zero, with no extra trim, gain, resampling or channel mixing. Decoded samples outside full scale are clipped to ±1 and counted in `import.decoder.clipped_samples` in the inspection output. [Format specification](MFT_FORMAT.md)

## Acoustic measurements

Performance and enriched builds measure ten acoustic signals about five times per second.

| Signal | What it measures |
|---|---|
| Spectral centroid | Power-weighted average frequency in Hz |
| Spectral bandwidth | Power-weighted spread around the centroid in Hz |
| 85% spectral rolloff | Lowest frequency bin reaching 85% of cumulative power, in Hz |
| Spectral flatness | Geometric mean divided by arithmetic mean of bin powers, from 0 to 1 |
| Crest factor | Peak amplitude divided by RMS, expressed in dB |
| Stereo balance | Difference between right and left AC energy divided by their total, from −1 (left) to +1 (right) |
| Stereo correlation | Zero-lag correlation of the centered left and right waveforms, from −1 to +1 |
| Low, mid and high stereo width | Fraction of band power in the stereo side channel for 30–160 Hz, 160–2,000 Hz and 2,000 Hz through Nyquist |

The player marks unavailable values with a dash, including stereo measurements for mono audio. `reader.read_map("acoustics")` in Python and `recording.readMap("acoustics")` in JavaScript return the stored rows. The descriptor in `manifest.maps.acoustics` declares the column order and native-frame grid. For playback, JavaScript also offers `const acoustics = await recording.loadAcoustics()` and `acoustics.atFrame(frame, "causal")`. [Measurement and timing contract](MFT_FORMAT.md#acoustic-signal-map-010)

## Harmonic motion and acoustic events

The `transitions` map compares adjacent one-second pitch profiles about five times per second. It reports the original distance, the best distance after a semitone rotation, and a candidate shift where the tonal evidence and match margin qualify. Its event lane contains spectral attacks, level attacks, sustained harmonic shifts, and transitions into and out of quiet. Each event gives a measured strength, an estimated occurrence frame and a first available frame. [Motion and event contract](MFT_FORMAT.md#transition-map-010)

Use `reader.read_map("transitions")` in Python or `recording.readMap("transitions")` in JavaScript for the raw rows and events. `await recording.loadTransitions()` returns a sampler with `atFrame(frame, alignment)` for harmonic motion, `latestEvent(frame, alignment)` for a seek-safe readout, and `eventsBetween(previousFrame, frame, alignment)` for events in the half-open playback interval `(previousFrame, frame]`. Use `-1` as the previous frame to include frame zero. The default alignment is causal.

## Reuse a sibling package

From the unpacked kit, `python3 -B -m mftkit ensure "/path/to/My Song.wav"` returns the absolute path to `My Song.mft`. The same command with `My Song.mp3` uses `My Song.mp3.mft`. It verifies an existing package and its original, or builds it once beside the original on a cache miss. Concurrent `ensure` calls in the same directory serialize. A stale, incomplete or corrupt sibling raises an error. The explicit `build` command always requires a new path. `ensure(source, profile="auto")` is also available in Python. An explicit profile requires the same profile in a cached sibling.

An automatic cache hit keeps the existing profile. To add performance measurements to an older recording, build a new package beside the existing one.

```sh
python3 -B -m mftkit build "/path/to/My Song.m4a" "/path/to/My Song.performance.mft" --profile performance
```

A local Node host can retain its existing MIDI preference, then check for a sibling MFT. For the user-initiated build action or to validate a cached sibling, call the kit executable with separate arguments. A browser file picker can access files the user selected; filesystem discovery belongs in the host.

```js
import { execFile } from "node:child_process";
import { promisify } from "node:util";
const run = promisify(execFile);
async function ensureTimeline(kitDirectory, absoluteAudioPath) {
  const { stdout } = await run("python3", ["-B", "-m", "mftkit", "ensure", absoluteAudioPath],
                               { cwd: kitDirectory });
  return stdout.trimEnd();
}
```

A full source hash and payload validation still cost I/O on a cache hit. Extraction time varies with profile, audio and CPU. Use a background task in the host for builds and verification.

## Embed in a Python project

Copy the entire `mftkit/` directory into your project's import path. The build process isolates its own engine from your application's modules and writes scratch data beside the requested output. Use a background job for extraction or initial verification. Load only the tracks your renderer needs before playback.

```python
from mftkit import build, TimelineReader, PlaybackTrack

# Run once for a new WAV.
package = build("take.wav", "take.mft")
with TimelineReader(package) as reader:
    reader.verify_source("take.wav")
    low = PlaybackTrack(reader, reader.track_id("band_low"))
    # Other processing: stream reader.iter_windows(track_id) or reader.read_map("music") when that role is present.

# In the render callback, supply the original WAV player's current source position.
def brightness(playback_seconds):
    channels = low.at_seconds(playback_seconds)
    return max(channels) if channels is not None else 0.0
```

For an imported package, pass the original file to `reader.verify_source(original)` and use `reader.playback_audio` as the audio player's WAV path. `reader.import_receipt` exposes the import metadata. For a player that reports integer source frames, call `low.at_frame(frame)` directly. Use `reader.manifest` to enumerate descriptors and map roles. Some kinds have multiple grids. Pass a track ID to `PlaybackTrack` when choosing a specific resolution. Python open validates the inventory, schema, sizes and numerical payloads.

## Embed in a browser or desktop web view

Copy `mft.js` into your assets and load it as a classic script before your code. Supply the FileList from an `<input type="file" webkitdirectory multiple>`. Pass the matching original WAV as the second argument for a WAV package. An imported package can open with the FileList alone. You can also pass its original audio file for an additional identity check.

```js
const recording = await MFT.Recording.open(folderInput.files, wavInput.files[0]);
const descriptor = recording.manifest.features.find(t => t.kind === "band_low");
const low = await recording.loadTrack(descriptor.id);
const objectURL = URL.createObjectURL(recording.playbackFile);
audio.src = objectURL;  // An HTMLAudioElement with user-operated playback controls.

function render() {
  const frame = recording.frameAt(audio.currentTime);
  const channels = low.atFrame(frame);  // null until the first complete window
  yourRenderer.setBass(channels ? Math.max(...channels) : 0);
}
// Call render on animation frames while playing, and on pause, seek and initial load.
// On teardown pause and detach the audio source, then URL.revokeObjectURL(objectURL).
```

`recording.readMap(role)` returns a Promise for a verified JSON payload. Discover roles through `recording.manifest.maps` and use each map's own columns and release semantics. The browser checks the playback WAV on open and the content digest of every track or map it loads. Its Web Crypto implementation buffers the WAV for the initial hash. The Python reader provides full-package validation. The player uses the browser's native WAV decoder and makes no network requests.

The portable Python and browser readers tolerate ordinary Finder metadata files named `.DS_Store` or `._<name>` in the package root and the declared feature/map directories. All required members and data digests continue to be checked as described above. The browser rejects unrelated files in its selected file list. To pin a known manifest too, pass `{expectedManifestSha256: hexDigest}` as the third argument to `MFT.Recording.open`, or use Python's `TimelineReader.for_experiment(package, expected_manifest_sha256=hex_digest)`.

## Synchronization contract

The transport position is media time in seconds. Multiply by the analysis sample rate, round down, and clamp to the source endpoints. For each regular track, row zero is available at `first_start_frame + required_source_offset_frames`. Row i becomes available i hops later. Hold its value until the next release. Before the first release, including empty tracks, the reader returns no value. Hold the final row through EOF. All channels in a row are preserved. Signed rhythm tracks retain their signs.

A seek directly selects the corresponding row on each native grid. The display refresh loop schedules paint and never advances the music clock. A renderer with stateful simulated populations should restore a checkpoint or replay its model when seeking. Browser time precision, display refresh and audio-device buffering limit physical synchronization. Verify end-to-end sound/display latency on the target hardware when that matters.

### Prerecorded visual timing

The default clock is causal. For a visual use `track.atFrame(frame, "visual")` in JavaScript, or `track.at_frame(frame, alignment="visual")` and `at_seconds(..., alignment="visual")` in Python. The visual clock anchors regular windows at `start + floor(window_frames / 2)`. It can show values learned from subsequent audio samples, including seconds of lookahead on long windows. Pitch-window support depends on sample rate and FFT rounding. Centering is a display convention and device latency is separate.

For map events, supply the two native frame indices to the same timing convention. For a `percussion.flux` pair `[attack, available]`, call `MFT.presentationFrame(available, attack, mode)`. For a pitch window, pass its release and `start + Math.floor(width / 2)`. Python exposes `presentation_frame(available, visual, alignment=mode)`. The player renders the regular band tracks and uses these timing conventions on the piano roll. Source frames, model inputs and saved package bytes retain their original meanings when the display switches clocks.


## Verify the kit

Run `python3 -B -m unittest discover -s tests -v` from the kit folder. The tests use temporary audio and the Python standard library. To check the browser reader with the demo present, run `node tests/reader.mjs` with Node 22 or later. Node is optional for playback and extraction.
