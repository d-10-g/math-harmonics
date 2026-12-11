import * as THREE from 'three';
import { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { useXR } from '@react-three/xr';
import type { PrismScoreData } from '../lib/prismTrail';
import type { FlightScore } from '../lib/flightScore';
import { createWeaveSignal, sampleWeaveSignal } from '../lib/harmonicWeave';

// A pleated surface. The angle is cyclic, including the last
// B-to-C interpolation. Each pitch class lifts its own region of the cloth.
const vertex = /* glsl */ `
uniform float uTime, uPitch[12], uRose;
uniform vec3 uBands;
uniform vec4 uSpace, uDetail;
varying vec4 vWave;
varying float vFold;
void main(){
  float s = uv.x, v = uv.y;
  float a = 6.2831853*s;
  float p = 12.0*fract(s);
  int i = int(floor(p));
  float energy = mix(uPitch[i],uPitch[(i+1)%12],smoothstep(0.,1.,fract(p)));
  float t = uTime * .24;
  float f = 3.*a - t + 3.15*v + .55*sin(2.*a+t*.83) + .35*uDetail.y;
  float twist = 2.*a+t*.65+4.6*v;
  float crest = .19*sin(f) + .075*cos(5.*a+t*.66-2.5*v);
  float r = .37 + .34*v + crest + .055*uBands.x + .09*energy + .045*uDetail.z;
  r += .025*sin(9.*a+2.*t+v*7.)*(.6+uBands.z);
  float turn = a + .34*sin(twist) + .19*sin(f+t*.2) + .09*t;
  float z = .31*cos(f) + .2*sin(twist) + .09*sin(4.*a-t-.7*v);
  if(uRose > 0.) {
    float petal = 5.*a - t - 3.2*v + .32*sin(3.*a + t);
    r = mix(r, .48 + .21*v + .23*cos(petal) + .12*energy + .04*uBands.x, uRose);
    turn = mix(turn, a + .52*v + .14*sin(petal) + .32*t, uRose);
    z = mix(z, .26*sin(petal) + .14*cos(2.*a+v*6.+t) + .13*energy, uRose);
    f = mix(f, petal, uRose);
  }
  vec3 pos = vec3(r*cos(turn),r*sin(turn),z);
  pos.x *= 1.23 + uSpace.y*.36;
  pos.x += .16*uSpace.x;
  pos.y += (.08+.055*uBands.y)*sin(2.*a+t+v*3.);
  pos.z *= .85 + .5*uBands.y + .25*uDetail.y;
  vWave = vec4(a,v,energy,z);
  vFold = f;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(pos,1.);
}
`;
const fragment = /* glsl */ `
uniform float uTime, uGain, uLines, uRose;
uniform vec4 uSpace, uDetail;
uniform vec3 uBands;
varying vec4 vWave;
varying float vFold;
float filament(float x) {
  float dx = max(.04, fwidth(x));
  float d = abs(fract(x+.5)-.5);
  return mix(1.-smoothstep(.035,.065+.52*dx,d),.19,smoothstep(.22,.86,dx));
}
void main(){
  float a = vWave.x, v = vWave.y, energy = vWave.z;
  float phase = .5 + .5*sin(a+.65*cos(vFold)+v*2.5+uTime*.15);
  float lines = v*uLines+.2*sin(6.*a-uTime+v*18.)*uDetail.w;
  float fibers = .16 + .56*filament(lines) + .5*filament(lines*.25);
  float edge = exp(-130.*min(v,1.-v));
  float gleam = pow(.5+.5*cos(3.*a-uTime*.85+3.*v),12.);
  vec3 ice = vec3(.019,.91,1.55);
  vec3 indigo = vec3(.19,.09,1.05);
  vec3 rose = vec3(1.42,.065,.48);
  vec3 gold = vec3(1.65,.57,.115);
  vec3 c = mix(ice,indigo,smoothstep(.06,.46,phase));
  c = mix(c,rose,smoothstep(.43,.8,phase));
  c = mix(c,gold,smoothstep(.8,1.,phase));
  vec3 coral = mix(vec3(.58,.022,.29),vec3(1.75,.21,.108),phase);
  coral = mix(coral,vec3(1.7,1.01,.25),smoothstep(-.1,1.,cos(vFold)));
  c = mix(c,coral,uRose);
  c = mix(c,c.bgr,.28*uSpace.w+.22*uSpace.z);
  float glint = (.2+.8*gleam)*(.4+uDetail.x+uDetail.z);
  c += vec3(.35,.62,.86)*glint + energy*vec3(.08,.14,.23);
  float light = .45 + .23*sin(vFold) + .25*vWave.w + .21*energy + .14*uBands.z;
  float bead = pow(max(0.,cos(a*42.-uTime*2.)),36.) * edge;
  gl_FragColor = vec4(c, uGain * min(1.,fibers*light + edge*.38 + bead*.7));
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export default function HarmonicWeave({ data, score, gain, rose, getMusicTime }: {
  data: PrismScoreData; score: FlightScore; gain: number; rose: number; getMusicTime?: () => {time: number};
}) {
  const immersive = useXR(s => !!s.session);
  const mesh = useRef<THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>>(null);
  const signal = useMemo(createWeaveSignal, []);
  const uniforms = useMemo(() => ({
    uTime: { value: 0 }, uGain: { value: 1 }, uRose: { value: 0 }, uLines: { value: immersive ? 48 : 96 },
    uPitch: { value: signal.pitch }, uBands: { value: signal.bands },
    uDetail: { value: signal.detail }, uSpace: { value: signal.space },
  }), [signal, immersive]);
  useFrame(({camera, controls}) => {
    const shape = mesh.current;
    if (!shape) return;
    const time = getMusicTime?.().time ?? 0;
    // Fiber copies uniform descriptors into the mounted material. Update those
    // live scalar slots, not the descriptors used to initialize it.
    const live = shape.material.uniforms;
    live.uTime.value = time;
    live.uGain.value = gain;
    live.uRose.value = Math.min(1, rose);
    sampleWeaveSignal(data, score, time, signal);
    // The desktop operator frames the action at varying distances. Keep a
    // proscenium around that target. In XR it lives in the grabbable stage,
    // completely independent of head movement and eye separation.
    const orbit = controls as unknown as { target?: THREE.Vector3 } | null;
    shape.position.set(0, 0, 0);
    let radius = 9;
    if (!immersive && camera instanceof THREE.PerspectiveCamera) {
      if (orbit?.target) shape.position.copy(orbit.target);
      radius = camera.position.distanceTo(shape.position) * Math.tan(camera.fov * Math.PI / 360)
        * Math.min(1, camera.aspect / 1.22);
    }
    shape.scale.setScalar(radius);
    shape.position.z -= .34 * radius;
    shape.rotation.set(.18 * Math.cos(time*.13), .18 * Math.sin(time*.12), .12);
  });
  return <mesh ref={mesh} raycast={() => {}} frustumCulled={false} renderOrder={-2}>
    <planeGeometry args={immersive ? [1, 1, 144, 36] : [1, 1, 256, 76]} />
    <shaderMaterial uniforms={uniforms} vertexShader={vertex} fragmentShader={fragment}
      side={THREE.DoubleSide} transparent forceSinglePass blending={THREE.AdditiveBlending} depthWrite={false} />
  </mesh>;
}
