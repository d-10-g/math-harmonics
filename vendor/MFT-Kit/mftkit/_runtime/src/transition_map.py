"""Short harmonic comparisons and frame-addressed acoustic transition events."""

from collections import deque
import hashlib
import math
import os

from .enriched import MAX_MAP
from .multiscale import PITCH_CLASSES
from .percussion_map import FLOORS, LOOK, REFRACTORY
from .policy import (MAX_ENRICHED_SECONDS, MAX_MANIFEST_BYTES, MAX_SAMPLE_RATE,
                     MIN_SAMPLE_RATE, MflError, integer)
from .timeline import (COMBINED_SCHEMA, FLOAT_COMBINED_SCHEMA, SUPPORTED_PRODUCERS,
                       TimelineReader, _check_members, _directory, _file, _hash, _keys,
                       _new_output, _parse_manifest, _provenance, canonical_json)


SCHEMA = "mfl-transition-map/0.1.0"
COLUMNS = ("raw_tv", "best_rotation_tv", "shift_semitones", "rotation_margin", "pitch_support")
EVENT_UNITS = {
    "attack_flux": "log_spectral_flux",
    "attack_rise": "log_level_rise",
    "harmonic_shift": "chroma_total_variation",
    "quiet_enter": "linear_full_scale_rms",
    "quiet_exit": "linear_full_scale_rms",
}
PARAMETERS = {
    "chroma_rows_per_half": 5,
    "min_pitch_support": 0.001,
    "min_peak_class_share": 0.15,
    "max_rotation_tv": 0.20,
    "min_rotation_margin": 0.04,
    "harmonic_event_min_tv": 0.45,
    "harmonic_event_refractory_hops": 5,
    "quiet_enter_rms": 0.002,
    "quiet_exit_rms": 0.004,
    "quiet_confirm_buckets": 20,
    "round_decimals": 9,
}
NUMERICAL_BACKEND = "python-chroma-tv+rhythm-buckets-v1"
_HALF = PARAMETERS["chroma_rows_per_half"]
_DECIMALS = PARAMETERS["round_decimals"]
_ATTACK_COLUMNS = {"flux": 5, "rise": 6}


def compare_halves(before, after):
    """Compare two blocks of channel-pooled chroma rows."""
    a, b = (tuple(math.fsum(values) for values in zip(*block, strict=True))
            for block in (before, after))
    total_a, total_b = math.fsum(a), math.fsum(b)
    support = round(min(total_a, total_b) / (_HALF * len(PITCH_CLASSES)), _DECIMALS)
    if support < PARAMETERS["min_pitch_support"]:
        return [None, None, None, None, support]
    a, b = tuple(v / total_a for v in a), tuple(v / total_b for v in b)
    if min(max(a), max(b)) < PARAMETERS["min_peak_class_share"]:
        return [None, None, None, None, support]
    distances = [
        round(0.5 * math.fsum(abs(b[pitch] - a[(pitch - shift) % len(a)])
                              for pitch in range(len(a))), _DECIMALS)
        for shift in range(len(a))
    ]
    best, runner_up = sorted(range(len(a)), key=distances.__getitem__)[:2]
    best_distance = distances[best]
    margin = round(distances[runner_up] - best_distance, _DECIMALS)
    shift = None
    if best_distance <= PARAMETERS["max_rotation_tv"] and margin >= PARAMETERS["min_rotation_margin"]:
        shift = best if best <= 6 else best - 12
    return [distances[0], best_distance, shift, margin, support]


def _motion(reader):
    chroma_tracks = (reader.iter_rows(reader.track_id("chroma_" + pitch)) for pitch in PITCH_CLASSES)
    history = deque(maxlen=2 * _HALF)
    for rows in zip(*chroma_tracks, strict=True):
        history.append(tuple(math.hypot(*values) / math.sqrt(len(values)) for values in rows))
        if len(history) == history.maxlen:
            block = tuple(history)
            yield compare_halves(block[:_HALF], block[_HALF:])


def _event(kind, estimated, available, strength):
    return {"type": kind, "estimated_frame": estimated, "available_frame": available, "strength": strength}


def _event_order(event):
    return event["available_frame"], event["estimated_frame"], event["type"]


def harmonic_events(motion, hop):
    minimum = PARAMETERS["harmonic_event_min_tv"]
    refractory = PARAMETERS["harmonic_event_refractory_hops"]
    last_index = -refractory
    for i, (row, next_row) in enumerate(zip(motion, motion[1:])):
        value, following = row[0], next_row[0]
        previous = motion[i - 1][0] if i else None
        if (i - last_index >= refractory and value is not None and value >= minimum
                and (previous is None or value > previous)
                and following is not None and value >= following
                and max(previous if previous is not None else 0, following) >= minimum):
            yield _event("harmonic_shift", (i + _HALF) * hop, (i + 1 + 2 * _HALF) * hop, value)
            last_index = i


def quiet_events(levels, hop):
    """Establish an initial state, then report only confirmed quiet transitions."""
    state = pending_state = None
    pending_start = pending_count = 0
    first_level = 0.0
    for i, (level,) in enumerate(levels):
        if level <= PARAMETERS["quiet_enter_rms"]:
            candidate = "quiet_enter"
        elif level >= PARAMETERS["quiet_exit_rms"]:
            candidate = "quiet_exit"
        else:
            candidate = None
        if candidate is None or candidate == state:
            pending_state, pending_count = None, 0
            continue
        if candidate != pending_state:
            pending_state, pending_count = candidate, 0
            pending_start, first_level = i, level
        pending_count += 1
        if pending_count == PARAMETERS["quiet_confirm_buckets"]:
            if state is not None:
                yield _event(candidate, pending_start * hop, (i + 1) * hop, first_level)
            state = candidate


def _attack_grid(rate):
    # Same native geometry as the percussion companion's 20 ms short spectrum.
    minimum = (20 * rate + 999) // 1000
    return 1 << (minimum - 1).bit_length(), (rate + 50) // 100


def _read_member(directory, name, limit):
    with _file(name, directory) as stream:
        raw = stream.read(limit + 1)
    if len(raw) > limit:
        raise MflError("percussion companion exceeds member size budget")
    return raw


def _percussion_events(companion, source, parent):
    directory = _directory(companion)
    try:
        _check_members(directory, {"manifest.json", "music.json"})
        desc = _parse_manifest(_read_member(directory, "manifest.json", MAX_MANIFEST_BYTES))
        if (type(desc) is not dict or desc.get("schema") != "mfl-percussion-map/0.1.0"
                or desc.get("source") != source or desc.get("parent_manifest_sha256") != parent):
            raise MflError("percussion companion does not match transition source and parent")
        raw = _read_member(directory, "music.json", MAX_MAP)
    finally:
        os.close(directory)
    digest = hashlib.sha256(raw).hexdigest()
    if digest != desc.get("payload_sha256"):
        raise MflError("percussion companion digest mismatch")
    data = _parse_manifest(raw)
    _keys(data, "short texture flux rise", "percussion payload")
    rate, length = source["sample_rate_hz"], source["frame_count"]
    width, hop = _attack_grid(rate)
    if desc.get("short_grid") != [width, hop]:
        raise MflError("percussion short clock differs from the source")
    count = max(0, 1 + (length - width) // hop)
    if type(data["short"]) is not list or len(data["short"]) != count:
        raise MflError("invalid percussion short rows")
    events = []
    for kind, column in _ATTACK_COLUMNS.items():
        if type(data[kind]) is not list:
            raise MflError("invalid percussion attack list")
        for mark in data[kind]:
            if type(mark) is not list or len(mark) != 2:
                raise MflError("invalid percussion attack row")
            estimated, available = mark
            integer(estimated, "percussion estimate frame", 0, length)
            integer(available, "percussion availability frame", estimated, length)
            index = _validate_attack_clock(estimated, available, width, hop)
            row = data["short"][index]
            if type(row) is not list or len(row) != 7:
                raise MflError("invalid percussion short row")
            events.append(_event("attack_" + kind, estimated, available, row[column]))
    return digest, events


def _validate_attack_clock(estimated, available, width, hop):
    index, remainder = divmod(estimated - width // 2, hop)
    if remainder or index < LOOK or available != (index + LOOK) * hop + width:
        raise MflError("invalid transition attack clock")
    return index


def validate_descriptor(desc):
    _keys(desc, "schema source parent_manifest_sha256 analysis grid columns parameters payload_sha256 "
          "rows event_count event_units percussion_payload_sha256", "transition map descriptor")
    if desc["schema"] != SCHEMA or desc["columns"] != list(COLUMNS) or desc["event_units"] != EVENT_UNITS:
        raise MflError("invalid transition map schema, columns or event units")
    _keys(desc["parameters"], " ".join(PARAMETERS), "transition parameters")
    if any(type(desc["parameters"][key]) is not type(value) or desc["parameters"][key] != value
           for key, value in PARAMETERS.items()):
        raise MflError("invalid transition map parameters")
    for key in ("parent_manifest_sha256", "payload_sha256", "percussion_payload_sha256"):
        _hash(desc[key], "transition " + key)
    source = desc["source"]
    _keys(source, "sha256 sample_rate_hz frame_count channels encoding", "transition source")
    _hash(source["sha256"], "transition source")
    integer(source["channels"], "transition channels", 1, 2)
    if source["encoding"] not in ("PCM_S16LE", "PCM_S24LE", "IEEE_FLOAT32LE"):
        raise MflError("invalid transition source encoding")
    rate = integer(source["sample_rate_hz"], "transition sample rate", MIN_SAMPLE_RATE, MAX_SAMPLE_RATE)
    length = integer(source["frame_count"], "transition source frames", 0, rate * MAX_ENRICHED_SECONDS)
    hop = (rate + 2) // 5
    grid = desc["grid"]
    if type(grid) is not list or grid != [2 * _HALF * hop, hop] or any(type(v) is not int for v in grid):
        raise MflError("invalid transition map grid")
    rows = max(0, 1 + (length - grid[0]) // hop)
    integer(desc["rows"], "transition motion rows", rows, rows)
    short_hop = (rate + 50) // 100
    integer(desc["event_count"], "transition event count", 0, rows + 3 * (length // short_hop))
    analysis = desc["analysis"]
    _keys(analysis, "software software_version code_sha256 python_implementation python_version platform "
          "machine numerical_backend", "transition analysis")
    _hash(analysis["code_sha256"], "transition code")
    if (analysis["software"] != "mfl" or analysis["software_version"] not in SUPPORTED_PRODUCERS
            or analysis["numerical_backend"] != NUMERICAL_BACKEND
            or any(type(analysis[key]) is not str or not 1 <= len(analysis[key]) <= 128
                   for key in ("python_implementation", "python_version", "platform", "machine"))):
        raise MflError("invalid transition analysis provenance")


def _number(value, low, high):
    return type(value) in (int, float) and low <= value <= high


def validate_payload(desc, data):
    _keys(data, "motion events", "transition payload")
    motion, events = data["motion"], data["events"]
    if (type(motion) is not list or len(motion) != desc["rows"]
            or type(events) is not list or len(events) != desc["event_count"]):
        raise MflError("transition payload counts do not match descriptor")
    for row in motion:
        if type(row) is not list or len(row) != len(COLUMNS):
            raise MflError("invalid transition motion row")
        raw, best, shift, margin, support = row
        if not _number(support, 0, 1):
            raise MflError("invalid transition pitch support")
        if raw is None and best is None and shift is None and margin is None:
            continue
        if (support < PARAMETERS["min_pitch_support"] or not _number(raw, 0, 1)
                or not _number(best, 0, raw) or not _number(margin, 0, 1)
                or round(best + margin, _DECIMALS) > 1):
            raise MflError("invalid transition distance or rotation margin")
        has_shift = best <= PARAMETERS["max_rotation_tv"] and margin >= PARAMETERS["min_rotation_margin"]
        if has_shift != (shift is not None):
            raise MflError("inconsistent transition shift evidence")
        if has_shift:
            integer(shift, "transition shift semitones", -5, 6)
            if (shift == 0) != (raw == best):
                raise MflError("transition shift contradicts zero-rotation distance")

    rate, length = (desc["source"][key] for key in ("sample_rate_hz", "frame_count"))
    width, attack_hop = _attack_grid(rate)
    motion_hop = desc["grid"][1]
    quiet_span = PARAMETERS["quiet_confirm_buckets"] * attack_hop
    last_order = None
    last_attacks = {}
    last_quiet = None
    harmonic = []
    for event in events:
        _keys(event, "type estimated_frame available_frame strength", "transition event")
        kind = event["type"]
        if type(kind) is not str or kind not in EVENT_UNITS:
            raise MflError("invalid transition event type")
        estimated = integer(event["estimated_frame"], "transition estimate frame", 0, length)
        available = integer(event["available_frame"], "transition availability frame", estimated + 1, length)
        strength = event["strength"]
        order = _event_order(event)
        if last_order is not None and order <= last_order:
            raise MflError("transition events are not strictly ordered")
        last_order = order
        if kind.startswith("attack_"):
            index = _validate_attack_clock(estimated, available, width, attack_hop)
            minimum = FLOORS[kind[7:]]
            if (not _number(strength, minimum, 16) or strength == minimum
                    or index - last_attacks.get(kind, -REFRACTORY) < REFRACTORY):
                raise MflError("invalid transition attack strength or spacing")
            last_attacks[kind] = index
        elif kind == "harmonic_shift":
            harmonic.append(event)
        else:
            bounds = (0, PARAMETERS["quiet_enter_rms"]) if kind == "quiet_enter" else (
                PARAMETERS["quiet_exit_rms"], 1)
            if (not _number(strength, *bounds) or estimated < quiet_span or estimated % attack_hop
                    or available != estimated + quiet_span
                    or (last_quiet and (kind == last_quiet[0] or estimated < last_quiet[1]))):
                raise MflError("invalid transition quiet strength or clock")
            last_quiet = kind, available
    # Check type separately because equality would otherwise accept booleans as numbers.
    if any(not _number(event["strength"], PARAMETERS["harmonic_event_min_tv"], 1) for event in harmonic):
        raise MflError("invalid transition harmonic strength")
    if harmonic != list(harmonic_events(motion, motion_hop)):
        raise MflError("transition harmonic events do not match motion")


def extract(package, percussion_companion, output):
    """Write a new transition companion from a validated combined timeline."""
    with TimelineReader.for_experiment(package) as reader:
        manifest = reader.manifest
        if manifest["schema_version"] not in (COMBINED_SCHEMA, FLOAT_COMBINED_SCHEMA):
            raise MflError("transition map requires a combined MFT")
        source = manifest["source"]
        rate, length = source["sample_rate_hz"], source["frame_count"]
        if length > rate * MAX_ENRICHED_SECONDS:
            raise MflError(f"transition map supports at most {MAX_ENRICHED_SECONDS} seconds")
        pitch_hop, quiet_hop = (rate + 2) // 5, (rate + 50) // 100
        parent = reader.manifest_sha256
        percussion_sha, events = _percussion_events(percussion_companion, source, parent)
        motion = list(_motion(reader))
        events.extend(harmonic_events(motion, pitch_hop))
        events.extend(quiet_events(reader.iter_rows(reader.track_id("rhythm_level")), quiet_hop))
        events.sort(key=_event_order)

    data = {"motion": motion, "events": events}
    payload = canonical_json(data)
    if len(payload) > MAX_MAP:
        raise MflError("transition map exceeds 32 MiB")
    analysis = _provenance()
    analysis["numerical_backend"] = NUMERICAL_BACKEND
    desc = {
        "schema": SCHEMA, "source": source, "parent_manifest_sha256": parent, "analysis": analysis,
        "grid": [2 * _HALF * pitch_hop, pitch_hop], "columns": list(COLUMNS), "parameters": PARAMETERS,
        "payload_sha256": hashlib.sha256(payload).hexdigest(), "percussion_payload_sha256": percussion_sha,
        "rows": len(motion), "event_count": len(events), "event_units": EVENT_UNITS,
    }
    validate_descriptor(desc)
    validate_payload(desc, data)
    directory = _new_output(output)
    try:
        with _file("music.json", directory, write=True) as handle:
            handle.write(payload)
        with _file("manifest.json", directory, write=True) as handle:
            handle.write(canonical_json(desc))
    finally:
        os.close(directory)
    return desc
