/* MFT Kit. Classic script for offline file:// use or a host application's assets. */
(() => {
  "use strict";
  const MiB = 1024 ** 2;
  const uint = (n, max = Number.MAX_SAFE_INTEGER) => Number.isSafeInteger(n) && n >= 0 && n <= max;
  const matches = (s, regex) => typeof s === "string" && s.match(regex)?.[0] === s;
  const digest = s => matches(s, /^[a-f0-9]{64}$/);
  const requireValue = (ok, message) => { if (!ok) throw new Error(message); };
  const finderFile = name => name === ".DS_Store" || (name.startsWith("._") && name.length > 2);
  const keysAre = (obj, ...keys) => obj && typeof obj === "object" && !Array.isArray(obj) &&
    Object.keys(obj).length === keys.length && keys.every(key => Object.hasOwn(obj, key));
  const acousticColumns = ["spectral_centroid_hz", "spectral_bandwidth_hz", "spectral_rolloff85_hz",
                           "spectral_flatness", "crest_factor_db", "stereo_balance", "stereo_correlation"];
  const widthColumns = ["stereo_width_low", "stereo_width_mid", "stereo_width_high"];
  const motionColumns = ["raw_tv", "best_rotation_tv", "shift_semitones", "rotation_margin", "pitch_support"];
  const eventUnits = {
    attack_flux: "log_spectral_flux", attack_rise: "log_level_rise",
    harmonic_shift: "chroma_total_variation", quiet_enter: "linear_full_scale_rms",
    quiet_exit: "linear_full_scale_rms"
  };
  const within = (x, lo, hi) => Number.isFinite(x) && x >= lo && x <= hi;
  const sameColumns = (array, expected) => Array.isArray(array) && array.length === expected.length &&
    array.every((name, i) => name === expected[i]);
  const sameSourceClock = (actual, expected) => ["sample_rate_hz", "frame_count", "channels", "encoding"]
    .every(key => actual[key] === expected[key]);

  async function checkedBytes(file, expected, limit) {
    requireValue(file && file.size <= limit && digest(expected), "Missing file or invalid digest/size");
    requireValue(globalThis.crypto?.subtle, "Local Web Crypto is required for file verification");
    const buffer = await file.arrayBuffer();
    const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", buffer));
    const hex = Array.from(hash, v => v.toString(16).padStart(2, "0")).join("");
    requireValue(hex === expected, "SHA-256 mismatch for " + file.name);
    return buffer;
  }

  async function readImport(file) {
    requireValue(file.size <= 4096, "Audio import receipt exceeds the size limit");
    const text = new TextDecoder("utf-8", {fatal:true, ignoreBOM:true}).decode(await file.arrayBuffer());
    const receipt = JSON.parse(text);
    requireValue(keysAre(receipt, "decoder", "original", "schema", "timeline_manifest_sha256") &&
                 receipt.schema === "mft-kit-audio-import/1.0.0" && digest(receipt.timeline_manifest_sha256),
                 "Invalid audio import receipt");
    const {decoder, original, schema, timeline_manifest_sha256} = receipt;
    requireValue(keysAre(decoder, "clipped_samples", "name", "os_build", "os_version", "pcm_encoding") &&
                 decoder.name === "macOS afconvert" && decoder.pcm_encoding === "IEEE_FLOAT32LE" &&
                 uint(decoder.clipped_samples) &&
                 matches(decoder.os_build, /^[0-9A-Za-z]{1,32}$/) &&
                 matches(decoder.os_version, /^[0-9]{1,4}(?:\.[0-9]{1,4}){0,3}$/),
                 "Invalid audio decoder provenance");
    requireValue(keysAre(original, "byte_count", "format", "sha256") &&
                 ["aiff", "mp3", "m4a"].includes(original.format) && digest(original.sha256) &&
                 uint(original.byte_count, 1024 * MiB) && original.byte_count > 0, "Invalid original audio identity");
    const canonical = {
      decoder: {clipped_samples:decoder.clipped_samples, name:decoder.name, os_build:decoder.os_build,
                os_version:decoder.os_version, pcm_encoding:decoder.pcm_encoding},
      original: {byte_count:original.byte_count, format:original.format, sha256:original.sha256},
      schema, timeline_manifest_sha256
    };
    requireValue(JSON.stringify(canonical) + "\n" === text, "Audio import receipt must be canonical JSON");
    return receipt;
  }

  function importedTimeline(members) {
    const timeline = new Map();
    for (const [path, file] of members) {
      if (path.startsWith("timeline/")) {
        timeline.set(path.slice("timeline/".length), file);
      } else {
        requireValue(path === "import.json" || path === "audio.wav" || (!path.includes("/") && finderFile(path)),
                     "Unexpected package member: " + path);
      }
    }
    return timeline;
  }

  function frameAt(seconds, source) {
    requireValue(Number.isFinite(seconds), "Playback time must be finite");
    if (seconds >= source.frame_count / source.sample_rate_hz) return source.frame_count;
    return Math.max(0, Math.floor(seconds * source.sample_rate_hz));
  }

  function presentationFrame(available, visual, alignment = "causal") {
    requireValue(uint(available) && uint(visual, available), "Invalid visual and release frames");
    requireValue(alignment === "causal" || alignment === "visual", "Alignment must be causal or visual");
    return alignment === "causal" ? available : visual;
  }

  function validateAcousticDescriptor(desc, source) {
    const rate = source.sample_rate_hz;
    const width = 2 ** Math.ceil(Math.log2(Math.ceil(rate * 80 / 1000)));
    const hop = Math.floor((rate + 2) / 5);
    const rows = Math.max(0, 1 + Math.floor((source.frame_count - width) / hop));
    const columns = desc.schema === "mfl-acoustic-signal-map/0.2.0" ? [...acousticColumns, ...widthColumns] :
      desc.schema === "mfl-acoustic-signal-map/0.1.0" ? acousticColumns : null;
    requireValue(columns && sameSourceClock(desc.source, source) &&
                 Array.isArray(desc.grid) && desc.grid.length === 2 && desc.grid[0] === width && desc.grid[1] === hop &&
                 sameColumns(desc.columns, columns) && desc.rows === rows,
                 "Invalid acoustic signal layout");
  }

  function validateAcousticRows(map, desc, source) {
    requireValue(keysAre(map, "windows") && Array.isArray(map.windows) && map.windows.length === desc.rows,
                 "Incorrect acoustic signal row count");
    const nyquist = source.sample_rate_hz / 2;
    const maximumCrest = Number((10 * Math.log10(desc.grid[0] * source.channels)).toFixed(9));
    for (const row of map.windows) {
      requireValue(Array.isArray(row) && row.length === desc.columns.length, "Invalid acoustic signal row");
      const [centroid, bandwidth, rolloff, flatness, crest, stereoBalance, stereoCorrelation] = row;
      const available = centroid !== null;
      const spectral = (!available && bandwidth === null && rolloff === null && flatness === null) ||
        (within(centroid, 0, nyquist) && within(bandwidth, 0, nyquist) &&
         within(rolloff, 0, nyquist) && within(flatness, 0, 1));
      const stereo = (stereoBalance !== null) === (source.channels === 2 && available) &&
        (stereoBalance === null || within(stereoBalance, -1, 1)) &&
        (stereoCorrelation === null || (stereoBalance !== null && within(stereoCorrelation, -1, 1)));
      const widths = row.slice(acousticColumns.length).every(value =>
        value === null || (source.channels === 2 && available && within(value, 0, 1)));
      requireValue(spectral && stereo && widths && (!available && crest === null || within(crest, 0, maximumCrest)),
                   "Invalid acoustic signal value");
    }
  }

  function validateTransitionDescriptor(desc, source, percussion) {
    const hop = Math.floor((source.sample_rate_hz + 2) / 5);
    const width = 10 * hop;
    const rows = Math.max(0, 1 + Math.floor((source.frame_count - width) / hop));
    requireValue(desc.schema === "mfl-transition-map/0.1.0" && sameSourceClock(desc.source, source) &&
                 Array.isArray(desc.grid) && desc.grid.length === 2 && desc.grid[0] === width && desc.grid[1] === hop &&
                 sameColumns(desc.columns, motionColumns) && desc.rows === rows && uint(desc.event_count) &&
                 digest(desc.percussion_payload_sha256) && desc.percussion_payload_sha256 === percussion?.payload_sha256 &&
                 keysAre(desc.event_units, ...Object.keys(eventUnits)) &&
                 Object.entries(eventUnits).every(([type, unit]) => desc.event_units[type] === unit),
                 "Invalid transition map layout");
  }

  function validateTransitions(data, desc, length) {
    requireValue(keysAre(data, "motion", "events") &&
                 Array.isArray(data.motion) && data.motion.length === desc.rows &&
                 Array.isArray(data.events) && data.events.length === desc.event_count,
                 "Invalid transition map counts");
    for (const row of data.motion) {
      requireValue(Array.isArray(row) && row.length === motionColumns.length, "Invalid harmonic motion row");
      const [raw, rotated, shift, margin, support] = row;
      const available = within(raw, 0, 1) && within(rotated, 0, raw) && within(margin, 0, 1) &&
        (shift === null || (Number.isInteger(shift) && within(shift, -5, 6)));
      requireValue(within(support, 0, 1) &&
                   (available || [raw, rotated, shift, margin].every(value => value === null)),
                   "Invalid harmonic motion measurement");
    }
    let last;
    for (const event of data.events) {
      requireValue(keysAre(event, "type", "estimated_frame", "available_frame", "strength"),
                   "Invalid acoustic event");
      const {type, estimated_frame, available_frame, strength} = event;
      requireValue(typeof type === "string" && Object.hasOwn(eventUnits, type) && uint(available_frame, length) &&
                   uint(estimated_frame, available_frame - 1) &&
                   within(strength, 0, type.startsWith("attack_") ? Infinity : 1) &&
                   (!last || available_frame > last.available_frame ||
                    (available_frame === last.available_frame &&
                     (estimated_frame > last.estimated_frame ||
                      (estimated_frame === last.estimated_frame && type > last.type)))),
                   "Invalid acoustic event value or order");
      last = event;
    }
  }

  function verifyWavClock(buffer, source) {
    const v = new DataView(buffer);
    const tag = i => String.fromCharCode(...new Uint8Array(buffer, i, 4));
    const u16 = i => v.getUint16(i, true), u32 = i => v.getUint32(i, true);
    requireValue(v.byteLength >= 12 && tag(0) === "RIFF" && tag(8) === "WAVE" &&
                 u32(4) + 8 === v.byteLength, "Invalid original WAV header");
    let stride = 0, foundData = false, chunks = 0;
    for (let pos = 12; pos < v.byteLength;) {
      requireValue(++chunks <= 4096 && pos + 8 <= v.byteLength, "Invalid WAV chunk list");
      const kind = tag(pos), size = u32(pos + 4), p = pos + 8;
      pos = p + size + (size % 2);
      requireValue(pos <= v.byteLength, "Truncated WAV chunk");
      if (kind === "fmt ") {
        requireValue(!stride && (size === 16 || (size === 18 && u16(p + 16) === 0)), "Invalid WAV format");
        const format = u16(p), channels = u16(p + 2), rate = u32(p + 4), bits = u16(p + 14);
        const encoding = format === 3 && bits === 32 ? "IEEE_FLOAT32LE" :
                         format === 1 && [16, 24].includes(bits) ? "PCM_S" + bits + "LE" : "";
        stride = channels * bits / 8;
        requireValue(encoding && encoding === source.encoding && channels === source.channels &&
                     rate === source.sample_rate_hz && u16(p + 12) === stride && u32(p + 8) === rate * stride,
                     "WAV clock or encoding differs from package");
      } else if (kind === "data") {
        requireValue(stride && !foundData && size === source.frame_count * stride,
                     "WAV frame count differs from package");
        foundData = true;
      }
    }
    requireValue(foundData, "Missing WAV data chunk");
  }

  class Track {
    constructor(desc, buffer, length) {
      this.desc = desc;
      this.length = length;
      this.data = new DataView(buffer);
    }
    atFrame(frame, alignment = "causal") {
      requireValue(uint(frame, this.length), "Frame outside source timeline");
      const d = this.desc, [count, channels] = d.shape;
      const first = d.grid.first_start_frame + presentationFrame(d.required_source_offset_frames,
                                                                 Math.floor(d.grid.window_frames / 2), alignment);
      const row = Math.min(count - 1, Math.floor((frame - first) / d.grid.hop_frames));
      if (row < 0) return null;
      return Array.from({length: channels}, (_, c) => this.data.getFloat64(8 * (row * channels + c), true));
    }
  }

  class WindowTrack {
    constructor(desc, windows, length) {
      this.grid = Object.freeze([...desc.grid]);
      this.columns = Object.freeze([...desc.columns]);
      this.windows = Object.freeze(windows.map(row => Object.freeze(row)));
      this.length = length;
    }
    atFrame(frame, alignment = "causal") {
      requireValue(uint(frame, this.length), "Frame outside source timeline");
      const [width, hop] = this.grid;
      const first = presentationFrame(width, Math.floor(width / 2), alignment);
      const row = Math.min(this.windows.length - 1, Math.floor((frame - first) / hop));
      return row < 0 ? null : this.windows[row];
    }
  }

  function eventEnd(events, frame, clock) {
    let lo = 0, hi = events.length;
    while (lo < hi) {
      const mid = Math.floor((lo + hi) / 2);
      if (events[mid][clock] <= frame) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  const noteColumns = ["on_frame", "off_frame", "on_available", "off_available", "key", "velocity", "attack_cents", "attack_strength"];
  const controls = {"a4_hz": 440, "key_bounds": [24, 103], "bass_max_key": 47, "max_pitches": 6, "confirmation_rows": 2, "release_misses": 2, "chord_labels": ["major", "minor", "diminished", "augmented", "sus2", "sus4", "7", "maj7", "m7", "m7b5", "7sus4"]};
  const performanceFields = {
    lead_midi: ["midi_key", 103],
    lead_cents: ["cents", 50],
    lead_strength: ["fraction", 1],
    lead_velocity: ["midi_velocity", 127],
    bass_midi: ["midi_key", 47],
    bass_cents: ["cents", 50],
    bass_strength: ["fraction", 1],
    bass_velocity: ["midi_velocity", 127],
    active_pitches: ["count", 6],
    pitch_span: ["semitones", 79],
    pitch_center: ["midi_key", 103],
    pitch_spread: ["semitones", 40],
    pitch_entropy: ["fraction", 1],
    tuning_cents: ["cents", 50],
    tuning_focus: ["fraction", 1],
    tonal_fraction: ["fraction", 1],
    chord_root: ["pitch_class", 11],
    chord_quality: ["chord_index", 11],
    chord_fit: ["fraction", 1],
    chord_margin: ["fraction", 1],
    attack_strength: ["fraction", 1, 2, 1],
    release_strength: ["fraction", 1, 2, 1],
    attack_rate_hz: ["events_per_second", 21, 200, 10],
    pulse_bpm: ["beats_per_minute", 200, 600, 25],
    pulse_strength: ["fraction", 1, 600, 25],
    pulse_phase: ["cycles", 1, 600, 25]
  };

  function pitchGrid(rate) {
    const n = 2 ** Math.ceil(Math.log2(Math.ceil(rate * 160 / 1000)));
    const hop = Math.floor((rate + 10) / 20);
    return [n, hop, (3 * n / 2) % hop];
  }

  function validatePerformance(m) {
    const s = m.source, d = m.maps.performance, params = d?.parameters;
    const rate = s.sample_rate_hz, bucket = Math.floor((rate + 50) / 100);
    const short = 2 ** Math.ceil(Math.log2(Math.ceil(rate * 20 / 1000)));
    const fields = Object.keys(performanceFields), tracks = m.features.slice(-fields.length);
    requireValue(s.frame_count <= 3600 * rate && m.features.length === 62 + s.channels &&
      d?.schema === "mfl-performance-map/0.1.0" && sameSourceClock(d.source, s) &&
      d.percussion_payload_sha256 === m.maps.percussion.payload_sha256 &&
      sameColumns(d.track_sha256, tracks.map(t => t.file_sha256)) &&
      sameColumns(d.columns, noteColumns) && uint(d.rows, tracks[0].shape[0] * 3) &&
      keysAre(params, ...Object.keys(controls)) &&
      Object.entries(controls).every(([k,v]) => Array.isArray(v) ? sameColumns(params[k],v) : params[k] === v),
      "Invalid performance descriptor");
    fields.forEach((kind, i) => {
      const t = tracks[i], [unit, high, size, step] = performanceFields[kind];
      const low = unit === "cents" ? -50 : kind === "chord_root" ? -1 : 0;
      const [width, hop, skip] = size ? [short + (size - 1) * bucket, step * bucket, 0] : pitchGrid(rate);
      requireValue(t.kind === kind && t.id === kind + "_w" + width + "_h" + hop &&
        t.grid.first_start_frame === skip && t.grid.hop_frames === hop && t.grid.window_frames === width &&
        t.shape[1] === 1 && t.unit === unit && sameColumns(t.value_range, [low, high]) &&
        t.normalization === "native_units" && t.channel_policy === "pooled-channel-power" &&
        t.algorithm === (size ? "mft-envelope-pulse-v1" : "mft-harmonic-peaks-v1"),
        "Invalid performance track " + kind);
    });
  }

  function validateNotes(map, desc, source) {
    const length = source.frame_count, [width, hop, skip] = pitchGrid(source.sample_rate_hz);
    requireValue(keysAre(map, "notes") && Array.isArray(map.notes) && map.notes.length === desc.rows,
                 "Invalid note count");
    let prev = -1, prevKey = -1;
    const ends = new Map();
    for (const row of map.notes) {
      requireValue(Array.isArray(row) && row.length === noteColumns.length, "Invalid note shape");
      const [on, off, a, b, key, velocity, cents, strength] = row;
      requireValue([on,off,a,b].every(t => uint(t, length)) && on < off && a <= b &&
        uint(key,103) && key >= 24 && uint(velocity,127) && velocity > 0 &&
        on >= skip + width/2 && (on - skip - width/2) % hop === 0 && a === on + width/2 + hop &&
        (off === length || ((off-on) % hop === 0 && off-on >= 2*hop)) &&
        b === Math.min(length, off + width/2 + hop) &&
        (prev < on || (prev === on && prevKey < key)) && (ends.get(key) ?? 0) <= on &&
        within(cents,-50,50) && within(strength,0,1), "Invalid performance note or availability");
      ends.set(key,off);
      prev = on;
      prevKey = key;
    }
  }

  class NoteTrack {
    constructor(desc, notes, length) {
      this.length = length;
      this.chordLabels = Object.freeze([...desc.parameters.chord_labels]);
      this.events = Object.freeze(notes.map(row =>
        Object.freeze(Object.fromEntries(noteColumns.map((name,i) => [name, row[i]])))));
      this.byKey = new Map();
      for (const e of this.events) {
        if (!this.byKey.has(e.key)) this.byKey.set(e.key, []);
        this.byKey.get(e.key).push(e);
      }
    }
    // The callback receives only the visible portion of each interval.
    between(start, end, alignment, visit) {
      requireValue(uint(start,end) && uint(end,this.length) && ["causal","visual"].includes(alignment),
                   "Invalid note range or clock");
      const on = alignment === "causal" ? "on_available" : "on_frame";
      const off = alignment === "causal" ? "off_available" : "off_frame";
      for (const [key, lane] of this.byKey) {
        const first = eventEnd(lane, start, off);
        for (let i = first; i < lane.length && lane[i][on] <= end; i++) {
          const e = lane[i];
          visit(key, e.velocity, Math.max(start,e[on]), Math.min(end,e[off]), e[off] > end);
        }
      }
    }
    activeAt(frame, alignment = "causal") {
      const keys = [];
      this.between(frame, frame, alignment, (key, velocity, start, end, active) => {
        if (active) keys.push(key);
      });
      return keys.sort((a,b) => a-b);
    }
  }

  class TransitionTrack extends WindowTrack {
    constructor(desc, data, length) {
      super(desc, data.motion, length);
      const causal = data.events.map(event => Object.freeze(event));
      const visual = [...causal].sort((a, b) => a.estimated_frame - b.estimated_frame);
      this.events = Object.freeze({causal: Object.freeze(causal), visual: Object.freeze(visual)});
    }
    eventsBetween(previous, frame, alignment = "causal") {
      requireValue((previous === -1 || uint(previous, frame)) && uint(frame, this.length) &&
                   Object.hasOwn(this.events, alignment), "Invalid event frame interval or alignment");
      const clock = alignment === "causal" ? "available_frame" : "estimated_frame";
      const events = this.events[alignment];
      return events.slice(eventEnd(events, previous, clock), eventEnd(events, frame, clock));
    }
    latestEvent(frame, alignment = "causal") {
      requireValue(uint(frame, this.length) && Object.hasOwn(this.events, alignment),
                   "Invalid event frame or alignment");
      const clock = alignment === "causal" ? "available_frame" : "estimated_frame";
      const events = this.events[alignment];
      return events[eventEnd(events, frame, clock) - 1] ?? null;
    }
  }

  class Recording {
    static async open(files, sourceFile, {expectedManifestSha256} = {}) {
      let members = new Map();
      let root;
      for (const file of files) {
        const [folder, ...parts] = file.webkitRelativePath.split("/");
        const path = parts.join("/");
        root ??= folder;
        requireValue(folder && folder === root && path && !parts.some(p => !p || p === "." || p === "..")
                     && !members.has(path), "Select one .mft directory");
        members.set(path, file);
      }
      let importReceipt = null, playbackFile = sourceFile;
      if (members.has("import.json")) {
        importReceipt = await readImport(members.get("import.json"));
        const manifestSha256 = importReceipt.timeline_manifest_sha256;
        requireValue(expectedManifestSha256 === undefined || expectedManifestSha256 === manifestSha256,
                     "SHA-256 mismatch for timeline manifest");
        expectedManifestSha256 = manifestSha256;
        playbackFile = members.get("audio.wav");
        requireValue(playbackFile, "Imported audio package is missing audio.wav");
        members = importedTimeline(members);
        if (sourceFile) {
          const original = importReceipt.original;
          requireValue(sourceFile.size === original.byte_count, "Original audio size differs from package");
          await checkedBytes(sourceFile, original.sha256, 1024 * MiB);
        }
      }
      requireValue(playbackFile, "Choose the matching original WAV.");
      const manifestFile = members.get("manifest.json");
      requireValue(manifestFile && manifestFile.size <= MiB, "Select the .mft directory containing manifest.json");
      const m = JSON.parse(expectedManifestSha256 === undefined ? await manifestFile.text() :
        new TextDecoder("utf-8", {fatal:true}).decode(await checkedBytes(manifestFile, expectedManifestSha256, MiB)));
      requireValue(["0.5.0", "0.5.1", "0.6.0", "0.7.0"].includes(m.schema_version), "Unsupported MFT schema");
      const performance = m.schema_version === "0.7.0";
      const enriched = performance || m.schema_version === "0.6.0";
      requireValue(Object.hasOwn(m.maps ?? {}, "performance") === performance, "Incorrect performance inventory");
      requireValue(enriched ? m.maps && Object.hasOwn(m.maps, "percussion") : m.maps === undefined,
                   "Incorrect map inventory for schema");
      const expected = new Set(["manifest.json"]);
      const s = m.source;
      requireValue(s && uint(s.sample_rate_hz, 192000) && s.sample_rate_hz >= 8000 &&
                   uint(s.frame_count, s.sample_rate_hz * 7200) && [1, 2].includes(s.channels) &&
                   digest(s.sha256), "Invalid source clock or identity");
      requireValue(!importReceipt || (s.encoding === importReceipt.decoder.pcm_encoding &&
                   importReceipt.decoder.clipped_samples <= s.frame_count * s.channels),
                   "Imported audio metadata differs from package");
      requireValue(Array.isArray(m.features) && m.features.length > 0 && m.features.length <= 100,
                   "Invalid track list");
      const tracks = new Map();
      let bytes = 0;
      for (const d of m.features) {
        const g = d.grid;
        requireValue(typeof d.id === "string" && /^[a-z0-9_]+$/.test(d.id) && !tracks.has(d.id) &&
                     d.path === "features/" + d.id + ".f64le" && d.dtype === "float64-le" &&
                     digest(d.file_sha256) && d.anchor === "window_start" &&
                     g && uint(g.first_start_frame) &&
                     (g.first_start_frame === 0 || (performance && tracks.size >= m.features.length - 26)) &&
                     uint(g.window_frames) && g.window_frames > 0 &&
                     uint(g.hop_frames) && g.hop_frames > 0 && d.required_source_offset_frames === g.window_frames &&
                     g.count === Math.max(0, 1 + Math.floor((s.frame_count - g.first_start_frame - g.window_frames) / g.hop_frames)) &&
                     Array.isArray(d.shape) && d.shape.length === 2 && d.shape[0] === g.count &&
                     [1, 2].includes(d.shape[1]), "Invalid track grid or layout");
        const size = 8 * g.count * d.shape[1];
        requireValue(members.get(d.path)?.size === size, "Missing or truncated track " + d.id);
        bytes += size;
        tracks.set(d.id, d);
        expected.add(d.path);
      }
      for (const [role, desc] of Object.entries(m.maps ?? {})) {
        const file = members.get("maps/" + role + ".json");
        requireValue(["percussion","music","notes","lanes","drums","score","acoustics","transitions","performance"].includes(role) &&
                     file && file.size <= 32 * MiB && desc && digest(desc.payload_sha256) &&
                     desc.source?.sha256 === s.sha256 && desc.parent_manifest_sha256 === m.combined_manifest_sha256,
                     "Invalid musical map " + role);
        if (role === "performance") validatePerformance(m);
        if (role === "acoustics") validateAcousticDescriptor(desc, s);
        if (role === "transitions") validateTransitionDescriptor(desc, s, m.maps.percussion);
        bytes += file.size;
        expected.add("maps/" + role + ".json");
      }
      for (const path of members.keys()) {
        if (expected.has(path)) continue;
        const parts = path.split("/"), name = parts.pop();
        const packageDir = !parts.length || (parts.length === 1 &&
          (parts[0] === "features" || (enriched && parts[0] === "maps")));
        requireValue(finderFile(name) && packageDir, "Unexpected package member: " + path);
      }
      requireValue(bytes <= 256 * MiB, "Package payload exceeds budget");
      verifyWavClock(await checkedBytes(playbackFile, s.sha256, 1024 * MiB), s);
      return new Recording(m, members, tracks, playbackFile, importReceipt);
    }

    constructor(manifest, members, tracks, playbackFile, importReceipt) {
      this.manifest = manifest;
      this.members = members;
      this.tracks = tracks;
      this.playbackFile = playbackFile;
      this.importReceipt = importReceipt;
    }
    async loadTrack(id) {
      const d = this.tracks.get(id);
      requireValue(d, "Unknown track " + id);
      const buffer = await checkedBytes(this.members.get(d.path), d.file_sha256, 256 * MiB);
      const view = new DataView(buffer);
      const [low, high] = d.value_range ?? [0, 1];
      for (let i = 0; i < view.byteLength; i += 8) {
        const value = view.getFloat64(i, true);
        requireValue(Number.isFinite(value) && value >= low && value <= high, "Invalid track value");
      }
      return new Track(d, buffer, this.manifest.source.frame_count);
    }
    async readMap(role) {
      const m = this.manifest.maps?.[role];
      requireValue(m && this.members.has("maps/" + role + ".json"), "Unknown musical map");
      const data = await checkedBytes(this.members.get("maps/" + role + ".json"), m.payload_sha256, 32 * MiB);
      const map = JSON.parse(new TextDecoder("utf-8", {fatal: true}).decode(data));
      if (role === "performance") validateNotes(map, m, this.manifest.source);
      if (role === "acoustics") validateAcousticRows(map, m, this.manifest.source);
      if (role === "transitions") validateTransitions(map, m, this.manifest.source.frame_count);
      return map;
    }
    async loadPerformance() {
      const {notes} = await this.readMap("performance");
      return new NoteTrack(this.manifest.maps.performance, notes, this.manifest.source.frame_count);
    }
    async loadAcoustics() {
      const {windows} = await this.readMap("acoustics");
      return new WindowTrack(this.manifest.maps.acoustics, windows, this.manifest.source.frame_count);
    }
    async loadTransitions() {
      const data = await this.readMap("transitions");
      return new TransitionTrack(this.manifest.maps.transitions, data, this.manifest.source.frame_count);
    }
    frameAt(seconds) { return frameAt(seconds, this.manifest.source); }
  }

  globalThis.MFT = Object.freeze({version: "1.5.0", Recording, frameAt, presentationFrame});
})();
