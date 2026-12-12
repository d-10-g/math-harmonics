"""Score-free attack and texture measurements on two native PCM grids."""
import hashlib
import math
import os
from statistics import median

from .music_map import Spectrum
from .enriched import MAX_MAP
from .pcm import WavReader
from .policy import MAX_ENRICHED_SECONDS, MflError
from .timeline import TimelineReader, _file, _new_output, _provenance, canonical_json

EDGES = (30, 120, 500, 2000, 6000, 16000)
HISTORY = 30     # previous short hops for background estimate
LOOK = 2         # short hops on each side for local maximum
REFRACTORY = 5   # minimum separation in short hops
FLOORS = {"flux": .015, "rise": .06}


def windows(wav, fft, hop):
    """Complete native windows; hashing includes any unused final frames."""
    divisor = 1 << (wav.analysis_bits - 1)
    pending = []
    for offset, frames in wav.iter_frames():
        start = offset - len(pending)
        pending.extend(frames)
        consumed = 0
        while len(pending) - consumed >= fft.size:
            power = fft.powers(pending[consumed:consumed + fft.size], divisor)
            yield start + consumed, power
            consumed += hop
        del pending[:consumed]


def bounds(fft):
    return [min(fft.size // 2, math.ceil(f * fft.size / fft.rate)) for f in EDGES]


def short_series(wav, fft, hop):
    edges = bounds(fft)
    norm = 2 / (.375 * fft.size**2)
    previous, last_level = None, 0.
    rows = []
    for _, power in windows(wav, fft, hop):
        rms = [math.sqrt(norm * sum(power[a:b])) for a, b in zip(edges, edges[1:])]
        level = math.log1p(1000 * math.hypot(*rms))
        # Compress each bin before differencing so one loud bass bin cannot mask a new high band.
        spectrum = [math.log1p(1000 * math.sqrt(norm * p)) for p in power[edges[0]:edges[-1]]]
        flux = 0.
        if previous is not None:
            delta = [max(0., v - u) for u, v in zip(previous, spectrum)]
            for a, b in zip(edges, edges[1:]):
                if b > a:
                    flux = max(flux, sum(delta[a-edges[0]:b-edges[0]]) / (b-a))
        rise = max(0., level - last_level) if previous is not None else 0.
        rows.append([*[round(v, 7) for v in rms], round(flux, 7), round(rise, 7)])
        previous, last_level = spectrum, level
    return rows


def attacks(values, floor, width, hop):
    found = []
    last = -REFRACTORY
    for i in range(LOOK, len(values) - LOOK):
        value = values[i]
        if i - last < REFRACTORY or value <= max(floor, 3 * median(values[max(0, i-HISTORY):i])):
            continue
        if value <= max(values[i-LOOK:i]) or value < max(values[i+1:i+1+LOOK]):
            continue
        found.append([i * hop + width // 2, (i + LOOK) * hop + width])
        last = i
    return found


def texture(power, fft, edges):
    lo, hi = edges[0], edges[-1]
    mass = sum(power[lo:hi])
    if mass * 2 / (.375 * fft.size**2) < 1e-10:
        return [None, None, []]
    weights = [x/mass for x in power[lo:hi]]
    entropy = -sum(w * math.log(w) for w in weights if w) / math.log(len(weights))
    # Half-open three-bin neighborhoods of accepted maxima never overlap.
    maxima = [j for j in range(lo+1, hi-1) if power[j] > power[j-1] and power[j] >= power[j+1]]
    cutoff = .001 * max(power[lo:hi])
    peaks, fraction = [], 0.
    for j in sorted(maxima, key=power.__getitem__, reverse=True):
        if any(abs(j-k) < 3 for k in peaks):
            continue
        if power[j] < cutoff:
            break
        peaks.append(j)
        fraction += sum(power[j-1:j+2]) / mass
        if len(peaks) == 4:
            break
    return [round(entropy, 6), round(fraction, 6), [round(j*fft.rate/fft.size, 2) for j in peaks]]


def extract(package, source, output, *, observer=None):
    with TimelineReader.for_experiment(package) as reader, WavReader(source, allow_float=True) as wav:
        meta = reader.manifest["source"]
        rate, length = wav.info["sample_rate_hz"], wav.info["frame_count"]
        if length > rate * MAX_ENRICHED_SECONDS:
            raise MflError(f"percussion map supports at most {MAX_ENRICHED_SECONDS} seconds")
        if {**wav.info, "sha256": wav.hash_source()} != meta:
            raise MflError("percussion WAV and combined MFT differ")
        short, long = Spectrum(rate, minimum_ms=20), Spectrum(rate, minimum_ms=80)
        fast, slow = (rate+50)//100, (rate+10)//20
        rows = short_series(wav, short, fast)
        if wav.sha256 != meta["sha256"]:
            raise MflError("WAV changed during attack analysis")
        edges = bounds(long)
        textures = [texture(power, long, edges) for _, power in windows(wav, long, slow)]
        if wav.sha256 != meta["sha256"]:
            raise MflError("WAV changed during texture analysis")
        data = {"short": rows, "texture": textures}
        for name, column in (("flux", -2), ("rise", -1)):
            data[name] = attacks([row[column] for row in rows], FLOORS[name], short.size, fast)
        payload = canonical_json(data)
        if len(payload) > MAX_MAP:
            raise MflError("percussion map exceeds 32 MiB")
        provenance = _provenance()
        provenance["numerical_backend"] = "python-complex-radix2+math-v1"
        manifest = {"schema": "mfl-percussion-map/0.1.0", "source": meta,
                    "parent_manifest_sha256": reader.manifest_sha256, "analysis": provenance,
                    "short_grid": [short.size, fast], "texture_grid": [long.size, slow],
                    "band_edges_hz": list(EDGES), "minimum_novelty": FLOORS,
                    "background_hops": HISTORY, "background_multiplier": 3,
                    "peak_lookahead_hops": LOOK, "refractory_hops": REFRACTORY,
                    "payload_sha256": hashlib.sha256(payload).hexdigest(),
                    "counts": {name: len(rows) for name, rows in data.items()}}
        if observer:
            observer(rows, manifest["payload_sha256"])
        reader.verify_source(source)
    directory = _new_output(output)
    try:
        with _file("music.json", directory, write=True) as handle:
            handle.write(payload)
        with _file("manifest.json", directory, write=True) as handle:
            handle.write(canonical_json(manifest))
    finally:
        os.close(directory)
    return manifest
