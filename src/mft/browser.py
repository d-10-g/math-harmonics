"""Run the supplied MFT Kit in a fresh, private Pyodide worker filesystem."""
import os
import sys
from pathlib import Path
from types import SimpleNamespace

sys.path.insert(0, '/kit')
from scripts.corpus import assemble
from src import timeline

# MEMFS has no hard links. Only the kit's staging manifest needs one.
# Use the kit's exclusive create, keeping the original until its normal unlink.
def publish_manifest(src, dst, *, src_dir_fd, dst_dir_fd, follow_symlinks):
    if (src, dst) != ('.manifest.tmp', 'manifest.json') or follow_symlinks or src_dir_fd != dst_dir_fd:
        raise OSError('Unexpected manifest publication')
    with timeline._file(src, src_dir_fd) as source, timeline._file(dst, dst_dir_fd, write=True) as output:
        output.write(source.read())

if not hasattr(os, 'link'):
    timeline.os = SimpleNamespace(**vars(os), link=publish_manifest)

# Surface real source-pass progress without changing any measurements.
from js import mftProgress
from src import acoustic_map, music_map, note_map, percussion_map, transition_map
from src.pcm import WavReader
stage = 'Measuring levels and pitch classes'
def report(module, method, label):
    original = getattr(module, method)
    def observed(*args, **kwargs):
        global stage
        stage = label
        mftProgress(label + '…')
        return original(*args, **kwargs)
    setattr(module, method, observed)

report(percussion_map, 'extract', 'Finding attacks and pulse')
report(music_map, 'extract', 'Measuring harmony')
report(note_map, 'extract', 'Tracking pitches and notes')
report(acoustic_map, 'extract', 'Measuring timbre and space')
report(transition_map, 'extract', 'Finding transitions')
original_frames = WavReader.iter_frames
pass_number = 0
def frames(wav, *args, **kwargs):
    global pass_number
    pass_number += 1
    last = -1
    for start, block in original_frames(wav, *args, **kwargs):
        pct = start * 100 // wav.info['frame_count']
        if pct // 5 != last:
            last = pct // 5
            mftProgress(f'Pass {pass_number} · {stage} · {pct}%')
        yield start, block

WavReader.iter_frames = frames
root = Path('/kit')
(root / 'work').mkdir()
assemble(root / 'input.wav', root / 'work', root / 'output', with_score=False, profile='auto', with_kit_maps=True)
