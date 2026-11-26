"""Fixed single-arrangement calibration. Run offline from the project root."""
from collections import Counter
import hashlib
import json
import math
from pathlib import Path

from scripts.megalo_reference import reference, require
from src.music_map import note_name
from src.note_map import (HI, LO, MODEL, OFFSETS, candidates, geometry, scores, spectra,
                          validate_model)
from src.pcm import WavReader
from src.policy import PROJECT_ROOT
from src.timeline import TimelineReader, canonical_json

ROOT = PROJECT_ROOT/"timelines"/"megalo_score_20261118"
PACKAGE = PROJECT_ROOT/"timelines"/"combined_20261118"/"megalo_endeka.mft"
BASE = PROJECT_ROOT/"audio"/"megalo_endeka"
SHA = {".mid":"2e0bf651d41b4669590a863d6b593fa3e60aa8fa99fc026cd3b7aaadd9091781",
       ".middt":"32f205a6e61d3a0af2ce75de1127247c0de9a6c8c7c415870865b9b74484676e",
       ".wav":"92a05cde0df8d5331b6a7a4176e5abe0e04b55ebdd7199ed9c42c891880aa470"}
PARENT = "f227840c1e974e3d74409de5f155378e240d4e10a817977458263d7ab7e755d2"
BASELINE = "a4892e70e9374fc85238ec3a7b0a10ed832ea4a6078971724204494807013b67"
SPLITS = {"fit":(2,96), "selection":(100,180), "test":(190,286)}
GRID = (.15,.25,.35,.45,.55)


def digest(raw):
    return hashlib.sha256(raw).hexdigest()


def read_pinned(path, sha, limit):
    with path.open("rb") as f:
        raw = f.read(limit+1)
    require(len(raw) <= limit and digest(raw) == sha, "benchmark input SHA-256 or size mismatch")
    return raw


def calibration_lags(notes, levels, start, end):
    # Every onset, including unpitched percussion, votes at a 10 ms bucket.
    idx = [round(n.start*100) for n in notes if start <= n.start < end]
    novelty = [max(0.,math.log(.01+b)-math.log(.01+a)) for a,b in zip([0.]+levels,levels)]
    profile = {j:sum(novelty[i+j] for i in idx)/len(idx) for j in range(-100,101)}
    j = max(profile,key=profile.get)
    return {"lag_ms":10*j, "peak_mean_rise":profile[j], "zero_mean_rise":profile[0],
            "median_lag_mean_rise":sorted(profile.values())[100]}


def targets(notes, times, lag):
    # At coincident note-offs and note-ons the half-open interval is authoritative.
    events = []
    for n in notes:
        if n.channel != 9 and n.end > n.start:
            events.extend(((n.start+lag,1,n.key,n.program),(n.end+lag,-1,n.key,n.program)))
    events.sort()
    active, rows, idx = Counter(), [], 0
    for t in times:
        while idx < len(events) and events[idx][0] <= t:
            _,delta,k,p = events[idx]
            active[k,p] += delta
            if active[k,p] == 0:
                del active[k,p]
            idx += 1
        rows.append(set(active))
    return rows


def ridge(columns, labels):
    """Shared Gram matrix, multi-target ridge with an unpenalized intercept."""
    dim = len(columns)
    size = len(columns[0])
    matrix = []
    for i,c in enumerate(columns):
        row = [math.sumprod(c,d)/size for d in columns]
        if i:
            row[i] += .08
        row.extend(math.sumprod(c,y)/size for y in labels)
        matrix.append(row)
    for j in range(dim):
        pivot = matrix[j][j]
        require(pivot > 1e-12, "ridge matrix is singular")
        row = [a/pivot for a in matrix[j]]
        for k in range(dim):
            if k != j:
                factor = matrix[k][j]
                matrix[k] = [a-factor*b for a,b in zip(matrix[k],row)]
        matrix[j] = row
    return [[r[dim+j] for r in matrix] for j in range(len(labels))]


def fit(xs, ys):
    model = {"schema":MODEL, "offsets":list(OFFSETS), "keys":{}, "note_threshold":.35,
             "program_threshold":.35}
    priors = {}
    for k in range(LO,HI+1):
        act = [{p for key,p in row if key==k} for row in ys]
        counts = Counter(p for row in act for p in row)
        if sum(bool(row) for row in act) < 4:
            continue
        priors[k] = min(counts,key=lambda p:(-counts[p],p))
        tags = [p for p in sorted(counts) if counts[p]>=4]
        labels = [[float(bool(row)) for row in act]] + [[float(p in row) for row in act] for p in tags]
        columns = [[1.]*len(xs)] + [[x[k+d] for x in xs] for d in OFFSETS]
        model["keys"][str(k)] = dict(zip(["any",*map(str,tags)],ridge(columns,labels)))
    return model,priors


def metrics(pred, truth):
    tp = sum(len(p & t) for p,t in zip(pred,truth,strict=True))
    pos, actual = sum(map(len,pred)), sum(map(len,truth))
    return {"tp":tp,"fp":pos-tp,"fn":actual-tp,"precision":tp/pos if pos else 0.,
            "recall":tp/actual if actual else 0.,"f1":2*tp/(pos+actual) if pos+actual else 0.}


def unpack(rows, nt, pt):
    keys, pairs = [], []
    for x in rows:
        hits = candidates(x,nt,pt)
        keys.append({k for k,_ in hits})
        pairs.append({(k,p) for k,pgs in hits for p in pgs})
    return keys,pairs


def assess(pred, pairs, truth, priors, shift):
    keys = [{k for k,_ in row} for row in truth]
    prior = [{(k,priors[k]) for k in row} for row in pred]
    return {"windows":len(pred), "notes":metrics(pred,keys),"note_program":metrics(pairs,truth),
            "commonest_program_for_predicted_note":metrics(prior,truth),
            "notes_shifted_7s":metrics(pred[shift:]+pred[:shift],keys),
            "programs":{str(pg):metrics([{k for k,p in row if p==pg} for row in pairs],
                                         [{k for k,p in row if p==pg} for row in truth])
                        for pg in sorted({p for row in truth+pairs for _,p in row})}}


def instrument_choice(pred, scored, truth, priors):
    """Attribute correctly detected pitches shared by multiple fitted programs."""
    count = spectral = prior = 0
    for keys, row, labels in zip(pred, scored, truth, strict=True):
        for key in keys:
            actual = {p for k,p in labels if k == key}
            options = {int(tag):v for tag,v in row[key].items() if tag != "any"}
            if len(actual) == 1 and len(options) > 1:
                count += 1
                winner = min(options, key=lambda p:(-options[p],p))
                spectral += winner in actual
                prior += priors[key] in actual
    return {"eligible":count, "spectral_correct":spectral, "pitch_prior_correct":prior}


def run(out):
    require(out.resolve().parent == ROOT and not out.exists(), "use a new benchmark directory")
    mid,txt = [read_pinned(BASE.with_suffix(ext),SHA[ext],4<<20) for ext in (".mid",".middt")]
    notes,meta = reference(mid,txt)
    baseline = json.loads(read_pinned(ROOT/"baseline"/"music.json",BASELINE,16<<20))
    with TimelineReader.for_experiment(PACKAGE,expected_manifest_sha256=PARENT) as reader:
        reader.verify_source(BASE.with_suffix(".wav"))
        levels = [row[0] for row in reader.iter_rows(reader.track_id("rhythm_level"))]
    lags = [calibration_lags(notes,levels,a,b) for a,b in ((4,48),(50,95))]
    require(all(abs(r["lag_ms"])<=20 and r["zero_mean_rise"]>1.25*r["median_lag_mean_rise"] for r in lags),
            "training audio/score alignment failed")
    # Zero global lag if both independent training checks resolve it to within 20 ms.
    with WavReader(BASE.with_suffix(".wav")) as wav:
        rate = wav.info["sample_rate_hz"]
        require(rate == 44100, "benchmark clock changed")
        frames = list(spectra(wav))
        require(wav.sha256 == SHA[".wav"], "decoded WAV changed")
    width,hop,_ = geometry(rate)
    centers = [s+width//2 for s,_ in frames]
    times = [c/rate for c in centers]
    truth = targets(notes,times,0.)
    sets = {name:[i for i,(s,_) in enumerate(frames) if a*rate<=s and s+width<=b*rate]
            for name,(a,b) in SPLITS.items()}
    tr,dev,te = (sets[s] for s in ("fit","selection","test"))
    model,priors = fit([frames[i][1] for i in tr],[truth[i] for i in tr])
    devscores = [scores(frames[i][1],model) for i in dev]
    devtruth = [truth[i] for i in dev]
    devkeys = [{k for k,_ in x} for x in devtruth]
    nt = max(GRID,key=lambda v:metrics(unpack(devscores,v,.35)[0],devkeys)["f1"])
    pt = max(GRID,key=lambda v:metrics(unpack(devscores,nt,v)[1],devtruth)["f1"])
    model.update(note_threshold=nt,program_threshold=pt, training_source_sha256=SHA[".wav"],
                 fit_seconds=SPLITS["fit"], threshold_selection_seconds=SPLITS["selection"])
    validate_model(model)
    out.mkdir(mode=0o700)
    with (out/"model.json").open("xb") as f:
        f.write(canonical_json(model))
    frozen = (out/"model.json").read_bytes()
    model = json.loads(frozen)
    # Evaluation uses the exact serialized coefficients, with the score used only for grading.
    testscores = [scores(frames[i][1],model) for i in te]
    pred,pairs = unpack(testscores,nt,pt)
    testtruth = [truth[i] for i in te]
    result = assess(pred,pairs,testtruth,priors,round(7*rate/hop))
    result["shared_pitch_attribution"] = instrument_choice(pred,testscores,testtruth,priors)
    result["prediction_sha256"] = digest(canonical_json([
        [frames[i][0], frames[i][0]+width, candidates(row,nt,pt)]
        for i,row in zip(te,testscores,strict=True)]))
    names = {note_name(k):k for k in range(128)}
    old = {(r["start"]+r["available"])//2:{names[p[0]] for p in r["peaks"]}
           for r in baseline["pitch_windows"] if SPLITS["test"][0]*rate<=r["start"]
           and r["available"]<=SPLITS["test"][1]*rate}
    ix = [j for j,i in enumerate(te) if centers[i] in old]
    require(len(ix)==len(old)>0, "baseline centers cannot be paired exactly")
    refkeys = [{k for k,_ in testtruth[j]} for j in ix]
    comparison = {"windows":len(ix),"old_spectral_peaks":metrics([old[centers[te[j]]] for j in ix],refkeys),
                  "new":metrics([pred[j] for j in ix],refkeys)}
    common_ref = [{k for k in row if 24<=k<=95} for row in refkeys]
    comparison["both_C1_B6"] = {
        "old":metrics([old[centers[te[j]]] for j in ix], common_ref),
        "new":metrics([{k for k in pred[j] if 24<=k<=95} for j in ix],common_ref)}
    result["by_third"] = []
    for j in range(3):
        sl = slice(len(te)*j//3,len(te)*(j+1)//3)
        result["by_third"].append(metrics(pred[sl],[{k for k,_ in r} for r in testtruth[sl]]))
    report = {"schema":"megalo-score-check/0.1.0","inputs":SHA,"parent_manifest_sha256":PARENT,
              "old_payload_sha256":BASELINE,"model_sha256":digest(frozen),"score":meta,
              "note_events":len(notes),"percussion_events":sum(n.channel==9 for n in notes),
              "by_channel":{str(c):{"note_events":sum(n.channel==c for n in notes),
                                  "programs":sorted({n.program for n in notes if n.channel==c})}
                            for c in sorted({n.channel for n in notes})},
              "training_alignment":lags,"evaluation_clock_check":calibration_lags(notes,levels,194,280),
              "split_seconds":SPLITS,"window_counts":{k:len(v) for k,v in sets.items()},
              "thresholds":[nt,pt],"same_centers":comparison,"test":result,
              "implementation_sha256":{p.name:digest(p.read_bytes()) for p in
                 (Path(__file__),Path(__file__).with_name("megalo_reference.py"),
                  PROJECT_ROOT/"src"/"note_map.py", PROJECT_ROOT/"src"/"music_map.py")}}
    for ext in (".mid",".middt"):
        read_pinned(BASE.with_suffix(ext),SHA[ext],4<<20)
    with WavReader(BASE.with_suffix(".wav")) as wav:
        require(wav.hash_source()==SHA[".wav"],"WAV changed before publication")
    with (out/"report.json").open("x") as f:
        json.dump(report,f,sort_keys=True,indent=2,allow_nan=False)
        f.write("\n")
    return report


if __name__ == "__main__":
    import argparse
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output",type=Path,help="new directory below timelines/megalo_score_20261118")
    r = run(parser.parse_args().output)
    print(json.dumps(r["same_centers"],indent=2))
