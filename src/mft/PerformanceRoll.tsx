import { useEffect, useRef, type RefObject } from 'react';
import type { Prepared } from './folder';
import type { Alignment } from './visualSignals';

// Five seconds of estimated pitches. Display only already-visible note
// segments, including cuts in the middle of a long held note on seek.
export function PerformanceRoll({
  timeline,
  media,
  clock,
}: {
  timeline: Prepared;
  media: RefObject<HTMLMediaElement>;
  clock: Alignment;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext('2d');
    if (!ctx || !timeline.bank.notes) return;
    const notes = timeline.bank.intervals(clock);
    const ends: number[] = [];
    notes.forEach((n, i) => ends.push(Math.max(ends[i - 1] ?? 0, n.time + n.duration)));
    let last = -1;
    function draw() {
      const t = media.current?.currentTime ?? 0;
      if (last === t) return;
      last = t;
      const x = (s: number) => 596 + 118 * (s - t);
      const y = (k: number) => 154 - (k - 24) * 1.85;
      ctx.fillStyle = '#080e21';
      ctx.fillRect(0, 0, 600, 160);
      ctx.fillStyle = '#182641';
      for (let j = 24; j <= 96; j += 12) ctx.fillRect(0, y(j), 600, 2);
      for (let s = Math.floor(t); s > t - 5; s--) ctx.fillRect(x(s), 0, 1, 160);
      let lo = 0,
        hi = ends.length;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (ends[mid] <= t - 5) lo = mid + 1;
        else hi = mid;
      }
      for (let i = lo; i < notes.length && notes[i].time <= t; i++) {
        const n = notes[i];
        ctx.fillStyle = n.pitch < 48 ? '#55e7c2' : n.pitch < 72 ? '#ffba65' : '#de96ff';
        ctx.globalAlpha = 0.5 + (0.5 * n.velocity) / 127;
        ctx.fillRect(x(n.time), y(n.pitch) - 2, Math.max(3, 118 * Math.min(n.duration, t - n.time)), 5);
      }
      ctx.globalAlpha = 1;
      ctx.fillStyle = '#9eeaff';
      ctx.fillRect(596, 0, 3, 160);
    }
    draw();
    const id = window.setInterval(draw, 50);
    return () => clearInterval(id);
  }, [timeline, clock, media]);
  return (
    <canvas
      ref={ref}
      width={600}
      height={160}
      aria-label="Estimated notes over the past five seconds"
      className="block w-full rounded-md"
    />
  );
}
