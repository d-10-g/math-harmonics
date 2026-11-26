"""Portable import identity and strict readback, shared by the kit and worker."""

import hashlib
import os
from pathlib import Path
import re
import stat

if __package__:
    from .src import policy
    from .src.timeline import TimelineReader, _check_members, _file, _hash, _keys, _parse_manifest
else:
    from src import policy
    from src.timeline import TimelineReader, _check_members, _file, _hash, _keys, _parse_manifest


IMPORT_SCHEMA = "mft-kit-audio-import/1.0.0"
RECEIPT_LIMIT = 4096
IMPORT_MEMBERS = ("timeline", "audio.wav", "import.json")
IMPORT_FORMATS = {".aif": "aiff", ".aiff": "aiff", ".aifc": "aiff",
                  ".mp3": "mp3", ".m4a": "m4a"}


def import_format(source):
    return IMPORT_FORMATS.get(Path(source).suffix.lower())


def original_identity(source, *, snapshot=None):
    """Hash the bounded original and optionally stage those exact bytes for decoding."""
    descriptor = os.open(source, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    with os.fdopen(descriptor, "rb") as stream:
        before = os.fstat(stream.fileno())
        if not stat.S_ISREG(before.st_mode):
            raise policy.MflError("original audio must be a regular file")
        if not 1 <= before.st_size <= policy.MAX_INPUT_BYTES:
            raise policy.MflError("original audio size is outside the input budget")
        output = snapshot.open("xb") if snapshot is not None else None
        try:
            digest = hashlib.sha256()
            remaining = before.st_size
            while remaining:
                block = stream.read(min(remaining, 1 << 20))
                if not block:
                    raise policy.MflError("original audio changed while reading")
                digest.update(block)
                if output is not None:
                    output.write(block)
                remaining -= len(block)
            after = os.stat(source, follow_symlinks=False)
            if (before.st_dev, before.st_ino, before.st_size, before.st_mtime_ns, before.st_ctime_ns) != (
                    after.st_dev, after.st_ino, after.st_size, after.st_mtime_ns, after.st_ctime_ns):
                raise policy.MflError("original audio changed while reading")
            return {"sha256": digest.hexdigest(), "byte_count": before.st_size}
        finally:
            if output is not None:
                output.close()


def has_import_receipt(directory_fd):
    try:
        os.stat("import.json", dir_fd=directory_fd, follow_symlinks=False)
    except FileNotFoundError:
        return False
    return True


def read_import_receipt(directory_fd, *, allow_finder_metadata=False):
    _check_members(directory_fd, IMPORT_MEMBERS, allow_finder_metadata=allow_finder_metadata)
    with _file("import.json", directory_fd) as stream:
        payload = stream.read(RECEIPT_LIMIT + 1)
    if len(payload) > RECEIPT_LIMIT:
        raise policy.MflError("audio import receipt exceeds its byte budget")
    receipt = _parse_manifest(payload)
    _keys(receipt, "schema original decoder timeline_manifest_sha256", "audio import receipt")
    if receipt["schema"] != IMPORT_SCHEMA:
        raise policy.MflError("unsupported audio import schema")
    _hash(receipt["timeline_manifest_sha256"], "imported timeline manifest")
    original = receipt["original"]
    _keys(original, "format sha256 byte_count", "original audio")
    if original["format"] not in IMPORT_FORMATS.values():
        raise policy.MflError("unsupported original audio format")
    _hash(original["sha256"], "original audio")
    policy.integer(original["byte_count"], "original audio bytes", 1, policy.MAX_INPUT_BYTES)
    decoder = receipt["decoder"]
    _keys(decoder, "name os_version os_build pcm_encoding clipped_samples", "audio decoder")
    if decoder["name"] != "macOS afconvert" or decoder["pcm_encoding"] != "IEEE_FLOAT32LE":
        raise policy.MflError("unsupported audio decoder or decoded encoding")
    policy.integer(decoder["clipped_samples"], "clipped samples")
    for key, pattern in (("os_version", r"[0-9]{1,4}(?:\.[0-9]{1,4}){0,3}"),
                         ("os_build", r"[A-Za-z0-9]{1,32}")):
        if type(decoder[key]) is not str or not re.fullmatch(pattern, decoder[key]):
            raise policy.MflError("invalid macOS decoder version")
    # Verify the member type and its single-link requirement before opening the WAV reader.
    with _file("audio.wav", directory_fd):
        pass
    return receipt


def verify_original(source, receipt):
    original = receipt["original"]
    identity = original_identity(source)
    if identity["byte_count"] != original["byte_count"] or identity["sha256"] != original["sha256"]:
        raise policy.MflError("original audio SHA-256 or byte count mismatch")


def verify_import_timeline(reader, playback_audio, receipt):
    if reader.manifest_sha256 != receipt["timeline_manifest_sha256"]:
        raise policy.MflError("imported timeline manifest SHA-256 mismatch")
    pcm = reader.manifest["source"]
    if pcm["encoding"] != receipt["decoder"]["pcm_encoding"]:
        raise policy.MflError("imported timeline encoding differs from its decoder receipt")
    policy.integer(receipt["decoder"]["clipped_samples"], "clipped samples", 0,
                   pcm["frame_count"] * pcm["channels"])
    TimelineReader.verify_source(reader, playback_audio)
