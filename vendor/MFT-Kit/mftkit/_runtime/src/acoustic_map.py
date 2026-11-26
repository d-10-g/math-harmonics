"""Windowed acoustic measurements derived from verified native-rate PCM."""

import hashlib
import math
import os

from .enriched import MAX_MAP
from .music_map import Spectrum
from .pcm import WavReader
from .policy import MAX_CHANNELS, MAX_ENRICHED_SECONDS, MAX_SAMPLE_RATE, MIN_SAMPLE_RATE, MflError, integer
from .timeline import (SUPPORTED_PRODUCERS, TimelineReader, _file, _hash, _keys, _new_output,
                       _provenance, canonical_json)


SCHEMA = "mfl-acoustic-signal-map/0.2.0"
LEGACY_SCHEMA = "mfl-acoustic-signal-map/0.1.0"
LEGACY_COLUMNS = (
    "spectral_centroid_hz",
    "spectral_bandwidth_hz",
    "spectral_rolloff85_hz",
    "spectral_flatness",
    "crest_factor_db",
    "stereo_balance",
    "stereo_correlation",
)
WIDTH_COLUMNS = ("stereo_width_low", "stereo_width_mid", "stereo_width_high")
COLUMNS = LEGACY_COLUMNS + WIDTH_COLUMNS
WINDOW_MS = 80
HOPS_PER_SECOND = 5
MIN_AC_RMS = 1e-6
ROLLOFF_FRACTION = 0.85
NUMERICAL_BACKEND = "python-int+complex-radix2+math-v1"
HZ_DECIMALS = 6
OTHER_DECIMALS = 9
WIDTH_EDGES = (30, 160, 2000)
MIN_BAND_RMS = 1e-6
LEGACY_PARAMETERS = {
    "minimum_window_ms": WINDOW_MS,
    "nominal_hops_per_second": HOPS_PER_SECOND,
    "fft_window": "periodic-hann",
    "dc_policy": "subtract-per-channel-mean-and-omit-dc-bin",
    "spectral_power": "channel-mean-one-sided",
    "min_ac_rms_full_scale": MIN_AC_RMS,
    "rolloff_power_fraction": ROLLOFF_FRACTION,
    "round_hz_decimals": HZ_DECIMALS,
    "round_other_decimals": OTHER_DECIMALS,
}
PARAMETERS = {
    **LEGACY_PARAMETERS,
    "stereo_width_band_edges_hz": list(WIDTH_EDGES),
    "stereo_width_min_band_rms_full_scale": MIN_BAND_RMS,
    "stereo_width_nyquist_inclusive": True,
    "stereo_width_statistic": "hann-mid-side-power-fraction",
}


def complete_windows(blocks, width, hop):
    """Yield complete sparse windows, advancing past unused source frames."""
    pending = []
    start = 0
    for offset, frames in blocks:
        end = offset + len(frames)
        while start < end:
            stop = start + width
            first = max(start, offset) - offset
            last = min(stop, end) - offset
            pending.extend(frames[first:last])
            if stop > end:
                break
            yield pending
            pending = []
            start += hop


def _spectral(fft, raw):
    # Each interior positive-frequency bin has a negative-frequency partner.
    power = [2 * v for v in raw[1:-1]] + [raw[-1]]
    mass = math.fsum(power)
    centroid = math.fsum(k * p for k, p in enumerate(power, 1)) / mass
    spread = math.sqrt(math.fsum((k - centroid) ** 2 * p for k, p in enumerate(power, 1)) / mass)
    cumulative = 0.0
    for rolloff, p in enumerate(power, 1):
        cumulative += p
        if cumulative >= ROLLOFF_FRACTION * mass:
            break
    flatness = 0.0
    if all(power):
        log_mean = math.fsum(map(math.log, power)) / len(power)
        flatness = min(1.0, math.exp(log_mean - math.log(mass / len(power))))
    hz_per_bin = fft.rate / fft.size
    return [round(centroid * hz_per_bin, HZ_DECIMALS), round(spread * hz_per_bin, HZ_DECIMALS),
            round(rolloff * hz_per_bin, HZ_DECIMALS), round(flatness, OTHER_DECIMALS)]


def _complex_power(value):
    return value.real * value.real + value.imag * value.imag


def _stereo_spectrum(fft, centered, divisor):
    """Reuse one transform per channel for pooled spectrum and mid/side ratios."""
    left, right = (fft.transform(samples, divisor) for samples in zip(*centered))
    n = fft.size
    nyquist = n // 2
    pooled = [(_complex_power(left[k]) + _complex_power(right[k])) / 2
              for k in range(nyquist + 1)]
    bounds = [(hz * n + fft.rate - 1) // fft.rate for hz in WIDTH_EDGES] + [nyquist + 1]
    # Sum/difference spectra are twice the mid/side amplitudes. Include
    # their factor of four in the absolute floor, where it does not cancel.
    floor = 4 * (3 / 8) * n**2 * MIN_BAND_RMS**2
    widths = []
    for first, last in zip(bounds, bounds[1:]):
        mid = math.fsum((1 if k == nyquist else 2) * _complex_power(left[k] + right[k])
                        for k in range(first, last))
        side = math.fsum((1 if k == nyquist else 2) * _complex_power(left[k] - right[k])
                         for k in range(first, last))
        total = mid + side
        widths.append(round(side / total, OTHER_DECIMALS) if total >= floor else None)
    return pooled, widths


def measure(fft, frames, divisor):
    """Measure one complete window of PCM integer tuples."""
    width = fft.size
    channels = tuple(zip(*frames))
    channel_sums = [sum(samples) for samples in channels]
    squares = [math.sumprod(samples, samples) for samples in channels]
    # Multiplying by width keeps every mean-subtracted moment exact in PCM units.
    ac = [width * square - total**2 for square, total in zip(squares, channel_sums)]
    scaled_divisor = width * divisor
    ac_floor = MIN_AC_RMS**2 * scaled_divisor**2
    total_ac = sum(ac)
    active = total_ac >= len(channels) * ac_floor
    spectrum = [None] * 4
    widths = [None] * len(WIDTH_COLUMNS)
    if active:
        centered = [tuple(width * v - total for v, total in zip(frame, channel_sums))
                    for frame in frames]
        if len(channels) == 2:
            raw, widths = _stereo_spectrum(fft, centered, scaled_divisor)
        else:
            raw = fft.powers(centered, scaled_divisor)
        spectrum = _spectral(fft, raw)

    crest = None
    raw_energy = sum(squares)
    if raw_energy:
        peak = max(abs(value) for samples in channels for value in samples)
        crest = round(10 * math.log10(peak**2 * width * len(channels) / raw_energy), OTHER_DECIMALS)

    balance = correlation = None
    if len(channels) == 2:
        left, right = ac
        if active:
            balance = round((right - left) / total_ac, OTHER_DECIMALS)
        if min(ac) >= ac_floor:
            cross = width * math.sumprod(*channels) - math.prod(channel_sums)
            similarity = cross / math.sqrt(left * right)
            correlation = round(max(-1.0, min(1.0, similarity)), OTHER_DECIMALS)
    return [*spectrum, crest, balance, correlation, *widths]


def validate_descriptor(desc):
    """Validate acoustic metadata after matching its source and parent to the MFT."""
    _keys(desc, "schema source parent_manifest_sha256 analysis grid columns parameters payload_sha256 rows",
          "acoustic map descriptor")
    version = desc["schema"]
    if version not in (LEGACY_SCHEMA, SCHEMA):
        raise MflError("unsupported acoustic map schema")
    columns = COLUMNS if version == SCHEMA else LEGACY_COLUMNS
    if desc["columns"] != list(columns):
        raise MflError("invalid acoustic map schema or columns")
    required = PARAMETERS if version == SCHEMA else LEGACY_PARAMETERS
    parameters = desc["parameters"]
    _keys(parameters, " ".join(required), "acoustic map parameters")
    if any(type(parameters[key]) is not type(value) or parameters[key] != value
           for key, value in required.items()):
        raise MflError("invalid acoustic map parameters")
    if version == SCHEMA and any(type(hz) is not int for hz in parameters["stereo_width_band_edges_hz"]):
        raise MflError("invalid stereo width band edges")
    _hash(desc["parent_manifest_sha256"], "acoustic map parent")
    _hash(desc["payload_sha256"], "acoustic map payload")
    analysis = desc["analysis"]
    _keys(analysis, "software software_version code_sha256 python_implementation "
          "python_version platform machine numerical_backend", "acoustic map analysis")
    _hash(analysis["code_sha256"], "acoustic map code")
    if (analysis["software"] != "mfl" or analysis["software_version"] not in SUPPORTED_PRODUCERS
            or analysis["numerical_backend"] != NUMERICAL_BACKEND):
        raise MflError("unsupported acoustic map analysis provenance")
    for key in ("python_implementation", "python_version", "platform", "machine"):
        if type(analysis[key]) is not str or not 1 <= len(analysis[key]) <= 128:
            raise MflError(f"invalid acoustic map {key}")
    source = desc["source"]
    _keys(source, "sha256 sample_rate_hz frame_count channels encoding", "acoustic map source")
    _hash(source["sha256"], "acoustic map source")
    integer(source["channels"], "acoustic map source channels", 1, MAX_CHANNELS)
    rate = integer(source["sample_rate_hz"], "acoustic map sample rate", MIN_SAMPLE_RATE, MAX_SAMPLE_RATE)
    length = integer(source["frame_count"], "acoustic map source frames", 0, rate * MAX_ENRICHED_SECONDS)
    width = 1 << (((rate * WINDOW_MS + 999) // 1000) - 1).bit_length()
    hop = (rate + HOPS_PER_SECOND // 2) // HOPS_PER_SECOND
    grid = desc["grid"]
    if type(grid) is not list or grid != [width, hop] or any(type(value) is not int for value in grid):
        raise MflError("acoustic map grid differs from the source clock")
    rows = max(0, 1 + (length - width) // hop)
    integer(desc["rows"], "acoustic map rows", rows, rows)


def validate_windows(desc, payload):
    """Validate a decoded acoustic payload against its verified descriptor."""
    _keys(payload, "windows", "acoustic map payload")
    windows = payload["windows"]
    if type(windows) is not list or len(windows) != desc["rows"]:
        raise MflError("acoustic map row count differs from its grid")
    channels = desc["source"]["channels"]
    nyquist = desc["source"]["sample_rate_hz"] / 2
    crest_limit = round(10 * math.log10(channels * desc["grid"][0]), OTHER_DECIMALS)
    limits = [(0, nyquist)] * 3 + [(0, 1), (0, crest_limit), (-1, 1), (-1, 1)]
    if desc["schema"] == SCHEMA:
        limits.extend([(0, 1)] * len(WIDTH_COLUMNS))
    for row in windows:
        if type(row) is not list or len(row) != len(limits):
            raise MflError("invalid acoustic map row layout")
        for value, (low, high) in zip(row, limits):
            if value is not None and (type(value) not in (int, float) or not low <= value <= high):
                raise MflError("invalid acoustic map measurement value")
        centroid, bandwidth, rolloff, flatness, crest, balance, correlation, *widths = row
        available = centroid is not None
        if (any((value is not None) != available for value in (bandwidth, rolloff, flatness))
                or (balance is not None) != (channels == 2 and available)
                or (balance is None and correlation is not None)
                or (balance is None and any(value is not None for value in widths))
                or (available and crest is None)):
            raise MflError("inconsistent acoustic map missing values")


def extract(package, source, output):
    with TimelineReader.for_experiment(package) as reader, WavReader(source, allow_float=True) as wav:
        metadata = reader.manifest["source"]
        rate, length = wav.info["sample_rate_hz"], wav.info["frame_count"]
        if length > rate * MAX_ENRICHED_SECONDS:
            raise MflError(f"acoustic map supports at most {MAX_ENRICHED_SECONDS} seconds")
        if {**wav.info, "sha256": wav.hash_source()} != metadata:
            raise MflError("acoustic map WAV does not match the combined MFT")
        fft = Spectrum(rate, minimum_ms=WINDOW_MS)
        hop = (rate + HOPS_PER_SECOND // 2) // HOPS_PER_SECOND
        divisor = 1 << (wav.analysis_bits - 1)
        windows = [measure(fft, frames, divisor)
                   for frames in complete_windows(wav.iter_frames(), fft.size, hop)]
        if wav.sha256 != metadata["sha256"]:
            raise MflError("WAV identity changed during acoustic extraction")
        data = {"windows": windows}
        payload = canonical_json(data)
        if len(payload) > MAX_MAP:
            raise MflError("acoustic map payload exceeds 32 MiB")
        provenance = _provenance()
        provenance["numerical_backend"] = NUMERICAL_BACKEND
        manifest = {"schema": SCHEMA, "source": metadata,
                    "parent_manifest_sha256": reader.manifest_sha256, "analysis": provenance,
                    "grid": [fft.size, hop], "columns": list(COLUMNS), "parameters": PARAMETERS,
                    "payload_sha256": hashlib.sha256(payload).hexdigest(), "rows": len(windows)}
        validate_descriptor(manifest)
        validate_windows(manifest, data)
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
