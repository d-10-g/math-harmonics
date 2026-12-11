import { Check, Shuffle } from 'lucide-react';
import SceneArt from './SceneArt';
import {
  DEFAULT_FLIGHT_EFFECTS, FLIGHT_MOTIONS, FLIGHT_SHOWCASES, normalizeFlightEffects,
  type FlightEffectsSettings, type FlightMotion, type FlightShowcase,
} from '../lib/flightEffects';

type NumericEffect = Exclude<keyof FlightEffectsSettings, 'motion'>;
const DIALS: ReadonlyArray<{ id: NumericEffect; label: string; hint: string; max: number; step: number }> = [
  { id: 'weave', label: 'Harmonic weave', hint: 'Twelve pitch classes lift the silk. Stereo width and tone shape each fold.', max: 2, step: 0.05 },
  { id: 'bursts', label: 'Starbursts', hint: 'Particles bloom from note attacks.', max: 2, step: 0.05 },
  { id: 'shockwaves', label: 'Shockwave rings', hint: 'Expanding halos mark each new note.', max: 2, step: 0.05 },
  { id: 'lasers', label: 'Laser filaments', hint: 'Light beams link notes within a channel.', max: 2, step: 0.05 },
  { id: 'tracers', label: 'Ribbon tracers', hint: 'Flowing traces follow the score through space.', max: 2, step: 0.05 },
  { id: 'auroras', label: 'Aurora silk', hint: 'Rippling veils of colored light bloom from the notes.', max: 2, step: 0.05 },
  { id: 'constellations', label: 'Chord constellations', hint: 'Nearby notes from different channels weave luminous webs.', max: 2, step: 0.05 },
  { id: 'gyroscopes', label: 'Orbital gyroscopes', hint: 'Nested hoops rotate around each note like celestial instruments.', max: 2, step: 0.05 },
  { id: 'lightning', label: 'Plasma lightning', hint: 'Branching electric discharges leap between notes in each channel.', max: 2, step: 0.05 },
  { id: 'petals', label: 'Prismatic flowers', hint: 'Folded spectral petals unfurl at note attacks.', max: 2, step: 0.05 },
  { id: 'bubbles', label: 'Thin-film bubbles', hint: 'Translucent shells shimmer with shifting soap-film colors.', max: 2, step: 0.05 },
  { id: 'ribbons', label: 'Möbius silk', hint: 'Half-twisted spectral ribbons curl around the notes.', max: 2, step: 0.05 },
  { id: 'crystals', label: 'Holographic geodes', hint: 'Branching faceted crystals grow with colored scan highlights.', max: 2, step: 0.05 },
  { id: 'vortexes', label: 'Accretion vortices', hint: 'Warped luminous disks spiral around dark centers.', max: 2, step: 0.05 },
  { id: 'morph', label: 'Liquid morph', hint: 'Bend static forms and soften rigged models with squash and stretch.', max: 1, step: 0.01 },
];
export default function FlightEffectsControls({ value, onChange, onShowcase, selected }: {
  selected?: FlightShowcase;
  value: FlightEffectsSettings;
  onChange: (value: FlightEffectsSettings) => void;
  onShowcase?: (id: FlightShowcase) => void;
}) {
  const effects = normalizeFlightEffects(value);
  const patch = (change: Partial<FlightEffectsSettings>) => onChange(normalizeFlightEffects({ ...effects, ...change }));
  const choose = (id: FlightShowcase) => onShowcase ? onShowcase(id)
    : onChange({ ...FLIGHT_SHOWCASES.find(entry => entry.id === id)!.effects });
  const shuffle = () => {
    const pool = FLIGHT_SHOWCASES.filter(scene => scene.id !== selected);
    choose(pool[Math.floor(Math.random() * pool.length)].id);
  };
  return <>
    <div data-studio="scenes" data-spatial-section="Scenes">
      <div className="gallery-heading">
        <h2>Scene gallery <small>{FLIGHT_SHOWCASES.length}</small></h2>
        <button type="button" aria-label="Shuffle scene" title="Choose a different scene" onClick={shuffle}>
          <Shuffle size={14} /> Shuffle
        </button>
      </div>
      <div className="scene-grid">
        {FLIGHT_SHOWCASES.map(scene => <button key={scene.id} type="button" aria-label={scene.label}
          aria-pressed={selected === scene.id} title={scene.description} onClick={() => choose(scene.id)}>
          <SceneArt id={scene.id} />
          <span>{scene.label}</span>
          {selected === scene.id && <i><Check size={12} strokeWidth={3} /></i>}
        </button>)}
      </div>
    </div>
    <div data-studio="motion" data-spatial-section="Flight FX" className="space-y-4">
      <div className="flex items-center justify-between">
        <h2>Motion &amp; effects</h2>
        <button type="button" onClick={() => onChange({ ...DEFAULT_FLIGHT_EFFECTS })}
          className="rounded-lg border border-white/15 px-2 py-1.5 text-xs text-white/80 hover:text-white">Clear flight FX</button>
      </div>
      <label className="block text-[10px] text-white/70">Motion field
        <select aria-label="Flight motion" value={effects.motion}
          onChange={event => patch({ motion: event.target.value as FlightMotion })}
          className="mt-1 block w-full rounded-md border border-white/15 bg-slate-950 p-2 text-[11px] text-sky-100">
          {FLIGHT_MOTIONS.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </select>
      </label>
      <label className="block text-[10px] text-white/70">
        <span className="flex items-center justify-between gap-2"><span>Motion strength</span><span className="font-mono text-sky-200">{Math.round(effects.motionAmount * 100)}%</span></span>
        <input aria-label="Flight motion amount" type="range" min={0} max={2} step={0.05}
          disabled={effects.motion === 'none'} value={effects.motionAmount}
          onChange={event => patch({ motionAmount: Number(event.target.value) })}
          className="mt-2 w-full accent-sky-300 disabled:opacity-35" />
        <span className="text-white/40">{effects.motion === 'none' ? 'Choose a motion field to move the note sculptures.' : 'Spread and amplify the movement around each flight path.'}</span>
      </label>
      {DIALS.map(dial => <label key={dial.id} className="block text-[10px] text-white/70">
        <span className="flex items-center justify-between gap-2"><span>{dial.label}</span><span className="font-mono text-sky-200">{Math.round(effects[dial.id] * 100)}%</span></span>
        <input aria-label={`Flight ${dial.id}`} type="range" min={0} max={dial.max} step={dial.step}
          value={effects[dial.id]} onChange={event => patch({ [dial.id]: Number(event.target.value) })}
          className="mt-2 w-full accent-sky-300" />
        <span className="text-white/40">{dial.hint}</span>
      </label>)}
    </div>
  </>;
}
