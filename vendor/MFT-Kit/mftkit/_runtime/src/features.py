"""Versioned PCM window measurements, independent of storage and dynamics."""

from collections import deque
from dataclasses import dataclass
import math

from .policy import MAX_GRIDS, MAX_WINDOW_FRAMES, MflError, integer


@dataclass(frozen=True)
class Grid:
    window_frames: int
    hop_frames: int

    def __post_init__(self):
        integer(self.window_frames, "window_frames", 1, MAX_WINDOW_FRAMES)
        integer(self.hop_frames, "hop_frames", 1, self.window_frames)

    def count(self, frame_count):
        integer(frame_count, "frame_count")
        if frame_count < self.window_frames:
            return 0
        return 1 + (frame_count - self.window_frames) // self.hop_frames


def validate_grids(grids):
    """Return a bounded tuple without consuming an unbounded iterable."""
    result = []
    for grid in grids:
        if not isinstance(grid, Grid):
            raise MflError("grids must contain Grid objects")
        if len(result) == MAX_GRIDS:
            raise MflError(f"at most {MAX_GRIDS} grids are supported")
        if grid in result:
            raise MflError("duplicate analysis grid")
        result.append(grid)
    if not result:
        raise MflError("at least one grid is required")
    return tuple(result)


class _Window:
    def __init__(self, grid, channels):
        self.grid = grid
        self.frames = deque()
        self.squares = [0] * channels
        self.peaks = [deque() for _ in range(channels)]

    def push(self, index, frame):
        width = self.grid.window_frames
        if len(self.frames) == width:
            old = self.frames.popleft()
            for channel, value in enumerate(old):
                self.squares[channel] -= value * value
        self.frames.append(frame)
        for channel, value in enumerate(frame):
            self.squares[channel] += value * value
            peak = self.peaks[channel]
            while peak and peak[0][0] <= index - width:
                peak.popleft()
            magnitude = abs(value)
            while peak and peak[-1][1] <= magnitude:
                peak.pop()
            peak.append((index, magnitude))


def iter_measurements(blocks, grids, bits_per_sample, channels, frame_count):
    """Yield (grid_index, start_frame, rms_tuple, peak_tuple).

    blocks yields contiguous (start_frame, frames) records. Exact rolling integer
    sums and monotonic peak queues make work linear in frames * grids * channels,
    independent of overlap. Memory is bounded by windows and input block size.
    """
    grids = validate_grids(grids)
    if type(bits_per_sample) is not int or bits_per_sample not in (16, 24, 150):
        raise MflError("only signed PCM16/24 measurements are supported")
    integer(channels, "channels", 1, 2)
    integer(frame_count, "frame_count")
    divisor = 1 << (bits_per_sample - 1)
    upper = divisor if bits_per_sample == 150 else divisor-1
    windows = [_Window(grid, channels) for grid in grids]
    position = 0
    for start, frames in blocks:
        if type(start) is not int or start != position:
            raise MflError("PCM blocks are not contiguous")
        for frame in frames:
            if len(frame) != channels or any(
                type(q) is not int or not -divisor <= q <= upper for q in frame
            ):
                raise MflError("invalid signed PCM frame")
            if position >= frame_count:
                raise MflError("more PCM frames than declared")
            # Retain a snapshot even when an API caller reuses mutable lists.
            frame = tuple(frame)
            for grid_index, window in enumerate(windows):
                window.push(position, frame)
                grid = window.grid
                start_frame = position + 1 - grid.window_frames
                if start_frame >= 0 and start_frame % grid.hop_frames == 0:
                    rms = tuple(
                        math.sqrt(total / grid.window_frames) / divisor
                        for total in window.squares
                    )
                    peak = tuple(queue[0][1] / divisor for queue in window.peaks)
                    yield grid_index, start_frame, rms, peak
            position += 1
    if position != frame_count:
        raise MflError("fewer PCM frames than declared")
