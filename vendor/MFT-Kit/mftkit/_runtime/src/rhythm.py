"""Phase-resolved pooled PCM envelope profile, MFT 0.4.0."""

from collections import deque
import math

from .multiscale import Spec

FREQUENCIES = (2, 4)
KINDS = ("rhythm_level", "rhythm_spread", "rhythm_i2", "rhythm_q2", "rhythm_i4", "rhythm_q4")
N = 200
WEIGHTS = tuple((1-math.cos(math.tau*j/N))/N for j in range(N))
KERNELS = tuple(tuple(w*fn(math.tau*2*f*(N-1-j)/N) for j,w in enumerate(WEIGHTS))
                for f in FREQUENCIES for fn in (math.cos, math.sin))


def definitions(rate):
    b = (rate+50)//100
    common = {"rms_bucket_frames": b, "buckets": N, "window": "periodic_hann",
              "phase_anchor": "exclusive_support_end"}
    specs = [Spec(KINDS[0], b, b, "pooled-pcm-rms-v1", {"rms_bucket_frames": b}),
             Spec(KINDS[1], N*b, 4*b, "hann-envelope-spread-v1", common)]
    for f in FREQUENCIES:
        for component in ("i", "q"):
            specs.append(Spec(f"rhythm_{component}{f}", N*b, 4*b, "hann-envelope-quadrature-v1",
                              dict(common, cycles=2*f, component=component), signed=True))
    return specs


def project(values):
    mean = math.sumprod(WEIGHTS, values)
    centered = tuple(v-mean for v in values)
    spread = math.sqrt(math.fsum(w*v*v for w,v in zip(WEIGHTS, centered, strict=True)))
    return (spread, *(math.sumprod(kernel, centered) for kernel in KERNELS))


def pcm_rows(blocks, rate, bits, channels):
    b = (rate+50)//100
    divisor = 1 << (bits-1)
    history = deque(maxlen=N)
    tail = []
    for offset, frames in blocks:
        start = offset-len(tail)
        data = tail+frames
        used = len(data)//b*b
        for j in range(0, used, b):
            columns = zip(*data[j:j+b], strict=True)
            power = sum(math.sumprod(ch,ch) for ch in columns)
            value = math.sqrt(power/(channels*b))/divisor
            end = start+j+b
            yield KINDS[0], end-b, (value,)
            history.append(value)
            if len(history) == N and (end//b) % 4 == 0:
                for kind, v in zip(KINDS[1:], project(history), strict=True):
                    yield kind, end-N*b, (v,)
        tail = data[used:]
