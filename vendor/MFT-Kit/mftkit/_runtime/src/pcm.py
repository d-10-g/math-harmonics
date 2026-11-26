"""A bounded reader for classic RIFF PCM16/24 WAV, API version 0.1.0.

This deliberately narrow parser does not repair audio or implement general WAV.
Structural validation precedes decoding. Hashing and decoding subsequently use
the same raw bytes from the same read-only descriptor, including inert chunks.
PCM format chunks are 16 bytes, or 18 bytes only with zero extension length.
"""

import hashlib
import os
import stat
import struct

from .policy import (
    MAX_BLOCK_FRAMES,
    MAX_CHANNELS,
    MAX_CHUNKS,
    MAX_DURATION_SECONDS,
    MAX_INPUT_BYTES,
    MAX_SAMPLE_RATE,
    MIN_SAMPLE_RATE,
    MflError,
    integer,
)


def _signature(status):
    return (
        status.st_dev,
        status.st_ino,
        status.st_size,
        status.st_mtime_ns,
        status.st_ctime_ns,
    )


class WavReader:
    """Read unchanged signed integer PCM; use as a context manager.

    ``iter_frames`` yields exact starting frame indices and per-channel integer
    tuples. Exhaust it to obtain ``sha256`` of the entire original WAV. Opening
    a source and all subsequent operations are read-only. Concurrent hostile
    writers require an immutable snapshot; stat checks detect ordinary changes.
    """

    def __init__(self, path, *, allow_float=False):
        self._allow_float = allow_float
        self._float32 = False
        self._file = None
        self._sha256 = None
        self._iterating = False
        # Nonblocking open prevents a FIFO path from hanging before fstat.
        descriptor = os.open(path, os.O_RDONLY | os.O_NONBLOCK)
        try:
            status = os.fstat(descriptor)
            if not stat.S_ISREG(status.st_mode):
                raise MflError("source must be a regular file")
            if not 12 <= status.st_size <= MAX_INPUT_BYTES:
                raise MflError("source size is outside the WAV input budget")
            self._original_signature = _signature(status)
            self._size = status.st_size
            self._file = os.fdopen(descriptor, "rb", buffering=0)
            descriptor = None
            self._validate_structure()
        except BaseException:
            if self._file is not None:
                self._file.close()
            if descriptor is not None:
                os.close(descriptor)
            raise

    def __enter__(self):
        self._require_open()
        return self

    def __exit__(self, exception_type, exception, traceback):
        self.close()

    def close(self):
        if self._file is not None:
            self._file.close()

    def _require_open(self):
        if self._file is None or self._file.closed:
            raise MflError("source reader is closed")

    def _unchanged(self):
        self._require_open()
        if _signature(os.fstat(self._file.fileno())) != self._original_signature:
            raise MflError("source changed during analysis")

    def _read_exact(self, count):
        data = self._file.read(count)
        if len(data) != count:
            raise MflError("truncated WAV input")
        return data

    def _validate_structure(self):
        header = self._read_exact(12)
        if header[:4] != b"RIFF" or header[8:] != b"WAVE":
            raise MflError("only classic little-endian RIFF/WAVE is supported")
        if struct.unpack("<I", header[4:8])[0] + 8 != self._size:
            raise MflError("RIFF size does not match source size")

        found_format = False
        found_data = False
        position = 12
        chunk_count = 0
        while position < self._size:
            chunk_count += 1
            if chunk_count > MAX_CHUNKS:
                raise MflError("RIFF chunk count exceeds policy")
            if self._size - position < 8:
                raise MflError("incomplete RIFF chunk header")
            chunk_id, count = struct.unpack("<4sI", self._read_exact(8))
            payload_start = position + 8
            payload_end = payload_start + count
            next_position = payload_end + (count & 1)
            if next_position > self._size:
                raise MflError("RIFF chunk length or padding exceeds source")

            if chunk_id == b"fmt ":
                if found_format:
                    raise MflError("duplicate WAV format chunk")
                if count not in (16, 18):
                    raise MflError("only 16-byte PCM or 18-byte PCM with zero extension is supported")
                tag, channels, rate, byte_rate, alignment, bits = struct.unpack(
                    "<HHIIHH", self._read_exact(16)
                )
                if count == 18 and struct.unpack("<H", self._read_exact(2))[0] != 0:
                    raise MflError("18-byte PCM format requires zero extension length")
                self._float32 = self._allow_float and tag == 3 and bits == 32
                if not self._float32 and (tag != 1 or bits not in (16, 24)):
                    raise MflError("only signed PCM16/24 is supported")
                if not 1 <= channels <= MAX_CHANNELS:
                    raise MflError("only mono/stereo WAV is supported")
                if not MIN_SAMPLE_RATE <= rate <= MAX_SAMPLE_RATE:
                    raise MflError("sample rate is outside policy")
                if alignment != channels * (bits // 8):
                    raise MflError("invalid WAV block alignment")
                if byte_rate != rate * alignment:
                    raise MflError("invalid WAV byte rate")
                self._channels = channels
                self._sample_rate = rate
                self._block_align = alignment
                self._bits_per_sample = bits
                found_format = True
            elif chunk_id == b"data":
                if not found_format:
                    raise MflError("WAV format must precede data")
                if found_data:
                    raise MflError("duplicate WAV data chunk")
                if count % self._block_align:
                    raise MflError("WAV data contains an incomplete audio frame")
                self._data_start = payload_start
                self._data_bytes = count
                self._frame_count = count // self._block_align
                if self._frame_count > self._sample_rate * MAX_DURATION_SECONDS:
                    raise MflError("WAV duration exceeds policy")
                found_data = True

            # Unknown chunks are inert; no metadata-size allocation is needed.
            self._file.seek(next_position)
            position = next_position

        if not found_format or not found_data:
            raise MflError("WAV requires exactly one format and one data chunk")
        self._unchanged()

    @property
    def info(self):
        """A copy of source metadata, without its not-yet-computed hash."""
        return {
            "sample_rate_hz": self._sample_rate,
            "frame_count": self._frame_count,
            "channels": self._channels,
            "encoding": "IEEE_FLOAT32LE" if self._float32 else f"PCM_S{self._bits_per_sample}LE",
        }

    @property
    def bits_per_sample(self):
        return self._bits_per_sample

    @property
    def analysis_bits(self):
        """Every finite binary32 sample is an exact integer multiple of 2**-149."""
        return 150 if self._float32 else self.bits_per_sample

    @property
    def sha256(self):
        if self._sha256 is None:
            raise MflError("source hash requires a fully consumed frame iterator")
        return self._sha256

    def _hash_bytes(self, count, digest):
        while count:
            block = self._read_exact(min(count, 65536))
            digest.update(block)
            count -= len(block)

    def hash_source(self):
        """Hash the entire structurally validated source without PCM decoding."""
        self._require_open()
        if self._iterating:
            raise MflError("source frame iteration is active")
        self._iterating = True
        try:
            self._unchanged()
            self._file.seek(0)
            digest = hashlib.sha256()
            self._hash_bytes(self._size, digest)
            self._unchanged()
            return digest.hexdigest()
        finally:
            self._iterating = False

    def hash_pcm(self):
        """Hash just the declared PCM data chunk, independent of WAV metadata."""
        self._require_open()
        if self._iterating:
            raise MflError("source frame iteration is active")
        self._unchanged()
        self._file.seek(self._data_start)
        digest = hashlib.sha256()
        self._hash_bytes(self._data_bytes, digest)
        self._unchanged()
        return digest.hexdigest()

    def iter_frames(self, chunk_frames=4096):
        """Yield ``(start_frame, list[tuple[int,...]])`` and hash all bytes.

        No hash is exposed for a partial/failed iteration. Repeated complete
        passes are allowed on an unchanged source; overlapping passes are not.
        """
        integer(chunk_frames, "chunk_frames", 1, MAX_BLOCK_FRAMES)
        self._require_open()
        if self._iterating:
            raise MflError("overlapping source iterations are not supported")
        self._iterating = True
        self._sha256 = None
        try:
            self._unchanged()
            self._file.seek(0)
            digest = hashlib.sha256()
            self._hash_bytes(self._data_start, digest)
            start = 0
            while start < self._frame_count:
                frames = min(chunk_frames, self._frame_count - start)
                raw = self._read_exact(frames * self._block_align)
                digest.update(raw)
                if self._float32:
                    decoded = []
                    for frame in struct.iter_unpack("<" + "f" * self._channels, raw):
                        if not all(-1. <= v <= 1. for v in frame):
                            raise MflError("nonfinite or out-of-range float sample")
                        decoded.append(tuple(int(v * (1 << 149)) for v in frame))
                elif self._bits_per_sample == 16:
                    sample_format = "<" + "h" * self._channels
                    decoded = list(struct.iter_unpack(sample_format, raw))
                else:
                    decoded = []
                    width = self._block_align
                    for offset in range(0, len(raw), width):
                        decoded.append(tuple(
                            int.from_bytes(raw[index:index + 3], "little", signed=True)
                            for index in range(offset, offset + width, 3)
                        ))
                yield start, decoded
                start += frames
            remaining = self._size - self._data_start - self._data_bytes
            self._hash_bytes(remaining, digest)
            self._unchanged()
            self._sha256 = digest.hexdigest()
        finally:
            self._iterating = False
