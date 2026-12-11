import { memo } from 'react';
import type { FlightShowcase } from '../lib/flightEffects';

// Small vector studies of each scene. Static paths keep the gallery independent
// of the WebGL renderer, including while a headset owns its drawing buffer.
const motifs: Record<FlightShowcase, [string, string, number, number]> = {
  'lumen-tide': ['#36ecff', '#fa62c5', 3, 1],
  'coral-spiral': ['#ffb74a', '#ff5398', 5, 2],
  supernova: ['#ff5768', '#ffed9d', 12, 1],
  'neon-highway': ['#22e3ff', '#ef48ff', 2, 0],
  'cosmic-jelly': ['#7295ff', '#4cffe3', 4, 3],
  stargate: ['#ae62ff', '#62d7ff', 1, 4],
  'aurora-dream': ['#4dffce', '#987bff', 1, 0],
  'quantum-garden': ['#a8ff6c', '#22ebe0', 7, 3],
  'clockwork-nebula': ['#ffcd6b', '#ff6f37', 8, 5],
  'electric-tempest': ['#50caff', '#9d41ff', 12, 0],
  'prism-bloom': ['#ff56cd', '#ffe276', 6, 1],
  'bubble-ballet': ['#9efaff', '#ffa7fa', 1, 3],
  'mobius-dream': ['#f996ff', '#54a9ff', 2, 2],
  'crystal-galaxy': ['#57f5f4', '#9565ff', 6, 5],
  'event-horizon': ['#ffc278', '#ff4851', 2, 4],
  'petrol-nebula': ['#56ffce', '#b054ff', 4, 2],
  'mermaid-lagoon': ['#4dfdd9', '#fa8eda', 3, 0],
  'solar-forge': ['#ffeb7e', '#ff6a09', 9, 4],
};

export default memo(function SceneArt({ id }: { id: FlightShowcase }) {
  const [a, b, lobes, style] = motifs[id];
  const { sin, cos, PI } = Math;
  const paths = Array.from({ length: 18 }, (_, index) => {
    const v = index / 17, steps = style === 5 ? lobes * 2 : 96;
    return Array.from({ length: steps + 1 }, (_, i) => {
      const u = i / steps, t = u * 2 * PI, phase = t * lobes + v * 2.8;
      const r = 22 + 11 * sin(phase) + 5 * v;
      let x = cos(t) * r * 1.37, y = sin(t) * r;
      if (style === 0) {
        x = (u - .5) * 166;
        y = (v - .5) * 28 + 13 * sin(phase) + 6 * sin(3 * phase + v);
      } else if (style === 2) {
        x = 42*cos(t) + 12*sin(phase);
        y = 18*sin(t*2+v*2) + 13*cos(phase);
      } else if (style === 3) {
        x = 23*cos(t) + 30*sin(v*lobes*2);
        y = 21*sin(t) + 11*cos(v*lobes*2);
      } else if (style === 4) {
        x = (29 + 26*v)*cos(t);
        y = (22 + 10*sin(phase))*sin(t) + 7*cos(t + v*5);
      } else if (style === 5) {
        x = (i % 2 ? 54 : 23) * cos(t+v*.85);
        y = (i % 2 ? 34 : 14) * sin(t+v*.85);
      }
      return (i ? 'L' : 'M') + x.toFixed(1) + ' ' + y.toFixed(1);
    }).join('');
  });
  return <svg aria-hidden="true" viewBox="0 0 160 92" preserveAspectRatio="xMidYMid slice">
    <defs>
      <linearGradient id={id+'-stroke'} x2="1" y2=".45">
        <stop stopColor={a} /><stop offset=".55" stopColor={b} /><stop offset="1" stopColor={a} />
      </linearGradient>
      <radialGradient id={id+'-fill'}>
        <stop stopColor={b} stopOpacity=".26" /><stop offset="1" stopColor={a} stopOpacity=".03" />
      </radialGradient>
    </defs>
    <rect width="160" height="92" fill={`url(#${id}-fill)`}/>
    <g transform="translate(80 37) rotate(-10)" stroke={`url(#${id}-stroke)`} fill="none">
      {paths.map((d,i) => <path key={i} d={d} strokeWidth={i%5 === 0 ? 1.1 : .65} opacity={.4+i*.03}/>)}
    </g>
  </svg>;
});
