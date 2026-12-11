import { SKIES, type Sky } from '../lib/skies';
export default function SceneBackdropControls({ sky, onSkyChange, showEnvironment, onEnvironmentChange, showStarfield, onStarfieldChange }: {
  sky?: Sky; onSkyChange?: (value: Sky) => void;
  showEnvironment: boolean; onEnvironmentChange: (value: boolean) => void;
  showStarfield: boolean; onStarfieldChange: (value: boolean) => void;
}) {
  return <div data-spatial-section="Backdrop" className="space-y-4">
    {onSkyChange && <label className="block text-xs text-white/80">Sky
      <select aria-label="Sky" className="mt-2 w-full rounded-lg border border-white/15 bg-slate-950 p-2"
        value={sky} disabled={!showEnvironment} onChange={event => onSkyChange(event.target.value as Sky)}>
        {SKIES.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
      </select>
    </label>}
    {([
      ['Cosmos backdrop', 'Show the sky in 3D', showEnvironment, onEnvironmentChange],
      ['Starfield', 'Keep stars across scene changes', showStarfield, onStarfieldChange],
    ] as const).map(([label, hint, active, change]) => <div key={label} className="flex items-center justify-between gap-3 group">
      <div>
        <div className="text-xs font-semibold text-white/80 group-hover:text-white">{label}</div>
        <div className="text-[9px] text-white/30 font-mono">{hint}</div>
      </div>
      <button type="button" aria-label={label} aria-pressed={active} onClick={() => change(!active)}
        className={`flex h-5 w-10 shrink-0 items-center rounded-full px-1 transition-colors ${active ? 'bg-indigo-600' : 'bg-white/10'}`}>
        <div className={`h-3 w-3 rounded-full bg-white shadow-sm transition-transform ${active ? 'translate-x-5' : 'translate-x-0'}`} />
      </button>
    </div>)}
  </div>;
}
