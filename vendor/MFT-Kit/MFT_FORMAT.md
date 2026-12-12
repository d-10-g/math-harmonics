# Musical Forcing Timeline file format

**MFT Kit 1.5.0** uses performance schema **0.7.0** by default for recordings through one hour. See the [performance profile specification](PERFORMANCE.md#implementation-and-storage) for its additional tracks, note map, timing and parent identity. The [kit instructions](README.md#create-a-package) describe the portable CLI. The older commands below refer to the underlying research engine.

The engine uses `pack` for enriched schema **0.6.0**. The lower-level `analyze` command and Python API write the combined measurements, schema 0.5.0 for integer PCM and 0.5.1 for native IEEE float32. Every profile uses integer source-frame timing. New manifests identify producer 0.6.0.

| Profile | Schema | CLI selection | Earliest compatible producer |
|---|---|---|---|
| Baseline | 0.1.0 | `--baseline` | 0.1.0 |
| Multiscale | 0.2.0 | `--multiscale` | 0.3.0 |
| Extended | 0.3.0 | `--extended` | 0.4.0 |
| Rhythm | 0.4.0 | `--rhythm` | 0.5.0 |
| Combined integer PCM | 0.5.0 | `analyze` default or `--combined` | 0.6.0 |
| Combined native float32 | 0.5.1 | `analyze` on a float32 WAV | 0.6.0 |
| Enriched corpus package | 0.6.0 | `pack` or Kit `--profile enriched` | 0.6.0 |
| Performance | 0.7.0 | Kit `--profile performance` | Kit 1.5.0 with 0.6.0 combined engine |

To reproduce the old default of RMS and peak alone, specify `--baseline` or `analyze(..., profile="baseline")`. The Python API accepts all five profile names, and still accepts its historical opt-in keyword flags. Existing analyses can open archived packages in place with `TimelineReader`.

## Package

Baseline through combined packages contain `manifest.json` and `features/` at their root. Enriched and performance packages also contain `maps/`. Its feature files follow the paths below. The archival reader rejects every extra member. The portable readers tolerate ordinary Finder sidecar files in the declared directories. Python readers reject symlinks, hard-linked payload members and special files. Missing manifest means incomplete output. Payloads are IEEE-754 little-endian binary64, row-major [count,columns], finite values inside the specified track range, exactly 8*count*columns bytes. Empty tracks have empty payloads.

Canonical JSON: UTF-8, sorted keys, compact comma/colon separators, no NaN/Infinity, one final newline. Reject duplicate keys, noncanonical encoding, depth>16, unknown keys, wrong types (booleans are not integers), unsafe paths. SHA-256 strings are 64 lowercase hexadecimal characters. Externally hash manifest bytes for package identity; no self-hash field.

## Exact fields

The shared top-level fields are schema_version, source, analysis and features. Enriched and performance packages also require combined_manifest_sha256 and maps.

source: sha256, sample_rate_hz, frame_count, channels, encoding. The encoding is PCM_S16LE or PCM_S24LE for integer PCM and IEEE_FLOAT32LE for native binary32. Source limits in SECURITY.md apply. A frame contains all channels. Empty data is valid but supplies no complete windows. The approved acceptance of 18-byte tag-1 PCM format chunks with zero extension length changes no encoding or MFT fields; complete-file source hashing still includes the original header bytes. Integer PCM inputs may use this WAV extension with each supported profile.

The `analysis` object contains `software` (mfl), `software_version` (0.1.0, 0.2.0, 0.3.0, 0.4.0, 0.5.0 or 0.6.0), `code_sha256`, `python_implementation`, `python_version`, `platform`, `machine` and `numerical_backend` (`python-int+math.sqrt` for baseline, `python-int+binary64-math-sumprod-v1` for derived profiles). The digest hashes `src/*.py` in sorted relative-path order. For each file the bytes are its UTF-8 project-relative name, NUL, file content, NUL. Paths to source audio, timestamps and executable paths are excluded. Byte identity is scoped to the same implementation, runtime and platform. The original 0.1.0 reader rejects packages bearing the newer producer version.

features: RMS then peak per requested grid, in request order, at most four distinct grids. These baseline tracks have the following fields.
- id: `<kind>_w<W>_h<H>`, kind rms or peak.
- kind, algorithm: rms/pcm-rms-v1 or peak/pcm-peak-v1.
- path: `features/<id>.f64le`.
- dtype: float64-le; shape: [count,channels].
- unit: linear_full_scale; channel_policy: per-channel; normalization: signed_pcm_full_scale.
- grid: first_start_frame (0), window_frames (W), hop_frames (H), count.
- anchor: window_start; boundary_policy: complete_windows.
- required_source_offset_frames: W; filter_delay_frames: 0.
- file_sha256: exact payload digest.

## Timing and values

For user-selected RMS/peak grids, 1 <= H <= W <= 2**20. Fixed derived windows use the source-rate formulas below. Row j anchors at s=S+j*H and measures [s,s+W). S is first_start_frame, zero except on performance pitch tracks. K=0 for N<S+W, else K=1+(N-S-W)//H. Required-source boundary s+W is logical availability, not hardware latency. All profiles omit partial windows. There is no implicit interpolation or extrapolation. Each track declares its channel policy. Empty means insufficient support; no missing value becomes silence. Covered end is S+(K-1)*H+W for nonempty tracks, 0 otherwise; uncovered tail is N-covered_end.

Signed b-bit PCM q has divisor 2**(b-1). The baseline range is [0,1]. RMS=sqrt(sum(q*q)/W)/divisor, peak=max(abs(q))/divisor. Accumulation uses integers before final float operations. These are digital measurements, not notes/loudness/confidence/physical energy. Future consumers must explicitly choose descriptive alignment or causal release and control relative delays.

Readers validate metadata, grids/count/shape, ordering, all payload sizes, values and hashes. Optional source verification compares complete-file hash and parsed metadata. A package alone does not authenticate claimed source or code identity. Practical budgets keep all coordinate integers exactly interoperable.

Population trajectories and E1 result records are separate experiment artifacts, not new MFT feature kinds. E1 consumes the existing RMS track with explicit availability/hold rules in E1_PROTOCOL.md; it does not modify this raw-feature schema or source package.

In API 0.2.0, `TimelineReader.iter_windows(track_id)` yields a triple of start frame, exclusive support end (also its availability boundary) and the tuple of per-channel measurements. All integer coordinates are local to the identified source recording. `iter_rows(track_id)` retains its original return type. Iterators have independent positions on the opened payload. Consumers must keep the reader open through iteration. Neither accessor fills gaps or invents a final hold interval.


## Multiscale schema 0.2.0

One to four RMS/peak pairs appear first. Their IDs, metadata and payload meaning match schema 0.1.0. Exactly 21 derived tracks follow in the table order. All carry per-channel `float64-le` values in linear full scale. Their IDs use the same `<kind>_w<W>_h<H>` convention. Each also carries an exact `parameters` object and a two-integer `value_range`. The reader regenerates and verifies the expected algorithm, parameters, order, support, range and payloads. In the formulas below, F is the source sample rate in Hz, P = (F+2)//5 and Q = (F+2)//4.

| Track kinds in order | W frames | H frames | Range | Measurement |
|---|---:|---:|---|---|
| `band_low`, `band_mid`, `band_high` | 128 | 128 | [0,1] | Broad-band RMS from nested averages |
| `attack_low`, `attack_mid`, `attack_high` | 256 | 128 | [0,1] | Positive change in that band across two adjacent 128-frame blocks |
| `chroma_{c,cs,d,ds,e,f,fs,g,gs,a,as,b}` | P | P | [0,1] | Twelve pitch-class measurements on an equal-tempered reference |
| `level_5s` | 20Q | Q | [0,1] | RMS over the whole window |
| `change_5s`, `change_30s` | 20Q, 120Q | Q | [−1,1] | RMS of later half minus RMS of earlier half |

**Spectral balance and attacks.** Within each aligned 128-frame block, let A32 and A4 replace each sample by its 32- and four-sample group mean. The three components are A32, A4−A32 and PCM−A4. The sum of their squared RMS levels equals the original block mean square. The filters have broad, overlapping responses to pure tones. Their response depends on sample rate and block alignment. Rising level in the low component can flag a sustained bass attack, while the high component can rise for a broadband transient. The first level releases at frame 128 and the first rise at frame 256. No artificial silent precursor is inserted. Algorithm IDs are `nested-block-rms-v1` and `nested-block-rms-rise-v1`. Parameters are the band name, `projection_blocks=[32,4,1]` and `rms_frames=128`.

**Pitch class.** For each of 36 frequencies from C3 through B5, calculate the complex inner product of full-scale PCM with a unit complex sinusoid under a periodic Hann window. Divide by the sum of the Hann weights. Report the RMS of the three resulting magnitudes per pitch class. The frequency for offset k is 440 × 2^(k/12) Hz. For class index i from 0 (C) to 11 (B), the three offsets are i−21, i−9 and i+3. Algorithm `hann-pitch-class-rms-v1` records those offsets, `a4_hz=440`, `window=periodic_hann`, and `octave_pool=rms`. A 0.5 full-scale A4 sinusoid produces an A-class value near 0.14434. Overtones, detuning, nearby pitches and the finite support affect the evidence. Extracted values contain no labels or calibrated likelihoods for notes, chords, keys or instruments.

**Longer dynamics.** A bucket sums squared PCM samples over Q frames. Keep at most 120 bucket sums per channel. Whole-window RMS uses `window-rms-v1`. The signed change uses `half-window-rms-difference-v1`. Both record `bucket_frames=Q` and `buckets` equal to 20 or 120. The hop is 0.25 s and the windows are exactly 5 and 30 s at both corpus rates. The first 30-second value becomes causally available at 30 s. These measurements capture slow shifts in dynamics. Phrase boundaries, motifs and sections require separate evidence.

All values first become available at the exclusive end of their complete support. A centered descriptive display would add its own timestamp. The zero filter-delay field denotes no additional delay after support completion. The multiscale writer reuses the same read-only WAV descriptor for both passes and requires the complete-file hashes to agree. The 256 MiB combined-payload cap includes all tracks. The longer fixed windows store bucket sums, while the maximum user-specified raw window remains 2**20 frames. The algorithms use installed Python standard-library operations. [Implementation](mftkit/_runtime/src/multiscale.py) · Independent PCM verifier (`scripts/verify_multiscale.py` in the research repository)

## Extended schema 0.3.0

Producer 0.4.0 writes all multiscale tracks first, then the following tracks in the specified order. Let F be the original sample rate, B = (F+50)//100 frames and P = (F+2)//5 frames. With the default raw grid this gives 32 tracks for stereo and 31 for mono. All release at the exclusive end of complete source support. The maximum combined payload remains 256 MiB. The writer validates the complete WAV hash across all three passes. [Implementation](mftkit/_runtime/src/extended.py)

| Ordered track kinds | Window / hop in source frames | Columns and units |
|---|---|---|
| `mod_1hz`, `mod_2hz`, `mod_4hz`, `mod_8hz` | 200B / 25B | Per-channel modulation magnitude in linear full scale |
| `stereo_mid_side` (stereo input only) | 2B / 2B | Mid RMS, then side RMS in linear full scale |
| `pitch_change_8s`, `pitch_support_8s` | 40P / 5P | Per-channel profile distance, then support in separate tracks |
| `pitch_change_60s`, `pitch_support_60s` | 300P / 5P | Same measurements on longer support |

**Envelope modulation.** Measure RMS over each nonoverlapping B-frame bucket. From 200 consecutive envelope values subtract the window's arithmetic mean and project onto a complex sinusoid under the periodic Hann window. Report the coefficient magnitude divided by the sum of Hann weights, with no doubling. For rate label f, the kernel has 2f cycles in the window and the physical center is 2f × F / (200B) Hz. At both corpus rates it is exactly f. A centered sinusoidal envelope of amplitude 0.2 at one of the four centers gives magnitude 0.1. Phase is discarded. The algorithm is `hann-envelope-modulus-v1`.

**Stereo.** Let M=(L+R)/2 and S=(L−R)/2 for full-scale PCM values. Track `stereo_mid_side` returns their RMS levels over the window, with `channel_policy=mid-side` and column order in parameters. M²+S² averaged over the block equals the mean of left and right channel powers. Mono input omits the track. The algorithm is `mid-side-rms-v1`.

**Pitch profile.** In each channel sum the twelve existing chroma evidence columns separately over the first and second halves of the window. Normalize each half's vector by its L1 sum. `pitch_change` returns total variation, half the L1 distance between these two distributions (0–1). `pitch_support` returns the smaller of the two unnormalized mean evidences across all twelve classes and all pitch rows in that half (linear full scale). If either half has zero evidence, both outputs are zero by convention. Tiny positive support can yield an unstable distance. Use the support track when choosing any downstream evidence threshold. Algorithms are `pitch-profile-tv-v1` and `weaker-pitch-mean-v1`. Changing only the overall gain within a half preserves its normalized profile. A 60-second estimate first releases at 60 seconds on both corpus clocks.

## Rhythm schema 0.4.0

`python3 -B -m src analyze recording.wav --rhythm --output example-rhythm.mft` writes the requested per-channel raw grids followed by six single-column measurements pooled across input channels. With one raw grid, the package contains eight tracks. The emitter hashes the entire WAV on both measurement passes. Existing baseline, multiscale and extended packages remain separately usable.

| Track kind | Support / hop in source frames | Value |
|---|---|---|
| `rhythm_level` | B / B | RMS over all PCM frames and channels in a complete bucket |
| `rhythm_spread` | 200B / 4B | Hann-weighted standard deviation of the last 200 pooled levels |
| `rhythm_i2`, `rhythm_q2` | 200B / 4B | Signed real and imaginary components of 2 Hz envelope modulation |
| `rhythm_i4`, `rhythm_q4` | 200B / 4B | Signed real and imaginary components of 4 Hz envelope modulation |

For sample rate F, B=(F+50)//100. Normalize signed PCM by the signed full-scale divisor. All six values have linear full-scale units. Each input bucket is dated at its release, the exclusive end of its support. At 44.1 and 48 kHz, levels release every 10 ms. The 2-second estimates first release at 2 seconds and update every 40 ms. On other supported clocks the physical center is (2f)F/(200B) Hz for nominal label f.

Let j=0…199 run from oldest to newest bucket, with normalized periodic Hann weights w and weighted envelope mean m. The complex component at release is `Σ w[j] · (x[j] − m) · exp(i 2π (2f) (199 − j) / 200)`. Its magnitude is half the amplitude of an isolated sinusoidal envelope at the nominal center. `atan2(q,i)` gives its phase in radians, with positive angle advancing under a positive-frequency cosine. Frequency drift changes the relation between this trailing-window estimate and instantaneous phase. Constant or weak modulation can leave phase undefined or unreliable. Keep both signed components and spread so each experiment can declare a minimum evidence rule. E9 registers an absolute amplitude floor and a fraction-of-variance criterion. [Extractor](mftkit/_runtime/src/rhythm.py) · Phase validation and mask (`E9_PROTOCOL.md#measured-phase-and-its-availability` in the research repository)


## Combined schema 0.5.0

This is the standard input to new experiments on recordings. A single manifest identifies the full WAV and describes this exact track order.

1. One RMS/peak pair per requested raw grid, in request order.
2. All 21 multiscale tracks from schema 0.2.0, in order.
3. The additional extended tracks from schema 0.3.0, in order. Stereo contributes nine and mono contributes eight.
4. The six pooled rhythm tracks from schema 0.4.0, from `rhythm_level` through `rhythm_q4`.

With one raw grid this yields 38 stereo or 37 mono tracks. Each additional raw grid adds two tracks. The shared raw tracks appear once. Each inherited track keeps its original ID, algorithm, column layout, parameters, units, range, grid and causal release rule. The package holds exactly the union of the two older profiles on the same WAV and raw grids. The writer reads one pinned WAV descriptor in four bounded passes and verifies the whole-file identity after each pass. One aggregate 256 MiB payload cap applies before creating the output.

At 48 kHz, for example, `mod_2hz` returns a magnitude **per channel** every 250 ms. `rhythm_i2` and `rhythm_q2` return two signed components of the **pooled** envelope every 40 ms. Each uses a two-second window. Keeping both lets a listener use stereo-dependent strength or recover the pooled phase at its release frame. Different grids join by integer source-frame coordinates. A row number has meaning within its own track.

Open the package with `TimelineReader.for_experiment(path, expected_manifest_sha256=digest)` to verify a registered input. Omitting the optional digest opens any valid combined package. `track_id(kind)` resolves the native measurement ID even when sample rates differ. For repeated raw kinds, pass `grid=Grid(W, H)` or use the exact ID. `iter_windows(id)` yields support start, exclusive support end (first available frame), and the values. The protocol defines any hold, alignment, evidence mask, or interpretation. Use `validate --experiment-input --source WAV` to check the same schema and source identity from the CLI. Worked example and code (`README.md#standard-input-for-new-experiments` in the research repository)

## Optional musical evidence map 0.1.0

`python3 -B -m src music-map PACKAGE --source WAV --output NEW_DIRECTORY` derives a companion from a validated combined MFT and its verified original PCM. Keep the directory alongside other derived timelines, outside the parent package. Its canonical JSON files are `music.json` (data) and `manifest.json` (written last). The manifest pins the parent manifest digest, complete WAV metadata and SHA-256, implementation and runtime, native grids, row counts and payload SHA-256. The pilot accepts up to 3,600 seconds and 32 MiB of encoded payload per work. Use the combined MFT for the existing 38 stereo tracks. [Implementation](mftkit/_runtime/src/music_map.py) · Known-answer tests (`tests/test_music_map.py` in the research repository)

Every interval uses source frames `start, available)`. A causal listener may first use a row at `available`. Empty lists and null hypotheses are valid. Only complete windows are emitted. A register label uses scientific pitch notation with C4 as middle C and equal temperament at A4 = 440 Hz. Neither enharmonic spelling nor a note-on event is encoded.

| List in `music.json` | Timing | Meaning |
|---|---|---|
| `pitch_windows` | Smallest power of two W ≥ 0.64F, hop H = (F+2)//4 frames at sample rate F | Three band RMS values, resolved spectral peaks, single bass and upper-voice candidates, upper-register triad candidate |
| `contexts` | 32 pitch windows every 8 hops | Seven-class diatonic collection and a modal reading conditional on treating the prevailing bass as tonic |
| `recurrences` | 24 pitch windows every 8 hops | Best qualifying earlier nonoverlapping block, dated when the later block finishes. The two starts and common duration W+23H give both listening intervals |
| `attack_windows` | Nonoverlapping 400-bucket blocks, bucket B = (F+25)//50 frames | Strength and repetition of positive rises in each combined MFT projection band. A period of k bins corresponds to F/(kB) repetitions per second |

**Register and acoustic frequency.** Apply a periodic Hann at native sample rate. Average squared FFT magnitudes across channels, preserving opposite-polarity stereo. Integrate the one-sided power over bins in [30,160), [160,2000) and [2000,8000) Hz, truncated strictly below Nyquist. The RMS values use linear full scale and Hann mean-square correction. Peak estimation uses a local maximum at least .001 full scale in bin-centered sinusoidal amplitude and at least 16 times the mean power three bins to either side. Interpolate the maximum with a parabola in log power. Keep peaks nearest C1–B6 within ±40 cents, at least .001 in interpolated amplitude and at least 12% of the strongest in their own register group (C1–B2 or C3–B6). Keep the strongest qualifying peak per named pitch. Each triple gives note name, interpolated sinusoidal peak amplitude in linear full scale and signed cents from the reference. Multiple real sources can share one peak, and one source can supply many harmonics.

**Harmony and contour.** The bass (C1–B2) and upper voice (C4–B6) require a peak at least 1.5 times as strong as its nearest competitor in amplitude within that register. A lone qualifying peak suffices. For harmony, take the strongest selected peak per pitch class across C3–B6 and normalize the twelve amplitudes to sum to one. Major and minor triads across all twelve roots compete by their share of this mass. Report a label when its share is at least .72, each of its three classes has at least .10, and the lead over second place is at least .10. Extended chords, rapid changes, tuning differences, and partials can confound the fit.

**Modal context.** Average the normalized profiles of active frames, requiring at least 24 of 32. Score the twelve distinct diatonic pitch collections by summed mass. A collection needs support ≥.90, each member ≥.025 and a margin ≥.05 over the runner-up. All seven rotations share its pitch classes. If one bass class leads in at least 60% of *all* windows and belongs to that set, store the corresponding conditional reading in `if_bass_is_tonic`. The pitch classes can survive an indeterminate bass. Cadences, perceived resolution and phrase endings require separate evidence.

**Repeated harmonic movement.** Within each 24-row block require a nonempty profile in every row and mean total-variation distance from its own average ≥.10. Compare identically ordered profiles against earlier qualifying blocks whose supports end before the new block begins. Accept mean distance ≤.22 and improvement ≥.07 over comparing the later profiles with the earlier time-averaged profile. Choose minimum distance, breaking ties by earliest start. Gain changes can preserve the profile. Ornamentation and small voicing changes can pass. The search uses one timing grid, one duration, recorded tempo and absolute pitch classes. Its matches can reflect repeated accompaniment, and several nearby matches can belong to one passage.

**Percussive activity.** Within each complete attack bucket keep the largest channel-pooled RMS rise from the combined `attack_low/mid/high` tracks, assigned by its release. Omit rises whose source support crosses the enclosing 400-bucket block boundary. Record the mean of the 400 maxima and compute demeaned autocorrelation divided by total zero-lag energy. Require centered RMS ≥.0001. Search local peaks at lags 10–75 buckets, retaining the shortest that exceeds or equals both .40 and 90% of the best peak. Missing periods serialize as null. These three attack bands use the parent MFT's nested sample averages. Their labels describe broad responses. The separate `band_rms` values have the stated acoustic frequency edges. A recurrence rate in hertz describes how often attacks recur and can be a subdivision of the perceived beat.

## Score-calibrated note map 0.1.0

`python3 -B -m src note-map PACKAGE --source WAV --model MODEL.json --output NEW_DIRECTORY` applies a supplied spectral calibration to a combined MFT’s verified original WAV. The command runs offline from the package, WAV and fitted coefficients. A calibration is specific to its training material until evaluated elsewhere. [Worked example and scores (`docs/results/MEGALO_SCORE_CALIBRATION.md` in the research repository)

The companion manifest identifies schema `mfl-calibrated-note-map/0.1.0`, the source, parent manifest, model and payload SHA-256, code and runtime, grid and row count. The canonical `music.json` contains `windows`. Each row is `[start_frame, available_frame, candidates]`. Each candidate is `[key, [programs...]]`, sorted by zero-based MIDI key and program. An empty candidate list denotes an abstention. An empty program list after a key denotes pitch evidence without a qualifying program estimate. Scientific pitch converts by A4 = key 69 = 440 Hz. Program numbers refer to the training score. Joint estimates can include multiple programs for a single pitch.

At sample rate F, W is the smallest power of two ≥0.16F, and hop H = (F+10)//20 frames. To align with the older pitch windows at the corpus sample rates, the first start is ((Wold−W)//2) modulo H, with Wold the smallest power of two ≥0.64F. Only full windows are emitted. A row describes the sound around its center and is first available at start+W. At 44.1 kHz W=8,192, H=2,205 and first start=1,263. Window predictions do not have event-level onset or duration precision.

The spectrum uses a native-rate periodic Hann, pooling squared magnitudes across channels. At each equal-tempered frequency interpolate power linearly between adjacent bins and compute log(1 + 4√power/(W×0.001)). Frequencies without a bracketing bin below or at Nyquist contribute zero. Evaluate the fitted key and program scores from an intercept and 14 features at semitone offsets 0, 12, 19, 24, 28, 31, −12, −19, −1, 1, 11, 13, 18 and 20. Use the saved note threshold first and the program threshold only on accepted pitches. The scores are linear decision values. The nominal range is C1–G7 and the fitted model can cover fewer keys. Spectrum-wide amplitude below .001 full scale yields an empty row.

The Megalo pilot fitted ridge models per key, with mean-square penalty .08 on the slopes and an unpenalized intercept. Pitch and program fits require four positive training windows each. The selection grid was .15, .25, .35, .45 and .55, maximizing pooled pitch F1 first and joint F1 second. Both selected thresholds were .35. Canonical calibration JSON is capped at 1 MiB, duration at 3,600 seconds and encoded map data at 32 MiB.

The separate local `mfl-score-reference/0.1.0` companion contains `notes` rows of `[start_frame, key_release_frame, channel, program, key]` from the two supplied score exports. The MIDI tempo map defines a zero-offset time in seconds, rounded to the nearest original WAV frame. Channels and programs are zero-based. Channel 9 uses program sentinel −1 and its keys identify percussion triggers. Repeated, overlapping note-ons of the same channel and key pair with releases in FIFO order. Key release denotes a score event and acoustic sustain can continue beyond it. This companion is an offline annotation with access to the full score. Export and read-only verification (`scripts/megalo_reference_map.py` in the research repository)

## Cross-arrangement calibration and two-voice comparison

The score-transfer model can be supplied to the existing `note-map --model` command. Its pitch coefficients are shared across keys within four registers, C1–B2, C3–B3, C4–B4 and C5–G7. Program fits remain specific to pitches with program-labelled training examples. It uses the same spectral features, timing and 0.1.0 note-map output as the Megalo model. The two model files have distinct SHA-256 identities. Calibration design (`SCORE_TRANSFER_PLAN.md` in the research repository) · Transfer results (`docs/results/SCORE_TRANSFER.md` in the research repository)

With `--voice-reference REFERENCE.json`, the optional output schema is `mfl-calibrated-note-map/0.2.0`. Each window gains a fourth field. When exactly two pitches are detected and both have reference profiles, compare the log amplitudes at semitone offsets 0, 12, 19, 24, 28 and 31. These approximate the first six harmonic frequencies. Subtract the mean of the six values and take the Euclidean distance to each pitch’s stored profile. The result carries the closer `key` and both `distances` in the same key order as the detected candidates. A tie, unsupported key or other number of guesses returns null. The manifest pins the supplied reference hash and label. Distances measure resemblance to a particular solo render in that window. They do not give instrument probabilities.

A canonical `mfl-harmonic-voice/0.1.0` JSON file stores the source SHA-256, reference label, harmonic numbers and a six-value profile for each supported key. The Piano example uses the per-key median of centered profiles from complete, single-note windows in the first two clock-qualified thirds of the solo exercise. The source hash refers to the original float WAV. The single- and two-part exercises each use a stereo PCM24 analysis copy with the original frame grid. Each conversion receipt binds both file hashes and the maximum sample error. Verification (`timelines/score_panel_20261118/verification.json` in the research repository)

The local track-aware score companion `mfl-track-score-reference/0.1.0` stores `[score_on, score_release, track, channel, key, program_or_null]`. The timing fields are nearest integer frames on the nominal score clock at the WAV rate. The manifest retains the original three hashes, analysis-source identity, track names, explicitly named drum tracks and the full-work pitch-clock qualification. Unknown programs are null. The reader follows port/channel program events and pairs repeated note-ons and releases FIFO within each track and channel. Note occupancy follows key events, independent of pitch bends and synth sustain. Full score tails are retained, including events beyond the available audio. Only complete, in-range WAV windows enter grading.

For an explicitly limited duet, `python3 -B -m scripts.chromatic_duet apply PACKAGE --source WAV --dictionary DICTIONARY.json --output NEW_DIRECTORY` fits up to two notes from the supplied solo dictionary. Schema `mfl-duet-map/0.1.0` records `[start_frame, available_frame, keys, closest_solo_key_or_null]` on the same grid. Each atom is a median solo-note amplitude profile over semitone bins 24 through 119, normalized to unit Euclidean length. Compare unit-length amplitude vectors with the best single atom and all distinct, sufficiently independent atom pairs, solving their two-coefficient nonnegative least-squares fit. A pair must gain ≥.02 in explained squared norm over the best single atom, with weaker coefficient ≥10% of the stronger. Require ≥.35 explained squared norm for a report. The absolute spectral floor is .001 full scale. A pair then admits the same six-harmonic voice comparison. This experimental mode assumes the active notes lie in the dictionary and at most two occur together. Calibration, limitations and examples (`docs/results/SCORE_TRANSFER.md` in the research repository)

## Percussion companion 0.1.0

`python3 -B -m src percussion-map PACKAGE --source WAV --output NEW_DIRECTORY` reads a validated combined MFT and its original WAV. The companion contains a canonical `music.json` payload and a final `manifest.json` with schema `mfl-percussion-map/0.1.0`, full source identity, parent and payload digests, runtime, grids, parameters and counts. Duration limit 3,600 seconds, payload limit 32 MiB. The companion is optional and has no score input. [Implementation](mftkit/_runtime/src/percussion_map.py) · Tests (`tests/test_percussion_map.py` in the research repository)

Both regular grids start at frame zero. Row `i` covers native frames `[iH, iH+W)` and becomes available at `iH+W`. Each grid in the manifest gives `[W,H]`. Only complete windows are emitted. Pool periodic-Hann FFT powers across channels with equal weights. At rate `F`, the short and texture windows use the smallest powers of two covering 20 and 80 ms. Hops round 10 and 50 ms to the nearest frame, halves up. Frequencies refer to cycles in the waveform.

| Payload | Row | Meaning |
|---|---|---|
| `short` | Five RMS values, spectral flux, level rise | Band-limited RMS in linear full scale for [30,120), [120,500), [500,2000), [2000,6000), [6000,16000) Hz. Bins at or above Nyquist are excluded. A band with no bins returns zero. |
| `texture` | Normalized spectral entropy, peak power share, list of up to four frequencies in Hz | Entropy approaches one for power distributed evenly across the measured bins. Peak share is the fraction of band-limited power in three-bin neighborhoods of the selected peaks. Frequencies are FFT bin centers in descending strength order. |
| `flux`, `rise` | Estimated attack frame, first available frame | Respectively, spectral-change events and broadband level-rise control events. A listener can use an event at its availability frame. The estimate refers back to the center of a measurement window. |

For window size `W` and channel-mean FFT power `P`, one-sided bin energy is `e=2P/(0.375 W²)`. Flux first compresses each bin as `log(1+1000 sqrt(e))`. Average the positive changes from the preceding window within each nonempty band and take the largest band average. Level rise uses the positive change in `log(1+1000 sqrt(sum(e)))` across all included bins. Both changes are zero in the first row and use preceding-window support thereafter. The short rows round to seven decimal places before peak selection.

Events must exceed their absolute floors (flux 0.015, rise 0.06) and three times the median of up to 30 preceding rows. Require a maximum over two neighbors on each side, accepting the earliest value on a plateau, then a minimum separation of five hops from the preceding accepted event. The first and last two rows are ineligible. Event availability is `(i+2)H+W`. The background and refractory state carry across the recording.

For texture, divide Shannon entropy by the log of the number of measured bins. Select interior local maxima at least three bins apart and at least 0.001 times the strongest bin power. Sum power in the selected nonoverlapping three-bin neighborhoods. Below a band-limited RMS of 0.00001 full scale the row is `[null,null,[]]`. Peak lists describe the current mixture. A claim about a particular vibrating mode needs evidence of persistence over successive windows. dmperc timing and texture study (`docs/results/DMPERC_PERCUSSION.md` in the research repository)

## Mixed sampler companion 0.1.0

`python3 -B -m src sampler-map PACKAGE --source WAV --model CALIBRATION --output NEW_DIRECTORY` applies an explicit per-render calibration to the original PCM. A calibration names the score lanes used during fitting and is bound to its training WAV's full SHA-256. The command verifies the combined MFT, WAV identity and model. Inference uses only audio, the supplied coefficients and threshold. The output directory contains the canonical payload `music.json` and `manifest.json` published last under schema `mfl-sampler-map/0.1.0`. Inputs are limited to 3,600 seconds, 1 MiB of model JSON and 32 MiB of emitted payload. [Implementation](mftkit/_runtime/src/sampler_map.py) · Analytical fixtures and replay tests (`tests/test_mixed_sampler.py` in the research repository)

Each payload row is `[current_start, available_frame, [[key, track_or_null], ...]]`, under `windows`. A key is a MIDI-numbered pitch estimate in 24–103. The optional integer track indexes the model's zero-based score-track table. An empty list means no key passed the detector. The detector emits at most one track per detected key and cannot resolve unison doublings. The model's score-lane names belong to this render. They describe the reference used for calibration and do not establish which sampled patch was loaded.

Rows use the note-map Hann spectrum geometry and 50 ms hop, starting at its third complete window. For width W and hop H, the estimate describes the center of `[current_start,current_start+W)` and is available at `current_start+W`. The dynamic variant additionally uses a spectrum starting at `current_start-2H`. The first two rows are consistently omitted for shared comparisons. The manifest records both frame lengths, first current start, history in hops, row count, runtime, track names, parent, source, model and payload identities.

The calibration schema is `mfl-sampler-calibration/0.1.0`. For each key, a linear fit uses the same 14 relative log-amplitude bins as `note-map`, plus an intercept. History-enabled local fits append current minus two-hops-earlier amplitudes at relative semitones 0, 12, 19 and 24. The current spectrum must cross the absolute note-map floor. The local or fallback threshold determines key admission. Among learned lanes for a surviving key choose the largest lane score, ties going to the lowest track index. Keys without learned lane coefficients have a null track. Coefficients carry no probability interpretation. A pitch-only calibration may use the general coefficients for every key and supply its own threshold. [Fitting and evaluation](mftkit/_runtime/scripts/mixed_sampler.py) · Mixed-sampler results (`docs/results/MIXED_SAMPLERS.md` in the research repository)

The separate pilot `mfl-drum-lane-events/0.1.0` companion stores `{"events":[[attack_frame, available_frame], ...]}`. Its input is the WAV percussion companion. It filters spectral attacks using band-energy fractions and texture in the following windows. Release is the latest of the original peak confirmation, 70 ms past the estimated attack (rounded to frames) and the end of the first long window starting at or after the attack. Candidates with incomplete support abstain. The local manifest pins the calibration, original percussion manifest, source and combined MFT. Drum calibration and missing-label rules (`MIXED_DRUM_CHECK.md` in the research repository)

## Enriched recording package 0.6.0

The current recording input is one self-contained directory, `timelines/corpus/<original stem>.mft`. Build one with `python3 -B -m src pack WAV --output NEW_DIRECTORY`. Run `python3 -B -m scripts.corpus build` to scan the direct WAV children of `audio/`, create missing packages and verify existing inputs before publishing the current inventory. Keep source WAVs and their supplied MIDI/text references together in that flat folder. [Corpus builder](mftkit/_runtime/scripts/corpus.py) · Current inventory (`timelines/corpus/inventory.json` in the research repository)

The package root contains `manifest.json`, `features/` and `maps/`. Its manifest retains the original WAV's encoding, frame count, native clock and full SHA-256, the combined feature descriptors and their implementation provenance. To reconstruct the parent digest, take the canonical `source`, `analysis`, and `features` with `schema_version` set to 0.5.0 for integer PCM or 0.5.1 for native float32. SHA-256 of those canonical bytes must equal `combined_manifest_sha256`. Each entry in `maps` names the versioned companion payload schema and carries the parent identity, original WAV identity, payload digest and its own grid or event timing. The packaged `drums` descriptor identifies its fitted calibration by `calibration_sha256`, the digest of its canonical JSON object in the mixed-sampler drum receipt. Payloads live at `maps/<role>.json`. The manifest is published last. Track arrays and map payloads together are limited to 256 MiB per package. Each map is limited to 32 MiB and the supplied extractors support up to sixty minutes per WAV.

| Map role | Contents and routing |
|---|---|
| `percussion` | Five-band attack measurements, level rises and spectral texture for every recording. |
| `music` | Register peaks, harmonic context, repeated passages and attack periodicity, using the musical companion schema. |
| `notes` | The general transfer model for uncalibrated recordings and the single-voice exercise. Squee and March use their render-specific sampler fits. Neptune uses its 0.40-threshold pitch-only control. The two-voice exercise uses the matched solo-note dictionary. |
| `lanes` | Neptune's separate pitch and score-lane interpretation. Squee and March carry their lane estimates in `notes`. |
| `drums` | Squee's validated drum-candidate filter. Its decision availability includes post-attack texture support. |
| `score` | Supplied score events for the seven verified pairs, with independent MIDI/text identities and named track metadata. Keys and releases describe sequencer instructions. Every dmperc lane drove percussion. |

The known percussion-only dmperc render has the combined numerical tracks, `percussion` and `score`. Render or exercise specializations are selected by the original WAV hash. The general numerical chroma probes remain available on every work. The `score` schema `mfl-track-score-reference/0.2.0` uses rows `[on_frame, release_frame, track, channel, key, program_or_null]` and can retain score tails beyond the audio. Its rows are offline reference labels. They require explicit selection when grading and are separate from audio-derived forcing. Learned models may have been fitted on earlier score-labelled passages.

Open the package normally with `TimelineReader.for_experiment(path, expected_manifest_sha256=digest)`. Its regular-track methods keep their existing timing and units. Call `reader.verify_source(original_wav)` and `reader.read_map("percussion")` to access a pinned map. The reader validates the declared layouts, exact member sets and payload identities, rejects symlinks and rechecks a map when reading its JSON. [Reader](mftkit/_runtime/src/timeline.py) · [Package integrity](mftkit/_runtime/src/enriched.py)

### Native IEEE float input

The combined writer also reads classic RIFF tag-3 binary32 with a 16-byte format body or an 18-byte body with zero extension, one or two channels, and finite samples in [−1, +1]. This source uses combined schema 0.5.1 and encoding `IEEE_FLOAT32LE`. Every binary32 sample is an exact integer multiple of 2⁻¹⁴⁹. Decode into integers in those units for the existing exact sums and divide by 2¹⁴⁹ for full-scale measurements. The WavReader's explicit float mode reports 32 stored bits and 150 analysis bits. Full-scale +1 and subnormal values are representable. The original file supplies the analysis clock and hash. There is no gain adjustment or intermediate audio file. Historical PCM24 analysis-copy receipts continue to identify those earlier measurements.

## Portable kit 1.1.0

Kit versions 1.1 through 1.4 select the enriched schema through 3,600 seconds and the combined integer/float schema for longer recordings within the existing 7,200-second, WAV-byte and payload budgets. An explicit profile takes precedence. This release changes extraction and playback policy without adding fields to any MFT schema. The portable readers ignore ordinary Finder sidecar files in declared package directories and support an opt-in center/onset clock for prerecorded presentation. The archival reader retains exact membership and the measurement release frames stay fixed. [Portable integration guide](README.md)

## Portable audio import 1.0.0

Kit 1.2.0 uses this wrapper for MP3, AAC or Apple Lossless M4A, and PCM AIFF/AIFC imported on macOS. The root contains exactly `audio.wav`, `timeline/` and `import.json`, with the usual portable Finder exceptions. The writer publishes `import.json` last. It is canonical JSON capped at 4,096 bytes and has exactly these fields.

| Field | Value |
|---|---|
| `schema` | `mft-kit-audio-import/1.0.0` |
| `original` | `format` (`mp3`, `m4a` or `aiff`), `byte_count` and SHA-256 of the original file |
| `decoder` | `name` (`macOS afconvert`), `os_version`, `os_build`, `pcm_encoding` (`IEEE_FLOAT32LE`) and `clipped_samples` |
| `timeline_manifest_sha256` | Full SHA-256 of `timeline/manifest.json` |

`timeline/` follows performance 0.7.0, enriched 0.6.0 or combined 0.5.1. Its source metadata and SHA-256 describe `audio.wav`. That file is a mono/stereo classic RIFF float32 WAV at the Apple decoder's accepted native rate. Analysis and playback start at its frame zero. The kit uses the frames the decoder returns under its default trim behavior. Float32 can exactly represent the normalized values from 16- and 24-bit integer PCM. Higher-precision source samples can round during decode. Finite binary32 samples outside ±1 are clipped to their nearest bound, and `clipped_samples` counts the changed samples across all channels. In-range decoded samples retain their bits. The original stays authoritative for source identity. The packaged WAV supplies the playback clock and makes the analysis input available across decoders and operating systems.

The kit's Python and JavaScript readers validate the wrapper and can optionally verify the original file. Expected manifest digests pin the inner timeline. Use the kit readers for the wrapper and the research reader for the inner timeline. [Kit usage](README.md)

## Acoustic signal map 0.1.0

New Kit 1.3.0 enriched builds include the `acoustics` map at `maps/acoustics.json`. Its descriptor has schema `mfl-acoustic-signal-map/0.1.0` and records the analysis WAV identity, combined parent digest, implementation, grid, columns, parameters, row count and payload digest. For a portable audio import this map is inside `timeline/` and uses the packaged decoded WAV clock. The companion payload is canonical JSON with a single `windows` array. Each row has seven values in the order below.

Let `F` be the analysis sample rate, `W` the smallest power of two at least `ceil(80F/1000)`, and `H = (F+2)//5`. Row `i` spans frames `[iH, iH+W)` and releases at `iH+W`. The map omits partial windows, with gaps when `H > W`. The optional visual clock anchors at `iH + floor(W/2)`. Neither clock changes the support.

For spectral measurements, subtract each channel's mean over the support, apply a periodic Hann window, and average FFT powers across channels. Omit bin zero, double the interior bins, and give Nyquist its single-bin weight. Assign bin `k` the frequency `kF/W` hertz. Return null spectral values when the pooled AC RMS is below `10⁻⁶` of full scale.

| Column | Definition |
|---|---|
| `spectral_centroid_hz` | Mean frequency weighted by power |
| `spectral_bandwidth_hz` | Standard deviation of frequency weighted by power |
| `spectral_rolloff85_hz` | Frequency of the first bin whose cumulative power reaches 85% of total power |
| `spectral_flatness` | Geometric mean of bin powers divided by their arithmetic mean, zero if any bin has zero power |
| `crest_factor_db` | `20 log10(peak/RMS)` across all original window samples and channels before mean removal. Null when every sample is zero. |
| `stereo_balance` | `(E_R − E_L)/(E_R + E_L)` using centered channel energies. Null for mono or pooled AC RMS below the spectral floor. |
| `stereo_correlation` | Pearson correlation of the two channels at zero lag. Null for mono or if either centered channel RMS is below the spectral floor. |

Stereo signs assume the stored channel order is left then right. Equal energy gives balance zero. Perfectly opposed channels give correlation −1 and still contribute power to the pooled spectrum. The 32 MiB per-map and 256 MiB total payload caps apply. [Kit usage](README.md)

### Acoustic signal map 0.2.0

Kit 1.4.0 appends `stereo_width_low`, `stereo_width_mid` and `stereo_width_high` to the seven 0.1.0 columns. On the same centered Hann window, form the mid signal `M=(L+R)/2` and side signal `S=(L−R)/2`. For each band, use `E_S/(E_M+E_S)` with the same one-sided FFT weights. The bands are `[30,160)`, `[160,2000)` and `[2000,F/2]` Hz. Band RMS is `sqrt((E_M+E_S)/((3/8)W²))`. Mono, windows below the pooled AC floor, and bands below `10⁻⁶` of full scale return null. Ratios are rounded to nine decimal places. A value of 0 represents in-phase equal-amplitude stereo; 1 represents equal-amplitude opposite phase. The reader supports both map revisions.

## Transition map 0.1.0

New Kit 1.4.0 enriched builds include `maps/transitions.json`, schema `mfl-transition-map/0.1.0`. The descriptor records the analysis WAV identity, combined parent digest, percussion payload digest, implementation, grid, columns, parameters, row and event counts, event units and payload digest. The payload contains `motion` and `events` arrays.

Let `P=(F+2)//5`. Motion row `j` covers `jP,(j+10)P)`, with two halves of five complete chroma rows. Its estimated change boundary is `(j+5)P` and its first available frame is `(j+10)P`. Pool the channel magnitudes by RMS before summing pitch-class evidence over each half. Support is the weaker half's mean evidence across its five rows and twelve classes, in linear full scale. Each half must have a peak class share of at least 0.15 after L1 normalization, and support must be at least 0.001 for the comparison to qualify.

The ordered motion columns are `raw_tv`, `best_rotation_tv`, `shift_semitones`, `rotation_margin` and `pitch_support`. The first two distances are total variation between the profiles without rotation and at the best of the twelve rotations. The margin is the runner-up distance minus the best. Emit a shift if the best distance is at most 0.20 and the margin is at least 0.04. Positive shifts raise the earlier pitch profile to align it with the later one. The signed range is −5 through +6, with +6 representing a tritone. Weak rows retain support and report null for the other columns. A supported comparison may have a null shift when the rotation is ambiguous.

Each event records `type`, `estimated_frame`, `available_frame` and `strength`, sorted by available frame, estimated frame and type. `attack_flux` and `attack_rise` retain the percussion companion's estimates, availability and measured log novelty. `harmonic_shift` marks a local maximum of raw distance of at least 0.45 with a neighboring row also at least 0.45, one-row lookahead and a five-hop refractory interval. Its strength is raw total variation. `quiet_enter` and `quiet_exit` require twenty consecutive native rhythm buckets at or below 0.002 RMS or at or above 0.004 RMS, respectively. The initial state is established without emitting an event. The estimate is the first bucket start, availability is the confirming bucket's end, and strength is the first bucket's RMS.

Frame coordinates are on the same integer analysis clock as the other maps. For imported audio, the outer receipt binds the timeline to the included decoded WAV. The event types describe measured acoustic changes. [Kit API (`portable/README.md#harmonic-motion-and-acoustic-events` in the research repository)
