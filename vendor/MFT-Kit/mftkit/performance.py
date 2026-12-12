"""Read confirmed notes and export local, source-timed MIDI or CSV."""

import csv
import io
import math
import os
import struct
from bisect import bisect_right
from collections import Counter
from contextlib import contextmanager
from pathlib import Path
from typing import NamedTuple

from ._runtime.import_receipt import has_import_receipt
from ._runtime.src.policy import MflError
from ._runtime.src.timeline import _check_output_parent, _directory


class Note(NamedTuple):
    on_frame: int
    off_frame: int
    on_available: int
    off_available: int
    key: int
    velocity: int
    attack_cents: float
    attack_strength: float


class NoteTrack:
    """An offline event list plus a point-in-time key sampler for either clock."""

    def __init__(self, reader):
        m = reader.manifest
        if "performance" not in m.get("maps", {}):
            raise MflError(
                "Note intervals require a new build with --profile performance"
            )
        self.rate = m["source"]["sample_rate_hz"]
        self.length = m["source"]["frame_count"]
        self.events = tuple(
            Note(*row) for row in reader.read_map("performance")["notes"]
        )
        self._keys = {}
        for event in self.events:
            self._keys.setdefault(event.key, []).append(event)

    def active_at(self, frame, *, alignment="causal"):
        """Return sorted sounding keys, respecting release confirmation on the causal clock."""
        if type(frame) is not int or not 0 <= frame <= self.length:
            raise MflError("frame outside source timeline")
        if alignment not in ("causal", "visual"):
            raise MflError("alignment must be causal or visual")
        i = 2 if alignment == "causal" else 0
        active = []
        for key, events in self._keys.items():
            j = bisect_right(events, frame, key=lambda e: e[i])
            if j and events[j - 1][i + 1] > frame:
                active.append(key)
        return tuple(sorted(active))


def _vlq(delta):
    out = bytearray([delta & 127])
    while delta >= 128:
        delta >>= 7
        out.append(128 | (delta & 127))
    return out[::-1]


def _midi(events, rate, bends):
    # 500 ticks per quarter at 120 BPM gives one tick per millisecond.
    changes = []
    for index, e in enumerate(events):
        for start, frame in ((True, e.on_frame), (False, e.off_frame)):
            changes.append(((frame * 1000 + rate // 2) // rate, start, index))
    body = bytearray(b"\x00\xff\x51\x03\x07\xa1\x20")
    channels = [i for i in range(16) if i != 9]
    assigned, initialized = {}, set()
    last = 0
    for tick, start, index in sorted(
        changes
    ):  # Release before attack on a shared tick.
        note = events[index]
        body.extend(_vlq(tick - last))
        last = tick
        if start:
            if not channels:
                raise MflError("MIDI export exceeds 15 simultaneous pitched channels")
            ch = min(channels)
            channels.remove(ch)
            assigned[index] = ch
            if bends:
                if ch not in initialized:
                    # RPN 0 selects two semitones of pitch bend sensitivity. Then deselect it.
                    for cc, value in (
                        (101, 0),
                        (100, 0),
                        (6, 2),
                        (38, 0),
                        (101, 127),
                        (100, 127),
                    ):
                        body.extend((0xB0 | ch, cc, value, 0))
                    initialized.add(ch)
                bend = 8192 + round(8192 * note.attack_cents / 200)
                body.extend((0xE0 | ch, bend & 127, bend >> 7, 0))
            body.extend((0x90 | ch, note.key, note.velocity))
        else:
            ch = assigned.pop(index)
            body.extend((0x80 | ch, note.key, 0))
            if bends:
                body.extend((0, 0xE0 | ch, 0, 64))
            channels.append(ch)
    body.extend(b"\x00\xff\x2f\x00")
    return struct.pack(">4sIHHH4sI", b"MThd", 6, 0, 1, 500, b"MTrk", len(body)) + body


def _csv(events, rate):
    data = io.StringIO(newline="")
    rows = csv.writer(data)
    rows.writerow((*Note._fields, "on_seconds", "off_seconds", "duration_seconds"))
    for note in events:
        rows.writerow(
            (
                *note,
                *(
                    f"{f / rate:.9f}"
                    for f in (
                        note.on_frame,
                        note.off_frame,
                        note.off_frame - note.on_frame,
                    )
                ),
            )
        )
    return data.getvalue().encode("ascii")


def export_notes(
    reader, destination, *, min_strength=0.0, min_duration_ms=0.0, bends=True
):
    """Create a new .mid or .csv file outside the source package. Return its absolute path."""
    path = Path(destination).absolute()
    ext = path.suffix.lower()
    if ext not in (".mid", ".midi", ".csv"):
        raise MflError("choose a .mid, .midi or .csv destination")
    if (
        not 0 <= min_strength <= 1
        or not math.isfinite(min_duration_ms)
        or min_duration_ms < 0
    ):
        raise MflError(
            "strength must be 0 to 1 and duration must be finite and nonnegative"
        )
    notes = NoteTrack(reader)
    events = [
        e
        for e in notes.events
        if e.attack_strength >= min_strength
        and (e.off_frame - e.on_frame) * 1000 >= min_duration_ms * notes.rate
    ]
    data = (
        _csv(events, notes.rate) if ext == ".csv" else _midi(events, notes.rate, bends)
    )
    with _output(path) as output:
        output.write(data)
    return path


@contextmanager
def _output(path, *, text=False):
    parent = path.parent.resolve(strict=True)
    for directory in parent.parents:
        fd = _directory(directory)
        try:
            _check_output_parent(fd)
            if has_import_receipt(fd):
                raise MflError("export outside imported packages")
        finally:
            os.close(fd)
    fd = _directory(parent)
    try:
        _check_output_parent(fd)
        if has_import_receipt(fd):
            raise MflError("export outside imported packages")
        handle = os.open(
            path.name, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600, dir_fd=fd
        )
        try:
            with os.fdopen(
                handle,
                "w" if text else "wb",
                encoding="utf-8" if text else None,
                newline="" if text else None,
            ) as output:
                yield output
        except BaseException:
            os.unlink(path.name, dir_fd=fd)
            raise
    finally:
        os.close(fd)


def _samples(reader, track, clock, frames):
    # Advance each native grid exactly once. Memory stays bounded for long sources.
    rows = reader.iter_windows(track["id"])
    offset = track["grid"]["window_frames"] // 2
    row = (None,) * track["shape"][1]
    pending = next(rows, None)
    for frame in frames:
        while (
            pending
            and (pending[1] if clock == "causal" else pending[0] + offset) <= frame
        ):
            row = pending[2]
            pending = next(rows, None)
        yield row


def export_tracks(reader, destination, *, hz=20, alignment="causal"):
    """Stream a sample-and-hold CSV of all regular tracks, including frame zero and EOF."""
    path = Path(destination).absolute()
    if path.suffix.lower() != ".csv":
        raise MflError("use a .csv destination for regular tracks")
    if type(hz) is not int or not 1 <= hz <= 100:
        raise MflError("sample rate must be an integer from 1 to 100 Hz")
    if alignment not in ("causal", "visual"):
        raise MflError("alignment must be causal or visual")
    m = reader.manifest
    rate = m["source"]["sample_rate_hz"]
    length = m["source"]["frame_count"]

    def frames():
        for i in range((length * hz + rate - 1) // rate):
            yield i * rate // hz
        yield length

    kinds = Counter(d["kind"] for d in m["features"])
    header = ["frame", "seconds"]
    samplers = []
    for d in m["features"]:
        label = d["kind"] if kinds[d["kind"]] == 1 else d["id"]
        if d["channel_policy"] == "mid-side":
            header.extend(d["parameters"]["columns"])
        else:
            header.extend([label] if d["shape"][1] == 1 else [label + "_L", label + "_R"])
        samplers.append(_samples(reader, d, alignment, frames()))
    with _output(path, text=True) as output:
        rows = csv.writer(output)
        rows.writerow(header)
        for frame in frames():
            row = [frame, f"{frame / rate:.9f}"]
            for sample in samplers:
                row.extend(next(sample))
            rows.writerow(row)
    return path
