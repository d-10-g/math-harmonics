import * as T from 'three';
import { kitten } from './kitten';
import { CATS, beatAt, type Arrangement, type Part } from './score';
import { samplePart, type LiveHit, type Move } from './choreography';

export type Show = {
  audio: HTMLMediaElement | null;
  score: Arrangement;
  parts: Part[];
  move: Move;
  energy: number;
  focus: number;
  freePlay: boolean;
  audioMotion?: (time: number) => { light: number; energy: number };
  live: LiveHit[][];
};

const vertex = `
  varying vec2 vUv;
  void main(){
    vUv=uv;
    gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
  }
`;
const backdrop = `
  varying vec2 vUv;
  uniform vec3 uHit;
  uniform float uTime;
  float falloff(float x) {return exp(-abs(x));}
  void main() {
    vec2 p=(vUv-.5)*vec2(28.,14.);
    float y = p.y;
    vec3 color=vec3(.009,.005,.037);
    float spot = exp(-.041*dot(p,p));
    color += vec3(.043,.008,.076)*spot;
    float h=max(0.,6.-y);
    for (int i=0; i<3; i++) {
      float lane=float(i-1);
      vec3 hue=i==0 ? vec3(.027,.72,.91) : (i==1 ? vec3(1.,.29,.103) : vec3(.59,.135,.99));
      float x=p.x-lane*3.58;
      float tilt=lane*.31+.14*sin(.73*uTime+lane);
      float cone=(x-tilt*(y+1.))/(.24+.22*h);
      float light=exp(-cone*cone*1.6)*(.16+.072*uHit[i]);
      light+=.044*falloff(6.*abs(abs(cone)-.79));
      light*=smoothstep(-2.6,1.5,y);
      float d=length(vec2(x,p.y+.09));
      light+=.10*exp(-d*d*.51)+.06*falloff(5.*(d-1.75));
      color+=light*hue;
    }
    float grain=fract(sin(dot(gl_FragCoord.xy,vec2(127.1,311.7)))*43758.5453);
    gl_FragColor=vec4(color+grain*.0016,1.);
    #include <colorspace_fragment>
  }
`;

function plane<M extends T.Material>(
  parent: T.Object3D,
  material: M,
  w: number,
  h: number,
  x: number,
  y: number,
  z: number,
  floor = false,
) {
  const mesh = new T.Mesh(new T.PlaneGeometry(w, h), material);
  mesh.position.set(x, y, z);
  if (floor) mesh.rotation.x = -Math.PI / 2;
  parent.add(mesh);
  return mesh;
}

function haze(color: string, alpha: number, shadow = false) {
  return new T.ShaderMaterial({
    vertexShader: vertex,
    transparent: true,
    depthWrite: false,
    blending: shadow ? T.NormalBlending : T.AdditiveBlending,
    uniforms: { tint: { value: new T.Color(color) }, opacity: { value: alpha } },
    fragmentShader: `
      varying vec2 vUv;
      uniform vec3 tint; uniform float opacity;
      void main(){
        float r=length(vUv-.5)*2.;
        gl_FragColor=vec4(tint,opacity*pow(max(0.,1.-r*r),3.));
        #include <colorspace_fragment>
      }`,
  });
}
function ring(parent: T.Object3D, radius: number, width: number, color: string, y: number, alpha = 1) {
  const mesh = new T.Mesh(
    new T.RingGeometry(radius - width, radius, 96),
    new T.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: alpha,
      side: T.DoubleSide,
      depthWrite: false,
    }),
  );
  mesh.position.y = y;
  mesh.rotation.x = -Math.PI / 2;
  parent.add(mesh);
  return mesh;
}
export function makeStage() {
  const root = new T.Group();
  const hits = new T.Vector3(),
    up = new T.Vector3(0, 1, 0);
  const sky = new T.ShaderMaterial({
    vertexShader: vertex,
    fragmentShader: backdrop,
    uniforms: { uTime: { value: 0 }, uHit: { value: hits } },
  });
  plane(root, sky, 28, 14, 0, 1.56, -3.4);
  plane(root, new T.MeshBasicMaterial({ color: '#161128' }), 30, 25, 0, -0.234, 0, true);
  const points = new Float32Array(330 * 3);
  for (let i = 0; i < points.length; i += 3) {
    points[i] = 9 * Math.sin(i * 17.831);
    points[i + 1] = 3 + 3.3 * Math.cos(i * 9.734);
    points[i + 2] = -1.45 + 0.92 * Math.sin(7 * i);
  }
  const particles = new T.BufferGeometry();
  particles.setAttribute('position', new T.BufferAttribute(points, 3));
  root.add(
    new T.Points(
      particles,
      new T.PointsMaterial({ size: 0.019, color: '#fff0df', opacity: 0.69, transparent: true }),
    ),
  );
  const glints = new T.Shape();
  glints.moveTo(0, 1);
  for (const [x, y, tx, ty] of [
    [0.115, 0.14, 0.69, 0],
    [0.115, -0.14, 0, -1],
    [-0.115, -0.14, -0.69, 0],
    [-0.115, 0.14, 0, 1],
  ])
    glints.quadraticCurveTo(x, y, tx, ty);
  const diamond = new T.ShapeGeometry(glints, 4);
  const lanes = CATS.map(({ color }, i) => {
    const x = (i - 1) * 2.78;
    const group = new T.Group();
    group.position.set(x, 0, i === 1 ? 0.23 : 0);
    root.add(group);
    const cat = kitten(i);
    group.add(cat.root);
    const disc = new T.Mesh(
      new T.CylinderGeometry(1.24, 1.26, 0.216, 72),
      new T.MeshStandardMaterial({
        color: '#251c3c',
        roughness: 0.48,
        metalness: 0.21,
      }),
    );
    disc.position.y = -0.109;
    group.add(disc);
    const rim = ring(group, 1.23, 0.033, color, 0.006);
    const halo = ring(group, 1.14, 0.009, color, 0.007, 0.66);
    const pulse = ring(group, 1, 0.02, color, 0.011);
    const under = plane(group, haze(color, 0.265), 3.7, 3.9, 0, -0.225, 0, true);
    plane(group, haze(color, 0.28), 2.53, 2.53, 0, 0.01, -0.08, true);
    const shadow = plane(group, haze('#07051b', 0.89, true), 1.87, 1.17, 0, 0.018, 0, true);
    const feet = [-1, 1].map(() => plane(group, haze('#090822', 0.82, true), 0.87, 0.8, 0, 0.021, 0, true));

    const arch = new T.Group();
    root.add(arch);
    arch.position.set(x * 1.28, 1.63, -2.68);
    for (const r of [1.6, 1.71]) {
      const halo = ring(arch, r, r > 1.65 ? 0.014 : 0.035, color, 0, r > 1.65 ? 0.38 : 0.7);
      halo.rotation.x = 0;
    }
    const light = plane(arch, haze(color, 0.205), 4.3, 4.3, 0, 0, 0.05);
    const diamonds = new T.InstancedMesh(diamond, new T.MeshBasicMaterial({ color, side: T.DoubleSide }), 36);
    diamonds.frustumCulled = false;
    group.add(diamonds);
    const marker = new T.Object3D();
    const meters = new T.InstancedMesh(
      new T.BoxGeometry(0.086, 1, 0.036),
      new T.MeshBasicMaterial({
        color,
        transparent: true,
        opacity: 0.49,
      }),
      25,
    );
    meters.frustumCulled = false;
    arch.add(meters);
    return { cat, group, arch, rim, halo, pulse, shadow, feet, diamonds, marker, meters, under, light };
  });
  const update = (show: Show, now: number, immersive: boolean, stacked = false) => {
    const t = show.freePlay ? now : (show.audio?.currentTime ?? 0);
    const beat = beatAt(show.score, t);
    const motion = show.freePlay ? undefined : show.audioMotion?.(t);
    sky.uniforms.uTime.value = immersive ? 0 : t;
    for (let i = 0; i < 3; i++) {
      const { cat, group, arch, rim, pulse, shadow, feet, diamonds, marker, meters, under, light } = lanes[i];
      const part = show.parts[i];
      const response = samplePart(part, t, show.live[i], now);
      const pose = cat.update(t, beat, response, Math.min(1.45, show.energy * (motion?.energy ?? 1)), show.move);
      group.visible = show.focus === -1 || i === show.focus;
      const back = stacked && i !== 1;
      group.position.set(
        show.focus === i ? 0 : (i - 1) * (stacked ? 1.58 : 2.78),
        back ? 3.23 : 0,
        back ? -0.68 : i === 1 ? 0.23 : 0,
      );
      arch.visible = group.visible;
      arch.position.set(group.position.x * (stacked ? 1.16 : 1.28), 1.63 + group.position.y, -2.68);
      hits.setComponent(i, response.pulse + (motion?.light ?? 0));
      shadow.position.x = pose.hip.x * Math.cos(pose.spin);
      shadow.position.z = -pose.hip.x * Math.sin(pose.spin);
      shadow.material.uniforms.opacity.value = 0.93 - pose.lift * 0.65;
      for (let k = 0; k < 2; k++) {
        const p = pose.legs[k].foot;
        feet[k].position.set(p.x, 0.021, p.z + 0.04).applyAxisAngle(up, pose.spin);
        feet[k].material.uniforms.opacity.value = Math.max(0, 1.13 - p.y * 2.3);
      }
      rim.material.opacity = 0.61 + 0.39 * response.pulse;
      under.material.uniforms.opacity.value = 0.21 + 0.29 * response.pulse;
      light.material.uniforms.opacity.value = 0.17 + 0.1 * response.pulse + 0.15 * (motion?.light ?? 0);
      const latest = response.strikes[0];
      pulse.visible = !!latest;
      if (latest) {
        pulse.scale.setScalar(0.42 + 1.67 * latest.age);
        pulse.material.opacity = 0.61 - 1.2 * latest.age;
      }
      let count = 0;
      // One glint per note, spread chords horizontally by pitch.
      for (const { note: n, age } of response.strikes) {
        if (count === diamonds.instanceMatrix.count) break;
        const a = 2 * age;
        const direction = n.pitch % 2 ? -1 : 1;
        const scale = (1 - a * a) * (0.045 + (0.095 * n.velocity) / 127);
        marker.position.set(
          direction * (0.77 + 0.65 * a + 0.13 * Math.sin(n.pitch * 19)),
          1.37 + 0.44 * Math.cos(5 * n.pitch) + a * 1.38,
          0.09 + 0.25 * Math.sin(2 * n.pitch),
        );
        marker.rotation.z = a * 1.7;
        marker.scale.setScalar(scale);
        marker.updateMatrix();
        diamonds.setMatrixAt(count++, marker.matrix);
      }
      diamonds.count = count;
      diamonds.instanceMatrix.needsUpdate = true;
      marker.rotation.z = 0;
      for (let k = 0; k < 25; k++) {
        let h = 0.058;
        for (const { note, age } of response.strikes) {
          const dist = Math.abs((note.pitch % 25) - k);
          h = Math.max(h, (0.26 + note.velocity / 100) * Math.exp(-dist * 0.52 - age * 6));
        }
        marker.scale.set(1, h, 1);
        marker.position.set((k - 12) * 0.138, -1.78 + h / 2, 0);
        marker.updateMatrix();
        meters.setMatrixAt(k, marker.matrix);
      }
      meters.instanceMatrix.needsUpdate = true;
    }
  };
  function dispose() {
    const resources = new Set<T.BufferGeometry | T.Material>();
    root.traverse((o) => {
      if (o instanceof T.InstancedMesh) o.dispose();
      if (o instanceof T.Mesh || o instanceof T.Points) {
        resources.add(o.geometry);
        resources.add(o.material);
      }
    });
    for (const resource of resources) resource.dispose();
  }
  return { root, update, dispose, lanes };
}
