import { SKIES, type Sky } from './skies';
import { FLIGHT_SHOWCASES, normalizeFlightEffects, type FlightEffectsSettings } from './flightEffects';
import { flightShowcaseState } from './flightLanding';
import { MFT_VIEWS, type MftView } from '../mft/views';
import { FLIGHT_CAMERA_STYLES, type FlightCameraStyle } from './flightCameraStyles';
import { FLIGHT_CAST_STYLES, type FlightCastStyle } from './flightAutoCastSettings';
import { normalizePrismChannels, type PrismChannelMap } from './prismChannels';
import type { PrismShape, PrismFinish } from './prismTrail';
import { MESH_LIBRARY } from './meshManifest';
import { normalizeNoteLayout, type NoteLayoutSettings } from './noteLayout';
import {
  Formula,
  PRESET_FORMULAS,
  ShaderPreset,
  WebGPUGeometryProfile,
  WebGPULightingPreset,
  WebGPUMaterialProfile
} from '../constants';
import { PRESET_SHADERS } from '../shaders';
import { ALPHABET_STEREO_MODES, DEFAULT_ALPHABET_SETTINGS, type AlphabetSettings, type AlphabetStereoMode } from './alphabetSphere';

// Shareable state: URL hash wins over localStorage, which wins over defaults.
// Only preset ids and settings are encoded; custom-edited formula/shader
// bodies are intentionally not serialized (v1).

const STORAGE_KEY = 'harmonics.state.v1';

// Prism canvas colour: every note carries the whole spectrum, or a slice of
// it chosen by pitch, pitch class or note length.
export type PrismColorMode = 'full' | 'pitch' | 'chroma' | 'length';

export type SharedState = {
  formulaId?: string;
  shaderId?: string;
  rendererMode?: 'webgl' | 'webgpu';
  show3D?: boolean;
  showWireframe?: boolean;
  showArtifacts?: boolean;
  showMirrors?: boolean;
  speed?: number;
  webgpuGeometry?: WebGPUGeometryProfile;
  webgpuMaterial?: WebGPUMaterialProfile;
  webgpuLightingPreset?: WebGPULightingPreset;
  webgpuLighting?: number;
  autoStyle?: boolean;
  showEnvironment?: boolean;
  sky?: Sky;
  showStarfield?: boolean;
  lineWidth?: number;
  cycleFavoritesOnly?: boolean;
  autoPilotShuffle?: boolean;
  postFX?: boolean;
  bloomIntensity?: number;
  audioSource?: 'mic' | 'midi' | 'mft';
  mftView?: MftView;
  noteMeshes?: boolean;
  noteFxAmount?: number;
  noteFxMode?: 'both' | 'morph' | 'pulse' | 'off';
  noteSpread?: number;
  noteLayout?: NoteLayoutSettings;
  noteSource?: 'formula' | 'mesh' | 'glb' | 'prism';
  meshUseMtl?: boolean;
  meshAssign?: 'random' | 'channel';
  noteDisplay?: 'sounding' | 'all';
  prismColor?: PrismColorMode;
  prismSlice?: number; // 0.05..0.5 of the spectrum per note
  prismPerChannel?: boolean;
  prismShape?: PrismShape;
  prismFinish?: PrismFinish;
  prismPathSpread?: number;
  prismTrailLength?: number;
  prismMesh?: string;
  prismChannels?: PrismChannelMap;
  prismEffects?: FlightEffectsSettings;
  prismCameraFollow?: boolean;
  prismCameraStyle?: FlightCameraStyle;
  prismCameraEnergy?: number;
  prismAutoDirector?: boolean;
  prismAutoCast?: boolean;
  prismCastStyle?: FlightCastStyle;
  // Alphabet Sphere (the Letters page): stereo view, baseline, relief,
  // collimation, point size, tour and rings.
  alphabet?: Partial<AlphabetSettings>;
};

const GEOMETRY_VALUES: WebGPUGeometryProfile[] = ['auto', 'tube', 'ribbon', 'extrude', 'lathe', 'crystal', 'surface', 'helix', 'shell', 'terrain', 'constellation', 'knot', 'mandala', 'lattice', 'ripple', 'prism', 'vortex'];
const MATERIAL_VALUES: WebGPUMaterialProfile[] = ['auto', 'plasma', 'liquid-metal', 'pearl', 'glass', 'velvet', 'ceramic', 'hologram', 'obsidian', 'copper', 'jade', 'xray', 'carbon', 'chrome', 'ruby', 'ice', 'neon', 'ornament', 'gold', 'stained-glass', 'dichroic', 'oil-slick', 'opal-glass', 'solar-gold'];
const LIGHTING_VALUES: WebGPULightingPreset[] = ['studio', 'aurora', 'gallery', 'eclipse', 'caustic', 'noir', 'sunset', 'laboratory', 'underlight', 'prism'];

function oneOf<T extends string>(value: string | undefined, allowed: readonly T[]): T | undefined {
  return allowed.includes(value as T) ? (value as T) : undefined;
}

function parseParams(params: URLSearchParams, defaultSource?: SharedState['audioSource']): SharedState {
  const state: SharedState = {};
  const read = (key: string) => params.get(key) ?? undefined;

  state.formulaId = read('f');
  state.shaderId = read('s');
  state.rendererMode = oneOf(read('r'), ['webgl', 'webgpu'] as const);
  const flag = (key: string) => params.get(key) === '1' ? true : params.get(key) === '0' ? false : undefined;
  state.show3D = flag('d3');
  state.showWireframe = flag('wf');
  state.showArtifacts = flag('ax');
  state.showMirrors = flag('mr');
  const speed = read('sp');
  if (speed !== undefined && Number.isFinite(parseFloat(speed))) state.speed = Math.min(5, Math.max(0, parseFloat(speed)));
  state.webgpuGeometry = oneOf(read('geo'), GEOMETRY_VALUES);
  state.webgpuMaterial = oneOf(read('mat'), MATERIAL_VALUES);
  state.webgpuLightingPreset = oneOf(read('rig'), LIGHTING_VALUES);
  const lighting = read('li');
  if (lighting !== undefined && Number.isFinite(parseFloat(lighting))) state.webgpuLighting = Math.min(3.5, Math.max(0.45, parseFloat(lighting)));
  state.autoStyle = flag('as');
  state.showEnvironment = flag('env');
  state.sky = oneOf(read('sky'), SKIES.map(([key]) => key));
  state.showStarfield = flag('sf');
  state.cycleFavoritesOnly = flag('cf');
  state.autoPilotShuffle = flag('sh');
  state.postFX = flag('fx');
  state.audioSource = oneOf(read('asrc'), ['mic', 'midi', 'mft'] as const);
  state.mftView = oneOf(read('mftv'), MFT_VIEWS.map(([id]) => id));
  state.noteMeshes = flag('nm');
  const noteFx = read('nfa');
  if (noteFx !== undefined && Number.isFinite(parseFloat(noteFx))) state.noteFxAmount = Math.min(8, Math.max(0, parseFloat(noteFx)));
  state.noteFxMode = oneOf(read('nfm'), ['both', 'morph', 'pulse', 'off'] as const);
  if (['nlg','nlc','nlo','nlr'].some(key=>params.has(key))) state.noteLayout = normalizeNoteLayout({rotation:params.has('nlr')?Number(read('nlr')):undefined,geometry:read('nlg') as NoteLayoutSettings['geometry'],copies:params.has('nlc')?Number(read('nlc')):undefined,offset:params.has('nlo')?Number(read('nlo')):undefined});
  const spread = read('nsp');
  if (spread !== undefined && Number.isFinite(parseFloat(spread))) state.noteSpread = Math.min(10, Math.max(0.5, parseFloat(spread)));
  state.noteSource = oneOf(read('nsc'), ['glb', 'formula', 'mesh', 'prism'] as const);
  state.meshUseMtl = flag('nml');
  state.meshAssign = oneOf(read('nas'), ['random', 'channel'] as const);
  state.noteDisplay = oneOf(read('nds'), ['sounding', 'all'] as const);
  state.prismColor = oneOf(read('pcm'), ['full', 'pitch', 'chroma', 'length'] as const);
  const prismSlice = read('psw');
  if (prismSlice !== undefined && Number.isFinite(parseFloat(prismSlice))) state.prismSlice = Math.min(0.5, Math.max(0.05, parseFloat(prismSlice)));
  state.prismPerChannel = flag('ppc');
  state.prismCameraFollow = flag('pcf');
  state.prismAutoDirector = flag('pad');
  state.prismAutoCast = flag('pac');
  state.prismCastStyle = oneOf(read('pct'), FLIGHT_CAST_STYLES.map(([id]) => id));
  state.prismCameraStyle = oneOf(read('pcs'), FLIGHT_CAMERA_STYLES.map(([id]) => id));
  const cameraEnergy = read('pce');
  if (cameraEnergy !== undefined && cameraEnergy.trim() !== '' && Number.isFinite(Number(cameraEnergy))) state.prismCameraEnergy = Math.max(0, Math.min(2, Number(cameraEnergy)));
  state.prismShape = oneOf(read('psh'), ['spectrum', 'sphere', 'crystal', 'torus', 'knot', 'rosette', 'shell', 'mesh', 'glb', 'mixed'] as const);
  state.prismFinish = oneOf(read('pfi'), ['spectrum', 'ornament', 'glass'] as const);
  const divergence = Number(read('ppd'));
  if (read('ppd') !== undefined && Number.isFinite(divergence)) state.prismPathSpread = Math.min(2, Math.max(0, divergence));
  const memory = Number(read('ptl'));
  if (read('ptl') !== undefined && Number.isFinite(memory)) state.prismTrailLength = Math.min(120, Math.max(0, Math.round(memory / 5) * 5));
  state.prismMesh = oneOf(read('pms'), MESH_LIBRARY);
  const channelSettings = read('pch');
  if (channelSettings !== undefined && channelSettings.length <= 8192) {
    try {
      const parsed: unknown = JSON.parse(channelSettings);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) state.prismChannels = normalizePrismChannels(parsed);
    }
    catch { /* A malformed map leaves valid saved settings in place. */ }
  }
  const effects = read('pfx');
  if (effects !== undefined && effects.length <= 1024) {
    try {
      const parsed: unknown = JSON.parse(effects);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) state.prismEffects = normalizeFlightEffects(parsed);
    } catch { /* Invalid FX JSON leaves valid saved settings intact. */ }
  }
  const bounded = (key: string, min: number, max: number) => {
    const raw = read(key);
    if (raw === undefined) return undefined;
    const value = parseFloat(raw);
    return Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : undefined;
  };
  const alphabet: Partial<AlphabetSettings> = {
    stereo: oneOf(read('als'), ALPHABET_STEREO_MODES.map((mode) => mode.id) as AlphabetStereoMode[]),
    baseline: bounded('alb', 0, 0.65),
    relief: bounded('alr', 0, 1),
    collimation: bounded('alc', 0, 1),
    pointSize: bounded('alp', 1, 5),
    tour: flag('alt'),
    rings: flag('alg')
  };
  const alphabetDefined = Object.fromEntries(Object.entries(alphabet).filter(([, v]) => v !== undefined)) as Partial<AlphabetSettings>;
  if (Object.keys(alphabetDefined).length) state.alphabet = alphabetDefined;
  const bloom = read('bl');
  if (bloom !== undefined && Number.isFinite(parseFloat(bloom))) state.bloomIntensity = Math.min(3, Math.max(0, parseFloat(bloom)));
  const lineWidth = read('lw');
  if (lineWidth !== undefined && Number.isFinite(parseFloat(lineWidth))) state.lineWidth = Math.min(0.5, Math.max(0, parseFloat(lineWidth)));
  // Through 2.26 the folder player stored its preset alongside a separate MIDI studio.
  const legacyScene = oneOf(read('mfts'), FLIGHT_SHOWCASES.map(scene => scene.id));
  if (legacyScene && (state.audioSource ?? defaultSource) === 'mft') {
    Object.assign(state, flightShowcaseState(legacyScene));
  }
  return state;
}

// Saved settings are input too: stale or hand-edited storage must not send
// unknown material ids or out-of-range numbers into the renderer.
function sanitizeStoredState(value: unknown): SharedState {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const saved = value as Record<string, unknown>;
  const keys: Record<string, string> = {
    formulaId: 'f', shaderId: 's', rendererMode: 'r', show3D: 'd3', showWireframe: 'wf',
    showArtifacts: 'ax', showMirrors: 'mr', speed: 'sp', webgpuGeometry: 'geo', webgpuMaterial: 'mat',
    webgpuLightingPreset: 'rig', webgpuLighting: 'li', autoStyle: 'as', showEnvironment: 'env', showStarfield: 'sf', sky: 'sky',
    lineWidth: 'lw', cycleFavoritesOnly: 'cf', autoPilotShuffle: 'sh', postFX: 'fx', bloomIntensity: 'bl',
    audioSource: 'asrc', mftView: 'mftv', mftShowcase: 'mfts', noteMeshes: 'nm', noteFxAmount: 'nfa', noteFxMode: 'nfm', noteSpread: 'nsp',
    noteSource: 'nsc', meshUseMtl: 'nml', meshAssign: 'nas', noteDisplay: 'nds', prismColor: 'pcm',
    prismSlice: 'psw', prismPerChannel: 'ppc', prismCameraFollow: 'pcf', prismCameraStyle: 'pcs', prismCameraEnergy: 'pce', prismAutoDirector: 'pad', prismAutoCast: 'pac', prismCastStyle: 'pct', prismShape: 'psh', prismFinish: 'pfi',
    prismPathSpread: 'ppd', prismTrailLength: 'ptl', prismMesh: 'pms',
  };
  const params = new URLSearchParams();
  for (const [field, key] of Object.entries(keys)) {
    const v = saved[field];
    if (typeof v === 'boolean') params.set(key, v ? '1' : '0');
    else if (typeof v === 'string' || typeof v === 'number') params.set(key, String(v));
  }
  for (const [field, fields] of Object.entries({
    noteLayout: { geometry: 'nlg', copies: 'nlc', offset: 'nlo', rotation: 'nlr' },
    alphabet: { stereo: 'als', baseline: 'alb', relief: 'alr', collimation: 'alc', pointSize: 'alp', tour: 'alt', rings: 'alg' },
  })) {
    const nested = saved[field];
    if (!nested || typeof nested !== 'object' || Array.isArray(nested)) continue;
    for (const [name, key] of Object.entries(fields)) {
      const v = (nested as Record<string, unknown>)[name];
      if (typeof v === 'boolean') params.set(key, v ? '1' : '0');
      else if (typeof v === 'string' || typeof v === 'number') params.set(key, String(v));
    }
  }
  if (saved.prismChannels && typeof saved.prismChannels === 'object') params.set('pch', JSON.stringify(normalizePrismChannels(saved.prismChannels)));
  if (saved.prismEffects && typeof saved.prismEffects === 'object' && !Array.isArray(saved.prismEffects)) params.set('pfx', JSON.stringify(normalizeFlightEffects(saved.prismEffects)));
  return Object.fromEntries(Object.entries(parseParams(params)).filter(([, v]) => v !== undefined));
}

export function loadSharedState(): SharedState {
  let stored: SharedState = {};
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) stored = sanitizeStoredState(JSON.parse(raw));
  } catch {
    // Corrupt storage is ignored; defaults apply.
  }

  if (typeof location === 'undefined') return stored;
  // Older direct links paired ?mode=audio with an explicit source in the query.
  const querySource = oneOf(new URLSearchParams(location.search).get('asrc') ?? undefined,
    ['mic', 'midi', 'mft'] as const);
  if (querySource) stored.audioSource = querySource;
  const hash = location.hash.replace(/^#/, '');
  if (!hash) return stored;
  const params = new URLSearchParams(hash);
  // A short scene link opens a complete look. Explicit dials in the same
  // link still win. Persistence expands it so later edits survive reload.
  const scene = oneOf(params.get('scene') ?? undefined, FLIGHT_SHOWCASES.map(entry => entry.id));
  if (scene) Object.assign(stored, flightShowcaseState(scene), {
    noteSource: 'prism', noteMeshes: true, show3D: true, showWireframe: false,
    rendererMode: 'webgl', autoStyle: false, postFX: true, webgpuLighting: 1.15,
    prismCameraFollow: true, prismCameraStyle: 'balanced', prismCameraEnergy: 1,
  });
  const fromHash = parseParams(params, stored.audioSource);
  return { ...stored, ...Object.fromEntries(Object.entries(fromHash).filter(([, v]) => v !== undefined)) };
}

export function persistSharedState(state: Required<Omit<SharedState, 'formulaId' | 'shaderId'>> & {
  formulaId: string;
  shaderId: string;
}) {
  const params = new URLSearchParams();
  params.set('f', state.formulaId);
  params.set('s', state.shaderId);
  params.set('r', state.rendererMode);
  params.set('d3', state.show3D ? '1' : '0');
  params.set('wf', state.showWireframe ? '1' : '0');
  params.set('ax', state.showArtifacts ? '1' : '0');
  params.set('mr', state.showMirrors ? '1' : '0');
  params.set('sp', state.speed.toFixed(2));
  params.set('geo', state.webgpuGeometry);
  params.set('mat', state.webgpuMaterial);
  params.set('rig', state.webgpuLightingPreset);
  params.set('li', state.webgpuLighting.toFixed(2));
  params.set('as', state.autoStyle ? '1' : '0');
  params.set('env', state.showEnvironment ? '1' : '0');
  params.set('sky', state.sky);
  params.set('sf', state.showStarfield ? '1' : '0');
  params.set('lw', state.lineWidth.toFixed(2));
  params.set('cf', state.cycleFavoritesOnly ? '1' : '0');
  params.set('sh', state.autoPilotShuffle ? '1' : '0');
  params.set('fx', state.postFX ? '1' : '0');
  params.set('bl', state.bloomIntensity.toFixed(2));
  params.set('asrc', state.audioSource);
  params.set('mftv', state.mftView);
  params.set('nm', state.noteMeshes ? '1' : '0');
  params.set('nfa', state.noteFxAmount.toFixed(2));
  params.set('nfm', state.noteFxMode);
  params.set('nsp', state.noteSpread.toFixed(2));
  const layout = normalizeNoteLayout(state.noteLayout);
  params.set('nlg', layout.geometry);
  params.set('nlc', String(layout.copies));
  params.set('nlo', layout.offset.toFixed(2));
  params.set('nlr', String(layout.rotation));
  params.set('nsc', state.noteSource);
  params.set('nml', state.meshUseMtl ? '1' : '0');
  params.set('nas', state.meshAssign);
  params.set('nds', state.noteDisplay);
  params.set('pcm', state.prismColor);
  params.set('psw', state.prismSlice.toFixed(2));
  params.set('ppc', state.prismPerChannel ? '1' : '0');
  params.set('pcf', state.prismCameraFollow ? '1' : '0');
  params.set('pad', state.prismAutoDirector ? '1' : '0');
  params.set('pac', state.prismAutoCast ? '1' : '0');
  params.set('pct', state.prismCastStyle);
  params.set('pcs', state.prismCameraStyle);
  params.set('pce', String(state.prismCameraEnergy));
  params.set('psh', state.prismShape);
  params.set('pfi', state.prismFinish);
  params.set('ppd', state.prismPathSpread.toFixed(2));
  params.set('ptl', String(state.prismTrailLength));
  params.set('pms', state.prismMesh);
  params.set('pch', JSON.stringify(normalizePrismChannels(state.prismChannels)));
  params.set('pfx', JSON.stringify(normalizeFlightEffects(state.prismEffects)));
  const alphabet = { ...DEFAULT_ALPHABET_SETTINGS, ...state.alphabet };
  params.set('als', alphabet.stereo);
  params.set('alb', alphabet.baseline.toFixed(2));
  params.set('alr', alphabet.relief.toFixed(2));
  params.set('alc', alphabet.collimation.toFixed(2));
  params.set('alp', alphabet.pointSize.toFixed(1));
  params.set('alt', alphabet.tour ? '1' : '0');
  params.set('alg', alphabet.rings ? '1' : '0');

  try {
    history.replaceState(null, '', `#${params.toString()}`);
  } catch {
    // Some embedded webviews block replaceState; non-fatal.
  }
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Storage may be unavailable (private mode); non-fatal.
  }
}

export function resolveInitialFormula(state: SharedState): Formula {
  return PRESET_FORMULAS.find((f) => f.id === state.formulaId) ?? PRESET_FORMULAS[0];
}

export function resolveInitialShader(state: SharedState): ShaderPreset {
  return PRESET_SHADERS.find((s) => s.id === state.shaderId) ?? PRESET_SHADERS[0];
}
