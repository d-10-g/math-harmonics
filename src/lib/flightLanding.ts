import type { SharedState } from './urlState';
import { flightScene } from './flightScenes';
import type { FlightShowcase } from './flightEffects';

export function flightShowcaseState(id: FlightShowcase) {
  const scene = flightScene(id);
  return {
    prismColor: scene.color, prismSlice: 0.14, prismPerChannel: true,
    prismShape: 'mixed', prismFinish: scene.finish, prismPathSpread: scene.spread,
    prismTrailLength: scene.memory, prismMesh: 'Star', prismChannels: scene.channels, prismEffects: scene.effects,
    webgpuMaterial: 'auto', webgpuLightingPreset: scene.lighting, bloomIntensity: scene.bloom,
    prismAutoDirector: false, prismAutoCast: false,
  } satisfies SharedState;
}

/** A common opening for scores and recordings. Saved preferences always win. */
export function flightLandingState(saved: SharedState): SharedState {
  return {
    ...flightShowcaseState('lumen-tide'),
    rendererMode: 'webgl', show3D: true, showWireframe: false, autoStyle: false,
    webgpuLighting: 1.15, showEnvironment: true, sky: saved.showEnvironment === undefined ? 'polar' : 'classic', showStarfield: saved.showEnvironment === undefined && saved.prismEffects === undefined, postFX: true,
    audioSource: 'midi', noteMeshes: true, noteSource: 'prism', noteFxAmount: 2, noteFxMode: 'both', noteSpread: 5,
    prismCameraFollow: true, prismCameraStyle: 'balanced', prismCameraEnergy: 1, prismCastStyle: 'ripple',
    ...saved,
  };
}
