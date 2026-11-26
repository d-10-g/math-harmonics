"""Decode a portable audio import with the macOS system audio tools."""

from functools import partial
import math
from pathlib import Path
import plistlib
import resource
import struct
import subprocess
import sys
import tempfile
import xml.etree.ElementTree as ET

from import_receipt import import_format, original_identity
from src.pcm import WavReader
from src.policy import (MAX_CHANNELS, MAX_CHUNKS, MAX_DURATION_SECONDS, MAX_INPUT_BYTES,
                        MAX_SAMPLE_RATE, MIN_SAMPLE_RATE, MflError)


_FILE_TYPES = {"aiff": {"AIFF", "AIFC"}, "mp3": {"MPG3"}, "m4a": {"m4af", "mp4f"}}
_CODECS = {"aiff": {"lpcm"}, "mp3": {".mp3"},
           "m4a": {"aac", "aach", "aacp", "aacl", "aace", "aacf", "aacg", "aacs", "alac"}}
_PCM_ENCODING = "IEEE_FLOAT32LE"
_FLOAT_SUBFORMAT = bytes.fromhex("0300000000001000800000aa00389b71")
_COMMAND_LOG_LIMIT = 1 << 20


def _limit_output(max_file_bytes):
    # subprocess calls this only in its child, in the single-threaded kit worker.
    _, inherited_hard_limit = resource.getrlimit(resource.RLIMIT_FSIZE)
    if inherited_hard_limit != resource.RLIM_INFINITY:
        max_file_bytes = min(inherited_hard_limit, max_file_bytes)
    resource.setrlimit(resource.RLIMIT_FSIZE, (max_file_bytes, max_file_bytes))


def _run(command, scratch, *, timeout, output_limit, failure):
    # Use bounded files for native-tool output as well as for the decoded WAV.
    with tempfile.TemporaryFile(dir=scratch) as stdout, tempfile.TemporaryFile(dir=scratch) as stderr:
        try:
            result = subprocess.run(command, cwd=scratch, stdin=subprocess.DEVNULL, stdout=stdout,
                                    stderr=stderr, timeout=timeout, check=False,
                                    preexec_fn=partial(_limit_output, output_limit))
        except subprocess.TimeoutExpired as error:
            raise MflError(f"{failure} within the time budget") from error
        except subprocess.SubprocessError as error:
            raise MflError(failure) from error
        if result.returncode:
            raise MflError(failure)
        stdout.seek(0)
        output = stdout.read(_COMMAND_LOG_LIMIT + 1)
        if len(output) > _COMMAND_LOG_LIMIT:
            raise MflError("macOS audio metadata exceeds the import budget")
        return output


def _inspect(snapshot, scratch, file_format):
    metadata = _run(["/usr/bin/afinfo", "-x", str(snapshot)], scratch, timeout=15,
                    output_limit=_COMMAND_LOG_LIMIT, failure="macOS could not inspect the audio file")
    try:
        files = ET.fromstring(metadata).findall("{*}audio_file")
        if len(files) != 1:
            raise ValueError("expected one audio file")
        audio = files[0]
        tracks = audio.findall("{*}tracks/{*}track")
        if len(tracks) != 1:
            raise ValueError("expected one audio track")
        track = tracks[0]
        container = audio.findtext("{*}file_type", "").strip("'")
        codec = track.findtext("{*}format_type", "").strip()
        channels = int(track.findtext("{*}num_channels", ""))
        rate = float(track.findtext("{*}sample_rate", ""))
        duration = float(track.findtext("{*}duration", ""))
    except (ET.ParseError, ValueError) as error:
        raise MflError("audio import requires one track with readable macOS audio metadata") from error
    if container not in _FILE_TYPES[file_format] or codec not in _CODECS[file_format]:
        raise MflError(f"audio container or codec does not match the supported {file_format.upper()} formats")
    if not 1 <= channels <= MAX_CHANNELS or not (MIN_SAMPLE_RATE <= rate <= MAX_SAMPLE_RATE and rate.is_integer()):
        raise MflError("audio import requires mono/stereo at an integer sample rate of 8–192 kHz")
    if not 0 <= duration <= MAX_DURATION_SECONDS:
        raise MflError("audio duration is outside the import budget")
    if 56 + math.ceil(duration * rate) * channels * 4 > MAX_INPUT_BYTES:
        raise MflError("estimated decoded WAV exceeds the input budget")
    return int(rate), channels


def _wave_format(fmt, rate, channels):
    if len(fmt) not in (16, 18, 40):
        return False
    tag, wave_channels, wave_rate, byte_rate, stride, bits = struct.unpack("<HHIIHH", fmt[:16])
    if (wave_channels, wave_rate, byte_rate, stride, bits) != (channels, rate, rate * channels * 4, channels * 4, 32):
        return False
    if tag == 3:
        return len(fmt) == 16 or fmt[16:] == b"\x00\x00"
    return tag == 0xFFFE and len(fmt) == 40 and fmt[16:20] == b"\x16\x00\x20\x00" and fmt[24:] == _FLOAT_SUBFORMAT


def _wave_payload(stream, size, rate, channels):
    """Locate the generated float audio payload, allowing Apple's extensible header."""
    header = stream.read(12)
    if header != struct.pack("<4sI4s", b"RIFF", size - 8, b"WAVE"):
        raise MflError("invalid WAV from macOS audio decoder")
    found_format = False
    payload = None
    for _ in range(MAX_CHUNKS):
        if stream.tell() == size:
            break
        header = stream.read(8)
        if len(header) != 8:
            raise MflError("truncated chunk header in decoded WAV")
        name, length = struct.unpack("<4sI", header)
        start = stream.tell()
        end = start + length + (length & 1)
        if end > size:
            raise MflError("truncated chunk in decoded WAV")
        if name == b"fmt ":
            if found_format or length not in (16, 18, 40) or not _wave_format(stream.read(length), rate, channels):
                raise MflError("macOS decoder changed the source clock or emitted unsupported PCM")
            found_format = True
        if name == b"data":
            if not found_format or payload is not None or length % (channels * 4):
                raise MflError("invalid PCM frame data in decoded WAV")
            payload = start, length
        stream.seek(end)
    if stream.tell() != size or payload is None:
        raise MflError("decoded WAV is missing PCM or exceeds the chunk budget")
    return payload


def _canonical_wave(decoded, destination, rate, channels):
    """Write a classic float WAV, retaining in-range samples exactly."""
    size = decoded.stat().st_size
    if not 12 <= size <= MAX_INPUT_BYTES:
        raise MflError("decoded WAV size is outside the input budget")
    clipped_samples = 0
    with decoded.open("rb") as source:
        offset, nbytes = _wave_payload(source, size, rate, channels)
        frames = nbytes // (channels * 4)
        if frames > MAX_DURATION_SECONDS * rate or nbytes + 56 > MAX_INPUT_BYTES:
            raise MflError("decoded audio exceeds the duration or WAV size budget")
        source.seek(offset)
        with destination.open("xb") as wav:
            wav.write(struct.pack("<4sI4s4sIHHIIHH4sII4sI", b"RIFF", nbytes + 48, b"WAVE",
                                  b"fmt ", 16, 3, channels, rate, rate * channels * 4, channels * 4, 32,
                                  b"fact", 4, frames, b"data", nbytes))
            remaining = nbytes
            while remaining:
                count = min(remaining, 1 << 20)
                block = source.read(count)
                if len(block) != count:
                    raise MflError("decoded PCM was truncated")
                clipped_block = None
                for index, (bits,) in enumerate(struct.iter_unpack("<I", block)):
                    magnitude = bits & 0x7FFFFFFF
                    if magnitude <= 0x3F800000:
                        continue
                    if magnitude >= 0x7F800000:
                        raise MflError("decoded audio contains nonfinite samples")
                    if clipped_block is None:
                        clipped_block = bytearray(block)
                    full_scale = (bits & 0x80000000) | 0x3F800000
                    struct.pack_into("<I", clipped_block, index * 4, full_scale)
                    clipped_samples += 1
                wav.write(block if clipped_block is None else clipped_block)
                remaining -= count
    with WavReader(destination, allow_float=True):
        pass
    return clipped_samples


def decode(source: Path, work: Path) -> tuple[Path, dict]:
    """Decode one read-only source snapshot to a WAV on its native decoded frame clock."""
    file_format = import_format(source)
    if not file_format:
        raise MflError("audio import requires an AIFF, MP3 or M4A source")
    if sys.platform != "darwin":
        raise MflError("AIFF, MP3 and M4A import requires macOS")
    with Path("/System/Library/CoreServices/SystemVersion.plist").open("rb") as system_version:
        os_info = plistlib.load(system_version)
    destination = work / "audio.wav"
    with tempfile.TemporaryDirectory(prefix="decode-", dir=work) as folder:
        scratch = Path(folder)
        snapshot = scratch / f"input.{file_format}"
        identity = original_identity(source, snapshot=snapshot)
        rate, channels = _inspect(snapshot, scratch, file_format)
        decoded = scratch / "decoded.wav"
        _run(["/usr/bin/afconvert", "--codec-manuf", "appl", "-f", "WAVE", "-d", "LEF32", "--no-filler",
              str(snapshot), str(decoded)],
             scratch, timeout=300, output_limit=MAX_INPUT_BYTES,
             failure=f"macOS could not decode the {file_format.upper()} audio")
        snapshot.unlink()
        clipped_samples = _canonical_wave(decoded, destination, rate, channels)
    return destination, {
        "original": {"format": file_format, **identity},
        "decoder": {"name": "macOS afconvert", "os_version": os_info["ProductVersion"],
                    "os_build": os_info["ProductBuildVersion"], "pcm_encoding": _PCM_ENCODING,
                    "clipped_samples": clipped_samples},
    }
