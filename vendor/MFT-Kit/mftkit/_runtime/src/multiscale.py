"""Fixed, finite-support PCM feature bank for opt-in MFT schema 0.2.0."""

from array import array
from collections import deque
from dataclasses import dataclass
import math

BANDS = ("low", "mid", "high")
PITCH_CLASSES = ("c", "cs", "d", "ds", "e", "f", "fs", "g", "gs", "a", "as", "b")
BLOCK = 128


@dataclass(frozen=True)
class Spec:
    kind: str
    width: int
    hop: int
    algorithm: str
    parameters: dict
    signed: bool = False


def definitions(rate):
    """The complete ordered bank. Frame counts use deterministic integer rounding."""
    specs = []
    for attack in (False, True):
        for name in BANDS:
            kind = ("attack_" if attack else "band_") + name
            specs.append(Spec(kind, BLOCK*(1+int(attack)), BLOCK, "nested-block-rms-rise-v1"
                              if attack else "nested-block-rms-v1",
                              {"band": name, "projection_blocks": [32, 4, 1], "rms_frames": BLOCK}))
    width = (rate+2)//5
    for i, name in enumerate(PITCH_CLASSES):
        specs.append(Spec("chroma_"+name, width, width, "hann-pitch-class-rms-v1",
                          {"semitones_from_a4": [i-21, i-9, i+3], "a4_hz": 440,
                           "window": "periodic_hann", "octave_pool": "rms"}))
    quarter = (rate+2)//4
    for name, count, change in (("level_5s",20,False), ("change_5s",20,True),
                                ("change_30s",120,True)):
        specs.append(Spec(name, count*quarter, quarter, "half-window-rms-difference-v1"
                          if change else "window-rms-v1",
                          {"bucket_frames": quarter, "buckets": count}, signed=change))
    return specs


def band_levels(frames, divisor):
    """Three orthogonal nested-block components; sum of their squares is PCM mean square."""
    result = []
    for channel in zip(*frames):
        four = [sum(channel[j:j+4]) for j in range(0,BLOCK,4)]
        coarse = [sum(four[j:j+8]) for j in range(0,len(four),8)]
        full_power = 32 * math.sumprod(channel,channel)
        four_power = 8 * math.sumprod(four,four)
        coarse_power = math.sumprod(coarse,coarse)
        energies = (coarse_power, four_power-coarse_power, full_power-four_power)
        result.append(tuple(math.sqrt(v/(32*BLOCK))/divisor for v in energies))
    return tuple(zip(*result))


def pitch_kernels(rate, width):
    weights = [.5-.5*math.cos(math.tau*j/width) for j in range(width)]
    total = math.fsum(weights)
    window = [w/total for w in weights]
    kernels = []
    for semitone in range(-21,15):
        phase = math.tau*440*2**(semitone/12)/rate
        kernels.append((array("d",(w*math.cos(phase*j) for j,w in enumerate(window))),
                        array("d",(w*math.sin(phase*j) for j,w in enumerate(window)))))
    return kernels


def pitch_levels(frames, divisor, kernels):
    channels = []
    for channel in zip(*frames):
        samples = tuple(v/divisor for v in channel)
        powers = [math.sumprod(samples, c)**2 + math.sumprod(samples, s)**2 for c,s in kernels]
        channels.append(tuple(math.sqrt(math.fsum(powers[i::12])/3) for i in range(12)))
    return tuple(zip(*channels))


def slow_rows(history, end, quarter, divisor):
    for count in (20,120):
        if len(history) < count:
            continue
        buckets = list(history)[-count:]
        window = count * quarter
        early = tuple(map(sum, zip(*buckets[:count//2])))
        late = tuple(map(sum, zip(*buckets[count//2:])))
        if count == 20:
            yield "level_5s", end-window, tuple(math.sqrt((a+b)/window)/divisor
                                                for a,b in zip(early,late))
        delta = tuple((math.sqrt(b/(window//2))-math.sqrt(a/(window//2)))/divisor
                      for a,b in zip(early,late))
        yield ("change_5s" if count == 20 else "change_30s"), end-window, delta


def measurements(blocks, rate, bits, *, pitch_observer=None):
    """Second pass over validated PCM. Keep only bounded complete windows and energy sums."""
    divisor = 1 << (bits-1)
    pitch_width, quarter = (rate+2)//5, (rate+2)//4
    pending = {width: [] for width in (BLOCK, pitch_width, quarter)}
    history = deque(maxlen=120)
    previous = kernels = None
    for offset, frames in blocks:
        for width, tail in pending.items():
            first = offset-len(tail)
            data = tail+frames
            used = len(data)//width*width
            for j in range(0,used,width):
                window = data[j:j+width]
                start = first+j
                if width == BLOCK:
                    levels = band_levels(window, divisor)
                    for band, values in zip(BANDS, levels):
                        yield "band_"+band, start, values
                    if previous is not None:
                        for band, curr, prev in zip(BANDS, levels, previous):
                            yield "attack_"+band, start-BLOCK, tuple(max(0.,a-b) for a,b in zip(curr,prev))
                    previous = levels
                elif width == pitch_width:
                    if kernels is None:
                        kernels = pitch_kernels(rate, width)
                    levels = pitch_levels(window, divisor, kernels)
                    if pitch_observer is not None:
                        yield from pitch_observer(start, levels)
                    for name, values in zip(PITCH_CLASSES, levels):
                        yield "chroma_"+name, start, values
                else:
                    history.append(tuple(math.sumprod(ch,ch) for ch in zip(*window)))
                    yield from slow_rows(history, start+width, quarter, divisor)
            pending[width] = data[used:]
