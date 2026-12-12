import { useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { XR, createXRStore, useXR, useXRInputSourceState } from '@react-three/xr';
import { Root, Container, Text } from '@react-three/uikit';
import * as T from 'three';
import SpatialMenus, { MenuButton } from '../components/SpatialMenus';
import { CATS } from './score';
import { makeStage, type Show } from './stage';

export const store = createXRStore({
  emulate: false,
  offerSession: 'immersive-vr',
  domOverlay: false,
  handTracking: true,
  layers: false,
  anchors: false,
  hitTest: false,
  frameBufferScaling: 1,
});
const preview = new URLSearchParams(location.search).has('hudpreview');

function Console({ play, jam }: { play: () => void; jam: (i: number) => void }) {
  const session = useXR((s) => s.session);
  const controller = useXRInputSourceState('controller', 'right');
  const [fold, setFold] = useState(false);
  const [side, setSide] = useState(1);
  const prior = useRef(false);
  useFrame(() => {
    const b = controller?.inputSource.gamepad?.buttons[5]?.pressed ?? false;
    if (b && !prior.current) setFold((f) => !f);
    prior.current = b;
  });
  if (!session && !preview) return null;
  return (
    <group
      position={session ? [side * 1.17, 1.27, -1.5] : [side * 1.36, 1.94, 2.66]}
      rotation={[0, session ? -side * 0.65 : 0, 0]}
    >
      <Root
        pixelSize={session ? 0.00162 : 0.004}
        width={510}
        padding={14}
        gap={9}
        flexDirection="column"
        backgroundColor="#131023"
        borderRadius={18}
      >
        <Container gap={6} alignItems="center" flexDirection="row">
          <Text color="#ffbc70" fontSize={17}>
            CAT JAM
          </Text>
          <MenuButton label={fold ? 'OPEN' : 'FOLD'} onPress={() => setFold(!fold)} />
          <MenuButton label="SWAP" onPress={() => setSide(-side)} />
          <MenuButton label="EXIT VR" onPress={() => void session?.end()} />
        </Container>
        <Container flexDirection="row" gap={5}>
          <MenuButton label="Play / pause" onPress={play} active />
          {CATS.map((c, i) => (
            <MenuButton key={i} label={c.name} onPress={() => jam(i)} />
          ))}
        </Container>
        {!fold && <SpatialMenus />}
      </Root>
    </group>
  );
}

function Stage({ show, jam }: { show: Show; jam: (i: number) => void }) {
  const { root, update, dispose, lanes } = useMemo(makeStage, []);
  useEffect(() => dispose, [dispose]);
  const camera = useThree((s) => s.camera);
  const { width, height } = useThree((s) => s.size);
  const xr = useXR((s) => !!s.session);
  const stacked = !xr && width / height < 1.1 && show.focus < 0;
  useEffect(() => {
    if (xr || !(camera instanceof T.PerspectiveCamera)) return;
    const wide = width / Math.max(1, height);
    const h = stacked
      ? Math.max(7.66, 6.65 / wide)
      : Math.max(show.focus < 0 ? 4.48 : 4.12, (show.focus < 0 ? 10.18 : 4.04) / wide);
    const target = stacked ? 3.22 : 1.62;
    const dist = h / 2 / Math.tan((camera.fov * Math.PI) / 360);
    camera.position.set(0, target + (stacked ? 0.21 : 0.135) * dist, dist);
    camera.lookAt(0, target, 0);
    camera.updateProjectionMatrix();
  }, [camera, width, height, xr, show.focus, stacked]);
  useFrame(() => update(show, performance.now() / 1000, xr, stacked));
  return (
    <group position={xr ? [0, 0.4, -3.55] : [0, 0, 0]} scale={xr ? 0.5 : 1}>
      <primitive
        object={root}
        dispose={null}
        onPointerDown={(e: any) => {
          let node = e.object;
          while (node && node !== root) {
            const i = lanes.findIndex((l) => l.cat.root === node);
            if (i !== -1) {
              e.stopPropagation();
              jam(i);
              return;
            }
            node = node.parent;
          }
        }}
      />
    </group>
  );
}

export default function Theater({ show, play, jam }: { show: Show; play: () => void; jam: (i: number) => void }) {
  return (
    <Canvas
      dpr={[1, 1.75]}
      camera={{ fov: 26, position: [0, 3, 10], near: 0.05, far: 80 }}
      gl={{ antialias: true, alpha: false }}
      onCreated={({ gl }) => {
        gl.toneMapping = T.NoToneMapping;
      }}
    >
      <color attach="background" args={['#100d21']} />
      <ambientLight intensity={1.32} />
      <directionalLight intensity={2.25} position={[3, 6, 4]} color="#ffe7c2" />
      <XR store={store}>
        <Stage show={show} jam={jam} />
        <Console play={play} jam={jam} />
      </XR>
    </Canvas>
  );
}
