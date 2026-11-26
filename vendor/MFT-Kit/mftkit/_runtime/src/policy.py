"""Shared, non-configurable Phase 1 resource and format policy."""

from pathlib import Path

MAX_INPUT_BYTES = 1 << 30
MAX_DURATION_SECONDS = 7200
MAX_ENRICHED_SECONDS = 3600
MIN_SAMPLE_RATE = 8000
MAX_SAMPLE_RATE = 192000
MAX_CHANNELS = 2
MAX_CHUNKS = 4096
MAX_WINDOW_FRAMES = 1 << 20
MAX_GRIDS = 4
MAX_MANIFEST_BYTES = 1 << 20
MAX_PAYLOAD_BYTES = 256 << 20
MAX_JSON_DEPTH = 16
MAX_BLOCK_FRAMES = 65536
PROJECT_ROOT = Path(__file__).resolve().parent.parent


class MflError(ValueError):
    """An invalid input, unsupported format, or failed integrity check."""


def integer(value, label, minimum=0, maximum=(1 << 53) - 1):
    if type(value) is not int or not minimum <= value <= maximum:
        raise MflError(f"{label} must be an integer in [{minimum}, {maximum}]")
    return value
