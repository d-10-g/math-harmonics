import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { setAudioBands, clearAudioBands } from '../lib/clock';
import { parseMidi, type ParsedMidi } from '../lib/midi';
import { audioSelection, browserFolder, chooseMusicFolder, supportsDirectoryPicker, type MusicFolder } from './folder';
import type { Alignment, MftVisualTimeline } from './visualSignals';
import { exampleFolder, exampleScore, exampleTrack } from './example';
import { MFT_VIEWS, type MftView } from './views';

import { audioTypes } from './browserBuild';
import { defaults, mapTimeline, trackLabel, type Mapping, type ResponseMode, type Target } from './performance';
import { PerformanceRoll } from './PerformanceRoll';

type Timeline = Awaited<ReturnType<MusicFolder['prepare']>>;
export type Driver = 'midi' | 'mft' | 'both';
export type StageRecording = { name: string; timeline: MftVisualTimeline };
export type FolderScore = ParsedMidi & { name: string };
const field = 'block w-full min-w-0 rounded border border-indigo-400/30 bg-slate-900 p-2';
function PackageDownload({ download }: { download: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return <>
    <button type="button" data-spatial-browser className={field} disabled={busy} onClick={async () => {
      setBusy(true);
      setError('');
      try {
        await download();
      } catch (error) {
        setError(error instanceof Error ? error.message : String(error));
      } finally {
        setBusy(false);
      }
    }}>{busy ? 'Preparing ZIP…' : 'Download .mft.zip'}</button>
    {error && <div role="alert">{error}</div>}
  </>;
}

export function TimelineControls({ enabled, visible, mediaRef, driver, onDriver, onScore, onSelect, onRecording, onPlayback, onAtStart, alignment, onAlignment, view, onView, status, setStatus }: {
  enabled: boolean; visible: boolean;
  mediaRef: RefObject<HTMLAudioElement>;
  driver: Driver; onDriver: (driver: Driver) => void;
  onScore: (score: FolderScore | null) => void;
  onSelect: () => void;
  view: MftView;
  onView: (view: MftView) => void;
  status: string;
  setStatus: (message: string) => void;
  alignment: Alignment;
  onAlignment: (alignment: Alignment) => void;
  onRecording: (recording: StageRecording | null) => void;
  onPlayback: (playing: boolean) => void;
  onAtStart: (atStart: boolean) => void;
}) {
  const [folder, setFolder] = useState<MusicFolder>();
  const [name, setName] = useState('');
  const [scoreName, setScoreName] = useState('');
  const [scoreReady, setScoreReady] = useState(false);
  const [scoreError, setScoreError] = useState('');
  const [timeline, setTimeline] = useState<Timeline>();
  const [mapping, setMapping] = useState<Mapping>(defaults);
  const mapped = useMemo(() => timeline && mapTimeline(timeline, mapping), [timeline, mapping]);
  useEffect(() => {
    onRecording(mapped ? {name, timeline:mapped} : null);
  }, [name, mapped, onRecording]);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [measurement, setMeasurement] = useState('');
  const [choosing, setChoosing] = useState(false);
  const [pickerError, setPickerError] = useState('');
  const pickerAttempt = useRef(0);
  const hasDirectoryPicker = supportsDirectoryPicker();
  const [retry, setRetry] = useState(0);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (enabled && !folder) {
      setFolder(exampleFolder);
      setName(exampleTrack);
      setScoreName(exampleScore);
    }
  }, [enabled, folder]);
  const choose = (selection: MusicFolder) => {
    setPickerError('');
    setFolder(selection);
    setName('');
    setScoreName('');
    onDriver('mft');
    setFailed(false);
    setStatus(selection.tracks.length ? '' : 'No WAV, MP3, M4A or AIFF files at the top level. Choose the folder containing your recordings.');
  };
  useEffect(() => {
    setMapping(defaults);
    if (!name || !folder) return;
    const request = new AbortController();
    const media = mediaRef.current;
    let url: string | undefined;
    setFailed(false);
    setElapsedSeconds(0);
    const started = performance.now();
    const timer = window.setInterval(() => setElapsedSeconds(Math.floor((performance.now() - started) / 1000)), 1000);
    const report = (message: string) => {
      if (!request.signal.aborted) setStatus(message);
    };
    report('Checking the timeline for ' + name + '…');
    void folder.prepare(name, report, request.signal).then(result => {
      if (request.signal.aborted) return;
      url = URL.createObjectURL(result.playbackFile);
      media.src = url;
      if (folder === exampleFolder) media.currentTime = 12;
      setTimeline(result);
      const channels = result.source.channels === 2 ? 'stereo' : 'mono';
      report((folder.single ? name + ' · ' : '') + result.packageStatus + ' · ' + result.source.sample_rate_hz + ' Hz · ' + channels);
    }).catch(error => {
      if (!request.signal.aborted) {
        report(error instanceof Error ? error.message : String(error));
        setFailed(true);
      }
    }).finally(() => window.clearInterval(timer));
    return () => {
      window.clearInterval(timer);
      request.abort();
      media.pause();
      media.removeAttribute('src');
      media.load();
      if (url) URL.revokeObjectURL(url);
      setTimeline(undefined);
      setMeasurement('');
    };
  }, [name, folder, mediaRef, retry, onRecording, setStatus]);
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
      setMeasurement([timeline.bank.description(lastTime, alignment, mapping.feature), centroid == null ? '' : Math.round(centroid) + ' Hz centroid',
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
  }, [timeline, mapping.feature, alignment, mediaRef, enabled, driver]);

  return <div hidden={!visible} className="min-w-0 space-y-2 text-xs text-indigo-100" data-spatial-section="Music folder">
    <label className="relative flex cursor-pointer items-center justify-center rounded-lg border border-cyan-200/40 bg-cyan-300/15 px-3 py-3 font-semibold text-cyan-100 hover:bg-cyan-300/25 focus-within:ring-2">
      Open audio · Analyze with MFT
      <input type="file" accept={audioTypes} aria-label="Open audio and analyze with MFT"
        className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
        onChange={e => {
          const file = e.currentTarget.files?.[0];
          e.currentTarget.value = '';
          if (!file) return;
          ++pickerAttempt.current;
          setChoosing(false);
          choose(audioSelection(file));
          setName(file.name);
          onSelect();
        }} />
    </label>
    <p className="text-[11px] text-indigo-200/80">MFT Kit 1.5.0 · On-device analysis. Choose a WAV, MP3 or M4A. Reopen a saved .mft.zip here to skip analysis.</p>
    {hasDirectoryPicker &&
      <button type="button" data-spatial-browser className={field + ' cursor-pointer hover:bg-indigo-900'}
        disabled={choosing} onClick={async () => {
          const attempt = ++pickerAttempt.current;
          setChoosing(true);
          setPickerError('');
          try {
            const selection = await chooseMusicFolder();
            if (attempt === pickerAttempt.current && selection) choose(selection);
          } catch (error) {
            if (attempt === pickerAttempt.current && error?.name !== 'AbortError') {
              setPickerError('Folder access failed. Try “Browse with file chooser” below. ' +
                (error instanceof Error ? error.message : String(error)));
            }
          } finally {
            if (attempt === pickerAttempt.current) setChoosing(false);
          }
        }}>
        {choosing ? 'Choosing folder…' : 'Choose music folder…'}
      </button>}
    <label className={'relative block cursor-pointer rounded-md px-2 py-2 text-center focus-within:ring-2 focus-within:ring-indigo-400 ' +
      (hasDirectoryPicker ? 'text-indigo-200 underline' : 'border border-indigo-400/30 bg-slate-900')}>
      {hasDirectoryPicker ? 'Browse with file chooser' : 'Choose music folder…'}
      <input type="file" multiple {...{ webkitdirectory: '' }} aria-label={hasDirectoryPicker ? 'Browse with file chooser' : 'Choose music folder'}
        className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
        onChange={e => {
          const files = Array.from(e.currentTarget.files ?? []);
          e.currentTarget.value = '';
          if (!files.length) return;
          pickerAttempt.current++;
          setChoosing(false);
          try {
            choose(browserFolder(files));
          } catch (error) {
            setPickerError(error instanceof Error ? error.message : String(error));
          }
        }} />
    </label>
    {pickerError && <div role="alert" className="break-words text-amber-200">{pickerError}</div>}
    {folder && !folder.single && folder !== exampleFolder && <label className="block">Audio in {folder.name}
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
    {!name && enabled && <button className={field} onClick={() => {
      setFolder(exampleFolder); setName(exampleTrack); setScoreName(exampleScore);
    }}>Load The Rite of Spring example</button>}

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
          <option value="both" disabled={!scoreReady}>{view === 'flight' ? 'Both · measured accents + MIDI notes' : 'Both · acoustic scene + score'}</option>
        </select>
      </label>
      {driver !== 'midi' && <label className="block">MFT view
        <select className={field} aria-label="MFT view" value={view} onChange={e=>onView(e.target.value as typeof view)}>
          {MFT_VIEWS.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </select>
        <span className="mt-1 block text-[11px] leading-relaxed text-indigo-100/70">
          {view === 'fan' && 'Twelve blades show pitch-class energy. The three ribbons trace bass, midrange and treble.'}
          {view === 'landscape' && 'Height shows pitch-class strength. At the start, preview the opening passage. Press Play to follow its history.'}
          {view === 'flight' && 'Choose Scenes, Motion or Cast to shape the flight. Harmonic weave follows all twelve pitch classes and the recording’s stereo image.'}
          {driver === 'both' && (view === 'flight' ? ' MIDI notes join the same flight and appear in the score strip.' : ' The foreground strip follows notes from the MIDI score.')}
        </span>
      </label>}
      {driver !== 'midi' && <div className="space-y-2 rounded-lg border border-cyan-200/15 bg-black/20 p-2" data-spatial-section="MFT response">
        <div className="text-cyan-100" data-spatial-status>
          MFT {timeline.schema} · {timeline.bank.descriptors.length} tracks
          {timeline.bank.notes && ' · ' + timeline.bank.notes.events.length.toLocaleString() + ' estimated notes'}
        </div>
        {timeline.bank.notes && <>
          <PerformanceRoll timeline={timeline} media={mediaRef} clock={alignment}/>
          <label className="block">Music response
            <select className={field} aria-label="Music response" value={mapping.mode}
              onChange={e => setMapping({...mapping, mode:e.target.value as ResponseMode})}>
              <option value="performance">Performance · notes and harmony</option>
              <option value="rhythm">Rhythm · pulse and attacks</option>
              <option value="spectrum">Spectrum · chroma and bands</option>
            </select>
          </label>
        </>}
        <label className="block">Extra modulation
          <select className={field} aria-label="MFT feature" value={mapping.feature}
            onChange={e => setMapping({...mapping, feature:e.target.value})}>
            <option value="">Off</option>
            {timeline.bank.descriptors.map(d => <option key={d.id} value={d.kind} disabled={!d.shape[0]}>
              {trackLabel(d.kind)}{!d.shape[0] && ' · clip too short'}
            </option>)}
          </select>
        </label>
        {mapping.feature && <label className="block">Drive
          <select className={field} aria-label="Modulation target" value={mapping.target}
            onChange={e => setMapping({...mapping,target:e.target.value as Target})}>
            <option value="lift">Lift and intensity</option>
            <option value="twist">Twist and drift</option>
            <option value="spark">Attack highlights</option>
          </select>
        </label>}
        <div className="min-h-8 tabular-nums text-[11px] text-cyan-100/90" data-spatial-status>{measurement}</div>
      </div>}
      {!folder.scores.length && !folder.single && <p className="text-indigo-200/80">Add a .mid or .midi file to this folder and reopen it to enable MIDI and Both.</p>}
      {scoreError && <div role="alert">{scoreError}</div>}
    </>}
    {timeline && enabled && <select aria-label="Timeline alignment" className="w-full bg-slate-900" value={alignment}
      onChange={e => onAlignment(e.target.value as Alignment)}>
      <option value="causal">Strict causal</option><option value="visual">Perceptual center</option>
    </select>}
    <div data-spatial-status role={failed ? 'alert' : 'status'} className="break-words">{status}</div>
    {name && !timeline && !failed && <div className="flex items-center justify-between gap-2">
      <span className="tabular-nums">{elapsedSeconds}s elapsed</span>
      <button type="button" className="rounded border border-white/25 px-3 py-1" onClick={() => {
        setName('');
        setScoreName('');
        setStatus('Preparation canceled. Select an audio file to continue.');
      }}>Cancel</button>
    </div>}
    {timeline?.downloadPackage && enabled && <PackageDownload key={name} download={timeline.downloadPackage} />}
    {failed && <button type="button" className={field} onClick={()=>setRetry(n=>n+1)}>Retry package check</button>}

    <audio hidden={!enabled || !timeline} controls ref={mediaRef} aria-label="Timeline audio" className="w-full min-w-0"
      onError={() => { if (mediaRef.current?.hasAttribute('src')) setStatus('This browser could not play the verified WAV.'); }}
      onTimeUpdate={e => onAtStart(e.currentTarget.currentTime === 0)}
      onLoadedMetadata={e => onAtStart(e.currentTarget.currentTime === 0)}
      onSeeked={e => onAtStart(e.currentTarget.currentTime === 0)}
      onPlay={() => onPlayback(true)} onPause={() => onPlayback(false)} />
  </div>;
}
