"""Versioned MFT writer and strict, read-only package reader."""

import copy
from contextlib import contextmanager
import hashlib
import json
import math
import os
from pathlib import Path
import platform
import re
import stat
import struct
import sys

from . import __version__
from .features import Grid, iter_measurements, validate_grids
from . import extended as extra
from . import multiscale as bank
from . import rhythm as pulse
from . import policy
from .policy import MflError, integer

SCHEMA_VERSION = "0.1.0"
MULTISCALE_SCHEMA = "0.2.0"
EXTENDED_SCHEMA = "0.3.0"
RHYTHM_SCHEMA = "0.4.0"
COMBINED_SCHEMA = "0.5.0"
FLOAT_COMBINED_SCHEMA = "0.5.1"
CORPUS_SCHEMA = "0.6.0"
PERFORMANCE_SCHEMA = "0.7.0"
PROFILE_SCHEMAS = {"baseline": SCHEMA_VERSION, "multiscale": MULTISCALE_SCHEMA,
                   "extended": EXTENDED_SCHEMA, "rhythm": RHYTHM_SCHEMA,
                   "combined": COMBINED_SCHEMA}
SUPPORTED_PRODUCERS = ("0.1.0", "0.2.0", "0.3.0", "0.4.0", "0.5.0", "0.6.0")
FIRST_PRODUCER = {FLOAT_COMBINED_SCHEMA: "0.6.0", SCHEMA_VERSION: "0.1.0", MULTISCALE_SCHEMA: "0.3.0",
                  EXTENDED_SCHEMA: "0.4.0", RHYTHM_SCHEMA: "0.5.0", COMBINED_SCHEMA: "0.6.0"}
_HASH = re.compile(r"[0-9a-f]{64}\Z")


def canonical_json(value):
    return (json.dumps(value, sort_keys=True, separators=(",", ":"),
                       ensure_ascii=False, allow_nan=False) + "\n").encode("utf-8")


def _keys(value, expected, label):
    if type(value) is not dict or set(value) != set(expected.split()):
        raise MflError(f"invalid or unknown {label} fields")


def _hash(value, label):
    if type(value) is not str or not _HASH.fullmatch(value):
        raise MflError(f"invalid {label} SHA-256")


def _equal(value, expected, label):
    if type(value) is not type(expected) or value != expected:
        raise MflError(f"unsupported {label}: {value!r}")


def _provenance():
    digest = hashlib.sha256()
    for path in sorted(Path(__file__).parent.glob("*.py")):
        digest.update(("src/" + path.name).encode("utf-8") + b"\0")
        digest.update(path.read_bytes())
        digest.update(b"\0")
    return {
        "software": "mfl", "software_version": __version__,
        "code_sha256": digest.hexdigest(),
        "python_implementation": platform.python_implementation(),
        "python_version": platform.python_version(),
        "platform": sys.platform, "machine": platform.machine(),
        "numerical_backend": "python-int+math.sqrt",
    }


def _track(kind, grid, source):
    return _regular_track(kind, grid.window_frames, grid.hop_frames, source)


def _regular_track(kind, width, hop, source):
    count = max(0, 1 + (source["frame_count"] - width)//hop)
    identifier = f"{kind}_w{width}_h{hop}"
    return {
        "id": identifier, "kind": kind, "algorithm": f"pcm-{kind}-v1",
        "path": f"features/{identifier}.f64le", "dtype": "float64-le",
        "shape": [count, source["channels"]], "unit": "linear_full_scale",
        "channel_policy": "per-channel", "normalization": ("native_float_full_scale" if source["encoding"] == "IEEE_FLOAT32LE"
                                                              else "signed_pcm_full_scale"),
        "grid": {"first_start_frame": 0, "window_frames": width,
                 "hop_frames": hop, "count": count},
        "anchor": "window_start", "boundary_policy": "complete_windows",
        "required_source_offset_frames": width,
        "filter_delay_frames": 0,
    }


def _bank_track(spec, source):
    track = _regular_track(spec.kind, spec.width, spec.hop, source)
    track.update(algorithm=spec.algorithm, parameters=spec.parameters,
                 value_range=[-1 if spec.signed else 0, 1])
    if spec.kind.startswith("rhythm_"):
        track["channel_policy"] = "pooled-channel-power"
        track["shape"][1] = 1
    if spec.kind == "stereo_mid_side":
        track["channel_policy"] = "mid-side"
    if spec.kind.startswith("pitch_change_"):
        track.update(unit="total_variation_distance", normalization="l1_pitch_class_profile")
    return track


def _profile_specs(version, rate, channels):
    if version == SCHEMA_VERSION:
        return []
    if version == RHYTHM_SCHEMA:
        return pulse.definitions(rate)
    specs = bank.definitions(rate)
    if version in (EXTENDED_SCHEMA, COMBINED_SCHEMA, FLOAT_COMBINED_SCHEMA):
        specs.extend(extra.definitions(rate, channels))
    if version in (COMBINED_SCHEMA, FLOAT_COMBINED_SCHEMA):
        specs.extend(pulse.definitions(rate))
    return specs


def _platform_checks():
    if (not all(hasattr(os, name) for name in ("O_NOFOLLOW", "O_DIRECTORY", "pread"))
            or os.open not in os.supports_dir_fd):
        raise MflError("descriptor-relative no-follow opens and positional reads are required")


def _directory(path, *, dir_fd=None):
    _platform_checks()
    return os.open(path, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW,
                   dir_fd=dir_fd)


def _file(name, directory_fd, *, write=False):
    flags = os.O_NOFOLLOW | os.O_NONBLOCK
    flags |= os.O_WRONLY | os.O_CREAT | os.O_EXCL if write else os.O_RDONLY
    descriptor = os.open(name, flags, 0o600, dir_fd=directory_fd)
    try:
        info = os.fstat(descriptor)
        if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1:
            raise MflError("package members must be regular files with one link")
        return os.fdopen(descriptor, "wb" if write else "rb")
    except BaseException:
        os.close(descriptor)
        raise


def _check_members(directory_fd, expected, *, allow_finder_metadata=False):
    missing = set(expected)
    with os.scandir(directory_fd) as entries:
        for entry in entries:
            if (allow_finder_metadata and
                    (entry.name == ".DS_Store" or (entry.name.startswith("._") and len(entry.name) > 2))
                    and entry.is_file(follow_symlinks=False)):
                continue
            if entry.name not in missing:
                raise MflError(f"unexpected package member: {entry.name!r}")
            missing.remove(entry.name)
    if missing:
        raise MflError(f"incomplete package, missing {sorted(missing)!r}")


def _check_output_parent(directory_fd):
    # Packages have no required suffix. Check the layout through the same
    # directory handle used to descend, including ancestors of features/traces.
    for marker, member, check_type in (("manifest.json", "features", stat.S_ISDIR),
                                       ("protocol.md", "traces", stat.S_ISDIR),
                                       ("manifest.json", "music.json", stat.S_ISREG)):
        try:
            marker_mode = os.stat(marker, dir_fd=directory_fd, follow_symlinks=False).st_mode
            member_mode = os.stat(member, dir_fd=directory_fd, follow_symlinks=False).st_mode
        except FileNotFoundError:
            continue
        if stat.S_ISREG(marker_mode) and check_type(member_mode):
            raise MflError("output cannot be nested inside an existing research artifact")


def _new_output(output):
    """Create exclusively beneath the project using no-follow parent handles."""
    raw = Path(output)
    if ".." in raw.parts:
        raise MflError("output path must not contain '..'")
    absolute = Path(os.path.abspath(raw))
    try:
        relative = absolute.relative_to(policy.PROJECT_ROOT)
    except ValueError as exc:
        raise MflError("output must be inside the project") from exc
    if not relative.parts:
        raise MflError("output must be a new directory")
    parent_fd = _directory(policy.PROJECT_ROOT)
    try:
        for component in relative.parts[:-1]:
            next_fd = _directory(component, dir_fd=parent_fd)
            os.close(parent_fd)
            parent_fd = next_fd
            _check_output_parent(parent_fd)
        os.mkdir(relative.name, mode=0o700, dir_fd=parent_fd)
        return _directory(relative.name, dir_fd=parent_fd)
    finally:
        os.close(parent_fd)


def analyze(source, output, grids=None, chunk_frames=4096, *, profile=None,
            multiscale=False, extended=False, rhythm=False, _check_time=None):
    """Write a new combined package by default. Named legacy profiles remain available."""
    from .pcm import WavReader

    integer(chunk_frames, "chunk_frames", 1, policy.MAX_BLOCK_FRAMES)
    grids = validate_grids((Grid(2048, 480),) if grids is None else grids)
    if profile is not None:
        if multiscale or extended or rhythm:
            raise MflError("choose a named profile or the legacy flags, not both")
    elif rhythm and (multiscale or extended):
        raise MflError("choose one measurement profile")
    elif extended:
        profile = "extended"  # Historically also accepted multiscale=True.
    elif multiscale:
        profile = "multiscale"
    elif rhythm:
        profile = "rhythm"
    else:
        profile = "combined"
    if not isinstance(profile, str) or profile not in PROFILE_SCHEMAS:
        raise MflError("unknown measurement profile")
    version = PROFILE_SCHEMAS[profile]
    root_fd = feature_fd = None
    streams = []
    with WavReader(source, allow_float=profile == "combined") as audio:
        if audio.info["encoding"] == "IEEE_FLOAT32LE":
            version = FLOAT_COMBINED_SCHEMA
        tracks = [_track(kind, grid, audio.info) for grid in grids
                  for kind in ("rms", "peak")]
        raw_count = len(tracks)
        specs = _profile_specs(version, audio.info["sample_rate_hz"], audio.info["channels"])
        tracks.extend(_bank_track(spec, audio.info) for spec in specs)
        total = sum(t["shape"][0] * t["shape"][1] * 8 for t in tracks)
        if total > policy.MAX_PAYLOAD_BYTES:
            raise MflError("feature payload budget exceeded")
        manifest = {"schema_version": version, "source": audio.info,
                    "analysis": _provenance(), "features": tracks}
        if specs:
            manifest["analysis"]["numerical_backend"] = "python-int+binary64-math-sumprod-v1"
        digests = [hashlib.sha256() for _ in tracks]
        counts = [0] * len(tracks)
        packers = [struct.Struct("<" + "d" * t["shape"][1]) for t in tracks]
        try:
            root_fd = _new_output(output)
            os.mkdir("features", mode=0o700, dir_fd=root_fd)
            feature_fd = _directory("features", dir_fd=root_fd)
            for track in tracks:
                streams.append(_file(track["path"].split("/")[1], feature_fd, write=True))
            records = iter_measurements(audio.iter_frames(chunk_frames), grids,
                                        audio.analysis_bits, audio.info["channels"],
                                        audio.info["frame_count"])
            def write_row(index, start, row):
                if _check_time is not None and counts[index] % 1024 == 0:
                    _check_time()
                if start != counts[index] * tracks[index]["grid"]["hop_frames"]:
                    raise MflError("unexpected measurement alignment")
                payload = packers[index].pack(*row)
                streams[index].write(payload)
                digests[index].update(payload)
                counts[index] += 1

            for grid_index, start, rms, peak in records:
                write_row(2*grid_index, start, rms)
                write_row(2*grid_index+1, start, peak)
            if specs:
                first_hash = audio.sha256
                indices = {t["kind"]: i for i,t in enumerate(tracks) if i >= raw_count}
                rate = audio.info["sample_rate_hz"]
                def write_pass(rows):
                    for kind, start, values in rows:
                        write_row(indices[kind], start, values)
                    if first_hash != audio.sha256:
                        raise MflError("audio changed between measurement passes")

                has_extended = version in (EXTENDED_SCHEMA, COMBINED_SCHEMA, FLOAT_COMBINED_SCHEMA)
                if version != RHYTHM_SCHEMA:
                    observer = extra.PitchHistory(rate).observe if has_extended else None
                    write_pass(bank.measurements(audio.iter_frames(chunk_frames), rate,
                                                 audio.analysis_bits, pitch_observer=observer))
                if has_extended:
                    write_pass(extra.pcm_rows(audio.iter_frames(chunk_frames), rate,
                                              audio.analysis_bits, audio.info["channels"]))
                if version in (RHYTHM_SCHEMA, COMBINED_SCHEMA, FLOAT_COMBINED_SCHEMA):
                    write_pass(pulse.pcm_rows(audio.iter_frames(chunk_frames), rate,
                                              audio.analysis_bits, audio.info["channels"]))
            for index, stream in enumerate(streams):
                if counts[index] != tracks[index]["shape"][0]:
                    raise MflError("measurement count mismatch")
                stream.flush()
                os.fsync(stream.fileno())
                tracks[index]["file_sha256"] = digests[index].hexdigest()
            manifest["source"]["sha256"] = audio.sha256
            payload = canonical_json(manifest)
            if len(payload) > policy.MAX_MANIFEST_BYTES:
                raise MflError("manifest budget exceeded")
            # A complete manifest is linked into place without replacement.
            with _file(".manifest.tmp", root_fd, write=True) as stream:
                stream.write(payload)
                stream.flush()
                os.fsync(stream.fileno())
            os.link(".manifest.tmp", "manifest.json", src_dir_fd=root_fd,
                    dst_dir_fd=root_fd, follow_symlinks=False)
            os.unlink(".manifest.tmp", dir_fd=root_fd)
            return manifest
        finally:
            for stream in streams:
                stream.close()
            if feature_fd is not None:
                os.close(feature_fd)
            if root_fd is not None:
                os.close(root_fd)


def _parse_manifest(payload):
    try:
        text = payload.decode("utf-8")
        depth = 0
        quoted = escaped = False
        for char in text:
            if quoted:
                if escaped:
                    escaped = False
                elif char == "\\":
                    escaped = True
                elif char == '"':
                    quoted = False
            elif char == '"':
                quoted = True
            elif char in "[{":
                depth += 1
                if depth > policy.MAX_JSON_DEPTH:
                    raise MflError("manifest nesting limit exceeded")
            elif char in "]}":
                depth -= 1

        def pairs(items):
            result = {}
            for key, value in items:
                if key in result:
                    raise MflError("duplicate JSON key")
                result[key] = value
            return result

        def bad_constant(value):
            raise MflError(f"nonfinite JSON constant: {value}")

        value = json.loads(text, object_pairs_hook=pairs, parse_constant=bad_constant)
        if canonical_json(value) != payload:
            raise MflError("manifest is not canonical JSON")
        return value
    except MflError:
        raise
    except (UnicodeError, ValueError, OverflowError, RecursionError) as exc:
        raise MflError("invalid JSON manifest") from exc


def _validate_manifest(manifest):
    _keys(manifest, "schema_version source analysis features", "manifest")
    version = manifest["schema_version"]
    if version not in (*PROFILE_SCHEMAS.values(), FLOAT_COMBINED_SCHEMA):
        raise MflError("unsupported schema version")
    source = manifest["source"]
    _keys(source, "sha256 sample_rate_hz frame_count channels encoding", "source")
    _hash(source["sha256"], "source")
    rate = integer(source["sample_rate_hz"], "sample rate", policy.MIN_SAMPLE_RATE,
                   policy.MAX_SAMPLE_RATE)
    frames = integer(source["frame_count"], "frame count", 0,
                     rate * policy.MAX_DURATION_SECONDS)
    channels = integer(source["channels"], "channels", 1, policy.MAX_CHANNELS)
    encodings = ("IEEE_FLOAT32LE",) if version == FLOAT_COMBINED_SCHEMA else ("PCM_S16LE", "PCM_S24LE")
    if source["encoding"] not in encodings:
        raise MflError("unsupported source encoding")
    width = {"PCM_S16LE": 2, "PCM_S24LE": 3, "IEEE_FLOAT32LE": 4}[source["encoding"]]
    data_bytes = frames * channels * width
    if data_bytes + (data_bytes & 1) + 44 > policy.MAX_INPUT_BYTES:
        raise MflError("source byte budget exceeded")
    analysis = manifest["analysis"]
    _keys(analysis, "software software_version code_sha256 python_implementation "
          "python_version platform machine numerical_backend", "analysis")
    backend = "python-int+binary64-math-sumprod-v1" if version != SCHEMA_VERSION else "python-int+math.sqrt"
    for key, expected in (("software", "mfl"), ("numerical_backend", backend)):
        _equal(analysis[key], expected, key)
    producer = analysis["software_version"]
    if producer not in SUPPORTED_PRODUCERS:
        raise MflError("unsupported MFT producer version")
    if SUPPORTED_PRODUCERS.index(producer) < SUPPORTED_PRODUCERS.index(FIRST_PRODUCER[version]):
        raise MflError("unsupported producer for this MFT schema")
    _hash(analysis["code_sha256"], "code")
    for key in ("python_implementation", "python_version", "platform", "machine"):
        if type(analysis[key]) is not str or not 1 <= len(analysis[key]) <= 128:
            raise MflError(f"invalid {key}")
    tracks = manifest["features"]
    specs = _profile_specs(version, rate, channels)
    if type(tracks) is not list:
        raise MflError("invalid feature list")
    raw_count = len(tracks) - len(specs)
    if not 2 <= raw_count <= policy.MAX_GRIDS * 2 or raw_count % 2:
        raise MflError("invalid RMS/peak feature count")
    grids = []
    total = 0
    for index, track in enumerate(tracks):
        fields = ("id kind algorithm path dtype shape unit channel_policy normalization "
                  "grid anchor boundary_policy required_source_offset_frames filter_delay_frames file_sha256")
        _keys(track, fields if index < raw_count else fields+" parameters value_range", "feature")
        grid_record = track["grid"]
        _keys(grid_record, "first_start_frame window_frames hop_frames count", "grid")
        if index < raw_count:
            grid = Grid(grid_record["window_frames"], grid_record["hop_frames"])
            if index % 2 == 0:
                grids.append(grid)
            elif grid != grids[-1]:
                raise MflError("RMS/peak grid mismatch")
            expected = _track("rms" if index % 2 == 0 else "peak", grid, source)
        else:
            expected = _bank_track(specs[index-raw_count], source)
        for key, value in expected.items():
            if key in ("grid", "shape"):
                continue
            if key in ("parameters", "value_range"):
                if canonical_json(track[key]) != canonical_json(value):
                    raise MflError(f"invalid multiscale {key}")
            else:
                _equal(track[key], value, key)
        for key, value in expected["grid"].items():
            integer(grid_record[key], key)
            _equal(grid_record[key], value, key)
        shape = track["shape"]
        if type(shape) is not list or len(shape) != 2:
            raise MflError("invalid feature shape")
        for value in shape:
            integer(value, "shape")
        if shape != expected["shape"]:
            raise MflError("feature shape/count mismatch")
        _hash(track["file_sha256"], "payload")
        total += shape[0] * shape[1] * 8
    validate_grids(grids)
    if total > policy.MAX_PAYLOAD_BYTES:
        raise MflError("feature payload budget exceeded")


class TimelineReader:
    """Strict reader; construction checks every member, value and hash."""

    _allow_finder_metadata = False

    def _members(self, directory_fd, expected):
        _check_members(directory_fd, expected, allow_finder_metadata=self._allow_finder_metadata)

    @classmethod
    @contextmanager
    def for_experiment(cls, package, *, expected_manifest_sha256=None):
        """Open a combined experiment input, optionally enforcing a frozen manifest digest."""
        with cls(package) as reader:
            if reader._manifest["schema_version"] not in (COMBINED_SCHEMA, FLOAT_COMBINED_SCHEMA, CORPUS_SCHEMA, PERFORMANCE_SCHEMA):
                raise MflError("future experiments require a combined MFT package")
            if expected_manifest_sha256 is not None and reader.manifest_sha256 != expected_manifest_sha256:
                raise MflError("experiment manifest SHA-256 mismatch")
            yield reader

    def __init__(self, package):
        self._maps_fd = self._root_fd = self._feature_fd = None
        self._streams = {}
        try:
            self._root_fd = _directory(package)
            with _file("manifest.json", self._root_fd) as stream:
                if os.fstat(stream.fileno()).st_size > policy.MAX_MANIFEST_BYTES:
                    raise MflError("manifest budget exceeded")
                payload = stream.read(policy.MAX_MANIFEST_BYTES + 1)
            if len(payload) > policy.MAX_MANIFEST_BYTES:
                raise MflError("manifest budget exceeded")
            self._manifest = _parse_manifest(payload)
            if type(self._manifest) is dict and self._manifest.get("schema_version") in (CORPUS_SCHEMA, PERFORMANCE_SCHEMA):
                from .enriched import check_maps, validate_manifest
                self._members(self._root_fd, {"manifest.json", "features", "maps"})
                validate_manifest(self._manifest)
                check_maps(self)
            else:
                self._members(self._root_fd, {"manifest.json", "features"})
                _validate_manifest(self._manifest)
            self.manifest_sha256 = hashlib.sha256(payload).hexdigest()
            self._feature_fd = _directory("features", dir_fd=self._root_fd)
            expected = {track["path"].split("/")[1] for track in self._manifest["features"]}
            self._members(self._feature_fd, expected)
            for track in self._manifest["features"]:
                self._streams[track["id"]] = _file(track["path"].split("/")[1],
                                                   self._feature_fd)
                for _ in self._rows(track):
                    pass
        except BaseException:
            self.close()
            raise

    def _rows(self, track):
        stream = self._streams[track["id"]]
        expected_bytes = track["shape"][0] * track["shape"][1] * 8
        before = os.fstat(stream.fileno())
        if before.st_size != expected_bytes:
            raise MflError("payload byte length mismatch")
        row_format = struct.Struct("<" + "d" * track["shape"][1])
        digest = hashlib.sha256()
        remaining = expected_bytes
        low, high = track.get("value_range", (0, 1))
        while remaining:
            # A track may drive independent listeners at different positions.
            # Read the pinned descriptor without moving a shared file cursor.
            block = os.pread(stream.fileno(), min(8192 * row_format.size, remaining),
                             expected_bytes - remaining)
            if not block or len(block) % row_format.size:
                raise MflError("truncated payload")
            remaining -= len(block)
            digest.update(block)
            for row in row_format.iter_unpack(block):
                if any(not math.isfinite(value) or not low <= value <= high for value in row):
                    raise MflError("nonfinite or out-of-range feature value")
                yield row
        after = os.fstat(stream.fileno())
        if (before.st_size, before.st_mtime_ns, before.st_ctime_ns) != (
                after.st_size, after.st_mtime_ns, after.st_ctime_ns):
            raise MflError("payload changed while reading")
        if digest.hexdigest() != track["file_sha256"]:
            raise MflError("payload SHA-256 mismatch")

    def _track_by_id(self, track_id):
        self._require_open()
        for track in self._manifest["features"]:
            if track["id"] == track_id:
                return track
        raise MflError("unknown track id")

    def track_id(self, kind, *, grid=None):
        """Resolve a measurement kind on this recording's native grid; disambiguate raw grids."""
        self._require_open()
        if grid is not None and not isinstance(grid, Grid):
            raise MflError("grid must be a Grid")
        matches = [t["id"] for t in self._manifest["features"] if t["kind"] == kind and
                   (grid is None or (t["grid"]["window_frames"], t["grid"]["hop_frames"]) ==
                    (grid.window_frames, grid.hop_frames))]
        if not matches:
            raise MflError(f"no matching measurement: {kind!r}")
        if len(matches) > 1:
            raise MflError(f"multiple grids for {kind!r}; specify a Grid or an exact track id")
        return matches[0]

    def iter_rows(self, track_id):
        """Yield channel tuples in row order while the reader is open."""
        yield from self._rows(self._track_by_id(track_id))

    def iter_windows(self, track_id):
        """Yield (start_frame, available_frame, channel_values) on this track.

        Support is [start_frame, available_frame) for complete Phase 1 windows.
        Each iterator advances independently. No value is held or interpolated.
        """
        track = self._track_by_id(track_id)
        hop = track["grid"]["hop_frames"]
        for index, row in enumerate(self._rows(track)):
            start = track["grid"]["first_start_frame"] + index * hop
            yield start, start + track["required_source_offset_frames"], row

    def read_map(self, role):
        """Read a named musical map from an enriched experiment input."""
        from .enriched import read_map
        self._require_open()
        return read_map(self, role)

    def inspect(self):
        self._require_open()
        tracks = []
        length = self._manifest["source"]["frame_count"]
        for track in self.manifest["features"]:
            grid = track["grid"]
            count = grid["count"]
            end = grid["first_start_frame"] + (count - 1) * grid["hop_frames"] + grid["window_frames"] if count else 0
            tracks.append({**track, "covered_end_frame": end,
                           "uncovered_tail_frames": length - end,
                           "status": "complete_windows" if count else "insufficient_support"})
        return {**self.manifest, "features": tracks,
                "manifest_sha256": self.manifest_sha256}

    def verify_source(self, source):
        from .pcm import WavReader
        self._require_open()
        with WavReader(source, allow_float=self._manifest["source"]["encoding"] == "IEEE_FLOAT32LE") as audio:
            expected = self._manifest["source"]
            if audio.info != {key: value for key, value in expected.items() if key != "sha256"}:
                raise MflError("source metadata mismatch")
            if audio.hash_source() != expected["sha256"]:
                raise MflError("source SHA-256 mismatch")

    @property
    def manifest(self):
        """A copy: caller annotations cannot change validated reader state."""
        return copy.deepcopy(self._manifest)

    def _require_open(self):
        if self._root_fd is None:
            raise MflError("timeline reader is closed")

    def close(self):
        for stream in self._streams.values():
            stream.close()
        self._streams.clear()
        for attribute in ("_maps_fd", "_feature_fd", "_root_fd"):
            descriptor = getattr(self, attribute)
            if descriptor is not None:
                os.close(descriptor)
                setattr(self, attribute, None)

    def __enter__(self):
        self._require_open()
        return self

    def __exit__(self, *args):
        self.close()
