import { useEffect, useMemo, type ReactNode } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { useXR } from '@react-three/xr';
import * as THREE from 'three';
import type { Alignment } from './recording';
import type { MftVisualTimeline } from './visualSignals';

const WIDTH = 17;
const DEPTH = 10.6;
const COLUMNS = 96;
const ROWS = 72;
const HZ = 9;
const keyNames = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];
const deckWidth = WIDTH + 2;
const deckDepth = DEPTH + 1.8;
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
    float fresnel = pow(1.-abs(dot(n,v)),2.8);
    vec3 bed = mix(vec3(.006,.017,.075),vec3(.012,.105,.26),smoothstep(.0,1.02,h));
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

function makeDeck() {
  const canvas = document.createElement('canvas');
  canvas.width = 2048;
  canvas.height = 1320;
  const ctx = canvas.getContext('2d')!;
  const X = (x: number) => (x / deckWidth + 0.5) * canvas.width;
  const Z = (z: number) => (z / deckDepth + 0.5) * canvas.height;
  ctx.fillStyle = '#101e32';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.lineWidth = 2;
  ctx.strokeStyle = '#467676';
  ctx.strokeRect(15, 15, canvas.width - 30, canvas.height - 30);
  ctx.lineWidth = 2;
  ctx.fillStyle = '#a9d6c9';
  ctx.textAlign = 'center';
  ctx.font = '500 32px "IBM Plex Mono", monospace';
  for (let i = 0; i < 12; i++) {
    const x = X(WIDTH * ((i + 0.5) / 12 - 0.5));
    const z = Z(DEPTH / 2);
    ctx.fillRect(x - 1, z + 4, 2, 11);
    ctx.fillText(keyNames[i], x, z + 52);
  }
  ctx.font = '500 24px "IBM Plex Mono", monospace';
  ctx.textAlign = 'left';
  for (let t = 0; t <= 8; t++) {
    const x = X(WIDTH / 2);
    const z = Z(DEPTH * (0.5 - t / 8));
    ctx.fillRect(x + 3, z - 1, 13, 2);
    if (t % 2 === 0) ctx.fillText(t === 0 ? 'NOW' : '−' + t + 's', x + 20, z + 7);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  const material = new THREE.MeshBasicMaterial({ map: texture, toneMapped: false });
  const geometry = new THREE.PlaneGeometry(deckWidth, deckDepth).rotateX(-Math.PI / 2);
  const deck = new THREE.Mesh(geometry, material);
  deck.position.y = -0.39;
  const baseGeometry = new THREE.BoxGeometry(deckWidth, 0.38, deckDepth);
  const baseMaterial = new THREE.MeshBasicMaterial({ color: '#0c162a' });
  const base = new THREE.Mesh(baseGeometry, baseMaterial);
  base.position.y = -0.59;
  return {
    deck,
    base,
    dispose() {
      texture.dispose();
      material.dispose();
      geometry.dispose();
      baseMaterial.dispose();
      baseGeometry.dispose();
    },
  };
}

function createTerrain(timeline: MftVisualTimeline, alignment: Alignment) {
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
  const material = new THREE.ShaderMaterial({ vertexShader, fragmentShader, side: THREE.DoubleSide });
  const terrain = new THREE.Mesh(geometry, material);
  terrain.frustumCulled = false;
  const deck = makeDeck();
  group.add(terrain, deck.deck, deck.base);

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
  let lastTick = -1;
  return {
    group,
    update(seconds: number) {
      const tick = Math.floor((Number.isFinite(seconds) ? Math.max(0, seconds) : 0) * 30);
      if (tick === lastTick) return;
      lastTick = tick;
      const time = tick / 30;
      const bin = Math.floor(time * HZ);
      // At most two new samples per video frame. Historical grid rows come from the
      // sampler's bounded cache and are individually recoverable after a backward seek.
      for (let r = 0; r <= ROWS; r++) {
        const t = r === ROWS ? time : (bin - ROWS + r) / HZ;
        const row = timeline.sampleVisual(t, alignment);
        const prev = timeline.sampleVisual((bin - ROWS + r - 1) / HZ, alignment);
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
          const height = (peaks[lowerPitch] ?? 0) * (1 - blend) + (peaks[lowerPitch + 1] ?? 0) * blend;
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
  children,
  showBackdrop = true,
}: {
  timeline: MftVisualTimeline;
  getTime: () => number;
  alignment: Alignment;
  combined?: boolean;
  children?: ReactNode;
  showBackdrop?: boolean;
}) {
  const landscape = useMemo(() => createTerrain(timeline, alignment), [timeline, alignment]);
  const aspect = useThree((state) => state.size.width / Math.max(1, state.size.height));
  const immersive = useXR((state) => !!state.session);
  useEffect(() => () => landscape.dispose(), [landscape]);
  useFrame(() => landscape.update(getTime()));
  const fit = immersive ? 0.9 : THREE.MathUtils.clamp(aspect * 0.79, 0.22, 1.22);
  return (
    <>
      {!immersive && showBackdrop && <Background />}
      <group scale={fit}>
        <group
          position={[0, combined ? 1.7 : -0.6, combined ? -1.2 : 0]}
          rotation={[0.53, -0.19, -0.035]}
          scale={combined ? 0.79 : 1}
        >
          <primitive object={landscape.group} />
        </group>
        {children}
      </group>
    </>
  );
}
