"""Bounded readers for the Megalo Endeka SMF and delta-seconds text export."""
from collections import defaultdict, deque
from dataclasses import dataclass
from fractions import Fraction
import math
import re
import struct

from src.policy import MflError

MAX_BYTES = 4 << 20


def require(ok, message):
    if not ok:
        raise MflError(message)


class Cursor:
    def __init__(self, data):
        self.data = memoryview(data)
        self.pos = 0

    def take(self, n):
        stop = self.pos+n
        require(stop <= len(self.data), "truncated MIDI")
        value = self.data[self.pos:stop]
        self.pos = stop
        return value

    def byte(self):
        return self.take(1)[0]

    def vlq(self):
        value = 0
        for _ in range(4):
            byte = self.byte()
            value = value*128 + (byte & 127)
            if byte < 128:
                return value
        raise MflError("oversized MIDI delta or length")

    def chunk(self, tag):
        require(self.take(4) == tag, "unexpected SMF chunk")
        return self.take(int.from_bytes(self.take(4), "big"))


def smf(data, *, tracked=False):
    require(len(data) <= MAX_BYTES, "oversized MIDI")
    file = Cursor(data)
    header = file.chunk(b"MThd")
    require(len(header) == 6, "unsupported MIDI header")
    fmt, tracks, ppq = struct.unpack(">HHH", header)
    require(fmt == 1 and 1 <= tracks <= 32 and 0 < ppq < 32768, "requires format 1 and PPQ")
    merged, names = [], []
    for track in range(tracks):
        stream = Cursor(file.chunk(b"MTrk"))
        tick, running, name = 0, None, ""
        while True:
            tick += stream.vlq()
            first = stream.byte()
            if first < 128:
                require(running is not None, "invalid running status")
                stream.pos -= 1
                status = running
            else:
                status = first
            if status == 255:
                running = None
                kind = stream.byte()
                body = stream.take(stream.vlq())
                if kind == 0x2f:
                    require(not len(body) and stream.pos == len(stream.data), "invalid track end")
                    break
                if kind == 3:
                    name = bytes(body).decode("ascii")
                elif kind == 81:
                    require(len(body) == 3 and int.from_bytes(body, "big"), "invalid tempo")
                    merged.append((tick, ("tempo", int.from_bytes(body, "big")), track))
                elif tracked and kind == 4:
                    merged.append((tick, ("instrument", bytes(body).decode("latin1")), track))
                elif tracked and kind == 33:
                    require(len(body)==1, "invalid MIDI port")
                    merged.append((tick, ("port", body[0]), track))
                else:
                    require(kind in (1, 88, 89, 127) or (tracked and kind == 2), "unsupported score metadata")
                continue
            group, channel = status >> 4, status & 15
            require(group in (8, 9, 11, 12) or (tracked and group == 14), "unsupported channel event in benchmark")
            running = status
            a = stream.byte()
            b = 0 if group == 12 else stream.byte()
            require(max(a, b) < 128, "invalid MIDI data")
            if group == 11:
                require(a == 11 or tracked, "benchmark supports expression controller only")
                event = ("cc", channel, a, b)
            elif group == 14:
                event = ("bend", channel, a+128*b-8192)
            elif group == 12:
                event = ("pg", channel, a)
            else:
                event = ("note", channel, a, b if group == 9 else 0)
            merged.append((tick, event, track))
            require(len(merged) <= 100000, "score event limit")
        names.append(name)
    require(file.pos == len(data), "extra SMF data")
    elapsed, previous, tempo = 0, 0, 500000
    events = []
    for tick, event, track in sorted(merged, key=lambda e:e[0]):
        elapsed += (tick-previous)*tempo
        seconds = Fraction(elapsed, ppq*1000000)
        events.append((float(seconds), event, track) if tracked else (float(seconds), event))
        if event[0] == "tempo":
            tempo = event[1]
        previous = tick
    return events, names, ppq


def text_export(data, *, tracked=False):
    require(len(data) <= MAX_BYTES, "oversized score text")
    seconds = 0.
    events = []
    for line in data.decode("ascii").splitlines():
        prefix, sep, delta = line.rpartition("time=")
        require(bool(sep) and len(line) <= 2048, "invalid score text row")
        dt = float(delta.removesuffix(")"))
        require(math.isfinite(dt) and dt >= 0, "invalid text delta")
        seconds += dt
        fields = prefix.split()
        if fields[0] in ("note_on", "note_off", "program_change", "control_change"):
            tag = fields[0]
            keys = {"note_on": ("channel","note","velocity"), "note_off": ("channel","note","velocity"),
                    "program_change": ("channel","program"), "control_change": ("channel","control","value")}[tag]
            require(len(fields) == len(keys)+1, "wrong text field count")
            args = []
            for field, key in zip(fields[1:], keys):
                name, eq, value = field.partition("=")
                require(eq and name == key and value.isdecimal(), "unexpected score field")
                args.append(int(value))
            if tag == "note_off":
                args[-1] = 0
            event = ({"note_on":"note", "note_off":"note", "control_change":"cc",
                      "program_change":"pg"}[tag], *args)
        elif tracked and prefix.startswith("pitchwheel "):
            m = re.fullmatch(r"pitchwheel channel=(\d+) pitch=(-?\d+) ", prefix)
            require(m, "malformed pitch wheel")
            event = ("bend", int(m[1]), int(m[2]))
        elif tracked and prefix.startswith("MetaMessage('instrument_name',"):
            m = re.fullmatch(r"MetaMessage\('instrument_name', name='([^']*)', ", prefix)
            require(m, "malformed instrument name")
            event = ("instrument", m[1])
        elif tracked and prefix.startswith("MetaMessage('midi_port',"):
            m = re.fullmatch(r"MetaMessage\('midi_port', port=(\d+), ", prefix)
            require(m, "malformed port")
            event = ("port", int(m[1]))
        elif prefix.startswith("MetaMessage('set_tempo',"):
            m = re.fullmatch(r"MetaMessage\('set_tempo', tempo=(\d+), ", prefix)
            require(m, "malformed text tempo")
            event = ("tempo", int(m[1]))
        else:
            require(prefix.startswith(("MetaMessage('sequencer_specific',","MetaMessage('end_of_track',",
                                       "MetaMessage('time_signature',","MetaMessage('key_signature',")),
                    "unsupported text message")
            continue
        events.append((seconds,event))
    return events


@dataclass(frozen=True)
class Note:
    start: float
    end: float
    channel: int
    program: int
    key: int


def reference(mid, middt):
    events, names, ppq = smf(mid)
    text = text_export(middt)
    require(len(events) == len(text), "score exports differ in event count")
    error = max((abs(t-s) for (t,_),(s,_) in zip(events,text)), default=0.)
    require(error < 1e-6 and all(e == f for (_,e),(_,f) in zip(events,text)),
            "score exports differ in event identity or timing")
    pending = defaultdict(deque)
    programs, notes = {}, []
    for t,e in events:
        if e[0] == "pg":
            programs[e[1]] = e[2]
        if e[0] != "note":
            continue
        _,ch,k,v = e
        if v:
            require(ch == 9 or ch in programs, "missing program")
            pending[ch,k].append((t, -1 if ch == 9 else programs[ch]))
        else:
            require(pending[ch,k], "unmatched note off")
            start, pg = pending[ch,k].popleft()
            notes.append(Note(start,t,ch,pg,k))
    require(not any(pending.values()), "unclosed notes")
    return sorted(notes,key=lambda n:n.start), {"tracks":names, "ticks_per_quarter":ppq,
            "tempos": [[t,e[1]] for t,e in events if e[0]=="tempo"],
            "compared_events":len(events), "maximum_time_difference_seconds":error}
