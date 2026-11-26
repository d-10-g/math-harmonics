"""WAV-only application of a render calibration for pitched keys and score lanes."""
from collections import deque
import hashlib
import math
import os
import re

from .note_map import HI, LO, OFFSETS, _read_calibration, geometry, spectra
from .pcm import WavReader
from .policy import MflError
from .timeline import TimelineReader, _file, _new_output, _provenance, canonical_json

CHANGES = (0, 12, 19, 24)
MODEL_SCHEMA = "mfl-sampler-calibration/0.1.0"


def features(now, past, key, history):
    values = [1.] + [now[key+d] for d in OFFSETS]
    if history:
        values.extend(now[key+d]-past[key+d] for d in CHANGES)
    return values


def validate(model):
    def need(ok):
        if not ok:
            raise MflError("invalid sampler calibration")
    fields = {"schema", "source_sha256", "general_model_sha256", "track_names", "history",
              "threshold", "fallback_threshold", "keys"}
    need(type(model) is dict and set(model) == fields and model["schema"] == MODEL_SCHEMA)
    for field in ("source_sha256", "general_model_sha256"):
        need(type(model[field]) is str and re.fullmatch(r"[a-f0-9]{64}", model[field]))
    need(type(model["history"]) is bool)
    for t in ("threshold", "fallback_threshold"):
        need(type(model[t]) in (int, float) and .01 <= model[t] <= 1)
    names = model["track_names"]
    need(type(names) is list and 1 <= len(names) <= 256 and
         all(type(name) is str and len(name) <= 256 for name in names))
    need(type(model["keys"]) is dict and set(model["keys"]) == {str(k) for k in range(LO, HI+1)})
    for row in model["keys"].values():
        need(type(row) is dict and set(row) == {"local", "any", "lanes"} and type(row["local"]) is bool)
        lanes = row["lanes"]
        need(type(lanes) is dict and (row["local"] or not lanes) and
             all(k in {str(i) for i in range(len(names))} for k in lanes))
        size = 1 + len(OFFSETS) + (len(CHANGES) if row["local"] and model["history"] else 0)
        for coef in [row["any"], *lanes.values()]:
            need(type(coef) is list and len(coef) == size and
                 all(type(c) in (float, int) and math.isfinite(c) and abs(c) < 1000 for c in coef))


def read_calibration(path):
    return _read_calibration(path, validate)


def predict(now, past, model):
    if max(now) < math.log(2):
        return []
    hits = []
    for label, row in model["keys"].items():
        k = int(label)
        x = features(now, past, k, row["local"] and model["history"])
        threshold = model["threshold"] if row["local"] else model["fallback_threshold"]
        if math.sumprod(row["any"], x) < threshold:
            continue
        choice = min(row["lanes"], key=lambda lane: (-math.sumprod(row["lanes"][lane], x), int(lane)),
                     default=None)
        hits.append([k, int(choice) if choice is not None else None])
    return sorted(hits)


def extract(package, source, model_path, output):
    model, model_hash = read_calibration(model_path)
    with TimelineReader.for_experiment(package) as reader, WavReader(source, allow_float=True) as wav:
        reader.verify_source(source)
        meta = reader.manifest["source"]
        if meta["sha256"] != model["source_sha256"]:
            raise MflError("sampler score lanes belong to another render")
        width, hop, first = geometry(meta["sample_rate_hz"])
        history = deque(maxlen=2)
        rows = []
        for start, now in spectra(wav):
            if len(history) == 2:
                rows.append([start, start+width, predict(now, history[0], model)])
            history.append(now)
        if {**wav.info, "sha256": wav.sha256} != meta:
            raise MflError("sampler-map WAV identity changed")
        payload = canonical_json({"windows": rows})
        if len(payload) > 32 << 20:
            raise MflError("sampler map exceeds 32 MiB")
        provenance = _provenance()
        provenance["numerical_backend"] = "python-complex-radix2+linear-score-v1"
        manifest = {"schema": "mfl-sampler-map/0.1.0", "analysis": provenance, "source": meta,
                    "parent_manifest_sha256": reader.manifest_sha256, "model_sha256": model_hash,
                    "payload_sha256": hashlib.sha256(payload).hexdigest(), "window_frames": width,
                    "hop_frames": hop, "first_window_start": first+2*hop, "rows": len(rows),
                    "history_hops": 2 if model["history"] else 0, "track_names": model["track_names"]}
        reader.verify_source(source)
    fd = _new_output(output)
    try:
        for member, raw in (("music.json", payload), ("manifest.json", canonical_json(manifest))):
            with _file(member, fd, write=True) as f:
                f.write(raw)
    finally:
        os.close(fd)
    return manifest
