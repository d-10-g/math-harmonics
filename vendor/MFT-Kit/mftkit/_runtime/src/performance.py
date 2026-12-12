"""Finite-window musical estimates and confirmed pitch intervals for MFT 0.7."""

from array import array
from contextlib import ExitStack
import hashlib
import math
import os
import sys

from .note_map import geometry
from .policy import MflError, integer, MAX_ENRICHED_SECONDS
from .timeline import _file, _new_output, _regular_track, canonical_json

SCHEMA = "mfl-performance-map/0.1.0"
COLUMNS = [
    "on_frame",
    "off_frame",
    "on_available",
    "off_available",
    "key",
    "velocity",
    "attack_cents",
    "attack_strength",
]
CHORDS = {
    "major": (0, 4, 7),
    "minor": (0, 3, 7),
    "diminished": (0, 3, 6),
    "augmented": (0, 4, 8),
    "sus2": (0, 2, 7),
    "sus4": (0, 5, 7),
    "7": (0, 4, 7, 10),
    "maj7": (0, 4, 7, 11),
    "m7": (0, 3, 7, 10),
    "m7b5": (0, 3, 6, 10),
    "7sus4": (0, 5, 7, 10),
}
SHAPES = [
    (root, idx, tuple((root + n) % 12 for n in intervals))
    for root in range(12)
    for idx, intervals in enumerate(CHORDS.values(), 1)
]
PITCH = {
    "lead_midi": ("midi_key", 103),
    "lead_cents": ("cents", 50),
    "lead_strength": ("fraction", 1),
    "lead_velocity": ("midi_velocity", 127),
    "bass_midi": ("midi_key", 47),
    "bass_cents": ("cents", 50),
    "bass_strength": ("fraction", 1),
    "bass_velocity": ("midi_velocity", 127),
    "active_pitches": ("count", 6),
    "pitch_span": ("semitones", 79),
    "pitch_center": ("midi_key", 103),
    "pitch_spread": ("semitones", 40),
    "pitch_entropy": ("fraction", 1),
    "tuning_cents": ("cents", 50),
    "tuning_focus": ("fraction", 1),
    "tonal_fraction": ("fraction", 1),
    "chord_root": ("pitch_class", 11),
    "chord_quality": ("chord_index", 11),
    "chord_fit": ("fraction", 1),
    "chord_margin": ("fraction", 1),
}
RHYTHM = {
    "attack_strength": ("fraction", 1, 2, 1),
    "release_strength": ("fraction", 1, 2, 1),
    "attack_rate_hz": ("events_per_second", 21, 200, 10),
    "pulse_bpm": ("beats_per_minute", 200, 600, 25),
    "pulse_strength": ("fraction", 1, 600, 25),
    "pulse_phase": ("cycles", 1, 600, 25),
}
KINDS = [*PITCH, *RHYTHM]
CONTROLS = {
    "a4_hz": 440,
    "key_bounds": [24, 103],
    "bass_max_key": 47,
    "max_pitches": 6,
    "confirmation_rows": 2,
    "release_misses": 2,
    "chord_labels": list(CHORDS),
}


def short_width(rate):
    return 1 << (((rate * 20 + 999) // 1000) - 1).bit_length()


def definitions(source):
    rate = source["sample_rate_hz"]
    n, hop, skip = geometry(rate)
    bucket = (rate + 50) // 100
    for kind in KINDS:
        if kind in PITCH:
            unit, high = PITCH[kind]
            width, stride, first = n, hop, skip
            family = "harmonic-peaks"
        else:
            unit, high, size, step = RHYTHM[kind]
            width, stride, first = (
                short_width(rate) + (size - 1) * bucket,
                step * bucket,
                0,
            )
            family = "envelope-pulse"
        low = -50 if unit == "cents" else -1 if kind == "chord_root" else 0
        t = _regular_track(kind, width, stride, source)
        count = max(0, 1 + (source["frame_count"] - first - width) // stride)
        t["grid"].update(first_start_frame=first, count=count)
        t.update(
            shape=[count, 1],
            unit=unit,
            algorithm="mft-" + family + "-v1",
            normalization="native_units",
            channel_policy="pooled-channel-power",
            value_range=[low, high],
        )
        yield t


def velocity(amplitude):
    return max(1, min(127, round(127 + 40 * math.log10(amplitude))))


def peaks(power, rate, n):
    """Resolve local maxima, then discount harmonics of stronger lower partials."""
    top = min(len(power) - 3, math.ceil(3300 * n / rate))
    floor = (0.001 * n / 4) ** 2
    mass = sum(power[1:])
    candidates = {}
    if mass < floor:
        return [], 0.0
    for i in range(max(3, int(31 * n / rate)), top):
        m = power[i]
        if m < floor or m < 0.001 * mass or m <= power[i - 1] or m < power[i + 1]:
            continue
        if m < 5 * (power[i - 3] + power[i + 3]):
            continue
        l, r = (math.log(max(power[j] / m, 1e-25)) for j in (i - 1, i + 1))
        off = 0.5 * (l - r) / (l + r)
        hz = (i + off) * rate / n
        key_float = 69 + 12 * math.log2(hz / 440)
        key = round(key_float)
        amp = 4 * math.sqrt(m * math.exp(0.25 * (r - l) * off)) / n
        if 24 <= key <= 103 and (key not in candidates or amp > candidates[key][0]):
            candidates[key] = (amp, hz, i, 100 * (key_float - key))
    if not candidates:
        return [], 0.0
    best = max(a[0] for a in candidates.values())
    bins, chosen = set(), []
    for key, (amp, hz, i, cents) in sorted(candidates.items()):
        if amp < 0.085 * best:
            continue
        bins.update((i - 1, i, i + 1))
        # A partial that substantially exceeds its presumed fundamental may be a separate note.
        for _, lower, base, _ in chosen:
            multiple = round(hz / base)
            if (
                2 <= multiple <= 10
                and abs(hz - base * multiple) <= max(0.35 * rate / n, 0.012 * hz)
                and amp <= 1.15 * lower
            ):
                break
        else:
            chosen.append((key, amp, hz, cents))
    fraction = min(1.0, sum(power[i] for i in sorted(bins)) / mass)
    if fraction < 0.16:
        return [], fraction
    active = sorted((p for p in chosen if p[1] >= 0.15 * best), key=lambda p: -p[1])[:6]
    return active, fraction


def harmony(weights, bottom):
    if len(weights) < 3:
        return -1, 0, 0.0, 0.0
    matches = []
    for root, kind, tones in SHAPES:
        if all(t in weights for t in tones):
            fit = sum(weights[t] for t in tones)
            # Bass evidence breaks inversion ties but cannot supply missing chord tones.
            matches.append(
                (min(1.0, fit) * (0.94 + 0.06 * (bottom == root)), root, kind)
            )
    if not matches:
        return -1, 0, 0.0, 0.0
    matches.sort(reverse=True)
    score, root, kind = matches[0]
    margin = score - (matches[1][0] if len(matches) > 1 else 0.0)
    return (
        (root, kind, score, margin)
        if score >= 0.76 and margin >= 0.035
        else (-1, 0, score, margin)
    )


def measure(power, rate, n):
    selected, fraction = peaks(power, rate, n)
    values = dict.fromkeys(PITCH, 0)
    values.update(chord_root=-1, tonal_fraction=fraction)
    hits = {}
    if not selected:
        return values, hits
    total = sum(p[1] for p in selected)
    center = min(103.0, sum(k * a for k, a, _, _ in selected) / total)
    pc, vector = {}, 0j
    for key, amp, _, cents in selected:
        weight = amp / total
        pc[key % 12] = pc.get(key % 12, 0.0) + weight
        angle = math.tau * cents / 100
        vector += weight * complex(math.cos(angle), math.sin(angle))
        strength = min(1.0, fraction * amp / selected[0][1])
        voice = "lead" if key > 47 else "bass"
        vel = velocity(amp)
        if not values[voice + "_midi"]:
            for suffix, x in zip(
                ("midi", "cents", "strength", "velocity"), (key, cents, strength, vel)
            ):
                values[voice + "_" + suffix] = x
        hits[key] = (vel, cents, strength)
    values.update(
        active_pitches=len(hits),
        pitch_span=max(hits) - min(hits),
        pitch_center=center,
        pitch_spread=math.sqrt(
            sum(a * (k - center) ** 2 for k, a, _, _ in selected) / total
        ),
        pitch_entropy=max(
            0.0, -sum(v * math.log(v) for v in pc.values()) / math.log(12)
        ),
        tuning_cents=100 * math.atan2(vector.imag, vector.real) / math.tau
        if abs(vector) > 0.000001
        else 0.0,
        tuning_focus=min(1.0, abs(vector)),
    )
    (
        values["chord_root"],
        values["chord_quality"],
        values["chord_fit"],
        values["chord_margin"],
    ) = harmony(pc, min(hits) % 12)
    return values, hits


def pulse(envelope, rate, bucket):
    """Six seconds of onset evidence. Return a pulse candidate with end-anchored phase."""
    # Smooth adjacent attacks to tolerate timing jitter. Require repeated energy.
    x = [a + 2 * b + c for a, b, c in zip(envelope, envelope[1:], envelope[2:])]
    mu = sum(x) / len(x)
    x = [a - mu for a in x]
    energy = math.sumprod(x, x)
    if energy < 0.015:
        return 0.0, 0.0, 0.0

    def corr(lag):
        return math.sumprod(x[lag:], x[:-lag]) / energy

    scores = {k: corr(k) for k in range(31, 104)}
    candidates = []
    for k in range(32, 102):
        if scores[k] >= scores[k - 1] and scores[k] > scores[k + 1]:
            s = scores[k] + 0.5 * corr(2 * k) + 0.25 * corr(3 * k)
            candidates.append((s * (1 - 0.0016 * abs(k - 50)), -k))
    if not candidates:
        return 0.0, 0.0, 0.0
    score, neg = max(candidates)
    k = -neg
    if score < 0.32 or scores[k] < 0.15:
        return 0.0, 0.0, 0.0
    left, mid, right = scores[k - 1], scores[k], scores[k + 1]
    period = k + 0.5 * (left - right) / (left - 2 * mid + right)
    # Project the attack train onto the chosen period. Near cancellation means phase is ambiguous.
    v = 0j
    for i, a in enumerate(envelope):
        theta = (
            math.tau
            * (len(envelope) - 1 - i + short_width(rate) / (2 * bucket))
            / period
        )
        v += a * complex(math.cos(theta), math.sin(theta))
    phase = (math.atan2(v.imag, v.real) / math.tau) % 1
    return 60 * rate / (period * bucket), min(1.0, score / 1.75), phase


def rhythm_rows(rows, rate):
    bucket = (rate + 50) // 100
    attacks = array("d")
    releases = array("d")
    previous = None
    for row in rows:
        # Keep rises in the high bands even when a simultaneous bass note decays.
        current = [math.log1p(v / 0.002) for v in row[:5]]
        if previous is not None:
            differences = [b - a for a, b in zip(previous, current)]
            attacks.append(min(1.0, sum(max(0.0, x) for x in differences) / 6))
            releases.append(min(1.0, sum(max(0.0, -x) for x in differences) / 6))
        previous = current
    yield "attack_strength", attacks
    yield "release_strength", releases
    rates = array("d")
    for i in range(0, len(rows) - 199, 10):
        w = attacks[i : i + 199]
        count, last = 0, -5
        for j in range(1, len(w) - 1):
            if j - last >= 5 and w[j] > 0.055 and w[j] > w[j - 1] and w[j] >= w[j + 1]:
                last = j
                count += 1
        rates.append(count * rate / (200 * bucket))
    yield "attack_rate_hz", rates
    rows = [
        pulse(attacks[i : i + 599], rate, bucket) for i in range(0, len(rows) - 599, 25)
    ]
    for j, name in enumerate(("pulse_bpm", "pulse_strength", "pulse_phase")):
        yield name, array("d", (r[j] for r in rows))


class Performance:
    """A shared FFT observer. Keep bounded scalar arrays and at most twelve live voices."""

    def __init__(self, source):
        self.source = source
        self.rate = source["sample_rate_hz"]
        self.n, self.hop, self.first = geometry(self.rate)
        self.fields = {kind: array("d") for kind in PITCH}
        self.live = {}
        self.events = []

    def close_voice(self, key, off, available):
        first, last, attack, confirmed = self.live.pop(key)
        if confirmed:
            self.events.append(
                [
                    first + self.n // 2,
                    off,
                    first + self.n + self.hop,
                    available,
                    key,
                    *attack,
                ]
            )

    def observe(self, start, power):
        if start != self.first + len(self.fields["lead_midi"]) * self.hop:
            raise MflError("misaligned performance spectrum")
        values, hits = measure(power, self.rate, self.n)
        for name, value in values.items():
            self.fields[name].append(value)
        for k, (begin, last, attack, confirmed) in list(self.live.items()):
            if k not in hits and (not confirmed or start - last >= 2 * self.hop):
                self.close_voice(k, last + self.hop + self.n // 2, start + self.n)
        for k, (v, c, s) in hits.items():
            if k in self.live:
                begin, last, attack, confirmed = self.live[k]
                if not confirmed:
                    attack = [
                        max(v, attack[0]),
                        round((attack[1] + c) / 2, 3),
                        round((attack[2] + s) / 2, 6),
                    ]
                self.live[k] = (begin, start, attack, True)
            else:
                self.live[k] = (start, start, [v, c, s], False)

    def rhythm(self, rows, digest):
        self.fields.update(rhythm_rows(rows, self.rate))
        self.percussion = digest

    def finish(self, parent, folder):
        length = self.source["frame_count"]
        for k, (begin, last, _, _) in list(self.live.items()):
            off = (
                length
                if last + self.hop + self.n > length
                else last + self.hop + self.n // 2
            )
            self.close_voice(k, off, length)
        self.events.sort(key=lambda row: (row[0], row[4]))
        tracks = list(definitions(self.source))
        with ExitStack() as stack:
            fd = _new_output(folder)
            stack.callback(os.close, fd)
            for t in tracks:
                data = self.fields.pop(t["kind"])
                if len(data) != t["shape"][0]:
                    raise MflError("performance track length mismatch")
                if sys.byteorder != "little":
                    data.byteswap()
                t["file_sha256"] = hashlib.sha256(data).hexdigest()
                with _file(t["id"] + ".f64le", fd, write=True) as out:
                    out.write(data)
        payload = canonical_json({"notes": self.events})
        desc = descriptor(
            self.source,
            parent,
            tracks,
            self.percussion,
            len(self.events),
            hashlib.sha256(payload).hexdigest(),
        )
        return tracks, desc, payload


def descriptor(source, parent, tracks, percussion, count, digest):
    return {
        "schema": SCHEMA,
        "source": source,
        "parent_manifest_sha256": parent,
        "percussion_payload_sha256": percussion,
        "track_sha256": [t["file_sha256"] for t in tracks],
        "columns": COLUMNS,
        "parameters": CONTROLS,
        "rows": count,
        "payload_sha256": digest,
    }


def validate_tracks(source, parent, tracks, desc, percussion):
    from .timeline import _hash

    if source["frame_count"] > MAX_ENRICHED_SECONDS * source["sample_rate_hz"]:
        raise MflError("performance duration exceeds limit")
    if type(percussion) is not str:
        raise MflError("missing performance percussion source")
    for expected, t in zip(definitions(source), tracks, strict=True):
        if type(t) is not dict:
            raise MflError("invalid performance track")
        _hash(t.get("file_sha256"), "performance track")
        expected["file_sha256"] = t["file_sha256"]
        if canonical_json(t) != canonical_json(expected):
            raise MflError("invalid performance track descriptor")
    n = integer(desc.get("rows"), "performance notes", 0, tracks[0]["shape"][0] * 3)
    if canonical_json(desc) != canonical_json(
        descriptor(source, parent, tracks, percussion, n, desc["payload_sha256"])
    ):
        raise MflError("invalid performance map descriptor")


def validate_payload(desc, data):
    from .timeline import _keys

    _keys(data, "notes", "performance payload")
    if type(data["notes"]) is not list or len(data["notes"]) != desc["rows"]:
        raise MflError("invalid performance note count")
    src = desc["source"]
    length = src["frame_count"]
    n, hop, skip = geometry(src["sample_rate_hz"])
    previous, ends = (-1, -1), {}
    for row in data["notes"]:
        if type(row) is not list or len(row) != len(COLUMNS):
            raise MflError("invalid performance note shape")
        on, off, a, b, key, velocity, cents, strength = row
        for t in (on, off, a, b):
            integer(t, "note frame", 0, length)
        integer(key, "note key", 24, 103)
        integer(velocity, "velocity", 1, 127)
        if (
            not on < off
            or not a <= b
            or on < skip + n // 2
            or (on - skip - n // 2) % hop
            or a != on + n // 2 + hop
            or (off != length and ((off - on) % hop or off - on < 2 * hop))
            or b != min(length, off + n // 2 + hop)
            or (on, key) <= previous
            or ends.get(key, 0) > on
            or type(cents) not in (int, float)
            or not -50 <= cents <= 50
            or type(strength) not in (int, float)
            or not 0 <= strength <= 1
        ):
            raise MflError("invalid performance note or availability")
        previous, ends[key] = (on, key), off
