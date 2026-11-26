"""Bounded work-family transfer benchmark; fit, apply, then grade the sealed model."""
import argparse
from collections import Counter, defaultdict
import hashlib
import json
import math
from pathlib import Path
from statistics import mean, median

from scripts.megalo_benchmark import GRID, fit, metrics, ridge, unpack
from scripts.megalo_reference import require
from scripts.panel_audio import AUDIO, CHROM, NAMES, ROOT, TEST, TRAIN, inputs, load_spectra, paths, sha
from scripts.panel_reference import active, check_clock, chroma_clock, paired
from src.note_map import HI, LO, OFFSETS, candidates, extract, read_model, scores, validate_model
from src.policy import PROJECT_ROOT
from src.timeline import TimelineReader, canonical_json

BASE_MODEL = PROJECT_ROOT/"timelines"/"megalo_score_20261118"/"calibration"/"model.json"
BASE_DIGEST = "4405e5f74653a1170754054f2d24cfa5f1b5f55387d95c0f6776904c621900dd"
REGISTERS = ((24,48),(48,60),(60,72),(72,104))
MODEL_PATH = ROOT/"model.json"


def put(path, obj):
    with path.open("x", encoding="utf-8") as f:
        json.dump(obj,f,sort_keys=True,indent=2,allow_nan=False)
        f.write("\n")


def annotations(name):
    expected = inputs()[name]
    blobs = []
    for ext in ("mid","middt"):
        p = AUDIO/(name+"."+ext)
        require(p.stat().st_size<=4<<20,"oversized score")
        data = p.read_bytes()
        require(hashlib.sha256(data).hexdigest()==expected[ext],"score identity")
        blobs.append(data)
    return paired(*blobs)


def preflight(name):
    m = json.loads((ROOT/name/"audio.json").read_bytes())
    n,meta = annotations(name)
    source,pkg = paths(name)
    with TimelineReader.for_experiment(pkg,expected_manifest_sha256=m["combined_manifest_sha256"]) as reader:
        reader.verify_source(source)
        levels = [x[0] for x in reader.iter_rows(reader.track_id("rhythm_level"))]
        pitch_clock = chroma_clock(n,meta["drum_tracks"],reader)
        onset_clock = check_clock(n,levels,.01)
    drums = set(meta["drum_tracks"])
    score_end=max(x[1] for x in n)
    return n, {"audio":m, "score":meta,"score_end_seconds":score_end,"note_ons":len(n),
               "drum_note_ons":sum(x[2] in drums for x in n),
               "score_programs":sorted({x[5] for x in n if x[2] not in drums and x[5] is not None}),
               "onset_clock":onset_clock,"chroma_clock":pitch_clock}


def axes(m):
    rate = m["source"]["sample_rate_hz"]
    starts = range(m["first"],m["first"]+m["count"]*m["hop"],m["hop"])
    return starts, [(s+m["width"]//2)/rate for s in starts]


def dev_rows(name):
    notes,info = preflight(name)
    m,x = load_spectra(name)
    starts,times = axes(m)
    y = active(notes,info["score"]["drum_tracks"],times,0)
    limit = info["score_end_seconds"]
    if name==CHROM[0]:
        require(all(b["qualified"] for b in info["chroma_clock"]["blocks"][:2]),"single-voice clock")
        limit *= 2/3
    else:
        require(info["chroma_clock"]["qualified"],"Megalo clock")
    fitrows,devrows = [],[]
    rate = m["source"]["sample_rate_hz"]
    for i,s in enumerate(starts):
        end=s+m["width"]
        if end>limit*rate or s//(5*rate)!=(end-1)//(5*rate):
            continue
        if s//(5*rate)%4==3:
            devrows.append((x[i],y[i]))
        elif name==CHROM[0] or i%2==0:
            fitrows.append((x[i],y[i]))
    return fitrows,devrows


def pooled(rows):
    weights={}
    for low,high in REGISTERS:
        columns=[[] for _ in range(1+len(OFFSETS))]
        labels=[]
        for i,(x,active_pairs) in enumerate(rows):
            present={k for k,_ in active_pairs}
            for k in range(low,high):
                pos=k in present
                if not pos and (k+i)%4:
                    continue
                columns[0].append(1.)
                for col,d in zip(columns[1:],OFFSETS):
                    col.append(x[k+d])
                labels.append(float(pos))
        coef,=ridge(columns,[labels])
        for k in range(low,high):
            weights[k]=coef
    return weights


def train():
    meg,meg_dev=dev_rows(TRAIN[0])
    scale,scale_dev=dev_rows(TRAIN[1])
    model,priors=fit([x for x,_ in meg],[y for _,y in meg])
    for k,coef in pooled(meg+scale).items():
        model["keys"].setdefault(str(k),{})["any"]=coef
    dev_truth,dev_scores=[],[]
    for rows in (meg_dev,scale_dev):
        dev_truth.append([y for _,y in rows])
        dev_scores.append([scores(x,model) for x,_ in rows])
    def pitch_f1(th):
        return mean(metrics(unpack(rows,th,.35)[0],[{k for k,_ in y} for y in ys])["f1"]
                    for rows,ys in zip(dev_scores,dev_truth))
    nt=max(GRID,key=pitch_f1)
    pt=max(GRID,key=lambda th:metrics(unpack(dev_scores[0],nt,th)[1],dev_truth[0])["f1"])
    model.update(note_threshold=nt,program_threshold=pt,training_audio_sha256=[inputs()[n]["wav"] for n in TRAIN],
                 pitch_registers=REGISTERS)
    validate_model(model)
    with MODEL_PATH.open("xb") as f:
        f.write(canonical_json(model))
    locked,digest=read_model(MODEL_PATH)
    require(locked["note_threshold"]==nt,"model readback")
    put(ROOT/"fit.json",{"model_sha256":digest,"plan_sha256":sha(PROJECT_ROOT/"SCORE_TRANSFER_PLAN.md"),
                         "priors":priors,"fit_windows":[len(meg),len(scale)],
                         "selection_windows":[len(meg_dev),len(scale_dev)],"thresholds":[nt,pt]})
    print("Locked model",digest,flush=True)


def apply(name):
    meta = json.loads((ROOT/name/"audio.json").read_bytes())
    source,pkg=paths(name)
    output=extract(pkg,source,MODEL_PATH,ROOT/name/"notes")
    require(output["rows"]==meta["count"] and output["parent_manifest_sha256"]==meta["combined_manifest_sha256"],
            "standalone map input changed")
    print("Published",name,output["rows"],flush=True)


def profile(x,key):
    v=[x[key+d] for d in (0,12,19,24,28,31)]
    center=mean(v)
    return [a-center for a in v]


def templates(name):
    notes,info=annotations(name)
    m,rows=load_spectra(name)
    rate=m["source"]["sample_rate_hz"]
    starts,_=axes(m)
    groups=defaultdict(list)
    for i,s in enumerate(starts):
        a,b=s/rate,(s+m["width"])/rate
        if b>max(x[1] for x in notes)*2/3:
            break
        keys=[n[4] for n in notes if n[0]<=a and n[1]>=b]
        if len(keys)==1:
            groups[keys[0]].append(profile(rows[i],keys[0]))
    return {k:[median(col) for col in zip(*observations)] for k,observations in groups.items()}


def timbre_test():
    bank=templates(CHROM[0])
    notes,meta=annotations(CHROM[1])
    piano,electric=(meta["track_names"].index(label) for label in ("Piano","E Piano"))
    m,rows=load_spectra(CHROM[1])
    rate=m["source"]["sample_rate_hz"]
    groups={"piano_lower":[0,0],"piano_higher":[0,0]}
    starts,_=axes(m)
    for i,s in enumerate(starts):
        a,b=s/rate,(s+m["width"])/rate
        sounding=[n for n in notes if n[0]<b and n[1]>a]
        if len(sounding)!=2 or not all(n[0]<=a and b<=n[1] for n in sounding):
            continue
        keys={n[2]:n[4] for n in sounding}
        if set(keys)!={piano,electric} or keys[piano]==keys[electric] or not set(keys.values())<=bank.keys():
            continue
        def distance(key):
            return math.dist(profile(rows[i],key),bank[key])
        left,right=distance(keys[piano]),distance(keys[electric])
        counts=groups["piano_lower" if keys[piano]<keys[electric] else "piano_higher"]
        counts[0]+=int(left<right) + .5*int(left==right)
        counts[1]+=1
    return {"template_keys":len(bank),"correct_and_total":groups,
            "balanced_accuracy":mean(ok/n for ok,n in groups.values()) if all(n for _,n in groups.values()) else None}


def grade(name, baseline, model, priors):
    notes,info=preflight(name)
    m,x=load_spectra(name)
    starts,times=axes(m)
    folder=ROOT/name/"notes"
    manifest=json.loads((folder/"manifest.json").read_bytes())
    raw=(folder/"music.json").read_bytes()
    require(hashlib.sha256(raw).hexdigest()==manifest["payload_sha256"] and
            manifest["model_sha256"]==sha(MODEL_PATH) and manifest["parent_manifest_sha256"]==m["combined_manifest_sha256"]
            and manifest["source"]==m["source"],"map readback mismatch")
    rows=json.loads(raw)["windows"]
    require(len(rows)==len(x),"map length mismatch")
    for s,observation,(left,right,hits) in zip(starts,x,rows,strict=True):
        require([left,right]==[s,s+m["width"]] and
                candidates(scores(observation,model),model["note_threshold"],model["program_threshold"])==hits,
                "cached audio and standalone WAV disagree")
    info["replayed_windows"]=len(rows)
    info["map_payload_sha256"]=manifest["payload_sha256"]
    if not info["chroma_clock"]["qualified"]:
        return info
    ref=active(notes,info["score"]["drum_tracks"],times,0.)
    idx=[i for i,s in enumerate(starts) if s+m["width"]<=info["score_end_seconds"]*m["source"]["sample_rate_hz"]]
    y=[ref[i] for i in idx]
    truth=[{k for k,_ in v} for v in y]
    truth_program=all(p is not None for v in y for _,p in v)
    old,old_pg=unpack([scores(x[i],baseline) for i in idx],baseline["note_threshold"],baseline["program_threshold"])
    pred=[{k for k,_ in rows[i][2]} for i in idx]
    pairs=[{(k,p) for k,ps in rows[i][2] for p in ps} for i in idx]
    shift=round(7*m["source"]["sample_rate_hz"]/m["hop"])
    info["scores"]={"centers":len(idx),"baseline":metrics(old,truth),"candidate":metrics(pred,truth),
                    "seven_second_rotation":metrics(pred[shift:]+pred[:shift],truth)}
    if truth_program:
        prior=[{(k,priors[k]) for k in hit if k in priors} for hit in pred]
        info["scores"]["joint"]={"candidate":metrics(pairs,y),"baseline":metrics(old_pg,y),
                                 "pitch_prior":metrics(prior,y)}
    return info


def evaluate():
    model,digest=read_model(MODEL_PATH)
    baseline,base_digest=read_model(BASE_MODEL)
    frozen=json.loads((ROOT/"fit.json").read_bytes())
    require(digest==frozen["model_sha256"] and base_digest==BASE_DIGEST and
            frozen["plan_sha256"]==sha(PROJECT_ROOT/"SCORE_TRANSFER_PLAN.md"),"frozen inputs changed")
    priors={int(k):v for k,v in frozen["priors"].items()}
    records={}
    for name in NAMES:
        records[name]=grade(name,baseline,model,priors)
        for ext,expected in inputs()[name].items():
            require(sha(AUDIO/(name+"."+ext))==expected,"original changed")
    works=[name for name in TEST[1:] if "scores" in records[name]]
    differences=[records[n]["scores"]["candidate"]["f1"]-records[n]["scores"]["baseline"]["f1"] for n in works]
    return {"schema":"mfl-score-transfer/1","model_sha256":digest,"baseline_sha256":base_digest,
            "works":records,"timbre_assignment":timbre_test(),"independent_qualified":works,
            "mean_pitch_delta":mean(differences) if works else None,
            "pitch_criterion":len(works)>=2 and sum(d>0 for d in differences)>len(works)/2 and mean(differences)>0}


if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("stage",choices=("fit","apply","grade","verify"))
    parser.add_argument("names",nargs="*")
    args=parser.parse_args()
    if args.stage=="fit":
        train()
    elif args.stage=="apply":
        for name in args.names or NAMES:
            require(name in NAMES,"unknown source")
            apply(name)
    else:
        report=evaluate()
        if args.stage=="grade":
            put(ROOT/"report.json",report)
        else:
            require(json.loads((ROOT/"report.json").read_bytes())==json.loads(json.dumps(report)),"receipt differs")
        print("Equal-work pitch delta",report["mean_pitch_delta"],"criterion",report["pitch_criterion"])
