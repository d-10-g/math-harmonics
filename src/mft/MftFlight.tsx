import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { useXR } from '@react-three/xr';
import * as THREE from 'three';
import { createFlightFireworks } from '../components/FlightFireworks';
import { createFlightSculptures } from '../components/FlightSculptures';
import { createFlightSpectacle } from '../components/FlightSpectacle';
import { createFlightPhenomena } from '../components/FlightPhenomena';
import MixedFlight from '../components/MixedFlight';
import type { FlightShowcase } from '../lib/flightEffects';
import { flightScene } from '../lib/flightScenes';
import { lightingRigSettings } from '../lib/lighting';
import { acousticLane, buildAcousticCast, buildAcousticFlightBlock, FLIGHT_BLOCK_SECONDS, FLIGHT_SPEED } from './flightData';
import type { Alignment, MftVisualTimeline } from './visualSignals';

const ribbonHz = 8;
const ribbonKnots = 64;
const subdivisions = 4;
const ribbonRows = ribbonKnots * subdivisions;
const pitchCount = 12;
const palette = Array.from({ length: pitchCount }, (_, pitch) =>
  new THREE.Color().setHSL((pitch / 12 + .56) % 1, .8, .52, THREE.SRGBColorSpace));

// Twelve continuous light trails keep sustained and soft sounds legible between
// attacks. Each cross-section follows an MFT sample at a fixed recording time.
function createTrails(timeline: MftVisualTimeline, alignment: Alignment) {
  const count = pitchCount * (ribbonRows + 1) * 3;
  const positions = new THREE.Float32BufferAttribute(count * 3, 3).setUsage(THREE.DynamicDrawUsage);
  const colors = new THREE.Float32BufferAttribute(count * 3, 3).setUsage(THREE.DynamicDrawUsage);
  const faces: number[] = [];
  for (let p = 0; p < pitchCount; p++) {
    for (let r = 0; r < ribbonRows; r++) {
      const j = (p * (ribbonRows + 1) + r) * 3;
      faces.push(j, j+1, j+3, j+1, j+4, j+3, j+1, j+2, j+4, j+2, j+5, j+4);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setIndex(faces); geometry.setAttribute('position', positions); geometry.setAttribute('color', colors);
  const material = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, toneMapped: false });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  const headGeometry = new THREE.SphereGeometry(1, 24, 14);
  const headMaterial = new THREE.MeshPhysicalMaterial({
    color: '#ffffff', roughness: .19, metalness: .35, clearcoat: 1, clearcoatRoughness: .13,
  });
  const heads = new THREE.InstancedMesh(headGeometry, headMaterial, pitchCount);
  const headPose = new THREE.Object3D();
  heads.frustumCulled = false;
  heads.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  for (let p = 0; p < pitchCount; p++) heads.setColorAt(p, palette[p]);
  const group = new THREE.Group();
  group.add(mesh, heads);
  const points = Array.from({ length: pitchCount * (ribbonKnots + 1) }, () => new THREE.Vector3());
  const strengths = new Float32Array(points.length);
  const point = new THREE.Vector3();
  let lastTick = -1;
  return { group, update(time: number) {
    const tick = Math.floor(time * 30);
    if (tick === lastTick) return;
    lastTick = tick;
    const now = tick / 30;
    const head = Math.floor(now * ribbonHz);

    for (let k = 0; k <= ribbonKnots; k++) {
      const t = k === 0 ? now : (head - k + 1) / ribbonHz;
      const row = timeline.sampleVisual(t, alignment);
      const previous = timeline.sampleVisual((head - k) / ribbonHz, alignment);
      for (let p = 0; p < pitchCount; p++) {
        const i = p * (ribbonKnots + 1) + k;
        acousticLane(p, t, row, points[i], previous);
        points[i].z -= (now - t) * FLIGHT_SPEED;
        strengths[i] = row.chroma[p];
      }
    }
    // A quadratic connects neighboring history samples through their midpoints.
    // Keeping all three weights positive prevents overshoot on sudden attacks.
    for (let p = 0; p < pitchCount; p++) {
      const offset = p * (ribbonKnots + 1);
      const radius = .24 + .34 * strengths[offset];
      headPose.position.copy(points[offset]);
      headPose.scale.set(radius, radius * .78, radius * 1.28);
      headPose.updateMatrix();
      heads.setMatrixAt(p, headPose.matrix);
      for (let r = 0; r <= ribbonRows; r++) {
        const k = Math.floor(r / subdivisions);
        const phase = r / subdivisions - k;
        const i = offset + k;
        const left = Math.max(offset, i - 1), right = Math.min(offset + ribbonKnots, i + 1);
        const wl = .5 * (1 - phase) ** 2, wr = .5 * phase ** 2, wc = 1 - wl - wr;
        point.copy(points[left]).multiplyScalar(wl).addScaledVector(points[i], wc).addScaledVector(points[right], wr);
        const amplitude = wl * strengths[left] + wc * strengths[i] + wr * strengths[right];
        const fade = 1 - r / ribbonRows;
        const width = (.095 + .43 * amplitude ** 1.3) * (.38 + .62 * fade);
        const roll = p * .51 + (now - r / (ribbonHz * subdivisions)) * .29;
        const dx = Math.sin(roll) * width * .82, dy = (1 + .19 * Math.cos(roll)) * width;
        const j = (p * (ribbonRows + 1) + r) * 3;
        positions.setXYZ(j, point.x - dx, point.y - dy, point.z);
        positions.setXYZ(j + 1, point.x, point.y, point.z + .10);
        positions.setXYZ(j + 2, point.x + dx, point.y + dy, point.z);
        const c = palette[p];
        const glow = (.21 + amplitude) * (.12 + .88 * fade);
        colors.setXYZ(j, c.r * glow * .25, c.g * glow * .25, c.b * glow * .25);
        colors.setXYZ(j + 1, (c.r + .32) * glow, (c.g + .32) * glow, (c.b + .32) * glow);
        colors.setXYZ(j + 2, c.r * glow * .55, c.g * glow * .55, c.b * glow * .55);
      }
    }
    positions.needsUpdate = true; colors.needsUpdate = true;
    heads.instanceMatrix.needsUpdate = true;
  }, dispose() {
    geometry.dispose(); material.dispose();
    heads.dispose(); headMaterial.dispose(); headGeometry.dispose();
  } };
}

type Scene = ReturnType<typeof flightScene>;

function FlightBlock({ timeline, alignment, index, scene, getTime, xr }: {
  timeline: MftVisualTimeline; alignment: Alignment; index: number; scene: Scene; getTime: () => number; xr: boolean;
}) {
  const data = useMemo(() => buildAcousticFlightBlock(timeline, alignment, index), [timeline, alignment, index]);
  const cast = useMemo(() => buildAcousticCast(data), [data]);
  const root = useRef<THREE.Group>(null);
  const effectsRoot = useMemo(() => new THREE.Group(), []);
  const updateEffects = useRef<(time: number, pixels: number) => void>(null);
  const getMusicTime = useMemo(() => () => ({ time: getTime(), duration: timeline.durationSeconds ?? 0 }), [getTime, timeline]);
  useEffect(() => {
    // Enlarge the original particles and sculptures about their *own* origins.
    // Scaling the parent alone would also send origins out of the camera frame.
    const size = 1.85;
    const matrices = data.matrices.slice();
    for (let i = 0; i < data.count; i++) {
      const at = 16 * i + 12;
      matrices[at] /= size; matrices[at + 1] /= size; matrices[at + 2] /= size;
    }
    const positions = { ...data, matrices }, fx = scene.effects;
    const fireworks = createFlightFireworks(positions, xr, fx);
    const sculptures = createFlightSculptures(positions, xr, fx);
    const spectacle = createFlightSpectacle(positions, xr, fx);
    const phenomena = createFlightPhenomena(positions, xr, fx);
    effectsRoot.scale.setScalar(size);
    effectsRoot.add(fireworks.group, sculptures.group, spectacle.group, phenomena.group);
    updateEffects.current = (time, pixels) => {
      fireworks.update(time, fx, pixels); sculptures.update(time, fx);
      spectacle.update(time, fx); phenomena.update(time, fx);
    };
    return () => {
      updateEffects.current = null;
      fireworks.dispose(); sculptures.dispose(); spectacle.dispose(); phenomena.dispose();
    };
  }, [data, effectsRoot, scene, xr]);
  useFrame(({ size, gl }) => {
    const time = getTime();
    if (root.current) root.current.position.z = (index * FLIGHT_BLOCK_SECONDS - time) * FLIGHT_SPEED;
    updateEffects.current?.(time, size.height * gl.getPixelRatio());
  });
  return <group ref={root}>
    <primitive object={effectsRoot} dispose={null} />
    {cast.count > 0 && <MixedFlight data={cast} getMusicTime={getMusicTime} channelMap={scene.channels}
      materialProfile="auto" finish={scene.finish} showWireframe={false}
      trailLength={Math.min(7, scene.memory * .23)} effects={scene.effects} colorMode={scene.color}
      normalizedSize halfBudget />}
  </group>;
}

export default function MftFlight({ timeline, getTime, alignment, showcase = 'prism-bloom', combined = false,
  showBackdrop = true, children }: {
  timeline: MftVisualTimeline; getTime: () => number; alignment: Alignment; showcase?: FlightShowcase;
  combined?: boolean; showBackdrop?: boolean; children?: ReactNode;
}) {
  const xr = useXR(state => Boolean(state.session));
  const aspect = useThree(state => state.size.width / Math.max(1, state.size.height));
  const scene = useMemo(() => flightScene(showcase), [showcase]);
  const background = useMemo(() => {
    const rig = lightingRigSettings(scene.lighting);
    return { uBackdrop: { value: new THREE.Color(rig.background) }, uHaze: { value: new THREE.Color(rig.rim).multiplyScalar(.037) } };
  }, [scene]);
  const group = useMemo(() => new THREE.Group(), []);
  const trails = useRef<ReturnType<typeof createTrails> | null>(null);
  const [index, setIndex] = useState(() => Math.floor(Math.max(0, getTime()) / FLIGHT_BLOCK_SECONDS));
  useEffect(() => {
    const fresh = createTrails(timeline, alignment);
    trails.current = fresh; group.add(fresh.group);
    return () => { trails.current = null; group.remove(fresh.group); fresh.dispose(); };
  }, [timeline, alignment, group]);
  useFrame(() => {
    const time = getTime();
    const block = Math.floor(Math.max(0, time) / FLIGHT_BLOCK_SECONDS);
    if (block !== index) setIndex(block);
    trails.current?.update(time);
  });
  return <>
    {showBackdrop && !xr && <mesh renderOrder={-100} frustumCulled={false}>
      <planeGeometry args={[2, 2]} />
      <shaderMaterial uniforms={background} depthWrite={false} depthTest={false}
        vertexShader={'varying vec2 p; void main() { p=uv*2.-1.; gl_Position=vec4(position.xy,.999,1.); }'}
        fragmentShader={`varying vec2 p; uniform vec3 uBackdrop; uniform vec3 uHaze;
          void main() {
            float light=exp(-1.8*dot(p*vec2(1.1,1.8),p*vec2(1.1,1.8)));
            float rim=exp(-4.*dot(p-vec2(-.5,.25),p-vec2(-.5,.25)));
            gl_FragColor=vec4(uBackdrop*.48+light*(uHaze+vec3(.003,.004,.011))+rim*uHaze*.52,1.);
            #include <colorspace_fragment>
          }`} />
    </mesh>}
    <group scale={xr ? .95 : THREE.MathUtils.clamp(aspect * .94, .3, 1.42)}>
      <group position={[0, combined ? 1.9 : 0, 0]} scale={combined ? .84 : 1}>
        <primitive object={group} dispose={null} />
        {[index - 1, index].filter(i => i >= 0).map(i =>
          <FlightBlock key={i} index={i} alignment={alignment} timeline={timeline} scene={scene} getTime={getTime} xr={xr} />)}
      </group>
      {children}
    </group>
  </>;
}
