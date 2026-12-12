"""MFT 0.6 envelope for a combined timeline and its source-bound JSON maps."""
import hashlib
import os

from . import policy
from .policy import MflError
from .timeline import (COMBINED_SCHEMA, FLOAT_COMBINED_SCHEMA, _directory, _file,
                       _hash, _keys, _parse_manifest, _validate_manifest, canonical_json)

SCHEMAS = {
    "percussion": {"mfl-percussion-map/0.1.0"},
    "music": {"mfl-musical-map/0.1.0"},
    "notes": {"mfl-calibrated-note-map/0.1.0", "mfl-sampler-map/0.1.0", "mfl-duet-map/0.1.0"},
    "lanes": {"mfl-sampler-map/0.1.0"},
    "drums": {"mfl-drum-lane-events/0.1.0"},
    "score": {"mfl-track-score-reference/0.2.0"},
    "acoustics": {"mfl-acoustic-signal-map/0.1.0", "mfl-acoustic-signal-map/0.2.0"},
    "performance": {"mfl-performance-map/0.1.0"},
    "transitions": {"mfl-transition-map/0.1.0"},
}
MAX_MAP = 32 << 20


def validate_manifest(m):
    _keys(m, "schema_version source analysis features combined_manifest_sha256 maps", "enriched manifest")
    if type(m["source"]) is not dict:
        raise MflError("invalid enriched source")
    base = {k: m[k] for k in ("source", "analysis", "features")}
    base["schema_version"] = FLOAT_COMBINED_SCHEMA if m["source"].get("encoding") == "IEEE_FLOAT32LE" else COMBINED_SCHEMA
    from .timeline import PERFORMANCE_SCHEMA
    from .performance import KINDS, validate_tracks
    extended = m["schema_version"] == PERFORMANCE_SCHEMA
    if extended:
        if type(m["features"]) is not list or len(m["features"]) < len(KINDS):
            raise MflError("missing performance tracks")
        base["features"] = m["features"][:-len(KINDS)]
    _validate_manifest(base)
    parent = hashlib.sha256(canonical_json(base)).hexdigest()
    if m["combined_manifest_sha256"] != parent:
        raise MflError("combined feature manifest identity mismatch")
    maps = m["maps"]
    if type(maps) is not dict or "percussion" not in maps or not set(maps) <= SCHEMAS.keys():
        raise MflError("invalid enriched map roles")
    if ("performance" in maps) != extended:
        raise MflError("performance map and schema disagree")
    for role, desc in maps.items():
        if (type(desc) is not dict or type(desc.get("schema")) is not str or desc["schema"] not in SCHEMAS[role]
                or desc.get("source") != base["source"] or desc.get("parent_manifest_sha256") != parent):
            raise MflError("map schema, source or combined parent differs")
        _hash(desc.get("payload_sha256"), "map payload")
        if role == "performance":
            percussion = maps["percussion"]
            validate_tracks(base["source"], parent, m["features"][-len(KINDS):], desc,
                            percussion.get("payload_sha256") if type(percussion) is dict else None)
        if role == "acoustics":
            from .acoustic_map import validate_descriptor
            validate_descriptor(desc)
        elif role == "transitions":
            from .transition_map import validate_descriptor
            validate_descriptor(desc)
            percussion = maps["percussion"]
            if type(percussion) is not dict or desc["percussion_payload_sha256"] != percussion.get("payload_sha256"):
                raise MflError("transition map percussion source differs")


def check_maps(reader):
    maps = reader._manifest["maps"]
    reader._maps_fd = _directory("maps", dir_fd=reader._root_fd)
    reader._members(reader._maps_fd, {role+".json" for role in maps})
    total = sum(t["shape"][0]*t["shape"][1]*8 for t in reader._manifest["features"])
    for role, desc in maps.items():
        with _file(role+".json", reader._maps_fd) as f:
            n = os.fstat(f.fileno()).st_size
            total += n
            if n > MAX_MAP or total > policy.MAX_PAYLOAD_BYTES:
                raise MflError("enriched payload budget exceeded")
            if hashlib.file_digest(f, "sha256").hexdigest() != desc["payload_sha256"]:
                raise MflError("map payload SHA-256 mismatch")
        if role == "performance":
            read_map(reader,role)


def read_map(reader, role):
    if role not in reader._manifest.get("maps", {}):
        raise MflError("unknown map role")
    with _file(role+".json", reader._maps_fd) as f:
        raw = f.read(MAX_MAP+1)
    if len(raw) > MAX_MAP or hashlib.sha256(raw).hexdigest() != reader._manifest["maps"][role]["payload_sha256"]:
        raise MflError("map payload changed")
    payload = _parse_manifest(raw)
    if role == "performance":
        from .performance import validate_payload
        validate_payload(reader._manifest["maps"][role], payload)
    elif role == "acoustics":
        from .acoustic_map import validate_windows
        validate_windows(reader._manifest["maps"][role], payload)
    elif role == "transitions":
        from .transition_map import validate_payload
        validate_payload(reader._manifest["maps"][role], payload)
    return payload
