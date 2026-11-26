import { useEffect, useState, type RefObject } from 'react';
import { setAudioBands, clearAudioBands } from '../lib/clock';
import type { Alignment, openTimeline } from './recording';

type Timeline = Awaited<ReturnType<typeof openTimeline>>;
export function TimelineControls({ enabled, mediaRef, onPlayback }: {
  enabled: boolean;
  mediaRef: RefObject<HTMLAudioElement>;
  onPlayback: (playing: boolean) => void;
}) {
  const [folder, setFolder] = useState<File[]>([]);
  const [original, setOriginal] = useState<File>();
  const [timeline, setTimeline] = useState<Timeline>();
  const [alignment, setAlignment] = useState<Alignment>('causal');
  const [status, setStatus] = useState('');
  const [measurement, setMeasurement] = useState('');
  useEffect(() => {
    const media = mediaRef.current;
    let active = true;
    let url: string;
    setTimeline(undefined);
    setMeasurement('');
    if (folder.length) {
      setStatus('Verifying timeline and audio…');
      void import('./recording').then(module => module.openTimeline(folder, original)).then(result => {
        if (!active) return;
        url = URL.createObjectURL(result.playbackFile);
        media.src = url;
        setTimeline(result);
        setStatus(folder[0].webkitRelativePath.split('/')[0] + ' · ' + result.source.sample_rate_hz + ' Hz · ' +
          (result.source.channels === 2 ? 'stereo' : 'mono'));
      }).catch(error => { if (active) setStatus(String(error.message ?? error)); });
    }
    return () => {
      active = false;
      media.pause();
      media.removeAttribute('src');
      media.load();
      if (url) URL.revokeObjectURL(url);
    };
  }, [folder, original, mediaRef]);

  useEffect(() => {
    if (!enabled) {
      mediaRef.current?.pause();
      return;
    }
    if (!timeline) return;
    const media = mediaRef.current;
    let lastTime = -1;
    const sample = () => {
      if (media.currentTime === lastTime) return;
      lastTime = media.currentTime;
      const { levels, centroid, width, shift, event } = timeline.sample(lastTime, alignment);
      setAudioBands(levels[0], levels[1], levels[2]);
      setMeasurement([centroid == null ? '' : Math.round(centroid) + ' Hz centroid',
        width == null ? '' : Math.round(width * 100) + '% low-band stereo width',
        shift == null ? '' : shift + ' st harmonic shift', event?.replaceAll('_', ' ')].filter(Boolean).join(' · '));
    };
    sample();
    const timer = window.setInterval(sample, 33);
    media.addEventListener('seeked', sample);
    return () => {
      clearInterval(timer);
      media.removeEventListener('seeked', sample);
      clearAudioBands();
    };
  }, [timeline, alignment, mediaRef, enabled]);

  return <div hidden={!enabled} className="space-y-2 text-xs text-indigo-100" data-spatial-section="MFT timeline">
    <label className="block cursor-pointer">Choose .mft folder
      <input className="block w-full" type="file" multiple {...{ webkitdirectory: '' }}
        aria-label="Choose .mft folder" onChange={e => {
          const files = Array.from(e.target.files ?? []);
          if (files.length) setFolder(files);
          e.target.value = '';
        }} />
    </label>
    <label className="block">Original audio (required for WAV timelines)
      <input className="block w-full" type="file" accept=".wav,.mp3,.m4a,.aif,.aiff,.aifc"
        aria-label="Choose original audio" onChange={e => {
          if (e.target.files?.[0]) setOriginal(e.target.files[0]);
          e.target.value = '';
        }} />
    </label>
    {original && <button type="button" onClick={() => setOriginal(undefined)}>Clear original · {original.name}</button>}
    <select aria-label="Timeline alignment" className="w-full bg-slate-900" value={alignment}
      onChange={e => setAlignment(e.target.value as Alignment)}>
      <option value="causal">Strict causal</option><option value="visual">Perceptual center</option>
    </select>
    <div role="status">{status}</div>
    <div data-spatial-status>{measurement}</div>
    <audio controls ref={mediaRef} aria-label="Timeline audio" className="w-full"
      onError={() => { if (mediaRef.current?.hasAttribute('src')) setStatus('This browser could not play the verified WAV.'); }}
      onPlay={() => onPlayback(true)} onPause={() => onPlayback(false)} />
  </div>;
}
