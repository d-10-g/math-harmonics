"""Private extractor process. Its only writable root is the caller's destination parent."""
import os
from pathlib import Path
import stat
import sys
import tempfile

# Executed with -I so another project's src/scripts packages cannot shadow the engine.
sys.path.insert(0, str(Path(__file__).resolve().parent))
from import_receipt import (
    IMPORT_MEMBERS, IMPORT_SCHEMA, has_import_receipt, import_format,
    read_import_receipt, verify_import_timeline, verify_original,
)
from scripts.corpus import assemble
from src import policy
from src.timeline import TimelineReader, _check_output_parent, _directory, _file, _new_output, canonical_json


def stage_import(source, work, staged, profile):
    from decode import decode

    audio, provenance = decode(source, work)
    staged.mkdir()
    timeline = staged / "timeline"
    assemble(audio, work, timeline, with_score=False, profile=profile, with_kit_maps=True)
    playback_audio = staged / "audio.wav"
    audio.rename(playback_audio)
    with TimelineReader.for_experiment(timeline) as reader:
        receipt = {"schema": IMPORT_SCHEMA, "timeline_manifest_sha256": reader.manifest_sha256,
                   **provenance}
        directory_fd = _directory(staged)
        try:
            with _file("import.json", directory_fd, write=True) as stream:
                stream.write(canonical_json(receipt))
            verified = read_import_receipt(directory_fd)
            verify_import_timeline(reader, playback_audio, verified)
            verify_original(source, verified)
        finally:
            os.close(directory_fd)
    return IMPORT_MEMBERS


def run(source, destination, profile):
    parent = destination.parent.resolve(strict=True)
    target = parent / destination.name
    for ancestor in (parent, *parent.parents):
        handle = _directory(ancestor)
        try:
            _check_output_parent(handle)
            if has_import_receipt(handle):
                try:
                    timeline_mode = os.stat("timeline", dir_fd=handle, follow_symlinks=False).st_mode
                except FileNotFoundError:
                    pass
                else:
                    if stat.S_ISDIR(timeline_mode):
                        raise policy.MflError("output cannot be nested inside an existing audio import")
        finally:
            os.close(handle)
    if os.path.lexists(target):
        raise policy.MflError("package destination exists")
    # Calibration paths were bound at import. Restrict only this isolated writer.
    policy.PROJECT_ROOT = parent
    with tempfile.TemporaryDirectory(prefix=".mftkit-", dir=parent) as tmp:
        work = Path(tmp)
        staged = work / "ready.mft"
        if import_format(source):
            members = stage_import(source, work, staged, profile)
        else:
            assemble(source, work, staged, with_score=False, profile=profile, with_kit_maps=True)
            with TimelineReader.for_experiment(staged) as reader:
                reader.verify_source(source)
                members = ("features", "maps", "manifest.json") if "maps" in reader.manifest else (
                    "features", "manifest.json")
        handle = _new_output(target)
        moved = []
        try:
            # All renames stay on one filesystem. Publish the commit marker last.
            for entry in members:
                os.rename(staged / entry, entry, dst_dir_fd=handle)
                moved.append(entry)
        except BaseException:
            for entry in reversed(moved):
                os.rename(entry, staged / entry, src_dir_fd=handle)
            target.rmdir()
            raise
        finally:
            os.close(handle)


if __name__ == "__main__":
    try:
        run(Path(sys.argv[1]), Path(sys.argv[2]), sys.argv[3])
    except (OSError, policy.MflError) as error:
        sys.exit(str(error))
