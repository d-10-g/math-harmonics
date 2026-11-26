"""Envelope modulation, stereo mid/side level and pitch-profile change for MFT 0.3.0."""

from collections import deque
import math

from .multiscale import Spec

MOD_HZ = (1, 2, 4, 8)
PITCH_WINDOWS = ((8, 40), (60, 300))


def definitions(rate, channels):
    bucket = (rate + 50) // 100
    pitch = (rate + 2) // 5
    result = [Spec(f"mod_{f}hz", 200*bucket, 25*bucket, "hann-envelope-modulus-v1",
                   {"rms_bucket_frames": bucket, "buckets": 200, "cycles": 2*f,
                    "window": "periodic_hann"}) for f in MOD_HZ]
    if channels == 2:
        result.append(Spec("stereo_mid_side", 2*bucket, 2*bucket, "mid-side-rms-v1",
                           {"columns": ["mid_rms", "side_rms"], "amplitude_divisor": 2}))
    for seconds, count in PITCH_WINDOWS:
        params = {"pitch_window_frames": pitch, "pitch_windows": count, "classes": 12,
                  "half_pool": "arithmetic_mean"}
        result.append(Spec(f"pitch_change_{seconds}s", count*pitch, 5*pitch, "pitch-profile-tv-v1", params))
        result.append(Spec(f"pitch_support_{seconds}s", count*pitch, 5*pitch, "weaker-pitch-mean-v1", params))
    return result


def modulation_kernels():
    weights = [1-math.cos(math.tau*j/200) for j in range(200)]
    total = math.fsum(weights)
    return [(tuple(w/total * math.cos(math.tau*2*f*j/200) for j,w in enumerate(weights)),
             tuple(w/total * math.sin(math.tau*2*f*j/200) for j,w in enumerate(weights))) for f in MOD_HZ]


def modulation(history, kernels):
    channels = []
    for values in zip(*history, strict=True):
        mean = math.fsum(values) / len(values)
        centered = tuple(v-mean for v in values)
        channels.append([math.hypot(math.sumprod(centered,c), math.sumprod(centered,s)) for c,s in kernels])
    return zip(*channels, strict=True)


def pcm_rows(blocks, rate, bits, channels):
    bucket = (rate+50)//100
    divisor = 1 << (bits-1)
    history = deque(maxlen=200)
    kernels = modulation_kernels()
    tail = []
    previous = None
    for offset, frames in blocks:
        start = offset - len(tail)
        data = tail + frames
        used = len(data)//bucket*bucket
        for j in range(0, used, bucket):
            columns = tuple(zip(*data[j:j+bucket], strict=True))
            power = [math.sumprod(ch,ch) for ch in columns]
            end = start+j+bucket
            n = end//bucket
            history.append(tuple(math.sqrt(p/bucket)/divisor for p in power))
            if channels == 2:
                cross = 2*math.sumprod(*columns)
                energies = (sum(power)+cross, sum(power)-cross)
                if n % 2 == 0:
                    values = tuple(math.sqrt((a+b)/(2*bucket))/(2*divisor) for a,b in zip(previous, energies))
                    yield "stereo_mid_side", end-2*bucket, values
                previous = energies
            if n >= 200 and n % 25 == 0:
                for f, values in zip(MOD_HZ, modulation(history, kernels), strict=True):
                    yield f"mod_{f}hz", end-200*bucket, values
        tail = data[used:]


class PitchHistory:
    """Consume 12×channels pitch evidence rows at their original 200-ms releases."""

    def __init__(self, rate):
        self.width = (rate+2)//5
        self.history = deque(maxlen=300)

    def observe(self, start, levels):
        self.history.append(levels)
        end = start + self.width
        if (end//self.width) % 5:
            return
        for seconds, count in PITCH_WINDOWS:
            if len(self.history) < count:
                continue
            window = list(self.history)[-count:]
            before, after = window[:count//2], window[count//2:]
            distances, supports = [], []
            for ch in range(len(levels[0])):
                a = [math.fsum(row[k][ch] for row in before) for k in range(12)]
                b = [math.fsum(row[k][ch] for row in after) for k in range(12)]
                sa, sb = math.fsum(a), math.fsum(b)
                supports.append(min(sa,sb)/(12*(count//2)))
                distance = .5*math.fsum(abs(x/sa-y/sb) for x,y in zip(a,b)) if min(sa,sb) > 0 else 0.
                distances.append(min(1., distance))
            yield f"pitch_change_{seconds}s", end-count*self.width, tuple(distances)
            yield f"pitch_support_{seconds}s", end-count*self.width, tuple(supports)
