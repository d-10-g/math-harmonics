import { AudioLines, Boxes, CodeXml, GalleryHorizontalEnd, Glasses, Orbit, Settings2, Type } from 'lucide-react';

const tools = {
  scenes: [GalleryHorizontalEnd, 'Scenes'],
  motion: [Orbit, 'Motion'],
  cast: [Boxes, 'Cast'],
  music: [AudioLines, 'Music'],
  output: [Settings2, 'Stage'],
  editor: [CodeXml, 'Editor'],
  letters: [Type, 'Letters'],
  xr: [Glasses, 'VR'],
} as const;
export type StudioTab = keyof typeof tools;

export function studioTabs(mode: 'audio' | 'silent' | 'letters', flight: boolean): StudioTab[] {
  if (mode === 'letters') return ['letters', 'xr'];
  if (mode === 'silent') return ['editor', 'output', 'xr'];
  return flight ? ['scenes', 'motion', 'cast', 'music', 'output', 'xr'] : ['music', 'output', 'xr'];
}

export default function StudioNav({ tabs, active, select }: {
  tabs: StudioTab[]; active: StudioTab; select: (tab: StudioTab) => void;
}) {
  return <nav data-spatial-skip className="studio-nav" aria-label="Studio controls">
    {tabs.map(key => {
      const [Icon, title] = tools[key];
      return <button type="button" key={key} aria-pressed={active === key} onClick={() => select(key)}>
        <Icon size={17}/>{title}
      </button>;
    })}
  </nav>;
}
