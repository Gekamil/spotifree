import React, { useState, useEffect, useRef, useCallback } from 'react';
import { searchSpotify } from '../../services/spotifyApi';
import { usePlayerStore } from '../../store/usePlayerStore';
import { useSpotifyDataStore } from '../../store/useSpotifyDataStore';
import { useUIStore } from '../../store/useUIStore';
import { useShallow } from 'zustand/react/shallow';
import { formatDuration } from '../../utils/formatters';
import { handleImageError } from '../../utils/imageFallback';
import {
  getRecentSearches,
  addRecentSearch,
  removeRecentSearch,
  clearRecentSearches,
  type RecentSearchItem,
} from '../../utils/recentSearches';
import { parseTrackArtists } from '../../utils/trackArtists';
import { ExplicitBadge, isExplicitTrack } from '../common/ExplicitBadge';
import { CloseNativeIcon, SearchNativeIcon, PlaylistNoteNativeIcon } from '../icons/SpotifyNativeIcons';
import { BROWSE_CATEGORIES } from '../../data/browseCategories';
import { useDailyCategoryHub } from '../../services/dailyCategoryHub';
import { MicSearchSession, type MicRecognitionResult, type MicSearchStatus } from '../../services/micSearchService';
import { showGlobalToast } from '../../utils/globalToast';

interface MobileSearchViewProps {
  onSelectPlaylistById: (id: string, name?: string, image?: string) => void;
}

// Same tiles as the car's Explorar tab (src/data/browseCategories.ts)
const MOBILE_CATEGORIES = BROWSE_CATEGORIES;

export const MobileSearchView: React.FC<MobileSearchViewProps> = ({ onSelectPlaylistById }) => {
  const isAuthenticated = useSpotifyDataStore((s) => s.isAuthenticated);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<{ tracks: any[]; soundcloudTracks: any[]; artists: any[]; albums: any[]; playlists: any[] }>({
    tracks: [],
    soundcloudTracks: [],
    artists: [],
    albums: [],
    playlists: [],
  });
  const [filter, setFilter] = useState<'todo' | 'canciones' | 'soundcloud' | 'artistas' | 'albumes' | 'playlists'>('todo');
  const [isSearching, setIsSearching] = useState(false);
  const [recentSearches, setRecentSearches] = useState<RecentSearchItem[]>(() => getRecentSearches());
  const [selectedCat, setSelectedCat] = useState<(typeof MOBILE_CATEGORIES)[number] | null>(null);
  // Changes every day: curated playlists reshuffled + today's live picks
  const catShelves = useDailyCategoryHub(selectedCat?.id);
  const [hasMore, setHasMore] = useState(true);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const offsetRef = useRef(0);
  const isLoadingMoreRef = useRef(false);
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const [micStatus, setMicStatus] = useState<MicSearchStatus>({ phase: 'idle', level: 0, elapsedMs: 0 });
  const micSessionRef = useRef<MicSearchSession | null>(null);
  const micPriorityTracksRef = useRef<{ query: string; tracks: any[] } | null>(null);

  useEffect(() => {
    return () => {
      micSessionRef.current?.cancel();
      micSessionRef.current = null;
    };
  }, []);

  const handleToggleMobileMic = async () => {
    if (micStatus.phase === 'listening') {
      await micSessionRef.current?.stopAndRecognize();
      return;
    }
    if (micStatus.phase === 'analyzing') {
      micSessionRef.current?.cancel();
      micSessionRef.current = null;
      setMicStatus({ phase: 'idle', level: 0, elapsedMs: 0 });
      return;
    }

    const session = new MicSearchSession((st) => setMicStatus(st));
    micSessionRef.current = session;
    const result: MicRecognitionResult = await session.start(6800);
    micSessionRef.current = null;

    if (result.ok && result.query) {
      if (result.tracks?.length > 0) {
        micPriorityTracksRef.current = { query: result.query.toLowerCase(), tracks: result.tracks };
        setResults((prev) => {
          const ids = new Set(result.tracks.map((t) => t.id));
          return {
            ...prev,
            tracks: [...result.tracks, ...prev.tracks.filter((t) => !ids.has(t.id))],
          };
        });
      }
      setQuery(result.query);
      addRecentSearch({
        id: 'query-' + result.query.toLowerCase(),
        type: 'query',
        title: result.query,
        subtitle:
          result.method === 'shazam'
            ? 'Reconocida por audio'
            : result.method === 'humming'
            ? 'Tarareo'
            : 'Letra',
      });
      setTimeout(() => {
        setMicStatus((prev) => (prev.phase === 'matched' ? { phase: 'idle', level: 0, elapsedMs: 0 } : prev));
      }, 2200);
    } else if (result.message) {
      showGlobalToast(result.message);
      setTimeout(() => {
        setMicStatus((prev) => (prev.phase === 'error' ? { phase: 'idle', level: 0, elapsedMs: 0 } : prev));
      }, 2500);
    }
  };

  const { playTrack, currentTrack, isPlaying, togglePlay } = usePlayerStore(
    useShallow((s) => ({ playTrack: s.playTrack, currentTrack: s.currentTrack, isPlaying: s.isPlaying, togglePlay: s.togglePlay }))
  );

  useEffect(() => {
    const handleRecentUpdate = () => {
      setRecentSearches(getRecentSearches());
    };
    window.addEventListener('spotifree_recent_searches_updated', handleRecentUpdate);
    return () => {
      window.removeEventListener('spotifree_recent_searches_updated', handleRecentUpdate);
    };
  }, []);

  const handleRecentItemClick = (item: RecentSearchItem) => {
    if (item.type === 'query') {
      setQuery(item.title);
    } else if (item.type === 'track') {
      const trackData = item.data || {
        id: item.id,
        name: item.title,
        artists: [{ name: item.subtitle.replace('Canción • ', '') }],
        duration_ms: 200000,
        album: { id: item.id, name: item.title, images: item.image ? [{ url: item.image }] : [] },
      };
      playTrack(trackData, [trackData]);
    } else if (item.type === 'artist') {
      const artistId = item.id.startsWith('art-') ? item.id : `art-${item.title.toLowerCase().replace(/[\s&]+/g, '-')}`;
      onSelectPlaylistById(artistId, item.title, item.image);
    } else if (item.type === 'playlist' || item.type === 'album') {
      onSelectPlaylistById(item.id, item.title, item.image);
    }
  };

  useEffect(() => {
    if (!query.trim()) {
      micPriorityTracksRef.current = null;
      setResults({ tracks: [], soundcloudTracks: [], artists: [], albums: [], playlists: [] });
      setIsSearching(false);
      setHasMore(false);
      offsetRef.current = 0;
      return;
    }

    if (
      micPriorityTracksRef.current &&
      micPriorityTracksRef.current.query !== query.trim().toLowerCase()
    ) {
      micPriorityTracksRef.current = null;
    }

    setIsSearching(true);
    setHasMore(true);
    offsetRef.current = 0;
    isLoadingMoreRef.current = false;
    setIsLoadingMore(false);
    let active = true;
    const controller = new AbortController();
    const applySearchData = (data: any) => {
      if (!active || controller.signal.aborted || !data) return;
      const incomingTracks = data?.tracks?.items || [];
      const micPriority =
        micPriorityTracksRef.current &&
        micPriorityTracksRef.current.query === query.trim().toLowerCase()
          ? micPriorityTracksRef.current.tracks
          : [];
      const priorityIds = new Set(micPriority.map((t) => t.id));
      const initialTracks =
        micPriority.length > 0
          ? [...micPriority, ...incomingTracks.filter((t: any) => !priorityIds.has(t.id))]
          : incomingTracks;
      setResults({
        tracks: initialTracks,
        soundcloudTracks: data?.soundcloudTracks?.items || [],
        artists: data?.artists?.items || [],
        albums: data?.albums?.items || [],
        playlists: data?.playlists?.items || [],
      });
      offsetRef.current = initialTracks.length;
      setHasMore(data?.tracks?.hasMore ?? (incomingTracks.length >= 25));
    };

    const timer = setTimeout(async () => {
      try {
        const data = await searchSpotify(query, {
          signal: controller.signal,
          onQuickResults: (partial) => {
            if (!active || controller.signal.aborted) return;
            applySearchData(partial);
            setIsSearching(false);
          },
        });
        if (active && !controller.signal.aborted && data) {
          applySearchData(data);
        }
      } catch {
        if (active && !controller.signal.aborted) {
          setResults({ tracks: [], soundcloudTracks: [], artists: [], albums: [], playlists: [] });
        }
      } finally {
        if (active) setIsSearching(false);
      }
    }, 130);

    return () => {
      active = false;
      controller.abort();
      clearTimeout(timer);
    };
  }, [query]);

  const loadMore = useCallback(async () => {
    if (isLoadingMoreRef.current || !hasMore || isSearching || !query.trim()) return;

    isLoadingMoreRef.current = true;
    setIsLoadingMore(true);

    try {
      const nextOffset = offsetRef.current;
      const data = await searchSpotify(query, {
        offset: nextOffset,
        limit: 25,
      });

      if (!data) {
        setHasMore(false);
        return;
      }

      const newTracks = data.tracks?.items || [];
      const newSc = data.soundcloudTracks?.items || [];
      const newArtists = data.artists?.items || [];
      const newAlbums = data.albums?.items || [];
      const newPlaylists = data.playlists?.items || [];

      if (newTracks.length === 0 && newSc.length === 0 && newArtists.length === 0 && newAlbums.length === 0) {
        setHasMore(false);
        return;
      }

      offsetRef.current = nextOffset + (newTracks.length || 25);
      setHasMore(data.tracks?.hasMore ?? (newTracks.length >= 25));

      setResults((prev) => {
        const trackIds = new Set(prev.tracks.map((t: any) => t.id));
        const scIds = new Set(prev.soundcloudTracks.map((t: any) => t.id));
        const artIds = new Set(prev.artists.map((a: any) => a.id));
        const albIds = new Set(prev.albums.map((a: any) => a.id));
        const plIds = new Set(prev.playlists.map((p: any) => p.id));

        return {
          tracks: [...prev.tracks, ...newTracks.filter((t: any) => !trackIds.has(t.id))],
          soundcloudTracks: [...prev.soundcloudTracks, ...newSc.filter((t: any) => !scIds.has(t.id))],
          artists: [...prev.artists, ...newArtists.filter((a: any) => !artIds.has(a.id))],
          albums: [...prev.albums, ...newAlbums.filter((a: any) => !albIds.has(a.id))],
          playlists: [...prev.playlists, ...newPlaylists.filter((p: any) => !plIds.has(p.id))],
        };
      });
    } catch {
      setHasMore(false);
    } finally {
      isLoadingMoreRef.current = false;
      setIsLoadingMore(false);
    }
  }, [hasMore, isSearching, query]);

  useEffect(() => {
    const sentinel = sentinelRef.current;
    if (!sentinel || !hasMore || isSearching) return;

    const scrollContainer = (sentinel.closest('[data-mobile-scroll]') || sentinel.closest('.overflow-y-auto')) as HTMLElement | null;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          void loadMore();
        }
      },
      {
        root: scrollContainer || null,
        rootMargin: '250px',
        threshold: 0,
      }
    );

    observer.observe(sentinel);

    const handleScroll = () => {
      if (!scrollContainer) return;
      if (scrollContainer.scrollHeight - scrollContainer.scrollTop - scrollContainer.clientHeight < 300) {
        void loadMore();
      }
    };
    scrollContainer?.addEventListener('scroll', handleScroll, { passive: true });

    return () => {
      observer.disconnect();
      scrollContainer?.removeEventListener('scroll', handleScroll);
    };
  }, [hasMore, isSearching, loadMore]);

  if (!isAuthenticated) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[60vh] text-center px-4 select-none">
        <div className="w-16 h-16 rounded-full bg-white/10 flex items-center justify-center mb-4 text-[#1ed760]">
          <SearchNativeIcon size={32} />
        </div>
        <h2 className="text-xl font-bold text-white mb-2 font-['SpotifyMixUITitle']">
          Inicia sesión para buscar
        </h2>
        <p className="text-sm text-[#b3b3b3] max-w-[280px] mb-6">
          Encuentra tus canciones favoritas, letras, artistas, podcasts y playlists.
        </p>
        <button
          onClick={() => useUIStore.getState().openLoginModal()}
          className="px-8 py-3 rounded-full bg-[#1ed760] text-black font-bold text-sm hover:scale-105 active:scale-95 transition-all shadow-lg cursor-pointer"
        >
          Iniciar sesión
        </button>
      </div>
    );
  }

  if (selectedCat) {
    return (
      <div className="select-none text-white font-['SpotifyMixUI'] pb-36 -mx-4 -mt-4 spf-page-enter">
        <div
          className="relative px-4 pt-3 pb-7 overflow-hidden"
          style={{ backgroundColor: selectedCat.bgColor, backgroundImage: 'linear-gradient(180deg, rgba(0,0,0,0) 35%, #121212 100%)' }}
        >
          <button
            onClick={() => setSelectedCat(null)}
            className="w-9 h-9 -ml-1.5 flex items-center justify-center rounded-full active:bg-black/20 cursor-pointer"
            aria-label="Volver"
          >
            <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor">
              <path d="M15.957 2.793a1 1 0 0 1 0 1.414L8.164 12l7.793 7.793a1 1 0 1 1-1.414 1.414L5.336 12l9.207-9.207a1 1 0 0 1 1.414 0z" />
            </svg>
          </button>
          <h1 className="mt-6 text-[32px] leading-none font-black tracking-tight font-['SpotifyMixUITitle'] max-w-[70%]">
            {selectedCat.title}
          </h1>
          <img
            src={selectedCat.imgSrc}
            alt=""
            onError={handleImageError}
            className="absolute right-3 bottom-3 w-24 h-24 rounded shadow-xl rotate-[18deg] object-cover pointer-events-none"
          />
        </div>
        <div className="space-y-7 pt-2">
          {catShelves.map((shelf, i) => (
            <section key={`${shelf.title}-${i}`}>
              <h2 className="px-4 mb-3 text-[19px] font-bold tracking-tight font-['SpotifyMixUITitle']">{shelf.title}</h2>
              <div className="flex gap-3 overflow-x-auto px-4 scroll-px-4 no-scrollbar snap-x">
                {shelf.cards.map((card) => (
                  <button
                    key={card.id}
                    onClick={() => onSelectPlaylistById(card.id, card.title, card.image)}
                    className="w-[132px] shrink-0 text-left snap-start active:scale-[0.97] transition-transform cursor-pointer"
                  >
                    <img
                      src={card.image}
                      alt={card.title}
                      loading="lazy"
                      onError={handleImageError}
                      className={`w-[132px] h-[132px] ${card.subtitle === 'Artista' ? 'rounded-full' : 'rounded-md'} object-cover shadow-lg bg-[#282828]`}
                    />
                    <p className={`mt-2 text-[13px] font-semibold text-white line-clamp-1 ${card.subtitle === 'Artista' ? 'text-center' : ''}`}>{card.title}</p>
                    <p className="text-xs text-[#a7a7a7] line-clamp-2 leading-snug">{card.subtitle}</p>
                  </button>
                ))}
              </div>
            </section>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="select-none text-white font-['SpotifyMixUI'] pb-36">
      {/* Title */}
      <h1 className="text-3xl font-black text-white font-['SpotifyMixUITitle'] tracking-tight mb-4 px-1">
        Buscar
      </h1>

      {/* Search Input Bar */}
      <div className="relative mb-5">
        <div className="h-12 bg-white rounded-md flex items-center px-3.5 shadow-md">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="#121212" className="shrink-0 mr-2.5">
            <path d="M10.533 1.279c-5.18 0-9.407 4.14-9.407 9.279s4.226 9.279 9.407 9.279c2.234 0 4.29-.77 5.907-2.058l4.353 4.353a1 1 0 1 0 1.414-1.414l-4.344-4.344a9.157 9.157 0 0 0 2.077-5.816c0-5.14-4.226-9.279-9.407-9.279zm-7.407 9.279c0-4.006 3.302-7.279 7.407-7.279s7.407 3.273 7.407 7.279-3.302 7.279-7.407 7.279-7.407-3.273-7.407-7.279z" />
          </svg>
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && query.trim()) {
                addRecentSearch({
                  id: 'query-' + query.trim().toLowerCase(),
                  type: 'query',
                  title: query.trim(),
                  subtitle: 'Búsqueda',
                });
              }
            }}
            placeholder="¿Qué te apetece escuchar?"
            className="w-full h-full bg-transparent text-black text-sm font-semibold outline-none placeholder:text-[#535353]"
          />
          {query && (
            <button
              onClick={() => setQuery('')}
              className="text-[#535353] hover:text-black p-1 shrink-0 flex items-center justify-center"
              title="Borrar búsqueda"
            >
              <CloseNativeIcon size={16} />
            </button>
          )}
          <button
            type="button"
            data-testid="mobile-mic-search-btn"
            onClick={handleToggleMobileMic}
            title="Buscar por voz, letra o tarareo"
            aria-label="Buscar por micrófono"
            className={`ml-1 w-8 h-8 rounded-full flex items-center justify-center shrink-0 transition-all ${
              micStatus.phase === 'listening'
                ? 'bg-[#1ed760] text-black animate-pulse'
                : micStatus.phase === 'analyzing'
                ? 'bg-[#121212] text-[#1ed760]'
                : 'text-[#535353] hover:text-black'
            }`}
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor">
              <path d="M12 14a3 3 0 0 0 3-3V5a3 3 0 1 0-6 0v6a3 3 0 0 0 3 3zm5-3a1 1 0 1 1 2 0 7 7 0 0 1-6 6.93V21h3a1 1 0 1 1 0 2H8a1 1 0 1 1 0-2h3v-3.07A7 7 0 0 1 5 11a1 1 0 1 1 2 0 5 5 0 0 0 10 0z" />
            </svg>
          </button>
        </div>
        {micStatus.phase !== 'idle' && (
          <div className="mt-2 rounded-lg bg-[#242424] border border-white/10 px-3 py-2.5 flex items-center justify-between gap-2 shadow-lg">
            <div className="min-w-0 flex-1">
              <p className="text-xs font-bold text-white truncate">{micStatus.message || 'Escuchando...'}</p>
              {micStatus.phase === 'listening' && (
                <div className="mt-1.5 h-1.5 w-full bg-white/10 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-[#1ed760] transition-all duration-100 rounded-full"
                    style={{ width: `${Math.max(10, Math.min(100, Math.round(micStatus.level * 100)))}%` }}
                  />
                </div>
              )}
            </div>
            {micStatus.phase === 'listening' && (
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => void micSessionRef.current?.stopAndRecognize()}
                  className="px-2.5 py-1 rounded-full bg-[#1ed760] text-black text-[11px] font-bold"
                >
                  Buscar
                </button>
                <button
                  type="button"
                  onClick={() => {
                    micSessionRef.current?.cancel();
                    micSessionRef.current = null;
                  }}
                  className="px-2 py-1 rounded-full bg-white/10 text-white text-[11px]"
                >
                  Cancelar
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Query Active: Filter Chips + Results */}
      {query.trim() ? (
        <div className="space-y-4">
          {/* Filter Pills */}
          <div className="flex gap-2 overflow-x-auto pb-1 scrollbar-none">
            {(['todo', 'canciones', 'soundcloud', 'artistas', 'albumes', 'playlists'] as const).map((f) => (
              <button
                key={f}
                onClick={() => setFilter(f)}
                className={`h-9 px-4 rounded-full text-xs font-bold shrink-0 transition-all ${
                  filter === f
                    ? 'bg-[#1ed760] text-black shadow'
                    : 'bg-white/10 text-white hover:bg-white/20'
                }`}
              >
                {f === 'soundcloud'
                  ? `Remixes y Leaks${results.soundcloudTracks.length > 0 ? ` (${results.soundcloudTracks.length})` : ''}`
                  : f === 'albumes'
                  ? 'Álbumes'
                  : f.charAt(0).toUpperCase() + f.slice(1)}
              </button>
            ))}
          </div>

          {isSearching && (
            <div className="py-6 text-center text-xs text-[#b3b3b3] flex items-center justify-center gap-2">
              <div className="w-4 h-4 border-2 border-white/20 border-t-[#1ed760] rounded-full animate-spin" />
              <span>Buscando...</span>
            </div>
          )}

          {/* Results: Songs */}
          {(filter === 'todo' || filter === 'canciones') && results.tracks.length > 0 && (
            <div className="space-y-1">
              <h3 className="text-sm font-bold text-white mb-2">Canciones</h3>
              {(filter === 'todo' ? results.tracks.slice(0, 5) : results.tracks).map((trk) => {
                const isThisPlaying = isPlaying && currentTrack?.id === trk.id;
                const cover = trk.album?.images?.[0]?.url;

                return (
                  <div
                    key={trk.id}
                    onClick={() => {
                      addRecentSearch({
                        id: trk.id,
                        type: 'track',
                        title: trk.name,
                        subtitle: `Canción • ${parseTrackArtists(trk.artists).map((a: any) => a.name).join(', ') || ''}`,
                        image: cover,
                        data: trk,
                      });
                      if (currentTrack?.id === trk.id) {
                        togglePlay();
                      } else {
                        playTrack(trk, results.tracks);
                      }
                    }}
                    className="flex items-center justify-between p-2 rounded-lg active:bg-white/10 cursor-pointer"
                  >
                    <div className="flex items-center gap-3 min-w-0 flex-1 mr-2">
                      <div className="w-11 h-11 rounded overflow-hidden bg-[#242424] shrink-0 shadow">
                        {cover && (
                          <img
                            src={cover}
                            alt=""
                            onError={handleImageError}
                            loading="lazy"
                            decoding="async"
                            className="w-full h-full object-cover"
                          />
                        )}
                      </div>
                      <div className="flex flex-col min-w-0">
                        <span
                          className={`font-bold text-sm truncate ${
                            isThisPlaying ? 'text-[#1ed760]' : 'text-white'
                          }`}
                        >
                          {trk.name}
                        </span>
                        <div className="flex items-center gap-1.5 mt-0.5 truncate">
                          {(trk as any).isLyricsMatch && (
                            <span className="text-[11px] text-[#1ed760] font-semibold shrink-0">
                              {(trk as any).lyricsBadge || 'Coincidencia en la letra'}
                            </span>
                          )}
                          {trk.scVariantLabel && (
                            <span className="shrink-0 rounded-[2px] px-1.5 py-0.5 text-[9px] font-semibold bg-white/10 text-[#b3b3b3]">
                              {trk.scVariantLabel}
                            </span>
                          )}
                          <span className="text-xs text-[#b3b3b3] truncate flex items-center">
                            {isExplicitTrack(trk) && <ExplicitBadge />}
                            <span className="truncate">{parseTrackArtists(trk.artists).map((a: any) => a.name).join(', ')}</span>
                          </span>
                        </div>
                      </div>
                    </div>
                    <span className="text-xs text-[#b3b3b3]">
                      {formatDuration(trk.duration_ms)}
                    </span>
                  </div>
                );
              })}
            </div>
          )}

          {/* Results: SoundCloud Remixes, Slowed & Leaks */}
          {(filter === 'todo' || filter === 'soundcloud') && results.soundcloudTracks.length > 0 && (
            <div className="space-y-1 pt-2">
              <div className="flex items-center justify-between mb-2">
                <h3 className="text-sm font-bold text-white">Remixes, Slowed e Inéditas</h3>
                {filter === 'todo' && (
                  <button
                    type="button"
                    onClick={() => setFilter('soundcloud')}
                    className="text-xs font-bold text-[#b3b3b3] active:text-white"
                  >
                    Ver todo
                  </button>
                )}
              </div>
              {results.soundcloudTracks.slice(0, filter === 'todo' ? 4 : 50).map((trk) => {
                const isThisPlaying = isPlaying && currentTrack?.id === trk.id;
                const cover = trk.album?.images?.[0]?.url;

                return (
                  <div
                    key={trk.id}
                    onClick={() => {
                      addRecentSearch({
                        id: trk.id,
                        type: 'track',
                        title: trk.name,
                        subtitle: `${trk.isOfficial ? 'Remix Oficial' : 'SoundCloud'} • ${parseTrackArtists(trk.artists).map((a: any) => a.name).join(', ') || ''}`,
                        image: cover,
                        data: trk,
                      });
                      if (currentTrack?.id === trk.id) {
                        togglePlay();
                      } else {
                        playTrack(trk, results.soundcloudTracks);
                      }
                    }}
                    className="flex items-center justify-between p-2 rounded-lg active:bg-white/10 cursor-pointer"
                  >
                    <div className="flex items-center gap-3 min-w-0 flex-1 mr-2">
                      <div className="w-11 h-11 rounded overflow-hidden bg-[#242424] shrink-0 shadow">
                        {cover && (
                          <img
                            src={cover}
                            alt=""
                            onError={handleImageError}
                            loading="lazy"
                            decoding="async"
                            className="w-full h-full object-cover"
                          />
                        )}
                      </div>
                      <div className="flex flex-col min-w-0">
                        <span className={`font-bold text-sm truncate ${isThisPlaying ? 'text-[#1ed760]' : 'text-white'}`}>
                          {trk.name}
                        </span>
                        <div className="flex items-center gap-1.5 mt-0.5 min-w-0">
                          <span className="shrink-0 rounded-[2px] px-1.5 py-0.5 text-[9px] font-semibold bg-white/10 text-[#b3b3b3]">
                            {trk.isOfficial ? (trk.scVariantLabel || 'Remix Oficial') : (trk.scVariantLabel || 'SoundCloud')}
                          </span>
                          <span className="text-xs text-[#b3b3b3] truncate flex items-center">
                            {isExplicitTrack(trk) && <ExplicitBadge />}
                            <span className="truncate">{parseTrackArtists(trk.artists).map((a: any) => a.name).join(', ')}</span>
                          </span>
                        </div>
                      </div>
                    </div>
                    <span className="text-xs text-[#b3b3b3] tabular-nums shrink-0">
                      {formatDuration(trk.duration_ms)}
                    </span>
                  </div>
                );
              })}
            </div>
          )}

          {/* Results: Artists */}
          {(filter === 'todo' || filter === 'artistas') && results.artists.length > 0 && (
            <div className="space-y-2 pt-2">
              <h3 className="text-sm font-bold text-white mb-2">Artistas</h3>
              {(filter === 'todo' ? results.artists.slice(0, 4) : results.artists).map((art) => (
                <div
                  key={art.id}
                  onClick={() => {
                    addRecentSearch({
                      id: `art-${art.name.toLowerCase().replace(/\s+/g, '-')}`,
                      type: 'artist',
                      title: art.name,
                      subtitle: 'Artista',
                      image: art.images?.[0]?.url,
                    });
                    onSelectPlaylistById(`art-${art.name.toLowerCase().replace(/\s+/g, '-')}`, art.name, art.images?.[0]?.url);
                  }}
                  className="flex items-center gap-3 p-2 rounded-lg active:bg-white/10 cursor-pointer"
                >
                  <div className="w-12 h-12 rounded-full overflow-hidden bg-[#242424] shrink-0 shadow">
                    {art.images?.[0]?.url ? (
                      <img
                        src={art.images[0].url}
                        alt=""
                        onError={handleImageError}
                        loading="lazy"
                        decoding="async"
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center font-bold text-lg bg-gradient-to-tr from-[#5018f0] to-[#1ed760] text-black">
                        {art.name.charAt(0)}
                      </div>
                    )}
                  </div>
                  <div className="flex flex-col min-w-0">
                    <span className="font-bold text-sm text-white truncate">
                      {art.name}
                    </span>
                    <span className="text-xs text-[#b3b3b3] mt-0.5">Artista</span>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Results: Albums */}
          {(filter === 'todo' || filter === 'albumes') && results.albums && results.albums.length > 0 && (
            <div className="space-y-2 pt-2">
              <h3 className="text-sm font-bold text-white mb-2">Álbumes</h3>
              {(filter === 'todo' ? results.albums.slice(0, 4) : results.albums).map((alb) => {
                const cover = alb.images?.[0]?.url;
                const artistName = alb.artists?.map((a: any) => a.name).join(', ') || 'Artista';
                const year = alb.release_date ? alb.release_date.split('-')[0] : '';
                const albId = alb.id.startsWith('alb-') ? alb.id : `alb-${alb.id}`;

                return (
                  <div
                    key={alb.id}
                    onClick={() => {
                      addRecentSearch({
                        id: albId,
                        type: 'album',
                        title: alb.name,
                        subtitle: `Álbum • ${artistName}${year ? ` • ${year}` : ''}`,
                        image: cover,
                        data: alb,
                      });
                      onSelectPlaylistById(albId, alb.name, cover);
                    }}
                    className="flex items-center gap-3 p-2 rounded-lg active:bg-white/10 cursor-pointer"
                  >
                    <div className="w-12 h-12 rounded-md overflow-hidden bg-[#242424] shrink-0 shadow">
                      {cover && (
                        <img
                          src={cover}
                          alt=""
                          onError={handleImageError}
                          loading="lazy"
                          decoding="async"
                          className="w-full h-full object-cover"
                        />
                      )}
                    </div>
                    <div className="flex flex-col min-w-0">
                      <span className="font-bold text-sm text-white truncate">
                        {alb.name}
                      </span>
                      <span className="text-xs text-[#b3b3b3] mt-0.5 truncate">
                        Álbum • {artistName}{year ? ` • ${year}` : ''}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Results: Playlists */}
          {(filter === 'todo' || filter === 'playlists') && results.playlists.length > 0 && (
            <div className="space-y-2 pt-2">
              <h3 className="text-sm font-bold text-white mb-2">Playlists</h3>
              {(filter === 'todo' ? results.playlists.slice(0, 6) : results.playlists).map((pl) => (
                <div
                  key={pl.id}
                  onClick={() => {
                    addRecentSearch({
                      id: pl.id,
                      type: 'playlist',
                      title: pl.name,
                      subtitle: `Playlist • ${pl.owner?.display_name || 'Spotify'}`,
                      image: pl.images?.[0]?.url,
                    });
                    onSelectPlaylistById(pl.id, pl.name, pl.images?.[0]?.url);
                  }}
                  className="flex items-center gap-3 p-2 rounded-lg active:bg-white/10 cursor-pointer"
                >
                  <div className="w-12 h-12 rounded-md overflow-hidden bg-[#242424] shrink-0 shadow">
                    {pl.images?.[0]?.url && (
                      <img
                        src={pl.images[0].url}
                        alt=""
                        onError={handleImageError}
                        loading="lazy"
                        decoding="async"
                        className="w-full h-full object-cover"
                      />
                    )}
                  </div>
                  <div className="flex flex-col min-w-0">
                    <span className="font-bold text-sm text-white truncate">
                      {pl.name}
                    </span>
                    <span className="text-xs text-[#b3b3b3] mt-0.5 truncate">
                      Playlist • {pl.owner?.display_name || 'Spotify'}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Sentinel for Infinite Scroll */}
          <div ref={sentinelRef} className="h-6 -mt-6 pointer-events-none" />

          {/* Infinite Scroll Spinner */}
          {isLoadingMore && (
            <div className="py-6 text-center text-xs text-[#b3b3b3] flex items-center justify-center gap-2">
              <div className="w-4 h-4 border-2 border-white/20 border-t-[#1ed760] rounded-full animate-spin" />
              <span>Cargando más canciones...</span>
            </div>
          )}

          {/* Empty state when active tab has 0 matches */}
          {!isSearching && (
            (filter === 'canciones' && results.tracks.length === 0) ||
            (filter === 'soundcloud' && results.soundcloudTracks.length === 0) ||
            (filter === 'artistas' && results.artists.length === 0) ||
            (filter === 'albumes' && results.albums.length === 0) ||
            (filter === 'playlists' && results.playlists.length === 0) ||
            (filter === 'todo' && results.tracks.length === 0 && results.soundcloudTracks.length === 0 && results.artists.length === 0 && results.albums.length === 0 && results.playlists.length === 0)
          ) && (
            <div className="py-10 text-center text-[#b3b3b3] space-y-1.5 px-4">
              <p className="text-sm font-bold text-white">No hay resultados en esta sección</p>
              <p className="text-xs text-[#a7a7a7]">Prueba con otras palabras para «{query}».</p>
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-6">
          {recentSearches.length > 0 && (
            <div className="space-y-3">
              <div className="flex items-center justify-between px-1">
                <h2 className="text-base font-bold text-white font-['SpotifyMixUITitle']">
                  Búsquedas recientes
                </h2>
                <button
                  onClick={() => clearRecentSearches()}
                  className="text-xs font-semibold text-[#b3b3b3] active:text-white transition-colors"
                >
                  Borrar todo
                </button>
              </div>
              <div className="space-y-1">
                {recentSearches.slice(0, 10).map((item) => (
                  <div
                    key={item.id}
                    onClick={() => handleRecentItemClick(item)}
                    className="flex items-center justify-between p-2 rounded-lg active:bg-white/10 cursor-pointer transition-colors"
                  >
                    <div className="flex items-center gap-3 min-w-0 flex-1 mr-2">
                      <div className={`w-12 h-12 overflow-hidden bg-[#242424] shrink-0 shadow ${item.type === 'artist' ? 'rounded-full' : 'rounded-md'}`}>
                        {item.image ? (
                          <img src={item.image} alt={item.title} className="w-full h-full object-cover" onError={handleImageError} />
                        ) : (
                          <div className="w-full h-full flex items-center justify-center text-[#727272]">
                            {item.type === 'query' ? <SearchNativeIcon size={24} className="text-[#a7a7a7]" /> : <PlaylistNoteNativeIcon size={22} className="text-[#a7a7a7]" />}
                          </div>
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-semibold text-white truncate leading-snug">{item.title}</p>
                        <p className="text-xs text-[#b3b3b3] truncate mt-0.5">{item.subtitle}</p>
                      </div>
                    </div>
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        removeRecentSearch(item.id);
                      }}
                      className="text-[#b3b3b3] active:text-white p-2 shrink-0 text-sm"
                      title="Eliminar de búsquedas recientes"
                    >
                      <CloseNativeIcon size={16} />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* 2-Column "Explorar todo" Genre Cards Grid matching Spotify Mobile 02_mobile_search.png */}
          <div className="space-y-3">
            <h2 className="text-base font-bold text-white font-['SpotifyMixUITitle'] px-1">
              Explorar todo
            </h2>

            <div className="grid grid-cols-2 gap-3">
              {MOBILE_CATEGORIES.map((cat) => (
                <div
                  key={cat.id}
                  onClick={() => {
                    setSelectedCat(cat);
                    try {
                      document.querySelector('[data-mobile-scroll]')?.scrollTo({ top: 0 });
                    } catch {}
                  }}
                  style={{ backgroundColor: cat.bgColor }}
                  className="relative h-24 rounded-lg p-3 overflow-hidden cursor-pointer active:scale-98 transition-transform shadow-md"
                >
                  <h3
                    lang="es"
                    className="text-base font-black text-white leading-tight break-normal hyphens-auto max-w-[78%] z-10 relative font-['SpotifyMixUITitle']"
                  >
                    {cat.title}
                  </h3>
                  <img
                    src={cat.imgSrc}
                    alt={cat.title}
                    onError={handleImageError}
                    className="absolute -bottom-2 -right-3 w-16 h-16 rounded shadow-lg transform rotate-[25deg] object-cover pointer-events-none"
                  />
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
