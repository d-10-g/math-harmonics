"""Fit, apply and independently read back the three mixed sampler reanalyses."""
import argparse
from collections import Counter, defaultdict
import hashlib
import json
import math
from statistics import mean

from scripts.dmperc_percussion import read_map as read_percussion
from scripts.megalo_benchmark import metrics, ridge
from scripts.megalo_reference import require
from scripts.panel_audio import AUDIO, ROOT as PANEL, inputs, load_spectra, paths, sha
from scripts.panel_reference import active
from scripts.score_transfer import MODEL_PATH, axes, preflight, put
from src.note_map import HI, LO, geometry, read_model
from src.policy import PROJECT_ROOT
from src.sampler_map import MODEL_SCHEMA, extract, features, predict, read_calibration, validate
from src.timeline import TimelineReader, canonical_json

ROOT = PROJECT_ROOT / "timelines" / "mixed_sampler_20261118"
WORKS = {"squee": "squee", "march": "march of the trolls", "neptune": "neptune"}
GRID = (.10, .20, .30, .40, .50, .55, .65)
PLAN = PROJECT_ROOT/"MIXED_SAMPLER_PLAN.md"


def split_rows(starts, width, hop, end):
    a, b = end*45//100, end*65//100
    cuts = [(0, a), (a, b), (b, end)]
    return [[i for i, s in enumerate(starts) if i >= 2 and s-2*hop >= lo and s+width <= hi]
            for lo, hi in cuts]


def prepare(slug):
    name = WORKS[slug]
    notes, info = preflight(name)
    m, spectra = load_spectra(name)
    previous = json.loads((PANEL/"report.json").read_bytes())["works"][name]
    require(previous["audio"] == m == info["audio"] and m["input_sha256"] == inputs()[name] and
            info["chroma_clock"] == previous["chroma_clock"] and info["chroma_clock"]["qualified"],
            "previous spectral input or qualified pitch clock differs")
    rate = m["source"]["sample_rate_hz"]
    require(geometry(rate) == (m["width"], m["hop"], m["first"]), "spectral geometry")
    end = min(m["source"]["frame_count"], round(rate*info["score_end_seconds"]))
    starts, times = axes(m)
    parts = split_rows(starts, m["width"], m["hop"], end)
    lanes = [(a, b, tr, ch, k, tr) for a, b, tr, ch, k, _ in notes]
    truth = active(lanes, info["score"]["drum_tracks"], times, 0)
    return m, spectra, truth, parts, end, notes, info


def fit_model(spectra, truth, idx, general, names, source_sha, general_sha, history):
    # Store the exact generic coefficients for sparse keys for standalone application.
    model = {"schema": MODEL_SCHEMA, "history": history, "track_names": names, "source_sha256": source_sha,
             "general_model_sha256": general_sha, "threshold": .3, "fallback_threshold": general["note_threshold"],
             "keys": {}}
    priors = {}
    for key in range(LO, HI+1):
        present = [{lane for k, lane in truth[i] if k == key} for i in idx]
        counts = Counter(lane for lanes in present for lane in lanes)
        if sum(bool(lanes) for lanes in present) < 8:
            model["keys"][str(key)] = {"local": False, "any": general["keys"][str(key)]["any"], "lanes": {}}
            continue
        lanes = sorted(lane for lane, count in counts.items() if count >= 8)
        if lanes:
            priors[str(key)] = min(lanes, key=lambda lane: (-counts[lane], lane))
        x = [features(spectra[i], spectra[i-2], key, history) for i in idx]
        y = [[float(bool(v)) for v in present]] + [[float(lane in v) for v in present] for lane in lanes]
        key_fit, *lane_fits = ridge(list(zip(*x)), y)
        model["keys"][str(key)] = {"local": True, "any": key_fit, "lanes": dict(zip(map(str, lanes), lane_fits))}
    validate(model)
    return model, priors


def general_only(general, reference):
    model = {**reference, "history": False, "keys": {}}
    for key, row in general["keys"].items():
        model["keys"][key] = {"local": False, "any": row["any"], "lanes": {}}
    return model


def choose_threshold(model, spectra, idx, targets, *, generic=False):
    # Evaluate each dot product once, keeping the score and whether its threshold is adjustable.
    keys = [(int(k), v) for k, v in model["keys"].items()]
    tp = [0]*len(GRID)
    calls = [0]*len(GRID)
    actual = sum(map(len, targets))
    for i, target in zip(idx, targets, strict=True):
        now, past = spectra[i], spectra[i-2]
        if max(now) < math.log(2):
            continue
        for key, row in keys:
            x = features(now, past, key, row["local"] and model["history"])
            value = math.sumprod(x, row["any"])
            for j, threshold in enumerate(GRID):
                limit = threshold if generic or row["local"] else model["fallback_threshold"]
                if value >= limit:
                    calls[j] += 1
                    tp[j] += key in target
    grid_f1 = [2*t/(n+actual) if n+actual else 0. for t, n in zip(tp, calls)]
    best = max(range(len(GRID)), key=grid_f1.__getitem__)
    return GRID[best], grid_f1


def model_path(slug):
    return ROOT/(slug+"_model.json")


def calibrate(slug, *, verify=False):
    m, x, y, (train, dev, _), end, _, info = prepare(slug)
    general, digest = read_model(MODEL_PATH)
    require(digest == json.loads((PANEL/"fit.json").read_bytes())["model_sha256"], "general model changed")
    targets = [{k for k, _ in y[i]} for i in dev]
    variants, curves = [], {}
    for history in (False, True):
        model, priors = fit_model(x, y, train, general, info["score"]["track_names"], m["source"]["sha256"],
                                  digest, history)
        model["threshold"], curve = choose_threshold(model, x, dev, targets)
        variants.append(model)
        curves["history" if history else "current"] = curve
    generic = general_only(general, variants[0])
    baseline_cut, curves["general"] = choose_threshold(generic, x, dev, targets, generic=True)
    chosen = int(max(curves["history"]) > max(curves["current"]))
    fit = {"schema": "mixed-sampler-fit/1", "plan_sha256": sha(PLAN), "grid": list(GRID),
           "validation_f1": curves, "local_thresholds": [v["threshold"] for v in variants],
           "selected_history": bool(chosen), "general_retuned_cut": baseline_cut, "priors": priors,
           "split_end_frames": [end*45//100, end*65//100, end], "fit_rows": len(train), "dev_rows": len(dev)}
    for path, model in ((model_path(slug), variants[chosen]), (ROOT/slug/"alternate.json", variants[1-chosen])):
        if not verify:
            with path.open("xb") as f:
                f.write(canonical_json(model))
        check, h = read_calibration(path)
        require(check == model and h == hashlib.sha256(canonical_json(model)).hexdigest(), "model readback")
        fit["selected_sha256" if path == model_path(slug) else "alternate_sha256"] = h
    if verify:
        require(fit == json.loads((ROOT/slug/"fit.json").read_bytes()), "refitted thresholds differ")
    else:
        put(ROOT/slug/"fit.json", fit)
        print("Locked", slug, "history", bool(chosen), flush=True)


def apply(slug):
    source, package = paths(WORKS[slug])
    m = extract(package, source, model_path(slug), ROOT/slug/"pitched")
    print("Extracted", slug, m["rows"], flush=True)


def match_events(calls, groups, tolerance):
    """Two-pointer maximum-cardinality matching, including overlapping tolerance intervals."""
    target = sorted(groups)
    pairs = {}
    i = j = 0
    while i < len(calls) and j < len(target):
        offset = calls[i] - target[j]
        if offset < -tolerance:
            i += 1
        elif offset > tolerance:
            j += 1
        else:
            pairs[target[j]] = calls[i]
            i += 1
            j += 1
    return pairs


def attack_scores(data, notes, drums, rate, lo, end):
    groups = defaultdict(set)
    for a, _, track, _, _, _ in notes:
        r = round(a*rate)
        if lo <= r < end:
            groups[r].add("drum" if track in drums else "pitched")
    result = {}
    for tag in ("flux", "rise", "shift"):
        calls = [p for p, _ in data["flux" if tag == "shift" else tag] if lo <= p < end]
        if tag == "shift":
            calls = sorted(lo + (p-lo+round(.12*rate)) % (end-lo) for p in calls)
        paired = match_events(calls, groups, round(.03*rate))
        types = {}
        for kind, tags in (("drum_only", {"drum"}), ("mixed", {"pitched","drum"}),
                           ("pitched_only", {"pitched"})):
            selected = [t for t, v in groups.items() if v == tags]
            types[kind] = [sum(t in paired for t in selected), len(selected)]
        result[tag] = {"matched": len(paired), "calls": len(calls), "groups": len(groups), "by_type": types,
                       "f1": 2*len(paired)/(len(groups)+len(calls)) if groups or calls else 0.}
    return result


def read_pitched(slug, m, model, x):
    folder = ROOT/slug/"pitched"
    manifest = json.loads((folder/"manifest.json").read_bytes())
    raw = (folder/"music.json").read_bytes()
    require(manifest["schema"] == "mfl-sampler-map/0.1.0" and manifest["source"] == m["source"] and
            manifest["parent_manifest_sha256"] == m["combined_manifest_sha256"] and
            manifest["model_sha256"] == sha(model_path(slug)) and
            manifest["payload_sha256"] == hashlib.sha256(raw).hexdigest(), "pitched map identity")
    rows = json.loads(raw)["windows"]
    require(len(rows) == manifest["rows"] == len(x)-2, "pitched row count")
    for i, (a, b, hits) in enumerate(rows, 2):
        require(a == m["first"]+i*m["hop"] and b == a+m["width"] and hits == predict(x[i], x[i-2], model),
                "standalone WAV and cached predictions differ")
    return rows, manifest


def lane_metrics(rows, truth, model, priors):
    pairs = [{(k, tr) for k, tr in r if tr is not None} for r in rows]
    prior_pairs = [{(k, priors[str(k)]) for k, _ in row} for row in pairs]
    eligible = correct = prior_correct = 0
    for calls, labels in zip(pairs, truth, strict=True):
        for k, tr in calls:
            actual = {v for key, v in labels if key == k}
            if len(actual) == 1 and len(model["keys"][str(k)]["lanes"]) >= 2:
                eligible += 1
                correct += tr in actual
                prior_correct += priors[str(k)] in actual
    by_track = {}
    for lane in sorted({tr for row in truth + pairs + prior_pairs for _, tr in row}):
        def keys_on_track(series):
            return [{k for k, tr in r if tr == lane} for r in series]
        track_truth = keys_on_track(truth)
        by_track[str(lane)] = {"acoustic": metrics(keys_on_track(pairs), track_truth),
                               "prior": metrics(keys_on_track(prior_pairs), track_truth)}
    return {"joint": metrics(pairs, truth), "same_keys_pitch_prior": metrics(prior_pairs, truth),
            "by_track": by_track,
            "ambiguous_key_single_lane": {"eligible": eligible, "spectral_correct": correct,
                                          "prior_correct": prior_correct}}


def grade(slug):
    name = WORKS[slug]
    m, x, y, (_, _, test), end, notes, info = prepare(slug)
    model, h = read_calibration(model_path(slug))
    alternate, other_hash = read_calibration(ROOT/slug/"alternate.json")
    general, general_hash = read_model(MODEL_PATH)
    fit = json.loads((ROOT/slug/"fit.json").read_bytes())
    require(h == fit["selected_sha256"] and other_hash == fit["alternate_sha256"] and
            general_hash == model["general_model_sha256"] and fit["plan_sha256"] == sha(PLAN), "frozen fit differs")
    rows, manifest = read_pitched(slug, m, model, x)
    hits = [rows[i-2][2] for i in test]
    pred = [{k for k, _ in row} for row in hits]
    labels = [y[i] for i in test]
    truth = [{k for k, _ in v} for v in labels]
    def predicted(variant):
        return [{k for k, _ in predict(x[i], x[i-2], variant)} for i in test]
    generic = general_only(general, model)
    generic["fallback_threshold"] = general["note_threshold"]
    base = predicted(generic)
    old = (PANEL/name/"notes"/"music.json").read_bytes()
    archived = json.loads((PANEL/"report.json").read_bytes())["works"][name]
    require(hashlib.sha256(old).hexdigest() == archived["map_payload_sha256"], "historical note map changed")
    old_rows = json.loads(old)["windows"]
    require(base == [{k for k, _ in old_rows[i][2]} for i in test], "historical baseline replay differs")
    generic["fallback_threshold"] = fit["general_retuned_cut"]
    comparison = {"published_general": metrics(base, truth), "retuned_general": metrics(predicted(generic), truth),
                  "selected": metrics(pred, truth), "alternate": metrics(predicted(alternate), truth)}
    shift = round(7*m["source"]["sample_rate_hz"]/m["hop"])
    comparison["shift_7s"] = metrics(pred[shift:]+pred[:shift], truth)
    _, times = axes(m)
    tails = [(b, b+.150, tr, ch, k, tr) for a, b, tr, ch, k, _ in notes if b > a]
    released = active(tails, info["score"]["drum_tracks"], [times[i] for i in test], 0)
    recent = [{k for k, _ in v}-t for v, t in zip(released, truth, strict=True)]
    rate = m["source"]["sample_rate_hz"]
    source, package = paths(name)
    with TimelineReader.for_experiment(package, expected_manifest_sha256=m["combined_manifest_sha256"]) as parent:
        parent.verify_source(source)
        pm, perc, ph = read_percussion(ROOT/slug/"percussion", parent)
    attacks = attack_scores(perc, notes, info["score"]["drum_tracks"], rate, end*65//100, end)
    originals = {ext: sha(AUDIO/(name+"."+ext)) for ext in ("wav","mid","middt")}
    require(originals == inputs()[name], "originals differ after analysis")
    return {"work": name, "original_sha256": originals, "parent_sha256": m["combined_manifest_sha256"],
            "spectra_sha256": m["spectra_sha256"], "pitched_payload_sha256": manifest["payload_sha256"],
            "percussion_manifest_sha256": ph, "percussion_payload_sha256": pm["payload_sha256"],
            "percussion_full_counts": pm["counts"], "pitched_full_windows": len(rows), "fit": fit,
            "test_windows": len(test), "rate": rate, "source_frames": m["source"]["frame_count"],
            "score_end_seconds": info["score_end_seconds"], "active_tracks": len({n[2] for n in notes}),
            "drum_tracks": info["score"]["drum_tracks"], "track_names": info["score"]["track_names"],
            "pitch_clock_qualified": info["chroma_clock"]["qualified"], "attack_clock": info["onset_clock"],
            "pitch": comparison, "lane": lane_metrics(hits, labels, model, fit["priors"]),
            "out_of_range_true_key_centers": sum(sum(not LO <= k <= HI for k in v) for v in truth),
            "recent_release": {"opportunities": sum(map(len, recent)),
                               "selected": sum(len(p & t) for p, t in zip(pred, recent)),
                               "published_general": sum(len(p & t) for p, t in zip(base, recent))},
            "attack": attacks}


def report():
    works = {k: grade(k) for k in WORKS}
    methods = ("published_general", "retuned_general", "selected", "shift_7s")
    return {"schema": "mfl-mixed-sampler-evaluation/1", "plan_sha256": sha(PLAN), "works": works,
            "grading_code_sha256": sha(PROJECT_ROOT/"scripts"/"mixed_sampler.py"),
            "equal_work_pitch_f1": {k: mean(w["pitch"][k]["f1"] for w in works.values()) for k in methods},
            "improved": [k for k,w in works.items() if w["pitch"]["selected"]["f1"] >
                         max(w["pitch"][tag]["f1"] for tag in methods if tag != "selected")]}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("stage", choices=("fit","apply","percussion","grade","verify"))
    args = parser.parse_args()
    if args.stage in ("grade", "verify"):
        if args.stage == "verify":
            for slug in WORKS:
                calibrate(slug, verify=True)
        result = report()
        if args.stage == "verify":
            require(result == json.loads((ROOT/"report.json").read_bytes()), "published receipt differs")
        else:
            put(ROOT/"report.json", result)
        print(result["equal_work_pitch_f1"], flush=True)
        return
    for slug, name in WORKS.items():
        if args.stage == "fit":
            (ROOT/slug).mkdir(parents=True, exist_ok=True)
            calibrate(slug)
        elif args.stage == "apply":
            apply(slug)
        else:
            from src.percussion_map import extract as percussion
            source, package = paths(name)
            percussion(package, source, ROOT/slug/"percussion")


if __name__ == "__main__":
    main()
