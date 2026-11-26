import { TimelineControls, type Driver, type FolderScore, type StageRecording } from './mft/TimelineControls';
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { openingFlightCue, type Alignment } from './mft/visualSignals';
import type { MftView } from './mft/views';
import MftScoreStrip from './mft/MftScoreStrip';
import { useMftFlightScore } from './mft/useMftFlightScore';
import { combineFlightScores } from './mft/flightData';
import type { FlightScore } from './lib/flightScore';
import MftLandscape from './mft/MftLandscape';
import MftStage from './mft/MftStage';

import NoteLayoutControls from './components/NoteLayoutControls';
import { normalizeNoteLayout } from './lib/noteLayout';
import { useState, useEffect, useRef, useCallback, useMemo, lazy, Suspense } from 'react';
import { compile } from 'mathjs';
import Sidebar from './components/Sidebar';
import ModelChannelControls from './components/ModelChannelControls';
import { defaultModelSettings, type ModelSettings, type ModelKind, type BackgroundChoice } from './lib/modelChannels';
import type { HdriFile } from './components/ModelBackdrop';
import { ModelScene, PlaybackStatus } from './components/ErnieView';
import GraphView from './components/GraphView';
import Controls from './components/Controls';
import PrismFlightControls, { type PrismFlightSettings, type PrismLook } from './components/PrismFlightControls';
import ErrorBoundary from './components/ErrorBoundary';
import { normalizeFlightEffects, type FlightShowcase } from './lib/flightEffects';
import { normalizeFlightCameraStyle, normalizeFlightCameraEnergy } from './lib/flightCameraStyles';
import { normalizeFlightCastStyle } from './lib/flightAutoCastSettings';
import { flightLandingState, flightShowcaseState } from './lib/flightLanding';
import { MIDI_LIBRARY, DEFAULT_LANDING_SCORE_ID } from './lib/musicLibrary';

// The WebGPU path (three/webgpu + TSL) is a large chunk; load it only when
// the WebGPU renderer is actually selected. Headsets default to WebGL.
const WebGPUView = lazy(() => import('./components/WebGPUView'));
import {
  PRESET_FORMULAS,
  Formula,
  ShaderPreset,
  WebGPUGeometryProfile,
  WebGPULightingPreset,
  WebGPUMaterialProfile
} from './constants';
import { PRESET_SHADERS } from './shaders';
import { createXRStore } from '@react-three/xr';
import { ActiveNote, LatticeNote, NoteFxMode, clearAudioBands, clearLoop, markBeat, setActiveNotes, setAudioBands, setClockPlayback, setClockTime, setLoopPoint, setNoteFx, setNoteGroupCount, setNoteLattice, setNoteSignals, setNoteSpread, startClock, useClockSnapshot, resetNoteGroupControls, updateNoteGroupControls } from './lib/clock';
import { loadSharedState, persistSharedState, resolveInitialFormula, resolveInitialShader, type PrismColorMode } from './lib/urlState';
import { DEFAULT_ALPHABET_SETTINGS, alphabetStatus, requestAlphabetLetter, type AlphabetSettings } from './lib/alphabetSphere';
import { isVisionProSafari, shouldDefaultToWebGLForXR } from './lib/platform';
import { COMBOS, Combo } from './lib/combos';
import { gmInstrumentName, parseMidi, ParsedMidi, MidiControlSampler, SustainMap } from './lib/midi';
import { DEFAULT_CHANNEL_MESHES, MESH_LIBRARY } from './lib/meshLibrary';

const APP_VERSION = `v${__APP_VERSION__}`;

const WEBGPU_LIGHTING_PRESETS: WebGPULightingPreset[] = ['studio', 'aurora', 'gallery', 'eclipse', 'caustic', 'noir', 'sunset', 'laboratory', 'underlight', 'prism'];
const WEBGPU_GEOMETRY_PRESETS: Exclude<WebGPUGeometryProfile, 'auto'>[] = [
  'ribbon',
  'surface',
  'lathe',
  'crystal',
  'extrude',
  'tube',
  'helix',
  'shell',
  'terrain',
  'constellation',
  'knot',
  'mandala',
  'lattice',
  'ripple',
  'prism',
  'vortex'
];
const WEBGPU_MATERIAL_PRESETS: Exclude<WebGPUMaterialProfile, 'auto'>[] = [
  'plasma',
  'liquid-metal',
  'pearl',
  'glass',
  'velvet',
  'ceramic',
  'hologram',
  'obsidian',
  'copper',
  'jade',
  'xray',
  'carbon',
  'chrome',
  'ruby',
  'ice',
  'neon',
  'ornament',
  'gold',
  'stained-glass',
  'dichroic',
  'oil-slick',
  'opal-glass',
  'solar-gold'
];

const xrStore = createXRStore({
  // One-tap "Enter VR" offer from the browser chrome where supported
  // (Quest browser); harmlessly ignored elsewhere.
  offerSession: 'immersive-vr',
  domOverlay: false,
  frameRate: isVisionProSafari() ? 'mid' : 'high',
  frameBufferScaling: (maxFramebufferScale: number) => isVisionProSafari() ? Math.min(1, maxFramebufferScale) : maxFramebufferScale,
  foveation: 0,
  anchors: false,
  // visionOS 2+ Safari exposes WebXR hand input; it is an optional feature,
  // so requesting it is harmless where unsupported.
  handTracking: true,
  layers: false,
  hitTest: false,
  planeDetection: false,
  meshDetection: false,
  depthSensing: false
});

// Clock-driven UI lives in leaf components so ticking never re-renders App.
function TemporalReadout() {
  const clock = useClockSnapshot(10);
  return <span className="text-indigo-400">t = {clock.time.toFixed(3)} rad</span>;
}

function TimeScrubber({ onScrub }: { onScrub: () => void }) {
  const clock = useClockSnapshot(30);
  const PHASE_MAX = 12.566; // 4pi
  const hasLoop = clock.loopStart !== null && clock.loopEnd !== null;

  return (
    <>
      <div className="relative flex-1 flex items-center">
        {clock.loopStart !== null && (
          <div
            className="pointer-events-none absolute top-1/2 h-3 w-0.5 -translate-y-1/2 bg-emerald-400"
            style={{ left: `${(clock.loopStart / PHASE_MAX) * 100}%` }}
            title="Loop start"
          />
        )}
        {clock.loopEnd !== null && (
          <div
            className="pointer-events-none absolute top-1/2 h-3 w-0.5 -translate-y-1/2 bg-rose-400"
            style={{ left: `${(clock.loopEnd / PHASE_MAX) * 100}%` }}
            title="Loop end"
          />
        )}
        <input
          type="range"
          aria-label="Temporal phase"
          min="0"
          max={PHASE_MAX}
          step="0.001"
          value={clock.time}
          onChange={(e) => {
            onScrub();
            setClockTime(parseFloat(e.target.value));
          }}
          className="w-full h-1 bg-white/10 rounded-full appearance-none cursor-pointer accent-indigo-500 hover:accent-indigo-400 transition-all"
        />
      </div>
      <div className="flex items-center gap-1 shrink-0">
        <button
          onClick={() => setLoopPoint('start')}
          className="px-2 py-1 rounded border border-emerald-400/30 bg-emerald-500/10 text-[9px] font-mono text-emerald-300 hover:bg-emerald-500/25 transition-colors"
          title="Set loop start (A) at current phase"
        >
          A
        </button>
        <button
          onClick={() => setLoopPoint('end')}
          className="px-2 py-1 rounded border border-rose-400/30 bg-rose-500/10 text-[9px] font-mono text-rose-300 hover:bg-rose-500/25 transition-colors"
          title="Set loop end (B) at current phase"
        >
          B
        </button>
        <button
          onClick={clearLoop}
          disabled={!hasLoop && clock.loopStart === null && clock.loopEnd === null}
          className="px-2 py-1 rounded border border-white/10 bg-white/5 text-[9px] font-mono text-white/45 hover:bg-white/15 transition-colors disabled:opacity-30"
          title="Clear A/B loop"
        >
          ✕
        </button>
      </div>
    </>
  );
}

function FooterStats() {
  const clock = useClockSnapshot(2);
  return <div>{clock.fps.toFixed(0)} fps / {clock.frameMs.toFixed(1)} ms</div>;
}

function FooterVerts() {
  const clock = useClockSnapshot(2);
  const verts = clock.verts >= 1000 ? `${(clock.verts / 1000).toFixed(1)}K` : `${clock.verts}`;
  return <span>Verts: {verts}</span>;
}

// Read once at module load: URL hash > localStorage > defaults.
const initialShared = loadSharedState();

// The explicit sonata demo remains available; ordinary audio landings use
// Mars + Cosmic Jelly, with saved preferences and share links taking priority.
const DEMO_MIDI_URL = './demo/martina-sonata.mid';
const DEMO_AUDIO_URL = './demo/martina-sonata.mp3';

// The welcome overlay shows once per person (not just per pristine browser):
// gated by its own flag so users whose saved state predates the demo still
// get the intro exactly once. `?demo` in the URL forces it any time.
const WELCOMED_KEY = 'harmonics.welcomed.v2';
// The app now lands directly in audio mode ready to play — the overlay
// only appears for explicit ?demo links.
const SHOW_WELCOME = (() => {
  try {
    return new URLSearchParams(location.search).has('demo');
  } catch {
    return false;
  }
})();

function markWelcomed() {
  try {
    localStorage.setItem(WELCOMED_KEY, '1');
  } catch {
    // Storage unavailable; the overlay may show again next visit.
  }
}

// Three front doors: 'audio' (music-driven — MIDI library, constellation,
// transport), 'silent' (formula/shader studio with no audio UI at all) and
// 'letters' (the Alphabet Sphere, which keeps whatever music is playing).
// The choice is stored per person; ?mode= overrides for shareable links.
type PageMode = 'audio' | 'silent' | 'letters';
const PAGE_MODES: readonly PageMode[] = ['audio', 'silent', 'letters'];
const isPageMode = (value: string | null): value is PageMode => !!value && (PAGE_MODES as readonly string[]).includes(value);
const MODE_KEY = 'harmonics.mode.v1';
const INITIAL_MODE: PageMode | null = (() => {
  try {
    const param = new URLSearchParams(location.search).get('mode');
    if (isPageMode(param)) return param;
    if (new URLSearchParams(location.search).has('demo')) return 'audio';
    const stored = localStorage.getItem(MODE_KEY);
    if (isPageMode(stored)) return stored;
  } catch {
    // Fall through: the chooser overlay will ask.
  }
  return null;
})();

// Every page but the silent studio lands with the music session live.
const AUDIO_LANDING = (INITIAL_MODE ?? 'audio') !== 'silent';

// Saved formula + shader + look combinations from the silent studio.
export type MyCombo = {
  id: string;
  name: string;
  formulaId: string;
  shaderId: string;
  material: WebGPUMaterialProfile;
  rig: WebGPULightingPreset;
  light: number;
  bloom: number;
  postFX: boolean;
  lineWidth: number;
  show3D: boolean;
};
const MY_COMBOS_KEY = 'harmonics.mycombos.v1';

// Compact music transport for MIDI sessions: play/pause, seek, time.
function MusicTransport({ audioRef, onToggle, playing }: {
  audioRef: React.RefObject<HTMLMediaElement | null>;
  onToggle: () => void;
  playing: boolean;
}) {
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);
  useEffect(() => {
    const id = window.setInterval(() => {
      const audio = audioRef.current;
      if (audio) {
        setTime(audio.currentTime);
        setDuration(Number.isFinite(audio.duration) ? audio.duration : 0);
      }
    }, 250);
    return () => window.clearInterval(id);
  }, [audioRef]);
  const fmt = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
  return (
    <div className="w-full flex items-center gap-3">
      <button
        onClick={onToggle}
        aria-label={playing ? 'Pause music' : 'Play music'}
        className="h-8 w-8 shrink-0 rounded-full border border-fuchsia-400/40 bg-fuchsia-600/25 hover:bg-fuchsia-600/45 text-[13px] transition-colors"
      >
        {playing ? '⏸' : '▶'}
      </button>
      <span className="w-10 shrink-0 text-right text-[10px] font-mono text-white/50">{fmt(time)}</span>
      <input
        type="range"
        min={0}
        max={duration || 1}
        step={0.1}
        value={Math.min(time, duration || 1)}
        onChange={(e) => {
          const audio = audioRef.current;
          if (audio) audio.currentTime = parseFloat(e.target.value);
        }}
        aria-label="Seek music"
        className="flex-1 accent-fuchsia-500"
      />
      <span className="w-10 shrink-0 text-[10px] font-mono text-white/50">{fmt(duration)}</span>
    </div>
  );
}

if (AUDIO_LANDING) Object.assign(initialShared, flightLandingState(initialShared));

// Favorites live in the Sidebar's localStorage set as `formula-<id>` /
// `shader-<id>` keys; cycling reads them fresh each step so stars toggled
// mid-session take effect immediately.
const FAVORITES_KEY = 'harmonics.favorites.v1';

// First run only (no favorites saved yet): seed the stars with the curated
// combo ingredients so the best of the library is one filter away. Runs at
// module load so the Sidebar's initial read already sees it.
try {
  if (!localStorage.getItem(FAVORITES_KEY)) {
    const seeds = new Set<string>();
    COMBOS.forEach((combo) => {
      seeds.add(`formula-${combo.formulaId}`);
      if (combo.shaderId) seeds.add(`shader-${combo.shaderId}`);
    });
    localStorage.setItem(FAVORITES_KEY, JSON.stringify([...seeds]));
  }
} catch {
  // Storage unavailable; favorites just start empty.
}

function favoriteIdSet(kind: 'formula' | 'shader'): Set<string> {
  try {
    const raw = localStorage.getItem(FAVORITES_KEY);
    if (raw) {
      return new Set(
        (JSON.parse(raw) as string[])
          .filter((key) => key.startsWith(`${kind}-`))
          .map((key) => key.slice(kind.length + 1))
      );
    }
  } catch {
    // Unreadable favorites fall back to the full library.
  }
  return new Set();
}

function cyclePool<T extends { id: string }>(all: T[], favoritesOnly: boolean, kind: 'formula' | 'shader'): T[] {
  if (!favoritesOnly) return all;
  const favorites = favoriteIdSet(kind);
  if (favorites.size === 0) return all;
  const pool = all.filter((item) => favorites.has(item.id));
  return pool.length > 0 ? pool : all;
}

export default function App() {
  const [selectedFormula, setSelectedFormula] = useState<Formula>(() => resolveInitialFormula(initialShared));
  const [selectedShader, setSelectedShader] = useState<ShaderPreset>(() => resolveInitialShader(initialShared));
  const [activeTab, setActiveTab] = useState<'formulas'|'shaders'>('formulas');
  const [speed, setSpeed] = useState(initialShared.speed ?? 0.1);
  const [isPlaying, setIsPlaying] = useState(true);
  const [show3D, setShow3D] = useState(initialShared.show3D ?? true);
  const [showWireframe, setShowWireframe] = useState(initialShared.showWireframe ?? false);
  const [showArtifacts, setShowArtifacts] = useState(initialShared.showArtifacts ?? false);
  const [showMirrors, setShowMirrors] = useState(initialShared.showMirrors ?? false);
  const [rendererMode, setRendererMode] = useState<'webgl' | 'webgpu'>(
    () => initialShared.rendererMode ?? (shouldDefaultToWebGLForXR() ? 'webgl' : 'webgpu')
  );
  const [webgpuLighting, setWebgpuLighting] = useState(initialShared.webgpuLighting ?? 1.5);
  const [webgpuLightingPreset, setWebgpuLightingPreset] = useState<WebGPULightingPreset>(initialShared.webgpuLightingPreset ?? 'studio');
  const [webgpuGeometry, setWebgpuGeometry] = useState<WebGPUGeometryProfile>(initialShared.webgpuGeometry ?? 'auto');
  const [webgpuMaterial, setWebgpuMaterial] = useState<WebGPUMaterialProfile>(initialShared.webgpuMaterial ?? 'auto');
  const [autoStyle, setAutoStyle] = useState(initialShared.autoStyle ?? true);
  const [cycleFavoritesOnly, setCycleFavoritesOnly] = useState(initialShared.cycleFavoritesOnly ?? false);
  const cycleFavoritesOnlyRef = useRef(cycleFavoritesOnly);
  useEffect(() => { cycleFavoritesOnlyRef.current = cycleFavoritesOnly; }, [cycleFavoritesOnly]);
  const [autoPilotShuffle, setAutoPilotShuffle] = useState(initialShared.autoPilotShuffle ?? false);
  const autoPilotShuffleRef = useRef(autoPilotShuffle);
  useEffect(() => { autoPilotShuffleRef.current = autoPilotShuffle; }, [autoPilotShuffle]);
  const [showEnvironment, setShowEnvironment] = useState(initialShared.showEnvironment ?? true);
  const [showStarfield, setShowStarfield] = useState(initialShared.showStarfield ?? false);
  const [lineWidth, setLineWidth] = useState(initialShared.lineWidth ?? 0.14);
  const [postFX, setPostFX] = useState(initialShared.postFX ?? true);
  const [bloomIntensity, setBloomIntensity] = useState(initialShared.bloomIntensity ?? 0.9);
  const [autoCycleWebgpuLighting, setAutoCycleWebgpuLighting] = useState(false);
  const [autoCycleWebgpuGeometry, setAutoCycleWebgpuGeometry] = useState(false);
  const [autoCycleWebgpuMaterial, setAutoCycleWebgpuMaterial] = useState(false);
  const [webgpuLightingCycleSpeed, setWebgpuLightingCycleSpeed] = useState(4);
  const [webgpuGeometryCycleSpeed, setWebgpuGeometryCycleSpeed] = useState(5);
  const [webgpuMaterialCycleSpeed, setWebgpuMaterialCycleSpeed] = useState(4.5);
  
  const [autoCycleFormula, setAutoCycleFormula] = useState(false);
  const [autoCycleShader, setAutoCycleShader] = useState(false);
  const [formulaCycleSpeed, setFormulaCycleSpeed] = useState(3); // Seconds
  const [shaderCycleSpeed, setShaderCycleSpeed] = useState(5); // Seconds
  // The audio page lands with its session live, exactly as if the AUDIO pill
  // had been pressed: sync on, MIDI source, default piece staged and playing.
  const [audioSync, setAudioSync] = useState(AUDIO_LANDING);
  const audioSyncRef = useRef(audioSync);
  useEffect(() => { audioSyncRef.current = audioSync; }, [audioSync]);
  const [audioSource, setAudioSource] = useState<'mic' | 'midi' | 'mft'>(initialShared.audioSource ?? (AUDIO_LANDING ? 'midi' : 'mic'));
  // Constellation is the default MIDI experience; the gate below keeps it
  // inert until a MIDI session is actually live, so mic users see no change.
  const [noteMeshes, setNoteMeshes] = useState(initialShared.noteMeshes ?? true);
  const [noteFxAmount, setNoteFxAmount] = useState(initialShared.noteFxAmount ?? 2);
  const [noteFxMode, setNoteFxMode] = useState<NoteFxMode>(initialShared.noteFxMode ?? 'both');
  useEffect(() => { setNoteFx(noteFxAmount, noteFxMode); }, [noteFxAmount, noteFxMode]);
  const [noteLayout, setNoteLayout] = useState(() => normalizeNoteLayout(initialShared.noteLayout));
  const [noteSpread, setNoteSpreadState] = useState(initialShared.noteSpread ?? 5);
  useEffect(() => { setNoteSpread(noteSpread); }, [noteSpread]);
  const [pageMode, setPageMode] = useState<PageMode>(INITIAL_MODE ?? 'audio');
  const pageModeRef = useRef(pageMode);
  useEffect(() => { pageModeRef.current = pageMode; }, [pageMode]);
  // Alphabet Sphere settings (the Letters page), shared through the URL hash
  // like everything else.
  const [alphabet, setAlphabetState] = useState<AlphabetSettings>(() => ({ ...DEFAULT_ALPHABET_SETTINGS, ...initialShared.alphabet }));
  const setAlphabet = (patch: Partial<AlphabetSettings>) => setAlphabetState((prev) => ({ ...prev, ...patch }));
  // Arrow keys on the Letters page: step to the neighbouring letter and take
  // over from the tour, like picking a letter from the bar.
  const stepAlphabetLetter = (direction: number) => {
    requestAlphabetLetter(alphabetStatus.getState().index + direction);
    setAlphabetState((prev) => (prev.tour ? { ...prev, tour: false } : prev));
  };
  // The formula library leads the silent studio; the audio page keeps it
  // tucked away (the edge chevron can still peek).
  const [sidebarCollapsed, setSidebarCollapsed] = useState((INITIAL_MODE ?? 'audio') !== 'silent');
  const [controlsCollapsed, setControlsCollapsed] = useState(false);
  // Beat haptics buzz once per quarter note — annoying during music, so
  // off unless the MUSIC tab toggle turns them on.
  const [xrHaptics, setXrHaptics] = useState(false);
  // Note visuals: formula geometry or the OBJ sculpture library; MTL colors
  // vs app materials; random vs per-channel assignment; sounding-only vs a
  // persistent all-notes lattice that note-ons light up.
  const [noteSource, setNoteSourceState] = useState<'formula' | 'mesh' | 'glb' | 'prism'>(new URLSearchParams(location.search).has('ernie') ? 'glb' : initialShared.noteSource ?? 'formula');
  const setNoteSource = useCallback((source: 'formula' | 'mesh' | 'glb' | 'prism') => {
    // Browser-offered sessions can begin while a model is displayed, even if
    // a WebGPU preference was saved. Keep the XR canvas for source changes.
    if (xrStore.getState().session) setRendererMode('webgl');
    if (source !== 'formula') setRendererMode('webgl');
    setNoteSourceState(source);
  }, []);
  const [meshUseMtl, setMeshUseMtl] = useState(initialShared.meshUseMtl ?? false);
  const [meshAssign, setMeshAssign] = useState<'random' | 'channel'>(initialShared.meshAssign ?? 'random');
  const [noteDisplay, setNoteDisplay] = useState<'sounding' | 'all'>(initialShared.noteDisplay ?? 'sounding');
  // Prism canvas options: spectrum slice per note and one canvas per channel.
  const [prismColor, setPrismColor] = useState<PrismColorMode>(initialShared.prismColor ?? 'full');
  const [prismSlice, setPrismSlice] = useState(initialShared.prismSlice ?? 0.14);
  const [prismPerChannel, setPrismPerChannel] = useState(initialShared.prismPerChannel ?? true);
  const [prismFlight, setPrismFlight] = useState<PrismFlightSettings>({
    prismShape: initialShared.prismShape ?? 'spectrum',
    prismFinish: initialShared.prismFinish ?? 'spectrum',
    prismPathSpread: initialShared.prismPathSpread ?? 1,
    prismTrailLength: initialShared.prismTrailLength ?? 0,
    prismMesh: initialShared.prismMesh ?? 'Star',
    prismChannels: initialShared.prismChannels ?? {},
    prismEffects: normalizeFlightEffects(initialShared.prismEffects),
    prismCameraFollow: initialShared.prismCameraFollow ?? true,
    prismCameraStyle: normalizeFlightCameraStyle(initialShared.prismCameraStyle),
    prismCameraEnergy: normalizeFlightCameraEnergy(initialShared.prismCameraEnergy),
    prismAutoDirector: initialShared.prismAutoDirector ?? false,
    prismAutoCast: initialShared.prismAutoCast ?? false,
    prismCastStyle: normalizeFlightCastStyle(initialShared.prismCastStyle),
  });
  const applyPrismLook = (look: PrismLook) => {
    setNoteSource('prism');
    setShow3D(true);
    setShowWireframe(false);
    setNoteMeshes(true);
    setPrismPerChannel(true);
    setPrismColor(look === 'spectral' ? 'full' : 'chroma');
    setPrismSlice(0.14);
    setAutoStyle(false);
    setAutoCycleWebgpuMaterial(false);
    setAutoCycleWebgpuLighting(false);
    setWebgpuMaterial('auto');
    setWebgpuLightingPreset(look === 'glass' ? 'prism' : 'studio');
    setWebgpuLighting(1.15);
    setPostFX(true);
    setBloomIntensity(look === 'spectral' ? 0.8 : 0.25);
    setPrismFlight({
      prismShape: look === 'mixed' ? 'mixed' : look === 'animated' ? 'glb' : look === 'ornaments' ? 'sphere' : look === 'glass' ? 'crystal' : look === 'sculptures' ? 'mesh' : 'spectrum',
      prismFinish: look === 'spectral' ? 'spectrum' : look === 'glass' ? 'glass' : 'ornament',
      prismPathSpread: look === 'spectral' ? 1.2 : 0.8,
      prismTrailLength: look === 'spectral' ? 45 : 25,
      prismMesh: 'Star',
      prismChannels: prismFlight.prismChannels,
      prismEffects: prismFlight.prismEffects,
      prismCameraFollow: prismFlight.prismCameraFollow,
      prismCameraStyle: prismFlight.prismCameraStyle,
      prismCameraEnergy: prismFlight.prismCameraEnergy,
      prismAutoDirector: false,
      prismAutoCast: false, prismCastStyle: prismFlight.prismCastStyle,
    });
  };
  const applyFlightShowcase = (id: FlightShowcase) => {
    const scene = flightShowcaseState(id);
    setPageMode('audio');
    try { localStorage.setItem(MODE_KEY, 'audio'); } catch { /* Non-fatal. */ }
    setAudioSync(true);
    if (!timelineActive) {
      setAudioSource('midi');
      if (!midiInfo) loadLibraryEntry(DEFAULT_LANDING_SCORE_ID);
    }
    setAutoCycleFormula(false);
    setAutoCycleShader(false);
    setNoteSource('prism');
    setShow3D(true);
    setShowWireframe(false);
    setNoteMeshes(true);
    setPrismPerChannel(true);
    setPrismColor(scene.prismColor);
    setPrismSlice(scene.prismSlice);
    setAutoStyle(false);
    setAutoCycleWebgpuMaterial(false);
    setAutoCycleWebgpuLighting(false);
    setAutoCycleWebgpuGeometry(false);
    setWebgpuMaterial(scene.webgpuMaterial);
    setWebgpuLightingPreset(scene.webgpuLightingPreset);
    setWebgpuLighting(1.15);
    setPostFX(true);
    setBloomIntensity(scene.bloomIntensity);
    setPrismFlight(current => ({ ...current,
      prismShape: scene.prismShape, prismFinish: scene.prismFinish, prismPathSpread: scene.prismPathSpread,
      prismTrailLength: scene.prismTrailLength, prismMesh: scene.prismMesh, prismChannels: scene.prismChannels,
      prismEffects: scene.prismEffects, prismAutoDirector: false, prismAutoCast: false,
    }));
  };
  const changePrismFlight = (patch: Partial<PrismFlightSettings>) => {
    if (patch.prismAutoDirector === true) {
      setPageMode('audio');
      try { localStorage.setItem(MODE_KEY, 'audio'); } catch { /* Non-fatal. */ }
      setAudioSync(true);
      if (!timelineActive) {
        setAudioSource('midi');
        if (!midiInfo) loadLibraryEntry(DEFAULT_LANDING_SCORE_ID);
      }
      setNoteSource('prism');
      setShow3D(true);
      setNoteMeshes(true);
      setPostFX(true);
      setAutoStyle(false);
      setAutoCycleFormula(false);
      setAutoCycleShader(false);
      setAutoCycleWebgpuMaterial(false);
      setAutoCycleWebgpuLighting(false);
      setAutoCycleWebgpuGeometry(false);
    }
    setPrismFlight(previous => ({ ...previous, ...patch,
      ...(patch.prismAutoDirector === true ? { prismCameraFollow: true } : {}) }));
  };
  const [meshChannelMap, setMeshChannelMap] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem('harmonics.meshmap.v1');
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length === 4 && parsed.every((n) => typeof n === 'string')) return parsed;
      }
    } catch {
      // Fall through to defaults.
    }
    return [...DEFAULT_CHANNEL_MESHES];
  });
  useEffect(() => {
    try {
      localStorage.setItem('harmonics.meshmap.v1', JSON.stringify(meshChannelMap));
    } catch {
      // Non-fatal.
    }
  }, [meshChannelMap]);
  const [audioFileError, setAudioFileError] = useState<string | null>(null);
  const [myCombos, setMyCombos] = useState<MyCombo[]>(() => {
    try {
      const raw = localStorage.getItem(MY_COMBOS_KEY);
      if (raw) return JSON.parse(raw) as MyCombo[];
    } catch {
      // Unreadable — start empty.
    }
    return [];
  });
  useEffect(() => {
    try {
      localStorage.setItem(MY_COMBOS_KEY, JSON.stringify(myCombos));
    } catch {
      // Storage unavailable; combos just won't persist.
    }
  }, [myCombos]);
  const audioSourceRef = useRef(audioSource);
  useEffect(() => { audioSourceRef.current = audioSource; }, [audioSource]);
  const [midiInfo, setMidiInfo] = useState<(ParsedMidi & { name: string }) | null>(null);
  const midiAudioRef = useRef<HTMLVideoElement | null>(null);
  const [modelSettings,setModelSettings]=useState<Record<ModelKind,ModelSettings>>(()=>{
    const defaults={glb:defaultModelSettings(),obj:defaultModelSettings()};
    try {const saved=JSON.parse(localStorage.getItem('harmonics.modelChannels.v1')??'null');
      for(const kind of ['glb','obj'] as const)if(saved?.[kind]&&Number.isInteger(saved[kind].seed)&&saved[kind].channels&&typeof saved[kind].channels==='object')defaults[kind]={...defaults[kind],...saved[kind]};
    }catch{}return defaults;
  });
  useEffect(()=>{try{localStorage.setItem('harmonics.modelChannels.v1',JSON.stringify(modelSettings));}catch{}},[modelSettings]);
  const modelKind:ModelKind=noteSource==='mesh'?'obj':'glb';
  const timelineActive = audioSync && audioSource === 'mft';
  const [folderDriver, setFolderDriver] = useState<Driver>('mft');
  const [folderScore, setFolderScore] = useState<FolderScore | null>(null);
  const visualScore = timelineActive ? (folderDriver === 'mft' ? null : folderScore) : midiInfo;
  const acousticScene = timelineActive && folderDriver !== 'midi' && pageMode !== 'letters';
  const useScoreScene = !timelineActive || (folderDriver === 'midi' && !!visualScore);
  const modelChannels=useMemo(()=>visualScore?.notes.length?[...new Set(visualScore.notes.map(n=>n.channel))].sort((a,b)=>a-b):[0,1,2,3],[visualScore]);
  const [modelBackground,setModelBackground]=useState<BackgroundChoice>('slate');
  const [hdri,setHdri]=useState<HdriFile|null>(null);
  const [backgroundError,setBackgroundError]=useState('');
  useEffect(()=>()=>{if(hdri)URL.revokeObjectURL(hdri.url);},[hdri]);


  // Unified transport: while a MIDI session is live, Space and the Play/Pause
  // button drive the *music*, and the visual clock follows the audio element
  // (play/pause events below) — pausing the piece freezes the scene with it.
  // Without a MIDI session the button toggles the visual clock as before.
  const [audioPlaying, setAudioPlaying] = useState(false);
  const midiTransportLive = audioSync && audioSource === 'midi' && !!midiInfo;
  const timelineMediaRef = useRef<HTMLAudioElement>(null);
  const [timelinePlayError, setTimelinePlayError] = useState('');
  const [timelineRecording, setTimelineRecording] = useState<StageRecording | null>(null);
  const [mftView, setMftView] = useState<MftView>(initialShared.mftView ?? 'flight');
  const [timelineStatus, setTimelineStatus] = useState('');
  const AcousticStage = mftView === 'landscape' ? MftLandscape : MftStage;
  const [alignment, setAlignment] = useState<Alignment>('causal');
  const getTimelineTime = useCallback(() => timelineMediaRef.current?.currentTime ?? 0, []);
  const [timelinePlaying, setTimelinePlaying] = useState(false);
  const [timelineAtStart, setTimelineAtStart] = useState(true);
  const flightActive = acousticScene && mftView === 'flight';
  const sceneNoteSource = flightActive ? 'prism' : useScoreScene ? noteSource : 'formula';
  const changeFolderDriver = (next: Driver) => {
    // Moving from measured flight to the companion score changes the events on this stage.
    if (flightActive && next === 'midi') {
      setNoteSource('prism');
      setShow3D(true);
    }
    setFolderDriver(next);
  };
  const measuredFlight = useMftFlightScore(flightActive ? timelineRecording?.timeline : undefined, alignment);
  const flightScore = useMemo<FlightScore | null>(() => {
    if (!flightActive) return visualScore;
    if (!measuredFlight?.score) return null;
    return folderDriver === 'both' && folderScore
      ? combineFlightScores(measuredFlight.score, folderScore)
      : measuredFlight.score;
  }, [flightActive, measuredFlight, folderDriver, folderScore, visualScore]);
  const flightChannels = useMemo(() => flightActive
    ? [...new Set(flightScore?.notes.map(event => event.channel))].sort((a, b) => a - b)
    : modelChannels, [flightActive, flightScore, modelChannels]);
  const openingCue = useMemo(() => flightActive && timelineRecording && flightScore?.notes.length
    ? openingFlightCue(timelineRecording.timeline, alignment, flightScore.notes[0])
    : 0, [flightActive, timelineRecording, alignment, flightScore]);
  const getFlightTime = useCallback(() => {
    const time = getTimelineTime();
    return time === 0 && !timelinePlaying ? openingCue : time;
  }, [getTimelineTime, timelinePlaying, openingCue]);
  const getMeasuredFlightTime = useCallback(() => ({
    time: getFlightTime(), duration: timelineRecording?.timeline.durationSeconds ?? 0,
  }), [getFlightTime, timelineRecording]);
  const scoreStrip = acousticScene && folderDriver === 'both' && folderScore
    ? <MftScoreStrip midi={folderScore} getTime={flightActive ? getFlightTime : getTimelineTime} inFlight={flightActive} />
    : null;
  useEffect(() => setTimelinePlayError(''), [timelineRecording, timelineActive]);
  useEffect(() => {
    if (timelineActive) midiAudioRef.current?.pause();
    else setTimelinePlaying(false);
  }, [timelineActive]);
  const transportShowsPause = timelineActive ? timelinePlaying : midiTransportLive ? audioPlaying : isPlaying;
  const toggleTransport = () => {
    if (timelineActive) {
      const media = timelineMediaRef.current;
      if (media?.src) {
        if (media.paused) void media.play().catch(error => {
          if (error.name !== 'AbortError') setTimelinePlayError('Playback failed. ' + error.message);
        });
        else media.pause();
      }
      return;
    }
    const audio = midiAudioRef.current;
    if (audioSync && audioSource === 'midi' && midiInfo && audio && audio.src) {
      if (audio.paused) void audio.play().catch(() => setIsPlaying((p) => !p));
      else audio.pause();
      return;
    }
    setIsPlaying((p) => !p);
  };
  const toggleTransportRef = useRef(toggleTransport);
  useEffect(() => { toggleTransportRef.current = toggleTransport; });

  useEffect(() => {
    const audio = midiAudioRef.current;
    if (!audio) return;
    const midiTransport = () => audioSyncRef.current && audioSourceRef.current === 'midi';
    const onPlay = () => {
      if (audioSourceRef.current === 'mft') { audio.pause(); return; }
      setAudioPlaying(true);
      if (midiTransport()) setIsPlaying(true);
    };
    // A finished piece fires 'pause' with ended=true — let the scene keep
    // moving on its own clock instead of freezing on the final chord.
    const onPause = () => {
      setAudioPlaying(false);
      if (midiTransport()) setIsPlaying(audio.ended);
    };
    audio.addEventListener('play', onPlay);
    audio.addEventListener('pause', onPause);
    // Surface decode failures — the most common being AIFF, which Chrome
    // cannot play at all — instead of failing silently.
    const onError = () => {
      const src = audio.currentSrc || audio.src || '';
      const ext = src.split('.').pop()?.toLowerCase() ?? '';
      setAudioFileError(
        ext === 'aif' || ext === 'aiff'
          ? 'This browser cannot play AIFF (.aif) audio — convert it to .mp3, .m4a or .wav.'
          : 'The audio file failed to load in this browser.'
      );
    };
    const onLoaded = () => setAudioFileError(null);
    audio.addEventListener('error', onError);
    audio.addEventListener('loadeddata', onLoaded);
    return () => {
      audio.removeEventListener('play', onPlay);
      audio.removeEventListener('pause', onPause);
      audio.removeEventListener('error', onError);
      audio.removeEventListener('loadeddata', onLoaded);
    };
  }, []);

  // Landing autoplay. Browsers only allow sound without a gesture when the
  // site has earned it (Chrome's media engagement score does that for a
  // regular visitor). Try the real thing first; if it is refused, play MUTED
  // so the scene runs from the first frame, and unmute on the first tap or
  // key anywhere on the page.
  const [autoplayMuted, setAutoplayMuted] = useState(false);
  const autoStartPlayback = (audio: HTMLVideoElement) => {
    audio.muted = false;
    audio.play().then(() => setAutoplayMuted(false)).catch(() => {
      audio.muted = true;
      audio.play().then(() => setAutoplayMuted(true)).catch(() => {
        audio.muted = false; // even muted playback refused: the transport starts it
      });
    });
  };
  const unmuteAutoplay = () => {
    const audio = midiAudioRef.current;
    if (audio) audio.muted = false;
    setAutoplayMuted(false);
  };
  useEffect(() => {
    if (!autoplayMuted) return;
    const options = { capture: true } as const;
    window.addEventListener('pointerdown', unmuteAutoplay, options);
    window.addEventListener('keydown', unmuteAutoplay, options);
    return () => {
      window.removeEventListener('pointerdown', unmuteAutoplay, options);
      window.removeEventListener('keydown', unmuteAutoplay, options);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoplayMuted]);

  // Landing on the audio or letters page acts as if the AUDIO pill and the
  // transport's play button had both been pressed: stage the default piece
  // and start it.
  useEffect(() => {
    if (pageMode === 'silent' || !audioSync || audioSource !== 'midi' || midiInfo) return;
    const lib = MIDI_LIBRARY[0];
    setCurrentLibraryId(lib.id);
    const audio = midiAudioRef.current;
    if (audio && !audio.src) replaceAudioSource(lib.audio);
    void loadMidiSource(lib.mid, undefined, false);
    if (audio) autoStartPlayback(audio);
    // Mount-time staging only; later mode/source changes handle themselves.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Entering an immersive session can pause page media on some headsets.
  // If a MIDI session was mid-piece, resume it — the Enter XR tap counts as
  // the activation gesture.
  useEffect(() => {
    let hadSession = false;
    const unsubscribe = xrStore.subscribe((state: any) => {
      const hasSession = !!state?.session;
      if (hasSession && !hadSession && audioSyncRef.current && audioSourceRef.current === 'midi') {
        const audio = midiAudioRef.current;
        if (audio && audio.src && audio.paused && audio.currentTime > 0 && !audio.ended) {
          void audio.play().catch(() => {
            // Blocked — the in-console music transport can start it.
          });
        }
      }
      hadSession = hasSession;
    });
    return () => unsubscribe();
  }, []);

  // Quantization (-10 to +10)
  const [speedQuant, setSpeedQuant] = useState(-6); // 1/7x — calm phase drift under audio sync
  const [formulaQuant, setFormulaQuant] = useState(0);
  const [shaderQuant, setShaderQuant] = useState(0);
  const [bpmInterval, setBpmInterval] = useState(500); // ms

  const autoCycleFormulaRef = useRef(autoCycleFormula);
  useEffect(() => { autoCycleFormulaRef.current = autoCycleFormula; }, [autoCycleFormula]);

  const autoCycleShaderRef = useRef(autoCycleShader);
  useEffect(() => { autoCycleShaderRef.current = autoCycleShader; }, [autoCycleShader]);

  const formulaQuantRef = useRef(formulaQuant);
  useEffect(() => { formulaQuantRef.current = formulaQuant; }, [formulaQuant]);
  
  const shaderQuantRef = useRef(shaderQuant);
  useEffect(() => { shaderQuantRef.current = shaderQuant; }, [shaderQuant]);

  // Audio-reactive shaders are only meaningful (and only visible) while
  // audio sync runs; cycling skips them otherwise.
  const shaderCyclePool = () => {
    const base = audioSyncRef.current
      ? PRESET_SHADERS
      : PRESET_SHADERS.filter((s) => s.category !== 'Audio-reactive shaders');
    return cyclePool(base, cycleFavoritesOnlyRef.current, 'shader');
  };

  // Auto-pilot advance, shared by beat-triggered and timer-based cycling:
  // honors the favorites-only pool and the shuffle toggle.
  const autoAdvanceFormula = () => {
    setSelectedFormula(prev => {
      const pool = cyclePool(PRESET_FORMULAS, cycleFavoritesOnlyRef.current, 'formula');
      if (autoPilotShuffleRef.current) {
        if (pool.length <= 1) return pool[0] ?? prev;
        let next = prev;
        for (let i = 0; i < 8 && next.id === prev.id; i++) {
          next = pool[Math.floor(Math.random() * pool.length)];
        }
        return next;
      }
      const index = pool.findIndex(f => f.id === prev.id);
      return pool[(index + 1) % pool.length];
    });
  };

  const autoAdvanceShader = () => {
    setSelectedShader(prev => {
      const pool = shaderCyclePool();
      if (autoPilotShuffleRef.current) {
        if (pool.length <= 1) return pool[0] ?? prev;
        let next = prev;
        for (let i = 0; i < 8 && next.id === prev.id; i++) {
          next = pool[Math.floor(Math.random() * pool.length)];
        }
        return next;
      }
      const index = pool.findIndex(s => s.id === prev.id);
      return pool[(index + 1) % pool.length];
    });
  };

  // Audio-only content is hidden while sync is off; if an audio shader is
  // still selected when the section closes, step off it.
  useEffect(() => {
    if (audioSync) return;
    setSelectedShader((prev) => {
      if (prev.category !== 'Audio-reactive shaders') return prev;
      return PRESET_SHADERS.find((s) => s.category !== 'Audio-reactive shaders') ?? prev;
    });
  }, [audioSync]);

  // Load a MIDI file (and optionally its audio rendition) for MIDI-driven
  // sync. Also exposed as window.harmonicsMidi.load(midiUrl, audioUrl).
  // URL loads with no explicit audio probe the same folder for a rendition
  // sharing the basename (.mp3/.wav/.aif/.aiff) and use the first that
  // exists. Known library pairings disable probing to keep playing audio intact.
  // Local file picks can't do that — the browser sandbox has no
  // access to a picked file's folder — so the file dialog accepts a
  // multi-select and pairs the audio from the same selection instead.
  const localAudioUrl = useRef<string | null>(null);
  const replaceAudioSource = (source: File | string) => {
    if (!midiAudioRef.current) return;
    const previous = localAudioUrl.current;
    const url = typeof source === 'string' ? source : URL.createObjectURL(source);
    localAudioUrl.current = typeof source === 'string' ? null : url;
    midiAudioRef.current.src = url;
    if (previous) URL.revokeObjectURL(previous);
  };
  useEffect(() => () => {
    if (localAudioUrl.current) URL.revokeObjectURL(localAudioUrl.current);
  }, []);
  const midiLoadGeneration = useRef(0);
  const loadMidiSource = async (midiSource: File | string, audioSrc?: File | string, probeAudio = true) => {
    const generation = ++midiLoadGeneration.current;
    const buffer = typeof midiSource === 'string'
      ? await fetch(midiSource).then((r) => { if (!r.ok) throw new Error(`MIDI download failed (${r.status})`); return r.arrayBuffer(); })
      : await midiSource.arrayBuffer();
    if (generation !== midiLoadGeneration.current) return;
    const parsed = parseMidi(buffer);
    const name = typeof midiSource === 'string'
      ? midiSource.split('/').pop() ?? 'midi'
      : midiSource.name;
    setMidiInfo({ ...parsed, name });
    if (audioSrc && midiAudioRef.current) {
      replaceAudioSource(audioSrc);
    } else if (probeAudio && typeof midiSource === 'string' && midiAudioRef.current) {
      const base = midiSource.replace(/\.[^./]+$/, '');
      // Probe only formats this browser can actually decode (Chrome, for
      // one, cannot play AIFF at all).
      const MIME: Record<string, string> = {
        mp3: 'audio/mpeg', m4a: 'audio/mp4', wav: 'audio/wav',
        ogg: 'audio/ogg', flac: 'audio/flac', aif: 'audio/aiff', aiff: 'audio/aiff'
      };
      const playable = ['mp3', 'm4a', 'wav', 'ogg', 'flac', 'aif', 'aiff']
        .filter((ext) => midiAudioRef.current!.canPlayType(MIME[ext]) !== '');
      for (const ext of playable) {
        const candidate = `${base}.${ext}`;
        try {
          const head = await fetch(candidate, { method: 'HEAD' });
          // Dev/SPA servers answer missing paths with 200 text/html fallbacks.
          const type = head.headers.get('content-type') ?? '';
          if (head.ok && !type.includes('text/html')) {
            if (generation !== midiLoadGeneration.current || !midiAudioRef.current) return;
            replaceAudioSource(candidate);
            break;
          }
        } catch {
          // Unreachable candidate; keep probing.
        }
      }
    }
  };

  // File-dialog path: one multi-select can carry the .mid and its audio
  // rendition together; pair them by kind.
  const loadMidiFiles = async (files: File[]) => {
    const mid = files.find((f) => /\.midi?$/i.test(f.name));
    if (!mid) return;
    setCurrentLibraryId(null);
    const audio = files.find(
      (f) => f !== mid && (/\.(mp3|wav|aif|aiff|m4a|ogg|flac)$/i.test(f.name) || (f.type.startsWith('audio/') && !f.type.includes('midi')))
    );
    await loadMidiSource(mid, audio);
  };

  useEffect(() => {
    (window as any).harmonicsMidi = {
      load: (midiUrl: string, audioUrl?: string) => {
        setAudioSync(true);
        setAudioSource('midi');
        return loadMidiSource(midiUrl, audioUrl);
      }
    };
    return () => {
      delete (window as any).harmonicsMidi;
    };
  }, []);

  // MIDI-driven sync: ground-truth note events and the tempo-map beat grid
  // drive the same clock-store signals the mic path feeds, so every
  // audio-reactive visual (bands, bloom pulse, beat cycling with quant)
  // works identically — but sample-accurate to the score.
  useEffect(() => {
    if (!audioSync || audioSource === 'mic' || !visualScore) return;
    const audio = timelineActive ? timelineMediaRef.current : midiAudioRef.current;
    if (!audio) return;

    let raf = 0;
    let beatIndex = 0;
    let noteIndex = 0;
    let lastTime = -1;
    let bass = 0;
    let mid = 0;
    let treble = 0;
    let fBeatCount = 0;
    let sBeatCount = 0;

    // Band splits adapt to the file's own pitch range (terciles) so every
    // piece exercises all three bands — a notation export that never dips
    // below MIDI 52 would otherwise leave the bass band (and everything it
    // drives: scale pulse, bloom pulse, key light) permanently dark.
    const pitches = visualScore.notes.map((n) => n.pitch).sort((a, b) => a - b);
    const lowSplit = pitches[Math.floor(pitches.length / 3)] ?? 52;
    const highSplit = pitches[Math.floor((2 * pitches.length) / 3)] ?? 74;
    const minPitch = pitches[0] ?? 0;
    const pitchSpan = Math.max(1, (pitches[pitches.length - 1] ?? 127) - minPitch);
    let melody = 0.5;
    let melodyTarget = 0.5;
    let notePulse = 0;

    // Sounding notes for the constellation renderer: envelope shape is a
    // fast attack, sustain until the score's note-off, then a release tail.
    const ATTACK = 0.045;
    const RELEASE = 0.4;
    let sounding: Array<{ id: number; time: number; end: number; pitch: number; velocity: number; group: number; channel: number }> = [];

    // Instrument groups: distinct track:channel pairs ranked by note count.
    // The constellation renders each group as its own formula + material;
    // beyond the cap, extra pairs fold onto existing groups.
    const GROUP_CAP = 4;
    const pairCounts = new Map<string, number>();
    for (const note of visualScore.notes) {
      const key = `${note.track}:${note.channel}`;
      pairCounts.set(key, (pairCounts.get(key) ?? 0) + 1);
    }
    const groupByPair = new Map<string, number>();
    [...pairCounts.entries()]
      .sort((a, b) => b[1] - a[1])
      .forEach(([key], rank) => groupByPair.set(key, rank % GROUP_CAP));
    setNoteGroupCount(Math.min(GROUP_CAP, groupByPair.size));

    // Lattice for the "always show" display: every distinct (group, pitch)
    // the score will play, capped per group by how often the pitch occurs.
    const LATTICE_CAP = 48;
    const pitchCounts = new Map<string, { group: number; pitch: number; count: number }>();
    for (const note of visualScore.notes) {
      const group = groupByPair.get(`${note.track}:${note.channel}`) ?? 0;
      const key = `${group}:${note.pitch}`;
      const entry = pitchCounts.get(key);
      if (entry) entry.count++;
      else pitchCounts.set(key, { group, pitch: note.pitch, count: 1 });
    }
    const lattice: LatticeNote[] = [];
    for (let g = 0; g < GROUP_CAP; g++) {
      [...pitchCounts.values()]
        .filter((e) => e.group === g)
        .sort((a, b) => b.count - a.count)
        .slice(0, LATTICE_CAP)
        .forEach((e) => lattice.push({ group: g, pitch: e.pitch, pitch01: (e.pitch - minPitch) / pitchSpan }));
    }
    setNoteLattice(lattice);

    // Controller stream (bend, mod wheel, dynamics, pedals, pan, aftertouch)
    // sampled per frame and published per instrument group; the sustain
    // pedal also lets released notes ring on, as it does on the instrument.
    const sampler = new MidiControlSampler(visualScore.controls ?? []);
    const sustain = new SustainMap(visualScore.controls ?? []);
    const SUSTAIN_HOLD_MAX = 2.5;
    const groupChannel: number[] = [];
    for (const [key, group] of groupByPair) {
      if (groupChannel[group] === undefined) groupChannel[group] = Number(key.split(':')[1]);
    }

    const step = () => {
      const t = audio.currentTime;
      const folderSeek = timelineActive && (lastTime < 0 || t < lastTime || t - lastTime > 0.5);
      if (folderSeek || t < lastTime) {
        // Seek backwards: re-anchor both pointers.
        beatIndex = visualScore.beats.findIndex((b) => b >= t);
        if (beatIndex < 0) beatIndex = visualScore.beats.length;
        noteIndex = visualScore.notes.findIndex((n) => folderSeek
          ? sustain.holdUntil(n.channel, n.time + n.duration, SUSTAIN_HOLD_MAX) + RELEASE >= t
          : n.time >= t);
        if (noteIndex < 0) noteIndex = visualScore.notes.length;
        sounding = [];
      }
      lastTime = t;
      const controls = sampler.at(t);
      for (let g = 0; g < GROUP_CAP; g++) updateNoteGroupControls(g, controls[groupChannel[g] ?? 0]);

      bass *= 0.9;
      mid *= 0.9;
      treble *= 0.9;
      notePulse *= 0.9;
      while (noteIndex < visualScore.notes.length && visualScore.notes[noteIndex].time <= t) {
        const id = noteIndex;
        const note = visualScore.notes[noteIndex++];
        if (folderSeek && sustain.holdUntil(note.channel, note.time + note.duration, SUSTAIN_HOLD_MAX) + RELEASE < t) continue;
        const energy = Math.min(1, note.velocity / 96);
        if (note.pitch < lowSplit) bass = Math.min(1.2, bass + energy * 0.9);
        else if (note.pitch <= highSplit) mid = Math.min(1.2, mid + energy * 0.7);
        else treble = Math.min(1.2, treble + energy * 0.85);
        melodyTarget = (note.pitch - minPitch) / pitchSpan;
        notePulse = Math.min(1, notePulse + energy * 0.55);
        sounding.push({
          id,
          time: note.time,
          end: sustain.holdUntil(note.channel, note.time + note.duration, SUSTAIN_HOLD_MAX),
          pitch: note.pitch,
          velocity: note.velocity,
          group: groupByPair.get(`${note.track}:${note.channel}`) ?? 0,
          channel: note.channel
        });
      }
      melody += (melodyTarget - melody) * 0.16;

      sounding = sounding.filter((n) => t <= n.end + RELEASE);
      if (sounding.length > 12) sounding = sounding.slice(-12);

      if (!audio.paused) {
        if (!timelineActive || folderDriver === 'midi') setAudioBands(Math.min(1, bass), Math.min(1, mid), Math.min(1, treble));
        setNoteSignals(melody, notePulse);
        setActiveNotes(sounding.map((n): ActiveNote => ({
          id: n.id,
          pitch: n.pitch,
          pitch01: (n.pitch - minPitch) / pitchSpan,
          velocity01: Math.min(1, n.velocity / 96),
          env: Math.min(1, (t - n.time) / ATTACK) * (t > n.end ? Math.max(0, 1 - (t - n.end) / RELEASE) : 1),
          group: n.group,
          age: t - n.time,
          channel: n.channel
        })));

        while (beatIndex < visualScore.beats.length && visualScore.beats[beatIndex] <= t) {
          const beatTime = visualScore.beats[beatIndex++];
          const nextBeat = visualScore.beats[beatIndex];
          if (nextBeat !== undefined) setBpmInterval(Math.max(120, (nextBeat - beatTime) * 1000));
          markBeat();

          if (autoCycleFormulaRef.current) {
            const fq = formulaQuantRef.current;
            const fMult = fq >= 0 ? fq + 1 : 1 / (Math.abs(fq) + 1);
            if (fMult >= 1) {
              fBeatCount++;
              if (fBeatCount >= fMult) {
                fBeatCount = 0;
                autoAdvanceFormula();
              }
            } else {
              const subBeats = Math.abs(fq) + 1;
              const interval = ((nextBeat ?? beatTime + 0.5) - beatTime) * 1000;
              autoAdvanceFormula();
              for (let i = 1; i < subBeats; i++) {
                setTimeout(autoAdvanceFormula, (interval / subBeats) * i);
              }
            }
          }

          if (autoCycleShaderRef.current) {
            const sq = shaderQuantRef.current;
            const sMult = sq >= 0 ? sq + 1 : 1 / (Math.abs(sq) + 1);
            if (sMult >= 1) {
              sBeatCount++;
              if (sBeatCount >= sMult) {
                sBeatCount = 0;
                autoAdvanceShader();
              }
            } else {
              const subBeats = Math.abs(sq) + 1;
              const interval = ((nextBeat ?? beatTime + 0.5) - beatTime) * 1000;
              autoAdvanceShader();
              for (let i = 1; i < subBeats; i++) {
                setTimeout(autoAdvanceShader, (interval / subBeats) * i);
              }
            }
          }
        }
      }

      lastStepWallTime = performance.now();
    };

    let lastStepWallTime = performance.now();
    const loop = () => {
      step();
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);

    // Watchdog: window rAF suspends inside immersive WebXR sessions (and
    // hidden tabs) while the audio keeps playing — without this the engine
    // froze mid-pose the moment a headset entered VR.
    const watchdog = window.setInterval(() => {
      if (performance.now() - lastStepWallTime > 80) step();
    }, 33);

    return () => {
      cancelAnimationFrame(raf);
      window.clearInterval(watchdog);
      clearAudioBands();
      setNoteGroupCount(1);
      setNoteLattice([]);
      resetNoteGroupControls();
    };
  }, [audioSync, audioSource, visualScore, timelineActive, folderDriver]);

  // Audio Reactivity & Quantization Logic
  useEffect(() => {
    if (!audioSync || audioSource !== 'mic') return;
    
    let audioCtx: AudioContext;
    let analyser: AnalyserNode;
    let source: MediaStreamAudioSourceNode;
    let animationId: number;
    let lastBeatTime = 0;
    let energyFloor = 0;
    
    // Beat counters for skipping beats (positive quantization)
    let fBeatCount = 0;
    let sBeatCount = 0;
    
    const triggerFormula = () => {
      if (autoCycleFormulaRef.current) autoAdvanceFormula();
    };

    const triggerShader = () => {
      if (autoCycleShaderRef.current) autoAdvanceShader();
    };

    const startAudio = async () => {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        audioCtx = new window.AudioContext();
        analyser = audioCtx.createAnalyser();
        analyser.fftSize = 256;
        source = audioCtx.createMediaStreamSource(stream);
        source.connect(analyser);
        
        const dataArray = new Uint8Array(analyser.frequencyBinCount);
        let bassEma = 0;
        let midEma = 0;
        let trebleEma = 0;

        const bandAverage = (from: number, to: number) => {
          let total = 0;
          for (let i = from; i < to; i++) total += dataArray[i];
          return total / ((to - from) * 255);
        };

        const detectBeat = () => {
          analyser.getByteFrequencyData(dataArray);
          let sum = 0;
          for(let i = 0; i < 8; i++) sum += dataArray[i];
          const average = sum / 8;

          // Smoothed band energies for audio-reactive materials and lights.
          // Gain-boosted: laptop-mic music typically peaks bands around
          // 0.15-0.35 raw, which read as invisible; soft-clamped 2.2-2.6x
          // brings reactions into the visible range.
          bassEma = bassEma * 0.72 + bandAverage(0, 8) * 0.28;
          midEma = midEma * 0.72 + bandAverage(8, 40) * 0.28;
          trebleEma = trebleEma * 0.72 + bandAverage(40, 116) * 0.28;
          setAudioBands(
            Math.min(1, bassEma * 2.2),
            Math.min(1, midEma * 2.4),
            Math.min(1, trebleEma * 2.6)
          );

          const now = performance.now();
          // Adaptive beat detection: compare against a rolling energy floor
          // instead of a fixed absolute level, so quiet playback (laptop mic
          // across the room) still produces beats.
          energyFloor = energyFloor * 0.94 + average * 0.06;
          const beatThreshold = Math.max(26, energyFloor * 1.32);
          if (average > beatThreshold && now - lastBeatTime > 280) {
             const interval = lastBeatTime > 0 ? now - lastBeatTime : 500;
             lastBeatTime = now;
             setBpmInterval(interval);
             markBeat();
             
             // Formula Cycle
             if (autoCycleFormulaRef.current) {
               const fq = formulaQuantRef.current;
               const fMult = fq >= 0 ? fq + 1 : 1 / (Math.abs(fq) + 1);
               if (fMult >= 1) {
                 fBeatCount++;
                 if (fBeatCount >= fMult) {
                   fBeatCount = 0;
                   triggerFormula();
                 }
               } else {
                 const subBeats = Math.abs(fq) + 1;
                 triggerFormula();
                 for (let i = 1; i < subBeats; i++) {
                   setTimeout(triggerFormula, (interval / subBeats) * i);
                 }
               }
             }

             // Shader Cycle
             if (autoCycleShaderRef.current) {
               const sq = shaderQuantRef.current;
               const sMult = sq >= 0 ? sq + 1 : 1 / (Math.abs(sq) + 1);
               if (sMult >= 1) {
                 sBeatCount++;
                 if (sBeatCount >= sMult) {
                   sBeatCount = 0;
                   triggerShader();
                 }
               } else {
                 const subBeats = Math.abs(sq) + 1;
                 triggerShader();
                 for (let i = 1; i < subBeats; i++) {
                   setTimeout(triggerShader, (interval / subBeats) * i);
                 }
               }
             }
          }
          
          animationId = requestAnimationFrame(detectBeat);
        };
        detectBeat();
      } catch(e) {
        console.error("Audio access denied", e);
        setAudioSync(false);
      }
    };
    startAudio();

    return () => {
      if (animationId) cancelAnimationFrame(animationId);
      if (audioCtx) audioCtx.close();
      clearAudioBands();
    };
  }, [audioSync, audioSource]);

  // Time-based interval (Only runs if Audio Sync is OFF)
  useEffect(() => {
    if (!autoCycleFormula || audioSync) return;
    const interval = setInterval(() => autoAdvanceFormula(), formulaCycleSpeed * 1000);
    return () => clearInterval(interval);
  }, [autoCycleFormula, formulaCycleSpeed, audioSync]);

  useEffect(() => {
    if (!autoCycleShader || audioSync) return;
    const interval = setInterval(() => autoAdvanceShader(), shaderCycleSpeed * 1000);
    return () => clearInterval(interval);
  }, [autoCycleShader, shaderCycleSpeed, audioSync]);

  // Lighting/geometry/material cycling applies to both renderer paths now
  // that the WebGL view consumes the same rigs and material profiles.
  useEffect(() => {
    if (!autoCycleWebgpuLighting) return;
    const interval = setInterval(() => {
      setWebgpuLightingPreset((prev) => {
        const currentIndex = WEBGPU_LIGHTING_PRESETS.indexOf(prev);
        return WEBGPU_LIGHTING_PRESETS[(currentIndex + 1) % WEBGPU_LIGHTING_PRESETS.length];
      });
    }, webgpuLightingCycleSpeed * 1000);
    return () => clearInterval(interval);
  }, [autoCycleWebgpuLighting, webgpuLightingCycleSpeed]);

  useEffect(() => {
    if (!autoCycleWebgpuGeometry) return;
    const interval = setInterval(() => {
      setWebgpuGeometry((prev) => {
        const currentIndex = WEBGPU_GEOMETRY_PRESETS.indexOf(prev as Exclude<WebGPUGeometryProfile, 'auto'>);
        return WEBGPU_GEOMETRY_PRESETS[(currentIndex + 1) % WEBGPU_GEOMETRY_PRESETS.length];
      });
    }, webgpuGeometryCycleSpeed * 1000);
    return () => clearInterval(interval);
  }, [autoCycleWebgpuGeometry, webgpuGeometryCycleSpeed]);

  useEffect(() => {
    if (!autoCycleWebgpuMaterial) return;
    const interval = setInterval(() => {
      setWebgpuMaterial((prev) => {
        const currentIndex = WEBGPU_MATERIAL_PRESETS.indexOf(prev as Exclude<WebGPUMaterialProfile, 'auto'>);
        return WEBGPU_MATERIAL_PRESETS[(currentIndex + 1) % WEBGPU_MATERIAL_PRESETS.length];
      });
    }, webgpuMaterialCycleSpeed * 1000);
    return () => clearInterval(interval);
  }, [autoCycleWebgpuMaterial, webgpuMaterialCycleSpeed]);

  // The animation clock runs outside React (src/lib/clock.ts); playback
  // parameters are mirrored into it so the tick loop never re-renders the tree.
  useEffect(() => startClock(), []);

  useEffect(() => {
    setClockPlayback({ isPlaying, speed, audioSync, bpmInterval, speedQuant });
  }, [isPlaying, speed, audioSync, bpmInterval, speedQuant]);

  const handleUpdateFormula = (x: string, y: string, z: string) => {
    setSelectedFormula(prev => ({
      ...prev,
      x,
      y,
      z,
      id: prev.id.startsWith('custom') ? prev.id : `custom-${Date.now()}`
    }));
  };

  const handleUpdateShader = (fragmentShader: string) => {
    setSelectedShader(prev => ({
      ...prev,
      fragmentShader,
      id: prev.id.startsWith('custom-sh') ? prev.id : `custom-sh-${Date.now()}`
    }));
  };

  const handleSelectPreset = (formula: Formula) => {
    setSelectedFormula(formula);
  };

  const handleSelectShader = (shader: ShaderPreset) => {
    setSelectedShader(shader);
    // Browsing shaders while a PBR material override is active would be
    // invisible in 3D — picking a shader means "show me this shader".
    setWebgpuMaterial('auto');
  };

  const handleNextFormula = () => {
    setSelectedFormula(prev => {
      const pool = cyclePool(PRESET_FORMULAS, cycleFavoritesOnlyRef.current, 'formula');
      const currentIndex = pool.findIndex(f => f.id === prev.id);
      return pool[(currentIndex + 1) % pool.length];
    });
  };

  const handlePrevFormula = () => {
    setSelectedFormula(prev => {
      const pool = cyclePool(PRESET_FORMULAS, cycleFavoritesOnlyRef.current, 'formula');
      const currentIndex = pool.findIndex(f => f.id === prev.id);
      return pool[(currentIndex - 1 + pool.length) % pool.length];
    });
  };

  const handleNextShader = () => {
    setSelectedShader(prev => {
      const pool = shaderCyclePool();
      const currentIndex = pool.findIndex(s => s.id === prev.id);
      return pool[(currentIndex + 1) % pool.length];
    });
  };

  const handlePrevShader = () => {
    setSelectedShader(prev => {
      const pool = shaderCyclePool();
      const currentIndex = pool.findIndex(s => s.id === prev.id);
      return pool[(currentIndex - 1 + pool.length) % pool.length];
    });
  };

  // Combos apply an exact designed scene; the skip ref stops the Auto-Style
  // effect from immediately overriding the combo's material/rig choice.
  const skipAutoStyleRef = useRef(false);
  const applyCombo = (combo: Combo) => {
    const formula = PRESET_FORMULAS.find((f) => f.id === combo.formulaId);
    if (!formula) return;
    // Only skip the auto-style pass if the formula change will re-trigger it.
    if (formula.id !== selectedFormula.id) skipAutoStyleRef.current = true;
    setSelectedFormula(formula);
    if (combo.shaderId) {
      const shader = PRESET_SHADERS.find((s) => s.id === combo.shaderId);
      if (shader) setSelectedShader(shader);
    }
    setWebgpuMaterial(combo.material);
    setWebgpuLightingPreset(combo.lighting);
    if (combo.bloom !== undefined) {
      setBloomIntensity(combo.bloom);
      setPostFX(true);
    }
    if (combo.speed !== undefined) setSpeed(combo.speed);
    setShow3D(combo.show3D ?? true);
    if (combo.lineWidth !== undefined) setLineWidth(combo.lineWidth);
  };

  // Mode switching applies each page's tuned defaults. The audio defaults
  // mirror the owner's field-tested setup: constellation on, Note FX at
  // 200%, 1/11x phase drift, new formula every 8th beat from favorites,
  // backdrop off.
  const selectMode = (mode: PageMode, options?: { loadDefault?: boolean }) => {
    setPageMode(mode);
    try {
      localStorage.setItem(MODE_KEY, mode);
    } catch {
      // Non-fatal; the chooser may reappear next visit.
    }
    if (mode === 'silent') {
      setAudioSync(false);
      midiAudioRef.current?.pause(); // the silent studio is actually silent
      setSidebarCollapsed(false); // the formula library is the studio's centerpiece
      return;
    }
    if (mode === 'letters') {
      // The sphere keeps whatever music is playing; only the library folds away.
      setSidebarCollapsed(true);
      return;
    }
    setSidebarCollapsed(true);
    setAudioSync(true);
    setAudioSource('midi');
    setNoteMeshes(true);
    setNoteFxAmount(2);
    setNoteFxMode('both');
    setNoteSpreadState(5);
    setSpeedQuant(-10); // 1/11x
    setAutoCycleFormula(true);
    setFormulaQuant(7); // every 8th beat
    setAutoCycleShader(false);
    setCycleFavoritesOnly(true);
    setShowEnvironment(false);
    if ((options?.loadDefault ?? true) && !midiInfo) {
      const lib = MIDI_LIBRARY[0];
      setCurrentLibraryId(lib.id);
      const audio = midiAudioRef.current;
      if (audio) replaceAudioSource(lib.audio);
      void loadMidiSource(lib.mid, undefined, false);
    }
  };

  // Chooser "music" path: start the default piece inside the click gesture
  // so playback is permitted.
  const startAudioMode = () => {
    setShowWelcome(false);
    markWelcomed();
    selectMode('audio', { loadDefault: false });
    const lib = MIDI_LIBRARY[0];
    setCurrentLibraryId(lib.id);
    const audio = midiAudioRef.current;
    if (audio) {
      replaceAudioSource(lib.audio);
      void audio.play().catch((error) => console.warn('Autoplay blocked:', error));
    }
    void loadMidiSource(lib.mid, undefined, false);
  };

  const loadLibraryEntry = (id: string) => {
    const entry = MIDI_LIBRARY.find((l) => l.id === id);
    if (!entry) return;
    setCurrentLibraryId(id);
    const audio = midiAudioRef.current;
    if (audio) {
      replaceAudioSource(entry.audio);
      // Selecting from the dropdown is a gesture: start playing right away.
      void audio.play().catch(() => {
        // Autoplay refused (e.g. programmatic selection) — transport will start it.
      });
    }
    void loadMidiSource(entry.mid, undefined, false);
  };

  // In-XR music helpers: seek, wall-clock readout, and library cycling.
  const [currentLibraryId, setCurrentLibraryId] = useState<string | null>(null);
  const currentLibraryIdRef = useRef(currentLibraryId);
  useEffect(() => { currentLibraryIdRef.current = currentLibraryId; }, [currentLibraryId]);
  const getMusicTime = useCallback(() => {
    const audio = audioSourceRef.current === 'mft' ? timelineMediaRef.current : midiAudioRef.current;
    return { time: audio?.currentTime ?? 0, duration: audio?.duration ?? 0 };
  }, []);
  const seekMusicBy = (deltaSeconds: number) => {
    const audio = timelineActive ? timelineMediaRef.current : midiAudioRef.current;
    if (audio && audio.src) audio.currentTime = Math.max(0, audio.currentTime + deltaSeconds);
  };
  const cycleLibrary = (offset: number) => {
    const index = MIDI_LIBRARY.findIndex((l) => l.id === currentLibraryIdRef.current);
    const next = MIDI_LIBRARY[((index < 0 ? (offset > 0 ? -1 : 0) : index) + offset + MIDI_LIBRARY.length) % MIDI_LIBRARY.length];
    if (timelineActive) setAudioSource('midi');
    loadLibraryEntry(next.id);
  };

  // Silent-studio combo saving: capture the current formula + shader + look.
  const saveCurrentCombo = () => {
    const entry: MyCombo = {
      id: `mc-${Date.now().toString(36)}`,
      name: `${selectedFormula.name} × ${selectedShader.name}`,
      formulaId: selectedFormula.id,
      shaderId: selectedShader.id,
      material: webgpuMaterial,
      rig: webgpuLightingPreset,
      light: webgpuLighting,
      bloom: bloomIntensity,
      postFX,
      lineWidth,
      show3D
    };
    setMyCombos((prev) => [entry, ...prev].slice(0, 24));
  };

  const applyMyCombo = (combo: MyCombo) => {
    const formula = PRESET_FORMULAS.find((f) => f.id === combo.formulaId);
    const shader = PRESET_SHADERS.find((s) => s.id === combo.shaderId);
    if (formula) {
      if (formula.id !== selectedFormula.id) skipAutoStyleRef.current = true;
      setSelectedFormula(formula);
    }
    if (shader) setSelectedShader(shader);
    setWebgpuMaterial(combo.material);
    setWebgpuLightingPreset(combo.rig);
    setWebgpuLighting(combo.light);
    setBloomIntensity(combo.bloom);
    setPostFX(combo.postFX);
    setLineWidth(combo.lineWidth);
    setShow3D(combo.show3D);
  };

  const deleteMyCombo = (id: string) => setMyCombos((prev) => prev.filter((c) => c.id !== id));

  // Art direction: presets that declare a preferred material + light rig
  // (and optionally a speed) apply them on selection while Auto-Style is on,
  // so cycling the library lands on designed combinations instead of leftovers.
  useEffect(() => {
    if (skipAutoStyleRef.current) {
      skipAutoStyleRef.current = false;
      return;
    }
    if (!autoStyle) return;
    const style = selectedFormula.style;
    if (style) {
      setWebgpuMaterial(style.material);
      setWebgpuLightingPreset(style.lighting);
      // Bloom travels with the material: emissives get headroom, bright
      // diffuse/metal looks get restraint (fixes white washout mid-cycling).
      setBloomIntensity(style.bloom ?? 0.9);
    }
    if (selectedFormula.speedHint !== undefined) {
      setSpeed(selectedFormula.speedHint);
    }
  }, [selectedFormula.id, autoStyle]);

  // Persist shareable state to the URL hash + localStorage (preset ids and
  // settings only; custom-edited expressions are not serialized).
  useEffect(() => {
    persistSharedState({
      formulaId: selectedFormula.id,
      shaderId: selectedShader.id,
      rendererMode,
      show3D,
      showWireframe,
      showArtifacts,
      showMirrors,
      speed,
      webgpuGeometry,
      webgpuMaterial,
      webgpuLightingPreset,
      webgpuLighting,
      autoStyle,
      showEnvironment,
      showStarfield,
      lineWidth,
      cycleFavoritesOnly,
      autoPilotShuffle,
      postFX,
      bloomIntensity,
      audioSource, mftView,
      noteMeshes,
      noteFxAmount,
      noteFxMode,
      noteSpread,
      noteLayout,
      noteSource,
      meshUseMtl,
      meshAssign,
      noteDisplay,
      prismColor,
      prismSlice,
      prismPerChannel,
      ...prismFlight,
      alphabet
    });
  }, [selectedFormula.id, selectedShader.id, rendererMode, show3D, showWireframe, showArtifacts, showMirrors, speed, webgpuGeometry, webgpuMaterial, webgpuLightingPreset, webgpuLighting, autoStyle, showEnvironment, showStarfield, lineWidth, cycleFavoritesOnly, autoPilotShuffle, postFX, bloomIntensity, audioSource, mftView, noteMeshes, noteFxAmount, noteFxMode, noteSpread, noteLayout, noteSource, meshUseMtl, meshAssign, noteDisplay, prismColor, prismSlice, prismPerChannel, prismFlight, alphabet]);

  // Keyboard transport: Space play/pause, arrows cycle presets, F fullscreen.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (e.defaultPrevented || e.repeat || target?.closest('input, textarea, select, button, a, [contenteditable="true"], [role="slider"]')) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;

      switch (e.key) {
        case '?':
          e.preventDefault();
          setShowHelp(h => !h);
          break;
        case 'Escape':
          setShowHelp(false);
          break;
        case ' ':
          e.preventDefault();
          toggleTransportRef.current();
          break;
        case 'ArrowRight':
          e.preventDefault();
          if (pageModeRef.current === 'letters') stepAlphabetLetter(1);
          else handleNextFormula();
          break;
        case 'ArrowLeft':
          e.preventDefault();
          if (pageModeRef.current === 'letters') stepAlphabetLetter(-1);
          else handlePrevFormula();
          break;
        case 'ArrowUp':
          e.preventDefault();
          handleNextShader();
          break;
        case 'ArrowDown':
          e.preventDefault();
          handlePrevShader();
          break;
        case 'f':
        case 'F':
          toggleFullScreen();
          break;
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
    // Handlers only use functional state updates and document APIs.
  }, []);

  const sceneLabel = (() => {
    if (pageMode === 'letters') return 'ALPHABET SPHERE';
    if (acousticScene && !flightActive) return mftView === 'fan' ? 'CHROMA FAN' : 'PITCH LANDSCAPE';
    if (sceneNoteSource === 'prism') return prismFlight.prismAutoDirector && prismFlight.prismAutoCast
      ? 'PRISM / AUTO CAST' : `PRISM / ${prismFlight.prismShape.toUpperCase()}`;
    if (sceneNoteSource !== 'formula') return sceneNoteSource.toUpperCase();
    if (!show3D) return 'ORTHO_2D';
    const geometry = webgpuGeometry !== 'auto' ? webgpuGeometry : selectedFormula.geometryMode;
    return selectedFormula.parametric ? 'SURFACE(P,Q)' : geometry?.toUpperCase() || 'VARIED_3D';
  })();
  const activeRenderer = !acousticScene && rendererMode === 'webgpu' && noteSource === 'formula' && pageMode !== 'letters' ? 'webgpu' : 'webgl';
  const saveSnapshot = () => {
    if (activeRenderer === 'webgpu') {
      // The WebGPU canvas must be captured inside its own render loop.
      window.dispatchEvent(new CustomEvent('math-harmonics:webgpu-capture', { detail: { name: selectedFormula.id } }));
      return;
    }
    const canvas = document.querySelector('section canvas') as HTMLCanvasElement | null;
    if (!canvas) return;
    try {
      const link = document.createElement('a');
      link.download = `harmonic-${selectedFormula.id}.png`;
      link.href = canvas.toDataURL('image/png');
      link.click();
    } catch (error) {
      console.warn('Unable to capture snapshot:', error);
    }
  };

  // Mutate: perturb the current formula's constants into a validated variant.
  const handleMutateFormula = () => {
    const mutateExpression = (expression: string) =>
      expression.replace(/\b\d+(\.\d+)?\b/g, (match) => {
        if (Math.random() < 0.35) return match;
        const value = parseFloat(match);
        const mutated = value * (0.72 + Math.random() * 0.56);
        // Integer frequencies stay integers so curves still close nicely.
        return Number.isInteger(value) && value <= 16
          ? String(Math.max(1, Math.round(mutated)))
          : mutated.toFixed(3);
      });

    for (let attempt = 0; attempt < 6; attempt++) {
      const x = mutateExpression(selectedFormula.x);
      const y = mutateExpression(selectedFormula.y);
      const z = mutateExpression(selectedFormula.z ?? 'sin(2 * p + t) * 4');
      try {
        for (const expression of [x, y, z]) {
          const value = compile(expression).evaluate({ p: 1.234, t: 0.7, s: 1, q: 1.1 });
          const numeric = typeof value === 'number' ? value : value?.re;
          if (typeof numeric !== 'number' || !Number.isFinite(numeric)) throw new Error('non-finite');
        }
        const baseName = selectedFormula.name.replace(/ \(mutated\)$/, '');
        setSelectedFormula((prev) => ({
          ...prev,
          id: `custom-mut-${Date.now()}`,
          name: `${baseName} (mutated)`,
          x,
          y,
          z,
          description: `Mutated variant of ${baseName}.`
        }));
        return;
      } catch {
        // Retry with a fresh roll.
      }
    }
  };

  const [showHelp, setShowHelp] = useState(false);
  const [showWelcome, setShowWelcome] = useState(SHOW_WELCOME);

  // Stages the full demo from ANY state (returning users included), so it
  // also powers the permanent "Sonata Demo" chip in the sidebar.
  const startDemo = () => {
    setShowWelcome(false);
    markWelcomed();
    setPageMode('audio');
    try {
      localStorage.setItem(MODE_KEY, 'audio');
    } catch {
      // Non-fatal.
    }
    const opener = COMBOS.find((combo) => combo.id === 'combo-smoked-glass');
    if (opener) applyCombo(opener);
    setRendererMode('webgl'); // audio-reactive rendering lives on this path
    setAudioSync(true);
    setAudioSource('midi');
    // The demo is the constellation's stage: re-enable it even if a returning
    // visitor had toggled it off — the chip promises the curated experience.
    setNoteMeshes(true);
    const audio = midiAudioRef.current;
    if (audio) {
      replaceAudioSource(DEMO_AUDIO_URL);
      // Called inside the click gesture, so autoplay is permitted.
      void audio.play().catch((error) => console.warn('Demo playback blocked:', error));
    }
    void loadMidiSource(DEMO_MIDI_URL);
  };

  const skipDemo = () => {
    setShowWelcome(false);
    markWelcomed();
    selectMode('silent');
  };
  const [copiedLink, setCopiedLink] = useState(false);
  const copyShareLink = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 1500);
    } catch (err) {
      console.warn('Unable to copy share link:', err);
    }
  };

  const toggleFullScreen = () => {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen().catch(err => {
        console.warn(`Error attempting to enable fullscreen: ${err.message}`);
      });
    } else {
      if (document.exitFullscreen) {
        document.exitFullscreen();
      }
    }
  };

  return (
    <div className="w-full h-dvh min-h-0 bg-[#050505] text-[#e0e0e0] font-sans flex flex-col overflow-hidden p-3 sm:p-4 lg:p-6 gap-3 sm:gap-5">
      {/* Header Section */}
      <header data-spatial-menu="Application" className="flex flex-wrap justify-between items-center gap-3 border-b border-white/10 pb-3 sm:pb-4 shrink-0">
        <div className="flex min-w-0 flex-wrap items-center gap-2 sm:gap-3">
          <div className="w-8 h-8 bg-indigo-600 rounded flex items-center justify-center">
            <div className="w-4 h-4 border-2 border-white rounded-sm rotate-45"></div>
          </div>
          <h1 className="text-xl font-medium tracking-tight">Harmonic.OS <span className="text-indigo-300/80 font-mono text-xs ml-2 uppercase tracking-widest">{APP_VERSION}</span></h1>
          <div className="sm:ml-3 flex rounded-full border border-white/10 bg-white/5 p-0.5">
            {(['audio', 'silent', 'letters'] as const).map((mode) => (
              <button
                key={mode}
                onClick={() => selectMode(mode)}
                aria-pressed={pageMode === mode}
                className={`rounded-full px-3 py-1 text-[9px] font-mono uppercase tracking-widest transition-colors ${
                  pageMode === mode ? 'bg-fuchsia-600/40 text-fuchsia-100' : 'text-white/40 hover:text-white/80'
                }`}
              >
                {mode === 'audio' ? '♪ Audio' : mode === 'silent' ? '✦ Silent' : '◍ Letters'}
              </button>
            ))}
          </div>
        </div>
        <div className="flex flex-wrap gap-2 lg:gap-4 items-center">
          <button
            onClick={() => setShowHelp(true)}
            className="h-7 w-7 rounded-full border border-white/10 hover:bg-white/5 text-[11px] font-mono text-white/50 hover:text-white transition-colors"
            aria-label="Help and shortcuts" title="Help & shortcuts (?)"
          >
            ?
          </button>
          <button
            data-spatial-browser onClick={() => window.dispatchEvent(new Event('math-harmonics:photo-mode'))}
            disabled={acousticScene || activeRenderer !== 'webgl' || noteSource !== 'formula' || pageMode === 'letters'}
            className="px-3 py-1 hover:bg-white/5 rounded-full border border-fuchsia-400/25 text-[10px] font-mono text-fuchsia-300/80 hover:text-fuchsia-200 transition-colors uppercase tracking-widest disabled:opacity-35 disabled:cursor-not-allowed"
            title={!acousticScene && activeRenderer === 'webgl' && noteSource === 'formula' && pageMode !== 'letters' ? 'Path-traced still of the current formula' : 'Photo mode is available for WebGL formulas; Save PNG captures this view'}
          >
            Photo
          </button>
          <button
            data-spatial-browser onClick={saveSnapshot}
            className="px-3 py-1 hover:bg-white/5 rounded-full border border-white/10 text-[10px] font-mono text-white/50 hover:text-white transition-colors uppercase tracking-widest"
            title="Save the current view as a PNG"
          >
            Save PNG
          </button>
          <button
            onClick={copyShareLink}
            className="px-3 py-1 hover:bg-white/5 rounded-full border border-white/10 text-[10px] font-mono text-white/50 hover:text-white transition-colors uppercase tracking-widest"
            title="Copy a link that restores the current formula, shader and settings"
          >
            {copiedLink ? 'Copied ✓' : 'Copy Link'}
          </button>
          <button
            data-spatial-browser onClick={toggleFullScreen}
            className="px-3 py-1 hover:bg-white/5 rounded-full border border-white/10 text-[10px] font-mono text-white/50 hover:text-white transition-colors uppercase tracking-widest"
            title="Toggle fullscreen (F)"
          >
            Full Screen
          </button>
          <div className="hidden 2xl:block px-3 py-1 bg-white/5 rounded-full border border-white/10 text-[10px] font-mono text-indigo-400 uppercase">
            Active Signal: Resonance Lock
          </div>
          <div className="hidden 2xl:block text-[10px] text-white/40 uppercase tracking-widest font-semibold font-mono">Real-Time Engine</div>
        </div>
      </header>

      {/* Main Workspace */}
      <main className={`flex-1 min-h-0 grid grid-cols-1 gap-5 overflow-y-auto xl:overflow-hidden custom-scrollbar ${
        sidebarCollapsed ? 'lg:grid-cols-[minmax(0,1fr)]' : 'lg:grid-cols-[260px_minmax(0,1fr)]'
      } ${
        sidebarCollapsed
          ? (controlsCollapsed ? 'xl:grid-cols-[minmax(0,1fr)]' : 'xl:grid-cols-[minmax(0,1fr)_320px]')
          : (controlsCollapsed ? 'xl:grid-cols-[280px_minmax(0,1fr)]' : 'xl:grid-cols-[280px_minmax(0,1fr)_320px]')
      }`}>

        {/* Left: Formula Library */}
        <div className={sidebarCollapsed ? 'hidden' : 'contents'}>
          <Sidebar
            selectedFormula={selectedFormula}
            onApplyCombo={applyCombo}
            onPlayDemo={startDemo}
            audioSync={audioSync}
            onSelect={handleSelectPreset}
            selectedShader={selectedShader}
            onSelectShader={handleSelectShader}
            activeTab={activeTab}
            setActiveTab={setActiveTab}
            myCombos={myCombos}
            onApplyMyCombo={(id) => {
              const combo = myCombos.find((c) => c.id === id);
              if (combo) applyMyCombo(combo);
            }}
            onDeleteMyCombo={deleteMyCombo}
            onSaveMyCombo={pageMode === 'silent' ? saveCurrentCombo : undefined}
            onCollapse={() => setSidebarCollapsed(true)}
          />
        </div>

        {/* Center: Graph View */}
        <section className="min-h-[520px] xl:min-h-0 bg-white/5 border border-white/10 rounded-lg relative overflow-hidden flex flex-col group">
          {/* Expanders for collapsed panels: small chevrons hugging the
              canvas edges (the panels' own collapse icons live at their tops). */}
          {sidebarCollapsed && (
            <button
              onClick={() => setSidebarCollapsed(false)}
              title="Show the formula library"
              className="absolute left-0 top-1/2 z-20 -translate-y-1/2 rounded-r-md border border-l-0 border-white/15 bg-black/50 px-1 py-6 text-[10px] text-white/50 backdrop-blur transition-colors hover:bg-black/80 hover:text-white"
            >
              ⟩
            </button>
          )}
          {controlsCollapsed && (
            <button
              onClick={() => setControlsCollapsed(false)}
              title="Show the controls panel"
              className="absolute right-0 top-1/2 z-20 -translate-y-1/2 rounded-l-md border border-r-0 border-white/15 bg-black/50 px-1 py-6 text-[10px] text-white/50 backdrop-blur transition-colors hover:bg-black/80 hover:text-white"
            >
              ⟨
            </button>
          )}
          <div className="flex-1 relative min-h-0">
            <ErrorBoundary>
            {activeRenderer === 'webgpu' ? (
              <Suspense
                fallback={
                  <div className="flex h-full w-full items-center justify-center font-mono text-[10px] uppercase tracking-[0.2em] text-white/40">
                    Loading WebGPU engine…
                  </div>
                }
              >
              <WebGPUView
                formula={selectedFormula}
                shader={selectedShader}
                show3D={show3D}
                showWireframe={showWireframe}
                showArtifacts={showArtifacts}
                showMirrors={showMirrors}
                webgpuLighting={webgpuLighting}
                webgpuLightingPreset={webgpuLightingPreset}
                webgpuGeometry={webgpuGeometry}
                webgpuMaterial={webgpuMaterial}
                speed={speed}
                isPlaying={isPlaying}
              />
              </Suspense>
            ) : (
              <GraphView
                noteLayout={noteLayout}
                flightScore={flightScore}
                getFlightMusicTime={flightActive ? getMeasuredFlightTime : getMusicTime}
                alphabet={pageMode === 'letters' ? alphabet : undefined}
                setAlphabetTour={(on) => setAlphabet({ tour: on })}
                mftView={acousticScene ? mftView : undefined}
                mftScene={flightActive ? scoreStrip : acousticScene && timelineRecording && (
                  <AcousticStage timeline={timelineRecording.timeline} alignment={alignment} playing={timelinePlaying}
                    getTime={getTimelineTime} showBackdrop={showEnvironment} combined={folderDriver === 'both'}>
                    {scoreStrip}
                  </AcousticStage>
                )}
                modelScene={useScoreScene && (noteSource === 'mesh' || noteSource === 'glb') ? <ModelScene midi={visualScore} getMusicTime={getMusicTime} kind={modelKind} settings={modelSettings[modelKind]} display={noteDisplay} spacing={noteSpread/5} noteLayout={noteLayout} background={modelBackground} hdri={hdri} onBackgroundError={setBackgroundError} materialProfile={webgpuMaterial} lightingPreset={webgpuLightingPreset} noteFxAmount={noteFxAmount} noteFxMode={noteFxMode} /> : undefined}
                formula={selectedFormula}
                shader={selectedShader}
                noteMeshes={noteMeshes && audioSync && audioSource !== 'mic' && !!visualScore}
                midiActive={midiTransportLive || (timelineActive && !!timelineRecording)}
                midiName={timelineActive ? timelineRecording?.name ?? null : midiInfo?.name ?? null}
                musicPlaying={transportShowsPause}
                onToggleMusic={toggleTransport}
                onSeekMusic={seekMusicBy}
                getMusicTime={getMusicTime}
                onCycleLibrary={cycleLibrary}
                libraryName={timelineActive ? null : MIDI_LIBRARY.find((l) => l.id === currentLibraryId)?.name ?? null}
                noteFxAmount={noteFxAmount}
                setNoteFxAmount={setNoteFxAmount}
                noteFxMode={noteFxMode}
                setNoteFxMode={setNoteFxMode}
                noteSpread={noteSpread}
                setNoteSpread={setNoteSpreadState}
                noteMeshesEnabled={noteMeshes}
                setNoteMeshesEnabled={setNoteMeshes}
                xrHaptics={xrHaptics}
                setXrHaptics={setXrHaptics}
                noteSource={sceneNoteSource}
                setNoteSource={setNoteSource}
                meshUseMtl={meshUseMtl}
                setMeshUseMtl={setMeshUseMtl}
                meshAssign={meshAssign}
                setMeshAssign={setMeshAssign}
                meshChannelMap={meshChannelMap}
                setMeshChannelMap={setMeshChannelMap}
                noteDisplay={noteDisplay}
                setNoteDisplay={setNoteDisplay}
                meshLibrary={MESH_LIBRARY}
                prismColor={prismColor}
                prismSlice={prismSlice}
                prismPerChannel={prismPerChannel}
                prismShape={prismFlight.prismShape}
                prismFinish={prismFlight.prismFinish}
                prismPathSpread={prismFlight.prismPathSpread}
                prismTrailLength={prismFlight.prismTrailLength}
                prismMesh={prismFlight.prismMesh}
                prismChannels={prismFlight.prismChannels}
                prismEffects={prismFlight.prismEffects}
                prismCameraFollow={prismFlight.prismCameraFollow}
                prismCameraStyle={prismFlight.prismCameraStyle}
                prismCameraEnergy={prismFlight.prismCameraEnergy}
                prismAutoDirector={prismFlight.prismAutoDirector}
                prismAutoCast={prismFlight.prismAutoCast}
                prismCastStyle={prismFlight.prismCastStyle}
                webgpuLighting={webgpuLighting}
                webgpuLightingPreset={webgpuLightingPreset}
                webgpuMaterial={webgpuMaterial}
                webgpuGeometry={webgpuGeometry}
                showEnvironment={showEnvironment}
                showStarfield={showStarfield}
                lineWidth={lineWidth}
                postFX={postFX}
                bloomIntensity={bloomIntensity}
                show3D={show3D}
                setShow3D={setShow3D}
                showWireframe={showWireframe}
                setShowWireframe={setShowWireframe}
                showArtifacts={showArtifacts} 
                setShowArtifacts={setShowArtifacts}
                showMirrors={showMirrors}
                speed={speed}
                setSpeed={setSpeed}
                xrStore={xrStore}
                onNextFormula={handleNextFormula}
                onNextShader={handleNextShader}
                isPlaying={transportShowsPause}
                onTogglePlay={toggleTransport}
                onSelectFormula={handleSelectPreset}
                onSelectShader={handleSelectShader}
                audioSync={audioSync}
                setAudioSync={setAudioSync}
                autoCycleFormula={autoCycleFormula}
                setAutoCycleFormula={setAutoCycleFormula}
                autoCycleShader={autoCycleShader}
                setAutoCycleShader={setAutoCycleShader}
                speedQuant={speedQuant}
                setSpeedQuant={setSpeedQuant}
                formulaQuant={formulaQuant}
                setFormulaQuant={setFormulaQuant}
                shaderQuant={shaderQuant}
                setShaderQuant={setShaderQuant}
                formulaCycleSpeed={formulaCycleSpeed}
                setFormulaCycleSpeed={setFormulaCycleSpeed}
                shaderCycleSpeed={shaderCycleSpeed}
                setShaderCycleSpeed={setShaderCycleSpeed}
                showHudInfo={pageMode === 'silent'}
              />
            )}
            </ErrorBoundary>
            {acousticScene && !timelineRecording && (
              <div role="status" className="pointer-events-none absolute inset-0 flex items-center justify-center p-6 text-center text-sm text-slate-200">
                {timelineStatus || 'Select an audio file in the music folder.'}
              </div>
            )}
            {flightActive && timelineRecording && !flightScore?.notes.length && (
              <div data-spatial-menu="Flight preparation" className="pointer-events-none absolute inset-0 grid place-items-center p-5 text-center text-sm text-slate-200">
                <span data-spatial-status role={measuredFlight?.error ? 'alert' : 'status'}>{measuredFlight?.error
                  ? 'Could not prepare flight events. ' + measuredFlight.error : flightScore
                    ? 'No flight events were found in this recording.' : 'Preparing flight events…'}</span>
              </div>
            )}
            {flightActive && flightScore && timelineAtStart && !timelinePlaying && openingCue > 0 && (
              <div data-spatial-menu="Flight preview" className="absolute top-3 left-3 flex items-center gap-3 rounded-md border border-white/15 bg-slate-950/85 px-3 py-2 text-xs text-slate-200">
                <span data-spatial-status>Opening preview · {openingCue.toFixed(1)}s</span>
                <button className="font-semibold text-cyan-200" onClick={toggleTransport}>Play from start</button>
              </div>
            )}
            {autoplayMuted && (
              <button
                onClick={unmuteAutoplay}
                aria-label="Unmute: the piece started muted because the browser needs a tap before it plays sound"
                className="absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full border border-fuchsia-400/40 bg-black/70 px-4 py-1.5 text-[10px] font-mono uppercase tracking-widest text-fuchsia-200 backdrop-blur hover:bg-black/85"
              >
                🔇 Playing muted · tap anywhere for sound
              </button>
            )}
            {pageMode !== 'letters' && useScoreScene && (noteSource === 'mesh' || noteSource === 'glb') && <div data-spatial-menu="Model status"><PlaybackStatus midi={visualScore} getMusicTime={getMusicTime}/></div>}
          </div>

          {/* Footer: one compact row so it survives short windows. A live
              MIDI session gets the music transport; otherwise the phase
              transport as before. */}
          <div data-spatial-menu="Transport" className="px-4 py-3 bg-[#0a0a0a]/80 border-t border-white/10 backdrop-blur-md shrink-0">
            {timelineActive && timelinePlayError && <div role="alert" className="text-xs text-amber-200">{timelinePlayError}</div>}
            {timelineActive && !timelineRecording ? (
              <span className="text-xs text-indigo-200/80">Choose a recording in Audio Sync to enable playback.</span>
            ) : midiTransportLive || timelineActive ? (
              <MusicTransport audioRef={timelineActive ? timelineMediaRef : midiAudioRef} onToggle={toggleTransport} playing={transportShowsPause} />
            ) : (
              <>
                <div className="flex justify-between text-[10px] font-mono text-white/40 mb-2 uppercase tracking-tighter">
                  <span>Temporal Phase (t)</span>
                  <span className="hidden md:inline text-white/25">Space ⏯ · ← → formula · ↑ ↓ shader · F fullscreen</span>
                  <TemporalReadout />
                </div>
                <div className="w-full h-8 flex items-center px-2 gap-4">
                  <button
                    onClick={toggleTransport}
                    className="px-3 py-1 bg-indigo-600/30 hover:bg-indigo-600/50 border border-indigo-500/50 rounded text-[9px] font-mono uppercase transition-colors shrink-0"
                  >
                    {transportShowsPause ? 'Pause' : 'Play'}
                  </button>
                  <TimeScrubber onScrub={() => setIsPlaying(false)} />
                </div>
              </>
            )}
          </div>
        </section>

        {/* Right: Controls & Editor */}
        <Controls
          mftView={acousticScene ? mftView : undefined}
          selectedFormula={selectedFormula}
          onUpdateFormula={handleUpdateFormula}
          selectedShader={selectedShader}
          onUpdateShader={handleUpdateShader}
          activeTab={activeTab}
          rendererMode={rendererMode}
          setRendererMode={(mode) => {
            if (mode === rendererMode) return;
            const session = xrStore.getState().session;
            if (session) void session.end().then(() => setRendererMode(mode)).catch(error => console.warn('Unable to exit XR for renderer change:', error));
            else setRendererMode(mode);
          }}
          webgpuLighting={webgpuLighting}
          setWebgpuLighting={setWebgpuLighting}
          webgpuLightingPreset={webgpuLightingPreset}
          setWebgpuLightingPreset={setWebgpuLightingPreset}
          webgpuGeometry={webgpuGeometry}
          setWebgpuGeometry={setWebgpuGeometry}
          webgpuMaterial={webgpuMaterial}
          setWebgpuMaterial={setWebgpuMaterial}
          autoCycleWebgpuLighting={autoCycleWebgpuLighting}
          setAutoCycleWebgpuLighting={setAutoCycleWebgpuLighting}
          autoCycleWebgpuGeometry={autoCycleWebgpuGeometry}
          setAutoCycleWebgpuGeometry={setAutoCycleWebgpuGeometry}
          autoCycleWebgpuMaterial={autoCycleWebgpuMaterial}
          setAutoCycleWebgpuMaterial={setAutoCycleWebgpuMaterial}
          webgpuLightingCycleSpeed={webgpuLightingCycleSpeed}
          setWebgpuLightingCycleSpeed={setWebgpuLightingCycleSpeed}
          webgpuGeometryCycleSpeed={webgpuGeometryCycleSpeed}
          setWebgpuGeometryCycleSpeed={setWebgpuGeometryCycleSpeed}
          webgpuMaterialCycleSpeed={webgpuMaterialCycleSpeed}
          setWebgpuMaterialCycleSpeed={setWebgpuMaterialCycleSpeed}
          show3D={show3D}
          setShow3D={setShow3D}
          showWireframe={showWireframe}
          setShowWireframe={setShowWireframe}
          showArtifacts={showArtifacts}
          setShowArtifacts={setShowArtifacts}
          showMirrors={showMirrors}
          setShowMirrors={setShowMirrors}
          speed={speed}
          setSpeed={setSpeed}
          autoCycleFormula={autoCycleFormula}
          setAutoCycleFormula={setAutoCycleFormula}
          autoCycleShader={autoCycleShader}
          setAutoCycleShader={setAutoCycleShader}
          formulaCycleSpeed={formulaCycleSpeed}
          setFormulaCycleSpeed={setFormulaCycleSpeed}
          shaderCycleSpeed={shaderCycleSpeed}
          setShaderCycleSpeed={setShaderCycleSpeed}
          audioSync={audioSync}
          setAudioSync={setAudioSync}
          audioSource={audioSource}
          setAudioSource={setAudioSource}
          midiName={useScoreScene && visualScore ? (() => {
            const channels = [...new Set(visualScore.notes.map((n) => n.channel))];
            const instruments = channels.slice(0, 4).map((ch) => gmInstrumentName(ch, visualScore.programs[ch]));
            const summary = channels.length > 1 ? ` · ${[...new Set(instruments)].join(' / ')}` : '';
            return `${visualScore.name} · ${visualScore.notes.length} notes · ${visualScore.bpm} BPM${summary}`;
          })() : null}
          noteMeshes={noteMeshes}
          setNoteMeshes={setNoteMeshes}
          noteFxAmount={noteFxAmount}
          setNoteFxAmount={setNoteFxAmount}
          noteFxMode={noteFxMode}
          setNoteFxMode={setNoteFxMode}
          noteSpread={noteSpread}
          setNoteSpread={setNoteSpreadState}
          noteLayoutControls={<NoteLayoutControls value={noteLayout} onChange={value => setNoteLayout(normalizeNoteLayout(value))} />}
          modelControls={<ModelChannelControls kind={modelKind} settings={modelSettings[modelKind]} channels={modelChannels} onChange={settings=>setModelSettings(prev=>({...prev,[modelKind]:settings}))} onImport={(kind,settings)=>{setModelSettings(prev=>({...prev,[kind]:settings}));setNoteSource(kind==='glb'?'glb':'mesh');}} />}
          modelBackgroundControls={<div className="space-y-2 text-xs text-white/70"><label>3D Background<select aria-label="3D Background" className="block w-full rounded bg-slate-800 p-2" value={modelBackground} onChange={e=>setModelBackground(e.target.value as BackgroundChoice)}>{(['cosmos','midnight','charcoal','slate','ivory','white','mirror','hdri'] as const).map(c=><option key={c} value={c}>{c==='hdri'?'HDRI panorama + lighting':c==='mirror'?'Mirror dome (live reflections)':c}</option>)}</select></label>{modelBackground==='hdri'&&<label className="block">Load equirectangular HDR / EXR<input aria-label="Load HDRI" type="file" accept=".hdr,.exr" onChange={e=>{const f=e.target.files?.[0];if(f){setBackgroundError('');setHdri({url:URL.createObjectURL(f),name:f.name});}e.target.value='';}}/>{hdri?.name}</label>}{backgroundError&&<p role="alert">{backgroundError}</p>}<p className="text-white/40">The mirror dome reflects the stage live. HDRIs provide panoramic backgrounds and material lighting. Gaussian splat scenes are planned for a later stage.</p></div>}
          noteSource={sceneNoteSource}
          setNoteSource={setNoteSource}
          meshUseMtl={meshUseMtl}
          setMeshUseMtl={setMeshUseMtl}
          meshAssign={meshAssign}
          setMeshAssign={setMeshAssign}
          meshChannelMap={meshChannelMap}
          setMeshChannelMap={setMeshChannelMap}
          noteDisplay={noteDisplay}
          setNoteDisplay={setNoteDisplay}
          meshLibrary={MESH_LIBRARY}
          prismColor={prismColor}
          setPrismColor={setPrismColor}
          prismShape={prismFlight.prismShape}
          prismSlice={prismSlice}
          setPrismSlice={setPrismSlice}
          prismPerChannel={prismPerChannel}
          setPrismPerChannel={setPrismPerChannel}
          prismFlightControls={<PrismFlightControls value={prismFlight} onChange={changePrismFlight} onLook={applyPrismLook} onShowcase={applyFlightShowcase} meshLibrary={MESH_LIBRARY} perChannel={prismPerChannel} channels={flightChannels} materialProfile={webgpuMaterial} score={flightScore} getMusicTime={flightActive ? getMeasuredFlightTime : getMusicTime} />}
          collapsed={controlsCollapsed}
          onCollapse={() => setControlsCollapsed(true)}
          pageMode={pageMode}
          alphabet={alphabet}
          setAlphabet={setAlphabet}
          midiLibrary={MIDI_LIBRARY.map(({ id, name }) => ({ id, name }))}
          onSelectLibrary={loadLibraryEntry}
          timelineControls={<TimelineControls enabled={timelineActive} visible={audioSync && audioSource !== 'mic'}
            status={timelineStatus} setStatus={setTimelineStatus}
            onAtStart={setTimelineAtStart}
            view={mftView} onView={setMftView} alignment={alignment} onAlignment={setAlignment} driver={folderDriver} onDriver={changeFolderDriver} onScore={setFolderScore} onRecording={setTimelineRecording}
            onSelect={() => setAudioSource('mft')} mediaRef={timelineMediaRef} onPlayback={playing => {
            setTimelinePlaying(playing);
            if (playing) setTimelinePlayError('');
            if (timelineActive) setIsPlaying(playing);
          }} />}
          audioFileError={audioFileError}
          onLoadMidiFile={(files) => { void loadMidiFiles(files); }}
          onLoadAudioFile={(file) => {
            replaceAudioSource(file);
          }}
          midiAudioRef={midiAudioRef}
          speedQuant={speedQuant}
          setSpeedQuant={setSpeedQuant}
          formulaQuant={formulaQuant}
          setFormulaQuant={setFormulaQuant}
          shaderQuant={shaderQuant}
          setShaderQuant={setShaderQuant}
          autoStyle={autoStyle}
          setAutoStyle={setAutoStyle}
          cycleFavoritesOnly={cycleFavoritesOnly}
          setCycleFavoritesOnly={setCycleFavoritesOnly}
          autoPilotShuffle={autoPilotShuffle}
          setAutoPilotShuffle={setAutoPilotShuffle}
          onMutateFormula={handleMutateFormula}
          showEnvironment={showEnvironment}
          setShowEnvironment={setShowEnvironment}
          showStarfield={showStarfield}
          setShowStarfield={setShowStarfield}
          lineWidth={lineWidth}
          setLineWidth={setLineWidth}
          postFX={postFX}
          setPostFX={setPostFX}
          bloomIntensity={bloomIntensity}
          setBloomIntensity={setBloomIntensity}
          xrStore={xrStore}
        />
      </main>

      {/* Footer Info */}
      <footer className="flex flex-wrap gap-2 justify-between text-[9px] text-white/20 font-mono uppercase tracking-[0.2em] border-t border-white/10 pt-4 shrink-0">
        <div>Engine: {activeRenderer === 'webgpu' ? `Three-r185 WebGPU-TSL / ${webgpuLighting.toFixed(2)}x light` : 'Three-r185 WebGL-Harmonics'}</div>
        <div className="hidden md:flex gap-8">
          <span>Phase t: [0, 4π]</span>
          <FooterVerts />
          <span>Mode: {sceneLabel}</span>
        </div>
        <FooterStats />
      </footer>

      {showWelcome && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/80 backdrop-blur-md" data-spatial-menu="Welcome" role="dialog" aria-label="Welcome">
          <div className="w-[min(92vw,560px)] rounded-2xl border border-fuchsia-400/25 bg-[#0b0e1a] p-8 text-center shadow-2xl shadow-fuchsia-950/30">
            <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-500 to-cyan-400">
              <svg viewBox="0 0 64 64" className="h-7 w-7"><path d="M8 32 C 14 12, 20 12, 26 32 S 38 52, 44 32 S 54 16, 58 24" fill="none" stroke="#fff" strokeWidth="5" strokeLinecap="round" /></svg>
            </div>
            <h1 className="text-lg font-bold tracking-[0.18em] text-white">
              HARMONIC.OS <span className="ml-1 font-mono text-[11px] font-normal tracking-widest text-indigo-300">{APP_VERSION}</span>
            </h1>
            <p className="mx-auto mt-3 max-w-md text-[13px] leading-relaxed text-white/60">
              A living mathematical instrument. Choose your room: in the{' '}
              <span className="text-fuchsia-300">music visualizer</span>, real scores take the stage — every
              note becomes its own floating form. The <span className="text-indigo-300">silent studio</span>{' '}
              is for sculpting formulas, shaders and materials at your own pace.
            </p>
            <div className="mt-6 flex flex-col gap-2.5 sm:flex-row sm:justify-center">
              <button
                onClick={startAudioMode}
                className="rounded-xl border border-fuchsia-400/40 bg-gradient-to-r from-fuchsia-600/80 to-indigo-600/80 px-6 py-3 text-[12px] font-bold uppercase tracking-[0.18em] text-white transition-all hover:from-fuchsia-500/90 hover:to-indigo-500/90 active:scale-[0.98]"
              >
                ♪ Music visualizer
              </button>
              <button
                onClick={skipDemo}
                className="rounded-xl border border-white/15 bg-white/5 px-6 py-3 text-[12px] font-bold uppercase tracking-[0.18em] text-white/55 transition-colors hover:bg-white/10 hover:text-white/80"
              >
                ✦ Silent studio
              </button>
            </div>
            <p className="mt-4 text-[10px] font-mono text-white/30">
              Works in the browser, on Apple Vision Pro, and Meta Quest (WebXR) · press ? for help
            </p>
          </div>
        </div>
      )}

      {showHelp && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm"
          onClick={() => setShowHelp(false)}
          role="dialog"
          data-spatial-menu="Help"
          aria-label="Help and shortcuts"
        >
          <div
            className="w-[min(92vw,640px)] max-h-[84vh] overflow-y-auto custom-scrollbar rounded-2xl border border-indigo-400/25 bg-[#0b0e17] p-6 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold uppercase tracking-[0.2em] text-indigo-300">Help & Shortcuts</h2>
              <button onClick={() => setShowHelp(false)} className="text-white/40 hover:text-white text-xs font-mono">ESC ✕</button>
            </div>

            <div data-spatial-status className="mt-4 grid gap-5 sm:grid-cols-2 text-[11px] leading-5 text-white/70">
              <div>
                <div className="mb-1.5 font-bold uppercase tracking-widest text-[9px] text-white/40">Keyboard</div>
                <div><span className="text-indigo-300 font-mono">Space</span> — play / pause</div>
                <div><span className="text-indigo-300 font-mono">← →</span> — previous / next formula (previous / next letter on the Letters page)</div>
                <div><span className="text-indigo-300 font-mono">↑ ↓</span> — previous / next shader</div>
                <div><span className="text-indigo-300 font-mono">F</span> — fullscreen</div>
                <div><span className="text-indigo-300 font-mono">?</span> — this overlay</div>
                <div className="mt-2 text-white/45">Double-click the 3D view to reset the camera.</div>
              </div>
              <div>
                <div className="mb-1.5 font-bold uppercase tracking-widest text-[9px] text-white/40">Formula variables</div>
                <div><span className="text-indigo-300 font-mono">p</span> — curve parameter (0 … 8π)</div>
                <div><span className="text-indigo-300 font-mono">q</span> — second parameter on surfaces</div>
                <div><span className="text-indigo-300 font-mono">t</span> — time phase (0 … 4π)</div>
                <div><span className="text-indigo-300 font-mono">s</span> — XR hand-height scalar</div>
                <div className="mt-2 text-white/45">Shaders may declare <span className="font-mono">uBass / uMid / uTreble</span> for live band energies.</div>
              </div>
              <div>
                <div className="mb-1.5 font-bold uppercase tracking-widest text-[9px] text-white/40">Vision Pro (gaze + pinch)</div>
                <div>One pinch on the shape drags it.</div>
                <div>Two-hand pinch: spread to scale, orbit to turn.</div>
                <div>Pinch buttons on the floating console to control playback; drag its handle to move it.</div>
              </div>
              <div>
                <div className="mb-1.5 font-bold uppercase tracking-widest text-[9px] text-white/40">Quest (controllers)</div>
                <div>Left stick moves you; trigger-drag moves the shape.</div>
                <div>Two triggers scale &amp; turn it. Squeeze resets the view.</div>
                <div>With Beat Sync on, controllers pulse on the beat.</div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
