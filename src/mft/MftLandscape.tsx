import { useEffect, useMemo, type ReactNode } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { useXR } from '@react-three/xr';
import * as THREE from 'three';
import type { Alignment } from './recording';
import type { MftVisualTimeline } from './visualSignals';
import { LANDSCAPE_ROTATION } from './views';

const WIDTH = 17;
const DEPTH = 10.6;
const COLUMNS = 96;
const ROWS = 72;
const HISTORY_SECONDS = 8;
const keyNames = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const deckWidth = WIDTH + 2;
const deckDepth = DEPTH + 3.2;
const smooth = (x: number) => x * x * (3 - 2 * x);
const vertexShader = `
  varying vec3 vPos, vN, vEye;
  varying float wall;
  attribute float cut;
  void main() {
    wall = cut; vPos = position; vN = normalize(normalMatrix * normal);
    vec4 eye = modelViewMatrix * vec4(position, 1.);
    vEye = -eye.xyz; gl_Position = projectionMatrix * eye;
  }`;
const fragmentShader = `
  varying vec3 vPos, vN, vEye;
  varying float wall;
  float rule(float x) {
    float w = max(fwidth(x), .0005);
    float dist = abs(fract(x+.5)-.5);
    return (1.-smoothstep(.36*w,1.15*w,dist)) * (1.-smoothstep(.23,.54,w));
  }
  void main() {
    float h = max(0.,vPos.y);
    vec3 n = normalize(vN), v = normalize(vEye);
    if(!gl_FrontFacing) n=-n;
    float light = max(0.,dot(n,normalize(vec3(-.58,.76,.5))));
    float fresnel = pow(clamp(1.-abs(dot(n,v)),0.,1.),2.8);
    vec3 bed = mix(vec3(.014,.053,.138),vec3(.012,.105,.26),smoothstep(.0,1.02,h));
    vec3 rock = mix(bed,vec3(.018,.36,.29),smoothstep(.72,2.24,h));
    rock = mix(rock,vec3(.77,.29,.075),smoothstep(2.30,3.68,h));
    float minor = rule(vPos.y/.27);
    float major = rule(vPos.y/1.08);
    float lanes = rule((vPos.x/17.+.5)*12.-.5);
    float beats = rule((vPos.z/10.6+.5)*8.);
    vec3 contour = mix(vec3(.12,.80,.70),vec3(1.,.65,.24),smoothstep(2.5,4.5,h));
    vec3 face = rock*(.26+1.09*light)
      + contour*(.18*minor+.46*major)*smoothstep(.045,.17,h)
      + vec3(.03,.17,.20)*(.44*lanes+.32*beats)
      + vec3(.07,.20,.19)*fresnel;
    // Cut edges expose the profile in cross section, like a physical relief map.
    vec3 strata = mix(vec3(.007,.016,.046),vec3(.026,.108,.125),smoothstep(-.36,3.4,vPos.y));
    strata += contour*(minor*.115+major*.23) * (.48+.52*light);
    gl_FragColor = vec4(mix(face,strata,wall),1.);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`;

// The deck lettering is fixed and small. Draw it as one indexed mesh so the
// landscape never needs a second canvas, a font download or a texture atlas.
const glyphs: Record<string, string[]> = {
  A: ['010', '101', '111', '101', '101'], B: ['110', '101', '110', '101', '110'],
  C: ['111', '100', '100', '100', '111'], D: ['110', '101', '101', '101', '110'],
  E: ['111', '100', '110', '100', '111'], F: ['111', '100', '110', '100', '100'],
  G: ['111', '100', '101', '101', '111'], '#': ['01010', '11111', '01010', '11111', '01010'],
  N: ['1001', '1101', '1011', '1001', '1001'], O: ['111', '101', '101', '101', '111'],
  W: ['10001', '10001', '10101', '10101', '01010'], S: ['111', '100', '111', '001', '111'],
  '−': ['000', '000', '111', '000', '000'], '2': ['111', '001', '111', '100', '111'],
  '4': ['101', '101', '111', '001', '001'], '6': ['111', '100', '111', '101', '111'],
  '8': ['111', '101', '111', '101', '111'], '0': ['111', '101', '101', '101', '111'],
  '1': ['010', '110', '010', '010', '111'], '3': ['111', '001', '111', '001', '111'],
  '5': ['111', '100', '111', '001', '111'], '7': ['111', '001', '010', '010', '010'],
  '9': ['111', '101', '111', '001', '111'], '.': ['0', '0', '0', '0', '1'],
  ' ': ['00', '00', '00', '00', '00'], I: ['111', '010', '010', '010', '111'],
  P: ['110', '101', '110', '100', '100'], R: ['110', '101', '110', '101', '101'],
  V: ['101', '101', '101', '101', '010'], T: ['111', '010', '010', '010', '010'],
  H: ['101', '101', '111', '101', '101'], Y: ['101', '101', '010', '010', '010'],
};

function makeDeckLettering(preview: boolean, span: number) {
  const xyz: number[] = [];
  const indices: number[] = [];
  const rect = (left: number, top: number, width: number, depth: number) => {
    const i = xyz.length / 3;
    xyz.push(left, 0, top, left, 0, top + depth, left + width, 0, top, left + width, 0, top + depth);
    indices.push(i, i + 1, i + 2, i + 2, i + 1, i + 3);
  };
  const label = (text: string, center: number, z: number, unit: number) => {
    const letters = [...text].map(c => glyphs[c]);
    let x = center - (letters.reduce((n, glyph) => n + glyph[0].length + 1, -1) * unit) / 2;
    for (const glyph of letters) {
      glyph.forEach((row, r) => {
        for (let c = 0; c < row.length; c++) {
          if (row[c] === '1') rect(x + c * unit, z + r * unit * 1.35, unit, unit * 1.35);
        }
      });
      x += (glyph[0].length + 1) * unit;
    }
  };
  for (let p = 0; p < 12; p++) {
    const x = WIDTH * ((p + 0.5) / 12 - 0.5);
    rect(x - 0.009, DEPTH / 2 + 0.04, 0.018, 0.12);
    label(keyNames[p], x, DEPTH / 2 + 0.27, 0.067);
  }
  for (let division = 0; division <= 8; division++) {
    const fraction = division / 8;
    const z = DEPTH * (0.5 - fraction);
    rect(WIDTH / 2 + 0.04, z - 0.012, 0.12, 0.024);
    if (division % 2) continue;
    const seconds = (preview ? 1 - fraction : fraction) * span;
    const amount = Number(seconds.toFixed(2)).toString();
    const caption = seconds === 0 ? 'NOW' : (preview ? '' : '−') + amount + 'S';
    label(caption, WIDTH / 2 + 0.57, z - 0.13, caption.length > 3 ? 0.038 : 0.05);
  }
  label(preview ? 'OPENING PREVIEW' : 'PITCH HISTORY', 0, DEPTH / 2 + 0.92, 0.086);
  const labelGeometry = new THREE.BufferGeometry();
  labelGeometry.setAttribute('position', new THREE.Float32BufferAttribute(xyz, 3));
  labelGeometry.setIndex(indices);
  return labelGeometry;
}

function makeDeck() {
  const textMaterial = new THREE.MeshBasicMaterial({ color: '#b9e2e3', toneMapped: false });
  const lettering = new THREE.Mesh(new THREE.BufferGeometry(), textMaterial);
  lettering.position.y = -0.377;
  const geometry = new THREE.BoxGeometry(deckWidth, 0.38, deckDepth);
  const material = new THREE.MeshBasicMaterial({ color: '#18314a' });
  const base = new THREE.Mesh(geometry, material);
  base.position.y = -0.58;
  return {
    lettering, base,
    setRange(preview: boolean, span: number) {
      lettering.geometry.dispose();
      lettering.geometry = makeDeckLettering(preview, span);
    },
    dispose() {
      lettering.geometry.dispose();
      textMaterial.dispose();
      material.dispose();
      geometry.dispose();
    },
  };
}

export function createMftLandscape(timeline: MftVisualTimeline, alignment: Alignment) {
  const group = new THREE.Group();
  const stride = COLUMNS + 1;
  const topCount = stride * (ROWS + 1);
  const index = (r: number, c: number) => r * stride + c;
  const faces: number[] = [];
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLUMNS; c++) {
      const a = index(r, c);
      const b = a + 1;
      const d = a + stride;
      faces.push(a, d, b, b, d, d + 1);
    }
  }

  // Each rim has its own outward normals at the hard seam with the top.
  const rim: { top: number; nx: number; nz: number }[] = [];
  const wallEdge = (count: number, get: (i: number) => number, nx: number, nz: number) => {
    const first = topCount + 2 * rim.length;
    for (let i = 0; i <= count; i++) {
      rim.push({ top: get(i), nx, nz });
      const a = first + 2 * i;
      if (i < count) faces.push(a, a + 1, a + 2, a + 2, a + 1, a + 3);
    }
  };
  wallEdge(COLUMNS, (i) => index(ROWS, i), 0, 1);
  wallEdge(COLUMNS, (i) => index(0, COLUMNS - i), 0, -1);
  wallEdge(ROWS, (i) => index(i, 0), -1, 0);
  wallEdge(ROWS, (i) => index(ROWS - i, COLUMNS), 1, 0);
  const count = topCount + rim.length * 2;
  const points = new THREE.Float32BufferAttribute(new Float32Array(count * 3), 3).setUsage(
    THREE.DynamicDrawUsage,
  );
  const normals = new THREE.Float32BufferAttribute(new Float32Array(count * 3), 3).setUsage(
    THREE.DynamicDrawUsage,
  );
  const cut = new Float32Array(count);
  cut.fill(1, topCount);
  for (let r = 0; r <= ROWS; r++) {
    for (let c = 0; c <= COLUMNS; c++) {
      points.setXYZ(index(r, c), WIDTH * (c / COLUMNS - 0.5), 0, DEPTH * (r / ROWS - 0.5));
    }
  }
  rim.forEach(({ top, nx, nz }, i) => {
    const j = topCount + i * 2;
    const x = points.getX(top);
    const z = points.getZ(top);
    points.setXYZ(j, x, 0, z);
    points.setXYZ(j + 1, x, -0.38, z);
    normals.setXYZ(j, nx, 0, nz);
    normals.setXYZ(j + 1, nx, 0, nz);
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setIndex(faces);
  geometry.setAttribute('position', points);
  geometry.setAttribute('normal', normals);
  geometry.setAttribute('cut', new THREE.Float32BufferAttribute(cut, 1));
  // Bias the faces away from the independently drawn survey lines at the same vertices.
  const material = new THREE.ShaderMaterial({
    vertexShader, fragmentShader, side: THREE.DoubleSide,
    polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1,
  });
  const terrain = new THREE.Mesh(geometry, material);
  terrain.frustumCulled = false;
  const deck = makeDeck();
  group.add(terrain, deck.lettering, deck.base);

  // The pitch lanes and one-second sections share the exact relief vertices.
  // They remain readable on the empty history at 0:00 and can show every
  // measured ridge independently of the filled contour shader.
  const gridIndices: number[] = [];
  for (let pitch = 0; pitch < 12; pitch++) {
    const c = (pitch + 0.5) * COLUMNS / 12;
    for (let r = 0; r < ROWS; r++) gridIndices.push(index(r, c), index(r + 1, c));
  }
  for (let r = 0; r < ROWS; r += ROWS / 8) {
    for (let c = 0; c < COLUMNS; c++) gridIndices.push(index(r, c), index(r, c + 1));
  }
  const gridGeometry = new THREE.BufferGeometry();
  gridGeometry.setAttribute('position', points);
  gridGeometry.setIndex(gridIndices);
  const gridMaterial = new THREE.LineBasicMaterial({ color: '#72d9e7', transparent: true, opacity: 0.28, depthWrite: false });
  const grid = new THREE.LineSegments(gridGeometry, gridMaterial);
  grid.frustumCulled = false;
  const frontGeometry = new THREE.BufferGeometry();
  frontGeometry.setAttribute('position', points);
  frontGeometry.setIndex(Array.from({ length: stride }, (_, c) => index(ROWS, c)));
  const frontMaterial = new THREE.LineBasicMaterial({ color: '#ffcf87', toneMapped: false });
  const front = new THREE.Line(frontGeometry, frontMaterial);
  front.frustumCulled = false;
  group.add(grid, front);

  // Three tiny seismograms along the left margin, in the same order as the band meter.
  const attackData = new THREE.Float32BufferAttribute(new Float32Array(ROWS * 3 * 6), 3).setUsage(
    THREE.DynamicDrawUsage,
  );
  const attackColors = new THREE.Float32BufferAttribute(new Float32Array(ROWS * 3 * 6), 3);
  const inks = ['#6ed4dd', '#a895e8', '#ff975b'].map((hex) => new THREE.Color(hex));
  for (let b = 0; b < 3; b++) {
    for (let i = 0; i < ROWS * 2; i++) {
      const rgb = inks[b];
      attackColors.setXYZ(b * ROWS * 2 + i, rgb.r, rgb.g, rgb.b);
    }
  }
  const linesGeometry = new THREE.BufferGeometry();
  linesGeometry.setAttribute('position', attackData);
  linesGeometry.setAttribute('color', attackColors);
  const linesMaterial = new THREE.LineBasicMaterial({ vertexColors: true, toneMapped: false });
  const lines = new THREE.LineSegments(linesGeometry, linesMaterial);
  lines.frustumCulled = false;
  group.add(lines);
  const heights = new Float32Array(topCount);
  const peaks = new Float32Array(12);
  const openingSpan = Math.min(HISTORY_SECONDS, timeline.durationSeconds ?? HISTORY_SECONDS);
  let lastTick = -1;
  let lastSpan = -1;
  let lastPreview = false;
  return {
    group,
    update(seconds: number, playing: boolean) {
      const tick = Math.floor((Number.isFinite(seconds) ? Math.max(0, seconds) : 0) * 30);
      const preview = seconds === 0 && !playing && openingSpan > 0;
      if (tick === lastTick && preview === lastPreview) return;
      lastTick = tick;
      const time = tick / 30;
      // Expand the live plot as history accumulates. At 0:01 a second of
      // actual sound already fills the deck instead of occupying a tiny strip.
      const liveSpan = time <= 1 ? 1 : time <= 2 ? 2 : time <= 4 ? 4 : HISTORY_SECONDS;
      const span = preview ? openingSpan : liveSpan;
      if (span !== lastSpan || preview !== lastPreview) {
        deck.setRange(preview, span);
        // In the opening overview the current playhead is at the beginning
        // (far edge). Live mode ends at the present time on the near edge.
        const cursor = frontGeometry.getIndex()!;
        for (let c = 0; c <= COLUMNS; c++) cursor.setX(c, index(preview ? 0 : ROWS, c));
        cursor.needsUpdate = true;
        lastSpan = span;
        lastPreview = preview;
      }
      const step = span / ROWS;
      const bin = Math.floor(time / step);
      for (let r = 0; r <= ROWS; r++) {
        const gridTime = preview ? r * step : (bin - ROWS + r) * step;
        const t = r === ROWS && !preview ? time : gridTime;
        const row = timeline.sampleVisual(t, alignment);
        const prev = timeline.sampleVisual(gridTime - step, alignment);
        let strongest = 0;
        for (let p = 0; p < 12; p++) {
          peaks[p] = 0.72 * row.chroma[p] + 0.28 * prev.chroma[p];
          strongest = Math.max(strongest, peaks[p]);
        }
        for (let p = 0; p < 12; p++) {
          const energy = peaks[p];
          const prominence = energy / Math.max(0.18, strongest);
          peaks[p] = 5.75 * energy * (0.42 + 0.58 * prominence);
        }
        for (let c = 0; c <= COLUMNS; c++) {
          const pitch = (12 * c) / COLUMNS - 0.5;
          const lowerPitch = Math.floor(pitch);
          const blend = smooth(pitch - lowerPitch);
          const height = (row.lift ?? 0) * .85 + (row.twist ?? 0) * (.55 + .55 * Math.sin(pitch * 1.5 + 8 * r / ROWS))
            + (peaks[lowerPitch] ?? 0) * (1 - blend) + (peaks[lowerPitch + 1] ?? 0) * blend;
          const i = index(r, c);
          heights[i] = height;
          points.setY(i, height);
        }
        for (let b = 0; b < 3; b++) {
          const x = -WIDTH / 2 - 0.22 - 0.23 * b;
          const y = -0.31 + row.attacks[b] * 1.66;
          const z = DEPTH * (r / ROWS - 0.5);
          const i = (b * ROWS + r) * 2;
          if (r < ROWS) attackData.setXYZ(i, x, y, z);
          if (r > 0) attackData.setXYZ(i - 1, x, y, z);
        }
      }
      for (let r = 0; r <= ROWS; r++) {
        for (let c = 0; c <= COLUMNS; c++) {
          const left = Math.max(0, c - 1);
          const right = Math.min(COLUMNS, c + 1);
          const back = Math.max(0, r - 1);
          const front = Math.min(ROWS, r + 1);
          const dx =
            (heights[index(r, right)] - heights[index(r, left)]) / (((right - left) * WIDTH) / COLUMNS);
          const dz = (heights[index(front, c)] - heights[index(back, c)]) / (((front - back) * DEPTH) / ROWS);
          const inv = 1 / Math.hypot(dx, 1, dz);
          normals.setXYZ(index(r, c), -dx * inv, inv, -dz * inv);
        }
      }
      rim.forEach(({ top }, i) => points.setY(topCount + i * 2, heights[top]));
      points.needsUpdate = true;
      normals.needsUpdate = true;
      attackData.needsUpdate = true;
    },
    dispose() {
      geometry.dispose();
      material.dispose();
      gridGeometry.dispose();
      gridMaterial.dispose();
      frontGeometry.dispose();
      frontMaterial.dispose();
      linesGeometry.dispose();
      linesMaterial.dispose();
      deck.dispose();
    },
  };
}

function Background() {
  return (
    <mesh renderOrder={-100} frustumCulled={false} raycast={() => {}}>
      <planeGeometry args={[2, 2]} />
      <shaderMaterial
        depthWrite={false}
        depthTest={false}
        vertexShader={`
      varying vec2 uvScreen;
      void main(){uvScreen=uv;gl_Position=vec4(position.xy,0.999,1.);}`}
        fragmentShader={`varying vec2 uvScreen;
      void main(){
        vec2 p=(uvScreen-vec2(.46,.56))*vec2(1.1,1.3);
        float glow=exp(-3.6*dot(p,p));
        gl_FragColor=vec4(mix(vec3(.001,.003,.009),vec3(.009,.027,.058),glow),1.);
        #include <colorspace_fragment>
      }`}
      />
    </mesh>
  );
}

export default function MftLandscape({
  timeline,
  getTime,
  alignment,
  combined = false,
  playing = false,
  children,
  showBackdrop = true,
}: {
  timeline: MftVisualTimeline;
  getTime: () => number;
  alignment: Alignment;
  combined?: boolean;
  playing?: boolean;
  children?: ReactNode;
  showBackdrop?: boolean;
}) {
  const landscape = useMemo(() => createMftLandscape(timeline, alignment), [timeline, alignment]);
  const aspect = useThree((state) => state.size.width / Math.max(1, state.size.height));
  const immersive = useXR((state) => !!state.session);
  useEffect(() => () => landscape.dispose(), [landscape]);
  useFrame(() => landscape.update(getTime(), playing));
  const fit = immersive ? 0.9 : THREE.MathUtils.clamp(aspect * 0.79, 0.22, 1.22);
  return (
    <>
      {!immersive && showBackdrop && <Background />}
      <group scale={fit}>
        <group
          position={[0, combined ? 1.7 : -0.6, combined ? -1.2 : 0]}
          rotation={LANDSCAPE_ROTATION}
          scale={combined ? 0.79 : 1}
        >
          <primitive object={landscape.group} />
        </group>
        {children}
      </group>
    </>
  );
}
