"""Track-aware score annotations and independent onset-clock checks for the paired panel."""
from collections import Counter, defaultdict, deque
from statistics import median
import math

from scripts.megalo_reference import require, smf, text_export


def paired(mid, middt):
    events,names,ppq = smf(mid,tracked=True)
    text = text_export(middt,tracked=True)
    require(len(events)==len(text), "different score event counts")
    error = 0.
    for (t,event,track),(s,other) in zip(events,text):
        require(event==other, "different score messages")
        error = max(error,abs(t-s))
    require(error<1e-6, "different score clocks")
    ports = defaultdict(int)
    programs, pending = {}, defaultdict(deque)
    notes, bend, extra_off = [], Counter(), Counter()
    for t,event,track in events:
        tag = event[0]
        if tag=="port":
            ports[track] = event[1]
        elif tag=="pg":
            programs[ports[track],event[1]] = event[2]
        elif tag=="bend":
            bend[event[2]] += 1
        elif tag=="note":
            _,ch,key,velocity = event
            q = pending[track,ch,key]
            if velocity:
                pg = programs.get((ports[track],ch))
                q.append((t,pg))
            elif q:
                start,pg = q.popleft()
                notes.append((start,t,track,ch,key,pg))
            else:
                extra_off[track] += 1
    require(not any(pending.values()),"score has unreleased keys")
    drums = [i for i,name in enumerate(names) if name.strip().lower() in
             ("drums","percussion","drum set","drums ch 10")]
    return sorted(notes,key=lambda row:row[0]), {"track_names":names,"drum_tracks":drums,
        "ticks_per_quarter":ppq,"events_compared":len(events),"max_seconds_error":error,
        "unmatched_releases":dict(extra_off),"pitchwheel_counts":dict(bend)}


def active(notes,drums,times,lag):
    changes=[]
    for a,b,tr,ch,k,p in notes:
        if tr not in drums and a<b:
            changes.extend(((a+lag,1,k,p),(b+lag,-1,k,p)))
    changes.sort(key=lambda x:(x[0],x[1]))
    playing,rows,idx = Counter(),[],0
    for t in times:
        while idx<len(changes) and changes[idx][0]<=t:
            _,sign,k,p=changes[idx]
            playing[k,p]+=sign
            if not playing[k,p]:
                del playing[k,p]
            idx+=1
        rows.append(set(playing))
    return rows


def check_clock(notes,levels,bucket_seconds):
    """Seek a constant delay in three disjoint thirds; silence at file boundaries is excluded."""
    duration = min(max(n[1] for n in notes),len(levels)*bucket_seconds)
    rise = [max(0.,math.log(.003+b)-math.log(.003+a)) for a,b in zip([0.]+levels,levels)]
    # Collapse doubled notes at the same 10 ms instant; orchestration cannot multiply a vote.
    bins = sorted({round(n[0]/bucket_seconds) for n in notes})
    reach = round(5/bucket_seconds)
    blocks = []
    for j in range(3):
        a = max(reach+1, round((j*duration/3)/bucket_seconds))
        b = min(len(rise)-reach-1,round(((j+1)*duration/3)/bucket_seconds))
        hits = [i for i in bins if a<=i<b]
        if len(hits)<4:
            return {"qualified":False,"reason":"insufficient onsets","blocks":blocks}
        vals = [sum(rise[i+d] for i in hits)/len(hits) for d in range(-reach,reach+1)]
        # On periodic exercises prefer the earliest absolute delay among near-equal peaks.
        best = max(vals)
        lag = min((d for d in range(-reach,reach+1) if vals[d+reach]>=.90*best),key=abs)
        blocks.append({"lag_bins":lag,"strength":vals[lag+reach]/max(1e-12,median(vals)),
                       "onsets":len(hits)})
    delays=[x["lag_bins"] for x in blocks]
    # Percussive subdivisions can give several strong lags. Report this diagnostic
    # separately from the zero-offset pitch-class check used for admission.
    ok = max(delays)-min(delays)<=5 and min(x["strength"] for x in blocks)>=1.25
    return {"qualified":ok,"lag_seconds":median(delays)*bucket_seconds,
            "blocks":blocks,"reason":"stable onset alignment" if ok else "inconsistent or weak onset alignment"}


def chroma_clock(notes,drums,reader):
    """Independent, zero-offset check on the native MFT pitch-class grid in each third."""
    from src.multiscale import PITCH_CLASSES
    rate = reader.manifest["source"]["sample_rate_hz"]
    tracks = [reader.iter_windows(reader.track_id("chroma_"+pc)) for pc in PITCH_CLASSES]
    audio,times = [],[]
    def unit(values):
        mean = sum(values)/12
        v = [x-mean for x in values]
        norm = math.sqrt(math.sumprod(v,v))
        return [x/norm for x in v] if norm>1e-10 else [0.]*12
    for frames in zip(*tracks,strict=True):
        a,b,_=frames[0]
        times.append((a+b)/(2*rate))
        audio.append(unit([math.sqrt(math.sumprod(row,row)/len(row)) for _,_,row in frames]))
    labels = active(notes,drums,times,0.)
    score = []
    for row in labels:
        classes = [0.]*12
        for key in {k for k,p in row}:
            classes[key%12]+=1
        score.append(unit(classes))
    end = min(max(x[1] for x in notes),times[-1])
    thirds=[]
    for j in range(3):
        idx = [i for i,t in enumerate(times) if j*end/3<=t<(j+1)*end/3 and
               15<=i<len(audio)-15 and any(score[i])]
        if len(idx)<10:
            return {"qualified":False,"blocks":thirds,"reason":"too few pitch-class frames"}
        sims = {lag:sum(math.sumprod(score[i],audio[i+lag]) for i in idx)/len(idx)
                for lag in range(-15,16)}
        null=median(v for lag,v in sims.items() if abs(lag)>=3)
        best=max(sims.values())
        thirds.append({"centers":len(idx),"zero_cosine":sims[0],"wrong_time_median":null,
                       "best_minus_zero":best-sims[0],"best_lag_seconds":max(sims,key=sims.get)*.2,
                       "qualified":sims[0]-null>=.035 and best-sims[0]<=.045})
    return {"qualified":all(x["qualified"] for x in thirds),"blocks":thirds}
