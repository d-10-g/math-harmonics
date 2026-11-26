import assert from 'node:assert/strict';
import { Line, LineSegments, ShaderMaterial } from 'three';
import { createMftLandscape } from '../src/mft/MftLandscape';
import type { MftVisualTimeline } from '../src/mft/visualSignals';

// No DOM or 2D context exists in this process. The complete terrain, lettering
// and independent pitch traces must still be constructible on every view entry.
export function validateMftLandscape(timeline: MftVisualTimeline) {
  const sampled: number[] = [];
  const landscape = createMftLandscape({
    durationSeconds: 2.625,
    sampleVisual(time, alignment) {
      sampled.push(time);
      return timeline.sampleVisual(time, alignment);
    },
  }, 'causal');
  try {
    const cursor = landscape.group.children.find((object): object is Line => object instanceof Line && !(object instanceof LineSegments));
    assert.ok(cursor);
    const heights = () => Array.from(cursor.geometry.getAttribute('position').array);
    const cursorStart = () => cursor.geometry.getIndex()!.getX(0);
    const rewind = () => {
      sampled.length = 0;
      landscape.update(0, false);
      assert.equal(Math.max(...sampled), 2.625, 'The opening preview stops at a short recording’s actual end');
      assert.equal(cursorStart(), 0, 'The opening preview marks the playhead at the back edge');
      return heights();
    };
    const first = rewind();
    assert.ok(first.every(Number.isFinite));
    assert.ok(first.some((value, i) => i % 3 === 1 && value > 0.2), 'Source measurements make visible relief before playback');
    assert.ok(landscape.group.children.some(item => item instanceof LineSegments && item.geometry.getAttribute('position') === cursor.geometry.getAttribute('position') && !(item.material instanceof ShaderMaterial)));
    for (const time of [0, 0.45, 2, 8, 3600, 0.45]) {
      sampled.length = 0;
      landscape.update(time, true);
      assert.ok(Math.max(...sampled) <= time, 'Playing terrain never samples future evidence');
      assert.ok(cursorStart() > 0, 'The live playhead is at the front edge');
      assert.ok(heights().every(Number.isFinite));
    }
    assert.deepEqual(rewind(), first, 'Returning to 0:00 paused reconstructs the same measured preview');
  } finally {
    landscape.dispose();
  }
}
