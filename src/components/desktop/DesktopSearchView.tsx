import React, { useState, useEffect, useRef, useCallback } from 'react';
import { useUIStore } from '../../store/useUIStore';
import { usePlayerStore } from '../../store/usePlayerStore';
import { useSpotifyDataStore } from '../../store/useSpotifyDataStore';
import { useShallow } from 'zustand/react/shallow';
import { PlayNativeIcon, PauseNativeIcon, CloseNativeIcon, SearchNativeIcon } from '../icons/SpotifyNativeIcons';
import { formatDuration } from '../../utils/formatters';
import { searchSpotify } from '../../services/spotifyApi';
import { DesktopShelfCarousel } from './DesktopShelfCarousel';
import {
  getRecentSearches,
  addRecentSearch,
  removeRecentSearch,
  clearRecentSearches,
  type RecentSearchItem,
} from '../../utils/recentSearches';
import { parseTrackArtists } from '../../utils/trackArtists';
import { handleImageError, INLINE_SVG_FALLBACK } from '../../utils/imageFallback';
import { ExplicitBadge, isExplicitTrack } from '../common/ExplicitBadge';

import { useDailyCategoryHub } from '../../services/dailyCategoryHub';
import { BROWSE_CATEGORIES, type BrowseCategory } from '../../data/browseCategories';
import { pickPlaylistStartTrack } from '../../utils/shuffleOrder';
import { MIC_RECOGNITION_EVENT, type MicRecognitionResult } from '../../services/micSearchService';

const CategoryCardItem: React.FC<{
  cat: BrowseCategory;
  onClick: () => void;
}> = ({ cat, onClick }) => {
  const [imgFailed, setImgFailed] = useState(false);

  return (
    <div
      onClick={onClick}
      style={{ backgroundColor: cat.bgColor }}
      className="relative h-[180px] rounded-lg p-4 overflow-hidden cursor-pointer select-none shadow-md group hover:brightness-105 active:scale-98 transition-all"
    >
      <h3 className="text-2xl font-black text-white leading-tight break-words max-w-[65%] z-10 relative font-['SpotifyMixUITitle'] tracking-tight">
        {cat.title}
      </h3>
      {!imgFailed && cat.imgSrc ? (
        <img
          src={cat.imgSrc}
          alt={cat.title}
          referrerPolicy="no-referrer"
          onError={() => setImgFailed(true)}
          className="absolute -bottom-2 -right-4 w-[100px] h-[100px] rounded-[4px] shadow-[-2px_4px_12px_rgba(0,0,0,0.4)] transform rotate-[25deg] translate-x-2 translate-y-1 group-hover:scale-105 group-hover:rotate-[28deg] transition-transform duration-200 object-cover"
        />
      ) : (
        <div className="absolute -bottom-2 -right-4 w-[96px] h-[96px] rounded-full bg-white/10 flex items-center justify-center transform rotate-[20deg] translate-x-1 translate-y-1">
          <svg width="44" height="44" viewBox="0 0 24 24" fill="rgba(255,255,255,0.4)">
            <path d="M12 3v10.55c-.59-.34-1.27-.55-2-.55-2.21 0-4 1.79-4 4s1.79 4 4 4 4-1.79 4-4V7h4V3h-6z" />
          </svg>
        </div>
      )}
    </div>
  );
};

const officialCategories = BROWSE_CATEGORIES;

interface FullSearchResults {
  tracks: any[];
  soundcloudTracks: any[];
  artists: any[];
  albums: any[];
  playlists: any[];
}

const ArtistSearchCard: React.FC<{
  artist: any;
  onClick: () => void;
}> = ({ artist, onClick }) => {
  const [imgFailed, setImgFailed] = useState(false);
  const avatarUrl = artist.images?.[0]?.url;

  return (
    <div
      onClick={onClick}
      className="p-4 rounded-lg bg-[#181818] hover:bg-[#282828] transition-all cursor-pointer group flex flex-col items-center text-center shadow-md hover:shadow-xl relative"
    >
      <div className="w-28 h-28 rounded-full overflow-hidden mb-3 relative shadow-lg bg-[#242424] flex items-center justify-center">
        {!imgFailed && avatarUrl ? (
          <img
            src={avatarUrl}
            alt={artist.name}
            onError={() => setImgFailed(true)}
            className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
          />
        ) : (
          <div className="w-full h-full rounded-full bg-gradient-to-tr from-[#5018f0] to-[#1ed760] flex items-center justify-center text-black font-black text-2xl shadow">
            {(artist.name || 'A').charAt(0).toUpperCase()}
          </div>
        )}
        <button
          onClick={(e) => {
            e.stopPropagation();
            onClick();
          }}
          className="absolute bottom-1 right-1 w-10 h-10 rounded-full bg-[#1ed760] hover:bg-[#1fdf64] hover:scale-106 shadow-xl flex items-center justify-center opacity-0 group-hover:opacity-100 transition-all duration-200"
          title={`Ver ${artist.name}`}
        >
          <PlayNativeIcon size={16} className="text-black ml-0.5" />
        </button>
      </div>
      <span className="font-bold text-white text-sm truncate w-full">
        {artist.name}
      </span>
      <span className="text-xs text-[#b3b3b3] mt-1">Artista</span>
    </div>
  );
};

const AlbumSearchCard: React.FC<{
  album: any;
  onClick: () => void;
  onPlay?: () => void;
}> = ({ album, onClick, onPlay }) => {
  const [imgFailed, setImgFailed] = useState(false);
  const cover = album.images?.[0]?.url;
  const releaseYear = album.release_date ? String(album.release_date).split('-')[0] : '';
  const typeLabel = album.record_type === 'single' ? 'Sencillo' : album.record_type === 'ep' ? 'EP' : 'Álbum';

  return (
    <div
      onClick={onClick}
      className="p-3.5 rounded-lg bg-[#181818] hover:bg-[#282828] transition-all cursor-pointer group flex flex-col shadow-md hover:shadow-xl relative"
    >
      <div className="relative aspect-square w-full rounded-md overflow-hidden mb-3 bg-[#242424] shadow-md flex items-center justify-center">
        {!imgFailed && cover ? (
          <img
            src={cover}
            alt={album.name}
            referrerPolicy="no-referrer"
            onError={() => setImgFailed(true)}
            className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
          />
        ) : (
          <div className="w-full h-full flex items-center justify-center text-[#535353]">
            <svg width="36" height="36" viewBox="0 0 24 24" fill="currentColor">
              <path d="M12 3v10.55c-.59-.34-1.27-.55-2-.55-2.21 0-4 1.79-4 4s1.79 4 4 4 4-1.79 4-4V7h4V3h-6z" />
            </svg>
          </div>
        )}
        <button
          onClick={(e) => {
            e.stopPropagation();
            if (onPlay) onPlay();
            else onClick();
          }}
          className="absolute bottom-2 right-2 w-10 h-10 rounded-full bg-[#1ed760] hover:bg-[#1fdf64] hover:scale-106 shadow-xl flex items-center justify-center opacity-0 group-hover:opacity-100 transition-all duration-200 cursor-pointer"
          title={`Reproducir ${album.name}`}
        >
          <PlayNativeIcon size={16} className="text-black ml-0.5" />
        </button>
      </div>
      <span className="font-bold text-white text-sm truncate">
        {album.name}
      </span>
      <span className="text-xs text-[#b3b3b3] truncate mt-1">
        {releaseYear || typeLabel} • {album.artists?.[0]?.name || 'Artista'}
      </span>
    </div>
  );
};

interface DesktopSearchViewProps {
  onSelectPlaylistById?: (id: string, customName?: string, customImage?: string, albumArtist?: string) => void;
}

export const DesktopSearchView: React.FC<DesktopSearchViewProps> = ({ onSelectPlaylistById }) => {
  const { searchQuery } = useUIStore();
  const isAuthenticated = useSpotifyDataStore((s) => s.isAuthenticated);
  const { playTrack, currentTrack, isPlaying, togglePlay } = usePlayerStore(
    useShallow((s) => ({ playTrack: s.playTrack, currentTrack: s.currentTrack, isPlaying: s.isPlaying, togglePlay: s.togglePlay }))
  );
  const [selectedCategory, setSelectedCategory] = useState<typeof officialCategories[0] | null>(null);
  // Changes every day: curated playlists reshuffled + today's live picks
  const categoryShelves = useDailyCategoryHub(selectedCategory?.id);
  const [searchFilter, setSearchFilter] = useState<'todo' | 'canciones' | 'soundcloud' | 'artistas' | 'albumes' | 'playlists'>('todo');
  const [searchResults, setSearchResults] = useState<FullSearchResults>({
    tracks: [],
    soundcloudTracks: [],
    artists: [],
    albums: [],
    playlists: [],
  });
  const [isSearching, setIsSearching] = useState(false);
  const [hasSearched, setHasSearched] = useState(false);
  const [recentSearches, setRecentSearches] = useState<RecentSearchItem[]>(() => getRecentSearches());
  const micResultRef = useRef<MicRecognitionResult | null>(null);
  const [hasMore, setHasMore] = useState(true);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const offsetRef = useRef(0);
  const isLoadingMoreRef = useRef(false);
  const sentinelRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const handleUpdate = () => {
      setRecentSearches(getRecentSearches());
    };
    window.addEventListener('spotifree_recent_searches_updated', handleUpdate);
    return () => {
      window.removeEventListener('spotifree_recent_searches_updated', handleUpdate);
    };
  }, []);

  useEffect(() => {
    if (searchQuery.trim() && selectedCategory) {
      setSelectedCategory(null);
    }
  }, [searchQuery]);

  useEffect(() => {
    const handleMicResult = (ev: Event) => {
      const detail = (ev as CustomEvent<MicRecognitionResult>).detail;
      if (!detail) return;
      micResultRef.current = detail;
      if (detail.tracks && detail.tracks.length > 0) {
        setSearchResults((prev) => {
          const existingIds = new Set(detail.tracks.map((t) => t.id));
          return {
            ...prev,
            tracks: [...detail.tracks, ...prev.tracks.filter((t) => !existingIds.has(t.id))],
          };
        });
        setHasSearched(true);
      }
    };
    window.addEventListener(MIC_RECOGNITION_EVENT, handleMicResult);
    return () => window.removeEventListener(MIC_RECOGNITION_EVENT, handleMicResult);
  }, []);

  useEffect(() => {
    if (!searchQuery.trim()) {
      micResultRef.current = null;
      setSearchResults({ tracks: [], soundcloudTracks: [], artists: [], albums: [], playlists: [] });
      setIsSearching(false);
      setHasSearched(false);
      setHasMore(false);
      offsetRef.current = 0;
      return;
    }

    if (micResultRef.current && micResultRef.current.query.toLowerCase() !== searchQuery.trim().toLowerCase()) {
      micResultRef.current = null;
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
        micResultRef.current &&
        micResultRef.current.query.toLowerCase() === searchQuery.trim().toLowerCase()
          ? micResultRef.current.tracks || []
          : [];
      const priorityIds = new Set(micPriority.map((t) => t.id));
      const initialTracks =
        micPriority.length > 0
          ? [...micPriority, ...incomingTracks.filter((t: any) => !priorityIds.has(t.id))]
          : incomingTracks;
      setSearchResults({
        tracks: initialTracks,
        soundcloudTracks: data?.soundcloudTracks?.items || [],
        artists: data?.artists?.items || [],
        albums: data?.albums?.items || [],
        playlists: data?.playlists?.items || [],
      });
      offsetRef.current = initialTracks.length;
      setHasMore(data?.tracks?.hasMore ?? (incomingTracks.length >= 25));
      setHasSearched(true);
    };

    const timer = setTimeout(async () => {
      try {
        const data = await searchSpotify(searchQuery, {
          signal: controller.signal,
          onQuickResults: (partial) => {
            if (!active || controller.signal.aborted) return;
            applySearchData(partial);
          },
        });
        if (active && !controller.signal.aborted && data) {
          applySearchData(data);
        }
      } catch {
        if (active && !controller.signal.aborted) {
          setSearchResults({ tracks: [], soundcloudTracks: [], artists: [], albums: [], playlists: [] });
          setHasSearched(true);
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
  }, [searchQuery]);

  const loadMore = useCallback(async () => {
    if (isLoadingMoreRef.current || !hasMore || isSearching || !searchQuery.trim()) return;

    isLoadingMoreRef.current = true;
    setIsLoadingMore(true);

    try {
      const nextOffset = offsetRef.current;
      const data = await searchSpotify(searchQuery, {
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

      setSearchResults((prev) => {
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
  }, [hasMore, isSearching, searchQuery]);

  useEffect(() => {
    const sentinel = sentinelRef.current;
    if (!sentinel || !hasMore || isSearching) return;

    const scrollContainer = sentinel.closest('.overflow-y-auto') as HTMLElement | null;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          void loadMore();
        }
      },
      {
        root: scrollContainer || null,
        rootMargin: '300px',
        threshold: 0,
      }
    );

    observer.observe(sentinel);

    const handleScroll = () => {
      if (!scrollContainer) return;
      if (scrollContainer.scrollHeight - scrollContainer.scrollTop - scrollContainer.clientHeight < 350) {
        void loadMore();
      }
    };
    scrollContainer?.addEventListener('scroll', handleScroll, { passive: true });

    return () => {
      observer.disconnect();
      scrollContainer?.removeEventListener('scroll', handleScroll);
    };
  }, [hasMore, isSearching, loadMore]);

  const handleTrackClick = (track: any) => {
    addRecentSearch({
      id: track.id,
      type: 'track',
      title: track.name,
      subtitle: `Canción • ${parseTrackArtists(track.artists).map((a: any) => a.name).join(', ') || 'Artista'}`,
      image: track.album?.images?.[0]?.url,
      data: track,
    });
    if (currentTrack?.id === track.id) {
      togglePlay();
    } else {
      playTrack(track, searchResults.tracks);
    }
  };

  const handleArtistClick = (artist: any) => {
    const artId = artist.id?.startsWith('art-') ? artist.id : `art-${artist.id || artist.name.toLowerCase().replace(/[\s&]+/g, '-')}`;
    addRecentSearch({
      id: artId,
      type: 'artist',
      title: artist.name,
      subtitle: 'Artista',
      image: artist.images?.[0]?.url,
      data: artist,
    });
    if (onSelectPlaylistById) {
      onSelectPlaylistById(artId, artist.name, artist.images?.[0]?.url);
    }
  };

  const handleAlbumClick = (album: any) => {
    const rawId = String(album.id || '');
    const albId = (rawId.startsWith('alb-') || rawId.startsWith('sc-pl-') || rawId.startsWith('unrel-'))
      ? rawId
      : `alb-${rawId || album.name.toLowerCase().replace(/[\s&]+/g, '-')}`;
    addRecentSearch({
      id: albId,
      type: 'album',
      title: album.name,
      subtitle: `Álbum • ${album.artists?.[0]?.name || ''}`,
      image: album.images?.[0]?.url,
      data: album,
    });
    if (onSelectPlaylistById) {
      onSelectPlaylistById(albId, album.name, album.images?.[0]?.url, album.artists?.[0]?.name);
    }
  };

  const handleQuickPlayCollection = async (id: string, name?: string, cover?: string, ownerName?: string) => {
    const pStore = usePlayerStore.getState();
    const isShuffleActive = pStore.isShuffle || pStore.shuffleMode !== 'off';
    const pickStartAndPlay = (rawItems: any[], contextName?: string) => {
      const items = rawItems.map((t: any) => ({ ...t, playlistId: id }));
      if (items.length === 0) return false;
      const start = pickPlaylistStartTrack(items, isShuffleActive) || items[0];
      playTrack(start, items, id, contextName || name);
      return true;
    };

    const store = useSpotifyDataStore.getState();
    const cached = store.playlistDetailsCache[id] || store.playlists.find((p) => p.id === id);
    const cachedLen = cached?.tracks?.items?.length || 0;
    const cachedTotal = cached?.tracks?.total || 0;
    if (cached && cachedLen > 0 && (cachedLen > 1 || cachedTotal <= 1)) {
      if (pickStartAndPlay(cached.tracks?.items || [], cached.name)) return;
    }
    try {
      const userCookie = typeof window !== 'undefined' ? window.localStorage.getItem('user_spotify_cookie') || '' : '';
      const accessToken = typeof window !== 'undefined' ? window.localStorage.getItem('spotify_access_token') || '' : '';
      const headers: Record<string, string> = {};
      if (userCookie) headers['x-spotify-cookie'] = userCookie;
      if (accessToken) headers['Authorization'] = `Bearer ${accessToken}`;
      const res = await fetch(`/api/spotify/playlist/${encodeURIComponent(id)}`, { headers });
      if (res.ok) {
        const data = await res.json();
        if (data?.tracks?.items && data.tracks.items.length > 0) {
          const items = data.tracks.items.map((t: any) => ({ ...t, playlistId: id }));
          store.cachePlaylistDetails({
            ...data,
            id,
            name: data.name || name || 'Playlist',
            images: cover ? [{ url: cover }] : data.images || [],
            owner: data.owner || { display_name: ownerName || 'Spotify', id: 'spotify' },
            tracks: { total: Math.max(data.tracks?.total || 0, items.length), items },
          });
          pickStartAndPlay(items, data.name || name);
          return;
        }
      }
    } catch {}
    onSelectPlaylistById?.(id, name, cover);
  };

  const handlePlaylistClick = (playlist: any) => {
    addRecentSearch({
      id: playlist.id,
      type: 'playlist',
      title: playlist.name,
      subtitle: 'Playlist',
      image: playlist.images?.[0]?.url,
      data: playlist,
    });
    if (onSelectPlaylistById) {
      onSelectPlaylistById(playlist.id, playlist.name, playlist.images?.[0]?.url);
    }
  };

  const handleRecentItemClick = (item: RecentSearchItem) => {
    if (item.type === 'track') {
      const trackData = item.data || {
        id: item.id,
        name: item.title,
        artists: [{ name: item.subtitle.replace('Canción • ', '') }],
        album: { images: item.image ? [{ url: item.image }] : [] },
        duration_ms: 210000,
      };
      playTrack(trackData, [trackData]);
    } else if (item.type === 'artist' || item.type === 'album' || item.type === 'playlist') {
      if (onSelectPlaylistById) {
        const targetId = item.type === 'artist' && !item.id.startsWith('art-')
          ? `art-${item.id}`
          : item.type === 'album' && !item.id.startsWith('alb-')
          ? `alb-${item.id}`
          : item.id;
        onSelectPlaylistById(targetId, item.title, item.image);
      }
    } else if (item.type === 'query') {
      useUIStore.getState().setSearchQuery(item.title);
    }
  };

  if (!isAuthenticated) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[60vh] text-center px-4 select-none">
        <div className="w-16 h-16 rounded-full bg-white/10 flex items-center justify-center mb-4 text-[#1ed760]">
          <SearchNativeIcon size={32} />
        </div>
        <h2 className="text-2xl font-bold text-white mb-2 font-['SpotifyMixUITitle']">
          Inicia sesión para buscar
        </h2>
        <p className="text-sm text-[#b3b3b3] max-w-[320px] mb-6">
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

  return (
    <div className="p-6 pb-16 space-y-6 select-none bg-[#121212] min-h-full">
      {!searchQuery.trim() ? (
        selectedCategory ? (
          <div className="space-y-8 animate-in fade-in duration-200">
            {/* Category Hero Banner Matching Spotify Screenshot 2 */}
            <div
              style={{ backgroundColor: selectedCategory.bgColor }}
              className="relative rounded-2xl p-8 lg:p-12 overflow-hidden shadow-2xl transition-all"
            >
              <button
                onClick={() => setSelectedCategory(null)}
                className="inline-flex items-center gap-2 text-white/90 hover:text-white font-bold text-xs uppercase tracking-wider bg-black/30 hover:bg-black/50 px-3.5 py-1.5 rounded-full transition-all duration-200 cursor-pointer mb-4"
              >
                <svg width="12" height="12" viewBox="0 0 16 16" fill="currentColor">
                  <path d="M11.03.47a.75.75 0 0 1 0 1.06L4.81 7.75l6.22 6.22a.75.75 0 1 1-1.06 1.06l-6.75-6.75a.75.75 0 0 1 0-1.06l6.75-6.75a.75.75 0 0 1 1.06 0z" />
                </svg>
                <span>Explorar todo</span>
              </button>

              <h1 className="text-5xl lg:text-7xl font-black text-white tracking-tight font-['SpotifyMixUITitle'] drop-shadow-md">
                {selectedCategory.title}
              </h1>

              {selectedCategory.imgSrc && (
                <img
                  src={selectedCategory.imgSrc}
                  alt={selectedCategory.title}
                  className="absolute right-6 -bottom-6 w-44 h-44 lg:w-56 lg:h-56 rounded-xl shadow-[-6px_8px_24px_rgba(0,0,0,0.6)] transform rotate-[18deg] object-cover opacity-90 pointer-events-none"
                />
              )}
            </div>

            {/* Hub Shelves */}
            <div className="space-y-8">
              {categoryShelves.map(
                (shelf, idx) => (
                  <DesktopShelfCarousel
                    key={`${selectedCategory.id}-shelf-${idx}`}
                    title={shelf.title}
                    items={shelf.cards}
                    onCardClick={(card) => {
                      if (onSelectPlaylistById) {
                        onSelectPlaylistById(card.id, card.title, card.image);
                      }
                    }}
                    onPlayClick={(card) => {
                      void handleQuickPlayCollection(card.id, card.title, card.image);
                    }}
                  />
                )
              )}
            </div>
          </div>
        ) : (
          <>
            {recentSearches.length > 0 && (
              <div className="mb-8">
                <div className="flex items-center justify-between mb-4">
                  <h2 className="text-2xl font-black text-white tracking-tight font-['SpotifyMixUITitle']">
                    Búsquedas recientes
                  </h2>
                  <button
                    onClick={() => clearRecentSearches()}
                    className="text-xs font-bold text-[#b3b3b3] hover:text-white transition-colors cursor-pointer"
                  >
                    Borrar todo
                  </button>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 xl:grid-cols-8 gap-4">
                  {recentSearches.slice(0, 8).map((item) => (
                    <div
                      key={item.id}
                      onClick={() => handleRecentItemClick(item)}
                      className="group relative bg-[#181818] hover:bg-[#282828] p-3 rounded-md transition-colors cursor-pointer flex flex-col"
                    >
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          removeRecentSearch(item.id);
                        }}
                        className="absolute top-2 right-2 w-6 h-6 rounded-full bg-black/60 hover:bg-black/90 text-[#b3b3b3] hover:text-white flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity z-10"
                        title="Eliminar de búsquedas recientes"
                      >
                        <CloseNativeIcon size={12} className="text-[#b3b3b3] group-hover:text-white" />
                      </button>
                      <div className={`w-full aspect-square mb-3 overflow-hidden shadow-lg bg-[#282828] ${item.type === 'artist' ? 'rounded-full' : 'rounded-md'}`}>
                        {item.image ? (
                          <img src={item.image} alt={item.title} className="w-full h-full object-cover" />
                        ) : (
                          <div className="w-full h-full flex items-center justify-center bg-[#282828] text-[#727272]">
                            {item.type === 'query' ? <SearchNativeIcon size={28} className="text-[#a7a7a7]" /> : '♪'}
                          </div>
                        )}
                      </div>
                      <p className="text-sm font-bold text-white truncate font-['SpotifyMixUI']">{item.title}</p>
                      <p className="text-xs text-[#b3b3b3] truncate mt-0.5">{item.subtitle}</p>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <h2 className="text-2xl font-black text-white tracking-tight font-['SpotifyMixUITitle']">
              Explorar todo
            </h2>

            {/* Real 4-column responsive grid with rotated 25deg cards matching Spotify exactly */}
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-4 gap-6">
              {officialCategories.map((cat) => (
                <CategoryCardItem
                  key={cat.id}
                  cat={cat}
                  onClick={() => setSelectedCategory(cat)}
                />
              ))}
            </div>
          </>
        )
      ) : (
        <div className="space-y-6">
          <h2 className="text-2xl font-bold text-white font-['SpotifyMixUITitle']">
            Resultados para «{searchQuery}»
          </h2>

          {/* Filter Pills matching Spotify Desktop Search */}
          <div className="flex items-center gap-2 overflow-x-auto pb-1 scrollbar-none">
            {(['todo', 'canciones', 'soundcloud', 'artistas', 'albumes', 'playlists'] as const).map((filter) => (
              <button
                key={filter}
                onClick={() => setSearchFilter(filter)}
                className={`h-8 px-4 rounded-full text-xs font-bold shrink-0 transition-all cursor-pointer ${
                  searchFilter === filter
                    ? 'bg-white text-black shadow'
                    : 'bg-white/10 text-white hover:bg-white/20'
                }`}
              >
                {filter === 'todo'
                  ? 'Todo'
                  : filter === 'canciones'
                  ? 'Canciones'
                  : filter === 'soundcloud'
                  ? `Remixes y Leaks${searchResults.soundcloudTracks.length > 0 ? ` (${searchResults.soundcloudTracks.length})` : ''}`
                  : filter === 'artistas'
                  ? 'Artistas'
                  : filter === 'albumes'
                  ? 'Álbumes'
                  : 'Playlists'}
              </button>
            ))}
          </div>

          {isSearching && <div role="status" className="flex items-center gap-2 py-4 text-sm text-neutral-300"><span className="size-4 rounded-full border-2 border-white/20 border-t-green-400 animate-spin"/>Buscando...</div>}
          {!isSearching && ((searchFilter === 'artistas' && !searchResults.artists.length) ||
            (searchFilter === 'playlists' && !searchResults.playlists.length) ||
            (searchFilter === 'canciones' && !searchResults.tracks.length)) &&
            Object.values(searchResults).some(items=>items.length) && <p role="status" className="py-6 text-neutral-300">Sin resultados en esta categoría.</p>}
          {searchResults.tracks.length > 0 || searchResults.soundcloudTracks.length > 0 || searchResults.artists.length > 0 || searchResults.albums.length > 0 || searchResults.playlists.length > 0 ? (
            <div className="space-y-10">
              {/* TAB: TODO */}
              {searchFilter === 'todo' && (
                <>
                  <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                    {/* Top Result */}
                    {(() => {
                      const topArtist = searchResults.artists[0];
                      const topTrack = searchResults.tracks[0];
                      const trimmedQuery = searchQuery.toLowerCase().trim();

                      // If search query matches both track and artist, prioritize the song if title matches
                      const isTrackMatch =
                        topTrack &&
                        (topTrack.name.toLowerCase().trim() === trimmedQuery ||
                          topTrack.name.toLowerCase().includes(trimmedQuery) ||
                          trimmedQuery.includes(topTrack.name.toLowerCase().trim()));

                      const isArtistTop =
                        !isTrackMatch &&
                        topArtist &&
                        (trimmedQuery === topArtist.name.toLowerCase().trim() ||
                          topArtist.name.toLowerCase().includes(trimmedQuery) ||
                          trimmedQuery.includes(topArtist.name.toLowerCase()));

                      if (isArtistTop) {
                        return (
                          <div
                            onClick={() => handleArtistClick(topArtist)}
                            className="lg:col-span-5 bg-[#181818] hover:bg-[#282828] p-5 rounded-lg cursor-pointer transition-colors group relative flex flex-col justify-between"
                          >
                            <div>
                              <div className="w-28 h-28 rounded-full overflow-hidden mb-4 shadow-xl bg-[#242424]">
                                {topArtist.images?.[0]?.url ? (
                                  <img
                                    src={topArtist.images[0].url}
                                    alt={topArtist.name}
                                    className="w-full h-full object-cover group-hover:scale-105 transition-transform"
                                  />
                                ) : (
                                  <div className="w-full h-full flex items-center justify-center text-4xl font-bold text-white/70">
                                    {(topArtist.name || '?').charAt(0).toUpperCase()}
                                  </div>
                                )}
                              </div>
                              <h3 className="text-3xl font-black text-white font-['SpotifyMixUITitle'] leading-tight">
                                {topArtist.name}
                              </h3>
                              <span className="inline-block px-2.5 py-1 bg-black/40 text-white font-bold text-xs rounded-full uppercase tracking-wider mt-2">
                                Artista
                              </span>
                            </div>
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                handleArtistClick(topArtist);
                              }}
                              className="absolute bottom-5 right-5 w-12 h-12 rounded-full bg-[#1ed760] hover:bg-[#1fdf64] hover:scale-106 shadow-lg flex items-center justify-center opacity-0 translate-y-2 group-hover:opacity-100 group-hover:translate-y-0 transition-all"
                              title={`Reproducir ${topArtist.name}`}
                            >
                              <PlayNativeIcon size={20} className="text-black ml-0.5" />
                            </button>
                          </div>
                        );
                      }

                      if (!topTrack) return null;

                      return (
                        <div
                          onClick={() => handleTrackClick(topTrack)}
                          className="lg:col-span-5 bg-[#181818] hover:bg-[#282828] p-5 rounded-lg cursor-pointer transition-colors group relative flex flex-col justify-between"
                        >
                          <div>
                            <div className="w-24 h-24 rounded-lg overflow-hidden bg-[#282828] shadow-xl mb-4 shrink-0">
                              <img
                                src={topTrack.album?.images?.[0]?.url || INLINE_SVG_FALLBACK}
                                alt=""
                                onError={handleImageError}
                                loading="lazy"
                                decoding="async"
                                className="w-full h-full object-cover"
                              />
                            </div>
                            <h3 className={`text-3xl font-black leading-tight font-['SpotifyMixUITitle'] ${
                              currentTrack?.id === topTrack.id ? 'text-[#1ed760]' : 'text-white'
                            }`}>
                              {topTrack.name}
                            </h3>
                            <div className="flex items-center gap-2 mt-1">
                              {(topTrack as any).isLyricsMatch && (
                                <span className="text-xs text-[#a7a7a7] font-normal shrink-0">
                                  {(topTrack as any).lyricsBadge || 'Coincidencia en la letra'}
                                </span>
                              )}
                              <p className="text-sm text-[#b3b3b3] truncate">
                                Canción • {topTrack.artists?.map((a: any) => a.name).join(', ')}
                              </p>
                            </div>
                          </div>
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              handleTrackClick(topTrack);
                            }}
                            className={`absolute bottom-5 right-5 w-12 h-12 rounded-full bg-[#1ed760] hover:bg-[#1fdf64] hover:scale-106 shadow-lg flex items-center justify-center transition-all ${
                              isPlaying && currentTrack?.id === topTrack.id
                                ? 'opacity-100 scale-100'
                                : 'opacity-0 translate-y-2 group-hover:opacity-100 group-hover:translate-y-0'
                            }`}
                            title={isPlaying && currentTrack?.id === topTrack.id ? "Pausar" : "Reproducir"}
                          >
                            {isPlaying && currentTrack?.id === topTrack.id ? (
                              <PauseNativeIcon size={20} className="text-black" />
                            ) : (
                              <PlayNativeIcon size={20} className="text-black ml-0.5" />
                            )}
                          </button>
                        </div>
                      );
                    })()}

                    {/* Matching Songs List */}
                    <div className="lg:col-span-7 space-y-1">
                      <h3 className="text-lg font-bold text-white mb-2 font-['SpotifyMixUITitle']">
                        Canciones
                      </h3>
                      {searchResults.tracks.slice(0, 4).map((track: any) => {
                        const isThisPlaying = isPlaying && currentTrack?.id === track.id;
                        const isThisSelected = currentTrack?.id === track.id;

                        return (
                          <div
                            key={track.id}
                            onClick={() => handleTrackClick(track)}
                            className={`group flex items-center justify-between p-2 rounded hover:bg-white/10 cursor-pointer transition-colors ${
                              isThisSelected ? 'bg-white/10' : ''
                            }`}
                          >
                            <div className="flex items-center gap-3 min-w-0">
                              <div className="w-10 h-10 rounded overflow-hidden bg-[#282828] shrink-0 shadow">
                                <img
                                  src={track.album?.images?.[0]?.url || INLINE_SVG_FALLBACK}
                                  alt=""
                                  onError={handleImageError}
                                  loading="lazy"
                                  decoding="async"
                                  className="w-full h-full object-cover"
                                />
                              </div>
                              <div className="flex flex-col min-w-0">
                                <span className={`font-medium truncate ${
                                  isThisPlaying ? 'text-[#1ed760]' : 'text-white group-hover:text-white'
                                }`}>
                                  {track.name}
                                </span>
                                <div className="flex items-center gap-1.5 mt-0.5 truncate">
                                  {(track as any).isLyricsMatch && (
                                    <span className="text-[11px] text-[#a7a7a7] font-normal shrink-0">
                                      {(track as any).lyricsBadge || 'Coincidencia en la letra'}
                                    </span>
                                  )}
                                  {track.scVariantLabel && (
                                    <span className="shrink-0 rounded-[2px] px-1.5 py-0.5 text-[9px] font-semibold bg-white/10 text-[#b3b3b3]">
                                      {track.scVariantLabel}
                                    </span>
                                  )}
                                  <span className="text-xs text-[#b3b3b3] truncate flex items-center">
                                    {isExplicitTrack(track) && <ExplicitBadge />}
                                    <span className="truncate">{parseTrackArtists(track.artists).map((a: any) => a.name).join(', ')}</span>
                                  </span>
                                </div>
                              </div>
                            </div>
                            <span className="text-xs text-[#b3b3b3] font-['SpotifyMixUI'] tabular-nums pr-4">
                              {formatDuration(track.duration_ms)}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* Artistas Row */}
                  {searchResults.artists.length > 0 && (
                    <div>
                      <h3 className="text-xl font-bold text-white mb-4 font-['SpotifyMixUITitle']">
                        Artistas
                      </h3>
                      <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-4">
                        {searchResults.artists.slice(0, 6).map((artist: any) => (
                          <ArtistSearchCard
                            key={artist.id}
                            artist={artist}
                            onClick={() => handleArtistClick(artist)}
                          />
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Álbumes Row */}
                  {searchResults.albums.length > 0 && (
                    <div>
                      <h3 className="text-xl font-bold text-white mb-4 font-['SpotifyMixUITitle']">
                        Álbumes
                      </h3>
                      <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-4">
                        {searchResults.albums.slice(0, 6).map((album: any) => (
                          <AlbumSearchCard
                            key={album.id}
                            album={album}
                            onClick={() => handleAlbumClick(album)}
                            onPlay={() => void handleQuickPlayCollection(/^[a-zA-Z0-9]{22}$/.test(album.id) ? 'alb-' + album.id : album.id, album.name, album.images?.[0]?.url, album.artists?.[0]?.name)}
                          />
                        ))}
                      </div>
                    </div>
                  )}

                  {/* SoundCloud Remixes, Slowed & Leaks Shelf */}
                  {searchResults.soundcloudTracks.length > 0 && (
                    <div>
                      <div className="flex items-center justify-between mb-3">
                        <h3 className="text-xl font-bold text-white font-['SpotifyMixUITitle']">
                          Remixes, Leaks y Slowed
                        </h3>
                        <button
                          type="button"
                          onClick={() => setSearchFilter('soundcloud')}
                          className="text-xs font-bold text-[#b3b3b3] hover:text-white hover:underline cursor-pointer"
                        >
                          Mostrar todo
                        </button>
                      </div>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                        {searchResults.soundcloudTracks.slice(0, 4).map((track: any) => {
                          const isThisPlaying = isPlaying && currentTrack?.id === track.id;
                          return (
                            <div
                              key={track.id}
                              onClick={() => {
                                addRecentSearch({
                                  id: track.id,
                                  type: 'track',
                                  title: track.name,
                                  subtitle: `${track.isOfficial ? 'Remix Oficial' : 'SoundCloud'} • ${parseTrackArtists(track.artists).map((a: any) => a.name).join(', ') || ''}`,
                                  image: track.album?.images?.[0]?.url,
                                  data: track,
                                });
                                if (currentTrack?.id === track.id) togglePlay();
                                else playTrack(track, searchResults.soundcloudTracks);
                              }}
                              className={`group flex items-center justify-between p-2.5 rounded-lg bg-[#181818] hover:bg-[#282828] cursor-pointer transition-colors ${
                                currentTrack?.id === track.id ? 'bg-[#282828]' : ''
                              }`}
                            >
                              <div className="flex items-center gap-3 min-w-0 pr-3">
                                <div className="w-11 h-11 rounded overflow-hidden bg-[#242424] shrink-0 shadow">
                                  <img
                                    src={track.album?.images?.[0]?.url || INLINE_SVG_FALLBACK}
                                    alt=""
                                    onError={handleImageError}
                                    loading="lazy"
                                    decoding="async"
                                    className="w-full h-full object-cover"
                                  />
                                </div>
                                <div className="min-w-0">
                                  <p className={`text-sm font-semibold truncate ${isThisPlaying ? 'text-[#1ed760]' : 'text-white'}`}>
                                    {track.name}
                                  </p>
                                  <div className="flex items-center gap-2 mt-0.5">
                                    <span className="shrink-0 rounded-[2px] px-1.5 py-0.5 text-[9px] font-semibold bg-white/10 text-[#b3b3b3]">
                                      {track.isOfficial ? (track.scVariantLabel || 'Remix Oficial') : (track.scVariantLabel || 'SoundCloud')}
                                    </span>
                                    <span className="text-xs text-[#b3b3b3] truncate flex items-center">
                                      {isExplicitTrack(track) && <ExplicitBadge />}
                                      <span className="truncate">{parseTrackArtists(track.artists).map((a: any) => a.name).join(', ')}</span>
                                    </span>
                                  </div>
                                </div>
                              </div>
                              <span className="text-xs text-[#b3b3b3] tabular-nums shrink-0">
                                {formatDuration(track.duration_ms)}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Playlists Row */}
                  {searchResults.playlists.length > 0 && (
                    <div>
                      <h3 className="text-xl font-bold text-white mb-4 font-['SpotifyMixUITitle']">
                        Playlists
                      </h3>
                      <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-4">
                        {searchResults.playlists.slice(0, 6).map((pl: any) => {
                          const cover = pl.images?.[0]?.url;
                          return (
                            <div
                              key={pl.id}
                              onClick={() => handlePlaylistClick(pl)}
                              className="p-3.5 rounded-lg bg-[#181818] hover:bg-[#282828] transition-all cursor-pointer group flex flex-col shadow-md hover:shadow-xl relative"
                            >
                              <div className="relative aspect-square w-full rounded-md overflow-hidden mb-3 bg-[#242424] shadow-md">
                                {cover && (
                                  <img
                                    src={cover}
                                    alt={pl.name}
                                    className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                                  />
                                )}
                                <button
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    void handleQuickPlayCollection(pl.id, pl.name, cover, pl.owner?.display_name);
                                  }}
                                  className="absolute bottom-2 right-2 w-10 h-10 rounded-full bg-[#1ed760] hover:bg-[#1fdf64] hover:scale-106 shadow-xl flex items-center justify-center opacity-0 group-hover:opacity-100 transition-all duration-200 cursor-pointer"
                                  title={`Reproducir ${pl.name}`}
                                >
                                  <PlayNativeIcon size={16} className="text-black ml-0.5" />
                                </button>
                              </div>
                              <span className="font-bold text-white text-sm truncate">
                                {pl.name}
                              </span>
                              <span className="text-xs text-[#b3b3b3] truncate mt-1">
                                De {pl.owner?.display_name || 'Spotify'}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </>
              )}

              {/* TAB: CANCIONES */}
              {searchFilter === 'canciones' && (
                <div className="space-y-1">
                  {searchResults.tracks.map((track: any) => {
                    const isThisPlaying = isPlaying && currentTrack?.id === track.id;
                    const isThisSelected = currentTrack?.id === track.id;

                    return (
                      <div
                        key={track.id}
                        onClick={() => handleTrackClick(track)}
                        className={`group flex items-center justify-between p-2.5 rounded-lg hover:bg-white/10 cursor-pointer transition-colors ${
                          isThisSelected ? 'bg-white/10' : ''
                        }`}
                      >
                        <div className="flex items-center gap-3.5 min-w-0">
                          <div className="w-11 h-11 rounded overflow-hidden bg-[#282828] shrink-0 shadow">
                            <img
                              src={track.album?.images?.[0]?.url || INLINE_SVG_FALLBACK}
                              alt=""
                              onError={handleImageError}
                              loading="lazy"
                              decoding="async"
                              className="w-full h-full object-cover"
                            />
                          </div>
                          <div className="flex flex-col min-w-0">
                            <span className={`font-semibold text-sm truncate ${
                              isThisPlaying ? 'text-[#1ed760]' : 'text-white'
                            }`}>
                              {track.name}
                            </span>
                            <div className="flex items-center gap-1.5 mt-0.5 truncate">
                              {(track as any).isLyricsMatch && (
                                <span className="text-[11px] text-[#a7a7a7] font-normal shrink-0">
                                  Coincidencia en la letra
                                </span>
                              )}
                              {track.scVariantLabel && (
                                <span className="shrink-0 rounded-[2px] px-1.5 py-0.5 text-[9px] font-semibold bg-white/10 text-[#b3b3b3]">
                                  {track.scVariantLabel}
                                </span>
                              )}
                              <span className="text-xs text-[#b3b3b3] truncate">
                                {parseTrackArtists(track.artists).map((a: any) => a.name).join(', ')} • {track.album?.name}
                              </span>
                            </div>
                          </div>
                        </div>
                        <span className="text-xs text-[#b3b3b3] font-['SpotifyMixUI'] tabular-nums pr-4">
                          {formatDuration(track.duration_ms)}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* TAB: SOUNDCLOUD REMIXES, SLOWED & LEAKS */}
              {searchFilter === 'soundcloud' && (
                <div className="space-y-1">
                  {searchResults.soundcloudTracks.length > 0 ? (
                    searchResults.soundcloudTracks.map((track: any) => {
                      const isThisPlaying = isPlaying && currentTrack?.id === track.id;
                      const isThisSelected = currentTrack?.id === track.id;
                      return (
                        <div
                          key={track.id}
                          onClick={() => {
                            addRecentSearch({
                              id: track.id,
                              type: 'track',
                              title: track.name,
                              subtitle: `${track.isOfficial ? 'Remix Oficial' : 'SoundCloud'} • ${parseTrackArtists(track.artists).map((a: any) => a.name).join(', ') || ''}`,
                              image: track.album?.images?.[0]?.url,
                              data: track,
                            });
                            if (currentTrack?.id === track.id) togglePlay();
                            else playTrack(track, searchResults.soundcloudTracks);
                          }}
                          className={`group flex items-center justify-between p-2.5 rounded-lg hover:bg-white/10 cursor-pointer transition-colors ${
                            isThisSelected ? 'bg-white/10' : ''
                          }`}
                        >
                          <div className="flex items-center gap-3.5 min-w-0 pr-3">
                            <div className="w-11 h-11 rounded overflow-hidden bg-[#242424] shrink-0 shadow">
                              <img
                                src={track.album?.images?.[0]?.url || INLINE_SVG_FALLBACK}
                                alt=""
                                onError={handleImageError}
                                loading="lazy"
                                decoding="async"
                                className="w-full h-full object-cover"
                              />
                            </div>
                            <div className="flex flex-col min-w-0">
                              <span className={`font-semibold text-sm truncate ${isThisPlaying ? 'text-[#1ed760]' : 'text-white'}`}>
                                {track.name}
                              </span>
                              <div className="flex items-center gap-2 mt-0.5 min-w-0">
                                <span className="shrink-0 rounded-[2px] px-1.5 py-0.5 text-[9px] font-semibold bg-white/10 text-[#b3b3b3]">
                                  {track.isOfficial ? (track.scVariantLabel || 'Remix Oficial') : (track.scVariantLabel || 'SoundCloud')}
                                </span>
                                <span className="text-xs text-[#b3b3b3] truncate flex items-center">
                                  {isExplicitTrack(track) && <ExplicitBadge />}
                                  <span className="truncate">{parseTrackArtists(track.artists).map((a: any) => a.name).join(', ')}</span>
                                </span>
                              </div>
                            </div>
                          </div>
                          <span className="text-xs text-[#b3b3b3] font-['SpotifyMixUI'] tabular-nums pr-4">
                            {formatDuration(track.duration_ms)}
                          </span>
                        </div>
                      );
                    })
                  ) : (
                    <p className="text-sm text-[#b3b3b3] py-6">
                      No se encontraron remixes oficiales ni versiones en SoundCloud para «{searchQuery}».
                    </p>
                  )}
                </div>
              )}

              {/* TAB: ARTISTAS */}
              {searchFilter === 'artistas' && (
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-6">
                  {searchResults.artists.map((artist: any) => (
                    <ArtistSearchCard
                      key={artist.id}
                      artist={artist}
                      onClick={() => handleArtistClick(artist)}
                    />
                  ))}
                </div>
              )}

              {/* TAB: ÁLBUMES */}
              {searchFilter === 'albumes' && (
                searchResults.albums.length > 0 ? (
                  <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-6">
                    {searchResults.albums.map((album: any) => (
                      <AlbumSearchCard
                        key={album.id}
                        album={album}
                        onClick={() => handleAlbumClick(album)}
                        onPlay={() => void handleQuickPlayCollection(/^[a-zA-Z0-9]{22}$/.test(album.id) ? 'alb-' + album.id : album.id, album.name, album.images?.[0]?.url, album.artists?.[0]?.name)}
                      />
                    ))}
                  </div>
                ) : (
                  <p className="text-sm text-[#b3b3b3] py-6">
                    No se encontraron álbumes para «{searchQuery}».
                  </p>
                )
              )}

              {/* TAB: PLAYLISTS */}
              {searchFilter === 'playlists' && (
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-6">
                  {searchResults.playlists.map((pl: any) => {
                    const cover = pl.images?.[0]?.url;
                    return (
                      <div
                        key={pl.id}
                        onClick={() => handlePlaylistClick(pl)}
                        className="p-3.5 rounded-lg bg-[#181818] hover:bg-[#282828] transition-all cursor-pointer group flex flex-col shadow-md hover:shadow-xl relative"
                      >
                        <div className="relative aspect-square w-full rounded-md overflow-hidden mb-3 bg-[#242424] shadow-md">
                          {cover && (
                            <img
                              src={cover}
                              alt={pl.name}
                              referrerPolicy="no-referrer"
                              className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                            />
                          )}
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              void handleQuickPlayCollection(pl.id, pl.name, cover, pl.owner?.display_name);
                            }}
                            className="absolute bottom-2 right-2 w-10 h-10 rounded-full bg-[#1ed760] hover:bg-[#1fdf64] hover:scale-106 shadow-xl flex items-center justify-center opacity-0 group-hover:opacity-100 transition-all duration-200 cursor-pointer"
                            title={`Reproducir ${pl.name}`}
                          >
                            <PlayNativeIcon size={16} className="text-black ml-0.5" />
                          </button>
                        </div>
                        <span className="font-bold text-white text-sm truncate">
                          {pl.name}
                        </span>
                        <span className="text-xs text-[#b3b3b3] truncate mt-1">
                          De {pl.owner?.display_name || 'Spotify'}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Sentinel for Infinite Scroll */}
              <div ref={sentinelRef} className="h-6 -mt-6 pointer-events-none" />

              {/* Infinite Scroll Spinner */}
              {isLoadingMore && (
                <div className="flex items-center justify-center py-6 gap-2 text-xs text-[#b3b3b3]">
                  <div className="w-4 h-4 border-2 border-white/20 border-t-[#1ed760] rounded-full animate-spin" />
                  <span>Cargando más canciones...</span>
                </div>
              )}
            </div>
          ) : isSearching ? null : hasSearched ? (
            <div className="py-12 text-center text-[#b3b3b3] space-y-2">
              <h3 className="text-xl font-bold text-white font-['SpotifyMixUITitle']">
                No se han encontrado resultados para «{searchQuery}»
              </h3>
              <p className="text-sm text-[#a7a7a7]">
                Asegúrate de que las palabras estén bien escritas o prueba a utilizar otras palabras clave.
              </p>
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
};
