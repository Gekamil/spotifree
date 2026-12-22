import { useHomePlaylists } from '../../services/useHomePlaylists';
import { HostLibrary, useViewingHost } from '../common/HostLibrary';
import React, { useState, useMemo, useEffect, useRef } from 'react';
import { useSpotifyDataStore, buildDynamicShelves, SPOTIFY_DJ_COVER_IMAGE, getDeletedPlaylistIds } from '../../store/useSpotifyDataStore';
import { usePlayerStore } from '../../store/usePlayerStore';
import { useShallow } from 'zustand/react/shallow';
import { useUIStore } from '../../store/useUIStore';
import { MobileBottomNav } from './MobileBottomNav';
import { MobileSheet, SheetHeader, SheetItem, SheetList } from './MobileSheet';
import { LocalFilesCover, LocalFilesView } from '../common/LocalFilesView';
import { LOCAL_FILES_EVENT, LOCAL_FILES_PLAYLIST_ID, listLocalTracks } from '../../utils/localFiles';
import { deviceTracks, scanDeviceMusic } from '../../utils/nativeLocalMusic';
import { dedupeHomeShelves, useSpotifreeMixes, withSpotifreeShelves } from '../../services/spotifreeMixes';
import { resolveArtistName } from '../../services/artistService';
import { MobileMiniPlayer } from './MobileMiniPlayer';
import { MobileNowPlayingModal } from './MobileNowPlayingModal';
import { MobileHeader, type HomeFilterTab } from './MobileHeader';
import { MobileProfileDrawer } from './MobileProfileDrawer';
import { confirmDialog } from '../common/ConfirmDialog';
import { useSharedSessionStore } from '../../services/sharedSessionService';
import { MobilePlaylistView } from './MobilePlaylistView';
import { MobileSearchView } from './MobileSearchView';
import { MobileSpotlightCard, type MobileSpotlightCardData } from './MobileSpotlightCard';
import { selectDynamicSpotlightPicks, createSpotlightSessionSeed } from '../../utils/spotlightRecommendations';
import { buildPlaylistShareUrl } from '../../utils/shareLinks';
import { MobileCreateSheet } from './MobileCreateSheet';
import { MobileProfileView } from './MobileProfileView';
import { MobileSettingsView } from './MobileSettingsView';
import { MobileRecentsView } from './MobileRecentsView';
import { MobileStatsView } from './MobileStatsView';
import { MobileAddLibraryItemsModal, type LibraryCandidateItem } from './MobileAddLibraryItemsModal';
import { MessagesNotificationsModal } from '../modals/MessagesNotificationsModal';
import { LoginModal } from '../desktop/LoginModal';
import { loginAsGuest } from '../../services/spotifreeAuth';
import { AIDJView } from '../dj/AIDJView';
import { SpotifyDJVisualizer } from '../dj/SpotifyDJVisualizer';
import { InteractiveMusicWaves } from '../dj/InteractiveMusicWaves';
import { useAIDJStore } from '../../services/aiDJService';
import { recordRecentPlaylistUsage, RECENT_PLAYLISTS_UPDATED_EVENT, sortPlaylistsByRecentUsage, getPlaylistPlayCounts, getRecentPlaylistTimestamps, PLAYLIST_PLAYS_UPDATED_EVENT } from '../../utils/recentPlaylists';
import { computeDynamicHomeShortcuts } from '../../utils/homeShortcuts';
import { normalizeHomeShelvesTitles } from '../../utils/dynamicShelfTitle';
import { togglePlaylistPin } from '../../utils/playlistPin';
import { shrinkImageFileToDataUrl } from '../../utils/imageUpload';
import { useStatsStore } from '../../store/useStatsStore';
import { PinIcon } from '../icons/SpotifyIcons';
import { aiDJVoiceService } from '../../services/aiDJVoiceService';
import type { Playlist } from '../../types/spotify';
import { resolveVibrantColor, extractDominantColorFromImage } from '../../utils/spotifyColor';
import {
  isPlaylistDownloaded,
  getDownloadedPlaylists,
  getAllDownloadedTrackIds,
  onDownloadsChanged,
  downloadPlaylist,
  deleteDownloadedPlaylist,
} from '../../utils/offlineStorage';
import { getCustomLikedSongs } from '../../utils/userStorage';
import {
  ShareNativeIcon,
  EditNativeIcon,
  DownloadCircleNativeIcon,
  DownloadActiveCircleNativeIcon,
  QueueNativeIcon,
} from '../icons/SpotifyNativeIcons';
import { handleImageError } from '../../utils/imageFallback';
import { getPlaylistCover, onPlaylistCoverError, useAutoCovers } from '../../utils/playlistCover';
import { stripHtml } from '../../utils/formatters';
import { RotatingDJBannerText } from '../../utils/djMessages';
import { SpotifyImage } from '../common/SpotifyImage';
import { SpotifyHomeSkeleton } from '../common/SpotifyHomeSkeleton';
import { isAIDJPlaylist } from '../../utils/djIdentifiers';
import { pickPlaylistStartTrack } from '../../utils/shuffleOrder';

// A transient change of viewport can unmount the mobile layout while the
// audio engine continues. Keep only the open DJ view across that remount.
type DJView = { playlist: Playlist; player: boolean; user: string | undefined; at: number };
let recentDJView: DJView | null = null;

function restoredDJView() {
  const account = useSpotifyDataStore.getState();
  if (!recentDJView || !account.isAuthenticated || account.user?.id !== recentDJView.user ||
      Date.now() - recentDJView.at > 30000) return null;
  try {
    return localStorage.getItem('spotifree_dj_mode') === 'true' ? recentDJView : null;
  } catch { return null; }
}

export const MobileLayout: React.FC = () => {
  const [restored] = useState(restoredDJView);
  const viewingHost=useViewingHost();
  const [mobileTab, setMobileTab] = useState<'home' | 'search' | 'library' | 'playlist' | 'profile' | 'settings' | 'dj' | 'local' | 'recents' | 'stats'>(restored ? 'playlist' : 'home');
  const [scrollOffset, setScrollOffset] = useState(0);
  const [localCount, setLocalCount] = useState(0);
  useEffect(() => {
    const load = () =>
      Promise.all([listLocalTracks(), getAllDownloadedTrackIds()]).then(([t, dlIds]) => {
        const dev = deviceTracks();
        const combined = new Set<string>();
        dev.forEach((x) => combined.add(x.id));
        t.forEach((x) => combined.add(x.id));
        dlIds.forEach((id) => combined.add(id));
        setLocalCount(combined.size);
      });
    load();
    // APK: the phone's music (only if the permission was already given; it is asked in Archivos locales)
    void scanDeviceMusic(false);
    window.addEventListener(LOCAL_FILES_EVENT, load);
    const openStats = () => setMobileTab('stats');
    window.addEventListener('spotifree:open_stats', openStats);
    const unsubDownloads = onDownloadsChanged(load);
    return () => {
      window.removeEventListener(LOCAL_FILES_EVENT, load);
      window.removeEventListener('spotifree:open_stats', openStats);
      unsubDownloads();
    };
  }, []);
  const [homeFilter, setHomeFilter] = useState<HomeFilterTab>('todo');
  const [libraryFilter, setLibraryFilter] = useState<'all' | 'playlists' | 'artists' | 'downloaded'>('all');
  const [isLibrarySearching, setIsLibrarySearching] = useState(false);
  const [librarySearchQuery, setLibrarySearchQuery] = useState('');
  const [selectedPlaylist, setSelectedPlaylist] = useState<Playlist | null>(restored?.playlist ?? null);
  const [isFullPlayerOpen, setIsFullPlayerOpen] = useState(restored?.player ?? false);
  React.useLayoutEffect(() => {
    recentDJView = null;
    return () => {
      if (mobileTab !== 'playlist' || !selectedPlaylist) return;
      try {
        if (localStorage.getItem('spotifree_dj_mode') !== 'true') return;
        recentDJView = { playlist: selectedPlaylist, player: isFullPlayerOpen,
          user: useSpotifyDataStore.getState().user?.id, at: Date.now() };
      } catch {}
    };
  }, [mobileTab, selectedPlaylist, isFullPlayerOpen]);

  useEffect(() => {
    const handleOpenFull = () => setIsFullPlayerOpen(true);
    window.addEventListener('spotifree_open_full_player', handleOpenFull);
    return () => window.removeEventListener('spotifree_open_full_player', handleOpenFull);
  }, []);

  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [isNotificationsOpen, setIsNotificationsOpen] = useState(false);
  const [isAddLibraryModalOpen, setIsAddLibraryModalOpen] = useState(false);
  const [lastVibrantColor, setLastVibrantColor] = useState('#452a6d');

  // Long-press playlist deletion & options state
  const [longPressedPlaylistId, setLongPressedPlaylistId] = useState<string | null>(null);
  const [playlistMenuTarget, setPlaylistMenuTarget] = useState<Playlist | null>(null);
  const [isEditingTarget, setIsEditingTarget] = useState(false);
  const [editTargetName, setEditTargetName] = useState('');
  const [editTargetCover, setEditTargetCover] = useState('');
  const [editTargetDesc, setEditTargetDesc] = useState('');
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const longPressTimeoutRef = useRef<any>(null);
  const djCardTouchRef = useRef<{ x: number; y: number; time: number } | null>(null);
  const lastDJCardTapRef = useRef<number>(0);
  const mobileScrollRef = useRef<HTMLDivElement>(null);
  const editTargetFileInputRef = useRef<HTMLInputElement>(null);
  const totalTracksPlayed = useStatsStore((s) => s.totalTracksPlayed);
  const [shortcutUsageVersion, setShortcutUsageVersion] = useState(0);
  useEffect(() => {
    const bump = () => setShortcutUsageVersion((v) => v + 1);
    window.addEventListener(RECENT_PLAYLISTS_UPDATED_EVENT, bump);
    window.addEventListener(PLAYLIST_PLAYS_UPDATED_EVENT, bump);
    return () => {
      window.removeEventListener(RECENT_PLAYLISTS_UPDATED_EVENT, bump);
      window.removeEventListener(PLAYLIST_PLAYS_UPDATED_EVENT, bump);
    };
  }, []);

  // Android Hardware Back & Gesture Navigation Handler
  useEffect(() => {
    const handleAndroidBack = (e: any) => {
      // 1. Full Player Modal
      if (isFullPlayerOpen) {
        setIsFullPlayerOpen(false);
        if (e.detail && typeof e.detail.setHandled === 'function') e.detail.setHandled();
        return;
      }
      // 2. Overlays & Sheets
      if (isNotificationsOpen) {
        setIsNotificationsOpen(false);
        if (e.detail && typeof e.detail.setHandled === 'function') e.detail.setHandled();
        return;
      }
      if (isCreateOpen) {
        setIsCreateOpen(false);
        if (e.detail && typeof e.detail.setHandled === 'function') e.detail.setHandled();
        return;
      }
      if (isAddLibraryModalOpen) {
        setIsAddLibraryModalOpen(false);
        if (e.detail && typeof e.detail.setHandled === 'function') e.detail.setHandled();
        return;
      }
      if (playlistMenuTarget || isEditingTarget) {
        setPlaylistMenuTarget(null);
        setIsEditingTarget(false);
        if (e.detail && typeof e.detail.setHandled === 'function') e.detail.setHandled();
        return;
      }
      if (longPressedPlaylistId) {
        setLongPressedPlaylistId(null);
        if (e.detail && typeof e.detail.setHandled === 'function') e.detail.setHandled();
        return;
      }
      // 3. Playlist detail view
      if (selectedPlaylist) {
        setSelectedPlaylist(null);
        setMobileTab('home');
        if (e.detail && typeof e.detail.setHandled === 'function') e.detail.setHandled();
        return;
      }
      // 4. Sub-tabs (Search, Library, DJ, Profile, Settings)
      if (mobileTab !== 'home') {
        setMobileTab('home');
        if (e.detail && typeof e.detail.setHandled === 'function') e.detail.setHandled();
        return;
      }
    };

    window.addEventListener('spotifree_android_back', handleAndroidBack);
    return () => window.removeEventListener('spotifree_android_back', handleAndroidBack);
  }, [
    isFullPlayerOpen,
    isNotificationsOpen,
    isCreateOpen,
    isAddLibraryModalOpen,
    playlistMenuTarget,
    isEditingTarget,
    longPressedPlaylistId,
    selectedPlaylist,
    mobileTab,
  ]);

  useEffect(() => {
    const handleOpen = (e: any) => {
      if (!useSpotifyDataStore.getState().isAuthenticated) {
        useUIStore.getState().openLoginModal();
        return;
      }
      if (e.detail) {
        setSelectedPlaylist(e.detail);
        setMobileTab('playlist');
      }
    };
    window.addEventListener('spotifree_open_playlist', handleOpen);
    (window as any).__mobileSelectPlaylist = (pl: Playlist) => {
      if (!useSpotifyDataStore.getState().isAuthenticated) {
        useUIStore.getState().openLoginModal();
        return;
      }
      setSelectedPlaylist(pl);
      setMobileTab('playlist');
    };
    return () => {
      window.removeEventListener('spotifree_open_playlist', handleOpen);
      delete (window as any).__mobileSelectPlaylist;
    };
  }, []);

  const startLongPress = (pl: Playlist) => {
    longPressTimeoutRef.current = setTimeout(() => {
      try {
        if (navigator && typeof navigator.vibrate === 'function') {
          navigator.vibrate(40);
        }
      } catch {}
      setLongPressedPlaylistId(pl.id);
    }, 450);
  };

  const cancelLongPress = () => {
    if (longPressTimeoutRef.current) {
      clearTimeout(longPressTimeoutRef.current);
      longPressTimeoutRef.current = null;
    }
  };

  const openPlaylistOptions = (pl: Playlist) => {
    setPlaylistMenuTarget(pl);
    setLongPressedPlaylistId(null);
    setIsEditingTarget(false);
    setEditTargetName(pl.name || '');
    setEditTargetCover(pl.images?.[0]?.url || '');
    setEditTargetDesc(pl.description || '');
  };

  const handleDeletePlaylist = async (id: string) => {
    const name = playlistMenuTarget?.name || 'esta playlist';
    setPlaylistMenuTarget(null);
    setLongPressedPlaylistId(null);
    const ok = await confirmDialog({
      title: '¿Eliminar de Tu biblioteca?',
      body: `Se eliminará «${name}» de Tu biblioteca. Podrás recuperarla durante 90 días en Ajustes › Recuperar playlists.`,
      confirmLabel: 'Eliminar',
    });
    if (!ok) return;
    useSpotifyDataStore.getState().deletePlaylist(id);
    setToastMessage('Se ha eliminado de tu biblioteca');
    setTimeout(() => setToastMessage(null), 2500);
  };

  const handleSavePlaylistEdit = () => {
    if (!playlistMenuTarget) return;
    const cleanId = playlistMenuTarget.id;
    const newName = editTargetName.trim() || playlistMenuTarget.name;
    const newDesc = editTargetDesc.trim();
    const newCover = editTargetCover.trim();

    useSpotifyDataStore.getState().updatePlaylist(cleanId, {
      name: newName,
      description: newDesc,
      images: newCover ? [{ url: newCover }] : playlistMenuTarget.images,
    });

    setToastMessage('Playlist actualizada');
    setIsEditingTarget(false);
    setPlaylistMenuTarget(null);
    setTimeout(() => setToastMessage(null), 2500);
  };

  const handleSharePlaylistTarget = async () => {
    if (!playlistMenuTarget) return;
    const { createPlaylistShareLink } = await import('../../services/sharedPlaylists');
    const shareUrl = await createPlaylistShareLink(playlistMenuTarget.id).catch(
      () => buildPlaylistShareUrl(playlistMenuTarget.id)
    );
    if (navigator.share) {
      try {
        await navigator.share({
          title: playlistMenuTarget.name,
          text: `Escucha ${playlistMenuTarget.name} en Spotifree`,
          url: shareUrl,
        });
        setPlaylistMenuTarget(null);
        return;
      } catch {}
    }
    try {
      await navigator.clipboard.writeText(shareUrl);
      setToastMessage('¡Enlace copiado al portapapeles!');
    } catch {
      setToastMessage('Enlace listo');
    }
    setPlaylistMenuTarget(null);
    setTimeout(() => setToastMessage(null), 2500);
  };

  const handleAddToQueueTarget = () => {
    if (!playlistMenuTarget) return;
    const cached = (useSpotifyDataStore.getState().playlistDetailsCache as any)[playlistMenuTarget.id];
    const tracks = cached?.tracks?.items || playlistMenuTarget.tracks?.items || [];
    if (tracks.length > 0) {
      tracks.forEach((t: any) => usePlayerStore.getState().addToQueue(t));
      setToastMessage(`Añadidas ${tracks.length} canciones a la cola`);
    } else {
      setToastMessage('Playlist añadida a la cola');
    }
    setPlaylistMenuTarget(null);
    setTimeout(() => setToastMessage(null), 2500);
  };

  const handleToggleDownloadTarget = async () => {
    if (!playlistMenuTarget) return;
    const isDownloaded = isPlaylistDownloaded(playlistMenuTarget.id);
    if (isDownloaded) {
      await deleteDownloadedPlaylist(playlistMenuTarget.id);
      setToastMessage('Descarga eliminada');
    } else {
      const target = playlistMenuTarget;
      setPlaylistMenuTarget(null);
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        setToastMessage('Modo avión: conéctate a internet para descargar playlists');
        setTimeout(() => setToastMessage(null), 3000);
        return;
      }
      const cleanPid = target.id.replace(/^spotify:playlist:/, '').replace(/^spotify:album:/, 'alb-').split('?')[0];
      const cached =
        (useSpotifyDataStore.getState().playlistDetailsCache as any)[target.id] ||
        (useSpotifyDataStore.getState().playlistDetailsCache as any)[cleanPid];
      let tracks = cached?.tracks?.items || target.tracks?.items || [];
      if (tracks.length === 0 && typeof window !== 'undefined') {
        try {
          const savedRaw = window.localStorage.getItem(`spotifree_playlist_tracks_${cleanPid}`);
          if (savedRaw) tracks = JSON.parse(savedRaw);
        } catch {}
      }
      if (tracks.length === 0 && cleanPid) {
        setToastMessage('Cargando canciones de la playlist…');
        try {
          const resPl = await fetch(`/api/spotify/playlist/${encodeURIComponent(cleanPid)}`);
          if (resPl.ok) {
            const dataPl = await resPl.json();
            if (Array.isArray(dataPl?.tracks?.items) && dataPl.tracks.items.length > 0) {
              tracks = dataPl.tracks.items;
            }
          }
        } catch {}
      }
      setToastMessage(`Descargando ${tracks.length} canciones…`);
      const res = await downloadPlaylist(target, tracks, (done, total) => setToastMessage(`Descargando canciones (${done}/${total})…`));
      setToastMessage(
        res.offline
          ? 'Modo avión: conéctate para descargar'
          : res.downloaded > 0
          ? `${res.downloaded} de ${res.total} canciones guardadas para modo avión`
          : 'No se pudo descargar ninguna canción. Inténtalo de nuevo.'
      );
      setTimeout(() => setToastMessage(null), 3500);
      return;
    }
    setPlaylistMenuTarget(null);
    setTimeout(() => setToastMessage(null), 2500);
  };

  useEffect(() => {
    if (typeof window !== 'undefined') {
      (window as any).__setMobileTab = setMobileTab;
    }
  }, []);

  const { currentTrack, isPlaying, currentContextId, likedTrackIds } = usePlayerStore(
    useShallow((s) => ({ currentTrack: s.currentTrack, isPlaying: s.isPlaying, currentContextId: s.currentContextId, likedTrackIds: s.likedTrackIds }))
  );
  const { djThemeColor, visualizerState, voiceLevel } = useAIDJStore(
    useShallow((s) => ({
      djThemeColor: s.djThemeColor,
      visualizerState: s.visualizerState,
      voiceLevel: s.voiceLevel,
    }))
  );


  const isCardPlaying = (cardId: string, cardName: string) => {
    if (!isPlaying || !cardId) return false;
    const cleanCardId = String(cardId).trim();
    if (!cleanCardId || cleanCardId === 'undefined' || cleanCardId === 'null') return false;
    if (currentContextId && (currentContextId === cleanCardId)) return true;
    if (cardId === 'liked-songs' && currentTrack && likedTrackIds.includes(currentTrack.id)) return true;
    if (currentTrack) {
      if (currentTrack.album?.id && currentTrack.album.id === cleanCardId) return true;
      if (
        currentTrack.album?.name &&
        cardName &&
        cardName.trim().length > 2 &&
        !/^(lista sin t[íi]tulo|untitled)/i.test(cardName) &&
        currentTrack.album.name.trim().toLowerCase() === cardName.trim().toLowerCase()
      ) {
        return true;
      }
      if ((currentTrack as any).playlistId && (currentTrack as any).playlistId === cleanCardId) return true;
    }
    return false;
  };

  const checkIsMobileArtist = (p: any): boolean => {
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

  const { isAuthenticated, isGuest, user, playlists, dynamicShelves, quickAccessCards, featuredMessage, isLoading } = useSpotifyDataStore();
  const availableShelves = useHomePlaylists(useMemo(()=>dynamicShelves?.length ? dynamicShelves : buildDynamicShelves(user, playlists, featuredMessage),[dynamicShelves,user,playlists,featuredMessage]));
  const sfMixes = useSpotifreeMixes((s) => s.mixes);
  const sfArtists = useSpotifreeMixes((s) => s.suggestedArtists);
  const autoCoverVersion = useAutoCovers((s) => s.version); // playlist collages ready → repaint
  // "Mostrar todo" of a Home section (a grid page; closes when leaving Home)
  const [seeAllShelf, setSeeAllShelf] = useState<{ title: string; prefix?: string; cards: Array<{ id: string; title: string; subtitle: string; image: string }> } | null>(null);
  const { openLoginModal, sortOrder, setSortOrder, viewMode, setViewMode } = useUIStore();

  useEffect(() => {
    if (mobileTab !== 'home') setSeeAllShelf(null);
  }, [mobileTab]);

  useEffect(() => {
    if (!isAuthenticated && mobileTab !== 'home') {
      setMobileTab('home');
      setSelectedPlaylist(null);
      openLoginModal();
    }
  }, [isAuthenticated, mobileTab, openLoginModal]);
  const [isMobileSortSheetOpen, setIsMobileSortSheetOpen] = useState(false);
  const [isProfileDrawerOpen, setIsProfileDrawerOpen] = useState(false);

  const getSortLabel = () => {
    switch (sortOrder) {
      case 'recientes':
        return 'Recientes';
      case 'anadidos':
        return 'Añadidos recientemente';
      case 'alfabetico':
        return 'Alfabético';
      case 'creador':
        return 'Creador';
      default:
        return 'Recientes';
    }
  };

  const handleCreatePlaylist = (name: string) => {
    // Same path as desktop: saved in every storage layer + cloud account, marked as the user's own
    const newPlaylist = useSpotifyDataStore.getState().createPlaylist(name);
    setSelectedPlaylist(newPlaylist);
    setMobileTab('playlist');
  };

  // Quick Access Shortcuts: dynamically ranked by most-listened playlists, recency, pins & library order
  const shortcuts = useMemo(() => {
    if (!isAuthenticated) return [];
    const statsState = useStatsStore.getState();
    const deletedIds = getDeletedPlaylistIds();
    const list = computeDynamicHomeShortcuts({
      playlists,
      quickAccessCards,
      deletedIds,
      recentTimestamps: getRecentPlaylistTimestamps(),
      playCounts: getPlaylistPlayCounts(),
      trackStats: statsState.tracks,
      artistStats: statsState.artists,
      limit: 8,
    });
    if (list.length > 0) return list;
    return playlists
      .filter((p) => !deletedIds.has(p.id) && !p.id.includes('collection:tracks') && p.type !== 'folder')
      .slice(0, 8)
      .map((p) => ({
        id: p.id,
        name: p.name,
        image: getPlaylistCover(p),
        color: '#282828',
      }));
  }, [quickAccessCards, playlists, isAuthenticated, totalTracksPlayed, shortcutUsageVersion, autoCoverVersion]);

  // Comprehensive shelves: Editorial / New Releases / Mixes first, matching Spotify Real Home
  const shelves = useMemo(() => {
    if (!isAuthenticated) return [];
    const shortcutIds = new Set(shortcuts.map((s: any) => s.id));
    const withoutShortcuts = <T extends { cards: Array<{ id: string }> }>(l: T[]): T[] =>
      l.map((s) => ({ ...s, cards: s.cards.filter((c) => !shortcutIds.has(c.id)) })).filter((s) => s.cards.length > 0);
    const list: Array<{
      id: string;
      title: string;
      prefix?: string;
      cards: Array<{ id: string; title: string; subtitle: string; image: string }>;
    }> = [];

    const deletedIds = getDeletedPlaylistIds();

    // 1. Base dynamic shelves (New Releases, Spotifree Mixes, Hecho para ti) come FIRST (matching Screenshot 1)
    const base = withSpotifreeShelves(
      availableShelves,
      sfMixes,
      user?.display_name,
      sfArtists
    );

    base
      .filter((s) => !s.title.toLowerCase().includes('pódcast') && !s.title.toLowerCase().includes('audiolibro'))
      .forEach((s) => {
        const filteredCards = s.cards.filter((c) => !deletedIds.has(c.id));
        if (filteredCards.length > 0) {
          list.push({
            id: s.id,
            title: s.title,
            prefix: s.prefix,
            cards: filteredCards.map((c) => ({
              id: c.id,
              title: c.title,
              subtitle: stripHtml(c.subtitle),
              image: c.image,
            })),
          });
        }
      });

    // 2. User's Playlists shelf ("Tus playlists") further down
    const userLists = playlists.filter(
      (p) =>
        !deletedIds.has(p.id) &&
        !p.id.includes('collection:tracks') &&
        p.type !== 'folder' &&
        (p.id !== 'liked-songs' || (p.tracks?.items?.length || 0) > 0)
    );
    if (userLists.length > 0) {
      list.push({
        id: 'shelf-tus-playlists',
        title: 'Tus playlists',
        cards: userLists.map((p) => ({
          id: p.id,
          title: p.name,
          subtitle: stripHtml(p.description) || `De ${p.owner?.display_name || user?.display_name || 'ti'}`,
          image: getPlaylistCover(p),
        })),
      });
    }

    if (homeFilter === 'musica') {
      return normalizeHomeShelvesTitles(withoutShortcuts(dedupeHomeShelves(list.filter((s) => !s.title.toLowerCase().includes('noticias') && !s.title.toLowerCase().includes('podcast')) as any) as typeof list));
    }

    // No playlist twice on Home
    return normalizeHomeShelvesTitles(withoutShortcuts(dedupeHomeShelves(list as any) as typeof list));
  }, [playlists, dynamicShelves, user, featuredMessage, homeFilter, availableShelves, sfMixes, sfArtists, shortcuts, autoCoverVersion, isAuthenticated]);

  const { visibleMobileShelves, mobileSpotlightItems } = useMemo(() => {
    const { picks, updatedShelves } = selectDynamicSpotlightPicks(shelves, {
      maxPicks: 2,
      minCarouselRemainder: 4,
      sessionSeed: createSpotlightSessionSeed(),
      defaultLabel: 'Especialmente para ti',
      primaryLabel: 'Especialmente para ti',
      skipArtistShelves: true,
    });

    return {
      visibleMobileShelves: updatedShelves,
      mobileSpotlightItems: picks.map((p) => ({
        sectionTitle: p.label || 'Especialmente para ti',
        card: p.card as MobileSpotlightCardData,
      })),
    };
  }, [shelves]);

  const [, setRecentPlTick] = useState(0);
  useEffect(() => {
    const onRecentPl = () => setRecentPlTick((t) => t + 1);
    window.addEventListener(RECENT_PLAYLISTS_UPDATED_EVENT, onRecentPl);
    return () => window.removeEventListener(RECENT_PLAYLISTS_UPDATED_EVENT, onRecentPl);
  }, []);

  const handleSelectPlaylistById = (id: string, customName?: string, customImage?: string, albumArtist?: string) => {
    const cleanId = id.replace(/^spotify:(playlist|album):/, '').split('?')[0];
    recordRecentPlaylistUsage(cleanId || id);
    if (isAIDJPlaylist({ id: cleanId, name: customName })) {
      aiDJVoiceService.unlockAudioForMobile();
      if (mobileScrollRef.current) {
        mobileScrollRef.current.scrollTop = 0;
      }
      setMobileTab('dj');
      const dj = useAIDJStore.getState();
      if (!dj.isDJModeActive || dj.djTracks.length === 0) {
        useAIDJStore.setState({ isDJModeActive: true, isThinking: true, visualizerState: 'speaking', voiceLevel: 0.35 });
        setTimeout(() => {
          const currentDJ = useAIDJStore.getState();
          if (!currentDJ.isDJModeActive || currentDJ.djTracks.length === 0) {
            void currentDJ.startDJSession(false, { speakFirst: true });
          }
        }, 30);
      } else if (dj.djTracks.length > 0) {
        const p = usePlayerStore.getState();
        if (!p.isPlaying) {
          const t = dj.djTracks[0];
          if (t) p.playTrack(t, dj.djTracks, 'dj-session');
        }
      }
      return;
    }
    if (cleanId === LOCAL_FILES_PLAYLIST_ID) {
      setMobileTab('local');
      return;
    }

    const sfMix = useSpotifreeMixes.getState().mixes.find((m) => m.id === cleanId || m.id === id);
    if (sfMix) {
      const color = resolveVibrantColor(cleanId, customName || cleanId);
      setLastVibrantColor(color);
      setSelectedPlaylist(sfMix);
      setMobileTab('playlist');
      if (mobileScrollRef.current) mobileScrollRef.current.scrollTop = 0;
      return;
    }

    if (!isAuthenticated) {
      openLoginModal();
      return;
    }

    if (mobileScrollRef.current) {
      mobileScrollRef.current.scrollTop = 0;
    }

    const color = resolveVibrantColor(cleanId, customName || cleanId);
    setLastVibrantColor(color);

    if (customImage) {
      extractDominantColorFromImage(customImage).then((hex) => {
        if (hex) setLastVibrantColor(hex);
      });
    }

    const cached = useSpotifyDataStore.getState().playlistDetailsCache[cleanId];
    if (cached) {
      setSelectedPlaylist(cached);
      setMobileTab('playlist');
      return;
    }

    const found = playlists.find((p) => p.id === cleanId || p.id === id);
    if (found) {
      setSelectedPlaylist(found);
      setMobileTab('playlist');
      return;
    }

    const isArtist = cleanId.startsWith('art-') || cleanId.startsWith('artist-');
    const isAlbum = cleanId.startsWith('alb-') || cleanId.startsWith('album-');
    let fallbackAlbumName = '';
    if (cleanId.startsWith('alb-name-')) {
      try { fallbackAlbumName = decodeURIComponent(cleanId.replace(/^alb-name-/, '')); } catch {}
    }
    const resolvedName = customName || fallbackAlbumName || (isArtist ? resolveArtistName(cleanId) : isAlbum ? 'Álbum' : cleanId === 'liked-songs' ? 'Canciones que te gustan' : 'Playlist');

    const placeholder: Playlist = {
      id: cleanId,
      name: resolvedName,
      description: isArtist ? 'Artista' : isAlbum ? 'Álbum' : '',
      type: isArtist ? 'artist' : isAlbum ? 'album' : 'playlist',
      images: customImage ? [{ url: customImage }] : [],
      owner: { display_name: albumArtist || 'Spotify', id: 'spotify' },
      tracks: { total: 0, items: [] },
    } as any;

    setSelectedPlaylist(placeholder);
    setMobileTab('playlist');
  };

  const handleOpenDJPlaylist = () => {
    aiDJVoiceService.unlockAudioForMobile();
    lastDJCardTapRef.current = Date.now();
    handleSelectPlaylistById('spotify-dj');
  };

  const handleDJTouchStart = (e: React.TouchEvent) => {
    aiDJVoiceService.unlockAudioForMobile();
    if (e.touches && e.touches[0]) {
      djCardTouchRef.current = {
        x: e.touches[0].clientX,
        y: e.touches[0].clientY,
        time: Date.now(),
      };
    }
  };

  const handleDJTouchEnd = (e: React.TouchEvent) => {
    if (djCardTouchRef.current && e.changedTouches && e.changedTouches[0]) {
      const dx = Math.abs(e.changedTouches[0].clientX - djCardTouchRef.current.x);
      const dy = Math.abs(e.changedTouches[0].clientY - djCardTouchRef.current.y);
      const dt = Date.now() - djCardTouchRef.current.time;
      if (dx < 28 && dy < 28 && dt < 800) {
        handleOpenDJPlaylist();
      }
    }
    djCardTouchRef.current = null;
  };

  const handleDJClick = () => {
    if (Date.now() - lastDJCardTapRef.current > 400) {
      handleOpenDJPlaylist();
    }
  };

  const handleAddLibraryItems = (items: LibraryCandidateItem[]) => {
    const currentPlaylists = useSpotifyDataStore.getState().playlists;
    let savedList: string[] = [];
    try {
      const raw = window.localStorage.getItem('spotifree_saved_library_playlists');
      if (raw) savedList = JSON.parse(raw);
    } catch {}

    items.forEach((item) => {
      if (!savedList.includes(item.id)) {
        savedList.push(item.id);
      }
    });

    try {
      window.localStorage.setItem('spotifree_saved_library_playlists', JSON.stringify(savedList));
    } catch {}

    items.forEach((item) => {
      if (!currentPlaylists.some((p) => p.id === item.id)) {
        const isArt = item.type === 'artist';
        const newPl: Playlist = {
          id: item.id,
          name: item.name,
          description: isArt ? 'Artista oficial' : 'Playlist añadida a tu biblioteca',
          images: [{ url: item.image, height: 300, width: 300 }],
          owner: {
            id: isArt ? item.id : 'spotify',
            display_name: isArt ? 'Artista' : 'Spotify',
          },
          tracks: { href: '', total: 20, items: [] },
          type: (isArt ? 'artist' : 'playlist') as any,
          uri: `spotify:${isArt ? 'artist' : 'playlist'}:${item.id}`,
          is_saved_in_library: true,
        } as any;
        useSpotifyDataStore.getState().addCustomPlaylist(newPl);
      }
    });
  };

  return (
    <div
      className="h-[100dvh] w-screen flex flex-col bg-[#121212] text-white overflow-hidden font-['SpotifyMixUI'] select-none relative"
    >
      {mobileTab !== 'playlist' && <div className="sf-ios-pwa-top-cap" aria-hidden="true" />}
      {/* Scrollable Center Content */}
      <div
        ref={mobileScrollRef}
        data-mobile-scroll
        onScroll={(e) => setScrollOffset(e.currentTarget.scrollTop)}
        className={`flex-1 overflow-x-hidden ${mobileTab === 'dj' ? 'overflow-hidden h-full flex flex-col' : 'overflow-y-auto scroll-smooth overscroll-contain'}`}
        style={{
          WebkitOverflowScrolling: 'touch',
          paddingBottom: mobileTab === 'dj' ? '0px' : 'calc(144px + var(--sab, 0px))',
        }}
      >
        {/* HOME → "Mostrar todo" of a section: the whole section in a grid */}
        {mobileTab === 'home' && seeAllShelf && (
          <div className="min-h-full spf-page-push pb-6">
            <div
              className="sticky top-0 z-20 px-2 pb-2 bg-[#121212] flex items-center gap-2"
              style={{ paddingTop: 'calc(8px + var(--sat))' }}
            >
              <button
                onClick={() => setSeeAllShelf(null)}
                className="w-10 h-10 flex items-center justify-center rounded-full active:bg-white/10 cursor-pointer"
                aria-label="Volver"
              >
                <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor">
                  <path d="M15.957 2.793a1 1 0 0 1 0 1.414L8.164 12l7.793 7.793a1 1 0 1 1-1.414 1.414L5.336 12l9.207-9.207a1 1 0 0 1 1.414 0z" />
                </svg>
              </button>
              <div className="min-w-0">
                {seeAllShelf.prefix && <p className="text-[11px] font-semibold text-[#a7a7a7] leading-none">{seeAllShelf.prefix}</p>}
                <h2 className="text-lg font-black tracking-tight font-['SpotifyMixUITitle'] truncate">{seeAllShelf.title}</h2>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-x-3 gap-y-5 px-4 pt-3 spf-stagger">
              {seeAllShelf.cards.map((card) => {
                const round = card.id.startsWith('art-') || /^artista$/i.test(stripHtml(card.subtitle));
                return (
                  <button
                    key={card.id}
                    onClick={() => handleSelectPlaylistById(card.id, card.title, card.image)}
                    className="text-left active:scale-[0.97] transition-transform cursor-pointer"
                  >
                    <div className={`aspect-square w-full overflow-hidden bg-[#242424] shadow-lg ${round ? 'rounded-full' : 'rounded-md'}`}>
                      <SpotifyImage
                        src={card.image}
                        alt={card.title}
                        round={round}
                        fallbackType={round ? 'artist' : 'music'}
                        className="w-full h-full object-cover"
                      />
                    </div>
                    <p className={`mt-2 text-[13px] font-bold text-white line-clamp-1 ${round ? 'text-center' : ''}`}>{card.title}</p>
                    <p className={`text-xs text-[#a7a7a7] line-clamp-2 leading-snug ${round ? 'text-center' : ''}`}>{stripHtml(card.subtitle)}</p>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* TAB 1: HOME */}
        <div className={mobileTab === 'home' && !seeAllShelf ? 'min-h-full transition-colors duration-500 spf-tab-fade relative bg-[#121212]' : 'hidden'}>
            {/* Ambient Parallax Gradient Background (starts below status bar so top edge stays uniform #121212) */}
            <div
              className="pointer-events-none absolute inset-x-0 top-0 h-[300px] transition-colors duration-700 z-0 will-change-transform"
              style={{
                background: `linear-gradient(180deg, #121212 0px, #121212 calc(var(--sat) + 4px), ${lastVibrantColor}20 calc(var(--sat) + 44px), rgba(18, 18, 18, 0.96) 220px, #121212 100%)`,
                transform: `translate3d(0, ${-Math.min(scrollOffset * 0.45, 120)}px, 0)`,
              }}
            />

            <div className="relative z-10 pb-8">
              <div
                className={`sticky top-0 z-30 transition-colors duration-200 ${
                  scrollOffset > 15
                    ? 'bg-[#121212] shadow-[0_4px_20px_rgba(0,0,0,0.45)]'
                    : 'bg-transparent'
                }`}
                style={{ paddingTop: 'calc(4px + var(--sat))' }}
              >
                <MobileHeader
                  activeTab={homeFilter}
                  onTabChange={setHomeFilter}
                  onOpenDrawer={() => setIsProfileDrawerOpen(true)}
                  onOpenProfile={() => setIsProfileDrawerOpen(true)}
                  onOpenSettings={() => setMobileTab('settings')}
                  onOpenNotifications={() => setIsNotificationsOpen(true)}
                />
              </div>

              {!isAuthenticated ? (
                <div className="px-6 py-16 text-center flex flex-col items-center justify-center space-y-4 animate-in fade-in duration-300">
                  <div className="w-16 h-16 rounded-full bg-[#1ed760] text-black flex items-center justify-center shadow-xl mb-2">
                    <svg width="32" height="32" viewBox="0 0 24 24" fill="currentColor">
                      <path d="M12 2C6.477 2 2 6.477 2 12c0 5.524 4.477 10 10 10s10-4.476 10-10c0-5.523-4.477-10-10-10zm4.586 14.424c-.18.295-.563.387-.857.207-2.35-1.435-5.308-1.76-8.793-.963-.335.077-.67-.133-.746-.468-.077-.334.132-.67.467-.746 3.808-.87 7.076-.496 9.722 1.115.294.18.386.563.207.855zm1.226-2.72c-.226.367-.706.482-1.072.257-2.687-1.652-6.785-2.131-9.965-1.166-.413.127-.848-.106-.973-.518-.125-.413.108-.848.52-.973 3.632-1.102 8.147-.568 11.233 1.328.366.226.481.707.257 1.072zm.105-2.835C14.692 8.95 9.375 8.775 6.297 9.71c-.494.15-1.018-.13-1.168-.624-.15-.494.13-1.018.624-1.168 3.532-1.073 9.404-.866 13.115 1.337.445.264.59.838.327 1.282-.264.443-.838.59-1.28.327z" />
                    </svg>
                  </div>
                  <h2 className="text-2xl font-black text-white font-['SpotifyMixUITitle']">
                    Música para todos
                  </h2>
                  <p className="text-xs text-[#b3b3b3] leading-relaxed max-w-xs">
                    Inicia sesión o crea tu cuenta de Spotifree para acceder a tu biblioteca, tus playlists y tus recomendaciones personalizadas.
                  </p>
                  <div className="flex flex-col gap-2.5 w-full max-w-xs mt-2">
                    <button
                      onClick={openLoginModal}
                      className="w-full py-3.5 rounded-full bg-[#1ed760] text-black font-bold text-xs uppercase tracking-wider active:scale-95 shadow-xl cursor-pointer"
                    >
                      Iniciar sesión o registrarse
                    </button>
                    <button
                      type="button"
                      onClick={() => loginAsGuest()}
                      className="w-full py-3.5 rounded-full bg-white hover:bg-[#f0f0f0] text-black font-bold text-xs uppercase tracking-wider active:scale-95 cursor-pointer shadow-md"
                    >
                      Entrar como invitado
                    </button>
                  </div>
                </div>
              ) : isAuthenticated && isLoading && (shortcuts.length === 0 && shelves.length === 0) ? (
                <SpotifyHomeSkeleton isMobile={true} />
              ) : (
                <>
                {/* Guest Account Info Banner */}
                {isGuest && (
                  <div className="mx-4 mb-3 p-3 bg-[#181818] rounded-xl border border-white/10 flex items-center justify-between gap-3 shadow-md">
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-white">Modo Invitado</p>
                      <p className="text-[11px] text-[#a7a7a7] truncate">Tus cambios se guardan solo en este móvil</p>
                    </div>
                    <button
                      type="button"
                      onClick={openLoginModal}
                      className="px-3.5 py-1.5 rounded-full bg-white text-black font-bold text-xs shrink-0 active:scale-95 shadow cursor-pointer hover:bg-[#e0e0e0]"
                    >
                      Crear cuenta
                    </button>
                  </div>
                )}
                {/* Quick Access 2-Column Grid (Sleek, compact Spotify mobile proportions) */}
                {shortcuts && shortcuts.length > 0 && (
                  <div className="px-4 pt-1 mb-5">
                    <div className="grid grid-cols-2 gap-2">
                      {shortcuts.map((card) => {
                        const isPlayingThis = isCardPlaying(card.id, card.name);
                        return (
                          <div
                            key={card.id}
                            onClick={() => handleSelectPlaylistById(card.id, card.name, card.image)}
                            className="h-12 bg-[#282828] hover:bg-[#323232] active:bg-[#383838] rounded-md overflow-hidden flex items-center justify-between cursor-pointer shadow-sm active:scale-[0.98] transition-all pr-2"
                          >
                            <div className="flex items-center min-w-0 flex-1 mr-1">
                              <div className="w-12 h-12 shrink-0 rounded-l-md overflow-hidden bg-[#242424]">
                                <SpotifyImage
                                  src={card.image}
                                  alt={card.name}
                                  fallbackType="music"
                                  className="w-12 h-12 object-cover"
                                />
                              </div>
                              <span
                                className={`font-bold text-xs leading-tight line-clamp-2 px-2 ${
                                  isPlayingThis ? 'text-[#1ed760]' : 'text-white'
                                }`}
                              >
                                {card.name}
                              </span>
                            </div>

                            {isPlayingThis && (
                              <div className="flex items-end gap-[2px] h-3 px-0.5 shrink-0" title="Reproduciendo">
                                <span className="w-[2px] bg-[#1ed760] rounded-full animate-spotify-eq-1" />
                                <span className="w-[2px] bg-[#1ed760] rounded-full animate-spotify-eq-2" />
                                <span className="w-[2px] bg-[#1ed760] rounded-full animate-spotify-eq-3" />
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* YOUR OWN PERSONAL DJ CARD (Sleek, compact Spotify widget proportions) */}
                <div className="px-4 mb-4.5">
                  <h2 className="text-xl font-black text-white font-['SpotifyMixUITitle'] mb-2">
                    Tu DJ personal
                  </h2>
                  <div
                    role="button"
                    tabIndex={0}
                    onTouchStart={handleDJTouchStart}
                    onTouchEnd={handleDJTouchEnd}
                    onClick={handleDJClick}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        handleOpenDJPlaylist();
                      }
                    }}
                    className="relative w-full rounded-2xl py-2 px-3.5 sm:px-4 overflow-hidden cursor-pointer shadow-xl active:scale-[0.98] transition-all flex flex-col justify-end min-h-[118px] h-[118px] select-none"
                    style={{
                      touchAction: 'manipulation',
                      backgroundColor: djThemeColor || '#0c3b88',
                      backgroundImage: `linear-gradient(145deg, ${djThemeColor || '#0c3b88'} 0%, #060f22 100%)`,
                      boxShadow: `0 8px 28px ${djThemeColor || '#0c3b88'}44`,
                      transition: 'background-color 0.8s cubic-bezier(0.4, 0, 0.2, 1), box-shadow 0.8s ease',
                    }}
                  >
                    {/* Ambient Undulating Background Waves */}
                    <InteractiveMusicWaves
                      isPlaying={true}
                      isSpeaking={visualizerState === 'speaking' || true}
                      voiceLevel={visualizerState === 'speaking' ? voiceLevel : 0.45}
                      themeColor={djThemeColor || '#00f2fe'}
                      className="absolute inset-0 w-full h-full pointer-events-none opacity-45 mix-blend-screen"
                    />

                    {/* Subtle Ambient Radial Glow behind the Orb */}
                    <div
                      className="absolute left-1/2 top-7 -translate-x-1/2 -translate-y-1/2 w-48 h-48 rounded-full pointer-events-none transition-all duration-700 opacity-60"
                      style={{
                        background: 'radial-gradient(circle, rgba(0, 242, 254, 0.35) 0%, rgba(30, 215, 96, 0.12) 45%, rgba(0,0,0,0) 70%)',
                        filter: 'blur(22px)',
                      }}
                    />

                    {/* Center Visualizer: Grand Neon Liquid Halo (enlarged prominent ring, speaking animation always active in preview) */}
                    <div className="absolute left-1/2 -translate-x-1/2 -top-1 pointer-events-none flex items-center justify-center z-10">
                      <SpotifyDJVisualizer
                        size={142}
                        state="speaking"
                        voiceLevel={visualizerState === 'speaking' ? voiceLevel : 0.45}
                        themeColor={djThemeColor}
                        forceWaves={true}
                      />
                    </div>

                    {/* Bottom Row: Text on left, White circular arrow on right */}
                    <div className="flex items-end justify-between relative z-20 mt-auto pt-1 w-full">
                      <div className="flex-1 min-w-0 pr-2.5 max-w-[calc(100%-46px)]">
                        <RotatingDJBannerText className="text-[18px] sm:text-[20px] font-black text-white font-['SpotifyMixUITitle'] leading-tight flex items-end break-words whitespace-normal tracking-tight drop-shadow-[0_2px_12px_rgba(0,0,0,0.75)]" />
                      </div>

                      <div
                        className="w-8 h-8 min-w-[32px] min-h-[32px] rounded-full bg-white text-black flex items-center justify-center shadow-lg active:scale-90 transition-all shrink-0 ml-2 z-20 pointer-events-none"
                        aria-hidden="true"
                      >
                        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                          <line x1="5" y1="12" x2="19" y2="12"></line>
                          <polyline points="12 5 19 12 12 19"></polyline>
                        </svg>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Shelves: Direct seamless flow beneath shortcuts (1:1 with Screenshot 1) */}
                <div className="space-y-7 px-4">
                  {visibleMobileShelves
                    .filter((shelf) => shelf.cards.length > 0)
                    .map((shelf) => {
                    return (
                      <div key={shelf.id} className="space-y-2.5">
                        <div className="flex items-end justify-between gap-3">
                          <div className="min-w-0">
                            {shelf.prefix && (
                              <span className="text-[11px] font-bold text-[#b3b3b3] uppercase tracking-wider block mb-0.5">
                                {shelf.prefix}
                              </span>
                            )}
                            <h3 className="text-[22px] font-black text-white font-['SpotifyMixUITitle'] tracking-tight">
                              {shelf.title}
                            </h3>
                          </div>
                          <div className="flex items-center gap-2 shrink-0 pb-0.5">
                            {shelf.cards.length > 8 && (
                              <button
                                onClick={() => {
                                  setSeeAllShelf({ title: shelf.title, prefix: shelf.prefix, cards: shelf.cards });
                                  try {
                                    document.querySelector('[data-mobile-scroll]')?.scrollTo({ top: 0 });
                                  } catch {}
                                }}
                                className="text-[13px] font-bold text-[#b3b3b3] active:text-white shrink-0 cursor-pointer"
                              >
                                Mostrar todo
                              </button>
                            )}
                          </div>
                        </div>

                        {/* Multi-Card Horizontal Carousel with exact 152px Spotify cards */}
                        <div className="flex gap-3.5 overflow-x-auto pb-1 scrollbar-none -mx-4 px-4">
                          {shelf.cards.slice(0, 20).map((card) => (
                            <div
                              key={card.id}
                              onClick={() => handleSelectPlaylistById(card.id, card.title, card.image)}
                              className="w-[152px] shrink-0 space-y-1.5 cursor-pointer active:scale-95 transition-transform"
                            >
                              <div className="w-[152px] h-[152px] rounded-[8px] overflow-hidden bg-[#242424] shadow-md relative">
                                <SpotifyImage
                                  src={card.image}
                                  alt={card.title}
                                  fallbackType="music"
                                  className={`w-full h-full object-cover ${
                                    card.image?.includes('/img/radio/') || card.id?.startsWith('rad-')
                                      ? 'scale-[1.10] origin-bottom'
                                      : ''
                                  }`}
                                />
                              </div>
                              <div className="space-y-0.5">
                                <h4 className="font-semibold text-white text-[13px] line-clamp-1 leading-tight font-['SpotifyMixUI']">
                                  {card.title}
                                </h4>
                                <p className="text-[11.5px] text-[#b3b3b3] line-clamp-2 leading-snug">
                                  {stripHtml(card.subtitle)}
                                </p>
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    );
                  })}

                  {/* Bottom Mobile "Especialmente para ti" horizontal preview cards */}
                  {mobileSpotlightItems.map(({ sectionTitle, card }) => {
                    const isCardPlaying =
                      isPlaying &&
                      Boolean(card.id && card.id.trim()) &&
                      (currentTrack as any)?.playlistId === card.id;
                    return (
                      <MobileSpotlightCard
                        key={`mobile-spot-${card.id}`}
                        sectionTitle={sectionTitle}
                        card={card}
                        playing={isCardPlaying}
                        onOpen={() => handleSelectPlaylistById(card.id, card.title, card.image)}
                        onMoreOptions={(pl) => setPlaylistMenuTarget(pl)}
                        onPlay={(featuredTrack, cardTracks) => {
                          const pStore = usePlayerStore.getState();
                          if (isCardPlaying && pStore.queue.length > 1) {
                            pStore.togglePlay();
                            return;
                          }
                          const dataStore = useSpotifyDataStore.getState();
                          const fullCached =
                            dataStore.playlistDetailsCache[card.id] ||
                            useSpotifreeMixes.getState().mixes.find((m) => m.id === card.id) ||
                            dataStore.playlists.find((p) => p.id === card.id);
                          const fullItems = fullCached?.tracks?.items && fullCached.tracks.items.length > (cardTracks?.length || 0)
                            ? fullCached.tracks.items
                            : cardTracks;
                          if (fullItems && fullItems.length > 0) {
                            const queueWithContext = fullItems.map((t) => ({ ...t, playlistId: card.id }));
                            const isShuffleActive = pStore.isShuffle || pStore.shuffleMode !== 'off';
                            const chosenStart = isShuffleActive && queueWithContext.length > 1
                              ? pickPlaylistStartTrack(queueWithContext, true) || queueWithContext[0]
                              : featuredTrack
                              ? { ...featuredTrack, playlistId: card.id }
                              : queueWithContext[0];
                            pStore.playTrack(chosenStart, queueWithContext, card.id, card.title);
                            return;
                          }
                          handleSelectPlaylistById(card.id, card.title, card.image);
                        }}
                      />
                    );
                  })}
                </div>
              </>
            )}
            </div>
          </div>

        {/* TAB 2: SEARCH */}
        <div
          className={mobileTab === 'search' ? 'px-4 pb-28 spf-tab-fade' : 'hidden'}
          style={{ paddingTop: 'calc(10px + var(--sat))' }}
        >
          <MobileSearchView onSelectPlaylistById={handleSelectPlaylistById} />
        </div>

        {/* TAB 3: LIBRARY */}
        <div
          className={mobileTab === 'library' ? 'px-4 pb-28 space-y-2.5 spf-tab-fade' : 'hidden'}
          style={{ paddingTop: 'calc(10px + var(--sat))' }}
        >
          {viewingHost ? (mobileTab==='library' && <HostLibrary/>) : <>
            {/* Header */}
            <div className="flex items-center justify-between pt-1 gap-2 flex-nowrap">
              <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
                <button
                  onClick={() => setIsProfileDrawerOpen(true)}
                  className="w-7 h-7 sm:w-8 sm:h-8 rounded-full bg-[#242424] overflow-hidden flex items-center justify-center text-[#b3b3b3] hover:text-white cursor-pointer active:scale-95 transition-transform shrink-0"
                >
                  {user?.images?.[0]?.url ? (
                    <img src={user.images[0].url} alt={user.display_name} className="w-full h-full object-cover" />
                  ) : (
                    <span className="font-bold text-xs text-white">
                      {(user?.display_name || 'J').charAt(0).toUpperCase()}
                    </span>
                  )}
                </button>
                <h1 className="text-xl sm:text-2xl font-black text-white font-['SpotifyMixUITitle'] truncate">
                  Tu biblioteca
                </h1>
              </div>

              {/* Real Spotify Mobile Library Header Controls: Search Lupa + Create Button */}
              <div className="flex items-center gap-1 shrink-0">
                <button
                  onClick={() => setIsLibrarySearching(!isLibrarySearching)}
                  className={`w-9 h-9 flex items-center justify-center rounded-full transition-colors cursor-pointer ${
                    isLibrarySearching ? 'text-[#1ed760] bg-white/10' : 'text-white/80 hover:text-white'
                  }`}
                  title="Buscar en tu biblioteca"
                >
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor">
                    <path d="M10.533 1.27893C5.35215 1.27893 1.12598 5.41887 1.12598 10.5579C1.12598 15.697 5.35215 19.8369 10.533 19.8369C12.767 19.8369 14.8235 19.0671 16.4402 17.7794L20.7929 22.132C21.1834 22.5226 21.8166 22.5226 22.2071 22.132C22.5976 21.7415 22.5976 21.1083 22.2071 20.7178L17.8634 16.3741C19.1616 14.7849 19.94 12.7634 19.94 10.5579C19.94 5.41887 15.7138 1.27893 10.533 1.27893ZM3.12598 10.5579C3.12598 6.55226 6.42768 3.27893 10.533 3.27893C14.6383 3.27893 17.94 6.55226 17.94 10.5579C17.94 14.5636 14.6383 17.8369 10.533 17.8369C6.42768 17.8369 3.12598 14.5636 3.12598 10.5579Z" />
                  </svg>
                </button>

                <button
                  onClick={() => setIsCreateOpen(true)}
                  className="w-9 h-9 flex items-center justify-center rounded-full text-white/80 hover:text-white cursor-pointer active:scale-90 transition-transform"
                  title="Crear"
                >
                  <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor">
                    <path d="M11 4.5a1 1 0 0 1 2 0v6.5H19.5a1 1 0 0 1 0 2H13V19.5a1 1 0 0 1-2 0V13H4.5a1 1 0 0 1 0-2H11V4.5z" />
                  </svg>
                </button>
              </div>
            </div>

            {/* In-library search bar when toggled */}
            {isLibrarySearching && (
              <div className="relative w-full pt-1">
                <input
                  type="text"
                  autoFocus
                  value={librarySearchQuery}
                  onChange={(e) => setLibrarySearchQuery(e.target.value)}
                  placeholder="Buscar en tu biblioteca..."
                  className="w-full h-9 pl-9 pr-8 bg-[#242424] text-white text-xs rounded-full outline-none placeholder:text-[#a7a7a7] border border-white/10 focus:border-white/30"
                />
                <div className="absolute left-3 top-3.5 text-[#b3b3b3]">
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor">
                    <path d="M10.533 1.27893C5.35215 1.27893 1.12598 5.41887 1.12598 10.5579C1.12598 15.697 5.35215 19.8369 10.533 19.8369C12.767 19.8369 14.8235 19.0671 16.4402 17.7794L20.7929 22.132C21.1834 22.5226 21.8166 22.5226 22.2071 22.132C22.5976 21.7415 22.5976 21.1083 22.2071 20.7178L17.8634 16.3741C19.1616 14.7849 19.94 12.7634 19.94 10.5579C19.94 5.41887 15.7138 1.27893 10.533 1.27893ZM3.12598 10.5579C3.12598 6.55226 6.42768 3.27893 10.533 3.27893C14.6383 3.27893 17.94 6.55226 17.94 10.5579C17.94 14.5636 14.6383 17.8369 10.533 17.8369C6.42768 17.8369 3.12598 14.5636 3.12598 10.5579Z" />
                  </svg>
                </div>
                {librarySearchQuery && (
                  <button
                    onClick={() => setLibrarySearchQuery('')}
                    className="absolute right-3 top-2.5 text-[#b3b3b3] hover:text-white p-1"
                    title="Borrar"
                  >
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor">
                      <path d="M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z" />
                    </svg>
                  </button>
                )}
              </div>
            )}

            {/* Filter Chips (Spotify Horizontal Scrollable Chips) */}
            <div className="flex items-center gap-2 overflow-x-auto scrollbar-none -mx-4 px-4 py-0.5">
              {libraryFilter !== 'all' && (
                <button
                  type="button"
                  onClick={() => setLibraryFilter('all')}
                  className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 active:scale-90 flex items-center justify-center text-white shrink-0 transition-transform cursor-pointer"
                  title="Borrar filtro"
                  aria-label="Borrar filtro"
                >
                  <svg width="12" height="12" viewBox="0 0 16 16" fill="currentColor">
                    <path d="M14.7 1.3a1 1 0 0 0-1.4 0L8 6.6 2.7 1.3A1 1 0 0 0 1.3 2.7L6.6 8l-5.3 5.3a1 1 0 1 0 1.4 1.4L8 9.4l5.3 5.3a1 1 0 0 0 1.4-1.4L9.4 8l5.3-5.3a1 1 0 0 0 0-1.4z" />
                  </svg>
                </button>
              )}
              {[
                { id: 'playlists', label: 'Playlists' },
                { id: 'artists', label: 'Artistas' },
                { id: 'albums', label: 'Álbumes' },
                { id: 'downloaded', label: 'Descargas' },
              ].map((chip) => {
                const isSelected = libraryFilter === chip.id;
                return (
                  <button
                    key={chip.id}
                    type="button"
                    onClick={() => setLibraryFilter(isSelected ? 'all' : (chip.id as any))}
                    className={`h-8 px-3.5 rounded-full text-[13px] font-medium shrink-0 transition-all cursor-pointer flex items-center justify-center ${
                      isSelected
                        ? 'bg-[#1ed760] text-black font-bold shadow-sm'
                        : 'bg-[#282828] text-white hover:bg-[#323232] active:scale-95'
                    }`}
                  >
                    {chip.label}
                  </button>
                );
              })}
            </div>

            {/* Subheader Toolbar: Sort & View Mode */}
            {isAuthenticated && (
              <div className="flex items-center justify-between pt-1 pb-1 px-0.5 select-none">
                {/* Left: Sort Button with Spotify's official Up/Down arrows icon */}
                <button
                  type="button"
                  onClick={() => setIsMobileSortSheetOpen(true)}
                  className="flex items-center gap-1.5 text-white/90 hover:text-white active:scale-95 transition-all text-xs font-bold cursor-pointer group"
                  aria-label="Ordenar biblioteca"
                >
                  <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" className="text-white/80 group-hover:text-white shrink-0">
                    <path d="M11 1.75a.75.75 0 0 1 .75.75v8.69l1.72-1.72a.75.75 0 1 1 1.06 1.06l-3 3a.75.75 0 0 1-1.06 0l-3-3a.75.75 0 1 1 1.06-1.06l1.72 1.72V2.5a.75.75 0 0 1 .75-.75m-6 12.5a.75.75 0 0 1-.75-.75V4.81L2.53 6.53a.75.75 0 0 1-1.06-1.06l3-3a.75.75 0 0 1 1.06 0l3 3a.75.75 0 0 1-1.06 1.06L5.75 4.81v8.69a.75.75 0 0 1-.75.75" />
                  </svg>
                  <span className="truncate">{getSortLabel()}</span>
                </button>

                {/* Right: Direct View Mode Toggle Button (Cycles lista -> cuadricula -> compacta -> lista) */}
                <button
                  type="button"
                  onClick={() => {
                    if (viewMode === 'lista') {
                      setViewMode('cuadricula');
                    } else if (viewMode === 'cuadricula' || viewMode === 'cuadricula-compacta') {
                      setViewMode('compacta');
                    } else {
                      setViewMode('lista');
                    }
                  }}
                  className="w-8 h-8 rounded-full flex items-center justify-center text-white/80 hover:text-white active:scale-90 transition-all cursor-pointer"
                  aria-label="Cambiar vista de biblioteca"
                  title="Cambiar vista"
                >
                  {viewMode === 'cuadricula' || viewMode === 'cuadricula-compacta' ? (
                    <svg width="18" height="18" viewBox="0 0 16 16" fill="currentColor">
                      <path d="M1 1h6v6H1zm1.5 1.5v3h3v-3zM1 9h6v6H1zm1.5 1.5v3h3v-3zM9 1h6v6H9zm1.5 1.5v3h3v-3zM9 9h6v6H9zm1.5 1.5v3h3v-3z" />
                    </svg>
                  ) : viewMode === 'compacta' ? (
                    <svg width="18" height="18" viewBox="0 0 16 16" fill="currentColor">
                      <path d="M15.5 13.5H.5V12h15zm0-4.75H.5v-1.5h15zm0-4.75H.5V2.5h15z" />
                    </svg>
                  ) : (
                    <svg width="18" height="18" viewBox="0 0 16 16" fill="currentColor">
                      <path d="M15 14.5H5V13h10zm0-5.75H5v-1.5h10zM15 3H5V1.5h10zM3 3H1V1.5h2zm0 11.5H1V13h2zm0-5.75H1v-1.5h2z" />
                    </svg>
                  )}
                </button>
              </div>
            )}

            {/* Library Items List */}
            {!isAuthenticated ? (
              <div className="py-14 text-center flex flex-col items-center justify-center space-y-3">
                <p className="text-sm font-bold text-white">Disfruta de Tu biblioteca</p>
                <p className="text-xs text-[#b3b3b3] max-w-xs">
                  Inicia sesión para ver tus canciones que te gustan, artistas y playlists guardadas.
                </p>
                <button
                  onClick={openLoginModal}
                  className="px-6 py-2.5 rounded-full bg-white text-black font-bold text-xs uppercase tracking-wider active:scale-95 shadow mt-2 cursor-pointer"
                >
                  Iniciar sesión
                </button>

                {/* Archivos locales also accessible when signed out */}
                <div
                  onClick={() => setMobileTab('local')}
                  className="w-full flex items-center gap-3 p-3 mt-6 rounded-lg bg-white/5 hover:bg-white/10 active:bg-white/15 cursor-pointer transition-colors text-left"
                >
                  <LocalFilesCover size={48} className="rounded-[4px] shrink-0" />
                  <div className="flex flex-col min-w-0">
                    <span className="font-bold text-white text-sm truncate">Archivos locales</span>
                    <span className="text-xs text-[#b3b3b3] mt-0.5 flex items-center gap-1">
                      <DownloadActiveCircleNativeIcon size={12} className="text-[#1ed760]" />
                      Playlist • {localCount} {localCount === 1 ? 'canción' : 'canciones'}
                    </span>
                  </div>
                </div>
              </div>
            ) : (() => {
              const isGrid = viewMode === 'cuadricula' || viewMode === 'cuadricula-compacta';
              const isCompact = viewMode === 'compacta';
              const deletedIds = getDeletedPlaylistIds();
              let list = playlists.filter((p) => !deletedIds.has(p.id));
              if (libraryFilter === 'downloaded') {
                const downloaded = getDownloadedPlaylists();
                const existingIds = new Set(list.map((p) => p.id));
                const extra = downloaded.filter((d) => !existingIds.has(d.id));
                list = [...list, ...extra];
              }
              list = list
                .filter(
                  (p) =>
                    !deletedIds.has(p.id) &&
                    !p.id.includes('collection:tracks') &&
                    !p.id.includes('collection-tracks') &&
                    p.id !== 'liked-songs' &&
                    p.id !== 'user-liked-songs' &&
                    p.id !== 'tracks' &&
                    !/^(canciones que te gustan|canciones que me gustan|tus me gusta|liked songs|liked tracks|favoritas|favorites)$/i.test((p.name || '').trim()) &&
                    p.id !== 'spotify-dj' &&
                    p.id !== 'dj' &&
                    p.name?.toLowerCase().trim() !== 'dj'
                )
                .filter((p) => {
                  if (librarySearchQuery && !p.name.toLowerCase().includes(librarySearchQuery.toLowerCase())) {
                    return false;
                  }
                  const isArt = checkIsMobileArtist(p);
                  if (libraryFilter === 'artists') return isArt;
                  if (libraryFilter === 'playlists') return !isArt;
                  if (libraryFilter === 'downloaded') return isPlaylistDownloaded(p.id);
                  return true;
                });

              const pinnedMobile = list.filter((p) => (p as any).is_pinned);
              const unpinnedMobile = list.filter((p) => !(p as any).is_pinned);
              if (sortOrder === 'alfabetico') {
                unpinnedMobile.sort((a, b) => (a.name || '').localeCompare(b.name || ''));
              } else if (sortOrder === 'creador') {
                unpinnedMobile.sort((a, b) =>
                  (a.owner?.display_name || '').localeCompare(b.owner?.display_name || '')
                );
              } else if (sortOrder === 'anadidos') {
                unpinnedMobile.reverse();
              } else {
                const sortedRecent = sortPlaylistsByRecentUsage(unpinnedMobile);
                unpinnedMobile.splice(0, unpinnedMobile.length, ...sortedRecent);
              }
              list = [...pinnedMobile, ...unpinnedMobile];

              if (isGrid) {
                return (
                  <div className="grid grid-cols-2 gap-2.5 pt-1 pb-6">
                    {/* Liked songs card */}
                    {(libraryFilter === 'all' || libraryFilter === 'playlists' || (libraryFilter === 'downloaded' && isPlaylistDownloaded('liked-songs'))) && (
                      <div
                        onClick={() =>
                          handleSelectPlaylistById(
                            'liked-songs',
                            'Canciones que te gustan',
                            'https://misc.scdn.co/liked-songs/liked-songs-640.jpg'
                          )
                        }
                        className="p-0 cursor-pointer flex flex-col active:scale-[0.98] transition-all group select-none"
                      >
                        <img
                          src="https://misc.scdn.co/liked-songs/liked-songs-640.jpg"
                          alt="Canciones que te gustan"
                          onError={handleImageError}
                          className="w-full aspect-square rounded-[6px] object-cover shadow-md shrink-0"
                        />
                        <div className="pt-1.5 pb-1 px-0.5 min-w-0">
                          <span className="font-bold text-white text-[13px] leading-tight truncate block">
                            Canciones que te gustan
                          </span>
                          <span className="text-[11px] text-[#b3b3b3] mt-0.5 flex items-center gap-1 truncate">
                            <PinIcon size={11} className="text-[#1ed760] shrink-0" />
                            <span className="truncate">Playlist • {playlists.find((p) => p.id === 'liked-songs')?.tracks?.total || getCustomLikedSongs().length || 0} canciones</span>
                          </span>
                        </div>
                      </div>
                    )}

                    {/* Spotify Official DJ Playlist Card */}
                    {(libraryFilter === 'all' || libraryFilter === 'playlists') && (
                      <div
                        role="button"
                        tabIndex={0}
                        onTouchStart={handleDJTouchStart}
                        onTouchEnd={handleDJTouchEnd}
                        onClick={handleDJClick}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') handleOpenDJPlaylist();
                        }}
                        style={{ touchAction: 'manipulation' }}
                        className="p-0 cursor-pointer flex flex-col active:scale-[0.98] transition-all group select-none"
                      >
                        <img
                          src={SPOTIFY_DJ_COVER_IMAGE}
                          alt="DJ"
                          onError={handleImageError}
                          className="w-full aspect-square rounded-[6px] object-cover shadow-md shrink-0"
                        />
                        <div className="pt-1.5 pb-1 px-0.5 min-w-0">
                          <span className="font-bold text-white text-[13px] leading-tight truncate flex items-center gap-1.5">
                            <span>DJ</span>
                            <span className="w-1.5 h-1.5 rounded-full bg-[#1ed760] animate-pulse" />
                          </span>
                          <span className="text-[11px] text-[#b3b3b3] mt-0.5 truncate block">
                            Playlist • Hecho para ti
                          </span>
                        </div>
                      </div>
                    )}

                    {/* Playlists and Artists in Grid */}
                    {list.map((pl) => {
                      const isArt = checkIsMobileArtist(pl);
                      const isLongPressed = longPressedPlaylistId === pl.id;

                      return (
                        <div
                          key={pl.id}
                          onTouchStart={() => startLongPress(pl)}
                          onTouchEnd={cancelLongPress}
                          onTouchMove={cancelLongPress}
                          onMouseDown={() => startLongPress(pl)}
                          onMouseUp={cancelLongPress}
                          onMouseLeave={cancelLongPress}
                          onClick={() => {
                            if (longPressedPlaylistId) {
                              setLongPressedPlaylistId(null);
                              return;
                            }
                            cancelLongPress();
                            handleSelectPlaylistById(pl.id, pl.name, pl.images?.[0]?.url);
                          }}
                          className={`p-0 cursor-pointer flex flex-col active:scale-[0.98] transition-all relative group select-none ${
                            isLongPressed ? 'bg-white/10 p-1.5 rounded-lg z-30' : ''
                          }`}
                        >
                          <img
                            src={getPlaylistCover(pl)}
                            alt={pl.name}
                            onError={onPlaylistCoverError(pl)}
                            className={`w-full aspect-square object-cover bg-[#242424] shadow-md shrink-0 ${
                              isArt ? 'rounded-full' : 'rounded-[6px]'
                            }`}
                          />
                          <div className="pt-1.5 pb-1 px-0.5 min-w-0">
                            <div className="flex items-center justify-between min-w-0">
                              <span className="font-bold text-white text-[13px] leading-tight truncate">
                                {pl.name}
                              </span>
                              {isLongPressed && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    openPlaylistOptions(pl);
                                  }}
                                  className="w-6 h-6 rounded-full bg-white/20 hover:bg-white/30 flex items-center justify-center text-white shrink-0 ml-1"
                                >
                                  <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor">
                                    <circle cx="5" cy="12" r="2" />
                                    <circle cx="12" cy="12" r="2" />
                                    <circle cx="19" cy="12" r="2" />
                                  </svg>
                                </button>
                              )}
                            </div>
                            <span className="text-[11px] text-[#b3b3b3] mt-0.5 flex items-center gap-1 truncate">
                              {(pl as any).is_pinned && <PinIcon size={11} className="text-[#1ed760] shrink-0" />}
                              <span className="truncate">
                                {isArt ? 'Artista' : `Playlist • ${pl.owner?.display_name || user?.display_name || 'Spotify'}`}
                              </span>
                            </span>
                          </div>
                        </div>
                      );
                    })}

                    {/* Archivos locales in Grid */}
                    {(libraryFilter === 'all' || libraryFilter === 'playlists' || libraryFilter === 'downloaded') && (
                      <div
                        onClick={() => setMobileTab('local')}
                        className="p-0 cursor-pointer flex flex-col active:scale-[0.98] transition-all select-none"
                      >
                        <div
                          className="w-full aspect-square rounded-[6px] flex items-center justify-center shadow-md overflow-hidden"
                          style={{ background: 'linear-gradient(135deg, #1e3264 0%, #1ed760 100%)' }}
                        >
                          <svg width="40%" height="40%" viewBox="0 0 24 24" fill="white">
                            <path d="M3 5a2 2 0 0 1 2-2h4.6l2 2H19a2 2 0 0 1 2 2v1H3zm-0 4h18v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zm11 2v4.27A2 2 0 1 0 15 17v-4h2v-2z" />
                          </svg>
                        </div>
                        <div className="pt-1.5 pb-1 px-0.5 min-w-0">
                          <span className="font-bold text-white text-[13px] leading-tight truncate block">Archivos locales</span>
                          <span className="text-[11px] text-[#b3b3b3] mt-0.5 flex items-center gap-1 truncate">
                            <DownloadActiveCircleNativeIcon size={11} className="text-[#1ed760] shrink-0" />
                            <span>Playlist • {localCount} {localCount === 1 ? 'canción' : 'canciones'}</span>
                          </span>
                        </div>
                      </div>
                    )}

                    {/* Spotify Native "Añadir a tu biblioteca" Card in Grid */}
                    <div
                      onClick={() => setIsAddLibraryModalOpen(true)}
                      className="p-0 cursor-pointer flex flex-col items-center justify-center text-center aspect-square rounded-[6px] border border-dashed border-white/20 select-none active:scale-[0.98] transition-all hover:border-white/40"
                    >
                      <div className="w-11 h-11 rounded-full bg-[#242424] flex items-center justify-center text-white/80 mb-2 shadow-sm">
                        <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor">
                          <path d="M11 4.5a1 1 0 0 1 2 0v6.5H19.5a1 1 0 0 1 0 2H13V19.5a1 1 0 0 1-2 0V13H4.5a1 1 0 0 1 0-2H11V4.5z" />
                        </svg>
                      </div>
                      <span className="text-[11px] font-bold text-white/80">Añadir más</span>
                    </div>
                  </div>
                );
              }

              // List / Compact rendering
              return (
                <div className="pt-1 space-y-0.5">
                  {/* Liked songs item */}
                  {(libraryFilter === 'all' || libraryFilter === 'playlists' || (libraryFilter === 'downloaded' && isPlaylistDownloaded('liked-songs'))) && (
                    <div
                      onClick={() =>
                        handleSelectPlaylistById(
                          'liked-songs',
                          'Canciones que te gustan',
                          'https://misc.scdn.co/liked-songs/liked-songs-640.jpg'
                        )
                      }
                      className={`flex items-center gap-3 rounded-md hover:bg-white/5 active:bg-white/10 cursor-pointer transition-colors ${
                        isCompact ? 'py-0.5 px-1' : 'py-1 px-1'
                      }`}
                    >
                      <img
                        src="https://misc.scdn.co/liked-songs/liked-songs-640.jpg"
                        alt="Canciones que te gustan"
                        onError={handleImageError}
                        className={`${isCompact ? 'w-12 h-12' : 'w-16 h-16'} rounded-[4px] object-cover shadow-sm shrink-0`}
                      />
                      <div className="flex flex-col min-w-0">
                        <span className="font-semibold text-white text-[15px] leading-tight truncate">
                          Canciones que te gustan
                        </span>
                        <span className="text-[12px] text-[#b3b3b3] mt-0.5 leading-tight flex items-center gap-1.5 truncate">
                          <PinIcon size={13} className="text-[#1ed760] shrink-0" />
                          <span className="truncate">Playlist • {playlists.find((p) => p.id === 'liked-songs')?.tracks?.total || getCustomLikedSongs().length || 0} canciones</span>
                        </span>
                      </div>
                    </div>
                  )}

                  {/* Spotify Official DJ Playlist Card */}
                  {(libraryFilter === 'all' || libraryFilter === 'playlists') && (
                    <div
                      role="button"
                      tabIndex={0}
                      onTouchStart={handleDJTouchStart}
                      onTouchEnd={handleDJTouchEnd}
                      onClick={handleDJClick}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') handleOpenDJPlaylist();
                      }}
                      style={{ touchAction: 'manipulation' }}
                      className={`flex items-center gap-3 rounded-md hover:bg-white/5 active:bg-white/10 cursor-pointer transition-colors ${
                        isCompact ? 'py-0.5 px-1' : 'py-1 px-1'
                      }`}
                    >
                      <img
                        src={SPOTIFY_DJ_COVER_IMAGE}
                        alt="DJ"
                        onError={handleImageError}
                        className={`${isCompact ? 'w-12 h-12' : 'w-16 h-16'} rounded-[4px] object-cover shadow-sm shrink-0`}
                      />
                      <div className="flex flex-col min-w-0">
                        <span className="font-semibold text-white text-[15px] leading-tight truncate flex items-center gap-1.5">
                          <span>DJ</span>
                          <span className="w-1.5 h-1.5 rounded-full bg-[#1ed760] animate-pulse" />
                        </span>
                        <span className="text-[12px] text-[#b3b3b3] mt-0.5 leading-tight truncate">
                          Playlist • Hecho para ti
                        </span>
                      </div>
                    </div>
                  )}

                  {/* Outside Dismiss Backdrop when any item is long-pressed */}
                  {longPressedPlaylistId && (
                    <div
                      className="fixed inset-0 z-20 bg-transparent"
                      onClick={() => setLongPressedPlaylistId(null)}
                    />
                  )}

                  {/* Playlists and Artists in List */}
                  {list.map((pl) => {
                    const isArt = checkIsMobileArtist(pl);
                    const isLongPressed = longPressedPlaylistId === pl.id;

                    return (
                      <div
                        key={pl.id}
                        onTouchStart={() => startLongPress(pl)}
                        onTouchEnd={cancelLongPress}
                        onTouchMove={cancelLongPress}
                        onMouseDown={() => startLongPress(pl)}
                        onMouseUp={cancelLongPress}
                        onMouseLeave={cancelLongPress}
                        onClick={() => {
                          if (longPressedPlaylistId) {
                            setLongPressedPlaylistId(null);
                            return;
                          }
                          cancelLongPress();
                          handleSelectPlaylistById(pl.id, pl.name, pl.images?.[0]?.url);
                        }}
                        className={`flex items-center justify-between rounded-md hover:bg-white/5 active:bg-white/10 cursor-pointer transition-colors relative group select-none ${
                          isCompact ? 'py-0.5 px-1' : 'py-1 px-1'
                        } ${isLongPressed ? 'bg-white/15 z-30' : ''}`}
                      >
                        <div className="flex items-center gap-3 min-w-0 flex-1 pr-2">
                          <img
                            src={getPlaylistCover(pl)}
                            alt={pl.name}
                            onError={onPlaylistCoverError(pl)}
                            className={`${isCompact ? 'w-12 h-12' : 'w-16 h-16'} object-cover bg-[#242424] shadow-sm shrink-0 ${
                              isArt ? 'rounded-full' : 'rounded-[4px]'
                            }`}
                          />
                          <div className="flex flex-col min-w-0">
                            <span className="font-semibold text-white text-[15px] leading-tight truncate">
                              {pl.name}
                            </span>
                            <span className="text-[12px] text-[#b3b3b3] mt-0.5 leading-tight flex items-center gap-1.5 truncate">
                              {(pl as any).is_pinned && <PinIcon size={13} className="text-[#1ed760] shrink-0" />}
                              <span className="truncate">
                                {isArt ? 'Artista' : `Playlist • ${pl.owner?.display_name || user?.display_name || 'Spotify'}`}
                              </span>
                            </span>
                          </div>
                        </div>

                        {/* Animated 3-Dots on Long Press */}
                        {isLongPressed && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              openPlaylistOptions(pl);
                            }}
                            className="w-9 h-9 rounded-full bg-white/20 hover:bg-white/30 active:scale-90 flex items-center justify-center text-white shrink-0 animate-in zoom-in-75 duration-200 transition-all cursor-pointer shadow-lg"
                            title="Opciones de la lista"
                          >
                            <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor">
                              <circle cx="5" cy="12" r="2" />
                              <circle cx="12" cy="12" r="2" />
                              <circle cx="19" cy="12" r="2" />
                            </svg>
                          </button>
                        )}
                      </div>
                    );
                  })}

                  {/* Archivos locales in List */}
                  {(libraryFilter === 'all' || libraryFilter === 'playlists' || libraryFilter === 'downloaded') && (
                    <div
                      onClick={() => setMobileTab('local')}
                      className={`flex items-center gap-3 rounded-md hover:bg-white/5 active:bg-white/10 cursor-pointer transition-colors ${
                        isCompact ? 'py-1 px-1' : 'py-1.5 px-1'
                      }`}
                    >
                      <LocalFilesCover size={isCompact ? 48 : 64} className="rounded-[4px] shrink-0" />
                      <div className="flex flex-col min-w-0">
                        <span className="font-semibold text-white text-[15px] leading-tight truncate">Archivos locales</span>
                        <span className="text-[12px] text-[#b3b3b3] mt-0.5 flex items-center gap-1 leading-tight truncate">
                          <DownloadActiveCircleNativeIcon size={12} className="text-[#1ed760] shrink-0" />
                          <span>Playlist • {localCount} {localCount === 1 ? 'canción' : 'canciones'}</span>
                        </span>
                      </div>
                    </div>
                  )}

                  {/* Spotify Native "Añadir a tu biblioteca" Row in List */}
                  <div
                    onClick={() => setIsAddLibraryModalOpen(true)}
                    className="mt-2 py-1.5 px-1 rounded-md flex items-center gap-3 hover:bg-white/5 active:bg-white/10 cursor-pointer transition-all active:scale-[0.99] group"
                  >
                    <div className={`${isCompact ? 'w-12 h-12' : 'w-16 h-16'} rounded-full bg-[#242424] group-hover:bg-[#2e2e2e] flex items-center justify-center text-white/80 group-hover:text-white transition-colors shrink-0 shadow-sm border border-white/5`}>
                      <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor">
                        <path d="M11 4.5a1 1 0 0 1 2 0v6.5H19.5a1 1 0 0 1 0 2H13V19.5a1 1 0 0 1-2 0V13H4.5a1 1 0 0 1 0-2H11V4.5z" />
                      </svg>
                    </div>
                    <div className="flex flex-col min-w-0">
                      <span className="font-bold text-white text-sm font-['SpotifyMixUITitle'] truncate">
                        Añadir artistas o playlists
                      </span>
                      <span className="text-xs text-[#b3b3b3] truncate mt-0.5">
                        Busca y añade música a tu biblioteca
                      </span>
                    </div>
                  </div>
                </div>
              );
            })()}
          </>}
        </div>

        {/* TAB 4: PLAYLIST VIEW */}
        {mobileTab === 'playlist' && selectedPlaylist && (
          <div key={selectedPlaylist.id} className="spf-page-push min-h-full">
            <MobilePlaylistView
              key={selectedPlaylist.id}
              playlist={selectedPlaylist}
              onBack={() => setMobileTab('home')}
              onSelectPlaylistById={handleSelectPlaylistById}
            />
          </div>
        )}

        {/* TAB 5: DEDICATED SPOTIFY MOBILE PROFILE VIEW */}
        {mobileTab === 'profile' && (
          <div className="spf-page-push min-h-full">
            <MobileProfileView
              onBack={() => setMobileTab('home')}
              onOpenSettings={() => setMobileTab('settings')}
              onSelectPlaylist={(pl) => {
                setSelectedPlaylist(pl);
                setMobileTab('playlist');
              }}
            />
          </div>
        )}

        {/* TAB 6: DEDICATED SPOTIFY MOBILE SETTINGS VIEW */}
        {mobileTab === 'settings' && (
          <div className="spf-page-push min-h-full">
            <MobileSettingsView
              onBack={() => setMobileTab('home')}
              onOpenProfile={() => setMobileTab('profile')}
            />
          </div>
        )}

        {/* RECENTES VIEW */}
        {mobileTab === 'recents' && (
          <div className="spf-page-push min-h-full">
            <MobileRecentsView
              onBack={() => setMobileTab('home')}
              onSelectPlaylist={(pl) => {
                setSelectedPlaylist(pl);
                setMobileTab('playlist');
              }}
              onSelectPlaylistById={handleSelectPlaylistById}
            />
          </div>
        )}

        {/* ESTADÍSTICAS VIEW */}
        {mobileTab === 'stats' && (
          <div className="spf-page-push min-h-full">
            <MobileStatsView
              onBack={() => setMobileTab('home')}
              onSelectArtist={(artistName) => {
                handleSelectPlaylistById(`art-${artistName.toLowerCase().replace(/\s+/g, '-')}`, artistName);
              }}
            />
          </div>
        )}

        {mobileTab === 'local' && (
          <div className="spf-page-push min-h-full">
            <LocalFilesView isMobile onBack={() => setMobileTab('library')} />
          </div>
        )}

        {/* TAB 7: DEDICATED SPOTIFY AI DJ VIEW */}
        {mobileTab === 'dj' && (
          <div className="h-full w-full overflow-hidden flex flex-col">
            <AIDJView
              isMobile
              onBack={() => setMobileTab('home')}
              onOpenPlayer={() => setIsFullPlayerOpen(true)}
            />
          </div>
        )}
      </div>

      {/* Docked Mini Player right above Bottom Navigation (hidden during full DJ mode) */}
      {mobileTab !== 'dj' && (
        <MobileMiniPlayer
          onOpenFullPlayer={() => {
            setIsFullPlayerOpen(true);
          }}
        />
      )}

      {/* Full-screen Now Playing Modal */}
      {isFullPlayerOpen && (
        <MobileNowPlayingModal
          isOpen={isFullPlayerOpen}
          onClose={() => setIsFullPlayerOpen(false)}
          onSelectPlaylistById={handleSelectPlaylistById}
        />
      )}

      {/* Spotify Mobile 4-Tab Bottom Navigation Bar (hidden during full DJ mode) */}
      {mobileTab !== 'dj' && (
        <MobileBottomNav
          activeTab={
            mobileTab === 'search'
              ? 'search'
              : mobileTab === 'library' || mobileTab === 'local'
              ? 'library'
              : 'home'
          }
          onTabChange={(tab) => {
            setSelectedPlaylist(null);
            setMobileTab(tab);
          }}
          onOpenCreate={() => setIsCreateOpen((prev) => !prev)}
          isCreateOpen={isCreateOpen}
        />
      )}

      {/* Spotify Mobile Add Items to Library Modal */}
      <MobileAddLibraryItemsModal
        isOpen={isAddLibraryModalOpen}
        onClose={() => setIsAddLibraryModalOpen(false)}
        onAddItems={handleAddLibraryItems}
        existingIds={playlists.map((p) => p.id)}
      />

      {/* Spotify Mobile Creation Bottom Sheet */}
      <MobileCreateSheet
        isOpen={isCreateOpen}
        onClose={() => setIsCreateOpen(false)}
        onCreatePlaylist={handleCreatePlaylist}
        onImportPlaylist={(pl) => {
          useSpotifyDataStore.getState().addCustomPlaylist(pl);
          setSelectedPlaylist(pl);
          setMobileTab('playlist');
        }}
        defaultPlaylistNumber={playlists.length + 1}
      />

      {/* Messages / Notifications Modal */}
      <MessagesNotificationsModal
        isOpen={isNotificationsOpen}
        onClose={() => setIsNotificationsOpen(false)}
      />

      {/* Mobile Playlist Long-Press Actions Bottom Sheet */}
      <MobileSheet
        open={!!playlistMenuTarget}
        onClose={() => {
          setIsEditingTarget(false);
          setPlaylistMenuTarget(null);
        }}
      >
        {playlistMenuTarget && (
          <>
            <SheetHeader
              image={editTargetCover || getPlaylistCover(playlistMenuTarget)}
              title={playlistMenuTarget.name}
              subtitle={playlistMenuTarget.owner?.display_name || user?.display_name || 'Spotify'}
            />

            {isEditingTarget ? (
              /* Inline Edit Mode */
              <div className="space-y-3.5 pt-1">
                <div>
                  <label className="text-[11px] font-bold text-[#b3b3b3] uppercase tracking-wider block mb-1.5">
                    Foto de portada
                  </label>
                  <div className="flex items-center gap-2 mb-2">
                    <button
                      type="button"
                      onClick={() => editTargetFileInputRef.current?.click()}
                      className="px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/15 active:scale-95 text-white text-xs font-bold transition-all cursor-pointer shrink-0"
                    >
                      Subir foto del dispositivo
                    </button>
                    {editTargetCover && (
                      <button
                        type="button"
                        onClick={() => setEditTargetCover('')}
                        className="px-2.5 py-2 rounded-xl text-[#b3b3b3] hover:text-white text-xs font-semibold cursor-pointer"
                      >
                        Quitar foto
                      </button>
                    )}
                    <input
                      ref={editTargetFileInputRef}
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={async (e) => {
                        const file = e.target.files?.[0];
                        e.target.value = '';
                        if (!file) return;
                        try {
                          const dataUrl = await shrinkImageFileToDataUrl(file);
                          setEditTargetCover(dataUrl);
                        } catch {}
                      }}
                    />
                  </div>
                  <input
                    type="text"
                    value={editTargetCover.startsWith('data:') ? '' : editTargetCover}
                    onChange={(e) => setEditTargetCover(e.target.value)}
                    placeholder="O pega URL de imagen (https://...)"
                    className="w-full h-10 px-3 bg-[#181818] text-white text-xs rounded-xl outline-none border border-white/15 focus:border-[#1ed760]"
                  />
                </div>

                <div>
                  <label className="text-[11px] font-bold text-[#b3b3b3] uppercase tracking-wider block mb-1">
                    Nombre
                  </label>
                  <input
                    type="text"
                    value={editTargetName}
                    onChange={(e) => setEditTargetName(e.target.value)}
                    placeholder="Nombre de la playlist..."
                    className="w-full h-10 px-3 bg-[#181818] text-white text-sm font-bold rounded-xl outline-none border border-white/15 focus:border-[#1ed760]"
                  />
                </div>

                <div>
                  <label className="text-[11px] font-bold text-[#b3b3b3] uppercase tracking-wider block mb-1">
                    Descripción (opcional)
                  </label>
                  <textarea
                    value={editTargetDesc}
                    onChange={(e) => setEditTargetDesc(e.target.value)}
                    rows={2}
                    placeholder="Añade una descripción..."
                    className="w-full p-2.5 bg-[#181818] text-white text-xs rounded-xl outline-none border border-white/15 focus:border-[#1ed760] resize-none"
                  />
                </div>

                <div className="flex gap-2 pt-2">
                  <button
                    onClick={() => setIsEditingTarget(false)}
                    className="flex-1 py-2.5 rounded-full bg-white/10 text-white font-bold text-xs hover:bg-white/15 active:scale-95 transition-all"
                  >
                    Volver
                  </button>
                  <button
                    onClick={handleSavePlaylistEdit}
                    className="flex-1 py-2.5 rounded-full bg-[#1ed760] text-black font-black text-xs hover:scale-102 active:scale-95 shadow transition-all"
                  >
                    Guardar
                  </button>
                </div>
              </div>
            ) : (
              <SheetList>
                {playlistMenuTarget.id !== 'liked-songs' && !playlistMenuTarget.id.includes('collection:tracks') && (
                  <SheetItem
                    icon={
                      <PinIcon
                        size={20}
                        className={(playlistMenuTarget as any).is_pinned ? 'text-[#1ed760]' : 'text-white'}
                      />
                    }
                    label={(playlistMenuTarget as any).is_pinned ? 'Desfijar de tu biblioteca' : 'Fijar en tu biblioteca'}
                    onClick={() => {
                      const nextPinned = togglePlaylistPin(playlistMenuTarget.id);
                      setToastMessage(nextPinned ? 'Fijada en tu biblioteca' : 'Desfijada de tu biblioteca');
                      setPlaylistMenuTarget(null);
                      setTimeout(() => setToastMessage(null), 2500);
                    }}
                  />
                )}

                <SheetItem icon={<QueueNativeIcon size={20} className="text-white" />} label="Añadir a la cola" onClick={handleAddToQueueTarget} />

                <SheetItem
                  icon={
                    isPlaylistDownloaded(playlistMenuTarget.id) ? (
                      <DownloadActiveCircleNativeIcon size={22} className="text-[#1ed760]" />
                    ) : (
                      <DownloadCircleNativeIcon size={22} className="text-white" />
                    )
                  }
                  label={isPlaylistDownloaded(playlistMenuTarget.id) ? 'Eliminar descarga' : 'Descargar'}
                  onClick={handleToggleDownloadTarget}
                />

                {playlistMenuTarget.id !== 'liked-songs' && !playlistMenuTarget.id.includes('collection:tracks') && (
                  <SheetItem icon={<EditNativeIcon size={20} className="text-white" />} label="Editar detalles" onClick={() => setIsEditingTarget(true)} />
                )}

                <SheetItem icon={<ShareNativeIcon size={20} className="text-white" />} label="Compartir playlist" onClick={handleSharePlaylistTarget} />

                <SheetItem
                  danger
                  icon={
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor">
                      <path d="M6 19c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z" />
                    </svg>
                  }
                  label="Eliminar de tu biblioteca"
                  onClick={() => handleDeletePlaylist(playlistMenuTarget.id)}
                />
              </SheetList>
            )}
          </>
        )}
      </MobileSheet>

      {/* Mobile Sort Bottom Sheet (Spotify Official "Ordenar por") */}
      <MobileSheet open={isMobileSortSheetOpen} onClose={() => setIsMobileSortSheetOpen(false)}>
        {/* Spotify's sheet: plain rows, the chosen one green with a check; then "Ver como" */}
        <div className="font-['SpotifyMixUI']">
          <h3 className="px-1 pb-2 text-[17px] font-bold text-white font-['SpotifyMixUITitle']">Ordenar por</h3>
          <div role="radiogroup" aria-label="Ordenar por">
            {[
              { id: 'recientes', label: 'Recientes' },
              { id: 'anadidos', label: 'Añadidos recientemente' },
              { id: 'alfabetico', label: 'Alfabético' },
              { id: 'creador', label: 'Creador' },
            ].map((item) => {
              const isSelected = sortOrder === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="radio"
                  aria-checked={isSelected}
                  onClick={() => {
                    setSortOrder(item.id as any);
                    setTimeout(() => setIsMobileSortSheetOpen(false), 120);
                  }}
                  className="w-full flex items-center justify-between -mx-2 px-3 py-3.5 rounded-lg text-left active:bg-white/[0.06] transition-colors cursor-pointer" style={{ width: 'calc(100% + 16px)' }}
                >
                  <span className={`text-[16px] transition-colors ${isSelected ? 'text-[#1ed760] font-bold' : 'text-white'}`}>{item.label}</span>
                  <svg
                    width="18"
                    height="18"
                    viewBox="0 0 16 16"
                    fill="currentColor"
                    className={`text-[#1ed760] shrink-0 transition-all duration-200 ${isSelected ? 'opacity-100 scale-100' : 'opacity-0 scale-50'}`}
                  >
                    <path d="M15.53 2.47a.75.75 0 0 1 0 1.06L4.907 14.153.47 9.716a.75.75 0 0 1 1.06-1.06l3.377 3.376L14.47 2.47a.75.75 0 0 1 1.06 0" />
                  </svg>
                </button>
              );
            })}
          </div>
          <div className="my-2 h-px bg-white/10" />
          <div className="px-1 pt-1 flex items-center justify-between">
            <span className="text-[16px] text-white">Ver como</span>
            <div className="flex items-center gap-1 bg-[#2a2a2a] rounded-full p-1">
              {(
                [
                  { id: 'lista', label: 'Lista', d: 'M15 14.5H5V13h10zm0-5.75H5v-1.5h10zM15 3H5V1.5h10zM3 3H1V1.5h2zm0 11.5H1V13h2zm0-5.75H1v-1.5h2z' },
                  { id: 'cuadricula', label: 'Cuadrícula', d: 'M1 1h6v6H1zm1.5 1.5v3h3v-3zM1 9h6v6H1zm1.5 1.5v3h3v-3zM9 1h6v6H9zm1.5 1.5v3h3v-3zM9 9h6v6H9zm1.5 1.5v3h3v-3z' },
                ] as const
              ).map((v) => {
                const on = viewMode === v.id || (v.id === 'lista' && viewMode !== 'cuadricula' && viewMode !== 'cuadricula-compacta');
                return (
                  <button
                    key={v.id}
                    type="button"
                    aria-label={v.label}
                    aria-pressed={on}
                    onClick={() => setViewMode(v.id as any)}
                    className={`w-9 h-8 rounded-full flex items-center justify-center transition-colors cursor-pointer ${
                      on ? 'bg-white text-black' : 'text-[#b3b3b3] active:text-white'
                    }`}
                  >
                    <svg width="15" height="15" viewBox="0 0 16 16" fill="currentColor">
                      <path d={v.d} />
                    </svg>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </MobileSheet>

      {/* Toast Feedback */}
      {toastMessage && (
        <div
          style={{
            bottom: currentTrack
              ? 'calc(134px + var(--sab, 0px))'
              : 'calc(74px + var(--sab, 0px))',
          }}
          className="fixed left-1/2 -translate-x-1/2 z-50 bg-[#282828] text-white text-xs font-bold px-4 py-2.5 rounded-full shadow-2xl border border-white/10 animate-in fade-in zoom-in-95 duration-200"
        >
          {toastMessage}
        </div>
      )}

      {/* Spotify Profile Side Drawer (Slides in from the left) */}
      <MobileProfileDrawer
        isOpen={isProfileDrawerOpen}
        onClose={() => setIsProfileDrawerOpen(false)}
        onNavigate={(tab) => {
          setIsProfileDrawerOpen(false);
          setMobileTab(tab);
        }}
        onOpenSharedSession={() => {
          setIsProfileDrawerOpen(false);
          useSharedSessionStore.getState().setModalOpen(true);
        }}
        onOpenNotifications={() => {
          setIsProfileDrawerOpen(false);
          setIsNotificationsOpen(true);
        }}
        onOpenLogin={() => {
          setIsProfileDrawerOpen(false);
          openLoginModal();
        }}
      />

      {/* Global Login / Cookie modal */}
      <LoginModal />
    </div>
  );
};
