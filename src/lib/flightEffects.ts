export type FlightMotion = 'none' | 'orbit' | 'vortex' | 'wave' | 'breathe' | 'helix' | 'butterfly' | 'tide' | 'rose';

export type FlightEffectsSettings = {
  weave: number;
  bursts: number;
  shockwaves: number;
  lasers: number;
  tracers: number;
  auroras: number;
  constellations: number;
  gyroscopes: number;
  lightning: number;
  petals: number;
  bubbles: number;
  ribbons: number;
  crystals: number;
  vortexes: number;
  motion: FlightMotion;
  motionAmount: number;
  morph: number;
};

export const FLIGHT_MOTIONS: ReadonlyArray<readonly [FlightMotion, string]> = [
  ['none', 'Still'], ['orbit', 'Satellite orbits'], ['vortex', 'Vortex spin'],
  ['wave', 'Sine-wave surfing'], ['breathe', 'Breathing pulse'],
  ['helix', 'Corkscrew flight'], ['butterfly', 'Butterfly figure eight'],
  ['tide', 'Rolling tide'], ['rose', 'Rose orbit'],
];

export const DEFAULT_FLIGHT_EFFECTS: Readonly<FlightEffectsSettings> = Object.freeze({
  weave: 0, bursts: 0, shockwaves: 0, lasers: 0, tracers: 0, auroras: 0, constellations: 0, gyroscopes: 0,
  lightning: 0, petals: 0, bubbles: 0,
  ribbons: 0, crystals: 0, vortexes: 0,
  motion: 'none', motionAmount: 1, morph: 0,
});

/** Settings from old links or edited storage always produce a complete, bounded scene. */
export function normalizeFlightEffects(value: unknown): FlightEffectsSettings {
  const saved = value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown> : {};
  const bounded = (key: Exclude<keyof FlightEffectsSettings, 'motion'>, max: number) => {
    const v = saved[key];
    return typeof v === 'number' && Number.isFinite(v)
      ? Math.max(0, Math.min(max, v)) : DEFAULT_FLIGHT_EFFECTS[key];
  };
  return {
    weave: bounded('weave', 2), bursts: bounded('bursts', 2), shockwaves: bounded('shockwaves', 2),
    lasers: bounded('lasers', 2), tracers: bounded('tracers', 2),
    auroras: bounded('auroras', 2), constellations: bounded('constellations', 2), gyroscopes: bounded('gyroscopes', 2),
    lightning: bounded('lightning', 2), petals: bounded('petals', 2), bubbles: bounded('bubbles', 2),
    ribbons: bounded('ribbons', 2), crystals: bounded('crystals', 2), vortexes: bounded('vortexes', 2),
    motion: FLIGHT_MOTIONS.some(([id]) => id === saved.motion) ? saved.motion as FlightMotion : 'none',
    motionAmount: bounded('motionAmount', 2), morph: bounded('morph', 1),
  };
}

export type FlightShowcase = 'supernova' | 'neon-highway' | 'cosmic-jelly' | 'stargate'
  | 'aurora-dream' | 'quantum-garden' | 'clockwork-nebula'
  | 'electric-tempest' | 'prism-bloom' | 'bubble-ballet'
  | 'mobius-dream' | 'crystal-galaxy' | 'event-horizon'
  | 'petrol-nebula' | 'mermaid-lagoon' | 'solar-forge' | 'lumen-tide' | 'coral-spiral';
export type FlightShowcasePreset = {
  id: FlightShowcase;
  label: string;
  description: string;
  effects: Readonly<FlightEffectsSettings>;
};

export const FLIGHT_SHOWCASES: readonly FlightShowcasePreset[] = [
  {
    id: 'lumen-tide', label: 'Lumen Tide', description: 'Twelve voices of light around folded silver flowers',
    effects: Object.freeze({ ...DEFAULT_FLIGHT_EFFECTS, weave: 1, tracers: 0.45, bursts: 0.3, constellations: 0.35, motion: 'tide', motionAmount: 0.75, morph: 0.15 }),
  },
  {
    id: 'coral-spiral', label: 'Coral Spiral', description: 'Golden shells, iridescent bubbles and rose orbits',
    effects: Object.freeze({ ...DEFAULT_FLIGHT_EFFECTS, weave: 0.65, bubbles: 0.75, auroras: 0.4, petals: 0.35, motion: 'rose', motionAmount: 0.95, morph: 0.25 }),
  },
  {
    id: 'supernova', label: 'Supernova', description: 'Starbursts and expanding halos',
    effects: Object.freeze({ ...DEFAULT_FLIGHT_EFFECTS, bursts: 1.3, shockwaves: 1.1, lasers: 0.25, tracers: 0.4, motion: 'orbit', motionAmount: 0.65, morph: 0.2 }),
  },
  {
    id: 'neon-highway', label: 'Neon Highway', description: 'Laser filaments and flowing traces',
    effects: Object.freeze({ ...DEFAULT_FLIGHT_EFFECTS, bursts: 0.2, shockwaves: 0.25, lasers: 1.3, tracers: 1.4, motion: 'wave', motionAmount: 0.7, morph: 0.15 }),
  },
  {
    id: 'cosmic-jelly', label: 'Cosmic Jelly', description: 'Liquid shapes and breathing motion',
    effects: Object.freeze({ ...DEFAULT_FLIGHT_EFFECTS, bursts: 0.25, shockwaves: 0.4, lasers: 0.15, tracers: 0.65, motion: 'breathe', motionAmount: 1.15, morph: 0.9 }),
  },
  {
    id: 'stargate', label: 'Stargate', description: 'Vortex flight through luminous rings',
    effects: Object.freeze({ ...DEFAULT_FLIGHT_EFFECTS, bursts: 0.45, shockwaves: 1.35, lasers: 0.7, tracers: 0.9, motion: 'vortex', motionAmount: 1.05, morph: 0.45 }),
  },
  {
    id: 'aurora-dream', label: 'Aurora Dream', description: 'Silk curtains on corkscrew flights',
    effects: Object.freeze({ ...DEFAULT_FLIGHT_EFFECTS, auroras: 1.1, constellations: 0.35, tracers: 0.5, motion: 'helix', motionAmount: 0.8, morph: 0.25 }),
  },
  {
    id: 'quantum-garden', label: 'Quantum Garden', description: 'Chords weave luminous constellations',
    effects: Object.freeze({ ...DEFAULT_FLIGHT_EFFECTS, constellations: 1.15, auroras: 0.35, bursts: 0.2, motion: 'butterfly', motionAmount: 0.9, morph: 0.5 }),
  },
  {
    id: 'clockwork-nebula', label: 'Clockwork Nebula', description: 'Orbiting gyroscopes and clockwork metals',
    effects: Object.freeze({ ...DEFAULT_FLIGHT_EFFECTS, gyroscopes: 1.2, constellations: 0.35, lasers: 0.2, motion: 'helix', motionAmount: 0.75, morph: 0.1 }),
  },
  {
    id: 'electric-tempest', label: 'Electric Tempest', description: 'Branching plasma in a chrome storm',
    effects: Object.freeze({ ...DEFAULT_FLIGHT_EFFECTS, lightning: 1.25, bursts: 0.3, tracers: 0.5, motion: 'vortex', motionAmount: 0.85, morph: 0.2 }),
  },
  {
    id: 'prism-bloom', label: 'Prism Bloom', description: 'Folded spectral flowers open in space',
    effects: Object.freeze({ ...DEFAULT_FLIGHT_EFFECTS, petals: 1.2, auroras: 0.2, constellations: 0.3, motion: 'butterfly', motionAmount: 0.8, morph: 0.4 }),
  },
  {
    id: 'bubble-ballet', label: 'Bubble Ballet', description: 'Iridescent soap films and drifting pearls',
    effects: Object.freeze({ ...DEFAULT_FLIGHT_EFFECTS, bubbles: 1.1, gyroscopes: 0.2, tracers: 0.35, motion: 'helix', motionAmount: 0.7, morph: 0.25 }),
  },
  {
    id: 'mobius-dream', label: 'Möbius Dream', description: 'Twisted light silk and liquid chrome',
    effects: Object.freeze({ ...DEFAULT_FLIGHT_EFFECTS, ribbons: 1.15, bubbles: 0.35, tracers: 0.25, motion: 'helix', motionAmount: 0.8, morph: 0.55 }),
  },
  {
    id: 'crystal-galaxy', label: 'Crystal Galaxy', description: 'Faceted geodes grow into spectral stars',
    effects: Object.freeze({ ...DEFAULT_FLIGHT_EFFECTS, crystals: 1.2, bursts: 0.25, constellations: 0.3, motion: 'butterfly', motionAmount: 0.7, morph: 0.15 }),
  },
  {
    id: 'event-horizon', label: 'Event Horizon', description: 'Miniature vortices and accretion disks',
    effects: Object.freeze({ ...DEFAULT_FLIGHT_EFFECTS, vortexes: 1.15, lightning: 0.25, gyroscopes: 0.3, motion: 'vortex', motionAmount: 0.85, morph: 0.25 }),
  },
  {
    id: 'petrol-nebula', label: 'Petrol Nebula', description: 'Oxide rainbows ripple across liquid metal',
    effects: Object.freeze({ ...DEFAULT_FLIGHT_EFFECTS, ribbons: 0.85, vortexes: 0.45, constellations: 0.3, motion: 'helix', motionAmount: 0.6, morph: 0.65 }),
  },
  {
    id: 'mermaid-lagoon', label: 'Mermaid Lagoon', description: 'Opalescent glass drifts through luminous silk',
    effects: Object.freeze({ ...DEFAULT_FLIGHT_EFFECTS, bubbles: 0.85, auroras: 0.6, petals: 0.3, tracers: 0.25, motion: 'breathe', motionAmount: 0.75, morph: 0.7 }),
  },
  {
    id: 'solar-forge', label: 'Solar Forge', description: 'Hammered golden suns and crystalline flares',
    effects: Object.freeze({ ...DEFAULT_FLIGHT_EFFECTS, crystals: 0.9, shockwaves: 0.85, lasers: 0.4, bursts: 0.45, motion: 'orbit', motionAmount: 0.75, morph: 0.2 }),
  },
];
