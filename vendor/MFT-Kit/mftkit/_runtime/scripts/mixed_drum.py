"""Early-passage calibration of a drum-lane detector for mixed sampler renders."""
import argparse
import hashlib
import json
import math
import os

from scripts.dmperc_percussion import read_map, signature
from scripts.megalo_benchmark import ridge
from scripts.megalo_reference import require
from scripts.mixed_sampler import GRID, ROOT, WORKS, match_events
from scripts.panel_audio import inputs, paths, sha
from scripts.score_transfer import annotations, put
from src.policy import PROJECT_ROOT
from src.timeline import TimelineReader, _file, _new_output, canonical_json

PLAN = PROJECT_ROOT/"MIXED_DRUM_CHECK.md"


def measure(calls, refs, tol):
    tp = len(match_events(calls, refs, tol))
    n, p = len(refs), len(calls)
    return {"matched": tp, "extra": p-tp, "missed": n-tp, "recall": tp/n if n else None,
            "precision": tp/p if p else None, "f1": 2*tp/(p+n) if n else None}


def setup(slug):
    name = WORKS[slug]
    source, pkg = paths(name)
    notes, info = annotations(name)
    fit = json.loads((ROOT/slug/"fit.json").read_bytes())
    with TimelineReader.for_experiment(pkg) as reader:
        reader.verify_source(source)
        m, data, h = read_map(ROOT/slug/"percussion", reader)
    require(m["source"]["sha256"] == inputs()[name]["wav"], "wrong render")
    rate = m["source"]["sample_rate_hz"]
    drums = set(info["drum_tracks"])
    times = sorted({round(a*rate) for a, _, tr, _, _, _ in notes if tr in drums})
    limits = fit["split_end_frames"]
    ranges = [(a+rate, b-round(.2*rate)) for a,b in zip([0]+limits[:-1], limits)]
    return m, data, h, times, ranges, drums


def observations(data, m):
    width, hop = m["texture_grid"]
    rate = m["source"]["sample_rate_hz"]
    length = m["source"]["frame_count"]
    obs = []
    for t, peak_release in data["flux"]:
        end = max(peak_release, t+round(.07*rate), ((t+hop-1)//hop)*hop+width)
        vector = signature(data, m, t) if end <= length else None
        if vector is not None:
            obs.append((t, end, [1., *vector]))
    return obs


def weighted_ridge(observed, positives):
    n = len(observed)
    n_pos = len(positives)
    weights = [math.sqrt(n/(2*(n_pos if t in positives else n-n_pos))) for t, _, _ in observed]
    x = [[w*v for v in row] for w, (_, _, row) in zip(weights, observed, strict=True)]
    y = [w if t in positives else 0. for w, (t, _, _) in zip(weights, observed, strict=True)]
    coef, = ridge(list(zip(*x)), [y])
    return coef


def within(items, bounds):
    return [t for t in items if bounds[0] <= t < bounds[1]]


def fit(slug, *, verify=False):
    m, data, ph, times, ranges, drums = setup(slug)
    rate = m["source"]["sample_rate_hz"]
    tol = round(.03*rate)
    model = {"schema": "mfl-drum-lane-calibration/0.1.0", "plan_sha256": sha(PLAN),
             "source_sha256": m["source"]["sha256"], "parent_sha256": m["parent_manifest_sha256"],
             "percussion_manifest_sha256": ph, "track_ids": sorted(drums), "ranges_frames": ranges}
    if not drums:
        model["status"] = "no explicit drum lane"
    else:
        obs = observations(data, m)
        train = [row for row in obs if ranges[0][0] <= row[0] < ranges[0][1]]
        # Match all candidates first. A missing signature cannot transfer its label to a neighbor.
        fit_calls = within([t for t, _ in data["flux"]], ranges[0])
        paired = set(match_events(fit_calls, within(times, ranges[0]), tol).values())
        positives = {t for t, _, _ in train if t in paired}
        dev_ref = within(times, ranges[1])
        model.update(fit_positives=len(positives), fit_negatives=len(train)-len(positives), dev_refs=len(dev_ref))
        if min(len(positives), len(train)-len(positives)) < 8 or not dev_ref:
            model["status"] = "insufficient labelled fit or validation coverage"
        else:
            coef = weighted_ridge(train, positives)
            dev = [(t, math.sumprod(row, coef)) for t, _, row in obs if ranges[1][0] <= t < ranges[1][1]]
            curve = [measure([t for t, v in dev if v >= cut], dev_ref, tol)["f1"] for cut in GRID]
            model.update(status="fitted", coefficients=coef, validation_f1=curve,
                         threshold=GRID[max(range(len(GRID)), key=curve.__getitem__)])
    if verify:
        require(canonical_json(model) == canonical_json(json.loads((ROOT/slug/"drum_fit.json").read_bytes())),
                "refitted drum coefficients differ")
    else:
        put(ROOT/slug/"drum_fit.json", model)
        print(slug, model["status"], flush=True)


def assess(slug, verify):
    m, data, ph, times, ranges, drums = setup(slug)
    path = ROOT/slug/"drum_fit.json"
    model = json.loads(path.read_bytes())
    require(model["plan_sha256"] == sha(PLAN) and model["percussion_manifest_sha256"] == ph and
            model["source_sha256"] == m["source"]["sha256"] and model["track_ids"] == sorted(drums) and
            model["ranges_frames"] == [list(r) for r in ranges], "drum fit identity")
    rate = m["source"]["sample_rate_hz"]
    lo, end = ranges[-1]
    tol = round(.03*rate)
    refs = within(times, (lo,end))
    out = {"calibration": model, "test_drum_times": len(refs)}
    if model["status"] != "fitted":
        return out
    events = [[t, available] for t, available, row in observations(data, m)
              if math.sumprod(row, model["coefficients"]) >= model["threshold"]]
    payload = canonical_json({"events": events})
    manifest = {"schema": "mfl-drum-lane-events/0.1.0", "source": m["source"], "rows": len(events),
                "track_ids": model["track_ids"], "model_sha256": sha(path),
                "parent_manifest_sha256": m["parent_manifest_sha256"], "percussion_manifest_sha256": ph,
                "payload_sha256": hashlib.sha256(payload).hexdigest()}
    folder = ROOT/slug/"drum_candidates"
    members = (("music.json", payload), ("manifest.json", canonical_json(manifest)))
    if not verify:
        fd = _new_output(folder)
        try:
            for name, raw in members:
                with _file(name, fd, write=True) as handle:
                    handle.write(raw)
        finally:
            os.close(fd)
    for name, raw in members:
        require((folder/name).read_bytes() == raw, "drum candidate readback mismatch")
    all_flux = within([t for t, _ in data["flux"]], (lo,end))
    selected = within([t for t, _ in events], (lo,end))
    shift = sorted(lo+(t-lo+round(.12*rate))%(end-lo) for t in selected)
    return {**out, "full_map": manifest, "selected": measure(selected, refs, tol),
            "all_flux": measure(all_flux, refs, tol), "shifted": measure(shift, refs, tol)}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("stage", choices=("fit","grade","verify"))
    stage = parser.parse_args().stage
    if stage == "fit":
        for slug in WORKS:
            fit(slug)
    else:
        if stage == "verify":
            for slug in WORKS:
                fit(slug, verify=True)
        result = {slug: assess(slug, stage == "verify") for slug in WORKS}
        if stage == "verify":
            require(result == json.loads((ROOT/"drum_report.json").read_bytes()), "drum receipt differs")
        else:
            put(ROOT/"drum_report.json", result)
        print("Checked drum results for", ", ".join(result))
