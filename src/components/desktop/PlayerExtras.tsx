/**
 * Two buttons of the computer's player bar, like Spotify's:
 *  - "Conectar a un dispositivo": where the sound comes out (the computer's audio outputs when the
 *    browser allows choosing them) and "Escuchar juntos".
 *  - "Abrir el Minirreproductor": a small always-on-top window with the song and its controls
 *    (Document Picture-in-Picture; Chrome and Edge).
 */
import React, { useEffect, useRef, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { useShallow } from 'zustand/react/shallow';
import { usePlayerStore } from '../../store/usePlayerStore';
import { useUIStore } from '../../store/useUIStore';
import { audioEngine } from '../../services/audioEngine';
import { getTrackCoverUrl } from '../../utils/trackCovers';
import { showGlobalToast } from '../../utils/globalToast';
import { fetchLyricsUnified, parseEnhancedLyrics, getSynchronizedLyricProgress, type SyncedLine } from '../../utils/lyricsService';
import { DeviceNativeIcon, MiniplayerNativeIcon } from '../icons/SpotifyNativeIcons';
import { AUDIO_SINK_KEY, applyOutput, canChooseWebOutput, restoreAudioOutput } from '../../services/audioOutputService';
import { extractDominantColorFromImage, resolveVibrantColor } from '../../utils/spotifyColor';

// ---------------------------------------------------------------------------
// Devices
// ---------------------------------------------------------------------------
const SINK_KEY = AUDIO_SINK_KEY;
export { restoreAudioOutput };

export const DevicePickerButton: React.FC = () => {
  const [open, setOpen] = useState(false);
  const [outputs, setOutputs] = useState<MediaDeviceInfo[]>([]);
  const [current, setCurrent] = useState<string>(() => {
    try {
      return localStorage.getItem(SINK_KEY) || 'default';
    } catch {
      return 'default';
    }
  });
  const boxRef = useRef<HTMLDivElement>(null);
  const activeRightSidebar = useUIStore((s) => s.activeRightSidebar);

  useEffect(() => {
    if (!open) return;
    navigator.mediaDevices?.enumerateDevices?.()
      .then((list) => setOutputs(list.filter((d) => d.kind === 'audiooutput' && d.deviceId !== 'communications')))
      .catch(() => setOutputs([]));
    const close = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener('mousedown', close);
    return () => window.removeEventListener('mousedown', close);
  }, [open]);

  const choose = async (id: string, label: string) => {
    if (await applyOutput(id)) {
      setCurrent(id);
      showGlobalToast(`Sonando en: ${label}`);
    } else showGlobalToast('Este navegador no deja cambiar la salida de audio');
  };

  const others = outputs.filter((d) => d.deviceId !== 'default');
  const labelOf = (d: MediaDeviceInfo, i: number) => d.label || `Salida de audio ${i + 1}`;

  return (
    <div className="relative" ref={boxRef}>
      <button
        onClick={() => setOpen((v) => !v)}
        className={`p-1 transition-colors ${open ? 'text-[#1ed760]' : 'text-[#b3b3b3] hover:text-white'}`}
        title="Conectar a un dispositivo"
        aria-expanded={open}
      >
        <DeviceNativeIcon size={16} className="currentColor" />
      </button>
      {open && (
        <div className="absolute bottom-10 right-1/2 translate-x-1/2 w-80 p-4 rounded-lg bg-[#282828] shadow-[0_16px_24px_rgba(0,0,0,0.3),0_6px_8px_rgba(0,0,0,0.2)] text-white z-50">
          <p className="text-base font-bold mb-3">Dispositivo actual</p>
          <div className="flex items-center gap-3 mb-4">
            <span className="w-10 h-10 rounded-md bg-[#1ed760]/15 text-[#1ed760] flex items-center justify-center">
              <svg width="20" height="20" viewBox="0 0 16 16" fill="currentColor">
                <path d="M0 3.75A2.75 2.75 0 0 1 2.75 1h10.5A2.75 2.75 0 0 1 16 3.75v6.5A2.75 2.75 0 0 1 13.25 13H8.75v1.5h2.5a.75.75 0 0 1 0 1.5h-6.5a.75.75 0 0 1 0-1.5h2.5V13h-4.5A2.75 2.75 0 0 1 0 10.25zM2.75 2.5c-.69 0-1.25.56-1.25 1.25v6.5c0 .69.56 1.25 1.25 1.25h10.5c.69 0 1.25-.56 1.25-1.25v-6.5c0-.69-.56-1.25-1.25-1.25z" />
              </svg>
            </span>
            <div className="min-w-0">
              <p className="text-sm font-bold text-[#1ed760]">Este ordenador</p>
              <p className="text-xs text-[#b3b3b3] truncate">
                {current === 'default' ? 'Salida predeterminada' : labelOf(others.find((d) => d.deviceId === current) || ({} as MediaDeviceInfo), 0)}
              </p>
            </div>
          </div>

          {canChooseWebOutput() && (
            <>
              <p className="text-sm font-bold mb-1.5">Salida de audio</p>
              <div className="space-y-0.5 mb-4 max-h-48 overflow-y-auto">
                {[{ deviceId: 'default', label: 'Predeterminada del sistema' } as MediaDeviceInfo, ...others].map((d, i) => (
                  <button
                    key={d.deviceId}
                    onClick={() => void choose(d.deviceId, d.deviceId === 'default' ? 'salida predeterminada' : labelOf(d, i - 1))}
                    className={`w-full flex items-center justify-between px-2 py-2 rounded hover:bg-white/10 text-left text-[13px] cursor-pointer ${
                      current === d.deviceId ? 'text-[#1ed760]' : 'text-white/90'
                    }`}
                  >
                    <span className="truncate">{d.deviceId === 'default' ? d.label : labelOf(d, i - 1)}</span>
                    {current === d.deviceId && (
                      <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor" className="shrink-0">
                        <path d="M15.53 2.47a.75.75 0 0 1 0 1.06L4.907 14.153.47 9.716a.75.75 0 0 1 1.06-1.06l3.377 3.376L14.47 2.47a.75.75 0 0 1 1.06 0" />
                      </svg>
                    )}
                  </button>
                ))}
              </div>
              {others.length > 0 && !others.some((d) => d.label) && (
                <p className="text-[11px] text-[#a7a7a7] -mt-3 mb-4">El navegador oculta los nombres de los altavoces hasta que das permiso de micrófono.</p>
              )}
            </>
          )}

          <button
            onClick={() => {
              setOpen(false);
              if (activeRightSidebar !== 'friends') useUIStore.getState().toggleRightSidebar('friends');
            }}
            className="w-full flex items-center gap-3 p-2 -mx-2 rounded hover:bg-white/10 text-left cursor-pointer"
          >
            <span className="w-10 h-10 rounded-md bg-white/10 flex items-center justify-center">
              <svg width="18" height="18" viewBox="0 0 16 16" fill="currentColor">
                <path d="M6 0a4 4 0 1 0 0 8 4 4 0 0 0 0-8M3.5 4a2.5 2.5 0 1 1 5 0 2.5 2.5 0 0 1-5 0M12 6a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5m-1 2.5a1 1 0 1 1 2 0 1 1 0 0 1-2 0M0 13c0-2.21 2.686-4 6-4s6 1.79 6 4v1.5H0zm1.5 0h9c0-1.04-1.61-2.5-4.5-2.5S1.5 11.96 1.5 13" />
              </svg>
            </span>
            <span>
              <span className="block text-sm font-bold">Escuchar juntos</span>
              <span className="block text-xs text-[#b3b3b3]">Comparte el control con tus amigos</span>
            </span>
          </button>
        </div>
      )}
    </div>
  );
};

// ---------------------------------------------------------------------------
// Mini player (Document Picture-in-Picture)
// ---------------------------------------------------------------------------
const fmt = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

function clampMiniAmbientHex(hex: string): string {
  const clean = (hex || '').replace('#', '').trim();
  if (!/^[0-9a-f]{6}$/i.test(clean)) return '#1e3264';
  let r = parseInt(clean.slice(0, 2), 16);
  let g = parseInt(clean.slice(2, 4), 16);
  let b = parseInt(clean.slice(4, 6), 16);
  const lum = 0.299 * r + 0.587 * g + 0.114 * b;
  if (lum > 140) {
    const scale = 140 / lum;
    r = Math.round(r * scale);
    g = Math.round(g * scale);
    b = Math.round(b * scale);
  }
  return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b.toString(16).padStart(2, '0')}`;
}

const MiniPlayerWindow: React.FC = () => {
  const { currentTrack, isPlaying, progressMs, durationMs, togglePlay, nextTrack, previousTrack, likedTrackIds, toggleLike } = usePlayerStore(
    useShallow((s) => ({
      currentTrack: s.currentTrack,
      isPlaying: s.isPlaying,
      progressMs: s.progressMs,
      durationMs: s.durationMs,
      togglePlay: s.togglePlay,
      nextTrack: s.nextTrack,
      previousTrack: s.previousTrack,
      likedTrackIds: s.likedTrackIds,
      toggleLike: s.toggleLike,
    }))
  );

  const [syncedLines, setSyncedLines] = useState<SyncedLine[]>([]);
  const [activeLineIdx, setActiveLineIdx] = useState<number>(-1);
  const [ambientHex, setAmbientHex] = useState<string>('#1e3264');
  const [lyricsMode, setLyricsMode] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('spotifree_pip_lyrics_mode') !== 'false';
    } catch {
      return true;
    }
  });
  const [artSide, setArtSide] = useState<'left' | 'right'>(() => {
    try {
      return window.localStorage.getItem('spotifree_pip_art_side') === 'right' ? 'right' : 'left';
    } catch {
      return 'left';
    }
  });

  const cover = currentTrack ? (getTrackCoverUrl(currentTrack) || currentTrack.album?.images?.[0]?.url) : undefined;

  useEffect(() => {
    if (!currentTrack) {
      setAmbientHex('#1e3264');
      return;
    }
    const fallback = clampMiniAmbientHex(resolveVibrantColor(currentTrack.id, currentTrack.name));
    setAmbientHex(fallback);
    if (!cover) return;
    let cancelled = false;
    extractDominantColorFromImage(cover)
      .then((hex) => {
        if (!cancelled && hex) setAmbientHex(clampMiniAmbientHex(hex));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [currentTrack?.id, cover]);

  useEffect(() => {
    if (!currentTrack) {
      setSyncedLines([]);
      setActiveLineIdx(-1);
      return;
    }
    let cancelled = false;
    const durSec = (currentTrack.duration_ms || 0) / 1000;
    fetchLyricsUnified(currentTrack.name, currentTrack.artists?.[0]?.name || '', durSec, { trackId: currentTrack.id })
      .then((res) => {
        if (cancelled) return;
        if (res.syncedLyrics) {
          setSyncedLines(parseEnhancedLyrics(res.syncedLyrics));
        } else if (res.plainLyrics) {
          const lines = res.plainLyrics.split('\n').filter((l) => l.trim().length > 0);
          setSyncedLines(lines.map((text, idx) => ({ timeMs: idx * 4000, endTimeMs: (idx + 1) * 4000, text, words: [] })));
        } else {
          setSyncedLines([]);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [currentTrack?.id]);

  useEffect(() => {
    if (syncedLines.length === 0) {
      setActiveLineIdx(-1);
      return;
    }
    const syncProgress = getSynchronizedLyricProgress(progressMs, durationMs, { track: currentTrack });
    let foundIdx = 0;
    for (let i = syncedLines.length - 1; i >= 0; i--) {
      if (syncProgress >= syncedLines[i].timeMs) {
        foundIdx = i;
        break;
      }
    }
    setActiveLineIdx(foundIdx);
  }, [progressMs, durationMs, syncedLines, currentTrack?.id]);

  const toggleLyricsMode = () => {
    setLyricsMode((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem('spotifree_pip_lyrics_mode', String(next));
      } catch {}
      return next;
    });
  };

  const toggleArtSide = () => {
    setArtSide((prev) => {
      const next = prev === 'left' ? 'right' : 'left';
      try {
        window.localStorage.setItem('spotifree_pip_art_side', next);
      } catch {}
      return next;
    });
  };

  if (!currentTrack) {
    return (
      <div className="h-full flex flex-col items-center justify-center text-[#b3b3b3] text-sm bg-[#121212] select-none p-4">
        <span className="w-8 h-8 rounded-full border-2 border-white/20 border-t-white animate-spin mb-2" />
        <span>No suena nada</span>
      </div>
    );
  }

  const liked = likedTrackIds.includes(currentTrack.id);
  const pct = durationMs > 0 ? Math.min(100, (progressMs / durationMs) * 100) : 0;
  const prevLine = activeLineIdx > 0 ? syncedLines[activeLineIdx - 1]?.text : '';
  const currentLine = activeLineIdx >= 0 ? syncedLines[activeLineIdx]?.text : '';
  const nextLine = activeLineIdx >= 0 && activeLineIdx + 1 < syncedLines.length ? syncedLines[activeLineIdx + 1]?.text : '';

  const seek = (e: React.MouseEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const ms = ((e.clientX - r.left) / r.width) * durationMs;
    usePlayerStore.getState().setProgress(ms);
    audioEngine.seek(ms / 1000);
  };

  return (
    <div
      className="relative h-full w-full overflow-hidden select-none font-['SpotifyMixUI',sans-serif] text-white flex flex-col justify-between"
      style={{
        backgroundColor: ambientHex,
        backgroundImage: 'linear-gradient(160deg, rgba(0, 0, 0, 0.22) 0%, rgba(0, 0, 0, 0.56) 56%, rgba(8, 8, 12, 0.90) 100%)',
        transition: 'background-color 0.7s ease',
      }}
    >
      {/* Top Bar: Modo letra + swap Logo/Letra side */}
      <div className="relative z-20 px-3.5 pt-2.5 pb-1 flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" className="text-white/90 shrink-0">
            <path d="M12 2C6.477 2 2 6.477 2 12s4.477 10 10 10 10-4.477 10-10S17.523 2 12 2zm4.586 14.424c-.18.295-.563.387-.857.207-2.35-1.435-5.308-1.76-8.793-.963-.335.077-.67-.133-.746-.468-.077-.334.132-.67.467-.746 3.808-.87 7.076-.496 9.722 1.115.294.18.386.563.207.855zm1.226-2.72c-.226.367-.706.482-1.072.257-2.687-1.652-6.785-2.131-9.965-1.166-.413.127-.848-.106-.973-.518-.125-.413.108-.848.52-.973 3.632-1.102 8.147-.568 11.233 1.328.366.226.481.707.257 1.072zm.105-2.835C14.692 8.95 9.375 8.775 6.297 9.71c-.494.15-1.018-.13-1.168-.624-.15-.494.13-1.018.624-1.168 3.532-1.073 9.404-.866 13.115 1.337.445.264.59.838.327 1.282-.264.443-.838.59-1.28.327z" />
          </svg>
          <span className="text-[11px] font-bold tracking-wide text-white/80 truncate">Spotifree</span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {lyricsMode && (
            <button
              type="button"
              onClick={toggleArtSide}
              className="h-7 px-2 rounded-full bg-white/15 hover:bg-white/25 text-white text-[11px] font-bold inline-flex items-center gap-1 transition-colors cursor-pointer"
              title={artSide === 'left' ? 'Poner portada a la derecha y letra a la izquierda' : 'Poner portada a la izquierda y letra a la derecha'}
              aria-label={artSide === 'left' ? 'Poner portada a la derecha' : 'Poner portada a la izquierda'}
            >
              <svg width="13" height="13" viewBox="0 0 16 16" fill="currentColor">
                <path fillRule="evenodd" d="M1 11.5a.5.5 0 0 0 .5.5h11.793l-3.147 3.146a.5.5 0 0 0 .708.708l4-4a.5.5 0 0 0 0-.708l-4-4a.5.5 0 0 0-.708.708L13.293 11H1.5a.5.5 0 0 0-.5.5m14-7a.5.5 0 0 1-.5.5H2.707l3.147 3.146a.5.5 0 1 1-.708.708l-4-4a.5.5 0 0 1 0-.708l4-4a.5.5 0 1 1 .708.708L2.707 4H14.5a.5.5 0 0 1 .5.5" />
              </svg>
            </button>
          )}
          <button
            type="button"
            onClick={toggleLyricsMode}
            aria-pressed={lyricsMode}
            className={`h-7 px-2.5 rounded-full text-[11px] font-bold inline-flex items-center gap-1 transition-colors cursor-pointer ${
              lyricsMode ? 'bg-white text-black shadow-sm' : 'bg-white/15 hover:bg-white/25 text-white'
            }`}
            title={lyricsMode ? 'Ocultar modo letra' : 'Activar modo letra'}
          >
            <svg width="12" height="12" viewBox="0 0 16 16" fill="currentColor">
              <path d="M13.426 2.574a2.831 2.831 0 0 0-4.797 1.55l3.247 3.247a2.831 2.831 0 0 0 1.55-4.797M10.5 8.118l-2.619-2.62A63303.13 63303.13 0 0 0 4.74 9.075L2.065 12.12a1.287 1.287 0 0 0 1.816 1.816l3.06-2.688 3.56-3.129z" />
            </svg>
            <span>Letra</span>
          </button>
        </div>
      </div>

      {/* Main Content Area: Centered Cover or Split Side-by-Side (Cover <-> White Lyrics) */}
      <div className="relative z-10 flex-1 flex items-center justify-center px-4 py-1.5 min-h-0">
        {lyricsMode ? (
          <div className={`w-full flex items-center gap-3.5 min-w-0 ${artSide === 'right' ? 'flex-row-reverse' : 'flex-row'}`}>
            {cover && (
              <div className="relative w-24 h-24 sm:w-28 sm:h-28 rounded-xl overflow-hidden shadow-[0_12px_32px_rgba(0,0,0,0.65)] border border-white/15 shrink-0 group">
                <img src={cover} alt="" className="w-full h-full object-cover transition-transform duration-500 group-hover:scale-105" />
              </div>
            )}

            <div className="flex-1 min-w-0 flex flex-col justify-center space-y-1.5">
              {currentLine ? (
                <>
                  {prevLine && (
                    <p className="text-[11px] font-semibold text-white/45 line-clamp-1 leading-snug">
                      {prevLine}
                    </p>
                  )}
                  <p className="text-[14px] sm:text-[15px] font-black text-white leading-snug line-clamp-3 drop-shadow-[0_2px_8px_rgba(0,0,0,0.5)]">
                    {currentLine}
                  </p>
                  {nextLine && (
                    <p className="text-[11px] font-semibold text-white/50 line-clamp-1 leading-snug">
                      {nextLine}
                    </p>
                  )}
                </>
              ) : (
                <p className="text-xs font-medium text-white/60 leading-snug">
                  Sin letra disponible para esta canción.
                </p>
              )}
            </div>
          </div>
        ) : (
          cover && (
            <div className="relative w-32 h-32 sm:w-36 sm:h-36 rounded-2xl overflow-hidden shadow-[0_14px_36px_rgba(0,0,0,0.75)] border border-white/15 shrink-0 my-auto group">
              <img src={cover} alt="" className="w-full h-full object-cover transition-transform duration-500 group-hover:scale-105" />
            </div>
          )
        )}
      </div>

      {/* Bottom Controls Bar */}
      <div className="relative z-10 left-0 right-0 px-4 pt-2 pb-3.5 bg-gradient-to-t from-black/75 via-black/40 to-transparent shrink-0">
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <p className="font-bold text-sm sm:text-base truncate leading-tight font-['SpotifyMixUITitle']">{currentTrack.name}</p>
              {isPlaying && (
                <span className="inline-flex items-end gap-[2px] h-3 px-1 shrink-0" aria-hidden="true">
                  <span className="w-[2.5px] bg-[#1ed760] rounded-full animate-spotify-eq-1 h-2.5" />
                  <span className="w-[2.5px] bg-[#1ed760] rounded-full animate-spotify-eq-2 h-3" />
                  <span className="w-[2.5px] bg-[#1ed760] rounded-full animate-spotify-eq-3 h-1.5" />
                </span>
              )}
            </div>
            <p className="text-xs text-white/70 truncate mt-0.5">{(currentTrack.artists || []).map((a) => a.name).join(', ')}</p>
          </div>

          <button onClick={() => toggleLike(currentTrack.id, currentTrack)} className="shrink-0 p-1.5 cursor-pointer active:scale-90 transition-transform" title={liked ? 'Quitar de Canciones que te gustan' : 'Guardar en Canciones que te gustan'}>
            {liked ? (
              <svg width="20" height="20" viewBox="0 0 16 16" fill="#1ed760"><path d="M0 8a8 8 0 1 1 16 0A8 8 0 0 1 0 8m11.748-1.97a.75.75 0 0 0-1.06-1.06l-4.47 4.47-1.405-1.406a.75.75 0 1 0-1.061 1.06l2.466 2.467 5.53-5.53z" /></svg>
            ) : (
              <svg width="20" height="20" viewBox="0 0 16 16" fill="currentColor" className="text-white/70 hover:text-white"><path d="M1.5 8a6.5 6.5 0 1 1 13 0 6.5 6.5 0 0 1-13 0M8 0a8 8 0 1 0 0 16A8 8 0 0 0 8 0" /><path d="M11.75 8a.75.75 0 0 1-.75.75H8.75V11a.75.75 0 0 1-1.5 0V8.75H5a.75.75 0 0 1 0-1.5h2.25V5a.75.75 0 0 1 1.5 0v2.25H11a.75.75 0 0 1 .75.75" /></svg>
            )}
          </button>
        </div>

        {/* Progress scrub bar */}
        <div onClick={seek} className="mt-2.5 h-3 flex items-center cursor-pointer group">
          <div className="w-full h-1 rounded-full bg-white/20 overflow-hidden">
            <div className="h-full bg-white group-hover:bg-[#1ed760] transition-colors" style={{ width: `${pct}%` }} />
          </div>
        </div>
        <div className="flex justify-between text-[10.5px] text-white/60 tabular-nums">
          <span>{fmt(progressMs)}</span>
          <span>{fmt(durationMs)}</span>
        </div>

        {/* Media Buttons */}
        <div className="flex items-center justify-center gap-6 mt-1">
          <button onClick={previousTrack} className="p-1.5 cursor-pointer text-white/80 hover:text-white active:scale-90 transition-transform" title="Anterior">
            <svg width="18" height="18" viewBox="0 0 16 16" fill="currentColor"><path d="M3.3 1a.7.7 0 0 1 .7.7v5.15l9.95-5.744a.7.7 0 0 1 1.05.606v12.575a.7.7 0 0 1-1.05.607L4 9.149V14.3a.7.7 0 0 1-.7.7H1.7a.7.7 0 0 1-.7-.7V1.7a.7.7 0 0 1 .7-.7z" /></svg>
          </button>
          <button onClick={togglePlay} className="w-11 h-11 rounded-full bg-white text-black flex items-center justify-center hover:scale-105 active:scale-95 transition-transform cursor-pointer shadow-lg" title={isPlaying ? 'Pausar' : 'Reproducir'}>
            {isPlaying ? (
              <svg width="18" height="18" viewBox="0 0 16 16" fill="currentColor"><path d="M2.7 1a.7.7 0 0 0-.7.7v12.6a.7.7 0 0 0 .7.7h2.6a.7.7 0 0 0 .7-.7V1.7a.7.7 0 0 0-.7-.7zm8 0a.7.7 0 0 0-.7.7v12.6a.7.7 0 0 0 .7.7h2.6a.7.7 0 0 0 .7-.7V1.7a.7.7 0 0 0-.7-.7z" /></svg>
            ) : (
              <svg width="18" height="18" viewBox="0 0 16 16" fill="currentColor" className="ml-0.5"><path d="M3 1.713a.7.7 0 0 1 1.05-.607l10.89 6.288a.7.7 0 0 1 0 1.212L4.05 14.894A.7.7 0 0 1 3 14.288z" /></svg>
            )}
          </button>
          <button onClick={nextTrack} className="p-1.5 cursor-pointer text-white/80 hover:text-white active:scale-90 transition-transform" title="Siguiente">
            <svg width="18" height="18" viewBox="0 0 16 16" fill="currentColor"><path d="M12.7 1a.7.7 0 0 0-.7.7v5.15L2.05 1.107A.7.7 0 0 0 1 1.712v12.575a.7.7 0 0 0 1.05.607L12 9.149V14.3a.7.7 0 0 0 .7.7h1.6a.7.7 0 0 0 .7-.7V1.7a.7.7 0 0 0-.7-.7z" /></svg>
          </button>
        </div>
      </div>
    </div>
  );
};

export const MiniPlayerButton: React.FC = () => {
  const [isOpen, setIsOpen] = useState(false);
  const winRef = useRef<Window | null>(null);
  const rootRef = useRef<Root | null>(null);
  const supported = typeof window !== 'undefined' && 'documentPictureInPicture' in window;

  useEffect(() => () => winRef.current?.close(), []);

  const open = async () => {
    if (winRef.current) {
      winRef.current.close();
      return;
    }
    if (!supported) {
      showGlobalToast('Tu navegador no admite el minirreproductor (usa Chrome o Edge)');
      return;
    }
    try {
      const pip: Window = await (window as any).documentPictureInPicture.requestWindow({ width: 356, height: 375 });
      const base = pip.document.createElement('base');
      base.href = window.location.origin + '/';
      pip.document.head.appendChild(base);
      pip.document.title = 'Spotifree';
      // The app's styles and fonts in the small window
      for (const ss of Array.from(document.styleSheets)) {
        try {
          const style = pip.document.createElement('style');
          style.textContent = Array.from(ss.cssRules).map((r) => r.cssText).join('\n');
          pip.document.head.appendChild(style);
        } catch {
          if (ss.href) {
            const link = pip.document.createElement('link');
            link.rel = 'stylesheet';
            link.href = ss.href;
            pip.document.head.appendChild(link);
          }
        }
      }
      pip.document.body.style.margin = '0';
      pip.document.body.style.background = '#121212';
      const mount = pip.document.createElement('div');
      mount.style.height = '100vh';
      pip.document.body.appendChild(mount);
      const root = createRoot(mount);
      root.render(<MiniPlayerWindow />);
      winRef.current = pip;
      rootRef.current = root;
      setIsOpen(true);
      pip.addEventListener('pagehide', () => {
        rootRef.current?.unmount();
        rootRef.current = null;
        winRef.current = null;
        setIsOpen(false);
      });
    } catch {
      showGlobalToast('No se ha podido abrir el minirreproductor');
    }
  };

  return (
    <button
      onClick={() => void open()}
      className={`transition-colors p-1 ${isOpen ? 'text-[#1ed760]' : 'text-[#b3b3b3] hover:text-white'}`}
      title={isOpen ? 'Cerrar el Minirreproductor' : 'Abrir el Minirreproductor'}
    >
      <MiniplayerNativeIcon size={16} className="currentColor" />
    </button>
  );
};
