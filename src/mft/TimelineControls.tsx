import { useEffect, useState, type RefObject } from 'react';
import { setAudioBands, clearAudioBands } from '../lib/clock';
import { parseMidi, type ParsedMidi } from '../lib/midi';
import type { MusicFolder } from './folder';
import type { Alignment, openTimeline } from './recording';

type Timeline = Awaited<ReturnType<typeof openTimeline>>;
export type Driver = 'midi' | 'mft' | 'both';
export type FolderScore = ParsedMidi & { name: string };
const local = ['localhost','127.0.0.1','[::1]'].includes(location.hostname);
const field = 'block w-full min-w-0 rounded border border-indigo-400/30 bg-slate-900 p-2';
export function TimelineControls({ enabled, visible, mediaRef, driver, onDriver, onScore, onSelect, onPlayback }: {
  enabled: boolean; visible: boolean;
  mediaRef: RefObject<HTMLAudioElement>;
  driver: Driver; onDriver: (driver: Driver) => void;
  onScore: (score: FolderScore | null) => void;
  onSelect: () => void;
  onPlayback: (playing: boolean) => void;
}) {
  const [folder, setFolder] = useState<MusicFolder>();
  const [name, setName] = useState('');
  const [scoreName, setScoreName] = useState('');
  const [scoreReady, setScoreReady] = useState(false);
  const [scoreError, setScoreError] = useState('');
  const [timeline, setTimeline] = useState<Timeline>();
  const [alignment, setAlignment] = useState<Alignment>('causal');
  const [status, setStatus] = useState('');
  const [measurement, setMeasurement] = useState('');
  const [choosing, setChoosing] = useState(false);
  const [retry, setRetry] = useState(0);
  const [failed, setFailed] = useState(false);
  const choose = (selection: MusicFolder) => {
    setFolder(selection);
    setName('');
    setScoreName('');
    onDriver('mft');
    setFailed(false);
    setStatus(selection.tracks.length ? '' : 'No supported audio files in this folder.');
  };
  useEffect(() => {
    if (!name || !folder) return;
    let active = true;
    const media = mediaRef.current;
    let url: string;
    setFailed(false);
    setStatus('Checking or building the MFT package for ' + name + '…');
    void folder.prepare(name).then(result => {
      if (!active) return;
      url = URL.createObjectURL(result.playbackFile);
      media.src = url;
      setTimeline(result);
      setStatus('MFT ready · ' + result.source.sample_rate_hz + ' Hz · ' + (result.source.channels === 2 ? 'stereo' : 'mono'));
    }).catch(error => { if (active) { setStatus(error.message); setFailed(true); } });
    return () => {
      active = false;
      setTimeline(undefined);
      setMeasurement('');
      media.pause();
      media.removeAttribute('src');
      media.load();
      if (url) URL.revokeObjectURL(url);
    };
  }, [name, folder, mediaRef, retry]);
  useEffect(() => {
    let active = true;
    setScoreReady(false);
    onScore(null);
    setScoreError('');
    if (folder && scoreName) void folder.score(scoreName).then(bytes => {
      if (!active) return;
      onScore({...parseMidi(bytes), name:scoreName});
      setScoreReady(true);
    }).catch(error => { if (active) setScoreError(error.message); });
    return () => { active = false; };
  }, [folder, name, scoreName, onScore]);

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
      if (driver !== 'midi') setAudioBands(levels[0], levels[1], levels[2]);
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
      if (driver !== 'midi') clearAudioBands();
    };
  }, [timeline, alignment, mediaRef, enabled, driver]);

  return <div hidden={!visible} className="min-w-0 space-y-2 text-xs text-indigo-100" data-spatial-section="Music folder">
    {local ? <button className={field} disabled={choosing} data-spatial-browser onClick={async () => {
      setChoosing(true);
      try {
        const selection = await (await import('./folder')).chooseLocalFolder();
        if (selection) choose(selection);
      } catch (error) { setStatus(String(error.message)); }
      finally { setChoosing(false); }
    }}>{choosing ? 'Choosing folder…' : 'Choose music folder…'}</button> :
      <label className={field}>Choose music folder…
        <input className="hidden" type="file" multiple {...{webkitdirectory:''}} onChange={async e => {
          const files = Array.from(e.target.files ?? []); e.target.value = '';
          if (files.length) choose((await import('./folder')).browserFolder(files));
        }} />
      </label>}
    {folder && <label className="block">Audio in {folder.name}
      <select className={field} value={name} aria-label="Audio file" onChange={e => {
        const selected = e.target.value;
        onSelect();
        onDriver('mft');
        setName(selected);
        const stem = selected.replace(/\.[^.]+$/,'').toLowerCase();
        setScoreName(folder.scores.find(s=>s.replace(/\.midi?$/i,'').toLowerCase() === stem) ?? '');
      }}>
        <option value="" disabled>Select an audio file…</option>
        {folder.tracks.map(track=><option key={track}>{track}</option>)}
      </select>
    </label>}
    {name && timeline && !enabled && <button className={field} onClick={onSelect}>Use {name}</button>}
    {name && timeline && enabled && <>
      {folder.scores.length > 0 && <label className="block">Companion MIDI
        <select className={field} aria-label="Companion MIDI" value={scoreName} onChange={e=>{
          onDriver('mft'); setScoreName(e.target.value);
        }}>
          <option value="">None</option>{folder.scores.map(score=><option key={score}>{score}</option>)}
        </select>
      </label>}
      <label className="block">Visual driver
        <select className={field} aria-label="Visual driver" value={driver} onChange={e=>onDriver(e.target.value as Driver)}>
          <option value="mft">MFT · measured audio</option>
          <option value="midi" disabled={!scoreReady}>MIDI · notes and beats</option>
          <option value="both" disabled={!scoreReady}>Both · MFT bands + MIDI notes</option>
        </select>
      </label>
      {scoreError && <div role="alert">{scoreError}</div>}
    </>}
    {timeline && enabled && <select aria-label="Timeline alignment" className="w-full bg-slate-900" value={alignment}
      onChange={e => setAlignment(e.target.value as Alignment)}>
      <option value="causal">Strict causal</option><option value="visual">Perceptual center</option>
    </select>}
    <div role="status" className="break-words">{status}</div>
    {failed && <button type="button" className={field} onClick={()=>setRetry(n=>n+1)}>Retry package check</button>}
    <div data-spatial-status>{measurement}</div>
    <audio hidden={!enabled || !timeline} controls ref={mediaRef} aria-label="Timeline audio" className="w-full min-w-0"
      onError={() => { if (mediaRef.current?.hasAttribute('src')) setStatus('This browser could not play the verified WAV.'); }}
      onPlay={() => onPlayback(true)} onPause={() => onPlayback(false)} />
  </div>;
}
