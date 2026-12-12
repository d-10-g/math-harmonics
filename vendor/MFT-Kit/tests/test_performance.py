"""Audio through export. Run with python3 -B -m unittest discover -s tests."""

import csv
import hashlib
import json
import math
import random
import shutil
import struct
import tempfile
import unittest
import wave
from pathlib import Path

from mftkit import (
    MflError,
    NoteTrack,
    PlaybackTrack,
    TimelineReader,
    build,
    ensure,
    export_notes,
    export_tracks,
)
from mftkit._runtime.src.timeline import canonical_json


def make_wav(path, signal, seconds, rate=8000, channels=1):
    samples = bytearray()
    for i in range(round(rate * seconds)):
        v = round(30000 * signal(i / rate))
        samples.extend(
            struct.pack("<hh", v, -v) if channels == 2 else struct.pack("<h", v)
        )
    with wave.open(str(path), "wb") as f:
        f.setparams((channels, 2, rate, 0, "NONE", ""))
        f.writeframes(samples)
    return path


def sine(hz, t):
    return math.sin(math.tau * hz * t)


def phrase(t):
    if 0.2 < t < 1.1:
        hz = 440 * 2 ** (14 / 1200)
        return 0.54 * sine(hz, t) + 0.19 * sine(2 * hz, t)
    if 1.6 < t < 2.5:
        return 0.14 * sine(440, t)
    if 3 < t < 4:
        return sum(0.23 * sine(440 * 2 ** ((k - 69) / 12), t) for k in (60, 64, 67))
    if 4.5 < t < 5.5:
        return 0.4 * sine(110, t)
    return 0


class PerformanceTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        temp = tempfile.TemporaryDirectory()
        cls.addClassCleanup(temp.cleanup)
        cls.root = Path(temp.name).resolve()
        cls.wav = make_wav(cls.root / "phrase.wav", phrase, 6.6)
        cls.package = build(cls.wav, cls.root / "phrase.mft")
        cls.r = cls.enterClassContext(TimelineReader.for_experiment(cls.package))
        cls.notes = NoteTrack(cls.r)
        cls.rate = cls.notes.rate

    def sample(self, kind, t):
        return PlaybackTrack(self.r, self.r.track_id(kind)).at_seconds(t)[0]

    def test_mono_tone_chord_and_silence(self):
        self.assertEqual(len(self.r.manifest["features"]), 63)
        self.assertEqual(self.sample("lead_midi", 0.8), 69)
        self.assertAlmostEqual(self.sample("lead_cents", 0.8), 14, delta=1)
        self.assertAlmostEqual(self.sample("tuning_cents", 0.8), 14, delta=1)
        self.assertEqual(self.sample("active_pitches", 0.8), 1)
        self.assertEqual(self.sample("chord_root", 3.65), 0)
        self.assertEqual(self.sample("chord_quality", 3.65), 1)
        self.assertEqual(self.sample("pitch_span", 3.65), 7)
        self.assertGreater(self.sample("chord_fit", 3.65), 0.99)
        self.assertEqual(self.sample("bass_midi", 5.2), 45)
        self.assertEqual(self.sample("lead_midi", 5.2), 0)
        self.assertEqual(self.sample("active_pitches", 6.1), 0)
        self.assertEqual(self.sample("chord_root", 6.1), -1)
        self.assertEqual(self.notes.active_at(self.notes.length), ())

    def test_velocity_release_and_clocks(self):
        ns = self.notes
        a, b = [e for e in ns.events if e.key == 69]
        self.assertGreater(a.velocity, b.velocity)
        self.assertLess(a.off_frame, b.on_frame)
        self.assertAlmostEqual(a.on_frame / self.rate, 0.2, delta=0.15)
        self.assertAlmostEqual(a.off_frame / self.rate, 1.1, delta=0.16)
        self.assertLess(a.on_frame, a.on_available)
        self.assertLess(a.off_frame, a.off_available)
        for clock, on, off in (
            ("visual", a.on_frame, a.off_frame),
            ("causal", a.on_available, a.off_available),
        ):
            for f, active in (
                (on - 1, False),
                (on, True),
                (off - 1, True),
                (off, False),
            ):
                self.assertEqual(69 in ns.active_at(f, alignment=clock), active)
        self.assertEqual(ns.active_at(round(3.7 * self.rate)), (60, 64, 67))
        with self.assertRaises(MflError):
            ns.active_at(-1)
        with self.assertRaises(MflError):
            ns.active_at(0, alignment="future")

    def test_nonzero_first_window(self):
        identifier = self.r.track_id("lead_midi")
        track = PlaybackTrack(self.r, identifier)
        start, release, row = next(self.r.iter_windows(identifier))
        self.assertGreater(start, 0)
        self.assertIsNone(track.at_frame(release - 1))
        self.assertEqual(track.at_frame(release), row)
        self.assertEqual(
            track.at_frame((start + release) // 2, alignment="visual"), row
        )

    def test_exports(self):
        mid = self.root / "result.mid"
        export_notes(self.r, mid)
        data = mid.read_bytes()
        self.assertEqual(
            struct.unpack(">4sIHHH4sI", data[:22]),
            (b"MThd", 6, 0, 1, 500, b"MTrk", len(data) - 22),
        )
        self.assertTrue(data.endswith(b"\xff\x2f\x00"))
        self.assertIn(b"\x90\x45", data)
        self.assertIn(b"\xe0", data)
        with self.assertRaises(FileExistsError):
            export_notes(self.r, mid)
        with self.assertRaises(MflError):
            export_notes(self.r, self.package / "features" / "bad.csv")
        with self.assertRaises(MflError):
            export_notes(self.r, self.root / "bad.csv", min_strength=1.2)
        table = export_notes(self.r, self.root / "result.csv", min_duration_ms=400)
        with table.open() as f:
            rows = list(csv.DictReader(f))
        self.assertEqual([int(x["key"]) for x in rows], [69, 69, 60, 64, 67, 45])
        self.assertAlmostEqual(
            float(rows[0]["on_seconds"]), self.notes.events[0].on_frame / self.rate
        )

    def test_aligned_track_export(self):
        for clock in ("causal", "visual"):
            path = export_tracks(
                self.r, self.root / f"{clock}.csv", hz=17, alignment=clock
            )
            with path.open() as f:
                rows = list(csv.DictReader(f))
            self.assertEqual(int(rows[-1]["frame"]), self.notes.length)
            self.assertEqual(len(rows[0]), 65)
            self.assertEqual(rows[0]["lead_midi"], "")
            track = PlaybackTrack(self.r, self.r.track_id("lead_midi"))
            for row in rows:
                sampled = track.at_frame(int(row["frame"]), alignment=clock)
                self.assertEqual(
                    row["lead_midi"], "" if sampled is None else str(sampled[0])
                )
        with self.assertRaises(MflError):
            export_tracks(self.r, self.root / "bad.csv", hz=0)

    def test_cache_and_legacy(self):
        self.assertEqual(ensure(self.wav, profile="performance"), self.package)
        source = make_wav(self.root / "old.wav", lambda t: 0.3 * sine(330, t), 0.76)
        for profile, schema in (("combined", "0.5.0"), ("enriched", "0.6.0")):
            dest = (
                ensure(source, profile=profile)
                if profile == "enriched"
                else build(source, self.root / "raw.mft", profile=profile)
            )
            with TimelineReader.for_experiment(dest) as r:
                self.assertEqual(r.manifest["schema_version"], schema)
                self.assertEqual(len(r.manifest["features"]), 37)
                with self.assertRaises(MflError):
                    NoteTrack(r)
        self.assertEqual(ensure(source), dest)
        with self.assertRaises(MflError):
            ensure(source, profile="performance")
        with self.assertRaises(MflError):
            self.r.verify_source(source)

    def test_stereo_antiphase_pulse(self):
        def clicks(t):
            return 0.7 * sine(440, t) * math.exp(-16 * (t % 0.5))

        path = make_wav(self.root / "clicks.wav", clicks, 7.5, channels=2)
        with TimelineReader(ensure(path)) as r:
            self.assertEqual(len(r.manifest["features"]), 64)
            with export_tracks(r, self.root / "stereo.csv").open() as f:
                rows = list(csv.DictReader(f))
            self.assertIn("rms_L", rows[0])
            self.assertIn("rms_R", rows[0])
            self.assertEqual(float(rows[10]["mid_rms"]), 0)
            self.assertGreater(float(rows[10]["side_rms"]), 0)
            self.assertIsNone(PlaybackTrack(r, r.track_id("pulse_bpm")).at_seconds(5.9))
            self.assertGreater(len(NoteTrack(r).events), 5)
            for (bpm,) in r.iter_rows(r.track_id("pulse_bpm")):
                self.assertAlmostEqual(bpm, 120, delta=0.4)

    def test_no_tonal_evidence(self):
        rng = random.Random(8)
        for i, func in enumerate(
            (lambda t: 0, lambda t: 0.3, lambda t: rng.uniform(-0.1, 0.1))
        ):
            path = make_wav(self.root / f"quiet{i}.wav", func, 0.07 if not i else 1.0)
            with TimelineReader(ensure(path)) as r:
                self.assertEqual(NoteTrack(r).events, ())
                self.assertIsNone(
                    PlaybackTrack(r, r.track_id("pulse_bpm")).at_frame(
                        r.manifest["source"]["frame_count"]
                    )
                )
                self.assertTrue(export_notes(r, path.with_suffix(".mid")).exists())

    def test_digest_descriptor_and_availability(self):
        for mode in ("tamper", "rehashed", "grid"):
            target = shutil.copytree(self.package, self.root / mode)
            manifest = target / "manifest.json"
            m = json.loads(manifest.read_bytes())
            note_file = target / "maps" / "performance.json"
            if mode == "grid":
                m["features"][-26]["grid"]["first_start_frame"] = 0
            else:
                body = json.loads(note_file.read_bytes())
                body["notes"][0][2] -= 1
                raw = canonical_json(body)
                note_file.write_bytes(raw)
                if mode == "rehashed":
                    m["maps"]["performance"]["payload_sha256"] = hashlib.sha256(
                        raw
                    ).hexdigest()
            manifest.write_bytes(canonical_json(m))
            with self.assertRaises(MflError), TimelineReader(target):
                pass
