import React, { useEffect, useMemo, useRef, useState } from 'react';
import { PlayNativeIcon, PauseNativeIcon, AddTrackNativeIcon, CheckTrackNativeIcon } from '../icons/SpotifyNativeIcons';
import { useSpotifyDataStore } from '../../store/useSpotifyDataStore';
import { useSpotifreeMixes } from '../../services/spotifreeMixes';
import { usePlayerStore } from '../../store/usePlayerStore';
import { useUIStore } from '../../store/useUIStore';
import { fetchTrackCanvas } from '../../services/spotifyApi';
import { getArtistPicture } from '../../utils/artistImage';
import { stripHtml, toHDImage } from '../../utils/formatters';
import { handleImageError } from '../../utils/imageFallback';
import { showGlobalToast } from '../../utils/globalToast';
import type { Playlist, Track } from '../../types/spotify';

export interface SpotlightCardData {
  id: string;
  title: string;
  subtitle: string;
  image: string;
  video?: string | null;
}

interface DesktopSpotlightCardProps {
  label?: string;
  card: SpotlightCardData;
  playing: boolean;
  onOpen: () => void;
  onPlay: (featuredTrack?: Track, tracks?: Track[]) => void;
}

// Module-level 30s preview ("Muestra") singleton so only one sample plays at a time
interface SampleControllerState {
  activeCardKey: string | null;
  audio: HTMLAudioElement | null;
  timer: ReturnType<typeof setTimeout> | null;
  wasMainPlaying: boolean;
}

const sampleController: SampleControllerState = {
  activeCardKey: null,
  audio: null,
  timer: null,
  wasMainPlaying: false,
};
const sampleListeners = new Set<() => void>();

function notifySampleListeners() {
  sampleListeners.forEach((fn) => {
    try {
      fn();
    } catch {}
  });
}

export function stopActiveSamplePreview(restoreMainIfPaused = false) {
  if (sampleController.timer) {
    clearTimeout(sampleController.timer);
    sampleController.timer = null;
  }
  if (sampleController.audio) {
    try {
      sampleController.audio.pause();
      sampleController.audio.src = '';
    } catch {}
    sampleController.audio = null;
  }
  const shouldRestore = restoreMainIfPaused && sampleController.wasMainPlaying;
  sampleController.wasMainPlaying = false;
  sampleController.activeCardKey = null;
  notifySampleListeners();

  if (shouldRestore) {
    const player = usePlayerStore.getState();
    if (!player.isPlaying && player.currentTrack) {
      player.togglePlay();
    }
  }
}

function startActiveSamplePreview(cardKey: string, srcUrl: string) {
  stopActiveSamplePreview(false);

  const player = usePlayerStore.getState();
  const mainWasPlaying = player.isPlaying;
  if (mainWasPlaying) {
    player.togglePlay();
  }

  const audio = new Audio(srcUrl);
  audio.crossOrigin = 'anonymous';
  audio.volume = 0.85;
  sampleController.audio = audio;
  sampleController.activeCardKey = cardKey;
  sampleController.wasMainPlaying = mainWasPlaying;
  notifySampleListeners();

  const handleEnd = () => {
    stopActiveSamplePreview(true);
  };
  audio.addEventListener('ended', handleEnd);
  audio.addEventListener('error', () => {
    if (sampleController.activeCardKey === cardKey) {
      stopActiveSamplePreview(false);
      showGlobalToast('No hay muestra de audio disponible para esta canción');
    }
  });
  audio.addEventListener('timeupdate', () => {
    if (audio.currentTime >= 30 && sampleController.activeCardKey === cardKey) {
      stopActiveSamplePreview(true);
    }
  });
  sampleController.timer = setTimeout(() => {
    if (sampleController.activeCardKey === cardKey) {
      stopActiveSamplePreview(true);
    }
  }, 30500);

  audio.play().catch(() => {
    if (sampleController.activeCardKey === cardKey) {
      stopActiveSamplePreview(false);
      showGlobalToast('No se pudo reproducir la muestra');
    }
  });
}

export const DesktopSpotlightCard: React.FC<DesktopSpotlightCardProps> = ({
  label,
  card,
  playing,
  onOpen,
  onPlay,
}) => {
  const cardRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const playlists = useSpotifyDataStore((s) => s.playlists);
  const playlistDetailsCache = useSpotifyDataStore((s) => s.playlistDetailsCache);
  const sfMixes = useSpotifreeMixes((s) => s.mixes);

  const [isHovered, setIsHovered] = useState(false);
  const [hasActivatedFetch, setHasActivatedFetch] = useState(false);
  const [tracks, setTracks] = useState<Track[]>([]);
  const [previewIdx, setPreviewIdx] = useState(0);
  const [canvasUrl, setCanvasUrl] = useState<string | null>(card.video || null);
  const [activeSampleKey, setActiveSampleKey] = useState<string | null>(sampleController.activeCardKey);
  const [artistPhoto, setArtistPhoto] = useState<string | null>(null);
  const [savedFlagVersion, setSavedFlagVersion] = useState(0);

  const isArtist =
    card.id.startsWith('art-') ||
    card.id.startsWith('artist-') ||
    /^artista$/i.test(stripHtml(card.subtitle));

  useEffect(() => {
    const syncSample = () => setActiveSampleKey(sampleController.activeCardKey);
    sampleListeners.add(syncSample);
    return () => {
      sampleListeners.delete(syncSample);
      if (sampleController.activeCardKey === card.id) {
        stopActiveSamplePreview(false);
      }
    };
  }, [card.id]);

  // Stop sample preview automatically if real player resumes playing
  useEffect(() => {
    if (playing && sampleController.activeCardKey === card.id) {
      stopActiveSamplePreview(false);
    }
  }, [playing, card.id]);

  // Trigger lazy track resolution when scrolled near viewport or hovered
  useEffect(() => {
    if (hasActivatedFetch || typeof IntersectionObserver === 'undefined') return;
    const node = cardRef.current;
    if (!node) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setHasActivatedFetch(true);
          observer.disconnect();
        }
      },
      { rootMargin: '250px' }
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [hasActivatedFetch]);

  // Fallback photo for artist cards without cover
  useEffect(() => {
    if (!isArtist || card.image) return;
    let alive = true;
    getArtistPicture(card.title)
      .then((u) => alive && u && setArtistPhoto(u))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [isArtist, card.image, card.title]);

  // Resolve playlist tracks from local store/cache first, or fetch once on visibility/hover
  useEffect(() => {
    const cleanId = card.id.replace(/^spotify:(playlist|album):/i, '').split('?')[0].trim();
    const cached = playlistDetailsCache[card.id] || playlistDetailsCache[cleanId];
    const fromStore = playlists.find((p) => p.id === card.id || p.id === cleanId);
    const fromMixes = sfMixes.find((m) => m.id === card.id || m.id === cleanId);
    const immediate = cached?.tracks?.items || fromMixes?.tracks?.items || fromStore?.tracks?.items || [];

    if (immediate.length > 0) {
      setTracks(immediate.slice(0, 12));
      return;
    }

    if (!hasActivatedFetch && !isHovered) return;
    let cancelled = false;
    const userCookie = typeof window !== 'undefined' ? window.localStorage.getItem('user_spotify_cookie') || '' : '';
    const accessToken = typeof window !== 'undefined' ? window.localStorage.getItem('spotify_access_token') || '' : '';
    const headers: Record<string, string> = {};
    if (userCookie) headers['x-spotify-cookie'] = userCookie;
    if (accessToken) headers['Authorization'] = `Bearer ${accessToken}`;

    fetch(`/api/spotify/playlist/${encodeURIComponent(cleanId)}`, { headers })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (cancelled || !Array.isArray(data?.tracks?.items) || data.tracks.items.length === 0) return;
        const items: Track[] = data.tracks.items;
        setTracks(items.slice(0, 12));
        useSpotifyDataStore.getState().cachePlaylistDetails({
          id: card.id,
          name: card.title,
          description: card.subtitle || '',
          images: [{ url: card.image }],
          owner: { display_name: 'Spotifree', id: 'spotifree' },
          tracks: data.tracks,
        } as any);
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [card.id, hasActivatedFetch, isHovered, playlistDetailsCache, playlists, sfMixes]);

  const featuredTrack = tracks.length > 0 ? tracks[previewIdx % tracks.length] : undefined;

  // Resolve real Spotify Canvas video URL once featuredTrack is available (only played on hover)
  useEffect(() => {
    if (card.video) {
      setCanvasUrl(card.video);
      return;
    }
    if (!featuredTrack || (!hasActivatedFetch && !isHovered)) return;
    let cancelled = false;
    fetchTrackCanvas(featuredTrack.id, featuredTrack.name, featuredTrack.artists?.[0]?.name)
      .then((url) => {
        if (!cancelled) setCanvasUrl(url || null);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [card.video, featuredTrack?.id, hasActivatedFetch, isHovered]);

  // Play Canvas video strictly when hovered (static poster at rest)
  useEffect(() => {
    const vid = videoRef.current;
    if (!vid || !canvasUrl) return;
    if (isHovered) {
      vid.play().catch(() => {});
    } else {
      vid.pause();
    }
  }, [isHovered, canvasUrl]);

  const isSavedInLibrary = useMemo(() => {
    void savedFlagVersion;
    const cleanId = card.id.replace(/^spotify:(playlist|album):/i, '').split('?')[0].trim();
    if (playlists.some((p) => p.id === card.id || p.id === cleanId)) return true;
    try {
      const savedList: string[] = JSON.parse(localStorage.getItem('spotifree_saved_library_playlists') || '[]');
      return savedList.includes(card.id) || savedList.includes(cleanId);
    } catch {
      return false;
    }
  }, [playlists, card.id, savedFlagVersion]);

  const isSamplePlaying = activeSampleKey === card.id;
  const showControls = isHovered || isSamplePlaying || playing;

  const coverImg = toHDImage(card.image || artistPhoto || '');
  const backdropCover = toHDImage(featuredTrack?.album?.images?.[0]?.url || coverImg);
  const featuredArtistsSummary = useMemo(() => {
    if (tracks.length === 0) return '';
    const seen = new Set<string>();
    const names: string[] = [];
    for (const t of tracks) {
      const n = t.artists?.[0]?.name;
      if (n && !seen.has(n.toLowerCase())) {
        seen.add(n.toLowerCase());
        names.push(n);
      }
      if (names.length >= 3) break;
    }
    return names.length > 0 ? `Con ${names.join(', ')} y más` : '';
  }, [tracks]);

  const descriptionLine = stripHtml(card.subtitle) || featuredArtistsSummary;
  const subHeader = isArtist
    ? 'Artista • Spotifree'
    : featuredTrack
    ? `Lista • ${featuredTrack.name}`
    : 'Lista • Spotifree';

  const handleToggleSample = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (isSamplePlaying) {
      stopActiveSamplePreview(true);
      return;
    }
    if (featuredTrack) {
      const artistName = featuredTrack.artists?.[0]?.name || '';
      const sampleSrc =
        featuredTrack.preview_url ||
        `/api/audio?title=${encodeURIComponent(featuredTrack.name)}&artist=${encodeURIComponent(artistName)}&allowPreview=1`;
      startActiveSamplePreview(card.id, sampleSrc);
      return;
    }
    // Lazy-resolve first track and start preview if clicked before tracks finished hydrating
    const cleanId = card.id.replace(/^spotify:(playlist|album):/i, '').split('?')[0].trim();
    fetch(`/api/spotify/playlist/${encodeURIComponent(cleanId)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        const first: Track | undefined = data?.tracks?.items?.[0];
        if (!first) {
          showGlobalToast('No hay muestra disponible en esta lista');
          return;
        }
        setTracks(data.tracks.items.slice(0, 12));
        const artistName = first.artists?.[0]?.name || '';
        const src =
          first.preview_url ||
          `/api/audio?title=${encodeURIComponent(first.name)}&artist=${encodeURIComponent(artistName)}&allowPreview=1`;
        startActiveSamplePreview(card.id, src);
      })
      .catch(() => showGlobalToast('No se pudo cargar la muestra'));
  };

  const handleToggleLibrarySave = (e: React.MouseEvent) => {
    e.stopPropagation();
    const cleanId = card.id.replace(/^spotify:(playlist|album):/i, '').split('?')[0].trim();
    let list: string[] = [];
    try {
      list = JSON.parse(localStorage.getItem('spotifree_saved_library_playlists') || '[]');
    } catch {}

    if (isSavedInLibrary) {
      list = list.filter((id) => id !== card.id && id !== cleanId);
      try {
        localStorage.setItem('spotifree_saved_library_playlists', JSON.stringify(list));
      } catch {}
      useSpotifyDataStore.getState().deletePlaylist(card.id);
      showGlobalToast('Eliminada de Tu biblioteca');
    } else {
      if (!list.includes(card.id)) list.push(card.id);
      if (cleanId && !list.includes(cleanId)) list.push(cleanId);
      try {
        localStorage.setItem('spotifree_saved_library_playlists', JSON.stringify(list));
      } catch {}
      const plObj: Playlist = {
        id: card.id,
        name: card.title,
        description: card.subtitle || '',
        images: coverImg ? [{ url: coverImg }] : [],
        owner: { display_name: 'Spotifree', id: 'spotifree' },
        type: isArtist ? 'artist' : 'playlist',
        tracks: { total: tracks.length, items: tracks },
      };
      useSpotifyDataStore.getState().addCustomPlaylist(plObj);
      showGlobalToast('Añadida a Tu biblioteca');
    }
    setSavedFlagVersion((v) => v + 1);
  };

  const handleOpenOptionsMenu = (e: React.MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    const rect = e.currentTarget.getBoundingClientRect();
    useUIStore.getState().openContextMenu(
      Math.min(window.innerWidth - 295, Math.max(8, rect.left - 180)),
      Math.max(12, rect.top - 250),
      undefined,
      card.id
    );
  };

  const handleNextPreviewTrack = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (tracks.length <= 1) return;
    const nextIndex = (previewIdx + 1) % tracks.length;
    setPreviewIdx(nextIndex);
    if (isSamplePlaying) {
      const nextTrack = tracks[nextIndex];
      const artistName = nextTrack.artists?.[0]?.name || '';
      const src =
        nextTrack.preview_url ||
        `/api/audio?title=${encodeURIComponent(nextTrack.name)}&artist=${encodeURIComponent(artistName)}&allowPreview=1`;
      startActiveSamplePreview(card.id, src);
    }
  };

  return (
    <div className="flex flex-col">
      {label && (
        <p className="text-[13px] font-medium text-[#b3b3b3] mb-2 truncate">{label}</p>
      )}
      <div
        ref={cardRef}
        onClick={onOpen}
        onMouseEnter={() => {
          setIsHovered(true);
          setHasActivatedFetch(true);
        }}
        onMouseLeave={() => setIsHovered(false)}
        className="relative h-[460px] lg:h-[510px] rounded-xl overflow-hidden cursor-pointer group bg-[#181818] shadow-[0_14px_40px_rgba(0,0,0,0.6)] hover:shadow-[0_18px_48px_rgba(0,0,0,0.75)] transition-shadow duration-300 flex flex-col justify-between"
      >
        {/* Background Layer: 100% static high-res cover at rest -> animated Canvas video ONLY when hovered */}
        <div className="absolute inset-0 overflow-hidden pointer-events-none bg-[#161616]">
          {backdropCover && (
            <img
              src={backdropCover}
              alt=""
              referrerPolicy="no-referrer"
              onError={handleImageError}
              className={`w-full h-full object-cover ${
                !canvasUrl && isHovered
                  ? 'scale-[1.06] transition-transform duration-[7000ms] ease-out'
                  : 'scale-100 transition-transform duration-500 ease-out'
              }`}
            />
          )}

          {canvasUrl && (
            <video
              ref={videoRef}
              src={canvasUrl}
              loop
              muted
              playsInline
              preload="metadata"
              className={`absolute inset-0 w-full h-full object-cover transition-opacity duration-300 ${
                isHovered ? 'opacity-100' : 'opacity-0'
              }`}
            />
          )}

          {/* Spotify top & bottom vignette scrims so title and controls stay crisp */}
          <div className="absolute inset-0 bg-gradient-to-b from-black/75 via-black/15 to-black/85" />
          <div
            className={`absolute inset-0 bg-black/15 transition-opacity duration-300 ${
              isHovered ? 'opacity-0' : 'opacity-100'
            }`}
          />
        </div>

        {/* Top Header: Square Cover + Title + Playlist/Track Meta */}
        <div className="relative z-10 p-5 flex items-start gap-3.5">
          <div
            className={`w-16 h-16 lg:w-[70px] lg:h-[70px] shrink-0 overflow-hidden bg-[#282828] shadow-[0_8px_24px_rgba(0,0,0,0.65)] ${
              isArtist ? 'rounded-full' : 'rounded-md'
            }`}
          >
            {coverImg && (
              <img
                src={coverImg}
                alt={card.title}
                onError={handleImageError}
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover"
              />
            )}
          </div>
          <div className="min-w-0 flex-1 pt-0.5">
            <h3 className="text-xl lg:text-2xl font-black text-white tracking-tight leading-tight line-clamp-2 font-['SpotifyMixUITitle'] drop-shadow-[0_2px_10px_rgba(0,0,0,0.75)]">
              {card.title}
            </h3>
            <p className="text-xs font-medium text-white/85 truncate mt-1 drop-shadow">
              {subHeader}
            </p>
          </div>
        </div>

        {/* Middle-right chevron '>' to preview next featured song & Canvas in this card */}
        {tracks.length > 1 && (
          <button
            type="button"
            onClick={handleNextPreviewTrack}
            title="Siguiente muestra de esta lista"
            aria-label="Siguiente muestra de esta lista"
            className={`absolute right-3 top-1/2 -translate-y-1/2 z-20 w-8 h-8 rounded-full bg-black/60 hover:bg-black/85 border border-white/10 text-white flex items-center justify-center transition-all duration-200 cursor-pointer ${
              showControls ? 'opacity-100 scale-100' : 'opacity-0 scale-90 pointer-events-none'
            }`}
          >
            <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor">
              <path d="M5.47 2.47a.75.75 0 0 1 1.06 0l5 5a.75.75 0 0 1 0 1.06l-5 5a.75.75 0 1 1-1.06-1.06L9.94 8 5.47 3.53a.75.75 0 0 1 0-1.06" />
            </svg>
          </button>
        )}

        {/* Bottom Overlay: Description + Hover Controls (Muestra, ..., +, White Play) */}
        <div className="relative z-10 p-5 mt-auto space-y-4">
          {descriptionLine && (
            <p className="text-xs lg:text-[13px] text-white/90 line-clamp-2 leading-snug drop-shadow-[0_1px_6px_rgba(0,0,0,0.85)]">
              {descriptionLine}
            </p>
          )}

          <div
            className={`flex items-center justify-between gap-2 transition-all duration-200 ${
              showControls
                ? 'opacity-100 translate-y-0 pointer-events-auto'
                : 'opacity-0 translate-y-2 pointer-events-none'
            }`}
          >
            {/* Left Pill: 30s "Muestra" sample button */}
            <button
              type="button"
              onClick={handleToggleSample}
              className={`h-9 px-3.5 rounded-full text-xs font-bold inline-flex items-center gap-2 transition-all cursor-pointer border backdrop-blur-sm ${
                isSamplePlaying
                  ? 'bg-[#1ed760] text-black border-[#1ed760] shadow-lg'
                  : 'bg-black/65 hover:bg-black/85 text-white border-white/15'
              }`}
              title={isSamplePlaying ? 'Detener muestra de 30 s' : 'Escuchar muestra de 30 s'}
            >
              <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor" className="shrink-0">
                {isSamplePlaying ? (
                  <path d="M2.75 2.5A.75.75 0 0 1 3.5 3.25v9.5a.75.75 0 0 1-1.5 0v-9.5A.75.75 0 0 1 2.75 2.5m5.25 1a.75.75 0 0 1 .75.75v7.5a.75.75 0 0 1-1.5 0v-7.5A.75.75 0 0 1 8 3.5m5.25 2a.75.75 0 0 1 .75.75v3.5a.75.75 0 0 1-1.5 0v-3.5a.75.75 0 0 1 .75-.75" />
                ) : (
                  <path d="M9.741.85a.75.75 0 0 1 .375.65v13a.75.75 0 0 1-1.125.65l-6.925-4a3.642 3.642 0 0 1-1.33-4.967 3.639 3.639 0 0 1 1.33-1.332l6.925-4a.75.75 0 0 1 .75 0zm-6.924 5.3a2.139 2.139 0 0 0 0 3.7l5.8 3.35V2.8l-5.8 3.35zm8.683 4.29V5.56a2.75 2.75 0 0 1 0 4.88z" />
                )}
              </svg>
              <span className="truncate max-w-[140px]">
                {isSamplePlaying && featuredTrack ? `Muestra · ${featuredTrack.name}` : 'Muestra'}
              </span>
            </button>

            {/* Right Controls: (...), (+), White Play */}
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handleOpenOptionsMenu}
                className="w-9 h-9 rounded-full flex items-center justify-center text-white/85 hover:text-white hover:bg-black/50 transition-colors cursor-pointer"
                title="Más opciones"
                aria-label="Más opciones"
              >
                <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor">
                  <path d="M4.5 13.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3m15 0a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3m-7.5 0a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3" />
                </svg>
              </button>

              {!isArtist && (
                <button
                  type="button"
                  onClick={handleToggleLibrarySave}
                  className={`w-9 h-9 rounded-full flex items-center justify-center transition-transform hover:scale-105 active:scale-95 cursor-pointer ${
                    isSavedInLibrary ? 'text-[#1ed760]' : 'text-white/85 hover:text-white'
                  }`}
                  title={isSavedInLibrary ? 'Eliminar de Tu biblioteca' : 'Añadir a Tu biblioteca'}
                  aria-label={isSavedInLibrary ? 'Eliminar de Tu biblioteca' : 'Añadir a Tu biblioteca'}
                >
                  {isSavedInLibrary ? (
                    <CheckTrackNativeIcon size={22} className="text-[#1ed760]" />
                  ) : (
                    <AddTrackNativeIcon size={22} />
                  )}
                </button>
              )}

              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  stopActiveSamplePreview(false);
                  onPlay(featuredTrack, tracks);
                }}
                className="w-11 h-11 rounded-full bg-white hover:bg-[#f0f0f0] text-black hover:scale-105 active:scale-95 shadow-[0_6px_20px_rgba(0,0,0,0.55)] flex items-center justify-center transition-all cursor-pointer"
                title={playing ? 'Pausar' : `Reproducir ${card.title}`}
                aria-label={playing ? 'Pausar' : `Reproducir ${card.title}`}
              >
                {playing ? (
                  <PauseNativeIcon size={20} className="text-black" />
                ) : (
                  <PlayNativeIcon size={20} className="text-black ml-0.5" />
                )}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
