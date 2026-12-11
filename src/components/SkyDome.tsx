import { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { clockStore } from '../lib/clock';
import type { Sky } from '../lib/skies';

const colors = {
  polar: ['#060920', '#2868c0', '#8d389d'],
  ember: ['#13091c', '#c33d35', '#fc892e'],
  lagoon: ['#030e1c', '#008993', '#3578d0'],
};
const vertex = /* glsl */ `
varying vec3 vDirection;
void main(){
  vDirection = position;
  vec4 p = projectionMatrix * vec4(mat3(viewMatrix) * position,1.);
  gl_Position = p.xyww;
}`;
const fragment = /* glsl */ `
varying vec3 vDirection;
uniform vec3 uBase, uA, uB;
uniform float uTime, uMode;
float hash(vec2 p){
  vec3 q = fract(p.xyx*vec3(.1031,.1030,.0973));
  q += dot(q,q.yzx+33.33);
  return fract((q.x+q.y)*q.z);
}
float noise(vec2 p){
  vec2 i = floor(p), f = fract(p);
  f = f*f*(3.-2.*f);
  return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),
             mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y);
}
void main(){
  vec3 d = normalize(vDirection);
  float t = .035*uTime;
  vec2 uv = vec2(d.x+.45*d.z,d.y+.17*d.z);
  vec2 p = uv*3. + vec2(.13*t,0.);
  float mist = noise(p)*.55 + noise(p*2.3)*.25 + noise(p*5.1)*.13 + noise(p*12.)*.07;
  float h = d.y+.14 + .16*sin(4.*d.x+d.z+t*.3)+.35*(mist-.5);
  float blend = smoothstep(-.5,.5,d.x+.6*mist-.35);
  float veil = .12*exp(-4.*abs(h)) + .09*exp(-13.*abs(h+.1)) + .05*mist;
  if(uMode > .5 && uMode < 1.5){
    h = d.y+.2+.08*(mist-.5);
    veil = .23*exp(-8.*abs(h))+.12*exp(-48.*abs(h))+.04*mist;
    blend = exp(-10.*abs(h));
  }else if(uMode > 1.5){
    float ray = noise(vec2(17.*uv.x+3.*d.y+t*.2,d.y*.55));
    veil = (.035+.14*ray)*smoothstep(-.4,.5,d.y+.45*mist);
    blend = .5+.5*sin(6.*uv.x+mist);
  }
  vec3 col = uBase + mix(uA,uB,blend)*veil*(.15+mist*mist*1.5);
  gl_FragColor = vec4(col,1.);
  #include <colorspace_fragment>
}`;

export default function SkyDome({ sky, immersive, getTime }: {
  sky: Exclude<Sky, 'classic'>; immersive: boolean; getTime?: () => { time: number };
}) {
  const material = useRef<THREE.ShaderMaterial>(null);
  const uniforms = useMemo(() => {
    const [base, a, b] = colors[sky].map(c => new THREE.Color(c));
    return { uBase: { value: base }, uA: { value: a }, uB: { value: b }, uTime: { value: 0 },
      uMode: { value: sky === 'polar' ? 0 : sky === 'ember' ? 1 : 2 } };
  }, [sky]);
  useFrame(() => {
    // Keep the horizon fixed in a headset. Desktop drift follows the transport.
    if (!material.current) return;
    material.current.uniforms.uTime.value = immersive ? 0 : getTime?.().time ?? clockStore.getState().time;
  });
  return <mesh frustumCulled={false} renderOrder={-100} raycast={() => {}}>
    <sphereGeometry args={[1, 32, 20]} />
    <shaderMaterial ref={material} vertexShader={vertex} fragmentShader={fragment} uniforms={uniforms}
      depthWrite={false} side={THREE.BackSide} toneMapped={false} />
  </mesh>;
}
