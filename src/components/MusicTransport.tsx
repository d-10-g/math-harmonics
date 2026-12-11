import { useEffect, useState, type RefObject } from 'react';
import { AudioLines, Pause, Play, SkipBack, SkipForward, Volume2, VolumeX } from 'lucide-react';

const format = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

export default function MusicTransport({ audioRef, onToggle, playing, name, cycle, onMusic }: {
  audioRef: RefObject<HTMLMediaElement | null>; onToggle: () => void; playing: boolean;
  name: string; cycle?: (offset: number) => void; onMusic: () => void;
}) {
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [muted, setMuted] = useState(false);
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    const refresh = () => {
      setTime(audio.currentTime);
      setDuration(Number.isFinite(audio.duration) ? audio.duration : 0);
      setMuted(audio.muted);
    };
    const events = ['timeupdate', 'durationchange', 'volumechange', 'seeked'];
    events.forEach(name => audio.addEventListener(name, refresh));
    refresh();
    return () => events.forEach(name => audio.removeEventListener(name, refresh));
  }, [audioRef]);
  const [artist, title] = name.split(' — ');
  return <div className="transport">
    <button className="now-playing" title={name} onClick={onMusic} data-spatial-skip aria-label="Open music controls">
      <i><AudioLines size={20}/></i>
      <span><strong>{title || artist}</strong><small>{title ? artist : cycle ? 'MIDI timeline' : 'Music folder'}</small></span>
    </button>
    <div className="transport-buttons">
      {cycle && <button onClick={() => cycle(-1)} aria-label="Previous score" title="Previous score"><SkipBack size={16} fill="currentColor"/></button>}
      <button className="play" onClick={onToggle} aria-label={playing ? 'Pause music' : 'Play music'}>
        {playing ? <Pause size={17} fill="currentColor" /> : <Play size={17} fill="currentColor" />}
      </button>
      {cycle && <button onClick={() => cycle(1)} aria-label="Next score" title="Next score"><SkipForward size={16} fill="currentColor"/></button>}
    </div>
    <div className="seek">
      <span>{format(time)}</span>
      <input type="range" min={0} max={duration || 1} step={0.1} value={Math.min(time, duration || 1)}
        style={{ backgroundSize: `${duration ? 100*time/duration : 0}% 100%` }}
        onChange={e => {
          if (audioRef.current) audioRef.current.currentTime = Number(e.target.value);
          setTime(Number(e.target.value));
        }} aria-label="Seek music" aria-valuetext={format(time)} />
      <span>{format(duration)}</span>
    </div>
    <button className="volume" aria-label={muted ? 'Unmute music' : 'Mute music'} title={muted ? 'Enable sound' : 'Mute music'}
      onClick={() => { if (audioRef.current) audioRef.current.muted = !audioRef.current.muted; }}>
      {muted ? <><VolumeX size={17}/><span>Unmute</span></> : <Volume2 size={18}/>}
    </button>
  </div>;
}
