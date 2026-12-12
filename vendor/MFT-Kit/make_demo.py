"""Generate the optional eight-second stereo example in a new demo directory."""
import math
import struct
import subprocess
import sys
import wave
from pathlib import Path

from mftkit import TimelineReader, export_notes, export_tracks


def make_demo(folder):
    folder.mkdir()
    path = folder / "Three bands.wav"
    rate = 16000
    with wave.open(str(path), "wb") as wav:
        wav.setparams((2, 2, rate, 0, "NONE", "not compressed"))
        for beat in range(16):
            data = bytearray()
            for i in range(rate // 2):
                t = i / rate
                env = min(1., i / 60) * math.exp(-t * 9)
                bass = .48 * math.sin(math.tau * (98, 110, 131, 87)[beat // 4] * t)
                mid = (.35 if beat % 4 in (1, 3) else .05) * math.sin(math.tau * 880 * t)
                high = (.27 if beat % 4 == 3 else .04) * math.sin(math.tau * 3600 * t)
                data.extend(struct.pack("<hh", round(29000 * env * (bass + mid)),
                                        round(29000 * env * (.7 * bass + mid + high))))
            wav.writeframes(data)
    subprocess.run([sys.executable, "-E", "-s", "-B", "-m", "mftkit", "build",
                    str(path), str(path.with_suffix(".mft"))], cwd=folder.parent, check=True,
                   stdout=subprocess.DEVNULL)
    with TimelineReader(path.with_suffix(".mft")) as reader:
        for suffix in (".mid", ".csv"):
            export_notes(reader, path.with_suffix(suffix))
        export_tracks(reader, path.with_suffix(".tracks.csv"))


if __name__ == "__main__":
    try:
        make_demo(Path(__file__).resolve().parent / "demo")
    except FileExistsError:
        sys.exit("The demo directory already exists.")
