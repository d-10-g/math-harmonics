import { createRoot } from 'react-dom/client';
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import {
  ArrowLeft,
  AudioLines,
  Cat,
  ChevronDown,
  Expand,
  FileMusic,
  Glasses,
  KeyboardMusic,
  Pause,
  Play,
  RotateCcw,
  Volume2,
  VolumeX,
  Focus,
  Users,
} from 'lucide-react';
import ErrorBoundary from '../components/ErrorBoundary';
import { MIDI_LIBRARY } from '../lib/musicLibrary';
import { CATS, noteName, type Part } from './score';
import { samplePart, type Move } from './choreography';
import { DEMO, DEMO_NAME, MFT_DEMO, MFT_DEMO_NAME, LivePads, loadTrack, releaseTrack, type Track } from './player';
import { audioTypes } from '../mft/browserBuild';
import { trackLabel } from '../mft/performance';
import type { Alignment } from '../mft/visualSignals';
import { danceRecording } from './recording';
import Theater, { store } from './Theater';
import './dance.css';

const fmt = (s: number) => Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0');
const full = () =>
  document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen();
const actions = ['Freestyle', 'Step', 'Disco', 'Jump'];

function Monitor({
  part,
  media,
  pads,
  index,
}: {
  part: Part;
  media: HTMLMediaElement;
  pads: LivePads;
  index: number;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const update = () => {
      const el = ref.current;
      if (!el) return;
      const { sounding, pulse } = samplePart(part, media.currentTime, pads.hits[index], performance.now() / 1000);
      el.textContent = sounding.length ? sounding.slice(0, 3).map(noteName).join(' ') : '–';
      el.parentElement?.style.setProperty('--pulse', String(Math.min(1, pulse * 1.55)));
    };
    update();
    const id = window.setInterval(update, 50);
    return () => clearInterval(id);
  }, [part, media, pads, index]);
  return <span className="monitor" ref={ref} aria-hidden="true" />;
}

function Scrub({ audio }: { audio: HTMLMediaElement }) {
  const [time, setTime] = useState(0),
    [max, setMax] = useState(0);
  useEffect(() => {
    const update = () => {
      setTime(audio.currentTime);
      setMax(Number.isFinite(audio.duration) ? audio.duration : 0);
    };
    update();
    const id = window.setInterval(update, 125);
    return () => clearInterval(id);
  }, [audio]);
  return (
    <label className="timeline">
      {fmt(time)}
      <input
        type="range"
        aria-label="Seek"
        min={0}
        max={max || 1}
        value={Math.min(max, time)}
        step={0.05}
        style={{ '--amount': (max ? (100 * time) / max : 0) + '%' } as CSSProperties}
        onChange={(e) => {
          audio.currentTime = +e.target.value;
          setTime(audio.currentTime);
        }}
      />
      {fmt(max)}
    </label>
  );
}

function Dance() {
  const media = useRef<HTMLVideoElement>(null);
  const [pads] = useState(() => new LivePads());
  const [track, setTrack] = useState<Track>();
  const loaded = useRef<Track>(undefined);
  const request = useRef<AbortController>(undefined);
  const [playing, setPlaying] = useState(false),
    [muted, setMuted] = useState(true);
  const [focus, setFocus] = useState(-1),
    [move, setMove] = useState<Move>('freestyle');
  const [energy, setEnergy] = useState(1),
    [speed, setSpeed] = useState(1);
  const [routes, setRoutes] = useState(['auto', 'auto', 'auto']);
  const [message, setMessage] = useState('Loading the band…');
  const [input, setInput] = useState<MIDIAccess>();
  const [liveStatus, setLiveStatus] = useState('');
  const [analyzing, setAnalyzing] = useState(false);
  const [clock, setClock] = useState<Alignment>('visual');
  const [feature, setFeature] = useState('');
  const [jamOnly, setJamOnly] = useState(false);
  const audio = media.current;
  const start = async (a: HTMLMediaElement) => {
    try {
      await a.play();
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') return;
      if (a.error) setMessage('This audio format could not be played. Try MIDI alone or pair it with an MP3 or WAV.');
      else setMessage('Press Play to start the band.');
    }
  };
  const change = async (id: string, files?: File[]) => {
    request.current?.abort();
    const controller = (request.current = new AbortController());
    setAnalyzing(id === 'recording');
    setMessage(id === 'recording' ? 'Opening audio…' : 'Loading the band…');
    try {
      const next = await loadTrack(id, controller.signal, files, (status) => {
        if (!controller.signal.aborted) setMessage(status);
      });
      const a = media.current;
      if (controller.signal.aborted || !a) {
        releaseTrack(next);
        return;
      }
      a.pause();
      const old = loaded.current;
      loaded.current = next;
      a.src = next.audio;
      // Keep any transport edits made while the worker prepared this track.
      a.playbackRate = a.defaultPlaybackRate;
      setRoutes(['auto', 'auto', 'auto']);
      setTrack(next);
      setFeature('');
      setClock('visual');
      setMessage('');
      setJamOnly(false);
      setFocus(-1);
      releaseTrack(old);
      await start(a);
    } catch (e) {
      if (!controller.signal.aborted) setMessage(e instanceof Error ? e.message : 'Could not open this score.');
    } finally {
      if (!controller.signal.aborted) setAnalyzing(false);
    }
  };
  useEffect(() => {
    void change(new URLSearchParams(location.search).get('song') === MFT_DEMO ? MFT_DEMO : DEMO);
    return () => {
      request.current?.abort();
      releaseTrack(loaded.current);
      void pads.context?.close();
    };
  }, []);
  useEffect(() => {
    if (!input) return;
    const devices = new Set<MIDIInput>();
    function listen() {
      for (const device of devices) device.onmidimessage = null;
      devices.clear();
      input!.inputs.forEach((port) => {
        if (port.state === 'connected') {
          devices.add(port);
          port.onmidimessage = pads.midi;
        }
      });
      setLiveStatus(devices.size ? 'MIDI on' : 'Waiting for MIDI');
    }
    listen();
    input.onstatechange = listen;
    return () => {
      input.onstatechange = null;
      for (const device of devices) device.onmidimessage = null;
    };
  }, [input, pads]);
  const connect = async () => {
    if (input) {
      setInput(undefined);
      return;
    }
    if (!navigator.requestMIDIAccess) {
      setMessage('Web MIDI is unavailable here. Tap a cat or play A, S and D.');
      return;
    }
    try {
      pads.enableSound();
      setInput(await navigator.requestMIDIAccess({ sysex: false }));
      setMessage('MIDI connected. Low notes play Pepper, middle notes Sunny, high notes and channel 10 Luna.');
    } catch {
      setMessage('MIDI access is unavailable. Tap a cat or play A, S and D.');
    }
  };
  const toggle = useCallback(() => {
    const a = media.current;
    if (!a?.src) return;
    setJamOnly(false);
    if (a.paused) {
      setMessage('');
      void start(a);
    } else a.pause();
  }, []);
  const jam = useCallback(
    (i: number) => {
      setFocus((f) => (f === i ? f : -1));
      pads.enableSound();
      pads.press(i);
    },
    [pads],
  );
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.repeat || (e.target as HTMLElement)?.closest('input,select'))
        return;
      const i = CATS.findIndex((c) => c.key === e.key.toUpperCase());
      if (i >= 0) jam(i);
      if (e.key === ' ' && !(e.target as HTMLElement)?.closest('button')) {
        e.preventDefault();
        toggle();
      }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [toggle, jam]);
  const recording = track?.recording;
  const score = useMemo(
    () => (recording && clock === 'causal' ? danceRecording(recording, clock) : track?.score),
    [recording, clock, track],
  );
  const parts = score?.auto.map((p, i) =>
    jamOnly
      ? { ...p, notes: [], turns: [], sustain: new Map() }
      : (score.channels.find((k) => k.id === routes[i]) ?? p),
  );
  const ready = !!track && !!audio && !!score;
  const audioMotion = recording
    ? (t: number) => {
        const { bank } = recording;
        const beat = bank.pulse(t, clock);
        const accent = feature
          ? (bank.intensity(feature, t, clock) ?? 0)
          : Math.max(beat, bank.read('attack_strength', t, clock));
        return { energy: 0.86 + 0.54 * accent, light: accent + 0.35 * bank.read('tonal_fraction', t, clock) };
      }
    : undefined;
  const openXR = async () => {
    try {
      await store.enterVR();
    } catch {
      setMessage('VR needs a WebXR headset and a compatible browser.');
    }
  };
  const monitor = (i: number) => ready && <Monitor part={parts![i]} media={audio} index={i} pads={pads} />;
  return (
    <main className="jam">
      <video
        hidden
        playsInline
        loop
        muted
        ref={media}
        onPlaying={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onVolumeChange={(e) => {
          setMuted(e.currentTarget.muted);
          pads.setMuted(e.currentTarget.muted);
        }}
        onError={() => setMessage('Audio unavailable. Try a MIDI file alone, or pair it with an MP3 or WAV.')}
      />
      <header data-spatial-menu="Music">
        <button
          className="back"
          title="Back to Harmonic.OS"
          aria-label="Back to Harmonic.OS"
          data-spatial-browser
          onClick={() => location.assign('./index.html')}
        >
          <ArrowLeft />
          <span>Harmonic.OS</span> <small>v{__APP_VERSION__}</small>
        </button>
        <h1>
          <Cat />
          Cat Jam
        </h1>
        <label className="song">
          <AudioLines />
          <select aria-label="Song" value={track?.id ?? DEMO} onChange={(e) => void change(e.target.value)}>
            <option value={DEMO}>{DEMO_NAME}</option>
            <option value={MFT_DEMO}>{MFT_DEMO_NAME}</option>
            {track?.id === 'recording' && <option value="recording">{track.name}</option>}
            {track?.id === 'local' && <option value="local">{track.name}</option>}
            <optgroup label="Score library">
              {MIDI_LIBRARY.map((t) => (
                <option value={t.id} key={t.id}>
                  {t.name}
                </option>
              ))}
            </optgroup>
          </select>
          <ChevronDown />
        </label>
        <label className="upload open-audio" title="Analyze audio or reopen a saved .mft.zip">
          <AudioLines />
          <span>Open audio</span>
          <input
            type="file"
            accept={audioTypes}
            aria-label="Open audio and analyze with MFT"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (file) void change('recording', [file]);
            }}
          />
        </label>
        <label className="upload" title="Choose a MIDI file, optionally with its matching audio">
          <FileMusic />
          <span>Open MIDI</span>
          <input
            type="file"
            multiple
            accept=".mid,.midi,.mp3,.m4a,.wav,.ogg,.aac,.flac"
            aria-label="Open MIDI and optional audio"
            onChange={(e) => {
              const files = Array.from(e.target.files ?? []);
              if (files.length) void change('local', files);
              e.target.value = '';
            }}
          />
        </label>
        <button
          title="Connect a MIDI keyboard"
          aria-label={input ? 'Disconnect MIDI' : 'Connect MIDI'}
          data-spatial-browser
          aria-pressed={!!input}
          onClick={() => void connect()}
        >
          <KeyboardMusic />
          <span>{input ? liveStatus : 'Connect'}</span>
        </button>
        <button aria-label="Enter VR" title="Enter VR" data-spatial-skip onClick={openXR}>
          <Glasses />
          <span>VR</span>
        </button>
        <button
          aria-label="Fullscreen"
          data-spatial-browser
          title="Fullscreen"
          onClick={() => void full().catch(() => setMessage('Fullscreen unavailable.'))}
        >
          <Expand />
        </button>
      </header>
      <section className="theater">
        {ready && (
          <ErrorBoundary>
            <Theater
              play={toggle}
              jam={jam}
              show={{
                audio,
                score,
                audioMotion,
                parts: parts!,
                focus,
                move,
                energy,
                live: pads.hits,
                freePlay: jamOnly,
              }}
            />
          </ErrorBoundary>
        )}
        {analyzing && (
          <div className="notice processing" data-spatial-menu="MFT analysis">
            <span role="status" data-spatial-status>
              {message}
            </span>
            <button
              type="button"
              onClick={() => {
                request.current?.abort();
                setAnalyzing(false);
                setMessage('');
              }}
            >
              Cancel
            </button>
          </div>
        )}
        {message && !analyzing && (
          <button className="notice" role="status" onClick={() => setMessage('')}>
            {message}
          </button>
        )}
      </section>
      {ready && (
        <>
          {recording && (
            <div className="mft-mix" data-spatial-menu="MFT response">
              <span data-spatial-status>
                MFT · {recording.bank.descriptors.length} tracks
                {recording.bank.notes &&
                  ' · ' + recording.bank.notes.events.length.toLocaleString() + ' estimated notes'}
              </span>
              <label>
                Energy &amp; light
                <select aria-label="MFT feature" value={feature} onChange={(e) => setFeature(e.target.value)}>
                  <option value="">Pulse and attacks</option>
                  {recording.bank.descriptors.map((d) => (
                    <option key={d.id} value={d.kind} disabled={!d.shape[0]}>
                      {trackLabel(d.kind)}
                    </option>
                  ))}
                </select>
                <ChevronDown />
              </label>
              <label>
                <select
                  aria-label="Timeline alignment"
                  value={clock}
                  onChange={(e) => setClock(e.target.value as Alignment)}
                >
                  <option value="visual">Perceptual center</option>
                  <option value="causal">Strict causal</option>
                </select>
                <ChevronDown />
              </label>
              {recording.downloadPackage && (
                <button
                  type="button"
                  data-spatial-browser
                  title="Save the measurements and playback audio for reuse"
                  onClick={() => void recording.downloadPackage!().catch((e) => setMessage(e.message))}
                >
                  Download .mft.zip + audio
                </button>
              )}
            </div>
          )}
          <div className="band" data-spatial-menu="Dancers">
            {CATS.map((cat, i) => (
              <div className="performer" key={cat.name} style={{ '--cat': cat.color } as CSSProperties}>
                <button
                  className="pad"
                  aria-label={'Play ' + cat.name}
                  title={'Tap or press ' + cat.key}
                  onClick={() => jam(i)}
                >
                  <kbd>{cat.key}</kbd>
                  <b>{cat.name}</b>
                  {monitor(i)}
                </button>
                <label className="route">
                  <select
                    aria-label={cat.name + (recording ? ' audio response' : ' instrument')}
                    value={score.channels.some((v) => v.id === routes[i]) ? routes[i] : 'auto'}
                    disabled={jamOnly}
                    onChange={(e) => setRoutes(routes.map((r, k) => (i === k ? e.target.value : r)))}
                  >
                    <option value="auto">Auto · {score.auto[i].name}</option>
                    {score.channels.map((v) => (
                      <option value={v.id} key={v.id}>
                        {v.name}
                      </option>
                    ))}
                  </select>
                  <ChevronDown />
                </label>
                <button
                  className="focus"
                  onClick={() => setFocus(focus === i ? -1 : i)}
                  aria-pressed={focus === i}
                  aria-label={'Spotlight ' + cat.name}
                  title={focus === i ? 'Show the trio' : 'Spotlight ' + cat.name}
                >
                  {focus === i ? <Users /> : <Focus />}
                </button>
              </div>
            ))}
          </div>
          <footer data-spatial-menu="Playback">
            <div className="transport">
              <button className="play" title="Play / pause" aria-label={playing ? 'Pause' : 'Play'} onClick={toggle}>
                {playing ? <Pause fill="currentColor" /> : <Play fill="currentColor" />}
              </button>
              <button
                aria-label="Restart"
                title="Restart"
                onClick={() => {
                  audio.currentTime = 0;
                }}
              >
                <RotateCcw />
              </button>
              <button
                className="sound"
                aria-label={muted ? 'Unmute' : 'Mute'}
                onClick={() => {
                  if (muted) pads.enableSound();
                  audio.muted = !muted;
                  pads.setMuted(!muted);
                  setMuted(!muted);
                }}
              >
                {muted ? (
                  <>
                    <VolumeX />
                    Unmute
                  </>
                ) : (
                  <Volume2 />
                )}
              </button>
              <Scrub audio={audio} />
            </div>
            <div className="settings" data-spatial-section="Choreography">
              <label className="speed">
                <select
                  aria-label="Playback speed"
                  value={speed}
                  onChange={(e) => {
                    const v = +e.target.value;
                    setSpeed(v);
                    audio.defaultPlaybackRate = v;
                    audio.playbackRate = v;
                  }}
                >
                  {[0.5, 0.75, 1, 1.25, 1.5].map((n) => (
                    <option key={n} value={n}>
                      {n}×
                    </option>
                  ))}
                </select>
                <ChevronDown />
              </label>
              <label>
                <select aria-label="Dance style" value={move} onChange={(e) => setMove(e.target.value as Move)}>
                  {actions.map((s) => (
                    <option key={s} value={s.toLowerCase()}>
                      {s}
                    </option>
                  ))}
                </select>
                <ChevronDown />
              </label>
              <label className="energy">
                Energy
                <input
                  aria-label="Dance energy"
                  type="range"
                  min=".4"
                  max="1.4"
                  step=".05"
                  value={energy}
                  onChange={(e) => setEnergy(+e.target.value)}
                  style={{ '--amount': (energy - 0.4) * 100 + '%' } as CSSProperties}
                />
              </label>
              <button
                aria-label="Pads only"
                aria-pressed={jamOnly}
                title="Pause the track to play the cats yourself"
                onClick={() => {
                  if (!jamOnly) audio.pause();
                  setJamOnly(!jamOnly);
                }}
              >
                Pads only
              </button>
            </div>
          </footer>
        </>
      )}
    </main>
  );
}
createRoot(document.getElementById('root')!).render(<Dance />);
