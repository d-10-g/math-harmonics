"""Audio-only application of a bounded, explicitly supplied spectral calibration."""
import hashlib
import math
import os
import re
import stat
from statistics import mean

from .music_map import Spectrum
from .pcm import WavReader
from .policy import MAX_ENRICHED_SECONDS, MflError
from .timeline import TimelineReader, _file, _new_output, _parse_manifest, _provenance, canonical_json

LO, HI = 24, 103
OFFSETS = (0, 12, 19, 24, 28, 31, -12, -19, -1, 1, 11, 13, 18, 20)
MODEL = "mfl-render-calibration/0.1.0"


def geometry(rate):
    def width(ms):
        return 1 << (((rate*ms+999)//1000)-1).bit_length()
    hop = (rate+10)//20
    # Nest the centers of the historical pitch grid on the corpus sample clocks.
    return width(160), hop, ((width(640)-width(160))//2) % hop


def spectra(wav, observer=None):
    """Yield start and log full-scale spectral amplitudes on a semitone grid."""
    rate = wav.info["sample_rate_hz"]
    if wav.info["frame_count"] > MAX_ENRICHED_SECONDS*rate:
        raise MflError(f"note map supports at most {MAX_ENRICHED_SECONDS} seconds")
    width, hop, skip = geometry(rate)
    fft = Spectrum(rate, minimum_ms=160)
    bins = []
    for key in range(HI+max(OFFSETS)+1):
        pos = 440*2**((key-69)/12)*width/rate
        bins.append((int(pos), pos % 1))
    pending = []
    for offset, frames in wav.iter_frames():
        discarded = min(skip, len(frames))
        skip -= discarded
        start = offset+discarded-len(pending)
        pending.extend(frames[discarded:])
        while len(pending) >= width:
            powers = fft.powers(pending[:width], 1 << (wav.analysis_bits-1))
            if observer is not None:
                observer(start, powers)
            values = []
            for j, frac in bins:
                amp = 0.
                if j+1 < len(powers):
                    amp = 4/width * math.sqrt((1-frac)*powers[j]+frac*powers[j+1])
                values.append(math.log1p(amp/.001))
            yield start, values
            del pending[:hop]
            start += hop


def validate_model(model):
    def need(value):
        if not value:
            raise MflError("unsupported spectral calibration model")
    need(type(model) is dict and model.get("schema") == MODEL)
    need(model.get("offsets") == list(OFFSETS) and type(model.get("keys")) is dict)
    for k in ("note_threshold", "program_threshold"):
        need(type(model.get(k)) in (int,float) and .01 <= model[k] <= 1)
    for name, models in model["keys"].items():
        need(name in {str(k) for k in range(LO,HI+1)} and type(models) is dict and "any" in models)
        for label, coef in models.items():
            need(label == "any" or label in {str(i) for i in range(128)})
            need(type(coef) is list and len(coef) == len(OFFSETS)+1 and
                 all(type(v) in (int,float) and math.isfinite(v) and abs(v)<1000 for v in coef))


def _read_calibration(path, validate):
    fd = os.open(path, os.O_RDONLY | os.O_NONBLOCK | os.O_NOFOLLOW)
    with os.fdopen(fd, "rb") as f:
        if not stat.S_ISREG(os.fstat(fd).st_mode):
            raise MflError("model must be a regular JSON file")
        raw = f.read((1<<20)+1)
    if len(raw) > 1<<20:
        raise MflError("model exceeds 1 MiB")
    try:
        model = _parse_manifest(raw)
        validate(model)
    except (ValueError, RecursionError, OverflowError) as exc:
        raise MflError("invalid spectral calibration JSON") from exc
    return model, hashlib.sha256(raw).hexdigest()


def read_model(path):
    return _read_calibration(path, validate_model)


def validate_voice(reference):
    fields = {"schema", "label", "partials", "profiles", "source_sha256"}
    if (type(reference) is not dict or set(reference) != fields
            or reference["schema"] != "mfl-harmonic-voice/0.1.0"
            or type(reference["label"]) is not str or not 1 <= len(reference["label"]) <= 64
            or not reference["label"].isprintable() or reference["partials"] != [1,2,3,4,5,6]
            or type(reference["source_sha256"]) is not str
            or not re.fullmatch("[0-9a-f]{64}", reference["source_sha256"])
            or type(reference["profiles"]) is not dict or not reference["profiles"]):
        raise MflError("invalid harmonic voice reference")
    supported = {str(k) for k in range(LO, HI+1)}
    for key, values in reference["profiles"].items():
        if (key not in supported or type(values) is not list or len(values) != 6
                or not all(type(v) in (float,int) and math.isfinite(v) and abs(v)<100 for v in values)):
            raise MflError("invalid harmonic voice profile")


def harmonic_profile(spectrum, key):
    values = [spectrum[key+d] for d in (0,12,19,24,28,31)]
    center = mean(values)
    return [v-center for v in values]


def compare_voice(spectrum, hits, profiles):
    if len(hits) != 2 or any(str(k) not in profiles for k,_ in hits):
        return None
    distances = [math.dist(harmonic_profile(spectrum,k),profiles[str(k)]) for k,_ in hits]
    if distances[0] == distances[1]:
        return None
    winner = 0 if distances[0] < distances[1] else 1
    return {"key":hits[winner][0],"distances":distances}


def scores(spectrum, model):
    if max(spectrum) < math.log(2):  # absolute .001 full-scale floor
        return {}
    result = {}
    for name, fits in model["keys"].items():
        k = int(name)
        x = [1.] + [spectrum[k+d] for d in OFFSETS]
        result[k] = {tag: math.sumprod(x, coef) for tag,coef in fits.items()}
    return result


def candidates(values, note_threshold, program_threshold):
    return [[k, sorted(int(tag) for tag,v in fits.items() if tag != "any" and v >= program_threshold)]
            for k,fits in sorted(values.items()) if fits["any"] >= note_threshold]


def extract(package, source, model_path, output, *, voice_reference=None, observer=None):
    model, digest = read_model(model_path)
    if voice_reference is not None:
        voice, voice_hash = _read_calibration(voice_reference,validate_voice)
    with TimelineReader.for_experiment(package) as reader, WavReader(source, allow_float=True) as wav:
        reader.verify_source(source)
        width, hop, first = geometry(wav.info["sample_rate_hz"])
        data = bytearray(b'{"windows":[')
        count = 0
        for start,spectrum in spectra(wav, observer):
            hits = candidates(scores(spectrum,model),model["note_threshold"],model["program_threshold"])
            window = [start,start+width,hits]
            if voice_reference is not None:
                window.append(compare_voice(spectrum,hits,voice["profiles"]))
            row = canonical_json(window)[:-1]
            if len(data) + bool(count) + len(row) + 3 > 32<<20:
                raise MflError("note map exceeds 32 MiB")
            if count:
                data.extend(b",")
            data.extend(row)
            count += 1
        data.extend(b"]}\n")
        metadata = reader.manifest["source"]
        if {**wav.info, "sha256":wav.sha256} != metadata:
            raise MflError("note-map source differs from combined MFT")
        provenance = _provenance()
        provenance["numerical_backend"] = "python-complex-radix2+linear-score-v1"
        manifest = {"schema":"mfl-calibrated-note-map/0.1.0","analysis":provenance,
                    "source":metadata,"parent_manifest_sha256":reader.manifest_sha256,
                    "model_sha256":digest,"payload_sha256":hashlib.sha256(data).hexdigest(),
                    "window_frames":width,"hop_frames":hop,"first_start":first,"rows":count}
        if voice_reference is not None:
            manifest.update(schema="mfl-calibrated-note-map/0.2.0",voice_reference_sha256=voice_hash,
                            reference_voice=voice["label"])
        reader.verify_source(source)
    directory = _new_output(output)
    try:
        for name,raw in (("music.json",data),("manifest.json",canonical_json(manifest))):
            with _file(name,directory,write=True) as f:
                f.write(raw)
    finally:
        os.close(directory)
    return manifest
