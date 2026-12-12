import { useEffect, useMemo, type ReactNode } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { useXR } from '@react-three/xr';
import * as THREE from 'three';
import type { Alignment } from './recording';
import type { MftVisualFrame, MftVisualTimeline } from './visualSignals';

const PITCHES = 12;
const STEPS = 72;
const HISTORY_SECONDS = 4;
const SIDES = 8;
const pitchColors = [
  '#007ac8', '#2651cf', '#6230cb', '#8e2bcc', '#be258e', '#cd1a69',
  '#ef3650', '#ec5e26', '#e99c21', '#7bad28', '#0d9c7d', '#128fa3',
].map(hex => new THREE.Color(hex));
const bandColors = ['#be2278', '#07ada6', '#efa83e'].map(hex => new THREE.Color(hex));
const clamp = THREE.MathUtils.clamp;
const sin = Math.sin, cos = Math.cos;
const TAU = Math.PI * 2;
const smoothingWeights = [1, 4, 6, 4, 1];

// A closed lenticular section gives every blade a crest, bevel, lip and back.
// The colored lacquer uses continuous surface normals and analytic softbox
// reflections so the bevels remain visible in desktop and headset light rigs.
const section = [
  [-1, 0], [-0.83, 0.36], [-0.16, 0.92], [0, 1.15],
  [0.15, 0.9], [0.84, 0.3], [1, 0], [0, -0.55],
];
function makeSurfaces() {
  const strips = PITCHES + 3;
  const vertices = strips * (STEPS + 1) * SIDES;
  const positions = new THREE.Float32BufferAttribute(new Float32Array(vertices * 3), 3).setUsage(THREE.DynamicDrawUsage);
  const colors = new THREE.Float32BufferAttribute(new Float32Array(vertices * 3), 3);
  const acoustic = new THREE.Float32BufferAttribute(new Float32Array(vertices * 3), 3).setUsage(THREE.DynamicDrawUsage);
  const finish = new THREE.Float32BufferAttribute(new Float32Array(vertices * 2), 2);
  const indices: number[] = [];
  const edges: number[] = [];
  for (let strip = 0; strip < strips; strip++) {
    const hue = strip < PITCHES ? pitchColors[strip] : bandColors[strip - PITCHES];
    for (let step = 0; step <= STEPS; step++) {
      const along = step / STEPS;
      for (let side = 0; side < SIDES; side++) {
        const i = (strip * (STEPS + 1) + step) * SIDES + side;
        colors.setXYZ(i, hue.r, hue.g, hue.b);
        finish.setXY(i, section[side][0], along);
        if (step === STEPS) continue;
        const next = i - side + (side + 1) % SIDES;
        indices.push(i, next, i + SIDES, next, next + SIDES, i + SIDES);
        if (side === 3 || side === 0 || (side === 6 && strip >= PITCHES)) edges.push(i, i + SIDES);
      }
    }
  }
  const shell = new THREE.BufferGeometry();
  shell.setIndex(indices);
  shell.setAttribute('position', positions);
  shell.setAttribute('color', colors);
  shell.setAttribute('finish', finish);
  shell.setAttribute('acoustic', acoustic);
  shell.setAttribute('normal', new THREE.Float32BufferAttribute(new Float32Array(vertices * 3), 3).setUsage(THREE.DynamicDrawUsage));
  const veins = new THREE.BufferGeometry();
  veins.setIndex(edges);
  veins.setAttribute('position', positions);
  veins.setAttribute('color', colors);
  const enamel = new THREE.ShaderMaterial({
    vertexColors: true, side: THREE.DoubleSide, toneMapped: false,
    vertexShader: `
      attribute vec2 finish;
      attribute vec3 acoustic;
      varying vec2 vFinish;
      varying vec3 vColor, vView, vAcoustic, vNormal;
      void main() {
        vColor = color;
        vNormal = normalMatrix * normal;
        vAcoustic = acoustic;
        vFinish = finish;
        vec4 view = modelViewMatrix * vec4(position, 1.0);
        vView = view.xyz;
        gl_Position = projectionMatrix * view;
      }`,
    fragmentShader: `
      varying vec2 vFinish;
      varying vec3 vColor, vView, vAcoustic, vNormal;
      void main() {
        vec3 N = normalize(vNormal);
        vec3 V = normalize(-vView);
        if (dot(N, V) < 0.) N = -N;
        vec3 R = reflect(-V, N);
        float key = max(0.,dot(N,normalize(vec3(-.73,.7,.3))));
        float rim = pow(1. - abs(dot(N,V)), 3.);
        // Long narrow studio softboxes give the lacquer a dark reflection side.
        float rough = vAcoustic.x;
        float broad = exp(-4.3 * abs(R.x + .48*R.y + .33));
        float glint = exp(-mix(49.,22.,rough)*abs(R.x + .48*R.y + .33));
        float second = exp(-38.*abs(R.y-.31*R.x-.68)) * smoothstep(-.5,.65,R.x);
        float crest = exp(-21.*abs(vFinish.x));
        float shadow = .78+.22*smoothstep(.04,.45,vFinish.y);
        vec3 metal = vColor*(.15+.75*key+.7*broad+.3*rim)*shadow;
        vec3 studio = mix(vColor,vec3(.77,.87,1.),.40)*(glint*.72+second*.32+.09*crest);
        vec3 accent = mix(vec3(.95,.38,.06),vec3(.12,.64,1.),vAcoustic.z);
        vec3 eventLight = vAcoustic.y*accent*(.025+.30*crest+.15*rim);
        gl_FragColor = vec4(metal + studio + eventLight, 1.);
        #include <colorspace_fragment>
      }`,
  });
  const wire = new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: .42,
    depthWrite: false, toneMapped: false });
  const surface = new THREE.Mesh(shell, enamel);
  const contours = new THREE.LineSegments(veins, wire);
  surface.frustumCulled = contours.frustumCulled = false;
  contours.renderOrder = 1;
  return { surface, contours, positions, acoustic, dispose() {
    shell.dispose(); veins.dispose(); enamel.dispose(); wire.dispose();
  } };
}

function makeSparks() {
  const geometry = new THREE.OctahedronGeometry(1);
  const material = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false });
  const mesh = new THREE.InstancedMesh(geometry, material, (PITCHES + 3) * (STEPS + 1));
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.frustumCulled = false;
  mesh.count = 0;
  const dummy = new THREE.Object3D();
  const hue = new THREE.Color();
  const white = new THREE.Color(1, 1, 1);
  return { mesh, mark(x: number, y: number, z: number, size: number, source: THREE.Color, strength: number) {
    dummy.position.set(x, y, z);
    dummy.scale.set(size * .58, size * 1.9, size * .65);
    dummy.rotation.z = .22 + x * .045;
    dummy.updateMatrix();
    mesh.setMatrixAt(mesh.count, dummy.matrix);
    mesh.setColorAt(mesh.count++, hue.copy(source).lerp(white, Math.min(.60, .14 + strength * .46)));
  }, dispose() { mesh.dispose(); material.dispose(); geometry.dispose(); } };
}

function createSculpture(timeline: MftVisualTimeline, alignment: Alignment) {
  const surfaces = makeSurfaces(), sparks = makeSparks();
  const group = new THREE.Group();
  group.add(surfaces.surface, surfaces.contours, sparks.mesh);
  const history: MftVisualFrame[] = [];
  let lastTick = -1;
  let previousBin = -1;
  const hz = STEPS / HISTORY_SECONDS;
  function sampleHistory(bin: number) {
    // Source-grid indices make all rows recoverable after a seek. During normal
    // playback a new time bin costs one sampler call, regardless of frame rate.
    const advance = bin - previousBin;
    if (history.length && advance >= 0 && advance <= STEPS) {
      history.splice(0, advance);
    } else {
      history.length = 0;
    }
    for (let i = history.length; i <= STEPS; i++) history.push(timeline.sampleVisual((bin - STEPS + i) / hz, alignment));
    previousBin = bin;
  }
  function crossSection(strip: number, step: number, x: number, y: number, z: number,
    wx: number, wy: number, wz: number, nx: number, ny: number, nz: number) {
    const first = (strip * (STEPS + 1) + step) * SIDES;
    for (let side = 0; side < SIDES; side++) {
      const [w, n] = section[side];
      surfaces.positions.setXYZ(first + side, x + wx*w + nx*n, y + wy*w + ny*n, z + wz*w + nz*n);
    }
  }
  // A short causal binomial kernel makes contiguous measurements read as a
  // continuous surface. Sharp onsets still appear separately as discrete grains.
  function smooth(step: number, f: (frame: MftVisualFrame) => number) {
    let v = 0;
    for (let age = 0; age < smoothingWeights.length; age++) v += smoothingWeights[age]*f(history[Math.max(0,step-age)]);
    return v / 16;
  }
  return { group, update(seconds: number) {
    const tick = Number.isFinite(seconds) ? Math.floor(Math.max(0, seconds) * 30) : 0;
    if (tick === lastTick) return;
    lastTick = tick;
    const time = tick / 30;
    const bin = Math.floor(time * hz);
    sampleHistory(bin);
    const now = timeline.sampleVisual(time, alignment);
    const balance = now.balance ?? 0;
    const currentMotion = now.motion ?? 0;
    const activePitch = now.chroma.map((level, p) => clamp(.65*smooth(STEPS, f => f.chroma[p]) + .35*level, 0, 1));
    sparks.mesh.count = 0;
    for (let step = 0; step <= STEPS; step++) {
      const s = step / STEPS;
      const row = step === STEPS ? now : history[step];
      const arch = sin(Math.PI * s);
      const transient = Math.sqrt(clamp(row.eventPulse, 0, 1));
      const motion = smooth(step, f => f.motion ?? 0);
      const shift = row.event === 'harmonic_shift' ? 1 : 0;
      const roughness = Math.sqrt(clamp(row.flatness ?? 0, 0, 1));
      for (let strip = 0; strip < PITCHES + 3; strip++) {
        const first = (strip * (STEPS + 1) + step) * SIDES;
        for (let side = 0; side < SIDES; side++) {
          surfaces.acoustic.setXYZ(first + side, roughness, transient, shift);
        }
      }
      for (let p = 0; p < PITCHES; p++) {
        const u = (p - 5.5) / 5.5;
        const energy = clamp(smooth(step, f => f.chroma[p]), 0, 1);
        const current = activePitch[p];
        const angle = u * (1.12 + .28*currentMotion) + .21 * arch + .08 * balance * s;
        const reach = 6.1 + 1.1 * (row.lift ?? 0) + 1.45 * cos(u*.86) + .8 * cos(p * 2.39) + 2.85 * current;
        const lane = reach * s;
        const x = 1.75*u + lane*sin(angle) + energy * .52 * sin(4.*s + p*.64);
        const y = -2.35 + lane*cos(angle) + .22*energy;
        const z = -1.1 + (1. - u*u) * 1.25 + 2.25*arch + (s*s)*1.25*cos(p*1.75)
          + .62*energy + s * balance + .24*transient*arch;
        const shape = Math.pow(Math.max(0, sin(Math.PI * Math.pow(s, 1.25))), .65);
        const half = .022 + (.28 + .49*energy + .13*current) * shape;
        const twist = 2.1 * (row.twist ?? 0) * arch + u*.53 + 1.05*sin(s*4. + p*.78) + .50*energy + .72*motion*arch;
        crossSection(p, step, x,y,z, half*cos(angle)*cos(twist), -half*sin(angle)*cos(twist),
          half*sin(twist), -half*.32*cos(angle)*sin(twist), half*.32*sin(angle)*sin(twist), half*.32*cos(twist));
        // Discrete pitch peaks glint along the ridge of the blade.
        if (step >= 2 && step % 6 === 0 && energy > .24) {
          const attack = row.attacks[p % 3] ?? 0;
          sparks.mark(x,y,z + half*.4, .04 + .10*energy + .09*attack, pitchColors[p], attack);
        }
      }
      for (let band = 0; band < 3; band++) {
        const e = smooth(step, f => f.levels[band]), attack = row.attacks[band];
        const phase = s * TAU + band * 1.9;
        const width = row.widths[band] ?? 0;
        const x = (s-.5)*18.6;
        const y = -4.65 + band*.95 + .54*sin(phase) + .46*cos(s*3.1) + 1.15*e*sin(phase+.7);
        const z = 1.25 + .78*cos(phase) + 1.35*width*sin(phase*1.5) + .5*(row.balance ?? 0);
        const half = .018 + (.12 + e*.43 + .13*width) * Math.pow(arch, .55);
        const twist = phase*.92 + e + (row.brightness ?? 0)*.85;
        crossSection(PITCHES+band,step,x,y,z,0,half*cos(twist),half*sin(twist),0,-half*.43*sin(twist),half*.43*cos(twist));
        if (attack > .12 && step % 4 === 0) {
          sparks.mark(x,y+.22+attack*.54,z,.055+.15*attack,bandColors[band],attack);
        }
      }
    }
    surfaces.positions.needsUpdate = true;
    surfaces.surface.geometry.computeVertexNormals();
    surfaces.acoustic.needsUpdate = true;
    sparks.mesh.instanceMatrix.needsUpdate = true;
    if (sparks.mesh.instanceColor) sparks.mesh.instanceColor.needsUpdate = true;
  }, dispose() {
    surfaces.dispose(); sparks.dispose();
  } };
}

// Soft reflected color beside and beneath the instrument. A feathered perimeter
// leaves the surrounding canvas transparent. Passthrough keeps its own lighting.
function StudioGlow() {
  return <mesh position={[0,-.7,-4.2]} renderOrder={-3}>
    <planeGeometry args={[39,23]} />
    <shaderMaterial transparent depthWrite={false} toneMapped={false} vertexShader={`
      varying vec2 p;
      void main() { p=uv*2.-1.; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }`}
      fragmentShader={`
      varying vec2 p;
      void main() {
        vec2 l = (p-vec2(-.33,.04))*vec2(2.6,2.2);
        vec2 r = (p-vec2(.35,-.06))*vec2(2.8,2.8);
        vec2 floorGlow = (p-vec2(.02,-.48))*vec2(1.8,7.5);
        vec3 color = vec3(.007,.036,.095)*exp(-dot(l,l))
                   + vec3(.044,.014,.045)*exp(-dot(r,r))
                   + vec3(.012,.049,.064)*exp(-dot(floorGlow,floorGlow));
        vec2 foot = (p-vec2(0.,-.42))*vec2(6.,20.);
        color *= 1.-.80*exp(-dot(foot,foot));
        float opacity = 1.-smoothstep(.62,1., max(abs(p.x),abs(p.y)));
        gl_FragColor = vec4(color,opacity*.95);
        #include <colorspace_fragment>
      }`} />
  </mesh>;
}
export default function MftStage({ timeline, getTime, alignment, combined = false, showBackdrop = true, children }: {
  timeline: MftVisualTimeline; getTime: () => number; alignment: Alignment; combined?: boolean; showBackdrop?: boolean; children?: ReactNode;
}) {
  const sculpture = useMemo(() => createSculpture(timeline, alignment), [timeline, alignment]);
  const aspect = useThree(state => state.size.width / Math.max(1, state.size.height));
  const immersive = useXR(state => !!state.session);
  useEffect(() => () => sculpture.dispose(), [sculpture]);
  useFrame(() => sculpture.update(getTime()));
  const fit = immersive ? .95 : clamp(aspect*.94, .30, 1.40);
  return <group scale={fit}>
    {showBackdrop && !immersive && <StudioGlow />}
    <group position={[0, combined ? 1.65 : .1, combined ? -1 : 0]} scale={combined ? .84 : 1}>
      <primitive object={sculpture.group} />
    </group>
    {children}
  </group>;
}
