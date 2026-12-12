"""Build and verify the canonical flat corpus of self-contained MFT packages."""
import argparse
from concurrent.futures import ProcessPoolExecutor
import hashlib
import json
import math
import os
from pathlib import Path
import tempfile

from scripts import chromatic_duet
from scripts.megalo_reference import require
from scripts.mixed_drum import observations
from scripts.panel_audio import AUDIO, ROOT as PANEL, inputs, sha
from scripts.panel_reference import paired
from src import music_map, note_map, percussion_map, sampler_map
from src.enriched import SCHEMAS
from src.pcm import WavReader
from src.policy import MAX_ENRICHED_SECONDS, MflError, PROJECT_ROOT
from src.timeline import (CORPUS_SCHEMA, PERFORMANCE_SCHEMA, TimelineReader, _directory, _file, _new_output, analyze,
                          canonical_json)

CORPUS = PROJECT_ROOT/"timelines"/"corpus"
MIXED = PROJECT_ROOT/"timelines"/"mixed_sampler_20261118"
OLD = PROJECT_ROOT/"timelines"/"combined_20261118"/"inventory.json"
SLUGS = {"squee":"squee", "march of the trolls":"march", "neptune":"neptune"}


def original(source):
    with WavReader(source, allow_float=True) as wav:
        return {**wav.info, "sha256": wav.hash_source()}


def select(digest):
    # Calibration is assigned by original recording bytes, independent of filename or path.
    known = next((k for k,v in inputs().items() if v["wav"] == digest), None)
    return known, SLUGS.get(known)


def score_map(name, source, meta, parent, folder):
    stems = inputs()[name]
    blobs = []
    for ext in ("mid", "middt"):
        path = source.with_suffix("."+ext)
        if not path.is_file():
            path = AUDIO/(name+"."+ext)
        with path.open("rb") as f:
            data = f.read((4<<20)+1)
        require(len(data) <= 4<<20 and hashlib.sha256(data).hexdigest() == stems[ext], "score identity mismatch")
        blobs.append(data)
    notes, score = paired(*blobs)
    rate = meta["sample_rate_hz"]
    payload = canonical_json({"notes": [[round(a*rate),round(b*rate),tr,ch,k,p] for a,b,tr,ch,k,p in notes]})
    desc = {"schema":"mfl-track-score-reference/0.2.0", "source":meta, "parent_manifest_sha256":parent,
            "originals_sha256":stems, "track_names":score["track_names"], "named_drum_tracks":score["drum_tracks"],
            "columns":["score_on","score_release","track","channel","key","program_or_null"],
            "rows":len(notes), "payload_sha256":hashlib.sha256(payload).hexdigest()}
    save_map(folder, desc, payload)


def save_map(folder, desc, payload):
    fd = _new_output(folder)
    try:
        for name, raw in (("music.json",payload), ("manifest.json",canonical_json(desc))):
            with _file(name, fd, write=True) as f:
                f.write(raw)
    finally:
        os.close(fd)


def build_maps(source, work, combined, meta, parent, *, with_score=True, performance=None):
    name, slug = select(meta["sha256"])
    perc = percussion_map.extract(combined, source, work/"percussion",
                                  observer=performance.rhythm if performance else None)
    if name != "dmperc":
        music_map.extract(combined, source, work/"music")
        if slug:
            model = MIXED/((slug+"_pitch_only_model.json") if slug == "neptune" else (slug+"_model.json"))
            sampler_map.extract(combined, source, model, work/"notes")
            if slug == "neptune":
                sampler_map.extract(combined, source, MIXED/"neptune_model.json", work/"lanes")
        elif name == "chromatic_2_chan":
            chromatic_duet.apply(combined, source, PANEL/"duet_dictionary.json", work/"notes")
        else:
            note_map.extract(combined, source, PANEL/"model.json", work/"notes",
                             observer=performance.observe if performance else None)
    if performance and (slug or name in ("dmperc", "chromatic_2_chan")):
        # The calibrated alternate backends use their own grids.
        with WavReader(source, allow_float=True) as wav:
            for _ in note_map.spectra(wav, performance.observe):
                pass
            require(wav.sha256==meta["sha256"], "performance source differs")
    if name and with_score:
        score_map(name, source, meta, parent, work/"score")
    if slug == "squee":
        fit = json.loads((MIXED/"drum_report.json").read_bytes())[slug]["calibration"]
        require(fit["source_sha256"] == meta["sha256"], "wrong drum calibration")
        raw = (work/"percussion"/"music.json").read_bytes()
        require(hashlib.sha256(raw).hexdigest() == perc["payload_sha256"], "percussion readback")
        events = [[t,a] for t,a,row in observations(json.loads(raw), perc)
                  if math.sumprod(row,fit["coefficients"]) >= fit["threshold"]]
        payload = canonical_json({"events":events})
        desc = {"schema":"mfl-drum-lane-events/0.1.0", "source":meta, "parent_manifest_sha256":parent,
                "percussion_manifest_sha256":hashlib.sha256(canonical_json(perc)).hexdigest(),
                "calibration_sha256":hashlib.sha256(canonical_json(fit)).hexdigest(),
                "track_ids":fit["track_ids"], "rows":len(events), "payload_sha256":hashlib.sha256(payload).hexdigest()}
        save_map(work/"drums", desc, payload)


def publish(work, base, destination, extra=()):
    # Complete and hash all maps before creating the final package.
    maps = {}
    for role in sorted(SCHEMAS):
        folder = work/role
        if folder.is_dir():
            desc = json.loads((folder/"manifest.json").read_bytes())
            require(sha(folder/"music.json") == desc["payload_sha256"], "map changed before publication")
            maps[role] = desc
    manifest = {**base, "schema_version":CORPUS_SCHEMA, "maps":maps,
                "combined_manifest_sha256":hashlib.sha256(canonical_json(base)).hexdigest()}
    if extra:
        manifest.update(schema_version=PERFORMANCE_SCHEMA, features=[*base["features"], *extra])
        for t in extra:
            filename = t["id"]+".f64le"
            os.rename(work/"performance_features"/filename, work/"base"/"features"/filename)
    from src.enriched import validate_manifest
    validate_manifest(manifest)
    root = _new_output(destination)
    try:
        os.rename(work/"base"/"features", "features", dst_dir_fd=root)
        os.mkdir("maps", mode=0o700, dir_fd=root)
        fd = _directory("maps", dir_fd=root)
        try:
            for role in maps:
                os.rename(work/role/"music.json", role+".json", dst_dir_fd=fd)
        finally:
            os.close(fd)
        with _file("manifest.json", root, write=True) as f:
            f.write(canonical_json(manifest))
    finally:
        os.close(root)


def verify(source, destination):
    with TimelineReader.for_experiment(destination) as reader:
        reader.verify_source(source)
        m = reader.manifest
        require(m["schema_version"] == CORPUS_SCHEMA, "expected enriched MFT")
        ref = {k:v["payload_sha256"] for k,v in m["maps"].items()}
        name, slug = select(m["source"]["sha256"])
        roles = {"percussion"}
        if name != "dmperc":
            roles.update(("music","notes"))
        if name:
            roles.add("score")
            for ext in ("mid","middt"):
                path = source.with_suffix("."+ext)
                if not path.is_file():
                    path = AUDIO/(name+"."+ext)
                require(sha(path) == m["maps"]["score"]["originals_sha256"][ext],
                        "score sidecar changed")
        if slug == "squee":
            roles.add("drums")
        if slug == "neptune":
            roles.add("lanes")
        require(roles == set(ref), "incomplete or misrouted maps")
        if "notes" in roles:
            desc = m["maps"]["notes"]
            if name == "chromatic_2_chan":
                require(desc.get("dictionary_sha256") == sha(PANEL/"duet_dictionary.json"), "duet dictionary differs")
            else:
                model = PANEL/"model.json"
                if slug:
                    label = "neptune_pitch_only" if slug == "neptune" else slug
                    model = MIXED/(label+"_model.json")
                require(desc.get("model_sha256") == sha(model), "pitch calibration differs")
        if "lanes" in roles:
            require(m["maps"]["lanes"].get("model_sha256") == sha(MIXED/"neptune_model.json"), "lane model differs")
        if "drums" in roles:
            fit = json.loads((MIXED/"drum_report.json").read_bytes())[slug]["calibration"]
            require(m["maps"]["drums"].get("calibration_sha256") == hashlib.sha256(canonical_json(fit)).hexdigest(),
                    "drum calibration differs")
        old = next((r for r in json.loads(OLD.read_bytes())["recordings"]
                    if r["source_sha256"] == m["source"]["sha256"]), {})
        same = 0
        if old.get("status") == "ready" and (PROJECT_ROOT/old["package"]).is_dir():
            with TimelineReader.for_experiment(PROJECT_ROOT/old["package"],
                                                expected_manifest_sha256=old["manifest_sha256"]) as previous:
                require(previous.manifest["features"] == m["features"], "combined arrays differ from archived input")
                same = len(m["features"])
        elif old.get("status") == "ready" and (CORPUS/"validation.json").is_file():
            evidence = json.loads((CORPUS/"validation.json").read_bytes())["recordings"]
            fingerprint = hashlib.sha256(canonical_json(m["features"])).hexdigest()
            for record in evidence.values():
                if record["source_sha256"] == m["source"]["sha256"]:
                    require(record["feature_descriptors_sha256"] == fingerprint, "archived feature fingerprint differs")
                    same = record["historical_tracks_reproduced"]
                    break
        return {"source":str(source.relative_to(PROJECT_ROOT)) if source.is_relative_to(PROJECT_ROOT) else source.name,
                "package":str(destination.relative_to(PROJECT_ROOT)), **m["source"], "status":"ready",
                "schema_version":CORPUS_SCHEMA, "manifest_sha256":reader.manifest_sha256,
                "track_count":len(m["features"]), "historical_tracks_reproduced":same, "maps":ref,
                "prior_use":old.get("prior_use", []), "score_paired":bool(name)}


def select_profile(requested, frames, rate):
    if requested not in ("auto", "combined", "enriched", "performance"):
        raise MflError("profile must be auto, combined, enriched or performance")
    fits_maps = frames <= MAX_ENRICHED_SECONDS * rate
    if requested == "auto":
        return "performance" if fits_maps else "combined"
    if requested in ("performance", "enriched") and not fits_maps:
        raise MflError(f"enriched maps support at most {MAX_ENRICHED_SECONDS} seconds; use auto or combined")
    return requested


def assemble(source, work, destination, *, with_score, profile="enriched", with_kit_maps=False):
    """Extract the source-bound maps and tracks into a new package in an owned workspace."""
    meta = original(source)
    selected = select_profile(profile, meta["frame_count"], meta["sample_rate_hz"])
    if selected == "combined":
        base = analyze(source, destination, profile="combined")
        require(base["source"] == meta, "original changed during combined pass")
        return
    base = analyze(source, work/"base", profile="combined")
    require(base["source"] == meta, "original changed during combined pass")
    from src.performance import Performance
    performance = Performance(meta) if selected == "performance" else None
    build_maps(source, work, work/"base", meta, hashlib.sha256(canonical_json(base)).hexdigest(),
               with_score=with_score, performance=performance)
    extra = ()
    if performance:
        extra, desc, payload = performance.finish(hashlib.sha256(canonical_json(base)).hexdigest(),
                                                  work/"performance_features")
        save_map(work/"performance",desc,payload)
    if with_kit_maps:
        from src import acoustic_map, transition_map
        acoustic_map.extract(work/"base", source, work/"acoustics")
        transition_map.extract(work/"base", work/"percussion", work/"transitions")
    require(original(source) == meta, "original changed during map extraction")
    publish(work, base, destination, extra)


def build(source, output):
    source, destination = Path(source).absolute(), Path(output).absolute()
    if destination.exists():
        raise MflError("package destination exists")
    with tempfile.TemporaryDirectory(prefix=".mfl-pack-", dir=PROJECT_ROOT) as tmp:
        assemble(source, Path(tmp), destination, with_score=True)
    return verify(source, destination)


def census():
    waves = sorted((p for p in AUDIO.iterdir() if p.suffix.lower() == ".wav"), key=lambda p:p.name.casefold())
    require(all(p.is_file() and not p.is_symlink() for p in waves), "unsafe WAV path")
    require(len({p.stem.casefold() for p in waves}) == len(waves), "colliding package names")
    return waves


def one(job):
    stage, source = job
    output = CORPUS/(source.stem+".mft")
    if stage == "build" and not output.exists():
        row = build(source, output)
    else:
        row = verify(source, output)
    print(source.name, row["status"], ",".join(row["maps"]), flush=True)
    return row


def run(stage, workers):
    require(1 <= workers <= 8, "use 1 to 8 workers")
    if stage == "build":
        CORPUS.mkdir(exist_ok=True)
    waves = census()
    require(waves, "empty audio folder")
    with ProcessPoolExecutor(max_workers=workers) as pool:
        rows = list(pool.map(one, [(stage, source) for source in waves]))
    require(census() == waves and {p.name for p in CORPUS.glob("*.mft")} == {p.stem+".mft" for p in waves},
            "corpus membership changed")
    for source, row in zip(waves, rows, strict=True):
        require(original(source)["sha256"] == row["sha256"], "source changed before inventory publication")
    report = {"schema":"mfl-corpus/1", "source_folder":"audio", "package_folder":"timelines/corpus",
              "recordings":rows, "ready":len(rows), "tracks":sum(r["track_count"] for r in rows),
              "maps":sum(len(r["maps"]) for r in rows)}
    path = CORPUS/"inventory.json"
    if stage == "verify" or path.exists() and json.loads(path.read_bytes()) == report:
        require(json.loads(path.read_bytes()) == report, "inventory differs")
    else:
        # The catalog is a current index; replace only after a fully verified corpus census.
        with tempfile.NamedTemporaryFile(dir=CORPUS, prefix=".index-", delete=False) as f:
            f.write((json.dumps(report, indent=2, sort_keys=True)+"\n").encode())
        os.replace(f.name, path)
    return report


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("stage", choices=("build","verify"))
    parser.add_argument("--workers", type=int, default=2)
    args = parser.parse_args()
    result = run(args.stage, args.workers)
    if args.stage == "build":
        from scripts.verify_corpus import audit
        audit(args.workers, write=True)
    print(result["ready"], "verified packages", result["tracks"], "tracks", result["maps"], "maps")
