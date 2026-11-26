"""Offline, source-frame-indexed musical evidence derived from a WAV and combined MFT."""

from collections import Counter
import hashlib
import math
import os

from .enriched import MAX_MAP
from .pcm import WavReader
from .policy import MAX_ENRICHED_SECONDS, MflError
from .timeline import TimelineReader, _file, _new_output, _provenance, canonical_json

NAMES = ("C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B")
DIATONIC = (0, 2, 4, 5, 7, 9, 11)
MODES = ("Ionian", "Dorian", "Phrygian", "Lydian", "Mixolydian", "Aeolian", "Locrian")
BANDS_HZ = ((30, 160), (160, 2000), (2000, 8000))
CONTEXT_ROWS, REPEAT_ROWS, STRIDE = 32, 24, 8


def note_name(key):
    return NAMES[key % 12] + str(key // 12 - 1)


class Spectrum:
    """Native-rate radix-two FFT with a periodic Hann and power pooling across channels."""

    def __init__(self, rate, *, minimum_ms=640):
        self.rate = rate
        self.size = n = 1 << (((rate * minimum_ms + 999) // 1000) - 1).bit_length()
        self.hop = (rate + 2) // 4
        self.window = [.5 - .5 * math.cos(math.tau * j / n) for j in range(n)]
        reverse = [0] * n
        for j in range(1, n):
            reverse[j] = (reverse[j >> 1] >> 1) | ((j & 1) * (n >> 1))
        self.reverse = reverse
        self.roots = []
        half = 1
        while half < n:
            self.roots.append([complex(math.cos(-math.pi*j/half), math.sin(-math.pi*j/half))
                               for j in range(half)])
            half *= 2

    def transform(self, samples, divisor):
        """Return complex coefficients for a single tapered channel."""
        a = [samples[j] * self.window[j] / divisor for j in self.reverse]
        for roots in self.roots:
            half = len(roots)
            for start in range(0, self.size, 2 * half):
                for j, root in enumerate(roots, start):
                    first, product = a[j], a[j + half] * root
                    a[j], a[j + half] = first + product, first - product
        return a

    def powers(self, frames, divisor):
        power = [0.] * (self.size // 2 + 1)
        for samples in zip(*frames):
            a = self.transform(samples, divisor)
            for j in range(len(power)):
                z = a[j]
                power[j] += z.real*z.real + z.imag*z.imag
        return [v / len(frames[0]) for v in power]

    def measure(self, frames, divisor):
        n, rate = self.size, self.rate
        power = self.powers(frames, divisor)
        bands = []
        for lo, hi in BANDS_HZ:
            a, b = (math.ceil(f*n/rate) for f in (lo, hi))
            mass = sum(power[a:min(b, n//2)])
            bands.append(round(math.sqrt(2 * mass / (.375 * n*n)), 7))

        peaks = {}
        # Search one extra semitone at each edge, then enforce the note and tuning limits.
        lo = max(3, math.floor(440 * 2**((23-69)/12) * n/rate))
        hi = min(len(power)-3, math.ceil(440 * 2**((96-69)/12) * n/rate))
        for j in range(lo, hi):
            left, mid, right = power[j-1:j+2]
            if mid <= left or mid <= right or 16*mid < (.001*n)**2:
                continue
            if mid < 16 * (power[j-3] + power[j+3]) / 2:
                continue
            # Parabolic interpolation of log power near a resolved spectral maximum.
            l, r = math.log(max(left/mid, 1e-30)), math.log(max(right/mid, 1e-30))
            offset = .5 * (l-r) / (l+r)
            freq = (j + offset) * rate / n
            position = 69 + 12 * math.log2(freq / 440)
            key = round(position)
            cents = (position - key) * 100
            if not (24 <= key <= 95 and abs(cents) <= 40):
                continue
            amplitude = 4 * math.sqrt(mid * math.exp(.25 * (r-l) * offset)) / n
            if key not in peaks or amplitude > peaks[key][0]:
                peaks[key] = (amplitude, cents)

        selected = {}
        for start, stop in ((24, 48), (48, 96)):
            group = [(key, amp, cents) for key, (amp, cents) in peaks.items() if start <= key < stop]
            cutoff = max(.001, .12 * max((amp for _, amp, _ in group), default=0))
            for key, amp, cents in group:
                if amp >= cutoff:
                    selected[key] = (round(amp, 7), round(cents, 2))
        return bands, selected


def dominant(peaks, low, high):
    ranked = sorted(((amp, key) for key, (amp, _) in peaks.items() if low <= key < high),
                    reverse=True)
    if ranked and (len(ranked) == 1 or ranked[0][0] >= 1.5 * ranked[1][0]):
        return ranked[0][1]
    return None


def upper_profile(peaks):
    values = [0.] * 12
    for key, (amp, _) in peaks.items():
        if key >= 48:
            values[key % 12] = max(values[key % 12], amp)
    total = sum(values)
    return tuple(v/total for v in values) if total else tuple(values)


def chord(profile):
    candidates = []
    for root in range(12):
        for label, third in (("major", 4), ("minor", 3)):
            tones = [profile[(root + interval) % 12] for interval in (0, third, 7)]
            candidates.append((sum(tones), min(tones), NAMES[root] + " " + label))
    candidates.sort(reverse=True)
    mass, weakest, name = candidates[0]
    gap = mass - candidates[1][0]
    if mass >= .72 and weakest >= .10 and gap >= .10:
        return name
    return None


def modal_context(profiles, bass_keys):
    active = [p for p in profiles if any(p)]
    if len(active) < .75 * len(profiles) or not active:
        return None
    avg = [sum(col)/len(active) for col in zip(*active)]
    matches = []
    for root in range(12):
        pcs = tuple((root + k) % 12 for k in DIATONIC)
        matches.append((sum(avg[k] for k in pcs), min(avg[k] for k in pcs), pcs))
    matches.sort(reverse=True)
    mass, weakest, pcs = matches[0]
    if mass < .90 or weakest < .025 or mass - matches[1][0] < .05:
        return None
    counts = Counter(k % 12 for k in bass_keys if k is not None)
    reading = None
    if counts:
        bass, votes = counts.most_common(1)[0]
        if bass in pcs and votes >= .60 * len(profiles):
            reading = NAMES[bass] + " " + MODES[pcs.index(bass)]
    return {"pitch_classes": [NAMES[k] for k in pcs], "if_bass_is_tonic": reading}


def tv(a, b):
    return .5 * sum(abs(x-y) for x, y in zip(a, b))


def recurrences(profiles, starts, width):
    """Search earlier nonoverlapping blocks on a fixed grid, requiring order-specific agreement."""
    earlier, results = [], []
    for i in range(0, len(profiles) - REPEAT_ROWS + 1, STRIDE):
        block = profiles[i:i+REPEAT_ROWS]
        if not all(any(row) for row in block):
            continue
        avg = tuple(sum(col)/REPEAT_ROWS for col in zip(*block))
        if sum(tv(p, avg) for p in block)/REPEAT_ROWS < .10:
            continue
        best = None
        for j, other, center in earlier:
            if starts[j+REPEAT_ROWS-1] + width > starts[i]:
                continue
            dist = sum(tv(a, b) for a, b in zip(block, other))/REPEAT_ROWS
            # Compare to the same earlier block with all time order removed.
            gain = sum(tv(p, center) for p in block)/REPEAT_ROWS - dist
            if dist <= .22 and gain >= .07 and (best is None or dist < best[0]):
                best = (dist, j, gain)
        if best:
            dist, j, gain = best
            results.append({"earlier_start": starts[j], "later_start": starts[i],
                            "available": starts[i+REPEAT_ROWS-1]+width,
                            "distance": round(dist, 6), "gain_over_static": round(gain, 6)})
        earlier.append((i, block, avg))
    return results


def attack_period(values):
    """First strong autocorrelation peak on a 20 ms grid; silence and a lone hit abstain."""
    n = len(values)
    mean = sum(values)/n
    wave = [v-mean for v in values]
    energy = math.sumprod(wave, wave)
    if math.sqrt(energy/n) < .0001:
        return None
    scores = {k: math.sumprod(wave[:-k], wave[k:])/energy for k in range(9, 77)}
    peaks = [k for k in range(10, 76) if scores[k] > scores[k-1] and scores[k] >= scores[k+1]]
    threshold = max(.40, .90 * max((scores[k] for k in peaks), default=0))
    for k in peaks:
        if scores[k] >= threshold:
            return {"lag_bins": k, "correlation": round(scores[k], 6)}
    return None


def percussion(timeline, rate, length):
    bucket = (rate+25)//50
    bins = length//bucket
    count = bins//400
    output = [{"start": i*400*bucket, "available": (i+1)*400*bucket, "bands": {}}
              for i in range(count)]
    for band in ("low", "mid", "high"):
        maxima = [0.] * (400*count)
        for start, release, row in timeline.iter_windows(timeline.track_id("attack_"+band)):
            # An attack released exactly on the boundary belongs to the completed bucket.
            index = (release-1)//bucket
            if index < len(maxima) and start >= (index//400)*400*bucket:
                maxima[index] = max(maxima[index], math.sqrt(math.sumprod(row,row)/len(row)))
        for i, item in enumerate(output):
            window = maxima[400*i:400*(i+1)]
            item["bands"][band] = {"mean_peak_rise": round(sum(window)/400, 7),
                                    "period": attack_period(window)}
    return output


def extract(package, source, output):
    with TimelineReader.for_experiment(package) as reader, WavReader(source, allow_float=True) as wav:
        metadata = reader.manifest["source"]
        rate, length = wav.info["sample_rate_hz"], wav.info["frame_count"]
        if length > rate*MAX_ENRICHED_SECONDS:
            raise MflError(f"musical map supports at most {MAX_ENRICHED_SECONDS} seconds")
        if {**wav.info, "sha256": wav.hash_source()} != metadata:
            raise MflError("musical map WAV does not match the combined MFT")
        fft = Spectrum(rate)
        rows, starts, profiles, bass_keys = [], [], [], []
        pending = []
        divisor = 1 << (wav.analysis_bits-1)
        for offset, frames in wav.iter_frames():
            start = offset-len(pending)
            pending.extend(frames)
            while len(pending) >= fft.size:
                bands, peaks = fft.measure(pending[:fft.size], divisor)
                bass = dominant(peaks, 24, 48)
                upper = dominant(peaks, 60, 96)
                profile = upper_profile(peaks)
                starts.append(start)
                profiles.append(profile)
                bass_keys.append(bass)
                rows.append({"start": start, "available": start+fft.size, "band_rms": bands,
                             "peaks": [[note_name(k), *peaks[k]] for k in sorted(peaks)],
                             "bass": note_name(bass) if bass is not None else None,
                             "upper_voice": note_name(upper) if upper is not None else None,
                             "triad": chord(profile)})
                start += fft.hop
                del pending[:fft.hop]
        if wav.sha256 != metadata["sha256"]:
            raise MflError("WAV identity changed during musical extraction")
        contexts = []
        for i in range(0, len(rows)-CONTEXT_ROWS+1, STRIDE):
            end = i+CONTEXT_ROWS
            contexts.append({"start": starts[i], "available": starts[end-1]+fft.size,
                             "collection": modal_context(profiles[i:end], bass_keys[i:end])})
        attacks = percussion(reader, rate, length)
        repeats = recurrences(profiles, starts, fft.size)
        data = {"pitch_windows": rows, "contexts": contexts, "recurrences": repeats,
                "attack_windows": attacks}
        payload = canonical_json(data)
        if len(payload) > MAX_MAP:
            raise MflError("musical map payload exceeds 32 MiB")
        provenance = _provenance()
        provenance["numerical_backend"] = "python-complex-radix2+math-v1"
        manifest = {"schema": "mfl-musical-map/0.1.0", "source": metadata,
                    "parent_manifest_sha256": reader.manifest_sha256, "analysis": provenance,
                    "pitch_window_frames": fft.size, "pitch_hop_frames": fft.hop,
                    "band_edges_hz": BANDS_HZ, "attack_bucket_frames": (rate+25)//50,
                    "payload_sha256": hashlib.sha256(payload).hexdigest(),
                    "counts": {name: len(records) for name, records in data.items()}}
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
