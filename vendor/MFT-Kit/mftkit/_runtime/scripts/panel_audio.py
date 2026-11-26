"""Reproducible audio input preparation for the seven pinned score-panel sources."""
import argparse
from array import array
import hashlib
import json
import math
from pathlib import Path
import struct
import sys
import wave

from scripts.megalo_reference import require
from src.note_map import HI, OFFSETS, geometry, spectra
from src.pcm import WavReader
from src.policy import PROJECT_ROOT
from src.timeline import TimelineReader, analyze, canonical_json

ROOT = PROJECT_ROOT/"timelines"/"score_panel_20261118"
AUDIO = PROJECT_ROOT/"audio"
CHROM = ("chromatic_1_chan","chromatic_2_chan")
TRAIN = ("megalo_endeka",CHROM[0])
TEST = (CHROM[1],"march of the trolls","dmperc","neptune","squee")
NAMES = TRAIN + TEST
COLS = HI+max(OFFSETS)+1


def sha(path):
    with path.open("rb") as f:
        return hashlib.file_digest(f,"sha256").hexdigest()


def inputs():
    return json.loads((ROOT/"inputs.json").read_bytes())


def paths(name):
    if name in CHROM:
        return ROOT/name/"analysis.wav",ROOT/name/"combined.mft"
    return AUDIO/(name+".wav"), PROJECT_ROOT/"timelines"/"combined_20261118"/(name+".mft")


def float_copy(source, output, expected):
    # Accept only the exact native layout of the two pinned float exercise exports.
    require(source.stat().st_size <= 16<<20, "float exercise exceeds bound")
    raw = source.read_bytes()
    require(hashlib.sha256(raw).hexdigest()==expected and raw[:4]==b"RIFF" and
            raw[8:12]==b"WAVE" and int.from_bytes(raw[4:8],"little")==len(raw)-8,"float identity/header")
    pos, chunks = 12, {}
    while pos < len(raw):
        tag,n = struct.unpack_from("<4sI",raw,pos)
        require(tag in (b"fmt ",b"JUNK",b"data") and tag not in chunks and
                pos+8+n+(n&1)<=len(raw),"unexpected float chunk")
        chunks[tag] = memoryview(raw)[pos+8:pos+8+n]
        pos += 8+n+(n&1)
    require(chunks.get(b"fmt ")==struct.pack("<HHIIHHH",3,2,44100,352800,8,32,0) and
            b"data" in chunks and len(chunks[b"data"])%8==0,"unsupported float layout")
    data = bytearray()
    max_error = peak = 0.
    for (value,) in struct.iter_unpack("<f",chunks[b"data"]):
        require(math.isfinite(value) and -1 <= value <= 1,"nonfinite/overrange exercise")
        q = min(8388607,round(value*8388608))
        data.extend(q.to_bytes(3,"little",signed=True))
        max_error = max(max_error,abs(q/8388608-value))
        peak = max(peak,abs(value))
    with output.open("xb") as file, wave.open(file,"wb") as wav:
        wav.setparams((2,3,44100,0,"NONE","not compressed"))
        wav.writeframes(data)
    return {"original_sha256":expected,"pcm24_sha256":sha(output),"source_peak":peak,
            "maximum_absolute_error_full_scale":max_error,"frames":len(data)//6}


def prepare(name):
    expected = inputs()[name]
    folder = ROOT/name
    folder.mkdir(mode=0o700)
    source,package = paths(name)
    conversion = None
    if name in CHROM:
        conversion = float_copy(AUDIO/(name+".wav"),source,expected["wav"])
        analyze(source,package,profile="combined")
    else:
        require(sha(source)==expected["wav"],"original WAV identity changed")
    with TimelineReader.for_experiment(package) as reader, WavReader(source) as wav:
        reader.verify_source(source)
        rate = wav.info["sample_rate_hz"]
        width,hop,first = geometry(rate)
        count = 0
        digest = hashlib.sha256()
        with (folder/"spectra.f64").open("xb") as f:
            for start,row in spectra(wav):
                require(start==first+count*hop and len(row)==COLS,"spectral grid mismatch")
                data = struct.pack("<"+str(COLS)+"d",*row)
                f.write(data)
                digest.update(data)
                count+=1
        original = reader.manifest["source"]
        require(original["sha256"]==wav.sha256,"source changed during extraction")
        m = {"name":name,"input_sha256":expected,"conversion":conversion,"source":original,
             "combined_manifest_sha256":reader.manifest_sha256,"width":width,"hop":hop,"first":first,
             "count":count,"spectra_sha256":digest.hexdigest()}
        with (folder/"audio.json").open("xb") as f:
            f.write(canonical_json(m))
    print("Prepared",name,count,flush=True)


def load_spectra(name):
    folder = ROOT/name
    m = json.loads((folder/"audio.json").read_bytes())
    raw = (folder/"spectra.f64").read_bytes()
    require(len(raw)==m["count"]*COLS*8 and hashlib.sha256(raw).hexdigest()==m["spectra_sha256"],
            "cached spectrum integrity")
    values = array("d")
    values.frombytes(raw)
    if sys.byteorder=="big":
        values.byteswap()
    view = memoryview(values)
    return m, [view[i:i+COLS] for i in range(0,len(view),COLS)]


if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("names",nargs="+",choices=NAMES)
    for name in parser.parse_args().names:
        prepare(name)
