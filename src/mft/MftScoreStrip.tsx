import { useEffect, useMemo } from 'react';
import { useFrame } from '@react-three/fiber';
import { useXR } from '@react-three/xr';
import * as THREE from 'three';
import { SustainMap, type ParsedMidi } from '../lib/midi';
import { prismLowerBound } from '../lib/prismTrail';

const past = 3.5, future = 1.25, width = 14.5;
const bottom = -5.9, height = 2.2;
const xAt = (offset: number) => width * ((offset + past) / (past + future) - 0.5);
const channelColors = ['#67e8f9','#ffb267','#bc9bff','#76e8bc','#ff86ad','#ffe2a1','#9cbcff','#e7a4eb'];

// A bounded piano roll in the foreground. The same score and playhead determine its
// geometry after a seek, a driver switch or a pause, including already-sounding notes.
function scoreStrip(midi: ParsedMidi) {
  const notes = midi.notes;
  const sustain = new SustainMap(midi.controls);
  const starts = Float64Array.from(notes, n => n.time);
  const ends = Float64Array.from(notes, n => sustain.holdUntil(n.channel, n.time + n.duration, 2.5));
  const furthestEnd = new Float64Array(notes.length);
  let low = 127, high = 0;
  notes.forEach((n, i) => {
    low = Math.min(low, n.pitch);
    high = Math.max(high, n.pitch);
    furthestEnd[i] = Math.max(ends[i], i ? furthestEnd[i - 1] : 0);
  });
  const pitchSpan = Math.max(12, high - low);
  const floorPitch = (high + low - pitchSpan) / 2;
  const geometry = new THREE.CapsuleGeometry(0.5, 1, 3, 7).rotateZ(Math.PI / 2);
  const material = new THREE.MeshMatcapMaterial();
  const mesh = new THREE.InstancedMesh(geometry, material, 256);
  mesh.frustumCulled = false;
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  const transform = new THREE.Object3D();
  const palette = channelColors.map(hex => new THREE.Color(hex));
  const color = new THREE.Color();
  const white = new THREE.Color('#fff7df');
  const lines = [];
  for (let i = 0; i < 5; i++) {
    const y = bottom + i * height / 4;
    lines.push(-width / 2, y, 2.35, width / 2, y, 2.35);
  }
  const guides = new THREE.BufferGeometry();
  guides.setAttribute('position', new THREE.Float32BufferAttribute(lines, 3));
  const ink = new THREE.LineBasicMaterial({color: '#8aaac1', transparent: true, opacity: 0.23, depthWrite: false});
  const staff = new THREE.LineSegments(guides, ink);
  const group = new THREE.Group();
  group.add(staff, mesh);
  const cursor = new THREE.Mesh(new THREE.BoxGeometry(.023, height + .36, .025),
    new THREE.MeshBasicMaterial({color: '#fff0c8'}));
  cursor.position.set(xAt(0), bottom + height/2, 2.46);
  group.add(cursor);
  let lastTick = -1;
  return { group, update(time: number) {
    const tick = Math.floor(time * 60);
    if (tick === lastTick) return;
    lastTick = tick;
    const first = prismLowerBound(furthestEnd, time - past);
    const end = prismLowerBound(starts, time + future, true);
    mesh.count = 0;
    for (let i = end - 1; i >= first && mesh.count < 256; i--) {
      if (ends[i] < time - past) continue;
      const n = notes[i];
      const left = xAt(Math.max(-past, n.time - time));
      const right = xAt(Math.min(future, ends[i] - time));
      const sounding = n.time <= time && time < ends[i];
      const velocity = Math.min(1, n.velocity / 127);
      transform.position.set((left + right) / 2, bottom + height * (n.pitch - floorPitch) / pitchSpan, 2.5 + n.channel * .018);
      transform.scale.set(Math.max(.035, (right-left) / 2), (.07 + .11*velocity) * (sounding ? 1.4 : 1), .14);
      transform.updateMatrix();
      mesh.setMatrixAt(mesh.count, transform.matrix);
      color.copy(palette[n.channel % palette.length]);
      if (sounding) color.lerp(white, .63);
      if (n.time > time) color.multiplyScalar(.46);
      mesh.setColorAt(mesh.count++, color);
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  }, dispose() {
    mesh.dispose(); geometry.dispose(); material.dispose(); guides.dispose(); ink.dispose();
    cursor.geometry.dispose(); cursor.material.dispose();
  }};
}

export default function MftScoreStrip({ midi, getTime, inFlight = false }: {
  midi: ParsedMidi; getTime: () => number; inFlight?: boolean;
}) {
  const strip = useMemo(() => scoreStrip(midi), [midi]);
  const xr = useXR(state => Boolean(state.session));
  const foreground = inFlight && !xr;
  useEffect(() => {
    if (foreground) return;
    strip.group.position.set(0, 0, 0);
    strip.group.quaternion.identity();
    strip.group.scale.setScalar(1);
  }, [strip, foreground]);
  useEffect(() => () => strip.dispose(), [strip]);
  useFrame(({ camera }) => {
    strip.update(getTime());
    if (!foreground || !(camera instanceof THREE.PerspectiveCamera)) return;
    // Keep the authored notes in view as the desktop director turns. In XR
    // the strip stays on the stage and moves with the user's grab controls.
    const distance = 2;
    const viewHeight = 2 * distance * Math.tan(THREE.MathUtils.degToRad(camera.getEffectiveFOV() / 2));
    const scale = Math.min(viewHeight * camera.aspect * .84 / width, viewHeight * .13 / height);
    strip.group.scale.setScalar(scale);
    strip.group.position.set(0, -viewHeight * .39 - (bottom + height / 2) * scale, -distance - 2.5 * scale);
    camera.localToWorld(strip.group.position);
    camera.getWorldQuaternion(strip.group.quaternion);
  });
  return <primitive object={strip.group} dispose={null} />;
}
