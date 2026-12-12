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
import { fetchTrackCanvas, searchSpotify } from '../../services/spotifyApi';

const MINI_PIP_STYLES = `
.sf-pip-menu-btn {
  opacity: 0;
  transform: scale(0.92);
  transition: opacity 180ms ease, transform 180ms ease, background-color 150ms ease;
}
.sf-pip-root:hover .sf-pip-menu-btn,
.sf-pip-menu-btn:focus-visible,
.sf-pip-menu-btn[data-open="true"] {
  opacity: 1;
  transform: scale(1);
}
.sf-pip-lyrics-scroll {
  scrollbar-width: none;
  -ms-overflow-style: none;
  scroll-behavior: smooth;
}
.sf-pip-lyrics-scroll::-webkit-scrollbar {
  display: none;
}
.sf-pip-lyric-line {
  transition: opacity 340ms ease, transform 340ms cubic-bezier(0.22, 1, 0.36, 1), color 260ms ease;
  will-change: transform, opacity;
}
`;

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
  const {
    currentTrack,
    isPlaying,
    progressMs,
    durationMs,
    shuffleMode,
    isShuffle,
    repeatMode,
    togglePlay,
    nextTrack,
    previousTrack,
    toggleShuffle,
    toggleRepeat,
    likedTrackIds,
    toggleLike,
  } = usePlayerStore(
    useShallow((s) => ({
      currentTrack: s.currentTrack,
      isPlaying: s.isPlaying,
      progressMs: s.progressMs,
      durationMs: s.durationMs,
      shuffleMode: s.shuffleMode,
      isShuffle: s.isShuffle,
      repeatMode: s.repeatMode,
      togglePlay: s.togglePlay,
      nextTrack: s.nextTrack,
      previousTrack: s.previousTrack,
      toggleShuffle: s.toggleShuffle,
      toggleRepeat: s.toggleRepeat,
      likedTrackIds: s.likedTrackIds,
      toggleLike: s.toggleLike,
    }))
  );

  const [syncedLines, setSyncedLines] = useState<SyncedLine[]>([]);
  const [activeLineIdx, setActiveLineIdx] = useState<number>(-1);
  const [ambientHex, setAmbientHex] = useState<string>('#1e3264');
  const [smoothMs, setSmoothMs] = useState<number>(progressMs);
  const [canvasUrl, setCanvasUrl] = useState<string | null>(null);
  const [menuOpen, setMenuOpen] = useState<boolean>(false);
  const [pipSize, setPipSize] = useState<{ w: number; h: number }>({ w: 356, h: 375 });
  const rootContainerRef = useRef<HTMLDivElement>(null);
  const lyricsViewportRef = useRef<HTMLDivElement>(null);
  const menuBoxRef = useRef<HTMLDivElement>(null);
  const lastSyncRef = useRef<{ baseMs: number; wallMs: number }>({
    baseMs: progressMs,
    wallMs: typeof performance !== 'undefined' ? performance.now() : Date.now(),
  });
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
  const [bgMode, setBgMode] = useState<'color' | 'canvas'>(() => {
    try {
      return window.localStorage.getItem('spotifree_pip_bg_mode') === 'canvas' ? 'canvas' : 'color';
    } catch {
      return 'color';
    }
  });

  const cover = currentTrack ? (getTrackCoverUrl(currentTrack) || currentTrack.album?.images?.[0]?.url) : undefined;

  useEffect(() => {
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    lastSyncRef.current = { baseMs: progressMs, wallMs: now };
    setSmoothMs(progressMs);
  }, [progressMs, currentTrack?.id]);

  useEffect(() => {
    if (!isPlaying) return;
    let rafId = 0;
    const win = menuBoxRef.current?.ownerDocument?.defaultView || window;
    const tick = () => {
      let liveMs = 0;
      try {
        const engSec = typeof audioEngine.getCurrentTime === 'function' ? audioEngine.getCurrentTime() : 0;
        if (engSec > 0) liveMs = engSec * 1000;
      } catch {}
      if (liveMs <= 0) {
        const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
        liveMs = lastSyncRef.current.baseMs + Math.max(0, now - lastSyncRef.current.wallMs);
      }
      const clamped = durationMs > 0 ? Math.min(durationMs, Math.max(0, liveMs)) : Math.max(0, liveMs);
      setSmoothMs(clamped);
      rafId = win.requestAnimationFrame(tick);
    };
    rafId = win.requestAnimationFrame(tick);
    return () => win.cancelAnimationFrame(rafId);
  }, [isPlaying, durationMs, currentTrack?.id]);

  useEffect(() => {
    if (!menuOpen) return;
    const doc = menuBoxRef.current?.ownerDocument || document;
    const onDown = (e: MouseEvent) => {
      if (menuBoxRef.current && !menuBoxRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    doc.addEventListener('mousedown', onDown);
    return () => doc.removeEventListener('mousedown', onDown);
  }, [menuOpen]);

  useEffect(() => {
    const el = rootContainerRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const updateSize = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setPipSize({ w: Math.round(rect.width), h: Math.round(rect.height) });
      }
    };
    updateSize();
    const ro = new ResizeObserver(updateSize);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const vp = lyricsViewportRef.current;
    if (!vp || activeLineIdx < 0 || !lyricsMode) return;
    const row = vp.querySelector(`[data-pip-line="${activeLineIdx}"]`) as HTMLElement | null;
    if (!row) return;
    const targetTop = Math.max(0, row.offsetTop - vp.clientHeight / 2 + row.offsetHeight / 2);
    vp.scrollTo({ top: targetTop, behavior: 'smooth' });
  }, [activeLineIdx, syncedLines.length, pipSize.w, pipSize.h, lyricsMode]);

  useEffect(() => {
    if (!currentTrack || bgMode !== 'canvas') {
      setCanvasUrl(null);
      return;
    }
    let cancelled = false;
    setCanvasUrl(null);
    const artistName = currentTrack.artists?.[0]?.name || '';
    (async () => {
      try {
        let url = await fetchTrackCanvas(currentTrack.id, currentTrack.name, artistName);
        if (!url && currentTrack.name) {
          const sr = await searchSpotify(`${currentTrack.name} ${artistName}`.trim(), { limit: 3 }).catch(() => null);
          const candidateId = sr?.tracks?.items?.[0]?.id;
          if (candidateId && candidateId !== currentTrack.id) {
            url = await fetchTrackCanvas(candidateId, currentTrack.name, artistName);
          }
        }
        if (!cancelled && url) {
          setCanvasUrl(url);
        }
      } catch {}
    })();
    return () => {
      cancelled = true;
    };
  }, [currentTrack?.id, currentTrack?.name, bgMode]);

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

  const toggleBgMode = () => {
    setBgMode((prev) => {
      const next = prev === 'color' ? 'canvas' : 'color';
      try {
        window.localStorage.setItem('spotifree_pip_bg_mode', next);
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
  const pct = durationMs > 0 ? Math.min(100, (smoothMs / durationMs) * 100) : 0;
  const showCanvasVideo = bgMode === 'canvas' && Boolean(canvasUrl);
  const isShuffleActive = isShuffle || shuffleMode === 'all' || shuffleMode === 'smart';
  const activeLyricPx = Math.round(Math.max(13, Math.min(25, pipSize.w * 0.043)));
  const subLyricPx = Math.round(Math.max(10.5, Math.min(18, pipSize.w * 0.031)));
  const splitCoverPx = Math.round(Math.max(72, Math.min(164, Math.min(pipSize.w, pipSize.h) * 0.28)));
  const lyricViewportMaxPx = Math.round(Math.max(108, pipSize.h - 195));

  const seek = (e: React.MouseEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const ms = Math.max(0, Math.min(durationMs, ((e.clientX - r.left) / r.width) * durationMs));
    setSmoothMs(ms);
    usePlayerStore.getState().setProgress(ms);
    audioEngine.seek(ms / 1000);
  };

  return (
    <div
      ref={rootContainerRef}
      className="sf-pip-root relative h-full w-full overflow-hidden select-none font-['SpotifyMixUI',sans-serif] text-white flex flex-col justify-between"
      style={{
        backgroundColor: ambientHex,
        backgroundImage: showCanvasVideo || (!lyricsMode && cover)
          ? undefined
          : 'linear-gradient(160deg, rgba(0, 0, 0, 0.22) 0%, rgba(0, 0, 0, 0.56) 56%, rgba(8, 8, 12, 0.90) 100%)',
        transition: 'background-color 0.7s ease',
      }}
    >
      <style>{MINI_PIP_STYLES}</style>

      {showCanvasVideo && canvasUrl ? (
        <>
          <video
            key={canvasUrl}
            src={canvasUrl}
            poster={cover || 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'}
            autoPlay
            loop
            muted
            playsInline
            className="absolute inset-0 w-full h-full object-cover z-0 pointer-events-none"
          />
          <div className="absolute inset-0 z-0 pointer-events-none bg-gradient-to-b from-black/55 via-black/45 to-black/85" />
        </>
      ) : !lyricsMode && cover ? (
        <>
          <img
            src={cover}
            alt=""
            className="absolute inset-0 w-full h-full object-cover z-0 pointer-events-none"
          />
          <div className="absolute inset-0 z-0 pointer-events-none bg-gradient-to-b from-black/45 via-black/10 to-black/85" />
        </>
      ) : null}

      {/* Top Bar: Minimal Spotifree badge + Hover-only 3-dots menu */}
      <div className="relative z-30 px-3.5 pt-2.5 pb-1 flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" className="text-white/90 shrink-0 drop-shadow">
            <path d="M12 2C6.477 2 2 6.477 2 12s4.477 10 10 10 10-4.477 10-10S17.523 2 12 2zm4.586 14.424c-.18.295-.563.387-.857.207-2.35-1.435-5.308-1.76-8.793-.963-.335.077-.67-.133-.746-.468-.077-.334.132-.67.467-.746 3.808-.87 7.076-.496 9.722 1.115.294.18.386.563.207.855zm1.226-2.72c-.226.367-.706.482-1.072.257-2.687-1.652-6.785-2.131-9.965-1.166-.413.127-.848-.106-.973-.518-.125-.413.108-.848.52-.973 3.632-1.102 8.147-.568 11.233 1.328.366.226.481.707.257 1.072zm.105-2.835C14.692 8.95 9.375 8.775 6.297 9.71c-.494.15-1.018-.13-1.168-.624-.15-.494.13-1.018.624-1.168 3.532-1.073 9.404-.866 13.115 1.337.445.264.59.838.327 1.282-.264.443-.838.59-1.28.327z" />
          </svg>
          <span className="text-[11px] font-bold tracking-wide text-white/85 truncate drop-shadow">Spotifree</span>
        </div>

        <div className="relative shrink-0" ref={menuBoxRef}>
          <button
            type="button"
            onClick={() => setMenuOpen((v) => !v)}
            data-open={menuOpen ? 'true' : 'false'}
            aria-label="Opciones del minirreproductor"
            aria-expanded={menuOpen}
            title="Opciones"
            className="sf-pip-menu-btn w-8 h-8 rounded-full bg-black/50 hover:bg-black/80 border border-white/15 text-white flex items-center justify-center cursor-pointer backdrop-blur-md shadow-md"
          >
            <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <circle cx="5" cy="12" r="2" />
              <circle cx="12" cy="12" r="2" />
              <circle cx="19" cy="12" r="2" />
            </svg>
          </button>

          {menuOpen && (
            <div className="absolute right-0 top-9 w-52 py-1 rounded-xl bg-[#242424] border border-white/15 shadow-[0_14px_32px_rgba(0,0,0,0.75)] text-xs text-white z-40">
              <button
                type="button"
                onClick={() => {
                  toggleLyricsMode();
                  setMenuOpen(false);
                }}
                className="w-full px-3 py-2 flex items-center justify-between hover:bg-white/10 transition-colors cursor-pointer text-left"
              >
                <span className="font-semibold">Modo letra</span>
                <span className={`font-bold ${lyricsMode ? 'text-[#1ed760]' : 'text-white/60'}`}>
                  {lyricsMode ? 'Activo' : 'Solo portada'}
                </span>
              </button>
              {lyricsMode && (
                <button
                  type="button"
                  onClick={() => {
                    toggleArtSide();
                    setMenuOpen(false);
                  }}
                  className="w-full px-3 py-2 flex items-center justify-between hover:bg-white/10 transition-colors cursor-pointer text-left"
                >
                  <span className="font-semibold">Portada / Letra</span>
                  <span className="text-white/75 font-medium">
                    {artSide === 'left' ? 'Portada izq.' : 'Portada der.'}
                  </span>
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  toggleBgMode();
                  setMenuOpen(false);
                }}
                className="w-full px-3 py-2 flex items-center justify-between hover:bg-white/10 transition-colors cursor-pointer text-left"
              >
                <span className="font-semibold">Fondo</span>
                <span className={`font-medium ${bgMode === 'canvas' ? 'text-[#1ed760]' : 'text-white/75'}`}>
                  {bgMode === 'canvas' ? 'Video Canvas' : lyricsMode ? 'Color dinámico' : 'Portada'}
                </span>
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Main Content Area: Full-bleed cover OR Responsive Cover <-> Fluid Scroll Lyrics */}
      <div className="relative z-10 flex-1 flex items-center justify-center px-4 py-1 min-h-0">
        {lyricsMode ? (
          <div className={`w-full flex items-center gap-3.5 min-w-0 ${artSide === 'right' ? 'flex-row-reverse' : 'flex-row'}`}>
            {cover && (
              <div
                style={{ width: `${splitCoverPx}px`, height: `${splitCoverPx}px` }}
                className="relative rounded-xl overflow-hidden shadow-[0_12px_32px_rgba(0,0,0,0.65)] border border-white/15 shrink-0 group"
              >
                <img src={cover} alt="" className="w-full h-full object-cover transition-transform duration-500 group-hover:scale-105" />
              </div>
            )}

            <div className="flex-1 min-w-0 flex flex-col justify-center">
              {syncedLines.length > 0 ? (
                <div
                  ref={lyricsViewportRef}
                  style={{
                    maxHeight: `${lyricViewportMaxPx}px`,
                    maskImage: 'linear-gradient(to bottom, transparent 0%, black 22%, black 78%, transparent 100%)',
                    WebkitMaskImage: 'linear-gradient(to bottom, transparent 0%, black 22%, black 78%, transparent 100%)',
                  }}
                  className="sf-pip-lyrics-scroll overflow-y-auto py-8 space-y-2"
                >
                  {syncedLines.map((line, i) => {
                    const isActive = i === activeLineIdx;
                    const dist = Math.abs(i - activeLineIdx);
                    if (dist > 6 && activeLineIdx >= 0) return null;
                    return (
                      <p
                        key={`${currentTrack.id}-${i}`}
                        data-pip-line={i}
                        translate="no"
                        style={{
                          fontSize: `${isActive ? activeLyricPx : subLyricPx}px`,
                          opacity: isActive ? 1 : dist === 1 ? 0.56 : 0.28,
                          transform: isActive ? 'scale(1)' : 'scale(0.96)',
                          transformOrigin: artSide === 'right' ? 'right center' : 'left center',
                        }}
                        className={`sf-pip-lyric-line leading-snug ${
                          isActive
                            ? 'font-black text-white drop-shadow-[0_2px_8px_rgba(0,0,0,0.65)]'
                            : 'font-semibold text-white'
                        }`}
                      >
                        {line.text}
                      </p>
                    );
                  })}
                </div>
              ) : (
                <p className="text-xs font-medium text-white/60 leading-snug">
                  Sin letra disponible para esta canción.
                </p>
              )}
            </div>
          </div>
        ) : (
          <div className="flex-1" aria-hidden="true" />
        )}
      </div>

      {/* Bottom Controls Bar */}
      <div className="relative z-10 left-0 right-0 px-4 pt-2 pb-3.5 bg-gradient-to-t from-black/80 via-black/45 to-transparent shrink-0">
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

        {/* Fluid progress scrub bar */}
        <div onClick={seek} className="mt-2.5 h-3 flex items-center cursor-pointer group">
          <div className="w-full h-1 rounded-full bg-white/20 overflow-hidden">
            <div className="h-full bg-white group-hover:bg-[#1ed760] transition-colors will-change-[width]" style={{ width: `${pct}%` }} />
          </div>
        </div>
        <div className="flex justify-between text-[10.5px] text-white/60 tabular-nums">
          <span>{fmt(smoothMs)}</span>
          <span>{fmt(durationMs)}</span>
        </div>

        {/* Media Buttons: Shuffle, Previous, Play/Pause, Next, Repeat */}
        <div className="flex items-center justify-center gap-4 mt-1">
          <button
            onClick={toggleShuffle}
            className={`relative p-1.5 cursor-pointer active:scale-90 transition-colors ${isShuffleActive ? 'text-[#1ed760]' : 'text-white/70 hover:text-white'}`}
            title={shuffleMode === 'smart' ? 'Aleatorio inteligente activo' : isShuffleActive ? 'Desactivar aleatorio' : 'Activar aleatorio'}
            aria-label="Aleatorio"
          >
            <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor">
              <path d="M13.151.922a.75.75 0 1 0-1.06 1.06L13.109 3H11.16a3.75 3.75 0 0 0-2.873 1.34l-6.173 7.356A2.25 2.25 0 0 1 .39 12.5H0V14h.391a3.75 3.75 0 0 0 2.873-1.34l6.173-7.356a2.25 2.25 0 0 1 1.724-.804h1.947l-1.017 1.018a.75.75 0 0 0 1.06 1.06L15.98 3.75zM.391 3.5H0V2h.391c1.109 0 2.16.49 2.873 1.34L4.89 5.277l-.979 1.167-1.796-2.14A2.25 2.25 0 0 0 .39 3.5z" />
              <path d="m7.5 10.723.98-1.167.957 1.14a2.25 2.25 0 0 0 1.724.804h1.947l-1.017-1.018a.75.75 0 1 1 1.06-1.06l2.829 2.828-2.829 2.828a.75.75 0 1 1-1.06-1.06L13.109 13H11.16a3.75 3.75 0 0 1-2.873-1.34l-.787-.938z" />
            </svg>
            {isShuffleActive && <span className="absolute bottom-0 left-1/2 -translate-x-1/2 w-1 h-1 rounded-full bg-[#1ed760]" />}
          </button>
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
          <button
            onClick={toggleRepeat}
            className={`relative p-1.5 cursor-pointer active:scale-90 transition-colors ${repeatMode !== 'off' ? 'text-[#1ed760]' : 'text-white/70 hover:text-white'}`}
            title={repeatMode === 'one' ? 'Repetir una canción' : repeatMode === 'all' ? 'Repetir todo' : 'Activar repetir'}
            aria-label="Repetir"
          >
            {repeatMode === 'one' ? (
              <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor">
                <path d="M0 4.75A3.75 3.75 0 0 1 3.75 1h.75v1.5h-.75A2.25 2.25 0 0 0 1.5 4.75v5A2.25 2.25 0 0 0 3.75 12H5v1.5H3.75A3.75 3.75 0 0 1 0 9.75zM12.25 2.5a2.25 2.25 0 0 1 2.25 2.25v5A2.25 2.25 0 0 1 12.25 12h-1.5v1.5h1.5A3.75 3.75 0 0 0 16 9.75v-5A3.75 3.75 0 0 0 12.25 1h-1.5v1.5z" />
                <path d="M9.5 1.5H8V5h1.5V1.5zM8.5 11.25a.75.75 0 0 1 .75-.75h3.5a.75.75 0 0 1 .53 1.28l-2 2a.75.75 0 0 1-1.06-1.06l.72-.72H9.25a.75.75 0 0 1-.75-.75" />
                <path d="M7.5 10.5V5.5H6.2l-1.2.8v1.2l1.1-.7v3.7h1.4z" />
              </svg>
            ) : (
              <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor">
                <path d="M0 4.75A3.75 3.75 0 0 1 3.75 1h8.5A3.75 3.75 0 0 1 16 4.75v5a3.75 3.75 0 0 1-3.75 3.75H9.81l1.018 1.018a.75.75 0 1 1-1.06 1.06L6.939 12.75l2.829-2.828a.75.75 0 1 1 1.06 1.06L9.811 12h2.439a2.25 2.25 0 0 0 2.25-2.25v-5a2.25 2.25 0 0 0-2.25-2.25h-8.5A2.25 2.25 0 0 0 1.5 4.75v5A2.25 2.25 0 0 0 3.75 12H5v1.5H3.75A3.75 3.75 0 0 1 0 9.75z" />
              </svg>
            )}
            {repeatMode !== 'off' && <span className="absolute bottom-0 left-1/2 -translate-x-1/2 w-1 h-1 rounded-full bg-[#1ed760]" />}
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
