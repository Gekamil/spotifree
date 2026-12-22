import {MashupArtwork,mixSources} from '../common/MashupArtwork';
import React, { useState, useEffect, useRef } from 'react';
import { getArtistPicture } from '../../utils/artistImage';
import { MotionCover } from '../common/MotionCover';
import { useUIStore } from '../../store/useUIStore';
import { usePlayerStore } from '../../store/usePlayerStore';
import { useShallow } from 'zustand/react/shallow';
import { useSpotifyDataStore } from '../../store/useSpotifyDataStore';
import {
  PlayNativeIcon,
  AddTrackNativeIcon,
  CheckTrackNativeIcon,
  VideoSwitchNativeIcon,
  AudioSwitchNativeIcon,
  CloseNativeIcon,
} from '../icons/SpotifyNativeIcons';
import { SharedSessionPanel } from '../common/SharedSessionPanel';
import { toHDImage } from '../../utils/formatters';
import { buildTrackShareUrl } from '../../utils/shareLinks';
import { audioEngine } from '../../services/audioEngine';
import { fetchTrackCanvas } from '../../services/spotifyApi';
import { resolveVibrantColor, extractDominantColorFromImage } from '../../utils/spotifyColor';
import { parseTrackArtists } from '../../utils/trackArtists';
import { artistLibraryId, toggleFollowArtist } from '../../utils/artistFollow';
import {
  fetchLyricsUnified,
  parseEnhancedLyrics,
  getSynchronizedLyricProgress,
  getTrackLyricOffsetMs,
  setTrackLyricOffsetMs,
  clearTrackLyricOffsetMs,
  hasCustomTrackLyricOffset,
  syncLineToPlaybackMs,
  LYRIC_OFFSET_CHANGED_EVENT,
  type SyncedLine,
} from '../../utils/lyricsService';
import { showGlobalToast } from '../../utils/globalToast';
import { useKaraokeMode } from '../../utils/useKaraokeMode';
import { KaraokeMicButton } from '../common/KaraokeMicButton';
import { getTrackCoverUrl, resolveTrackCoversBatch, isPlaylistOrGenericCover } from '../../utils/trackCovers';
import { handleImageError, DEFAULT_FALLBACK_COVER } from '../../utils/imageFallback';
import { resolveSidebarArtistConcerts } from '../../services/artistTourService';
import { useSpotifreeMixes } from '../../services/spotifreeMixes';
import { useEffectiveLyricsDisplayMode } from '../../services/labsService';
import { MusicVideoCard } from '../common/MusicVideoCard';

const TRANSPARENT_VIDEO_POSTER =
  'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';

interface DesktopRightSidebarProps {
  onSelectPlaylistById?: (id: string, customName?: string, customImage?: string) => void;
}

// Fallback lyrics helper for offline or unindexed tracks
function getFallbackLyrics(title: string = '', artist: string = ''): string[] {
  const t = title.toLowerCase();
  const a = artist.toLowerCase();

  if (t.includes('better late') || (a.includes('romeo') && a.includes('prince'))) {
    return [
      'Yo te abro las puertas de mi corazón, sin miedo',
      'Así verás el cambio tan genuino en mi interior',
      'Le he gastado el tiempo a tu reloj',
      'Pero voy a luchar por ti aunque no quieras',
    ];
  }
  if (t.includes('rain') || a.includes('trueno')) {
    return [
      'Sigo en la mía pensando en los días de lluvia',
      'Caminando solo por la calle oscura',
      'La ciudad no duerme y yo tampoco',
      'Buscando una salida que me cure el corazón',
    ];
  }
  if (t.includes('dile que tú') || (a.includes('ozuna') && t.includes('quieres'))) {
    return [
      'Dile que tú me quieres, que no te importa lo que digan',
      'Que aunque ellos no quieran, nuestro amor sigue con vida',
      'Bebé, no le hagas caso a la gente',
      'Que lo nuestro es pa siempre',
    ];
  }
  if (t.includes('baile inolvidable') || (a.includes('bad bunny') && t.includes('baile'))) {
    return [
      'Bailando apretaíto en una esquina',
      'La noche se hace corta y la música combina',
      'Tú y yo pegados hasta el amanecer',
      'Un momento que nunca voy a olvidar',
    ];
  }
  if (t.includes('hecha pa') || a.includes('boza')) {
    return [
      'Tienes una mirada que me encanta baby',
      'Y un cuerpecito que mi mente envuelve',
      'Estás hecha pa mí, tú me resaltas',
      'Tú me dejas enrolar entre tus nalgas',
    ];
  }

  return [
    `Yo sé que sientes lo mismo al escuchar mi voz`,
    `Que el ritmo nos conecta cuando estamos los dos`,
    `No importa la distancia ni lo que diga el reloj`,
    `Esta canción la escribí solo pensando en tu amor`,
  ];
}

// Artist card of "Sonando ahora": the same for every artist. No invented listener numbers and
// no fixed photos: the song's cover until the artist's real photo arrives (getArtistPicture).
function getArtistInfo(artistName: string = '', fallbackImage?: string) {
  return {
    name: artistName || 'Artista',
    listeners: '',
    image: fallbackImage || '',
    bio: 'Toca para ver su perfil: canciones populares, álbumes y más.',
  };
}

/** Computer: "Escuchar juntos" in the right panel (same content as the phone's sheet) */
const SharedSessionSidebarView: React.FC<{ onClose: () => void }> = ({ onClose }) => (
  <div className="flex flex-col h-full overflow-hidden font-['SpotifyMixUI']">
    <div className="px-4 pt-4 pb-2 flex items-center justify-between shrink-0">
      <span className="font-bold text-[16px] text-white">Escuchar juntos</span>
      <button
        onClick={onClose}
        className="w-8 h-8 rounded-full flex items-center justify-center text-[#b3b3b3] hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
        title="Cerrar"
        aria-label="Cerrar"
      >
        <CloseNativeIcon size={16} />
      </button>
    </div>
    <div className="flex-1 overflow-y-auto px-4 pt-3 pb-6">
      <SharedSessionPanel surface="#121212" compact />
    </div>
  </div>
);

interface DesktopQueueSidebarViewProps {
  currentTrack: any;
  queue: any[];
  currentPlaylist?: any;
  coverOfTrack: (t: any) => string;
  hdCover: string;
  playTrack: (track: any, queue?: any[]) => void;
  onClose: () => void;
}

const DesktopQueueSidebarView: React.FC<DesktopQueueSidebarViewProps> = React.memo(({
  currentTrack,
  queue,
  currentPlaylist,
  coverOfTrack,
  hdCover,
  playTrack,
  onClose,
}) => {
  const [draggedQueueIndex, setDraggedQueueIndex] = useState<number | null>(null);
  const [dragOverQueueIndex, setDragOverQueueIndex] = useState<number | null>(null);
  const queueScrollRef = useRef<HTMLDivElement>(null);
  const lastScrollTopRef = useRef<number>(0);

  const currentTrackIndex = currentTrack ? queue.findIndex((t: any) => t.id === currentTrack.id) : -1;
  const upcomingQueue = currentTrackIndex >= 0 ? queue.slice(currentTrackIndex + 1) : queue;

  // Preserve scroll position across any store updates or reorders
  const handleScroll = (e: React.UIEvent<HTMLDivElement>) => {
    lastScrollTopRef.current = e.currentTarget.scrollTop;
  };

  useEffect(() => {
    if (queueScrollRef.current && Math.abs(queueScrollRef.current.scrollTop - lastScrollTopRef.current) > 2) {
      queueScrollRef.current.scrollTop = lastScrollTopRef.current;
    }
  });

  return (
    <div className="flex flex-col h-full overflow-hidden">
      {/* Header */}
      <div className="p-4 flex items-center justify-between border-b border-white/5 bg-[#121212] shrink-0">
        <h3 className="font-bold text-base text-white font-['SpotifyMixUI']">
          Cola de reproducción
        </h3>
        <button
          onClick={onClose}
          className="w-8 h-8 rounded-full flex items-center justify-center text-[#b3b3b3] hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
          title="Cerrar Cola"
        >
          <svg viewBox="0 0 16 16" width="16" height="16" fill="currentColor">
            <path d="M5.03 10.53a.75.75 0 1 1-1.06-1.06L5.44 8 3.97 6.53a.75.75 0 0 1 1.06-1.06l2 2a.75.75 0 0 1 0 1.06z" />
            <path d="M1 0a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1V1a1 1 0 0 0-1-1zm.5 1.5h8v13h-8zm13 13H11v-13h3.5z" />
          </svg>
        </button>
      </div>

      <div
        ref={queueScrollRef}
        onScroll={handleScroll}
        style={{ overflowAnchor: 'auto' }}
        className="flex-1 overflow-y-auto p-4 space-y-6 font-['SpotifyMixUI']"
      >
        {/* Section: Sonando */}
        <div>
          <h4 className="font-bold text-base text-white mb-3">Sonando</h4>
          {currentTrack ? (
            <div className="flex items-center gap-3 p-2.5 rounded-lg bg-white/[0.08] group cursor-pointer shadow transition-all duration-200 hover:bg-white/[0.12]">
              <img
                src={hdCover}
                alt={currentTrack.name}
                referrerPolicy="no-referrer"
                onError={handleImageError}
                className="w-12 h-12 rounded object-cover shadow shrink-0 bg-[#282828]"
              />
              <div className="min-w-0 flex-1">
                <p className="font-bold text-[#1ed760] truncate text-sm">
                  {currentTrack.name}
                </p>
                <p className="text-xs text-[#b3b3b3] truncate mt-0.5">
                  {parseTrackArtists(currentTrack.artists).map((a) => a.name).join(', ')}
                </p>
              </div>
            </div>
          ) : (
            <p className="text-sm text-[#b3b3b3] italic p-2">
              No hay ninguna canción reproduciéndose
            </p>
          )}
        </div>

        {/* Section: A continuación en la cola */}
        <div>
          <h4 className="font-bold text-base text-white mb-3">
            {currentPlaylist?.name ? `A continuación en: ${currentPlaylist.name}` : 'A continuación en la cola'}
          </h4>
          {upcomingQueue.length > 0 ? (
            <div className="space-y-1">
              {upcomingQueue.map((item: any, idx: number) => {
                const isDragging = draggedQueueIndex === idx;
                const isOver = dragOverQueueIndex === idx;
                const itemKey = item.queueId || `q-${item.id}-${idx}`;
                return (
                  <div
                    key={itemKey}
                    draggable
                    onDragStart={(e) => {
                      e.dataTransfer.setData('text/plain', String(idx));
                      e.dataTransfer.effectAllowed = 'move';
                      setDraggedQueueIndex(idx);
                    }}
                    onDragOver={(e) => {
                      e.preventDefault();
                      e.dataTransfer.dropEffect = 'move';
                      if (dragOverQueueIndex !== idx) {
                        setDragOverQueueIndex(idx);
                      }
                    }}
                    onDragLeave={() => {
                      if (dragOverQueueIndex === idx) setDragOverQueueIndex(null);
                    }}
                    onDragEnd={() => {
                      setDraggedQueueIndex(null);
                      setDragOverQueueIndex(null);
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      const fromIdx =
                        draggedQueueIndex !== null
                          ? draggedQueueIndex
                          : parseInt(e.dataTransfer.getData('text/plain'), 10);
                      setDraggedQueueIndex(null);
                      setDragOverQueueIndex(null);
                      if (!isNaN(fromIdx) && fromIdx !== idx) {
                        const baseOffset = currentTrackIndex >= 0 ? currentTrackIndex + 1 : 0;
                        usePlayerStore.getState().reorderQueue(baseOffset + fromIdx, baseOffset + idx);
                      }
                    }}
                    onClick={() => playTrack(item, queue)}
                    className={`flex items-center gap-3 p-2 rounded-lg cursor-grab active:cursor-grabbing transition-all duration-150 group relative select-none ${
                      isDragging
                        ? 'opacity-30 scale-95 bg-white/5'
                        : isOver
                        ? 'bg-[#1ed760]/20 border-t-2 border-[#1ed760]'
                        : 'hover:bg-white/10'
                    }`}
                    title="Arrastra para reordenar la cola · Clic para reproducir"
                  >
                    <div className="relative w-12 h-12 rounded overflow-hidden shrink-0 shadow bg-[#282828]">
                      <img
                        src={coverOfTrack(item)}
                        alt={item.name}
                        referrerPolicy="no-referrer"
                        onError={handleImageError}
                        loading="lazy"
                        decoding="async"
                        className="w-full h-full object-cover pointer-events-none"
                      />
                      <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity pointer-events-none">
                        <PlayNativeIcon size={16} className="text-white ml-0.5" />
                      </div>
                    </div>
                    <div className="min-w-0 flex-1 pointer-events-none">
                      <div className="flex items-center gap-1.5">
                        <p className="font-bold text-white group-hover:text-[#1ed760] truncate text-sm">
                          {item.name}
                          {item.isSmartRecommendation && <span className="ml-2 text-xs text-[#1ed760]">Recomendada</span>}
                        </p>
                      </div>
                      <p className="text-xs text-[#b3b3b3] truncate mt-0.5">
                        {parseTrackArtists(item.artists).map((a) => a.name).join(', ')}
                      </p>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="py-8 text-center text-[#b3b3b3] space-y-1">
              <p className="text-sm font-semibold text-white">
                No hay más canciones en la cola
              </p>
              <p className="text-xs opacity-75">
                Selecciona una lista para seguir escuchando.
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
});
DesktopQueueSidebarView.displayName = 'DesktopQueueSidebarView';

export const DesktopRightSidebar: React.FC<DesktopRightSidebarProps> = ({ onSelectPlaylistById }) => {
  const { activeRightSidebar, closeRightSidebar } = useUIStore();
  const { currentTrack, queue, currentContextId, currentContextName, playTrack, toggleLike, likedTrackIds } = usePlayerStore(
    useShallow((s) => ({
      currentTrack: s.currentTrack,
      queue: s.queue,
      currentContextId: s.currentContextId,
      currentContextName: s.currentContextName,
      playTrack: s.playTrack,
      toggleLike: s.toggleLike,
      likedTrackIds: s.likedTrackIds,
    }))
  );
  // Only subscribe to live audio ticker when viewing lyrics/now-playing to keep queue view rock-solid
  const progressMs = usePlayerStore((s) => (activeRightSidebar === 'lyrics' || activeRightSidebar === 'now-playing' ? s.progressMs : 0));
  const playlists = useSpotifyDataStore((s) => s.playlists);
  const playlistDetailsCache = useSpotifyDataStore((s) => s.playlistDetailsCache);
  const sfMixes = useSpotifreeMixes((s) => s.mixes);
  // "Seguir" puts the artist in Tu biblioteca (same as the artist page's button)
  const followArtistId = currentTrack?.artists?.[0]?.id;
  const followArtistName = currentTrack?.artists?.[0]?.name;
  const isFollowing = useSpotifyDataStore((s) => {
    const id = artistLibraryId(followArtistId, followArtistName);
    return !!id && s.playlists.some((p) => p.id === id);
  });
  const [isCanvasMode, setIsCanvasMode] = useState(false);
  const [canvasUrl, setCanvasUrl] = useState<string | null>(null);
  const [videoId, setVideoId] = useState<string | null>(null);
  const [officialVideoId, setOfficialVideoId] = useState<string | null>(null);

  // Real synchronized lyrics state
  const [syncedLyrics, setSyncedLyrics] = useState<SyncedLine[]>([]);
  const [plainLyrics, setPlainLyrics] = useState<string[]>([]);
  const [dominantColor, setDominantColor] = useState<string>('#5d1f00');
  const [syncPanelOpen, setSyncPanelOpen] = useState(false);
  const [, setLyricSyncVersion] = useState(0);
  const lyricsScrollRef = useRef<HTMLDivElement>(null);
  const karaoke = useKaraokeMode(currentTrack, activeRightSidebar === 'lyrics');
  const lyricsDisplayMode = useEffectiveLyricsDisplayMode();

  useEffect(() => {
    const onOffsetChange = () => setLyricSyncVersion((v) => v + 1);
    window.addEventListener(LYRIC_OFFSET_CHANGED_EVENT, onOffsetChange);
    return () => window.removeEventListener(LYRIC_OFFSET_CHANGED_EVENT, onOffsetChange);
  }, []);

  // Real track credits & upcoming tour concerts state
  const [trackCredits, setTrackCredits] = useState<Array<{ name: string; roles: string; isMain?: boolean }>>([]);
  const [trackConcerts, setTrackConcerts] = useState<Array<{ id: string; dateIso: string; monthShort: string; dayNum: string; weekdayTime: string; city: string; country?: string; venue: string; artistsText: string; url: string }>>([]);
  const [insightsLoading, setInsightsLoading] = useState(false);
  const [insightsModal, setInsightsModal] = useState<'none' | 'credits' | 'concerts'>('none');

  // Scroll state for NPV floating header (diffused vignette at top -> solid dark bar on scroll)
  const [npvScrollTop, setNpvScrollTop] = useState(0);
  const npvScrollRef = useRef<HTMLDivElement>(null);
  const npvLastClampedRef = useRef(0);
  const npvRafRef = useRef(0);

  const handleNpvScroll = (e: React.UIEvent<HTMLDivElement>) => {
    const el = e.currentTarget;
    if (npvRafRef.current) return;
    npvRafRef.current = requestAnimationFrame(() => {
      npvRafRef.current = 0;
      const next = el.scrollTop >= 80 ? 80 : Math.round(el.scrollTop);
      if (next !== npvLastClampedRef.current) {
        npvLastClampedRef.current = next;
        setNpvScrollTop(next);
      }
    });
  };

  useEffect(() => {
    setSyncPanelOpen(false);
    setInsightsModal('none');
    npvLastClampedRef.current = 0;
    setNpvScrollTop(0);
    if (npvScrollRef.current) npvScrollRef.current.scrollTop = 0;
  }, [currentTrack?.id, activeRightSidebar]);

  useEffect(() => {
    if (activeRightSidebar !== 'now-playing' || !currentTrack) return;
    const primary = currentTrack.artists?.[0]?.name || '';
    const title = currentTrack.name || '';
    if (!primary && !title) return;
    let cancelled = false;
    setTrackCredits([]);
    setTrackConcerts(resolveSidebarArtistConcerts(primary));
    setInsightsLoading(true);
    const params = new URLSearchParams({
      action: 'track-insights',
      artist: primary,
      title,
      trackId: currentTrack.id || '',
    });
    fetch(`/api/metadata?${params.toString()}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (cancelled || !data) return;
        if (Array.isArray(data.credits)) setTrackCredits(data.credits);
        if (Array.isArray(data.concerts) && data.concerts.length > 0) {
          setTrackConcerts(data.concerts);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setInsightsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeRightSidebar, currentTrack?.id]);

  // Resizable Right Sidebar State (Spotify Desktop Fidelity)
  const [sidebarWidth, setSidebarWidth] = useState<number>(() => {
    if (typeof window !== 'undefined') {
      try {
        const saved = window.localStorage.getItem('spotifree_right_sidebar_width');
        if (saved) {
          const parsed = parseInt(saved, 10);
          if (parsed >= 280 && parsed <= 520) return parsed;
        }
      } catch {}
    }
    return 360;
  });
  const [isResizing, setIsResizing] = useState(false);
  const startXRef = useRef<number>(0);
  const startWidthRef = useRef<number>(360);

  const handleResizeStart = (e: React.MouseEvent) => {
    e.preventDefault();
    setIsResizing(true);
    startXRef.current = e.clientX;
    startWidthRef.current = sidebarWidth;
  };

  useEffect(() => {
    if (!isResizing) return;

    const handleMouseMove = (e: MouseEvent) => {
      const deltaX = startXRef.current - e.clientX;
      const nextWidth = Math.min(520, Math.max(280, startWidthRef.current + deltaX));
      setSidebarWidth(nextWidth);
    };

    const handleMouseUp = () => {
      setIsResizing(false);
      try {
        window.localStorage.setItem('spotifree_right_sidebar_width', String(sidebarWidth));
      } catch {}
    };

    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    };
  }, [isResizing, sidebarWidth]);

  const currentTrackIndex = currentTrack ? queue.findIndex((t) => t.id === currentTrack.id) : -1;
  const upcomingQueue = currentTrackIndex >= 0 ? queue.slice(currentTrackIndex + 1) : queue;

  const [resolvedCoverMap, setResolvedCoverMap] = useState<Record<string, string>>({});

  useEffect(() => {
    const targets = [currentTrack, ...upcomingQueue.slice(0, 6)].filter((t): t is NonNullable<typeof t> => Boolean(t && t.id));
    if (targets.length === 0) return;
    let alive = true;
    resolveTrackCoversBatch(targets, undefined, (updates) => {
      if (!alive || updates.size === 0) return;
      setResolvedCoverMap((prev) => {
        const next = { ...prev };
        updates.forEach((url, id) => {
          if (url && !isPlaylistOrGenericCover(url)) next[id] = url;
        });
        return next;
      });
    }).catch(() => {});
    return () => {
      alive = false;
    };
  }, [currentTrack?.id, currentTrack?.album?.images?.[0]?.url, upcomingQueue.length, upcomingQueue[0]?.id]);

  const coverOfTrack = (t: any): string => {
    if (!t) return DEFAULT_FALLBACK_COVER;
    const raw =
      (t.id && resolvedCoverMap[t.id]) ||
      getTrackCoverUrl(t) ||
      (!isPlaylistOrGenericCover(t.album?.images?.[0]?.url) ? t.album?.images?.[0]?.url : undefined);
    return toHDImage(raw) || DEFAULT_FALLBACK_COVER;
  };

  const primaryArtist = currentTrack?.artists?.[0]?.name || '';
  const hdCover = currentTrack ? coverOfTrack(currentTrack) : DEFAULT_FALLBACK_COVER;
  const artistInfoBase = getArtistInfo(primaryArtist, hdCover !== DEFAULT_FALLBACK_COVER ? hdCover : '');
  // The artist's real photo (looked up, cached); some hard-coded links had stopped working
  const [artistPhoto, setArtistPhoto] = useState<string | null>(null);
  const [artistPhotoFailed, setArtistPhotoFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    setArtistPhoto(null);
    setArtistPhotoFailed(false);
    if (!primaryArtist) return;
    getArtistPicture(primaryArtist)
      .then((url) => {
        if (alive && url) setArtistPhoto(url);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [primaryArtist]);
  const artistInfo = {
    ...artistInfoBase,
    image: (!artistPhotoFailed && artistPhoto) || artistInfoBase.image || hdCover || DEFAULT_FALLBACK_COVER,
  };

  // Extract real dynamic dominant artwork color with seamless gradient
  useEffect(() => {
    let cancelled = false;
    if (!currentTrack) {
      setDominantColor('#5d1f00');
      return;
    }
    const coverUrl = (hdCover !== DEFAULT_FALLBACK_COVER ? hdCover : '') || currentTrack.album?.images?.[0]?.url;
    if (coverUrl && !coverUrl.includes('liked-songs') && !coverUrl.startsWith('data:image/svg+xml')) {
      extractDominantColorFromImage(coverUrl).then((hex) => {
        if (!cancelled && hex) {
          setDominantColor(hex);
        } else if (!cancelled) {
          setDominantColor(resolveVibrantColor(currentTrack.id, currentTrack.name));
        }
      });
    } else {
      setDominantColor(resolveVibrantColor(currentTrack.id, currentTrack.name));
    }
    return () => {
      cancelled = true;
    };
  }, [currentTrack?.id, hdCover]);

  useEffect(() => {
    const onCanvasVisibilityChanged = (e: Event) => {
      const hidden = Boolean((e as CustomEvent)?.detail?.hidden);
      setIsCanvasMode(!hidden && Boolean(canvasUrl));
    };
    window.addEventListener('spotifree:canvas-visibility-changed', onCanvasVisibilityChanged);
    return () => window.removeEventListener('spotifree:canvas-visibility-changed', onCanvasVisibilityChanged);
  }, [canvasUrl]);

  // Resolve videoId & canvas
  useEffect(() => {
    if (activeRightSidebar !== 'now-playing') return;
    let cancelled = false;
    let vidPollInterval: any;
    if (currentTrack) {
      // Reset canvas state immediately on track change to prevent state leakage
      setIsCanvasMode(false);
      setCanvasUrl(null);

      // Fetch Spotify Canvas video loop dynamically for any track (including searched Deezer/iTunes tracks)
      if (!mixSources(currentTrack)) fetchTrackCanvas(currentTrack.id, currentTrack.name, currentTrack.artists?.[0]?.name).then((cUrl) => {
        if (!cancelled) {
          if (cUrl) {
            const prefHidden = typeof window !== 'undefined' && window.localStorage.getItem('spotifree_hide_canvas') === 'true';
            setCanvasUrl(cUrl);
            setIsCanvasMode(!prefHidden);
          } else {
            setCanvasUrl(null);
            setIsCanvasMode(false);
          }
        }
      });

      const q = `${currentTrack.name} ${currentTrack.artists?.[0]?.name || ''}`.trim();
      const checkAndSetVid = () => {
        const cVid = audioEngine.getCurrentVideoId();
        if (cVid && !cancelled) {
          setVideoId(cVid);
          setOfficialVideoId((prev) => prev || cVid);
        }
      };
      checkAndSetVid();
      vidPollInterval = setInterval(checkAndSetVid, 800);

      audioEngine.resolveVideoIdForTrack(q, currentTrack.id).then((vid) => {
        if (!cancelled && vid) {
          setVideoId(vid);
          setOfficialVideoId((prev) => prev || vid);
        }
      });

      // Search official music video / videoclip
      const cleanTitle = currentTrack.name
        .replace(/\s*\(.*?\)/g, '')
        .replace(/\s*\[.*?\]/g, '')
        .trim();
      const cleanArtist = (currentTrack.artists?.[0]?.name || '').replace(/feat\..*$/i, '').trim();
      const clipQuery = `${cleanTitle} ${cleanArtist} official music video`;
      audioEngine.resolveVideoIdForTrack(clipQuery, `clip-${currentTrack.id}`).then((clipVid) => {
        if (!cancelled && clipVid) setOfficialVideoId(clipVid);
      });
    }
    return () => {
      cancelled = true;
      if (typeof vidPollInterval !== 'undefined') clearInterval(vidPollInterval);
    };
  }, [currentTrack?.id, currentTrack?.name]);

  const lyricsFetchMetaRef = useRef<{ trackKey: string; durSec: number }>({ trackKey: '', durSec: 0 });
  const settledDurSec =
    progressMs >= 0 && currentTrack?.duration_ms && currentTrack.duration_ms > 35000
      ? Math.round(currentTrack.duration_ms / 1000)
      : 0;
  const storeDurMs = usePlayerStore((s) => s.durationMs);
  const effectiveLyricsDurSec =
    storeDurMs > 35000 ? Math.round(storeDurMs / 1000) : settledDurSec;

  // Fetch real synced lyrics from /api/lyrics whenever current track or settled duration changes
  useEffect(() => {
    if (activeRightSidebar !== 'lyrics' && activeRightSidebar !== 'now-playing') return;
    if (!currentTrack) {
      lyricsFetchMetaRef.current = { trackKey: '', durSec: 0 };
      setSyncedLyrics([]);
      setPlainLyrics([]);
      return;
    }

    const trackKey = `${currentTrack.id || ''}::${currentTrack.name || ''}`;
    const prev = lyricsFetchMetaRef.current;
    const isNewTrack = prev.trackKey !== trackKey;
    const durChangedMaterially =
      effectiveLyricsDurSec > 35 &&
      (prev.durSec <= 0 || Math.abs(effectiveLyricsDurSec - prev.durSec) >= 12);
    if (!isNewTrack && !durChangedMaterially) return;

    lyricsFetchMetaRef.current = { trackKey, durSec: effectiveLyricsDurSec };
    let cancelled = false;
    const title = currentTrack.name || '';
    const artist = currentTrack.artists?.[0]?.name || '';

    const parseLyricsData = (data: any) => {
      if (data && data.syncedLyrics) {
        const lines = parseEnhancedLyrics(data.syncedLyrics);
        if (lines.length > 0) {
          setSyncedLyrics(lines);
          setPlainLyrics([]);
          return true;
        }
      }
      if (data && data.plainLyrics) {
        const plain = data.plainLyrics.split('\n').map((l: string) => l.trim()).filter(Boolean);
        if (plain.length > 0) {
          setPlainLyrics(plain);
          setSyncedLyrics([]);
          return true;
        }
      }
      return false;
    };

    const durSec = effectiveLyricsDurSec > 0 ? effectiveLyricsDurSec : undefined;
    fetchLyricsUnified(title, artist, durSec, {
      trackId: currentTrack.id,
      isKaraoke: karaoke.active,
    })
      .then((data) => {
        if (cancelled) return;
        if (parseLyricsData(data)) return;
        if (isNewTrack) {
          setSyncedLyrics([]);
          setPlainLyrics(getFallbackLyrics(title, artist));
        }
      })
      .catch(() => {
        if (!cancelled && isNewTrack) {
          setSyncedLyrics([]);
          setPlainLyrics(getFallbackLyrics(title, artist));
        }
      });

    return () => {
      cancelled = true;
    };
  }, [currentTrack?.id, currentTrack?.name, primaryArtist, effectiveLyricsDurSec, activeRightSidebar]);

  // Compute active synced lyric line with calibrated vocal lead for human timing sync
  const syncProgress = getSynchronizedLyricProgress(progressMs, currentTrack?.duration_ms, {
    track: currentTrack,
    isKaraoke: karaoke.active,
  });
  const currentOffsetMs = getTrackLyricOffsetMs(currentTrack, karaoke.active);
  const hasCustomOffset = hasCustomTrackLyricOffset(currentTrack, karaoke.active);
  const formattedOffsetSec = `${currentOffsetMs >= 0 ? '+' : ''}${(currentOffsetMs / 1000).toFixed(1)} s`;
  const activeLineIndex = syncedLyrics.length > 0
    ? syncedLyrics.reduce((acc, line, idx) => (line.timeMs <= syncProgress ? idx : acc), -1)
    : -1;

  // Auto-scroll lyrics view to active line
  useEffect(() => {
    if (activeRightSidebar === 'lyrics' && lyricsScrollRef.current && activeLineIndex >= 0) {
      const activeEl = lyricsScrollRef.current.querySelector(`[data-line-index="${activeLineIndex}"]`);
      if (activeEl) {
        activeEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    }
  }, [activeLineIndex, activeRightSidebar]);

  const isLiked = currentTrack ? likedTrackIds.includes(currentTrack.id) : false;

  // Resolve active context playlist/album/mix dynamically (handles cross-device sync & playlist switches)
  const resolvedContextId = currentContextId || (currentTrack as any)?.playlistId || null;
  const currentPlaylist =
    (resolvedContextId
      ? playlists.find((p) => p.id === resolvedContextId) ||
        playlistDetailsCache?.[resolvedContextId] ||
        sfMixes.find((m) => m.id === resolvedContextId)
      : undefined) ||
    playlists.find((p) => (currentTrack as any)?.playlistId === p.id || p.tracks?.items?.some((t) => t.id === currentTrack?.id));
  const contextTargetId = currentPlaylist?.id || resolvedContextId;
  const contextTitle = currentPlaylist?.name || currentContextName || currentTrack?.album?.name || primaryArtist || 'Spotifree';

  const handleArtistClick = (artistName: string, artistId?: string) => {
    const id = artistId || artistName.toLowerCase().replace(/[\s&]+/g, '-');
    if (onSelectPlaylistById) {
      onSelectPlaylistById(`art-${id}`, artistName, artistInfo.image);
    } else {
      useUIStore.getState().setActiveMainTab('playlist');
    }
  };

  const isVisible = activeRightSidebar !== 'none';

  return (
    <aside
      aria-label={activeRightSidebar === 'queue' ? 'Cola de reproducción' : 'Vista Sonando'}
      id="Desktop_PanelContainer_Id"
      style={{ width: isVisible ? `min(${sidebarWidth}px, 30vw)` : 0 }}
      className={`h-full bg-[#121212] rounded-lg flex flex-col shrink-0 select-none overflow-hidden relative ${
        isResizing ? '' : 'transition-[width,margin,opacity,transform] duration-200 ease-[cubic-bezier(0.3,0,0,1)]'
      } ${
        isVisible
          ? 'mr-2 border border-white/5 opacity-100 translate-x-0'
          : 'w-0 mr-0 border-0 opacity-0 pointer-events-none translate-x-6'
      }`}
    >
      {/* Resizable Left Edge Drag Handle */}
      {isVisible && (
        <div
          onMouseDown={handleResizeStart}
          className="absolute top-0 bottom-0 left-0 w-2.5 -ml-1 cursor-col-resize z-50 hover:bg-[#1ed760]/40 transition-colors group select-none"
          title="Arrastra para cambiar el tamaño"
        >
          <div className="w-[2px] h-full mx-auto bg-transparent group-hover:bg-[#1ed760] transition-colors" />
        </div>
      )}
      {/* 1. NOW PLAYING VIEW (NPV) MODE */}
      {activeRightSidebar === 'now-playing' && (() => {
        const headerBackdropOpacity = Math.min(1, Math.max(0, (npvScrollTop - 12) / 60));
        const isNpvHeaderPinned = npvScrollTop > 24;
        return (
        <div className="flex flex-col h-full overflow-hidden relative group/npv">
          {/* Pinned Floating Top Header: diffused scrim at top -> solid dark #121212 bar on scroll */}
          <div
            style={{
              backgroundColor: `rgba(18, 18, 18, ${headerBackdropOpacity})`,
            }}
            className={`absolute inset-x-0 top-0 z-40 h-[52px] px-4 flex items-center justify-between gap-2 transition-[background-color,box-shadow,border-color] duration-300 ${
              isNpvHeaderPinned
                ? 'border-b border-white/[0.06] shadow-[0_6px_18px_rgba(0,0,0,0.45)]'
                : 'bg-gradient-to-b from-black/60 via-black/20 to-transparent'
            }`}
          >
            <div className="flex items-center min-w-0">
              {/* Collapse Sidebar Button [>|] — visible on hover or when pinned over black bar */}
              <button
                onClick={closeRightSidebar}
                className={`w-7 h-7 rounded-full flex items-center justify-center text-white/85 hover:text-white hover:bg-black/40 transition-all duration-300 ease-out shrink-0 cursor-pointer ${
                  isNpvHeaderPinned
                    ? 'ml-0 mr-2 opacity-100 translate-x-0 pointer-events-auto'
                    : '-ml-8 opacity-0 -translate-x-2 pointer-events-none group-hover/npv:ml-0 group-hover/npv:mr-2 group-hover/npv:opacity-100 group-hover/npv:translate-x-0 group-hover/npv:pointer-events-auto'
                }`}
                aria-label="Ocultar la vista Sonando"
                title="Ocultar la vista Sonando"
              >
                <svg viewBox="0 0 16 16" width="16" height="16" fill="currentColor">
                  <path d="M5.03 10.53a.75.75 0 1 1-1.06-1.06L5.44 8 3.97 6.53a.75.75 0 0 1 1.06-1.06l2 2a.75.75 0 0 1 0 1.06z" />
                  <path d="M1 0a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1V1a1 1 0 0 0-1-1zm.5 1.5h8v13h-8zm13 13H11v-13h3.5z" />
                </svg>
              </button>

              <span
                onClick={() => contextTargetId && onSelectPlaylistById?.(contextTargetId, contextTitle, currentPlaylist?.images?.[0]?.url)}
                className="font-bold text-[15px] text-white truncate hover:underline cursor-pointer font-['SpotifyMixUI'] drop-shadow-[0_1px_6px_rgba(0,0,0,0.65)] transition-all duration-300"
              >
                {contextTitle}
              </span>
            </div>

            {/* Top-Right Actions: Share Playlist, (...) More options & Expand — visible on hover or when pinned */}
            <div
              className={`flex items-center gap-1 shrink-0 transition-all duration-300 ease-out ${
                isNpvHeaderPinned
                  ? 'opacity-100 translate-y-0 pointer-events-auto'
                  : 'opacity-0 translate-y-1 pointer-events-none group-hover/npv:opacity-100 group-hover/npv:translate-y-0 group-hover/npv:pointer-events-auto'
              }`}
            >
              {(currentPlaylist?.id || (currentTrack as any)?.playlistId) && (
                <button
                  onClick={async (e) => {
                    e.stopPropagation();
                    const plId = currentPlaylist?.id || (currentTrack as any)?.playlistId;
                    if (!plId) return;
                    const { createPlaylistShareLink } = await import('../../services/sharedPlaylists');
                    const shareUrl = await createPlaylistShareLink(plId).catch(() => buildTrackShareUrl(currentTrack?.id || '', plId));
                    try {
                      await navigator.clipboard.writeText(shareUrl);
                      showGlobalToast('Enlace de la playlist copiado');
                    } catch {
                      showGlobalToast(shareUrl);
                    }
                  }}
                  className="w-8 h-8 rounded-full flex items-center justify-center text-white/85 hover:text-white hover:bg-black/40 transition-colors cursor-pointer"
                  title="Compartir enlace de la playlist"
                  aria-label="Compartir enlace de la playlist"
                >
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8" />
                    <polyline points="16 6 12 2 8 6" />
                    <line x1="12" y1="2" x2="12" y2="15" />
                  </svg>
                </button>
              )}
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  if (!currentTrack) return;
                  const r = e.currentTarget.getBoundingClientRect();
                  useUIStore.getState().openContextMenu(Math.max(8, r.right - 286), r.bottom + 6, currentTrack.id, (currentTrack as any).playlistId);
                }}
                className="w-8 h-8 rounded-full flex items-center justify-center text-white/85 hover:text-white hover:bg-black/40 transition-colors cursor-pointer"
                title="Más opciones"
                aria-label="Más opciones"
              >
                <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor">
                  <path d="M4.5 13.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3m15 0a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3m-7.5 0a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3" />
                </svg>
              </button>
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  if (!document.fullscreenElement) {
                    document.documentElement.requestFullscreen?.().catch(() => {
                      useUIStore.getState().toggleRightSidebar('lyrics');
                    });
                  } else {
                    document.exitFullscreen?.().catch(() => {});
                  }
                }}
                className="w-8 h-8 rounded-full flex items-center justify-center text-white/85 hover:text-white hover:bg-black/40 transition-colors cursor-pointer"
                title="Pantalla completa"
                aria-label="Pantalla completa"
              >
                <svg width="15" height="15" viewBox="0 0 16 16" fill="currentColor">
                  <path d="M6.53 9.47a.75.75 0 0 1 0 1.06l-2.72 2.72h1.018a.75.75 0 0 1 0 1.5H1.25v-3.579a.75.75 0 0 1 1.5 0v1.018l2.72-2.72a.75.75 0 0 1 1.06 0zm2.94-2.94a.75.75 0 0 1 0-1.06l2.72-2.72h-1.018a.75.75 0 1 1 0-1.5h3.578v3.579a.75.75 0 0 1-1.5 0V3.81l-2.72 2.72a.75.75 0 0 1-1.06 0z" />
                </svg>
              </button>
            </div>
          </div>

          {/* Scrollable Content Body with Full-Bleed Edge-to-Edge Hero */}
          <div
            ref={npvScrollRef}
            onScroll={handleNpvScroll}
            className="flex-1 overflow-y-auto overscroll-y-contain pb-4 space-y-4 font-['SpotifyMixUI']"
          >
            {/* 1. Full-Bleed Edge-to-Edge Album Artwork / Canvas with Hover Illumination & Controls */}
            <div className="w-full min-h-[450px] h-[62vh] max-h-[600px] overflow-hidden bg-[#181818] relative">
              {/* Canvas video with smooth fade */}
              <div className={`absolute inset-0 transition-all duration-700 ease-in-out group-hover/npv:brightness-110 ${
                isCanvasMode && canvasUrl ? 'opacity-100 z-10' : 'opacity-0 pointer-events-none z-0'
              }`}>
                {canvasUrl && (
                  <video
                    key={canvasUrl}
                    src={canvasUrl}
                    poster={hdCover || TRANSPARENT_VIDEO_POSTER}
                    autoPlay
                    loop
                    muted
                    playsInline
                    className="w-full h-full object-cover"
                  />
                )}
              </div>

              {/* Cover Image with smooth fade, subtle hover zoom & illumination */}
              {currentTrack && mixSources(currentTrack) ? <MashupArtwork key={currentTrack.id} track={currentTrack} video/> : <MotionCover
                track={currentTrack}
                src={hdCover}
                alt={currentTrack?.name || 'Portada'}
                onImgError={handleImageError}
                className={`w-full h-full transition-all duration-700 ease-in-out group-hover/npv:scale-[1.03] group-hover/npv:brightness-110 ${
                  isCanvasMode && canvasUrl ? 'opacity-0 scale-95' : 'opacity-100 scale-100'
                }`}
              />}

              {/* Subtle Top Scrim + Hover Illumination Sheen */}
              <div className="absolute inset-x-0 top-0 h-24 bg-gradient-to-b from-black/55 via-black/15 to-transparent pointer-events-none z-20 transition-opacity duration-300" />
              <div className="absolute inset-0 bg-white/[0.06] opacity-0 group-hover/npv:opacity-100 transition-opacity duration-500 pointer-events-none z-20" />

              {/* Bottom Rich Gradient Bleed + Floating Switch Pill + Track Title / Artists / Hover Share + Like */}
              <div className="absolute inset-x-0 bottom-0 z-30 pt-24 pb-4 px-4 bg-gradient-to-t from-[#121212] via-[#121212]/80 to-transparent flex flex-col gap-3">
                {canvasUrl && (
                  <div className="flex items-center">
                    <button
                      onClick={() => setIsCanvasMode(!isCanvasMode)}
                      className="flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#181818]/85 hover:bg-[#282828] backdrop-blur-md text-xs font-bold text-white transition-all active:scale-95 cursor-pointer border border-white/15 shadow-lg"
                    >
                      {isCanvasMode ? (
                        <>
                          <AudioSwitchNativeIcon size={14} className="text-[#1ed760]" />
                          <span>Cambiar a carátula</span>
                        </>
                      ) : (
                        <>
                          <VideoSwitchNativeIcon size={14} className="text-white" />
                          <span>Cambiar a vídeo</span>
                        </>
                      )}
                    </button>
                  </div>
                )}

                {/* Track Title + Clickable Artists + Hover Share + Add/Checked Button */}
                <div className="flex items-end justify-between gap-2.5">
                  <div className="min-w-0 flex-1">
                    <h2 className="text-[22px] font-black text-white leading-tight font-['SpotifyMixUITitle'] truncate hover:underline cursor-pointer drop-shadow-sm">
                      {currentTrack?.name || 'Selecciona una canción'}
                    </h2>
                    <div className="text-[14px] text-[#b3b3b3] mt-0.5 truncate">
                      {(() => {
                        const parsed = parseTrackArtists(currentTrack?.artists);
                        return parsed.map((artist, idx) => (
                          <span
                            key={artist.id || idx}
                            onClick={() => handleArtistClick(artist.name, artist.id)}
                            className="hover:underline hover:text-white cursor-pointer"
                          >
                            {artist.name}
                            {idx < parsed.length - 1 ? ', ' : ''}
                          </span>
                        ));
                      })()}
                    </div>
                  </div>

                  {currentTrack && (
                    <div className="flex items-center gap-1 shrink-0 pb-0.5">
                      {/* Copy Link / Share button — animates in left of (+) on hover */}
                      <button
                        onClick={async (e) => {
                          e.stopPropagation();
                          const shareUrl = buildTrackShareUrl(
                            currentTrack.id,
                            (currentTrack as any)?.playlistId || currentPlaylist?.id
                          );
                          try {
                            await navigator.clipboard.writeText(shareUrl);
                            showGlobalToast('Enlace copiado al portapapeles');
                          } catch {
                            showGlobalToast(shareUrl);
                          }
                        }}
                        className="p-1.5 text-white/80 hover:text-white hover:scale-105 opacity-0 translate-x-2 pointer-events-none group-hover/npv:opacity-100 group-hover/npv:translate-x-0 group-hover/npv:pointer-events-auto transition-all duration-300 ease-out cursor-pointer"
                        title="Copiar enlace de la canción"
                        aria-label="Copiar enlace de la canción"
                      >
                        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
                          <path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8" />
                          <polyline points="16 6 12 2 8 6" />
                          <line x1="12" y1="2" x2="12" y2="15" />
                        </svg>
                      </button>

                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          if (!isLiked) {
                            toggleLike(currentTrack.id, currentTrack);
                          }
                          useUIStore.getState().openAddToPlaylistModal(currentTrack);
                        }}
                        className={`p-1.5 transition-transform active:scale-90 shrink-0 cursor-pointer ${
                          isLiked ? 'text-[#1ed760]' : 'text-[#b3b3b3] hover:text-white'
                        }`}
                        title={isLiked ? 'Añadida a tus playlists' : 'Añadir a playlist'}
                      >
                        {isLiked ? (
                          <CheckTrackNativeIcon size={22} className="text-[#1ed760]" />
                        ) : (
                          <AddTrackNativeIcon size={22} />
                        )}
                      </button>
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Inner Padded Cards Section */}
            <div className="px-4 space-y-4">
            {/* 3. Real Synced Lyrics Preview (Dynamically updating with playback and matching artwork color) */}
            <div
              style={{
                background: `linear-gradient(135deg, ${dominantColor}f0 0%, ${dominantColor}99 65%, rgba(18, 18, 18, 0.9) 100%)`,
                transition: 'background 0.8s ease-in-out, background-color 0.8s ease-in-out',
              }}
              className="rounded-xl p-4 text-white space-y-2 relative shadow-lg overflow-hidden transition-all duration-300 border border-white/10"
            >
              <div className="flex items-center justify-between">
                <span className="font-bold text-sm tracking-tight text-white">
                  Vista previa de la letra
                </span>
              </div>

              <div className="space-y-1.5 pt-1 min-h-[96px]">
                {syncedLyrics.length > 0 ? (
                  (() => {
                    const displayStart = Math.max(0, activeLineIndex >= 0 ? activeLineIndex : 0);
                    const previewSlice = syncedLyrics.slice(displayStart, displayStart + 4);
                    return previewSlice.map((line, idx) => {
                      const isCurrent = displayStart + idx === activeLineIndex;
                      return (
                        <p
                          key={`preview-${displayStart + idx}-${line.timeMs}`}
                          translate="no"
                          className={`leading-snug tracking-tight transition-all duration-300 ${
                            isCurrent
                              ? lyricsDisplayMode === 'line'
                                ? 'font-bold text-[18px] text-white'
                                : 'font-black text-[18px] text-white scale-101'
                              : 'font-bold text-[16px] text-white/50'
                          }`}
                        >
                          {lyricsDisplayMode === 'word' && isCurrent && line.words.length > 0 ? (
                            line.words.map((w, wIdx) => {
                              const vocalMs = syncProgress;
                              const isSung = vocalMs >= w.timeMs;
                              const isCurrentWord = isSung && (wIdx === line.words.length - 1 || vocalMs < (line.words[wIdx + 1]?.timeMs || Infinity));
                              return (
                                <span
                                  key={`pw-${displayStart + idx}-${wIdx}`}
                                  className={`transition-all duration-150 ${
                                    isCurrentWord
                                      ? 'text-white font-black drop-shadow-[0_2px_10px_rgba(255,255,255,0.9)] scale-105 inline-block'
                                      : isSung
                                      ? 'text-white/95 font-bold'
                                      : 'text-white/40 font-bold'
                                  }`}
                                >
                                  {w.text}
                                </span>
                              );
                            })
                          ) : (
                            line.text
                          )}
                        </p>
                      );
                    });
                  })()
                ) : plainLyrics.length > 0 ? (
                  plainLyrics.slice(0, 4).map((line, idx) => (
                    <p
                      key={`preview-plain-${idx}`}
                      translate="no"
                      className={`font-bold text-[16px] leading-snug tracking-tight ${
                        idx === 0 ? 'text-white font-black text-[18px]' : 'text-white/60'
                      }`}
                    >
                      {line}
                    </p>
                  ))
                ) : (
                  <p className="text-white/60 text-sm italic">Cargando letra sincronizada...</p>
                )}
              </div>

              <div className="flex justify-end pt-1">
                <button
                  onClick={() => useUIStore.getState().toggleRightSidebar('lyrics')}
                  className="px-4 py-1.5 rounded-full bg-white text-black text-xs font-bold hover:scale-105 hover:bg-[#f0f0f0] active:scale-95 transition-all shadow-md cursor-pointer"
                >
                  Mostrar más
                </button>
              </div>
            </div>

            {/* 4. "Información sobre el artista" (Clickable to open Artist profile) */}
            <div
              onClick={() => handleArtistClick(artistInfo.name, currentTrack?.artists?.[0]?.id)}
              className="rounded-xl overflow-hidden bg-[#1f1f1f] shadow-lg relative group cursor-pointer hover:bg-[#252525] transition-colors"
            >
              <div className="relative h-44 w-full overflow-hidden bg-[#282828]">
                {artistInfo.image ? (
                  <img
                    key={artistInfo.image}
                    src={toHDImage(artistInfo.image)}
                    alt={artistInfo.name}
                    referrerPolicy="no-referrer"
                    onError={(e) => {
                      // Broken photo: fall back to the song's cover (never a broken-image icon)
                      if (artistPhoto && !artistPhotoFailed) setArtistPhotoFailed(true);
                      else if (hdCover && (e.currentTarget as HTMLImageElement).src !== hdCover) (e.currentTarget as HTMLImageElement).src = hdCover;
                      else handleImageError(e);
                    }}
                    className="w-full h-full object-cover object-top group-hover:scale-104 transition-transform duration-500"
                  />
                ) : null}
                <div className="absolute inset-0 bg-gradient-to-t from-[#1f1f1f] via-transparent to-transparent" />
                <span className="absolute top-3 left-3 text-xs font-bold text-white bg-black/60 backdrop-blur-sm px-2.5 py-1 rounded">
                  Información sobre el artista
                </span>
              </div>

              <div className="p-4 pt-1 space-y-3">
                <div className="flex items-center justify-between">
                  <div>
                    <h4 className="font-bold text-lg text-white hover:underline cursor-pointer">
                      {artistInfo.name}
                    </h4>
                    {artistInfo.listeners && (
                      <p className="text-xs text-[#b3b3b3] mt-0.5">
                        {artistInfo.listeners}
                      </p>
                    )}
                  </div>
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      if (followArtistName) toggleFollowArtist({ id: followArtistId, name: followArtistName, image: artistInfo.image || undefined });
                    }}
                    className="border border-white/30 hover:border-white rounded-full px-4 py-1 text-xs font-bold text-white transition-all hover:scale-104 active:scale-95 cursor-pointer"
                  >
                    {isFollowing ? 'Siguiendo' : 'Seguir'}
                  </button>
                </div>

                <p className="text-xs text-[#b3b3b3] line-clamp-3 leading-relaxed">
                  {artistInfo.bio}
                </p>
              </div>
            </div>

            {/* 5. "Créditos" (Real writers/producers + Principal artist with Follow button) */}
            <div className="rounded-xl p-4 bg-[#1f1f1f] space-y-3.5 shadow-lg">
              <div className="flex items-center justify-between">
                <h3 className="font-bold text-[15px] text-white">Créditos</h3>
                <button
                  type="button"
                  onClick={() => setInsightsModal('credits')}
                  className="text-xs font-semibold text-[#b3b3b3] hover:text-white hover:underline cursor-pointer"
                >
                  Mostrar todos
                </button>
              </div>

              <div className="space-y-3 text-xs">
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p
                      onClick={() => handleArtistClick(primaryArtist, currentTrack?.artists?.[0]?.id)}
                      className="font-bold text-[14px] text-white hover:underline cursor-pointer truncate"
                    >
                      {primaryArtist}
                    </p>
                    <p className="text-[#b3b3b3] mt-0.5">Artista Principal</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      if (followArtistName) {
                        toggleFollowArtist({ id: followArtistId, name: followArtistName, image: artistInfo.image || undefined });
                      }
                    }}
                    className="border border-white/30 hover:border-white rounded-full px-3.5 py-1 text-xs font-bold text-white transition-all hover:scale-104 active:scale-95 shrink-0 cursor-pointer"
                  >
                    {isFollowing ? 'Siguiendo' : 'Seguir'}
                  </button>
                </div>

                {(() => {
                  const nonMainCredits = trackCredits.filter((c) => c.name.toLowerCase() !== primaryArtist.toLowerCase());
                  if (nonMainCredits.length > 0) {
                    return nonMainCredits.slice(0, 2).map((c) => (
                      <div key={c.name} className="min-w-0">
                        <p className="font-bold text-[14px] text-white truncate">{c.name}</p>
                        <p className="text-[#b3b3b3] mt-0.5 truncate">{c.roles}</p>
                      </div>
                    ));
                  }
                  const featured = (currentTrack?.artists || []).slice(1, 3);
                  if (featured.length > 0) {
                    return featured.map((art, idx) => (
                      <div key={art.id || idx} className="min-w-0">
                        <p
                          onClick={() => handleArtistClick(art.name, art.id)}
                          className="font-bold text-[14px] text-white hover:underline cursor-pointer truncate"
                        >
                          {art.name}
                        </p>
                        <p className="text-[#b3b3b3] mt-0.5">Artista invitado/a</p>
                      </div>
                    ));
                  }
                  return null;
                })()}
              </div>
            </div>

            {/* 5b. "De gira" (Real upcoming tour dates from Songkick, always cleanly surfaced) */}
            {currentTrack && (!insightsLoading || trackConcerts.length > 0) && (
              <div className="rounded-xl p-4 bg-[#1f1f1f] space-y-3.5 shadow-lg">
                <div className="flex items-center justify-between">
                  <h3 className="font-bold text-[15px] text-white">De gira</h3>
                  {trackConcerts.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setInsightsModal('concerts')}
                      className="text-xs font-semibold text-[#b3b3b3] hover:text-white hover:underline cursor-pointer"
                    >
                      Mostrar todos
                    </button>
                  )}
                </div>

                {trackConcerts.length > 0 ? (
                  <div className="space-y-3">
                    {trackConcerts.slice(0, 2).map((ev) => (
                      <a
                        key={ev.id}
                        href={ev.url || undefined}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex items-center gap-3 p-1.5 -mx-1.5 rounded-lg hover:bg-white/[0.07] transition-colors cursor-pointer group/tour"
                      >
                        <div className="w-12 h-12 rounded-md bg-[#282828] shrink-0 flex flex-col items-center justify-center leading-tight border border-white/5 shadow-sm">
                          <span className="text-[11px] font-semibold text-white/85">{ev.monthShort}</span>
                          <span className="text-[17px] font-black text-white -mt-0.5">{ev.dayNum}</span>
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="text-[14px] font-bold text-white truncate group-hover/tour:underline">{ev.city}</p>
                          <p className="text-xs text-[#b3b3b3] truncate mt-0.5">{ev.artistsText}</p>
                          <p className="text-xs text-[#b3b3b3] truncate">
                            {ev.weekdayTime}{ev.venue ? ` • ${ev.venue}` : ''}
                          </p>
                        </div>
                      </a>
                    ))}
                  </div>
                ) : (
                  <div className="flex items-center justify-between gap-3">
                    <p className="text-xs text-[#b3b3b3] leading-snug">
                      Sin próximos conciertos anunciados de {primaryArtist}.
                    </p>
                    <a
                      href={`https://www.songkick.com/search?type=artists&query=${encodeURIComponent(primaryArtist)}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-xs font-bold text-white/85 hover:text-white hover:underline shrink-0 cursor-pointer"
                    >
                      Buscar entradas
                    </a>
                  </div>
                )}
              </div>
            )}

            {/* Expanded Credits / On Tour Modal */}
            {insightsModal !== 'none' && (
              <div
                className="fixed inset-0 z-[200] flex items-center justify-center p-6 bg-black/70 font-['SpotifyMixUI'] animate-in fade-in duration-150"
                onClick={() => setInsightsModal('none')}
              >
                <div
                  role="dialog"
                  aria-modal="true"
                  aria-label={insightsModal === 'credits' ? 'Créditos' : 'De gira'}
                  onClick={(e) => e.stopPropagation()}
                  className="w-full max-w-[460px] max-h-[80vh] flex flex-col rounded-xl bg-[#282828] p-6 text-white shadow-[0_16px_48px_rgba(0,0,0,0.65)] border border-white/10"
                >
                  <div className="flex items-center justify-between mb-4 shrink-0">
                    <h2 className="text-[20px] font-bold font-['SpotifyMixUITitle']">
                      {insightsModal === 'credits' ? 'Créditos' : `De gira • ${primaryArtist}`}
                    </h2>
                    <button
                      type="button"
                      onClick={() => setInsightsModal('none')}
                      className="w-8 h-8 rounded-full flex items-center justify-center text-[#b3b3b3] hover:text-white hover:bg-white/10 cursor-pointer"
                      aria-label="Cerrar"
                    >
                      <CloseNativeIcon size={16} />
                    </button>
                  </div>

                  <div className="overflow-y-auto space-y-3 pr-1">
                    {insightsModal === 'credits' ? (
                      <>
                        <div className="pb-2 border-b border-white/10">
                          <p className="text-base font-bold text-white">{currentTrack?.name}</p>
                        </div>
                        <div className="flex items-center justify-between gap-3">
                          <div>
                            <p className="font-bold text-sm text-white">{primaryArtist}</p>
                            <p className="text-xs text-[#b3b3b3]">Artista Principal</p>
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              if (followArtistName) {
                                toggleFollowArtist({ id: followArtistId, name: followArtistName, image: artistInfo.image || undefined });
                              }
                            }}
                            className="border border-white/30 hover:border-white rounded-full px-3.5 py-1 text-xs font-bold text-white cursor-pointer"
                          >
                            {isFollowing ? 'Siguiendo' : 'Seguir'}
                          </button>
                        </div>
                        {trackCredits
                          .filter((c) => c.name.toLowerCase() !== primaryArtist.toLowerCase())
                          .map((c) => (
                            <div key={c.name}>
                              <p className="font-bold text-sm text-white">{c.name}</p>
                              <p className="text-xs text-[#b3b3b3]">{c.roles}</p>
                            </div>
                          ))}
                      </>
                    ) : (
                      trackConcerts.map((ev) => (
                        <a
                          key={ev.id}
                          href={ev.url || undefined}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="flex items-center gap-3 p-2 rounded-lg hover:bg-white/[0.08] transition-colors cursor-pointer"
                        >
                          <div className="w-12 h-12 rounded-md bg-[#1f1f1f] shrink-0 flex flex-col items-center justify-center leading-tight border border-white/10">
                            <span className="text-[11px] font-semibold text-white/85">{ev.monthShort}</span>
                            <span className="text-[17px] font-black text-white -mt-0.5">{ev.dayNum}</span>
                          </div>
                          <div className="min-w-0 flex-1">
                            <p className="text-sm font-bold text-white truncate">{ev.city}{ev.country ? `, ${ev.country}` : ''}</p>
                            <p className="text-xs text-[#b3b3b3] truncate">{ev.artistsText}</p>
                            <p className="text-xs text-[#b3b3b3] truncate">
                              {ev.weekdayTime}{ev.venue ? ` • ${ev.venue}` : ''}
                            </p>
                          </div>
                        </a>
                      ))
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* Videoclip / Vídeos musicales relacionados (Spotify-style card) */}
            {currentTrack && (
              <MusicVideoCard
                videoId={officialVideoId || videoId}
                trackName={currentTrack.name}
                artistName={parseTrackArtists(currentTrack.artists).map((a) => a.name).join(', ') || primaryArtist}
                fallbackCover={hdCover !== DEFAULT_FALLBACK_COVER ? hdCover : undefined}
                onMoreOptions={(e) => {
                  e.stopPropagation();
                  const r = e.currentTarget.getBoundingClientRect();
                  useUIStore.getState().openContextMenu(Math.max(8, r.right - 286), r.bottom + 6, currentTrack.id, (currentTrack as any).playlistId);
                }}
              />
            )}

            {/* 6. "A continuación en la cola" */}
            {upcomingQueue.length > 0 && (
              <div className="rounded-xl p-4 bg-[#1f1f1f] space-y-3 shadow-lg">
                <div className="flex items-center justify-between">
                  <h3 className="font-bold text-base text-white">
                    A continuación en la cola
                  </h3>
                  <button
                    onClick={() => useUIStore.getState().toggleRightSidebar('queue')}
                    className="text-xs text-[#b3b3b3] hover:text-white hover:underline cursor-pointer"
                  >
                    Abrir cola
                  </button>
                </div>

                <div
                  onClick={() => playTrack(upcomingQueue[0], queue)}
                  className="flex items-center gap-3 p-2 rounded-lg hover:bg-white/10 cursor-pointer transition-colors group"
                >
                  <div className="relative w-12 h-12 rounded overflow-hidden shrink-0 shadow bg-[#282828]">
                    <img
                      src={coverOfTrack(upcomingQueue[0])}
                      alt={upcomingQueue[0].name}
                      referrerPolicy="no-referrer"
                      onError={handleImageError}
                      className="w-full h-full object-cover"
                    />
                    <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity">
                      <PlayNativeIcon size={16} className="text-white ml-0.5" />
                    </div>
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="font-bold text-white group-hover:text-[#1ed760] truncate text-sm">
                      {upcomingQueue[0].name}
                    </p>
                    <p className="text-xs text-[#b3b3b3] truncate mt-0.5">
                      {parseTrackArtists(upcomingQueue[0].artists).map((a) => a.name).join(', ')}
                    </p>
                  </div>
                </div>
              </div>
            )}
            </div>
          </div>
        </div>
        );
      })()}

      {/* 2. QUEUE MODE (with stable scroll retention & isolated re-renders) */}
      {activeRightSidebar === 'queue' && (
        <DesktopQueueSidebarView
          currentTrack={currentTrack}
          queue={queue}
          currentPlaylist={currentPlaylist}
          coverOfTrack={coverOfTrack}
          hdCover={hdCover}
          playTrack={playTrack}
          onClose={closeRightSidebar}
        />
      )}

      {/* 3. FULL LYRICS MODE (Real-time synchronized with auto-scroll) */}
      {activeRightSidebar === 'lyrics' && (
        <div className="flex flex-col h-full overflow-hidden animate-in fade-in duration-300">
          <div className="p-4 flex flex-wrap items-center justify-between gap-2 border-b border-white/5 bg-[#121212] shrink-0">
            <h3 className="font-bold text-base text-white">Letras</h3>
            <div className="flex items-center gap-2">
              {syncedLyrics.length > 0 && currentTrack && (
                <button
                  type="button"
                  onClick={() => setSyncPanelOpen((v) => !v)}
                  className={`h-7 px-2.5 rounded-full text-[11px] font-bold flex items-center gap-1 border transition-colors cursor-pointer ${
                    syncPanelOpen || hasCustomOffset
                      ? 'bg-[#1ed760] text-black border-[#1ed760]'
                      : 'bg-white/10 text-white border-white/15 hover:bg-white/20'
                  }`}
                  aria-expanded={syncPanelOpen}
                  aria-label="Sincronizar letra"
                >
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <circle cx="12" cy="12" r="9" />
                    <polyline points="12 7 12 12 15.5 14" />
                  </svg>
                  <span>Sincronizar</span>
                  {hasCustomOffset && <span className="opacity-85">({formattedOffsetSec})</span>}
                </button>
              )}
              {karaoke.available && (
                <KaraokeMicButton
                  compact
                  active={karaoke.active}
                  switching={karaoke.switching}
                  onToggle={karaoke.toggle}
                />
              )}
              <button
                onClick={closeRightSidebar}
                className="w-8 h-8 rounded-full flex items-center justify-center text-[#b3b3b3] hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
                aria-label="Cerrar letras"
              >
                <svg viewBox="0 0 16 16" width="16" height="16" fill="currentColor" aria-hidden="true">
                  <path d="M5.03 10.53a.75.75 0 1 1-1.06-1.06L5.44 8 3.97 6.53a.75.75 0 0 1 1.06-1.06l2 2a.75.75 0 0 1 0 1.06z" />
                  <path d="M1 0a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1V1a1 1 0 0 0-1-1zm.5 1.5h8v13h-8zm13 13H11v-13h3.5z" />
                </svg>
              </button>
            </div>
          </div>
          {syncPanelOpen && syncedLyrics.length > 0 && currentTrack && (
            <div className="px-3 py-2.5 bg-[#181818] border-b border-white/10 shrink-0 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-1">
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setTrackLyricOffsetMs(currentOffsetMs - 5000, currentTrack, karaoke.active)}
                    className="px-2 py-0.5 rounded-full bg-white/10 hover:bg-white/20 text-[11px] font-bold text-white cursor-pointer"
                    title="Retrasar letra 5 segundos"
                  >
                    -5 s
                  </button>
                  <button
                    type="button"
                    onClick={() => setTrackLyricOffsetMs(currentOffsetMs - 2000, currentTrack, karaoke.active)}
                    className="px-2 py-0.5 rounded-full bg-white/10 hover:bg-white/20 text-[11px] font-bold text-white cursor-pointer"
                    title="Retrasar letra 2 segundos"
                  >
                    -2 s
                  </button>
                  <button
                    type="button"
                    onClick={() => setTrackLyricOffsetMs(currentOffsetMs - 500, currentTrack, karaoke.active)}
                    className="px-2 py-0.5 rounded-full bg-white/10 hover:bg-white/20 text-[11px] font-bold text-white cursor-pointer"
                    title="Retrasar letra 0.5 segundos"
                  >
                    -0.5 s
                  </button>
                </div>
                <span className="text-[11px] font-bold tabular-nums text-[#1ed760]">{formattedOffsetSec}</span>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setTrackLyricOffsetMs(currentOffsetMs + 500, currentTrack, karaoke.active)}
                    className="px-2 py-0.5 rounded-full bg-white/10 hover:bg-white/20 text-[11px] font-bold text-white cursor-pointer"
                    title="Adelantar letra 0.5 segundos"
                  >
                    +0.5 s
                  </button>
                  <button
                    type="button"
                    onClick={() => setTrackLyricOffsetMs(currentOffsetMs + 2000, currentTrack, karaoke.active)}
                    className="px-2 py-0.5 rounded-full bg-white/10 hover:bg-white/20 text-[11px] font-bold text-white cursor-pointer"
                    title="Adelantar letra 2 segundos"
                  >
                    +2 s
                  </button>
                  <button
                    type="button"
                    onClick={() => setTrackLyricOffsetMs(currentOffsetMs + 5000, currentTrack, karaoke.active)}
                    className="px-2 py-0.5 rounded-full bg-white/10 hover:bg-white/20 text-[11px] font-bold text-white cursor-pointer"
                    title="Adelantar letra 5 segundos"
                  >
                    +5 s
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      clearTrackLyricOffsetMs(currentTrack, karaoke.active);
                      showGlobalToast('Sincronización automática restaurada');
                    }}
                    className="px-2 py-0.5 rounded-full bg-white/20 hover:bg-white/30 text-[11px] font-bold text-white cursor-pointer"
                  >
                    Auto
                  </button>
                </div>
              </div>
              <p className="text-[11px] text-[#b3b3b3] text-center">
                Toca el verso que está sonando ahora para sincronizarlo al instante
              </p>
            </div>
          )}
          {currentTrack ? (
            <div
              ref={lyricsScrollRef}
              style={{
                background: `linear-gradient(180deg, ${dominantColor}f0 0%, ${dominantColor}77 30%, rgba(18, 18, 18, 0.95) 65%, #121212 100%)`,
                transition: 'background 0.8s ease-in-out',
              }}
              className="flex-1 overflow-y-auto p-5 space-y-6 scroll-smooth select-none"
            >
              <div className="space-y-1">
                <p className="text-xs font-bold uppercase tracking-wider text-white/60">
                  {currentTrack.name}
                </p>
                <p
                  onClick={() => handleArtistClick(primaryArtist, currentTrack.artists?.[0]?.id)}
                  className="text-sm font-semibold text-white/80 hover:text-white hover:underline cursor-pointer"
                >
                  {parseTrackArtists(currentTrack.artists).map((a) => a.name).join(', ')}
                </p>
              </div>

              <div className="space-y-5 font-black text-xl leading-relaxed text-white/95 pt-2">
                {syncedLyrics.length > 0 ? (
                  syncedLyrics.map((line, idx) => {
                    const isCurrent = idx === activeLineIndex;
                    return (
                      <p
                        key={`full-lyric-${idx}-${line.timeMs}`}
                        data-line-index={idx}
                        className={`transition-all duration-300 flex flex-wrap items-baseline gap-x-1.5 ${
                          isCurrent
                            ? lyricsDisplayMode === 'line'
                              ? 'text-white text-2xl font-bold py-0.5'
                              : 'scale-102 text-2xl font-black py-1'
                            : 'text-white/40 text-xl font-bold hover:text-white/80 py-0.5'
                        }`}
                      >
                        <span
                          onClick={(e) => {
                            e.stopPropagation();
                            if (syncPanelOpen && currentTrack) {
                              const nextOffset = syncLineToPlaybackMs(line.timeMs, progressMs, currentTrack, karaoke.active);
                              showGlobalToast(`Letra sincronizada (${nextOffset >= 0 ? '+' : ''}${(nextOffset / 1000).toFixed(1)} s)`);
                              setSyncPanelOpen(false);
                              return;
                            }
                            if (typeof window !== 'undefined' && (window as any).__audioEngine) {
                              (window as any).__audioEngine.seek(line.timeMs / 1000);
                            }
                          }}
                          className={`cursor-pointer inline-flex flex-wrap items-baseline gap-x-1.5 ${
                            syncPanelOpen ? 'px-2 py-0.5 rounded-lg border border-white/15 hover:bg-white/15' : ''
                          }`}
                          title={syncPanelOpen ? 'Tocar para sincronizar aqui' : 'Ir a este momento'}
                        >
                        {lyricsDisplayMode === 'word' && isCurrent && line.words.length > 0
                          ? line.words.map((w, wIdx) => {
                              const vocalMs = syncProgress;
                              const isWordSung = vocalMs >= w.timeMs;
                              const isCurrentWord = isWordSung && (wIdx === line.words.length - 1 || vocalMs < (line.words[wIdx + 1]?.timeMs || Infinity));
                              return (
                                <span
                                  key={`w-${idx}-${wIdx}`}
                                  translate="no"
                                  className={`transition-all duration-150 inline-block ${
                                    isCurrentWord
                                      ? karaoke.active
                                        ? 'text-[#1ed760] font-black drop-shadow-[0_2px_14px_rgba(30,215,96,0.85)] scale-105'
                                        : 'text-white font-black drop-shadow-[0_2px_14px_rgba(255,255,255,1)] scale-105'
                                      : isWordSung
                                      ? karaoke.active
                                        ? 'text-[#1ed760]/90 font-bold'
                                        : 'text-white/95 font-bold'
                                      : 'text-white/40 font-bold'
                                  }`}
                                >
                                  {w.text}
                                </span>
                              );
                            })
                          : (
                            <span translate="no">{line.text}</span>
                          )}
                        </span>
                      </p>
                    );
                  })
                ) : plainLyrics.length > 0 ? (
                  plainLyrics.map((line, idx) => (
                    <p
                      key={`full-plain-${idx}`}
                      translate="no"
                      className="text-white/80 hover:text-white text-xl font-bold transition-colors"
                    >
                      {line}
                    </p>
                  ))
                ) : (
                  <p className="text-sm text-white/60 italic">Cargando letra sincronizada...</p>
                )}
              </div>
            </div>
          ) : (
            <div className="flex-1 flex items-center justify-center p-6 text-center text-[#b3b3b3]">
              <p className="text-sm">Reproduce una canción para ver la letra.</p>
            </div>
          )}
        </div>
      )}

      {/* 4. SHARED SESSION / FRIENDS MODE */}
      {activeRightSidebar === 'friends' && (
        <SharedSessionSidebarView onClose={closeRightSidebar} />
      )}
    </aside>
  );
};
