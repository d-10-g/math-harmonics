"""Offline, read-only grading of a score-free dmperc percussion map."""
import argparse
from bisect import bisect_left
from collections import defaultdict
import hashlib
import json
import math
import os
from statistics import median

from scripts.megalo_reference import require
from scripts.panel_audio import AUDIO, inputs, paths, sha
from scripts.score_transfer import annotations
from src.policy import PROJECT_ROOT
from src.timeline import TimelineReader, _check_members, _directory, _file, canonical_json

ROOT = PROJECT_ROOT / "timelines" / "dmperc_percussion_20261118"
PARENT_SHA = "a6cfd1673335a298173109160b7c21bf69314ed8f352cd1edd11bfd8bfdfbfc9"


def read_map(path, parent):
    directory = _directory(path)
    try:
        _check_members(directory, ("manifest.json", "music.json"))
        with _file("manifest.json", directory) as f:
            raw = f.read((1 << 20) + 1)
        require(len(raw) <= 1 << 20, "oversized manifest")
        m = json.loads(raw)
        require(m["schema"] == "mfl-percussion-map/0.1.0" and
                m["source"] == parent.manifest["source"] and
                m["parent_manifest_sha256"] == parent.manifest_sha256, "map identity")
        with _file("music.json", directory) as f:
            payload = f.read((16 << 20) + 1)
        require(len(payload) <= 16 << 20 and
                hashlib.sha256(payload).hexdigest() == m["payload_sha256"], "map payload identity")
    finally:
        os.close(directory)
    data = json.loads(payload)
    require({k: len(v) for k, v in data.items()} == m["counts"], "row counts")
    return m, data, hashlib.sha256(raw).hexdigest()


def matches(predictions, references, tol):
    """Nearest unused prediction per reference, for disjoint reference tolerance windows."""
    require(all(b-a > 2*tol for a, b in zip(references, references[1:])), "ambiguous trigger groups")
    matched = {}
    for ref in references:
        a, b = bisect_left(predictions, ref-tol), bisect_left(predictions, ref+tol+1)
        if a < b:
            matched[ref] = min(predictions[a:b], key=lambda p: abs(p-ref))
    return matched


def percentile90(values):
    return sorted(values)[math.ceil(.9 * len(values))-1]


def score(predictions, groups, rate, tol):
    refs = sorted(groups)
    pairs = matches(predictions, refs, tol)
    errors = [1000*(p-r)/rate for r, p in pairs.items()]
    absolute = list(map(abs, errors))
    tp, nr, np = len(pairs), len(refs), len(predictions)
    strata = {}
    for label, single in (("single", True), ("layered", False)):
        subset = [r for r in refs if (len(groups[r]) == 1) == single]
        strata[label] = [sum(r in pairs for r in subset), len(subset)]
    return {"matched": tp, "missed": nr-tp, "extra": np-tp, "precision": round(tp/np, 5) if np else 0.,
            "recall": round(tp/nr, 5) if nr else 0., "f1": round(2*tp/(nr+np), 5) if nr+np else 0.,
            "matched_over_total": strata,
            "median_signed_ms": round(median(errors), 3) if errors else None,
            "median_abs_ms": round(median(absolute), 3) if errors else None,
            "p90_abs_ms": round(percentile90(absolute), 3) if errors else None}


def evaluate(data, groups, bounds, rate, period, origin):
    start, end = bounds
    refs = {r: keys for r, keys in groups.items() if start <= r < end}
    flux, rise = ([t for t, _ in data[k] if start <= t < end] for k in ("flux", "rise"))
    grid = [round((origin+i*period)*rate) for i in range(math.ceil((end/rate-origin)/period)+1)]
    grid = [r for r in grid if start <= r < end]
    shift = round(.12 * rate)
    shifted = sorted(start + (t-start+shift) % (end-start) for t in flux)
    out = {"range_frames": [start, end], "references": len(refs)}
    for label, predictions in (("flux", flux), ("rise", rise), ("shift", shifted), ("metronome", grid)):
        out[label] = {str(ms): score(predictions, refs, rate, round(ms*rate/1000)) for ms in (15, 30)}
    tol = round(.03 * rate)
    filled = matches(sorted(refs), grid, tol)
    heard = matches(flux, grid, tol)
    out["grid_slots"] = {"occupied": len(filled), "empty": len(grid)-len(filled),
                         "empty_with_flux": len(heard.keys()-filled.keys()),
                         "occupied_with_flux": len(heard.keys() & filled.keys())}
    return out


def texture_summary(data, manifest, groups):
    rate = manifest["source"]["sample_rate_hz"]
    length = manifest["source"]["frame_count"]
    width, hop = manifest["short_grid"]
    long_width, long_hop = manifest["texture_grid"]
    refs = sorted(groups)
    populations = defaultdict(list)
    for i, ref in enumerate(refs):
        if not 64*rate <= ref < 123*rate:
            continue
        keys = groups[ref]
        if len(keys) == 1 and not lone_42(keys):
            continue
        label = "lone_track1_key42" if len(keys) == 1 else "simultaneous"
        stop = refs[i+1] if i+1 < len(refs) else length
        li = (ref + long_hop-1)//long_hop
        ls = li * long_hop
        if ls+long_width > stop:
            continue
        entropy, concentration, peaks = data["texture"][li]
        if entropy is None:
            continue
        rms = []
        for a, b in ((0, 50), (150, 200)):
            lo, hi = ref+round(a*rate/1000), ref+round(b*rate/1000)
            # Window centers define the interval. Retain only complete post-trigger support.
            first = (max(ref, lo-width//2)+hop-1)//hop
            last = min((hi-1-width//2)//hop, (stop-width)//hop)
            rows = data["short"][first:last+1]
            if rows:
                rms.append(math.sqrt(sum(sum(v*v for v in row[:5]) for row in rows)/len(rows)))
        if len(rms) == 2 and rms[0]:
            populations[label].append({"trigger_frame": ref, "texture_start_frame": ls,
                                       "entropy": entropy, "peak_share": concentration, "peaks_hz": peaks,
                                       "late_over_early_rms": round(rms[1]/rms[0], 5)})
    summaries = {}
    for k, rows in populations.items():
        summaries[k] = {"count": len(rows), **{v: median(r[v] for r in rows)
                              for v in ("entropy", "peak_share", "late_over_early_rms")}}
    rows = [r for rs in populations.values() for r in rs]
    return {"groups": summaries, "minimum_peak_share": min(rows, key=lambda r:r["peak_share"]),
            "maximum_peak_share": max(rows, key=lambda r:r["peak_share"])}


def lone_42(notes):
    return len(notes) == 1 and (notes[0][2], notes[0][4]) == (1, 42)


def signature(data, manifest, t):
    rate = manifest["source"]["sample_rate_hz"]
    width, hop = manifest["short_grid"]
    _, long_hop = manifest["texture_grid"]
    first = (t+hop-1)//hop
    stop = (t+round(.07*rate)-width)//hop + 1
    short = data["short"][first:stop]
    i = (t+long_hop-1)//long_hop
    if not short or i >= len(data["texture"]):
        return None
    entropy, share, _ = data["texture"][i]
    energy = [sum(row[j]**2 for row in short) for j in range(5)]
    total = sum(energy)
    if entropy is None or not total:
        return None
    return [v/total for v in energy] + [entropy, share]


def signature_test(data, manifest, groups):
    rate = manifest["source"]["sample_rate_hz"]
    tol = round(.03*rate)
    def passage(start, stop):
        times = [t for t, _ in data["flux"] if start*rate <= t < stop*rate]
        refs = {r: n for r, n in groups.items() if start*rate <= r < stop*rate}
        return times, refs, matches(times, sorted(refs), tol)

    _, early, pairs = passage(1, 60)
    examples = {"target": [], "other": []}
    for r, t in pairs.items():
        vector = signature(data, manifest, t)
        if vector is not None:
            examples["target" if lone_42(early[r]) else "other"].append(vector)
    require(all(examples.values()), "no matched early examples for a signature class")
    templates = {label: [median(column) for column in zip(*rows)] for label, rows in examples.items()}
    later, refs, pairs = passage(64, 123)
    positives = []
    for t in later:
        vector = signature(data, manifest, t)
        if vector is not None and math.dist(vector, templates["target"]) < math.dist(vector, templates["other"]):
            positives.append(t)
    targets = {r: n for r, n in refs.items() if lone_42(n)}
    predicted = set(positives)
    table = {k: [0, 0] for k in examples}
    for r, t in pairs.items():
        counts = table["target" if lone_42(refs[r]) else "other"]
        counts[0] += int(t in predicted)
        counts[1] += 1
    return {"fit_counts": {k: len(rs) for k, rs in examples.items()}, "templates": templates,
            "later_called_target_over_matched": table,
            "later_signature": score(positives, targets, rate, tol),
            "later_always_target": score(later, targets, rate, tol)}


def grade(path):
    source, package = paths("dmperc")
    expected = inputs()["dmperc"]
    with TimelineReader.for_experiment(package, expected_manifest_sha256=PARENT_SHA) as parent:
        parent.verify_source(source)
        m, data, manifest_sha = read_map(path, parent)
    require(m["source"]["sha256"] == expected["wav"], "unexpected recording")
    notes, meta = annotations("dmperc")
    rate, length = m["source"]["sample_rate_hz"], m["source"]["frame_count"]
    groups = defaultdict(list)
    for note in notes:
        groups[round(note[0]*rate)].append(note)
    times = sorted({n[0] for n in notes if n[0] < 60})
    period = median(b-a for a, b in zip(times, times[1:]))
    intervals = {"full": (0, length), "early": (rate, 60*rate), "later": (64*rate, 123*rate)}
    results = {k: evaluate(data, groups, limits, rate, period, times[0]) for k, limits in intervals.items()}
    hashes = {ext: sha(AUDIO/("dmperc."+ext)) for ext in ("wav", "mid", "middt")}
    require(all(expected[ext] == h for ext, h in hashes.items()), "source identity after grading")
    return {"schema": "dmperc-percussion-grading/0.1.0", "sources_sha256": hashes,
            "parent_sha256": PARENT_SHA, "map_manifest_sha256": manifest_sha,
            "map_payload_sha256": m["payload_sha256"], "sample_rate_hz": rate, "frame_count": length,
            "map_counts": m["counts"], "short_grid": m["short_grid"], "texture_grid": m["texture_grid"],
            "plan_sha256": sha(PROJECT_ROOT/"DMPERC_PERCUSSION_PLAN.md"),
            "grading_code_sha256": sha(PROJECT_ROOT/"scripts"/"dmperc_percussion.py"),
            "triggers": len(notes), "groups": len(groups), "active_tracks": len({n[2] for n in notes}),
            "singleton_groups": sum(len(v)==1 for v in groups.values()),
            "score_export_max_difference_sec": meta["max_seconds_error"], "metronome_period_sec": period,
            "timing": results, "later_texture": texture_summary(data, m, groups),
            "repeated_trigger_signature": signature_test(data, m, groups)}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--verify", action="store_true", help="compare to the published receipt")
    args = parser.parse_args()
    receipt = ROOT/"report.json"
    report = grade(ROOT/"map")
    if args.verify:
        require(canonical_json(report) == canonical_json(json.loads(receipt.read_bytes())), "receipt differs")
        print("Verified original inputs, parent, local map and grading receipt.")
    else:
        with receipt.open("x", encoding="utf-8") as f:
            json.dump(report, f, indent=2, sort_keys=True, allow_nan=False)
            f.write("\n")


if __name__ == "__main__":
    main()
