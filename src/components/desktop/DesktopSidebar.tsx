import { HostLibrary, useViewingHost } from '../common/HostLibrary';
import React, { useEffect, useState } from 'react';
import type { Playlist } from '../../types/spotify';
import { openImportPlaylistDialog } from '../common/ImportPlaylistDialog';
import {
  CloseNativeIcon,
  CollapseLibraryNativeIcon,
  CreateNativeIcon,
  ExpandLibraryNativeIcon,
  SearchLibraryNativeIcon,
  SortListNativeIcon,
  PinNativeIcon,
} from '../icons/SpotifyNativeIcons';
import { usePlayerStore } from '../../store/usePlayerStore';
import { useShallow } from 'zustand/react/shallow';
import { useSpotifyDataStore, SPOTIFY_DJ_PLAYLIST, getDeletedPlaylistIds, deduplicateUserPlaylists } from '../../store/useSpotifyDataStore';
import { useUIStore } from '../../store/useUIStore';
import { stripHtml, toHDImage } from '../../utils/formatters';
import { CreateMenuDropdown } from './CreateMenuDropdown';
import { SortMenuDropdown } from './SortMenuDropdown';
import { LocalFilesCover } from '../common/LocalFilesView';
import { EMPTY_PLAYLIST_COVER, getPlaylistCover, onPlaylistCoverError, useAutoCovers } from '../../utils/playlistCover';
import { RECENT_PLAYLISTS_UPDATED_EVENT, sortPlaylistsByRecentUsage } from '../../utils/recentPlaylists';

interface DesktopSidebarProps {
  playlists: Playlist[];
  selectedPlaylistId: string | null;
  onSelectPlaylist: (playlist: Playlist) => void;
}

export const DesktopSidebar: React.FC<DesktopSidebarProps> = ({
  playlists,
  selectedPlaylistId,
  onSelectPlaylist,
}) => {
  const [filter, setFilter] = useState<'all' | 'playlists' | 'artists'>('all');
  const [showSearchInput, setShowSearchInput] = useState(false);
  const [librarySearch, setLibrarySearch] = useState('');
  const [libSize, setLibSize] = useState<'collapsed' | 'normal' | 'wide'>(() => {
    try {
      const v = localStorage.getItem('spotifree_library_size');
      return v === 'collapsed' || v === 'wide' ? v : 'normal';
    } catch {
      return 'normal';
    }
  });
  const setSize = (v: 'collapsed' | 'normal' | 'wide') => {
    setLibSize(v);
    try {
      localStorage.setItem('spotifree_library_size', v);
    } catch {}
  };

  // 1:1 Spotify "Importa tu música" prompt card state (dismissible for 2 days)
  const [showImportCard, setShowImportCard] = useState(() => {
    if (typeof window !== 'undefined') {
      try {
        const saved = window.localStorage.getItem('spotifree_dismiss_import_prompt_ts');
        if (saved) {
          const elapsed = Date.now() - parseInt(saved, 10);
          if (elapsed < 2 * 24 * 60 * 60 * 1000) return false;
        }
      } catch {}
    }
    return true;
  });

  const handleDismissImportCard = (e: React.MouseEvent) => {
    e.stopPropagation();
    setShowImportCard(false);
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.setItem('spotifree_dismiss_import_prompt_ts', String(Date.now()));
      } catch {}
    }
  };

  const { currentTrack, isPlaying } = usePlayerStore(
    useShallow((s) => ({ currentTrack: s.currentTrack, isPlaying: s.isPlaying }))
  );
  const { isAuthenticated } = useSpotifyDataStore();
  useAutoCovers((s) => s.version); // repaint when a playlist's collage is ready
  const [, setRecentOrderTick] = useState(0);
  useEffect(() => {
    const onRecentUpdate = () => setRecentOrderTick((t) => t + 1);
    window.addEventListener(RECENT_PLAYLISTS_UPDATED_EVENT, onRecentUpdate);
    return () => window.removeEventListener(RECENT_PLAYLISTS_UPDATED_EVENT, onRecentUpdate);
  }, []);
  const {
    toggleCreateMenu,
    toggleSortMenu,
    openContextMenu,
    sortOrder,
    viewMode,
    activeMainTab,
  } = useUIStore();

  const deletedIds = getDeletedPlaylistIds();
  let processedPlaylists: Playlist[] = deduplicateUserPlaylists(playlists.filter((p: Playlist) => !deletedIds.has(p.id)));

  // Helper to determine if an item is strictly an Artist
  const checkIsArtist = (p: any): boolean => {
    if (p.id === 'liked-songs' || p.id.includes('collection:tracks') || p.type === 'playlist' || p.type === 'album') {
      return false;
    }
    return (
      p.type === 'artist' ||
      p.is_artist === true ||
      p.description?.toLowerCase()?.trim() === 'artista' ||
      p.id.startsWith('art-') ||
      p.id.startsWith('artist-')
    );
  };

  // 1. Filter by Type (Listas / Artistas)
  if (filter === 'playlists') {
    processedPlaylists = processedPlaylists.filter((p) => !checkIsArtist(p));
  } else if (filter === 'artists') {
    processedPlaylists = processedPlaylists.filter((p) => checkIsArtist(p));
  }

  // 2. Filter by search query
  if (librarySearch.trim()) {
    processedPlaylists = processedPlaylists.filter((p) =>
      p.name.toLowerCase().includes(librarySearch.toLowerCase())
    );
  }

  // 3. Separate pinned playlists (like Canciones que te gustan) so they remain pinned at top
  const pinnedPlaylists = processedPlaylists.filter(
    (p) => (p as any).is_pinned || p.id === 'liked-songs'
  );
  const unpinnedPlaylists = processedPlaylists.filter(
    (p) => !((p as any).is_pinned || p.id === 'liked-songs')
  );

  // 4. Sort unpinned items (Recientes puts most recently opened/played first below pinned lists)
  if (sortOrder === 'alfabetico') {
    unpinnedPlaylists.sort((a, b) => (a.name || '').localeCompare(b.name || ''));
  } else if (sortOrder === 'creador') {
    unpinnedPlaylists.sort((a, b) =>
      (a.owner?.display_name || '').localeCompare(b.owner?.display_name || '')
    );
  } else if (sortOrder === 'anadidos') {
    unpinnedPlaylists.reverse();
  } else {
    const sortedRecent = sortPlaylistsByRecentUsage(unpinnedPlaylists);
    unpinnedPlaylists.splice(0, unpinnedPlaylists.length, ...sortedRecent);
  }

  processedPlaylists = [...pinnedPlaylists, ...unpinnedPlaylists];

  // Guarantee official Spotify DJ playlist is in library right after Liked Songs
  if (!processedPlaylists.some((p) => p.id === 'spotify-dj' || p.name?.toLowerCase().trim() === 'dj')) {
    const likedIdx = processedPlaylists.findIndex((p) => p.id === 'liked-songs');
    if (likedIdx >= 0) {
      processedPlaylists.splice(likedIdx + 1, 0, SPOTIFY_DJ_PLAYLIST);
    } else {
      processedPlaylists.unshift(SPOTIFY_DJ_PLAYLIST);
    }
  }

  const getSortLabel = () => {
    switch (sortOrder) {
      case 'recientes':
        return 'Recientes';
      case 'anadidos':
        return 'Añadidos recientemente';
      case 'alfabetico':
        return 'Orden alfabético';
      case 'creador':
        return 'Creador';
      default:
        return 'Recientes';
    }
  };

  const viewingHost=useViewingHost();
  if(viewingHost) return <aside className="h-full w-[clamp(240px,24vw,340px)] shrink-0 overflow-y-auto rounded-lg bg-[#121212]"><HostLibrary/></aside>;

  // Spotify: "Contraer Tu biblioteca" leaves only the covers; "Ampliar" makes it wide with a grid
  if (libSize === 'collapsed') {
    return (
      <aside className="w-[72px] h-full flex flex-col items-center bg-[#121212] rounded-lg select-none shrink-0 text-white py-3 gap-2">
        <button
          onClick={() => setSize('normal')}
          title="Abrir Tu biblioteca"
          aria-label="Abrir Tu biblioteca"
          className="w-10 h-10 rounded-full flex items-center justify-center text-[#b3b3b3] hover:text-white transition-colors cursor-pointer"
        >
          <svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor">
            <path d="M14.5 2.134a1 1 0 0 1 1 0l6 3.464a1 1 0 0 1 .5.866V21a1 1 0 0 1-1 1h-6a1 1 0 0 1-1-1V3a1 1 0 0 1 .5-.866M16 4.732V20h4V7.041zM3 22a1 1 0 0 1-1-1V3a1 1 0 0 1 2 0v18a1 1 0 0 1-1 1m6 0a1 1 0 0 1-1-1V3a1 1 0 0 1 2 0v18a1 1 0 0 1-1 1" />
          </svg>
        </button>
        <div className="relative">
          <button
            data-create-button
            onClick={() => {
              if (!isAuthenticated) {
                useUIStore.getState().openLoginModal();
                return;
              }
              toggleCreateMenu();
            }}
            title="Crear"
            aria-label="Crear"
            className="w-8 h-8 rounded-full bg-[#1f1f1f] hover:bg-[#2a2a2a] flex items-center justify-center text-white cursor-pointer transition-colors"
          >
            <CreateNativeIcon size={16} />
          </button>
          <CreateMenuDropdown />
        </div>
        <div className="flex-1 w-full overflow-y-auto scrollbar-none flex flex-col items-center gap-1 pt-1">
          {!isAuthenticated ? (
            <button
              onClick={() => useUIStore.getState().openLoginModal()}
              title="Iniciar sesión"
              aria-label="Iniciar sesión"
              className="w-10 h-10 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center text-[#1ed760] cursor-pointer transition-colors"
            >
              <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor">
                <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm0 3c1.66 0 3 1.34 3 3s-1.34 3-3 3-3-1.34-3-3 1.34-3 3-3zm0 14.2c-2.5 0-4.71-1.28-6-3.22.03-1.99 4-3.08 6-3.08 1.99 0 5.97 1.09 6 3.08-1.29 1.94-3.5 3.22-6 3.22z"/>
              </svg>
            </button>
          ) : (
            processedPlaylists.map((playlist) => {
            const isLiked = playlist.id === 'liked-songs';
            const autoCover = getPlaylistCover(playlist);
            const cover = isLiked ? 'https://misc.scdn.co/liked-songs/liked-songs-640.jpg' : autoCover === EMPTY_PLAYLIST_COVER ? '' : toHDImage(autoCover);
            const isArtist = checkIsArtist(playlist);
            return (
              <button
                key={playlist.id}
                onClick={() => onSelectPlaylist(playlist)}
                onContextMenu={(e) => {
                  e.preventDefault();
                  openContextMenu(e.clientX, e.clientY, undefined, playlist.id);
                }}
                title={playlist.name}
                className={`p-2 rounded-md cursor-pointer transition-colors ${selectedPlaylistId === playlist.id ? 'bg-[#282828]' : 'hover:bg-[#1a1a1a]'}`}
              >
                {cover ? (
                  <img
                    src={cover}
                    alt={playlist.name}
                    onError={onPlaylistCoverError(playlist)}
                    referrerPolicy="no-referrer"
                    className={`w-12 h-12 object-cover bg-[#282828] ${isArtist ? 'rounded-full' : 'rounded'}`}
                  />
                ) : (
                  <span className="w-12 h-12 rounded bg-[#282828] flex items-center justify-center text-[#b3b3b3]">
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor">
                      <path d="M12 3v10.55c-.59-.34-1.27-.55-2-.55-2.21 0-4 1.79-4 4s1.79 4 4 4 4-1.79 4-4V7h4V3h-6z" />
                    </svg>
                  </span>
                )}
              </button>
            );
          }))}
        </div>
      </aside>
    );
  }

  return (
    <aside className={`${libSize === 'wide' ? 'w-[min(640px,46vw)]' : 'w-[clamp(210px,22vw,300px)]'} h-full flex flex-col bg-[#121212] rounded-lg select-none shrink-0 text-white relative transition-[width] duration-300`}>
      {/* Header: Tu biblioteca + Crear + Expand */}
      <div className="p-4 pb-2 flex items-center justify-between relative group/sidebar-header">
        <button
          onClick={() => setSize('collapsed')}
          className="flex items-center text-[#b3b3b3] hover:text-white transition-colors duration-200 group/collapse-btn overflow-hidden cursor-pointer"
          title="Contraer Tu biblioteca"
        >
          <span className="w-0 group-hover/sidebar-header:w-6 opacity-0 group-hover/sidebar-header:opacity-100 -translate-x-3 group-hover/sidebar-header:translate-x-0 transition-all duration-200 ease-out flex items-center justify-start overflow-hidden mr-0 group-hover/sidebar-header:mr-1 shrink-0">
            <CollapseLibraryNativeIcon size={18} className="text-[#b3b3b3] group-hover/collapse-btn:text-white transition-colors shrink-0" />
          </span>
          <span className="font-bold text-sm text-[#b3b3b3] group-hover/sidebar-header:text-white transition-colors">Tu biblioteca</span>
        </button>

        <div className="flex items-center gap-1 relative">
          <button
            data-create-button
            onClick={() => {
              if (!isAuthenticated) {
                useUIStore.getState().openLoginModal();
                return;
              }
              toggleCreateMenu();
            }}
            title="Crea o importa una playlist"
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-full text-white hover:bg-[#1f1f1f] hover:scale-104 active:scale-95 transition-all"
          >
            <CreateNativeIcon size={16} />
            <span className="text-sm font-bold font-['SpotifyMixUI']">Crear</span>
          </button>

          {/* Create Menu Dropdown */}
          <CreateMenuDropdown />

          <button
            onClick={() => setSize(libSize === 'wide' ? 'normal' : 'wide')}
            title={libSize === 'wide' ? 'Reducir Tu biblioteca' : 'Ampliar Tu biblioteca'}
            className="w-8 h-8 rounded-full flex items-center justify-center text-[#b3b3b3] hover:text-white hover:bg-[#1f1f1f] hover:scale-104 transition-all cursor-pointer"
          >
            <span style={{ transform: libSize === 'wide' ? 'scaleX(-1)' : undefined }} className="flex">
              <ExpandLibraryNativeIcon size={16} />
            </span>
          </button>
        </div>
      </div>

      {isAuthenticated && (
        <>
          {/* Filter Pills */}
          <div className="px-4 py-2 flex items-center gap-2">
            <button
              onClick={() => setFilter(filter === 'playlists' ? 'all' : 'playlists')}
              className={`px-3 py-1 rounded-full text-xs font-semibold transition-all ${
                filter === 'playlists'
                  ? 'bg-white text-black'
                  : 'bg-[#242424] text-white hover:bg-[#2a2a2a]'
              }`}
            >
              Listas
            </button>
            <button
              onClick={() => setFilter(filter === 'artists' ? 'all' : 'artists')}
              className={`px-3 py-1 rounded-full text-xs font-semibold transition-all ${
                filter === 'artists'
                  ? 'bg-white text-black'
                  : 'bg-[#242424] text-white hover:bg-[#2a2a2a]'
              }`}
            >
              Artistas
            </button>
          </div>

          {/* 1:1 Spotify "Importa tu música" Card (matching authentic Spotify library announcement style) */}
          {showImportCard && (
            <div className="mx-2 my-2 p-4 rounded-lg bg-[#242424] relative text-white select-none animate-in fade-in duration-300">
              {/* Close button X */}
              <button
                onClick={handleDismissImportCard}
                className="absolute top-3 right-3 w-6 h-6 rounded-full hover:bg-white/10 text-[#b3b3b3] hover:text-white flex items-center justify-center transition-colors cursor-pointer"
                title="Descartar"
                aria-label="Descartar"
              >
                <CloseNativeIcon size={12} />
              </button>

              <div className="space-y-1 pr-6">
                <h4 className="font-bold text-[14px] leading-tight text-white font-['SpotifyMixUITitle']">
                  Importa tu música
                </h4>
                <p className="text-[12px] text-[#b3b3b3] font-medium leading-snug">
                  Trae tus playlists de YouTube Music, YouTube, Apple Music, Deezer o Spotify.
                </p>
                <div className="pt-2">
                  <button
                    onClick={() => openImportPlaylistDialog()}
                    className="px-4 py-1.5 rounded-full bg-white text-black font-bold text-xs hover:scale-104 active:scale-95 transition-all cursor-pointer shadow-md inline-block font-['SpotifyMixUI']"
                  >
                    Importar playlist
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Search & Sort inside Library */}
          <div className="px-4 py-1.5 flex items-center justify-between text-[#b3b3b3] text-xs relative">
            {showSearchInput ? (
              <div className="flex items-center bg-[#242424] rounded px-2 py-1 flex-1 mr-2">
                <SearchLibraryNativeIcon size={14} className="text-[#b3b3b3] mr-1 shrink-0" />
                <input
                  type="text"
                  value={librarySearch}
                  onChange={(e) => setLibrarySearch(e.target.value)}
                  placeholder="Buscar en tu biblioteca"
                  autoFocus
                  onBlur={() => !librarySearch && setShowSearchInput(false)}
                  className="bg-transparent text-white text-xs outline-none w-full"
                />
              </div>
            ) : (
              <button
                onClick={() => setShowSearchInput(true)}
                className="w-8 h-8 rounded-full flex items-center justify-center hover:text-white hover:bg-[#1f1f1f] transition-colors"
                title="Buscar en tu biblioteca"
              >
                <SearchLibraryNativeIcon size={16} />
              </button>
            )}

            {/* Sort Menu Button */}
            <div className="relative">
              <button
                onClick={toggleSortMenu}
                className="flex items-center gap-1.5 hover:text-white font-medium transition-colors py-1 px-2 rounded hover:bg-[#1f1f1f]"
              >
                <span>{getSortLabel()}</span>
                <SortListNativeIcon size={16} className="text-[#b3b3b3]" />
              </button>

              <SortMenuDropdown />
            </div>
          </div>
        </>
      )}

      {/* Playlists Container */}
      <div className="flex-1 overflow-y-auto px-2 pb-2">
        {!isAuthenticated ? (
          <div className="p-4 mx-2 my-2 rounded-lg bg-[#242424] space-y-3">
            <p className="text-sm font-bold text-white">Disfruta de tu biblioteca</p>
            <p className="text-xs text-[#b3b3b3] leading-relaxed">
              Inicia sesión para ver y crear playlists, álbumes y artistas seguidos.
            </p>
            <button
              onClick={() => useUIStore.getState().openLoginModal()}
              className="px-4 py-2 rounded-full bg-white hover:bg-[#f0f0f0] text-black font-bold text-xs cursor-pointer shadow hover:scale-104 active:scale-95 transition-all"
            >
              Iniciar sesión
            </button>
          </div>
        ) : processedPlaylists.length === 0 ? (
          <div className="p-4 text-center text-[#b3b3b3] space-y-2">
            <p className="text-sm font-semibold text-white">Crea tu primera lista</p>
            <p className="text-xs">Es muy fácil, te echaremos una mano.</p>
          </div>
        ) : viewMode === 'cuadricula' || viewMode === 'cuadricula-compacta' ? (
          <div
            className={`grid gap-2 ${
              libSize === 'wide'
                ? viewMode === 'cuadricula-compacta' ? 'grid-cols-5' : 'grid-cols-4'
                : viewMode === 'cuadricula-compacta' ? 'grid-cols-3' : 'grid-cols-2'
            }`}
          >
            {processedPlaylists.map((playlist) => {
              const isSelected = selectedPlaylistId === playlist.id;
              const isLikedSongs =
                playlist.id === 'liked-songs' ||
                playlist.id === 'collection-tracks' ||
                playlist.name?.toLowerCase().trim() === 'canciones que te gustan';
              const isFolder =
                playlist.type === 'folder' ||
                (playlist as any).is_folder ||
                playlist.name?.toLowerCase().includes('carpeta') ||
                playlist.id?.startsWith('folder:') ||
                playlist.id === 'nueva-carpeta';
              const isArtist =
                playlist.type === 'artist' ||
                playlist.description?.toLowerCase() === 'artista';
              // Own photo, or the automatic one from its songs (collage / first song's cover)
              const autoCover = getPlaylistCover(playlist);
              const coverUrl = autoCover === EMPTY_PLAYLIST_COVER ? '' : toHDImage(autoCover);

              const isPlayingThis =
                isPlaying &&
                ((currentTrack as any)?.playlistId
                  ? (currentTrack as any).playlistId === playlist.id
                  : playlist.tracks?.items?.some((t) => t.id === currentTrack?.id));

              return (
                <div
                  key={playlist.id}
                  data-testid={`playlist-item-${playlist.id}`}
                  onClick={() => onSelectPlaylist(playlist)}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    openContextMenu(e.clientX, e.clientY, undefined, playlist.id);
                  }}
                  className={`p-2 rounded-md cursor-pointer transition-colors group flex flex-col ${
                    isSelected ? 'bg-[#282828]' : 'hover:bg-[#1a1a1a] active:bg-[#121212]'
                  }`}
                >
                  <div className={`relative aspect-square w-full rounded overflow-hidden shadow mb-1.5 bg-[#282828] ${isArtist ? 'rounded-full' : ''}`}>
                    {isLikedSongs ? (
                      <img
                        src="https://misc.scdn.co/liked-songs/liked-songs-640.jpg"
                        alt="Canciones que te gustan"
                        className="w-full h-full object-cover"
                      />
                    ) : isFolder ? (
                      <div className="w-full h-full flex items-center justify-center text-[#b3b3b3]">
                        <svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor">
                          <path d="M10 4H4c-1.1 0-1.99.9-1.99 2L2 18c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V8c0-1.1-.9-2-2-2h-8l-2-2z" />
                        </svg>
                      </div>
                    ) : isArtist ? (
                      <img
                        src={coverUrl || 'https://i.scdn.co/image/ab6761610000e5ebc8be3c6e5a824360d1bffc03'}
                        alt={playlist.name}
                        onError={onPlaylistCoverError(playlist)}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover rounded-full"
                      />
                    ) : coverUrl && !coverUrl.includes('liked-songs') ? (
                      <img
                        src={coverUrl}
                        alt={playlist.name}
                        onError={onPlaylistCoverError(playlist)}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center text-[#b3b3b3]">
                        <svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor">
                          <path d="M12 3v10.55c-.59-.34-1.27-.55-2-.55-2.21 0-4 1.79-4 4s1.79 4 4 4 4-1.79 4-4V7h4V3h-6z" />
                        </svg>
                      </div>
                    )}

                    {/* Centered play/pause on hover */}
                    {!isFolder && (
                      <div className="absolute inset-0 bg-black/50 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                        {isPlayingThis ? (
                          <svg width="24" height="24" viewBox="0 0 24 24" fill="white">
                            <path d="M5.7 3a.7.7 0 0 0-.7.7v16.6a.7.7 0 0 0 .7.7h2.6a.7.7 0 0 0 .7-.7V3.7a.7.7 0 0 0-.7-.7zm10 0a.7.7 0 0 0-.7.7v16.6a.7.7 0 0 0 .7.7h2.6a.7.7 0 0 0 .7-.7V3.7a.7.7 0 0 0-.7-.7z" />
                          </svg>
                        ) : (
                          <svg width="24" height="24" viewBox="0 0 24 24" fill="white">
                            <path d="M7.05 3.606 20.54 11.394a.7.7 0 0 1 0 1.212L7.05 20.394A.7.7 0 0 1 6 19.788V4.212a.7.7 0 0 1 1.05-.606" />
                          </svg>
                        )}
                      </div>
                    )}
                  </div>

                  <div className="flex items-center justify-between w-full">
                    <p
                      className={`text-[14px] font-normal truncate font-['SpotifyMixUI',sans-serif] ${
                        isPlayingThis ? 'text-[#1ed760]' : 'text-white'
                      }`}
                    >
                      {playlist.name}
                    </p>
                    {isPlayingThis && (
                      <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor" className="text-[#1ed760] shrink-0 ml-1">
                        <path d="M9.741.85a.75.75 0 0 1 .375.65v13a.75.75 0 0 1-1.125.65l-6.925-4a3.64 3.64 0 0 1-1.33-4.967 3.64 3.64 0 0 1 1.33-1.332l6.925-4a.75.75 0 0 1 .75 0zm-6.924 5.3a2.14 2.14 0 0 0 0 3.7l5.8 3.35V2.8zm8.683 4.29V5.56a2.75 2.75 0 0 1 0 4.88" />
                        <path d="M11.5 13.614a5.752 5.752 0 0 0 0-11.228v1.55a4.252 4.252 0 0 1 0 8.127z" />
                      </svg>
                    )}
                  </div>
                  {viewMode === 'cuadricula' && (
                    <p className="text-[12px] text-[#b3b3b3] truncate mt-0.5 font-['SpotifyMixUI',sans-serif]">
                      {isLikedSongs ? 'Lista • Canciones guardadas' : stripHtml(playlist.description)}
                    </p>
                  )}
                </div>
              );
            })}
            {/* Archivos locales (at the bottom of library playlists) */}
            <div
              onClick={() => useUIStore.getState().setActiveMainTab('local')}
              className={`p-2 rounded-md cursor-pointer transition-colors flex flex-col ${
                activeMainTab === 'local' ? 'bg-[#282828]' : 'hover:bg-[#1a1a1a] active:bg-[#121212]'
              }`}
            >
              <div className="relative aspect-square w-full rounded overflow-hidden shadow mb-1.5">
                <LocalFilesCover size={200} className="!w-full !h-full" />
              </div>
              <p className="text-[14px] text-white truncate font-['SpotifyMixUI',sans-serif]">Archivos locales</p>
              {viewMode === 'cuadricula' && <p className="text-[12px] text-[#b3b3b3] truncate mt-0.5">Lista • En este dispositivo</p>}
            </div>
          </div>
        ) : (
          /* Standard list rows (Compacta or Lista) */
          <div className="space-y-0.5">
            {processedPlaylists.map((playlist) => {
              const isSelected = selectedPlaylistId === playlist.id;
              const isLikedSongs =
                playlist.id === 'liked-songs' ||
                playlist.id === 'collection-tracks' ||
                playlist.name?.toLowerCase().trim() === 'canciones que te gustan';
              const isFolder =
                playlist.type === 'folder' ||
                (playlist as any).is_folder ||
                playlist.name?.toLowerCase().includes('carpeta') ||
                playlist.id?.startsWith('folder:') ||
                playlist.id === 'nueva-carpeta';
              const isArtist =
                playlist.type === 'artist' ||
                playlist.description?.toLowerCase() === 'artista';
              // Own photo, or the automatic one from its songs (collage / first song's cover)
              const autoCover = getPlaylistCover(playlist);
              const coverUrl = autoCover === EMPTY_PLAYLIST_COVER ? '' : toHDImage(autoCover);

              const isPlayingThis =
                isPlaying &&
                ((currentTrack as any)?.playlistId
                  ? (currentTrack as any).playlistId === playlist.id
                  : playlist.tracks?.items?.some((t) => t.id === currentTrack?.id));

              return (
                <div
                  key={playlist.id}
                  data-testid={`playlist-item-${playlist.id}`}
                  onClick={() => onSelectPlaylist(playlist)}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    openContextMenu(e.clientX, e.clientY, undefined, playlist.id);
                  }}
                  className={`flex items-center gap-3 p-2 rounded-md cursor-pointer transition-colors group ${
                    isSelected
                      ? 'bg-[#282828]'
                      : 'hover:bg-[#1a1a1a] active:bg-[#121212]'
                  } ${viewMode === 'compacta' ? 'py-1' : 'py-2'}`}
                >
                  {/* Thumbnail 48x48 (hidden in compact view mode) */}
                  {viewMode !== 'compacta' && (
                    <div className={`relative w-12 h-12 rounded shrink-0 overflow-hidden shadow bg-[#282828] ${isArtist ? 'rounded-full' : ''}`}>
                      {isLikedSongs ? (
                        <img
                          src="https://misc.scdn.co/liked-songs/liked-songs-640.jpg"
                          alt="Canciones que te gustan"
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover"
                        />
                      ) : isFolder ? (
                        <div className="w-full h-full bg-[#282828] flex items-center justify-center text-[#b3b3b3]">
                          <svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor">
                            <path d="M10 4H4c-1.1 0-1.99.9-1.99 2L2 18c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V8c0-1.1-.9-2-2-2h-8l-2-2z" />
                          </svg>
                        </div>
                      ) : isArtist ? (
                        <img
                          src={coverUrl || 'https://i.scdn.co/image/ab6761610000e5ebc8be3c6e5a824360d1bffc03'}
                          alt={playlist.name}
                          onError={onPlaylistCoverError(playlist)}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover rounded-full"
                        />
                      ) : coverUrl && !coverUrl.includes('liked-songs') ? (
                        <img
                          src={coverUrl}
                          alt={playlist.name}
                          onError={onPlaylistCoverError(playlist)}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center text-[#b3b3b3]">
                          <svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor">
                            <path d="M12 3v10.55c-.59-.34-1.27-.55-2-.55-2.21 0-4 1.79-4 4s1.79 4 4 4 4-1.79 4-4V7h4V3h-6z" />
                          </svg>
                        </div>
                      )}

                      {/* Hover Play/Pause Button directly centered on thumbnail */}
                      {!isFolder && (
                        <div className="absolute inset-0 bg-black/50 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                          {isPlayingThis ? (
                            <svg width="24" height="24" viewBox="0 0 24 24" fill="white">
                              <path d="M5.7 3a.7.7 0 0 0-.7.7v16.6a.7.7 0 0 0 .7.7h2.6a.7.7 0 0 0 .7-.7V3.7a.7.7 0 0 0-.7-.7zm10 0a.7.7 0 0 0-.7.7v16.6a.7.7 0 0 0 .7.7h2.6a.7.7 0 0 0 .7-.7V3.7a.7.7 0 0 0-.7-.7z" />
                            </svg>
                          ) : (
                            <svg width="24" height="24" viewBox="0 0 24 24" fill="white">
                              <path d="M7.05 3.606 20.54 11.394a.7.7 0 0 1 0 1.212L7.05 20.394A.7.7 0 0 1 6 19.788V4.212a.7.7 0 0 1 1.05-.606" />
                            </svg>
                          )}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Info */}
                  <div className="flex-1 min-w-0">
                    <p
                      className={`text-[16px] font-normal truncate font-['SpotifyMixUI',sans-serif] leading-tight ${
                        isPlayingThis ? 'text-[#1ed760]' : 'text-white'
                      }`}
                    >
                      {playlist.name}
                    </p>
                    <div className="flex items-center gap-1.5 text-[14px] text-[#b3b3b3] mt-0.5 truncate font-['SpotifyMixUI',sans-serif]">
                      {playlist.is_pinned && (
                        <PinNativeIcon size={14} className="text-[#1ed760] shrink-0" />
                      )}
                      <span className="truncate">
                        {isLikedSongs
                          ? (() => {
                              const cnt = playlist.tracks?.total ?? playlist.tracks?.items?.length ?? 0;
                              return `Lista • ${cnt} ${cnt === 1 ? 'canción' : 'canciones'}`;
                            })()
                          : playlist.owner?.display_name
                          ? `Lista • ${playlist.owner.display_name}`
                          : stripHtml(playlist.description) || 'Lista'}
                      </span>
                    </div>
                  </div>

                  {/* Playing green speaker icon matching 1:1 real Spotify */}
                  {isPlayingThis && (
                    <span className="text-[#1ed760] shrink-0 ml-auto pr-1 flex items-center" title="Reproduciendo">
                      <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" className="text-[#1ed760]">
                        <path d="M9.741.85a.75.75 0 0 1 .375.65v13a.75.75 0 0 1-1.125.65l-6.925-4a3.64 3.64 0 0 1-1.33-4.967 3.64 3.64 0 0 1 1.33-1.332l6.925-4a.75.75 0 0 1 .75 0zm-6.924 5.3a2.14 2.14 0 0 0 0 3.7l5.8 3.35V2.8zm8.683 4.29V5.56a2.75 2.75 0 0 1 0 4.88" />
                        <path d="M11.5 13.614a5.752 5.752 0 0 0 0-11.228v1.55a4.252 4.252 0 0 1 0 8.127z" />
                      </svg>
                    </span>
                  )}
                </div>
              );
            })}
            {/* Archivos locales (at the bottom of library list) */}
            <div
              onClick={() => useUIStore.getState().setActiveMainTab('local')}
              className={`flex items-center gap-3 p-2 rounded-md cursor-pointer transition-colors ${
                activeMainTab === 'local' ? 'bg-[#282828]' : 'hover:bg-[#1a1a1a] active:bg-[#121212]'
              } ${viewMode === 'compacta' ? 'py-1' : 'py-2'}`}
            >
              {viewMode !== 'compacta' && <LocalFilesCover size={48} className="rounded" />}
              <div className="min-w-0">
                <p className={`text-[14px] truncate font-['SpotifyMixUI',sans-serif] ${activeMainTab === 'local' ? 'text-[#1ed760]' : 'text-white'}`}>
                  Archivos locales
                </p>
                <p className="text-[12px] text-[#b3b3b3] truncate">Lista • En este dispositivo</p>
              </div>
            </div>
          </div>
        )}
      </div>
    </aside>
  );
};
