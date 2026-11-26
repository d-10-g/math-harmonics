"""Experimental at-most-two-note spectral fit for an explicitly supplied solo-note dictionary."""
import argparse
import hashlib
import json
import math
import os
import re
from pathlib import Path
from statistics import median

from scripts.megalo_reference import require
from scripts.panel_audio import CHROM, ROOT, inputs, load_spectra, sha
from scripts.score_transfer import annotations, axes, put, templates
from src.note_map import _read_calibration, compare_voice, geometry, spectra
from src.pcm import WavReader
from src.timeline import TimelineReader, _file, _new_output, _provenance, canonical_json

DICTIONARY=ROOT/"duet_dictionary.json"
FIRST,LAST=24,120


def unit(values):
    norm=math.sqrt(math.sumprod(values,values))
    return [v/norm for v in values] if norm else [0.]*len(values)


def amplitude(spectrum):
    return unit([math.expm1(v) for v in spectrum[FIRST:LAST]])


def build():
    name=CHROM[0]
    notes,_=annotations(name)
    m,x=load_spectra(name)
    starts,_=axes(m)
    rate=m["source"]["sample_rate_hz"]
    until=2*max(n[1] for n in notes)/3
    bank={}
    for i,s in enumerate(starts):
        a,b=s/rate,(s+m["width"])/rate
        if b>until:
            break
        overlaps=[n for n in notes if n[0]<b and n[1]>a]
        if len(overlaps)==1 and overlaps[0][0]<=a and overlaps[0][1]>=b:
            bank.setdefault(overlaps[0][4],[]).append(amplitude(x[i]))
    dictionary={"schema":"mfl-duet-dictionary/0.1.0","solo_label":"Piano",
                "source_sha256":inputs()[name]["wav"],"harmonics":templates(name),
                "atoms":{k:unit([median(col) for col in zip(*vs)]) for k,vs in bank.items()}}
    with DICTIONARY.open("xb") as f:
        f.write(canonical_json(dictionary))


def validate(d):
    require(type(d) is dict and set(d)=={"schema","solo_label","source_sha256","harmonics","atoms"}
            and d["schema"]=="mfl-duet-dictionary/0.1.0", "invalid duet schema")
    require(isinstance(d["source_sha256"],str) and re.fullmatch("[0-9a-f]{64}",d["source_sha256"])
            and type(d["solo_label"]) is str and 0<len(d["solo_label"])<=64 and d["solo_label"].isprintable(),
            "invalid dictionary identity")
    require(type(d["atoms"]) is dict and type(d["harmonics"]) is dict and
            2<=len(d["atoms"])<=80 and d["atoms"].keys()==d["harmonics"].keys(),"invalid dictionary coverage")
    for key,atom in d["atoms"].items():
        require(key in {str(k) for k in range(24,104)} and type(atom) is list and len(atom)==LAST-FIRST
                and all(type(v) in (int,float) and 0<=v<=1 for v in atom) and
                abs(math.sumprod(atom,atom)-1)<1e-8,"invalid unit atom")
        h=d["harmonics"][key]
        require(type(h) is list and len(h)==6 and all(type(v) in (int,float) and abs(v)<100 for v in h),
                "invalid harmonic profile")


class DuetFit:
    def __init__(self,atoms):
        self.atoms={int(k):v for k,v in atoms.items()}
        self.pairs=[]
        keys=sorted(self.atoms)
        for i,k in enumerate(keys):
            for l in keys[i+1:]:
                corr=math.sumprod(self.atoms[k],self.atoms[l])
                if 1-corr*corr>1e-8:
                    self.pairs.append((k,l,corr,1/(1-corr*corr)))

    def estimate(self,y):
        if not any(y):
            return []
        dots={k:math.sumprod(y,v) for k,v in self.atoms.items()}
        key=min(dots,key=lambda k:(-dots[k],k))
        best=single=dots[key]**2
        result=[key]
        for k,l,c,inverse in self.pairs:
            a=(dots[k]-c*dots[l])*inverse
            b=(dots[l]-c*dots[k])*inverse
            if min(a,b)<=0 or min(a,b)<.10*max(a,b):
                continue
            explained=a*dots[k]+b*dots[l]
            if explained>best and explained-single>=.02:
                best,result=explained,[k,l]
        return result if best>=.35 else []


def apply(package,source,dictionary,output):
    d,digest=_read_calibration(dictionary,validate)
    estimator=DuetFit(d["atoms"])
    with TimelineReader.for_experiment(package) as reader,WavReader(source, allow_float=True) as wav:
        reader.verify_source(source)
        width,hop,first=geometry(wav.info["sample_rate_hz"])
        rows=[]
        for start,x in spectra(wav):
            keys=estimator.estimate(amplitude(x)) if max(x)>=math.log(2) else []
            voice=compare_voice(x,[(k,[]) for k in keys],d["harmonics"])
            rows.append([start,start+width,keys,None if voice is None else voice["key"]])
        metadata=reader.manifest["source"]
        require(wav.sha256==metadata["sha256"],"WAV identity changed")
        payload=canonical_json({"windows":rows})
        manifest={"schema":"mfl-duet-map/0.1.0","source":metadata,"parent_manifest_sha256":reader.manifest_sha256,
                  "dictionary_sha256":digest,"solo_label":d["solo_label"],"rows":len(rows),"first":first,
                  "hop":hop,"width":width,"payload_sha256":hashlib.sha256(payload).hexdigest(),
                  "code_sha256":sha(Path(__file__)),"audio_code_sha256":_provenance()["code_sha256"]}
        reader.verify_source(source)
    fd=_new_output(output)
    try:
        for member,data in (("music.json",payload),("manifest.json",canonical_json(manifest))):
            with _file(member,fd,write=True) as f:
                f.write(data)
    finally:
        os.close(fd)
    return manifest


def grade():
    name=CHROM[1]
    notes,meta=annotations(name)
    piano,electric=(meta["track_names"].index(v) for v in ("Piano","E Piano"))
    path=ROOT/name/"duet_notes"
    manifest=json.loads((path/"manifest.json").read_bytes())
    require(sha(path/"music.json")==manifest["payload_sha256"] and sha(DICTIONARY)==manifest["dictionary_sha256"],
            "published duet map integrity")
    rate=manifest["source"]["sample_rate_hz"]
    count=correct=assigned=0
    for a,b,keys,which in json.loads((path/"music.json").read_bytes())["windows"]:
        overlap=[n for n in notes if n[0]*rate<b and n[1]*rate>a]
        if len(overlap)!=2 or not all(n[0]*rate<=a and n[1]*rate>=b for n in overlap):
            continue
        by_track={n[2]:n[4] for n in overlap}
        truth=set(by_track.values())
        if set(by_track)!={piano,electric} or len(truth)!=2:
            continue
        count+=1
        if truth==set(keys):
            correct+=1
            assigned+=which==by_track[piano]
    return {"eligible":count,"exact_pair":correct,"exact_pair_and_piano":assigned,"map":manifest}


if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    sub=parser.add_subparsers(dest="stage",required=True)
    for stage in ("build","grade","verify"):
        sub.add_parser(stage)
    scan=sub.add_parser("apply")
    scan.add_argument("package")
    for flag in ("source","dictionary","output"):
        scan.add_argument("--"+flag,required=True)
    args=parser.parse_args()
    if args.stage=="build":
        build()
    elif args.stage=="apply":
        print(apply(args.package,args.source,args.dictionary,args.output)["payload_sha256"])
    elif args.stage=="grade":
        put(ROOT/"duet_check.json",grade())
    else:
        require(grade()==json.loads((ROOT/"duet_check.json").read_bytes()),"duet grade differs")
