"""MFT Kit public API. The release builder supplies the bundled extraction engine."""
from array import array
from copy import deepcopy
import math
import os
from pathlib import Path
import subprocess
import sys

from ._runtime.import_receipt import (
    has_import_receipt, import_format, read_import_receipt, verify_import_timeline, verify_original,
)
from ._runtime.src.timeline import TimelineReader as _EngineReader, _directory
from ._runtime.src.policy import MflError

from .performance import Note as Note, NoteTrack as NoteTrack, export_notes as export_notes, export_tracks as export_tracks

__version__ = "1.5.0"
PROFILES = ("auto", "combined", "enriched", "performance")


class TimelineReader(_EngineReader):
    """Validate a standalone kit package and its decoded WAV when present."""
    _allow_finder_metadata = True

    def __init__(self, package):
        root = Path(package).absolute()
        self._import_receipt = None
        self._playback_audio = None
        directory_fd = _directory(root)
        try:
            if has_import_receipt(directory_fd):
                self._import_receipt = read_import_receipt(directory_fd, allow_finder_metadata=True)
                self._playback_audio = root / "audio.wav"
                root = root / "timeline"
            super().__init__(root)
            if self._import_receipt is not None:
                try:
                    verify_import_timeline(self, self._playback_audio, self._import_receipt)
                except BaseException:
                    self.close()
                    raise
        finally:
            os.close(directory_fd)

    @property
    def import_receipt(self):
        """Return a copy of the import receipt, or None for WAV input."""
        return deepcopy(self._import_receipt)

    @property
    def playback_audio(self):
        """Return the verified decoded WAV path for an imported package."""
        return self._playback_audio

    def verify_source(self, source):
        self._require_open()
        if self._import_receipt is None:
            super().verify_source(source)
        else:
            verify_original(source, self._import_receipt)


def build(wav, destination, *, profile="auto"):
    """Create and verify an MFT from local audio. Auto chooses by analysis duration."""
    if profile not in PROFILES:
        raise MflError("profile must be auto, combined, enriched or performance")
    if os.name != "posix":
        raise MflError("The Python extractor requires POSIX file operations. On Windows use WSL.")
    destination = Path(destination).absolute()
    worker = Path(__file__).with_name("_runtime") / "worker.py"
    result = subprocess.run([sys.executable, "-I", "-B", str(worker), str(Path(wav).absolute()),
                             str(destination), profile], capture_output=True, text=True)
    if result.returncode:
        raise MflError(result.stderr.strip() or f"extractor exited with status {result.returncode}")
    return destination


def ensure(wav, *, profile="auto"):
    """Reuse a verified same-stem MFT, or build it once if absent."""
    if os.name != "posix":
        raise MflError("The Python extractor requires POSIX file operations. On Windows use WSL.")
    import fcntl
    source = Path(wav).absolute()
    if profile not in PROFILES:
        raise MflError("profile must be auto, combined, enriched or performance")
    if import_format(source):
        destination = source.with_name(source.name + ".mft")
    elif source.suffix.lower() == ".wav":
        destination = source.with_suffix(".mft")
    else:
        raise MflError("ensure requires a WAV, MP3, M4A or AIFF path")
    # Cooperating cache requests serialize on the existing folder; no lock file to clean up.
    fd = os.open(source.parent, os.O_RDONLY | os.O_DIRECTORY)
    try:
        fcntl.flock(fd, fcntl.LOCK_EX)
        if not os.path.lexists(destination):
            return build(source, destination, profile=profile)
        with TimelineReader.for_experiment(destination) as reader:
            reader.verify_source(source)
            actual = "enriched" if "maps" in reader.manifest else "combined"
            if reader.manifest["schema_version"] == "0.7.0":
                actual = "performance"
            if profile != "auto" and actual != profile:
                raise MflError(f"existing sibling is {actual}; requested {profile}")
        return destination
    finally:
        os.close(fd)


def presentation_frame(available, visual, *, alignment="causal"):
    """Select the release frame or a supplied offline center/attack frame."""
    if type(available) is not int or type(visual) is not int or not 0 <= visual <= available:
        raise MflError("invalid visual and release frames")
    if alignment == "causal":
        return available
    if alignment == "visual":
        return visual
    raise MflError("alignment must be causal or visual")


class PlaybackTrack:
    """One verified numerical track in memory. Safe to sample after closing the reader."""

    def __init__(self, reader, track_id):
        manifest = reader.manifest
        track = next((t for t in manifest["features"] if t["id"] == track_id), None)
        if track is None:
            raise MflError("unknown track id")
        grid = track["grid"]
        self.first_release = grid["first_start_frame"] + track["required_source_offset_frames"]
        self.first_center = grid["first_start_frame"] + grid["window_frames"] // 2
        self.hop = grid["hop_frames"]
        self.count, self.columns = track["shape"]
        self.rate = manifest["source"]["sample_rate_hz"]
        self.length = manifest["source"]["frame_count"]
        self._values = array("d")
        for row in reader.iter_rows(track_id):
            self._values.extend(row)

    def at_frame(self, frame, *, alignment="causal"):
        """Hold the latest row on the selected clock, including EOF."""
        if type(frame) is not int or not 0 <= frame <= self.length:
            raise MflError("frame outside source timeline")
        first = presentation_frame(self.first_release, self.first_center, alignment=alignment)
        index = min(self.count - 1, (frame - first) // self.hop)
        if index < 0:
            return None
        start = index * self.columns
        return tuple(self._values[start:start + self.columns])

    def at_seconds(self, seconds, *, alignment="causal"):
        """Sample a finite playback time in seconds, clamped to the analysis duration."""
        if not math.isfinite(seconds):
            raise MflError("nonfinite playback time")
        frame = math.floor(max(0., min(self.length / self.rate, seconds)) * self.rate)
        return self.at_frame(self.length if seconds >= self.length / self.rate else frame, alignment=alignment)
