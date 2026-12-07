import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useUIStore } from '../../store/useUIStore';
import { confirmDialog } from '../common/ConfirmDialog';
import { openPlaylistVersions } from '../common/PlaylistVersionsDialog';
import { showGlobalToast } from '../../utils/globalToast';
import { isExcludedFromTaste, toggleExcludedFromTaste } from '../../utils/tasteExclusions';
import { usePlayerStore } from '../../store/usePlayerStore';
import { useShallow } from 'zustand/react/shallow';
import { useSpotifyDataStore } from '../../store/useSpotifyDataStore';
import { saveCustomTrackToStorage } from '../../utils/userStorage';
import { openAudioSourceSheet } from '../../utils/audioSourceSheet';
import { openStoryCard } from '../../utils/storyCard';
import { buildTrackShareUrl, buildPlaylistShareUrl, buildArtistShareUrl } from '../../utils/shareLinks';
import { isTrackDownloaded, isPlaylistDownloaded, downloadPlaylist, deleteDownloadedPlaylist } from '../../utils/offlineStorage';
import { downloadTrackEverywhere, removeTrackDownload } from '../../utils/downloadTrack';
import {
  isRemoteSyncableSpotifyPlaylist,
  buildPreservedSyncPlaylist,
} from '../../utils/syntheticPlaylist';
import { useLabsStore, openSpeedControlSheet, isTasteRatingActive, isTrackDisliked } from '../../services/labsService';
import { isNotInterested, markNotInterested, undoNotInterested } from '../../utils/notInterested';
import { PinIcon } from '../icons/SpotifyIcons';
import { AddTrackNativeIcon, CheckTrackNativeIcon, TrashNativeIcon } from '../icons/SpotifyNativeIcons';
import { togglePlaylistPin } from '../../utils/playlistPin';
import {
  copyPlaylistShareUrlToClipboard,
  copyTrackShareUrlToClipboard,
  isEditableKeyboardTarget,
  navigateToTrackAlbum,
  navigateToTrackArtist,
  parseShortcutKeyAction,
  queueTrackOrPlaylist,
  startTrackRadio,
  togglePlaylistSavedInLibrary,
} from '../../utils/desktopShortcuts';
import {
  closeCollaborativeAccess,
  inviteLink,
  isSharedPlaylistCreator,
  leaveSharedPlaylist,
  shareAsCollaborative,
} from '../../services/sharedPlaylists';

interface ContextMenuProps {
  onSelectPlaylistById?: (id: string, name?: string) => void;
}

export const ContextMenu: React.FC<ContextMenuProps> = ({ onSelectPlaylistById }) => {
  const { contextMenu, closeContextMenu, openEditPlaylistModal, setActiveMainTab } = useUIStore();
  const { toggleLike, likedTrackIds } = usePlayerStore(
    useShallow((s) => ({ toggleLike: s.toggleLike, likedTrackIds: s.likedTrackIds }))
  );
  const { labsEnabled, speedControlEnabled, playbackSpeed, tasteRatingEnabled, dislikedTasteKeys } = useLabsStore();
  void dislikedTasteKeys;
  const { playlists, deletePlaylist, user } = useSpotifyDataStore();
  const menuRef = useRef<HTMLDivElement>(null);
  const [creditsTrack, setCreditsTrack] = useState<any | null>(null);
  const [measuredHeight, setMeasuredHeight] = useState<number | null>(null);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        closeContextMenu();
      }
    };
    if (contextMenu.isOpen) {
      document.addEventListener('mousedown', handleClickOutside);
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [contextMenu.isOpen, closeContextMenu]);

  const targetPlaylist = React.useMemo(() => {
    if (!contextMenu.isOpen || !contextMenu.playlistId) return null;
    const cleanMenuId = (contextMenu.playlistId || '').replace(/^spotify:playlist:/i, '').split('?')[0].trim();
    const found = playlists.find(
      (p) =>
        p.id === contextMenu.playlistId ||
        p.id === cleanMenuId ||
        (p as any).uri === contextMenu.playlistId ||
        (p as any).uri === `spotify:playlist:${cleanMenuId}` ||
        (p as any).uri === `spotify:album:${cleanMenuId}`
    );
    if (found) return found;

    // Check playlistDetailsCache
    const fromCache =
      useSpotifyDataStore.getState().playlistDetailsCache[contextMenu.playlistId] ||
      useSpotifyDataStore.getState().playlistDetailsCache[cleanMenuId];
    if (fromCache) return fromCache;

    // Check quick access cards
    const quickAccess = useSpotifyDataStore.getState().quickAccessCards || [];
    const foundQuick = quickAccess.find((q) => q.id === contextMenu.playlistId || q.id === cleanMenuId);
    if (foundQuick) {
      return {
        id: foundQuick.id,
        name: foundQuick.name,
        description: '',
        images: [{ url: foundQuick.image }],
        owner: (foundQuick as any).owner || {
          display_name: 'Spotify',
          id: 'spotify',
        },
        tracks: { total: 0, items: [] },
      } as any;
    }

    // Check dynamic shelves
    const shelves = useSpotifyDataStore.getState().dynamicShelves || [];
    for (const s of shelves) {
      const c = s.cards.find((card) => card.id === contextMenu.playlistId || card.id === cleanMenuId);
      if (c) {
        return {
          id: c.id,
          name: c.title,
          description: c.subtitle,
          images: [{ url: c.image }],
          owner: { display_name: 'Spotify', id: 'spotify' },
          tracks: { total: 0, items: [] },
        } as any;
      }
    }

    return {
      id: contextMenu.playlistId,
      name: 'Lista',
      description: '',
      images: [],
      owner: { display_name: 'Spotify', id: 'spotify' },
      tracks: { total: 0, items: [] },
    } as any;
  }, [contextMenu.isOpen, contextMenu.playlistId, playlists]);


  const [showPlaylistSubmenu, setShowPlaylistSubmenu] = useState(false);
  const [showShareSubmenu, setShowShareSubmenu] = useState(false);
  const [isTrackOffline, setIsTrackOffline] = useState(false);
  const [isDownloadingTrack, setIsDownloadingTrack] = useState(false);
  const [isCanvasHidden, setIsCanvasHidden] = useState<boolean>(() => {
    try {
      return typeof window !== 'undefined' && window.localStorage.getItem('spotifree_hide_canvas') === 'true';
    } catch {
      return false;
    }
  });

  useEffect(() => {
    if (!contextMenu.isOpen) {
      setShowPlaylistSubmenu(false);
      setShowShareSubmenu(false);
    } else {
      try {
        setIsCanvasHidden(window.localStorage.getItem('spotifree_hide_canvas') === 'true');
      } catch {}
    }
  }, [contextMenu.isOpen]);

  useEffect(() => {
    if (contextMenu.trackId) {
      isTrackDownloaded(contextMenu.trackId).then(setIsTrackOffline);
    }
  }, [contextMenu.trackId]);

  const targetTrack = React.useMemo(() => {
    if (!contextMenu.trackId) return null;
    const q = usePlayerStore.getState().queue;
    let found = q.find((t) => t.id === contextMenu.trackId);
    if (found) return found;
    if (usePlayerStore.getState().currentTrack?.id === contextMenu.trackId) {
      return usePlayerStore.getState().currentTrack;
    }
    for (const pl of playlists) {
      const inPl = pl.tracks?.items?.find((t) => t.id === contextMenu.trackId);
      if (inPl) return inPl;
    }
    const cache = useSpotifyDataStore.getState().playlistDetailsCache;
    if (cache) {
      for (const pl of Object.values(cache)) {
        const inPl = pl.tracks?.items?.find((t) => t.id === contextMenu.trackId);
        if (inPl) return inPl;
      }
    }
    return null;
  }, [contextMenu.trackId, playlists]);

  const userPlaylistsForAdd = React.useMemo(() => {
    return playlists.filter(
      (p) =>
        p.id !== 'liked-songs' &&
        p.id !== 'tracks' &&
        !p.id.includes('collection:tracks') &&
        !p.id.startsWith('art-') &&
        p.id !== 'nueva-carpeta'
    );
  }, [playlists]);

  const effectivePlaylistId =
    contextMenu.playlistId ||
    (targetTrack as any)?.playlistId ||
    usePlayerStore.getState().currentContextId ||
    '';
  const cleanEffectivePlaylistId = effectivePlaylistId
    .replace(/^spotify:(playlist|album):/i, '')
    .split('?')[0]
    .trim();

  const isCurrentPlaylistCustom = Boolean(
    effectivePlaylistId &&
    effectivePlaylistId !== 'liked-songs' &&
    effectivePlaylistId !== 'user-liked-songs' &&
    effectivePlaylistId !== 'tracks' &&
    !effectivePlaylistId.includes('collection:tracks') &&
    !effectivePlaylistId.startsWith('art-') &&
    !effectivePlaylistId.startsWith('artist-') &&
    effectivePlaylistId !== 'dj-session' &&
    effectivePlaylistId !== 'search-suggestions' &&
    effectivePlaylistId !== 'recommended'
  );

  const handleAddTrackToSpecificPlaylist = (targetPlId: string) => {
    if (!targetTrack) return;
    const user = useSpotifyDataStore.getState().user;
    const stampedTrack = { ...targetTrack, added_at: new Date().toISOString() };
    saveCustomTrackToStorage(targetPlId, false, stampedTrack, user?.id);

    const pl = playlists.find((p) => p.id === targetPlId);
    if (pl) {
      const items = pl.tracks?.items || [];
      if (!items.some((t) => t.id === targetTrack.id)) {
        const updated = [...items, stampedTrack];
        const updatedPl = {
          ...pl,
          tracks: { total: updated.length, items: updated },
        };
        useSpotifyDataStore.getState().updatePlaylist(pl.id, {
          tracks: { total: updated.length, items: updated },
        });
        useSpotifyDataStore.setState((s) => ({
          playlistDetailsCache: {
            ...s.playlistDetailsCache,
            [targetPlId]: updatedPl,
          },
        }));
      }
    }
    closeContextMenu();
  };

  const handleRemoveTrackFromCurrentPlaylist = () => {
    if (effectivePlaylistId && contextMenu.trackId) {
      useSpotifyDataStore.getState().removeTrackFromPlaylist(effectivePlaylistId, contextMenu.trackId, targetTrack || undefined);
      if (cleanEffectivePlaylistId && cleanEffectivePlaylistId !== effectivePlaylistId) {
        useSpotifyDataStore.getState().removeTrackFromPlaylist(cleanEffectivePlaylistId, contextMenu.trackId, targetTrack || undefined);
      }
      if (targetTrack) {
        const pSt = usePlayerStore.getState() as any;
        const pCtxClean = (pSt.currentContextId || '').replace(/^spotify:(playlist|album):/i, '').split('?')[0].trim();
        if (pCtxClean && pCtxClean === cleanEffectivePlaylistId) {
          pSt.removeTrackFromPlaylistQueue?.(targetTrack);
        }
      }
      showGlobalToast('Canción eliminada de la lista');
    }
    closeContextMenu();
  };

  useLayoutEffect(() => {
    if (!contextMenu.isOpen || !menuRef.current) {
      setMeasuredHeight(null);
      return;
    }
    const h = menuRef.current.offsetHeight;
    if (h > 0) setMeasuredHeight(h);
  }, [contextMenu.isOpen, contextMenu.x, contextMenu.y, contextMenu.trackId, contextMenu.playlistId, isCurrentPlaylistCustom, tasteRatingEnabled, labsEnabled, speedControlEnabled, isTrackOffline]);

  const menuOpen = contextMenu.isOpen;

  const isTrackMenu = !!contextMenu.trackId;
  const isLikedPlaylist =
    Boolean(targetPlaylist && (
      targetPlaylist.id === 'liked-songs' ||
      targetPlaylist.id?.includes('collection:tracks') ||
      targetPlaylist.name?.toLowerCase().trim() === 'canciones que te gustan'
    )) || contextMenu.playlistId === 'liked-songs' || contextMenu.playlistId?.includes('collection:tracks');

  const isLiked = contextMenu.trackId
    ? isLikedPlaylist ||
      likedTrackIds.includes(contextMenu.trackId) ||
      likedTrackIds.includes(contextMenu.trackId.replace(/^spotify:track:/i, '')) ||
      likedTrackIds.includes(`spotify:track:${contextMenu.trackId.replace(/^spotify:track:/i, '')}`)
    : false;

  const isArtist = Boolean(
    (targetPlaylist && (
      targetPlaylist.description?.toLowerCase() === 'artista' ||
      (targetPlaylist as any).type === 'artist' ||
      (targetPlaylist as any).is_artist === true ||
      targetPlaylist.id?.startsWith('art-') ||
      targetPlaylist.id?.startsWith('artist-') ||
      targetPlaylist.id?.includes('spotify:artist:')
    )) ||
    contextMenu.playlistId?.startsWith('art-') ||
    contextMenu.playlistId?.startsWith('artist-') ||
    contextMenu.playlistId?.startsWith('spotify:artist:') ||
    contextMenu.playlistId?.startsWith('sc-vault-')
  );

  const artistName =
    targetPlaylist?.name ||
    (contextMenu.playlistId?.startsWith('art-')
      ? contextMenu.playlistId.replace(/^art-/, '').replace(/-/g, ' ')
      : contextMenu.playlistId?.startsWith('artist-')
      ? contextMenu.playlistId.replace(/^artist-/, '').replace(/-/g, ' ')
      : 'Artista');

  const isFolder = Boolean(
    targetPlaylist && (
      targetPlaylist.id === 'nueva-carpeta' ||
      targetPlaylist.description?.toLowerCase().includes('listas')
    )
  );

  const isUserCreatedPlaylist = Boolean(
    targetPlaylist &&
    !isLikedPlaylist &&
    !isArtist &&
    !isFolder &&
    targetPlaylist.id !== 'liked-songs' &&
    targetPlaylist.id !== 'collection:tracks' &&
    (
      (targetPlaylist as any).is_custom === true ||
      targetPlaylist.id.startsWith('custom-') ||
      targetPlaylist.id.startsWith('pl-custom-') ||
      targetPlaylist.owner?.id === 'user' ||
      (user?.id && targetPlaylist.owner?.id === user.id) ||
      (user?.display_name && targetPlaylist.owner?.display_name?.toLowerCase() === user.display_name.toLowerCase())
    )
  );

  const isSavedInLibrary = (() => {
    const plId = targetPlaylist?.id || contextMenu.playlistId;
    if (!plId) return false;
    const clean = plId.replace(/^spotify:(playlist|album):/i, '').split('?')[0].trim();
    if (plId === 'liked-songs' || plId === 'collection:tracks' || clean === 'liked-songs') return true;
    if (playlists.some((p) => p.id === plId || p.id === clean)) return true;
    try {
      const raw = localStorage.getItem('spotifree_saved_library_playlists');
      if (raw) {
        const list = JSON.parse(raw);
        if (Array.isArray(list) && (list.includes(plId) || list.includes(clean))) return true;
      }
    } catch {}
    return false;
  })();

  const isAlbum = Boolean(
    targetPlaylist &&
    ((targetPlaylist as any).type === 'album' ||
      targetPlaylist.id?.startsWith('alb-') ||
      targetPlaylist.id?.startsWith('album-'))
  );

  const canEditPlaylist = Boolean(
    targetPlaylist &&
    !isLikedPlaylist &&
    !isArtist &&
    !isAlbum &&
    !isFolder &&
    (isUserCreatedPlaylist || isSavedInLibrary)
  );

  const handleDeletePlaylist = () => {
    const plId = targetPlaylist?.id || contextMenu.playlistId;
    if (plId && isUserCreatedPlaylist && !isLikedPlaylist) {
      const plName = targetPlaylist?.name || 'esta lista';
      closeContextMenu();
      void confirmDialog({
        title: '¿Eliminar de Tu biblioteca?',
        body: `Se eliminará «${plName}» de Tu biblioteca. Podrás recuperarla durante 90 días en Ajustes › Recuperar playlists.`,
        confirmLabel: 'Eliminar',
      }).then((ok) => {
        if (!ok) return;
        deletePlaylist(plId);
        setActiveMainTab('home');
      });
      return;
    }
    closeContextMenu();
  };

  const handleEditData = () => {
    if (targetPlaylist && canEditPlaylist) {
      openEditPlaylistModal(targetPlaylist);
    }
    closeContextMenu();
  };

  const trackTasteTargetId = (targetTrack as any)?.playlistId || targetTrack?.id || contextMenu.trackId || '';
  const isTrackTasteExcluded = Boolean(trackTasteTargetId && isExcludedFromTaste(trackTasteTargetId));
  const openFlyoutOnLeft = typeof window !== 'undefined' ? contextMenu.x + 286 + 225 > window.innerWidth : true;

  const menuRowClass =
    'w-full px-3 py-2 rounded-[2px] hover:bg-white/[0.09] transition-colors text-left flex items-center justify-between gap-3 text-[13px] font-medium text-white/95 hover:text-white cursor-pointer';

  const copyTrackLink = async () => {
    if (!targetTrack) {
      navigator.clipboard?.writeText(window.location.href).catch(() => {});
      closeContextMenu();
      return;
    }
    const shareUrl = buildTrackShareUrl(
      targetTrack.id,
      (targetTrack as any)?.playlistId || contextMenu.playlistId
    );
    try {
      await navigator.clipboard.writeText(shareUrl);
      showGlobalToast('Enlace de Spotifree copiado');
    } catch {
      showGlobalToast(shareUrl);
    }
    closeContextMenu();
  };

  const handleOpenTrackRadio = () => {
    if (!targetTrack) {
      closeContextMenu();
      return;
    }
    startTrackRadio(targetTrack, onSelectPlaylistById);
    closeContextMenu();
  };

  useEffect(() => {
    if (!contextMenu.isOpen && !creditsTrack) return;
    const onMenuKeyDown = (e: KeyboardEvent) => {
      if (isEditableKeyboardTarget(e.target)) return;
      const action = parseShortcutKeyAction(e);
      if (!action) return;

      if (action === 'escape') {
        e.preventDefault();
        closeContextMenu();
        setCreditsTrack(null);
        return;
      }

      if (!contextMenu.isOpen) return;

      const resolvedTrack =
        targetTrack ||
        (contextMenu.trackId
          ? usePlayerStore.getState().queue.find((t) => t.id === contextMenu.trackId) || null
          : null);

      if (isTrackMenu) {
        switch (action) {
          case 'add-playlist':
            e.preventDefault();
            setShowShareSubmenu(false);
            setShowPlaylistSubmenu((v) => !v);
            return;
          case 'like-or-library':
            if (!resolvedTrack) return;
            e.preventDefault();
            toggleLike(resolvedTrack.id, resolvedTrack);
            if (contextMenu.playlistId === 'liked-songs' || isLikedPlaylist) {
              useSpotifyDataStore.getState().removeTrackFromPlaylist('liked-songs', resolvedTrack.id, resolvedTrack);
            }
            showGlobalToast(isLiked ? 'Eliminada de Canciones que te gustan' : 'Añadida a Canciones que te gustan');
            closeContextMenu();
            return;
          case 'queue':
            if (queueTrackOrPlaylist(resolvedTrack)) {
              e.preventDefault();
              closeContextMenu();
            }
            return;
          case 'radio':
            if (!resolvedTrack) return;
            e.preventDefault();
            startTrackRadio(resolvedTrack, onSelectPlaylistById);
            closeContextMenu();
            return;
          case 'go-artist':
            if (resolvedTrack && navigateToTrackArtist(resolvedTrack, onSelectPlaylistById)) {
              e.preventDefault();
              closeContextMenu();
            }
            return;
          case 'go-album':
            if (resolvedTrack && navigateToTrackAlbum(resolvedTrack, onSelectPlaylistById)) {
              e.preventDefault();
              closeContextMenu();
            }
            return;
          case 'share':
            if (!resolvedTrack) return;
            e.preventDefault();
            if (showShareSubmenu) {
              void copyTrackShareUrlToClipboard(resolvedTrack, contextMenu.playlistId);
              closeContextMenu();
            } else {
              setShowPlaylistSubmenu(false);
              setShowShareSubmenu(true);
            }
            return;
          default:
            return;
        }
      }

      // Playlist / Artist context menu shortcuts
      switch (action) {
        case 'queue':
          if (queueTrackOrPlaylist(null, targetPlaylist)) {
            e.preventDefault();
            closeContextMenu();
          }
          return;
        case 'like-or-library': {
          if (isLikedPlaylist || isFolder || isUserCreatedPlaylist) return;
          e.preventDefault();
          const res = togglePlaylistSavedInLibrary(targetPlaylist, contextMenu.playlistId);
          if (res) showGlobalToast(res.message);
          closeContextMenu();
          return;
        }
        case 'share': {
          const plId = targetPlaylist?.id || contextMenu.playlistId;
          if (!plId) return;
          e.preventDefault();
          if (showShareSubmenu) {
            closeContextMenu();
            void copyPlaylistShareUrlToClipboard(plId);
          } else {
            setShowShareSubmenu(true);
          }
          return;
        }
        default:
          return;
      }
    };

    document.addEventListener('keydown', onMenuKeyDown);
    return () => document.removeEventListener('keydown', onMenuKeyDown);
  }, [
    contextMenu.isOpen,
    contextMenu.trackId,
    contextMenu.playlistId,
    creditsTrack,
    isTrackMenu,
    isLiked,
    isLikedPlaylist,
    isFolder,
    isUserCreatedPlaylist,
    targetTrack,
    targetPlaylist,
    showShareSubmenu,
    closeContextMenu,
    onSelectPlaylistById,
    toggleLike,
  ]);

  if (!contextMenu.isOpen && !creditsTrack) return null;

  return (
    <>
    {menuOpen && (
    <div
      ref={menuRef}
      className="fixed bg-[#282828] rounded-[6px] shadow-[0_16px_28px_rgba(0,0,0,0.65),0_6px_10px_rgba(0,0,0,0.45)] p-1 z-50 text-white select-none border border-white/[0.08] w-[286px] text-[13px] font-['SpotifyMixUI'] animate-in fade-in zoom-in-95 duration-100"
      style={{
        top: Math.max(
          10,
          Math.min(
            contextMenu.y,
            typeof window !== 'undefined'
              ? window.innerHeight - ((measuredHeight && measuredHeight > 120 ? measuredHeight : isTrackMenu ? 545 : 380) + 12)
              : contextMenu.y
          )
        ),
        left: Math.max(12, Math.min(contextMenu.x, (typeof window !== 'undefined' ? window.innerWidth : 1280) - 300)),
      }}
    >
      {!isTrackMenu ? (
        isArtist ? (
          /* Artist Context Menu (Spotify-accurate desktop menu) */
          <div className="space-y-0.5">
            {/* 1. Seguir / Dejar de seguir artista */}
            <button
              onClick={() => {
                const plId = targetPlaylist?.id || contextMenu.playlistId;
                if (!plId) return;
                const cleanId = plId.replace(/^spotify:(playlist|album|artist):/i, '').split('?')[0].trim();
                let list: string[] = [];
                try {
                  list = JSON.parse(localStorage.getItem('spotifree_saved_library_playlists') || '[]');
                } catch {}

                if (isSavedInLibrary) {
                  list = list.filter((id) => id !== plId && id !== cleanId);
                  try {
                    localStorage.setItem('spotifree_saved_library_playlists', JSON.stringify(list));
                  } catch {}
                  useSpotifyDataStore.getState().deletePlaylist(plId);
                  showGlobalToast(`Has dejado de seguir a ${artistName}`);
                } else {
                  if (!list.includes(plId)) list.push(plId);
                  if (cleanId && !list.includes(cleanId)) list.push(cleanId);
                  try {
                    localStorage.setItem('spotifree_saved_library_playlists', JSON.stringify(list));
                  } catch {}
                  if (targetPlaylist) {
                    useSpotifyDataStore.getState().addCustomPlaylist(targetPlaylist);
                  } else {
                    useSpotifyDataStore.getState().addCustomPlaylist({
                      id: plId,
                      name: artistName,
                      description: 'Artista',
                      images: [],
                      tracks: { total: 0, items: [] },
                      owner: { id: 'spotify', display_name: 'Spotify' },
                    } as any);
                  }
                  showGlobalToast(`Siguiendo a ${artistName}`);
                }
                closeContextMenu();
              }}
              className="w-full px-3 py-2.5 rounded-[2px] hover:bg-[#3e3e3e] transition-colors text-left flex items-center gap-3 text-[13px] text-white"
            >
              {isSavedInLibrary ? (
                <CheckTrackNativeIcon size={16} className="text-[#1ed760] shrink-0" />
              ) : (
                <AddTrackNativeIcon size={16} className="text-[#a7a7a7] shrink-0" />
              )}
              <span className="truncate">{isSavedInLibrary ? 'Dejar de seguir' : 'Seguir'}</span>
            </button>

            {/* 2. Añadir a la cola */}
            <button
              onClick={() => {
                if (targetPlaylist?.tracks?.items && targetPlaylist.tracks.items.length > 0) {
                  usePlayerStore.getState().addToQueue(targetPlaylist.tracks.items);
                  showGlobalToast(`Canciones de ${artistName} añadidas a la cola`);
                } else {
                  showGlobalToast('No hay canciones para añadir a la cola');
                }
                closeContextMenu();
              }}
              className="w-full px-3 py-2.5 rounded-[2px] hover:bg-[#3e3e3e] transition-colors text-left flex items-center gap-3 text-[13px] text-white"
            >
              <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" className="text-[#a7a7a7] shrink-0">
                <path d="M16 15H2v-1.5h14zm0-4.5H2V9h14zm-8.034-6A5.5 5.5 0 0 1 7.187 6H13.5a2.5 2.5 0 0 0 0-5H7.966c.159.474.255.978.278 1.5H13.5a1 1 0 1 1 0 2zM2 2V0h1.5v2h2v1.5h-2v2H2v-2H0V2z" />
              </svg>
              <span className="truncate">Añadir a la cola</span>
            </button>

            {/* 3. Ir a la radio del artista */}
            <button
              onClick={() => {
                closeContextMenu();
                const radioId = `radio-artist-${encodeURIComponent(artistName)}`;
                window.dispatchEvent(new CustomEvent('spotifree:navigate-playlist', {
                  detail: { id: radioId, name: `Radio de ${artistName}` }
                }));
              }}
              className="w-full px-3 py-2.5 rounded-[2px] hover:bg-[#3e3e3e] transition-colors text-left flex items-center gap-3 text-[13px] text-white"
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="text-[#a7a7a7] shrink-0">
                <path d="M4.9 19.1C1 15.2 1 8.8 4.9 4.9M7.8 16.2c-2.3-2.3-2.3-6.1 0-8.5M12 12h.01M16.2 7.8c2.3 2.3 2.3 6.1 0 8.5M19.1 4.9c3.9 3.9 3.9 10.2 0 14.2" />
              </svg>
              <span className="truncate">Ir a la radio del artista</span>
            </button>

            <div className="h-[1px] bg-white/10 my-1 mx-1" />

            {/* 4. Compartir / Copiar enlace del artista */}
            <button
              onClick={async () => {
                closeContextMenu();
                const plId = targetPlaylist?.id || contextMenu.playlistId || '';
                const shareUrl = buildArtistShareUrl(plId);
                try {
                  await navigator.clipboard.writeText(shareUrl);
                  showGlobalToast('Enlace de artista copiado');
                } catch {
                  showGlobalToast(shareUrl);
                }
              }}
              className="w-full px-3 py-2.5 rounded-[2px] hover:bg-[#3e3e3e] transition-colors text-left flex items-center gap-3 text-[13px] text-white"
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="text-[#a7a7a7] shrink-0">
                <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
                <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
              </svg>
              <span className="truncate">Copiar enlace del artista</span>
            </button>
          </div>
        ) : (
          /* Playlist Context Menu (Exact 1:1 match to Spotify Image 5 & User Screenshot) */
          <div className="space-y-0.5">
          {/* 0. Fijar / Desfijar en tu biblioteca */}
          {!isLikedPlaylist && (
            <button
              onClick={() => {
                if (targetPlaylist) {
                  const nextPinned = togglePlaylistPin(targetPlaylist.id);
                  showGlobalToast(nextPinned ? 'Fijada en tu biblioteca' : 'Desfijada de tu biblioteca');
                }
                closeContextMenu();
              }}
              className="w-full px-3 py-2.5 rounded-[2px] hover:bg-[#3e3e3e] transition-colors text-left flex items-center gap-3 text-[13px] text-white"
            >
              <PinIcon size={16} className={(targetPlaylist as any)?.is_pinned ? 'text-[#1ed760] shrink-0' : 'text-[#a7a7a7] shrink-0'} />
              <span className="truncate">{(targetPlaylist as any)?.is_pinned ? 'Desfijar de tu biblioteca' : 'Fijar en tu biblioteca'}</span>
            </button>
          )}

          {/* 1. Añadir a la cola */}
          <button
            onClick={() => {
              if (targetPlaylist?.tracks?.items && targetPlaylist.tracks.items.length > 0) {
                usePlayerStore.getState().addToQueue(targetPlaylist.tracks.items);
              }
              closeContextMenu();
            }}
            className="w-full px-3 py-2.5 rounded-[2px] hover:bg-[#3e3e3e] transition-colors text-left flex items-center gap-3 text-[13px] text-white"
          >
            <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" className="text-[#a7a7a7] shrink-0">
              <path d="M16 15H2v-1.5h14zm0-4.5H2V9h14zm-8.034-6A5.5 5.5 0 0 1 7.187 6H13.5a2.5 2.5 0 0 0 0-5H7.966c.159.474.255.978.278 1.5H13.5a1 1 0 1 1 0 2zM2 2V0h1.5v2h2v1.5h-2v2H2v-2H0V2z" />
            </svg>
            <span className="truncate flex-1">Añadir a la cola</span>
            <span className="text-[11px] font-normal text-[#a7a7a7] shrink-0">Q</span>
          </button>

          {/* 2. Añadir / Eliminar de Tu biblioteca (para listas no creadas por el usuario) */}
          {!isLikedPlaylist && !isFolder && !isUserCreatedPlaylist && (
            <button
              onClick={() => {
                const plId = targetPlaylist?.id || contextMenu.playlistId;
                if (!plId) return;
                const cleanId = plId.replace(/^spotify:(playlist|album):/i, '').split('?')[0].trim();
                let list: string[] = [];
                try {
                  list = JSON.parse(localStorage.getItem('spotifree_saved_library_playlists') || '[]');
                } catch {}

                if (isSavedInLibrary) {
                  list = list.filter((id) => id !== plId && id !== cleanId);
                  try {
                    localStorage.setItem('spotifree_saved_library_playlists', JSON.stringify(list));
                  } catch {}
                  useSpotifyDataStore.getState().deletePlaylist(plId);
                  showGlobalToast('Eliminada de Tu biblioteca');
                } else {
                  if (!list.includes(plId)) list.push(plId);
                  if (cleanId && !list.includes(cleanId)) list.push(cleanId);
                  try {
                    localStorage.setItem('spotifree_saved_library_playlists', JSON.stringify(list));
                  } catch {}
                  if (targetPlaylist) {
                    useSpotifyDataStore.getState().addCustomPlaylist(targetPlaylist);
                  }
                  showGlobalToast('Añadida a Tu biblioteca');
                }
                closeContextMenu();
              }}
              className="w-full px-3 py-2.5 rounded-[2px] hover:bg-[#3e3e3e] transition-colors text-left flex items-center gap-3 text-[13px] text-white"
            >
              {isSavedInLibrary ? (
                <CheckTrackNativeIcon size={16} className="text-[#a7a7a7] shrink-0" />
              ) : (
                <AddTrackNativeIcon size={16} className="text-[#a7a7a7] shrink-0" />
              )}
              <span className="truncate flex-1">{isSavedInLibrary ? 'Eliminar de Tu biblioteca' : 'Añadir a Tu biblioteca'}</span>
              <span className="text-[11px] font-normal text-[#a7a7a7] shrink-0">L</span>
            </button>
          )}

          {/* Descargar lista */}
          {!isFolder && (
            <button
              onClick={async () => {
                const plId = targetPlaylist?.id || contextMenu.playlistId;
                closeContextMenu();
                if (!plId) return;
                const tracksToDownload = targetPlaylist?.tracks?.items || [];
                if (tracksToDownload.length === 0) {
                  showGlobalToast('La lista no tiene canciones para descargar');
                  return;
                }
                const downloaded = isPlaylistDownloaded(plId);
                if (downloaded) {
                  await deleteDownloadedPlaylist(plId, tracksToDownload.map((t: any) => t.id));
                  showGlobalToast('Descarga eliminada');
                } else {
                  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
                    showGlobalToast('Modo avión: conéctate para descargar');
                    return;
                  }
                  showGlobalToast(`Descargando ${tracksToDownload.length} canciones...`);
                  const res = await downloadPlaylist(targetPlaylist, tracksToDownload);
                  if (res.downloaded > 0) {
                    showGlobalToast(`${res.downloaded} canciones descargadas`);
                  } else {
                    showGlobalToast('No se pudo descargar la lista');
                  }
                }
              }}
              className="w-full px-3 py-2.5 rounded-[2px] hover:bg-[#3e3e3e] transition-colors text-left flex items-center gap-3 text-[13px] text-white"
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" className="text-[#a7a7a7] shrink-0">
                <path d="M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18M1 12C1 5.925 5.925 1 12 1s11 4.925 11 11-4.925 11-11 11S1 18.075 1 12" />
                <path d="M12 6.05a1 1 0 0 1 1 1v7.486l1.793-1.793a1 1 0 1 1 1.414 1.414L12 18.364l-4.207-4.207a1 1 0 1 1 1.414-1.414L11 14.536V7.05a1 1 0 0 1 1-1" />
              </svg>
              <span className="truncate">{targetPlaylist && isPlaylistDownloaded(targetPlaylist.id) ? 'Eliminar descarga' : 'Descargar lista'}</span>
            </button>
          )}

          {/* Sincronizar / Actualizar canciones desde Spotify (solo listas remotas de Spotify) */}
          {!isFolder && isRemoteSyncableSpotifyPlaylist(targetPlaylist?.id || contextMenu.playlistId, targetPlaylist) && (
            <button
              onClick={async () => {
                const plId = targetPlaylist?.id || contextMenu.playlistId;
                closeContextMenu();
                if (!plId || !isRemoteSyncableSpotifyPlaylist(plId, targetPlaylist)) return;
                showGlobalToast('Sincronizando canciones...');
                try {
                  const cleanPl = plId.replace(/^spotify:(playlist|album):/i, '').split('?')[0].trim();
                  const isImportedSpotify = /^imported-sp-/i.test(cleanPl);
                  const isLiked =
                    plId === 'liked-songs' ||
                    plId === 'tracks' ||
                    plId.includes('collection:tracks') ||
                    plId.includes('collection-tracks');
                  const fetchId = isLiked
                    ? 'collection-tracks'
                    : isImportedSpotify
                    ? cleanPl.replace(/^imported-sp-/i, '')
                    : plId;
                  const userCookie = typeof window !== 'undefined' ? window.localStorage.getItem('user_spotify_cookie') || '' : '';
                  const accessToken = typeof window !== 'undefined' ? window.localStorage.getItem('spotify_access_token') || '' : '';
                  const headers: Record<string, string> = {};
                  if (userCookie) headers['x-spotify-cookie'] = userCookie;
                  if (accessToken) headers['Authorization'] = `Bearer ${accessToken}`;

                  const res = await fetch(`/api/spotify/playlist/${encodeURIComponent(fetchId)}?refresh=1`, { headers });
                  if (res.ok) {
                    const data = await res.json();
                    if (Array.isArray(data?.tracks?.items) && data.tracks.items.length > 0) {
                      const preservedData = buildPreservedSyncPlaylist(
                        targetPlaylist || { id: plId },
                        data,
                        data.tracks.items,
                        isImportedSpotify
                      );
                      useSpotifyDataStore.getState().cachePlaylistDetails(preservedData);
                      useSpotifyDataStore.getState().updatePlaylist(plId, {
                        tracks: preservedData.tracks,
                      });
                      window.dispatchEvent(
                        new CustomEvent('spotifree:playlist-refreshed', { detail: { playlistId: plId, data: preservedData } })
                      );
                      showGlobalToast(`Lista actualizada (${preservedData.tracks?.items?.length || data.tracks.items.length} canciones)`);
                      return;
                    }
                  }
                  showGlobalToast('No se pudieron obtener canciones nuevas');
                } catch {
                  showGlobalToast('Error al actualizar la lista');
                }
              }}
              className="w-full px-3 py-2.5 rounded-[2px] hover:bg-[#3e3e3e] transition-colors text-left flex items-center gap-3 text-[13px] text-white"
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="text-[#a7a7a7] shrink-0">
                <path d="M21.5 2v6h-6M2.5 22v-6h6M2 11.5a10 10 0 0 1 18.8-4.3L21.5 8M22 12.5a10 10 0 0 1-18.8 4.2L2.5 16" />
              </svg>
              <span className="truncate">Actualizar canciones de la lista</span>
            </button>
          )}

          {canEditPlaylist && (
            <button
              onClick={handleEditData}
              className="w-full px-3 py-2.5 rounded-[2px] hover:bg-[#3e3e3e] transition-colors text-left flex items-center gap-3 text-[13px] text-white"
            >
              <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" className="text-[#a7a7a7] shrink-0">
                <path d="M11.838.146a.5.5 0 0 1 .708 0l3.308 3.308a.5.5 0 0 1 0 .708L5.27 14.746l-4.5 1a.5.5 0 0 1-.601-.6l1-4.5L11.838.146zm.354 1.768L2.946 11.16l-.68 3.061 3.061-.68 9.246-9.246-2.381-2.381z" />
              </svg>
              <span className="truncate">Editar datos</span>
            </button>
          )}

          {targetPlaylist &&
            !isLikedPlaylist &&
            !isArtist &&
            !isAlbum &&
            !isFolder &&
            targetPlaylist.id !== 'liked-songs' &&
            targetPlaylist.id !== 'collection:tracks' &&
            targetPlaylist.id !== 'spotify-dj' &&
            targetPlaylist.id !== 'dj' &&
            !(targetPlaylist as any).is_dj && (() => {
              const cleanMenuPl = (targetPlaylist.id || contextMenu.playlistId || '')
                .replace(/^spotify:(playlist|album):/i, '')
                .split('?')[0]
                .trim();
              const storeMatch: any = playlists.find((p) => p.id === targetPlaylist.id || p.id === cleanMenuPl);
              const cacheMatch: any =
                useSpotifyDataStore.getState().playlistDetailsCache[targetPlaylist.id] ||
                useSpotifyDataStore.getState().playlistDetailsCache[cleanMenuPl];
              const liveSharedId = String(
                storeMatch?.shared_id || cacheMatch?.shared_id || (targetPlaylist as any)?.shared_id || ''
              ).trim();

              return (
                <>
                  {/* Invitar a colaborar (cualquier playlist, incluidas importadas de Spotify) */}
                  <button
                    onClick={async () => {
                      const plId = targetPlaylist?.id || contextMenu.playlistId;
                      closeContextMenu();
                      if (!plId) return;
                      const link = liveSharedId ? inviteLink(liveSharedId) : await shareAsCollaborative(plId).catch(() => null);
                      if (!link) {
                        showGlobalToast('No se ha podido crear la invitación');
                        return;
                      }
                      try {
                        await navigator.clipboard.writeText(link);
                        showGlobalToast(liveSharedId ? 'Enlace de invitación copiado' : 'Playlist colaborativa activada · Enlace copiado');
                      } catch {
                        showGlobalToast(link);
                      }
                    }}
                    className="w-full px-3 py-2.5 rounded-[2px] hover:bg-[#3e3e3e] transition-colors text-left flex items-center gap-3 text-[13px] text-white"
                  >
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="text-[#a7a7a7] shrink-0">
                      <circle cx="9" cy="8" r="3.5" />
                      <path d="M2.5 20c.8-3.6 3.4-5.5 6.5-5.5s5.7 1.9 6.5 5.5" />
                      <path d="M19 8v6M16 11h6" />
                    </svg>
                    <span className="truncate">
                      {liveSharedId ? 'Invitar a más personas' : 'Invitar a colaborar'}
                    </span>
                  </button>

                  {liveSharedId && (
                    <button
                      onClick={async () => {
                        const plId = targetPlaylist?.id || contextMenu.playlistId;
                        closeContextMenu();
                        if (!plId) return;
                        if (isSharedPlaylistCreator(liveSharedId, storeMatch || targetPlaylist)) {
                          const closed = await closeCollaborativeAccess(plId);
                          showGlobalToast(closed ? 'Colaboración cerrada · Acceso quitado al resto' : 'No se pudo cerrar');
                        } else {
                          leaveSharedPlaylist(plId);
                          showGlobalToast('Has salido de la playlist colaborativa');
                        }
                      }}
                      className="w-full px-3 py-2.5 rounded-[2px] hover:bg-[#3e3e3e] transition-colors text-left flex items-center gap-3 text-[13px] text-[#f87171]"
                    >
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="shrink-0">
                        <path d="M18 6 6 18M6 6l12 12" />
                      </svg>
                      <span className="truncate">
                        {isSharedPlaylistCreator(liveSharedId, storeMatch || targetPlaylist) ? 'Cerrar colaboración' : 'Quitar de colaborar'}
                      </span>
                    </button>
                  )}
                </>
              );
            })()}

          {isUserCreatedPlaylist && (
            <>

              {/* 4. Historial de versiones */}
              <button
                onClick={() => {
                  const plId = targetPlaylist?.id || contextMenu.playlistId;
                  closeContextMenu();
                  if (plId) openPlaylistVersions(plId, targetPlaylist?.name || 'Playlist');
                }}
                className="w-full px-3 py-2.5 rounded-[2px] hover:bg-[#3e3e3e] transition-colors text-left flex items-center gap-3 text-[13px] text-white"
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="text-[#a7a7a7] shrink-0">
                  <path d="M3 12a9 9 0 1 0 3-6.7M3 4v4h4" />
                  <path d="M12 7v5l3 2" />
                </svg>
                <span className="truncate">Historial de versiones</span>
              </button>

              {/* 5. Eliminar de Tu biblioteca (Spotify: a normal option; the confirmation is the safeguard) */}
              <button
                onClick={handleDeletePlaylist}
                className="w-full px-3 py-2.5 rounded-[2px] hover:bg-[#3e3e3e] transition-colors text-left flex items-center gap-3 text-[13px] text-white"
              >
                <TrashNativeIcon size={16} className="text-[#a7a7a7] shrink-0" />
                <span className="truncate">Eliminar de Tu biblioteca</span>
              </button>

            </>
          )}

          <div className="h-px bg-white/10 my-1 mx-1" />

          {/* Excluir de tu perfil de gustos (what you play from it doesn't teach your mixes) */}
          {(() => {
            const plId = targetPlaylist?.id || contextMenu.playlistId;
            if (!plId || plId === 'liked-songs') return null;
            const excluded = isExcludedFromTaste(plId);
            return (
              <button
                onClick={() => {
                  const now = toggleExcludedFromTaste(plId);
                  closeContextMenu();
                  showGlobalToast(now ? 'Excluida de tu perfil de gustos' : 'Incluida de nuevo en tu perfil de gustos');
                }}
                className="w-full px-3 py-2.5 rounded-[2px] hover:bg-[#3e3e3e] transition-colors text-left flex items-center gap-3 text-[13px] text-white"
              >
                <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" className={`${excluded ? 'text-[#1ed760]' : 'text-[#a7a7a7]'} shrink-0`}>
                  <path fillRule="evenodd" clipRule="evenodd" d="M8 1.5a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13zM0 8a8 8 0 1 1 16 0A8 8 0 0 1 0 8zm10.854-2.854a.5.5 0 0 0-.708-.708L8 6.586 5.854 4.438a.5.5 0 1 0-.708.708L7.293 7.293l-2.147 2.147a.5.5 0 0 0 .708.708L8 8.001l2.146 2.147a.5.5 0 0 0 .708-.708L8.707 7.293l2.147-2.147z" />
                </svg>
                <span className="truncate">{excluded ? 'Incluir en tu perfil de gustos' : 'Excluir de tu perfil de gustos'}</span>
              </button>
            );
          })()}

          {/* Compartir (Spotify S > submenu + functional Spotifree playlist URL) */}
          <div
            className="relative"
            onMouseEnter={() => setShowShareSubmenu(true)}
            onMouseLeave={() => setShowShareSubmenu(false)}
          >
            <button
              onClick={async () => {
                const plId = targetPlaylist?.id || contextMenu.playlistId;
                closeContextMenu();
                if (!plId) return;
                const { createPlaylistShareLink } = await import('../../services/sharedPlaylists');
                const link = await createPlaylistShareLink(plId).catch(() => buildPlaylistShareUrl(plId));
                try {
                  await navigator.clipboard.writeText(link);
                  showGlobalToast('Enlace de la playlist copiado');
                } catch {
                  showGlobalToast(link);
                }
              }}
              className="w-full px-3 py-2.5 rounded-[2px] hover:bg-[#3e3e3e] transition-colors text-left flex items-center justify-between gap-3 text-[13px] text-white cursor-pointer"
            >
              <div className="flex items-center gap-3 min-w-0">
                <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" className="text-[#a7a7a7] shrink-0">
                  <path d="M1 5.75A.75.75 0 0 1 1.75 5H4v1.5H2.5v8h11v-8H12V5h2.25a.75.75 0 0 1 .75.75v9.5a.75.75 0 0 1-.75.75H1.75a.75.75 0 0 1-.75-.75z" />
                  <path d="M8 9.576a.75.75 0 0 0 .75-.75V2.903l1.454 1.454a.75.75 0 0 0 1.06-1.06L8 .03 4.735 3.296a.75.75 0 0 0 1.06 1.061L7.25 2.903v5.923c0 .414.336.75.75.75" />
                </svg>
                <span className="truncate">Compartir</span>
              </div>
              <div className="flex items-center gap-2 shrink-0 text-[#a7a7a7]">
                <span className="text-[11px] font-normal">S</span>
                <svg width="12" height="12" viewBox="0 0 16 16" fill="currentColor">
                  <path d="M6 3.5 10.5 8 6 12.5" />
                </svg>
              </div>
            </button>

            {showShareSubmenu && (
              <div
                className={`absolute bottom-0 ${
                  openFlyoutOnLeft ? 'right-full mr-1' : 'left-full ml-1'
                } w-[235px] bg-[#282828] rounded-[6px] shadow-[0_16px_28px_rgba(0,0,0,0.65)] border border-white/[0.08] p-1 z-50 animate-in fade-in duration-100`}
              >
                <button
                  onClick={async () => {
                    const plId = targetPlaylist?.id || contextMenu.playlistId;
                    closeContextMenu();
                    if (!plId) return;
                    const { createPlaylistShareLink } = await import('../../services/sharedPlaylists');
                    const link = await createPlaylistShareLink(plId).catch(() => buildPlaylistShareUrl(plId));
                    try {
                      await navigator.clipboard.writeText(link);
                      showGlobalToast('Enlace de la playlist copiado');
                    } catch {
                      showGlobalToast(link);
                    }
                  }}
                  className="w-full px-3 py-2 rounded-[2px] hover:bg-white/[0.09] text-left text-[13px] text-white/95 hover:text-white flex items-center gap-2.5 cursor-pointer"
                >
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="text-[#b3b3b3] shrink-0">
                    <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
                    <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
                  </svg>
                  <span className="whitespace-nowrap">Copiar enlace de la playlist</span>
                </button>
              </div>
            )}
          </div>
        </div>
        )
      ) : (
        /* Track Context Menu (Spotify 1:1 Parity) */
        <div className="space-y-0.5">
          {/* 1. Añadir a lista (con submenú lateral interactivo) */}
          <div
            className="relative"
            onMouseEnter={() => {
              setShowPlaylistSubmenu(true);
              setShowShareSubmenu(false);
            }}
            onMouseLeave={() => setShowPlaylistSubmenu(false)}
          >
            <button
              onClick={() => setShowPlaylistSubmenu((v) => !v)}
              className={menuRowClass}
            >
              <div className="flex items-center gap-3 min-w-0">
                <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" className="text-[#b3b3b3] shrink-0">
                  <path d="M15.25 8a.75.75 0 0 1-.75.75H8.75v5.75a.75.75 0 0 1-1.5 0V8.75H1.5a.75.75 0 0 1 0-1.5h5.75V1.5a.75.75 0 0 1 1.5 0v5.75h5.75a.75.75 0 0 1 .75.75" />
                </svg>
                <span className="truncate whitespace-nowrap">Añadir a lista</span>
              </div>
              <div className="flex items-center gap-2 shrink-0 text-[#a7a7a7]">
                <span className="text-[11px] font-normal">P</span>
                <svg width="12" height="12" viewBox="0 0 16 16" fill="currentColor">
                  <path d="M6 3.5 10.5 8 6 12.5" />
                </svg>
              </div>
            </button>

            {showPlaylistSubmenu && (
              <div
                className={`absolute top-0 ${
                  openFlyoutOnLeft ? 'right-full mr-1' : 'left-full ml-1'
                } w-[225px] bg-[#282828] rounded-[6px] shadow-[0_16px_28px_rgba(0,0,0,0.65)] border border-white/[0.08] p-1 max-h-64 overflow-y-auto z-50 animate-in fade-in duration-100`}
              >
                {userPlaylistsForAdd.length > 0 ? (
                  userPlaylistsForAdd.map((pl) => (
                    <button
                      key={pl.id}
                      onClick={() => handleAddTrackToSpecificPlaylist(pl.id)}
                      className="w-full px-3 py-2 rounded-[2px] hover:bg-white/[0.09] text-left text-[13px] text-white/90 hover:text-white truncate flex items-center gap-2.5 cursor-pointer"
                    >
                      <span className="text-[#b3b3b3] text-sm">+</span>
                      <span className="truncate">{pl.name}</span>
                    </button>
                  ))
                ) : (
                  <p className="text-xs text-[#a7a7a7] px-3 py-2">No hay listas creadas</p>
                )}
              </div>
            )}
          </div>

          {/* 2. Añadir a / Quitar de Canciones que te gustan */}
          <button
            onClick={() => {
              if (contextMenu.trackId) {
                const targetObj = targetTrack || undefined;
                toggleLike(contextMenu.trackId, targetObj);
                if (contextMenu.playlistId === 'liked-songs' || isLikedPlaylist) {
                  useSpotifyDataStore.getState().removeTrackFromPlaylist('liked-songs', contextMenu.trackId, targetObj);
                }
              }
              closeContextMenu();
            }}
            className={menuRowClass}
          >
            <div className="flex items-center gap-3 min-w-0">
              {isLiked ? (
                <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" className="text-[#1ed760] shrink-0">
                  <path d="M0 8a8 8 0 1 1 16 0A8 8 0 0 1 0 8m11.748-1.97a.75.75 0 0 0-1.06-1.06l-4.47 4.47-1.405-1.406a.75.75 0 1 0-1.061 1.06l2.466 2.467 5.53-5.53z" />
                </svg>
              ) : (
                <span className="w-4 h-4 rounded-[2px] bg-gradient-to-br from-[#450af5] to-[#c4efd9] flex items-center justify-center shrink-0">
                  <svg width="9" height="9" viewBox="0 0 16 16" fill="white">
                    <path d="M15.724 4.22A4.313 4.313 0 0 0 12.192.814a4.269 4.269 0 0 0-3.622 1.13.837.837 0 0 1-1.14 0 4.272 4.272 0 0 0-6.21 5.855l5.916 7.05a1.128 1.128 0 0 0 1.727 0l5.916-7.05a4.228 4.228 0 0 0 .945-3.577z" />
                  </svg>
                </span>
              )}
              <span className="truncate whitespace-nowrap">
                {isLiked ? 'Quitar de Canciones que te gustan' : 'Añadir a Canciones que te gustan'}
              </span>
            </div>
            <span className="text-[11px] font-normal text-[#a7a7a7] shrink-0">L</span>
          </button>

          {/* 3. Añadir a la cola */}
          <button
            onClick={() => {
              if (targetTrack) {
                usePlayerStore.getState().addToQueue(targetTrack);
                showGlobalToast('Añadida a la cola');
              } else if (contextMenu.trackId) {
                const tr = usePlayerStore.getState().queue.find((t) => t.id === contextMenu.trackId);
                if (tr) {
                  usePlayerStore.getState().addToQueue(tr);
                  showGlobalToast('Añadida a la cola');
                }
              }
              closeContextMenu();
            }}
            className={menuRowClass}
          >
            <div className="flex items-center gap-3 min-w-0">
              <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" className="text-[#b3b3b3] shrink-0">
                <path d="M16 15H2v-1.5h14zm0-4.5H2V9h14zm-8.034-6A5.5 5.5 0 0 1 7.187 6H13.5a2.5 2.5 0 0 0 0-5H7.966c.159.474.255.978.278 1.5H13.5a1 1 0 1 1 0 2zM2 2V0h1.5v2h2v1.5h-2v2H2v-2H0V2z" />
              </svg>
              <span className="truncate whitespace-nowrap">Añadir a la cola</span>
            </div>
            <span className="text-[11px] font-normal text-[#a7a7a7] shrink-0">Q</span>
          </button>

          {/* 4. Excluir de tu perfil de gustos */}
          <button
            onClick={() => {
              if (trackTasteTargetId) {
                const now = toggleExcludedFromTaste(trackTasteTargetId);
                showGlobalToast(now ? 'Excluida de tu perfil de gustos' : 'Incluida en tu perfil de gustos');
              }
              closeContextMenu();
            }}
            className={menuRowClass}
          >
            <div className="flex items-center gap-3 min-w-0">
              <span className="w-4 h-4 shrink-0" />
              <span className="truncate whitespace-nowrap">
                {isTrackTasteExcluded ? 'Incluir en tu perfil de gustos' : 'Excluir de tu perfil de gustos'}
              </span>
            </div>
          </button>

          {/* Eliminar de esta lista (Solo si es lista editable del usuario) */}
          {isCurrentPlaylistCustom && (
            <button
              onClick={handleRemoveTrackFromCurrentPlaylist}
              className="w-full px-3 py-2 rounded-[2px] hover:bg-white/[0.09] transition-colors text-left flex items-center gap-3 text-[13px] font-semibold text-[#ff5c5c] cursor-pointer"
            >
              <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" className="shrink-0">
                <path fillRule="evenodd" clipRule="evenodd" d="M8 1.5a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13zM0 8a8 8 0 1 1 16 0A8 8 0 0 1 0 8zm10.854-2.854a.5.5 0 0 0-.708-.708L8 6.586 5.854 4.438a.5.5 0 1 0-.708.708L7.293 7.293l-2.147 2.147a.5.5 0 0 0 .708.708L8 8.001l2.146 2.147a.5.5 0 0 0 .708-.708L8.707 7.293l2.147-2.147z" />
              </svg>
              <span className="truncate whitespace-nowrap">Eliminar de esta lista</span>
            </button>
          )}

          <div className="h-px bg-white/10 my-1 mx-1.5" />

          {/* 5. Ir a radio de la canción */}
          <button onClick={handleOpenTrackRadio} className={menuRowClass}>
            <div className="flex items-center gap-3 min-w-0">
              <span className="w-4 h-4 shrink-0" />
              <span className="truncate whitespace-nowrap">Ir a radio de la canción</span>
            </div>
            <span className="text-[11px] font-normal text-[#a7a7a7] shrink-0">R</span>
          </button>

          {/* 6. Ir al artista */}
          {targetTrack?.artists?.[0] && (
            <button
              onClick={() => {
                const aName = targetTrack.artists[0].name;
                if (onSelectPlaylistById) {
                  onSelectPlaylistById('art-' + aName.toLowerCase().replace(/\s+/g, '-'), aName);
                } else {
                  setActiveMainTab('search');
                }
                closeContextMenu();
              }}
              className={menuRowClass}
            >
              <div className="flex items-center gap-3 min-w-0">
                <span className="w-4 h-4 shrink-0" />
                <span className="truncate whitespace-nowrap">Ir al artista</span>
              </div>
              <span className="text-[11px] font-normal text-[#a7a7a7] shrink-0">Alt A</span>
            </button>
          )}

          {/* 7. Ir al álbum */}
          {targetTrack && (
            <button
              onClick={() => {
                const albName = targetTrack.album?.name || targetTrack.name;
                const rawAlbId = targetTrack.album?.id || (targetTrack as any).playlistId || `alb-name-${encodeURIComponent(albName)}`;
                const albId = rawAlbId.startsWith('alb-') || rawAlbId.startsWith('album-') ? rawAlbId : `alb-${rawAlbId}`;
                const cover = targetTrack.album?.images?.[0]?.url;
                onSelectPlaylistById?.(albId, albName);
                void cover;
                closeContextMenu();
              }}
              className={menuRowClass}
            >
              <div className="flex items-center gap-3 min-w-0">
                <span className="w-4 h-4 shrink-0" />
                <span className="truncate whitespace-nowrap">Ir al álbum</span>
              </div>
              <span className="text-[11px] font-normal text-[#a7a7a7] shrink-0">A</span>
            </button>
          )}

          {/* 8. Ver créditos */}
          {targetTrack && (
            <button
              onClick={() => {
                setCreditsTrack(targetTrack);
                closeContextMenu();
              }}
              className={menuRowClass}
            >
              <div className="flex items-center gap-3 min-w-0">
                <span className="w-4 h-4 shrink-0" />
                <span className="truncate whitespace-nowrap">Ver créditos</span>
              </div>
            </button>
          )}

          {/* 9. Ocultar / Mostrar Canvas */}
          <button
            onClick={() => {
              const nextHidden = !isCanvasHidden;
              setIsCanvasHidden(nextHidden);
              try {
                window.localStorage.setItem('spotifree_hide_canvas', String(nextHidden));
              } catch {}
              window.dispatchEvent(new CustomEvent('spotifree:canvas-visibility-changed', { detail: { hidden: nextHidden } }));
              showGlobalToast(nextHidden ? 'Canvas oculto' : 'Canvas visible');
              closeContextMenu();
            }}
            className={menuRowClass}
          >
            <div className="flex items-center gap-3 min-w-0">
              <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" className="text-[#b3b3b3] shrink-0">
                <path d="M2.5 2A1.5 1.5 0 0 0 1 3.5v9A1.5 1.5 0 0 0 2.5 14h11a1.5 1.5 0 0 0 1.5-1.5v-9A1.5 1.5 0 0 0 13.5 2zm0 1.5h11v9h-11zm4 2.25v4.5L10.75 8z" />
              </svg>
              <span className="truncate whitespace-nowrap">{isCanvasHidden ? 'Mostrar Canvas' : 'Ocultar Canvas'}</span>
            </div>
          </button>

          <div className="h-px bg-white/10 my-1 mx-1.5" />

          {/* 10. Compartir (con submenú de copiar enlace + stories) */}
          <div
            className="relative"
            onMouseEnter={() => {
              setShowShareSubmenu(true);
              setShowPlaylistSubmenu(false);
            }}
            onMouseLeave={() => setShowShareSubmenu(false)}
          >
            <button onClick={() => setShowShareSubmenu((v) => !v)} className={menuRowClass}>
              <div className="flex items-center gap-3 min-w-0">
                <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" className="text-[#b3b3b3] shrink-0">
                  <path d="M1 5.75A.75.75 0 0 1 1.75 5H4v1.5H2.5v8h11v-8H12V5h2.25a.75.75 0 0 1 .75.75v9.5a.75.75 0 0 1-.75.75H1.75a.75.75 0 0 1-.75-.75z" />
                  <path d="M8 9.576a.75.75 0 0 0 .75-.75V2.903l1.454 1.454a.75.75 0 0 0 1.06-1.06L8 .03 4.735 3.296a.75.75 0 0 0 1.06 1.061L7.25 2.903v5.923c0 .414.336.75.75.75" />
                </svg>
                <span className="truncate whitespace-nowrap">Compartir</span>
              </div>
              <div className="flex items-center gap-2 shrink-0 text-[#a7a7a7]">
                <span className="text-[11px] font-normal">S</span>
                <svg width="12" height="12" viewBox="0 0 16 16" fill="currentColor">
                  <path d="M6 3.5 10.5 8 6 12.5" />
                </svg>
              </div>
            </button>

            {showShareSubmenu && (
              <div
                className={`absolute top-0 ${
                  openFlyoutOnLeft ? 'right-full mr-1' : 'left-full ml-1'
                } w-[220px] bg-[#282828] rounded-[6px] shadow-[0_16px_28px_rgba(0,0,0,0.65)] border border-white/[0.08] p-1 z-50 animate-in fade-in duration-100`}
              >
                <button
                  onClick={copyTrackLink}
                  className="w-full px-3 py-2 rounded-[2px] hover:bg-white/[0.09] text-left text-[13px] text-white/95 hover:text-white flex items-center gap-2.5 cursor-pointer"
                >
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="text-[#b3b3b3] shrink-0">
                    <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
                    <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
                  </svg>
                  <span className="whitespace-nowrap">Copiar enlace de la canción</span>
                </button>
                {((targetTrack as any)?.playlistId || effectivePlaylistId) && (
                  <button
                    onClick={async () => {
                      const plId = (targetTrack as any)?.playlistId || effectivePlaylistId;
                      closeContextMenu();
                      if (!plId) return;
                      const { createPlaylistShareLink } = await import('../../services/sharedPlaylists');
                      const link = await createPlaylistShareLink(plId).catch(() => buildPlaylistShareUrl(plId));
                      try {
                        await navigator.clipboard.writeText(link);
                        showGlobalToast('Enlace de la playlist copiado');
                      } catch {
                        showGlobalToast(link);
                      }
                    }}
                    className="w-full px-3 py-2 rounded-[2px] hover:bg-white/[0.09] text-left text-[13px] text-white/95 hover:text-white flex items-center gap-2.5 cursor-pointer"
                  >
                    <svg width="15" height="15" viewBox="0 0 16 16" fill="currentColor" className="text-[#b3b3b3] shrink-0">
                      <path d="M1 5.75A.75.75 0 0 1 1.75 5H4v1.5H2.5v8h11v-8H12V5h2.25a.75.75 0 0 1 .75.75v9.5a.75.75 0 0 1-.75.75H1.75a.75.75 0 0 1-.75-.75z" />
                      <path d="M8 9.576a.75.75 0 0 0 .75-.75V2.903l1.454 1.454a.75.75 0 0 0 1.06-1.06L8 .03 4.735 3.296a.75.75 0 0 0 1.06 1.061L7.25 2.903v5.923c0 .414.336.75.75.75" />
                    </svg>
                    <span className="whitespace-nowrap">Copiar enlace de la playlist</span>
                  </button>
                )}
                {targetTrack && (
                  <button
                    onClick={() => {
                      openStoryCard(targetTrack);
                      closeContextMenu();
                    }}
                    className="w-full px-3 py-2 rounded-[2px] hover:bg-white/[0.09] text-left text-[13px] text-white/95 hover:text-white flex items-center gap-2.5 cursor-pointer"
                  >
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="text-[#b3b3b3] shrink-0">
                      <rect x="6" y="2" width="12" height="20" rx="3" />
                      <path d="M9.5 15h5M9.5 18h3" />
                      <rect x="9" y="5.5" width="6" height="6" rx="1" />
                    </svg>
                    <span className="whitespace-nowrap">Compartir en stories</span>
                  </button>
                )}
              </div>
            )}
          </div>

          <div className="h-px bg-white/10 my-1 mx-1.5" />

          {/* Spotifree extra utilities (Descargar + Fuente de audio + Labs/Dislike) */}
          {targetTrack && (
            <button
              onClick={async () => {
                if (isTrackOffline) {
                  await removeTrackDownload(targetTrack);
                  setIsTrackOffline(false);
                } else {
                  setIsDownloadingTrack(true);
                  const ok = await downloadTrackEverywhere(targetTrack);
                  setIsDownloadingTrack(false);
                  if (ok) setIsTrackOffline(true);
                }
                closeContextMenu();
              }}
              className={menuRowClass}
            >
              <div className="flex items-center gap-3 min-w-0">
                <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" className={isTrackOffline ? 'text-[#1ed760] shrink-0' : 'text-[#b3b3b3] shrink-0'}>
                  {isTrackOffline ? (
                    <path d="M0 8a8 8 0 1 1 16 0A8 8 0 0 1 0 8m11.748-1.97a.75.75 0 0 0-1.06-1.06l-4.47 4.47-1.405-1.406a.75.75 0 1 0-1.061 1.06l2.466 2.467 5.53-5.53z" />
                  ) : (
                    <path d="M8 1.5a.75.75 0 0 1 .75.75v7.19l2.72-2.72a.75.75 0 1 1 1.06 1.06l-4 4a.75.75 0 0 1-1.06 0l-4-4a.75.75 0 1 1 1.06-1.06l2.72 2.72V2.25A.75.75 0 0 1 8 1.5M2 13a1 1 0 0 1 1-1h10a1 1 0 1 1 0 2H3a1 1 0 0 1-1-1" />
                  )}
                </svg>
                <span className="truncate whitespace-nowrap">
                  {isTrackOffline ? 'Eliminar descarga' : isDownloadingTrack ? 'Descargando...' : 'Descargar'}
                </span>
              </div>
            </button>
          )}

          {targetTrack && isTrackOffline && (
            <button
              onClick={() => {
                window.dispatchEvent(new CustomEvent('spotifree:open-move-folder', { detail: { track: targetTrack } }));
                closeContextMenu();
              }}
              className={menuRowClass}
            >
              <div className="flex items-center gap-3 min-w-0">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" className="text-[#b3b3b3] shrink-0">
                  <path d="M10 4H4c-1.1 0-1.99.9-1.99 2L2 18c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V8c0-1.1-.9-2-2-2h-8l-2-2z" />
                </svg>
                <span className="truncate whitespace-nowrap">Mover a subcarpeta</span>
              </div>
            </button>
          )}

          {targetTrack && (
            <button
              onClick={() => {
                openAudioSourceSheet(targetTrack);
                closeContextMenu();
              }}
              className={menuRowClass}
            >
              <div className="flex items-center gap-3 min-w-0">
                <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" className="text-[#b3b3b3] shrink-0">
                  <path d="M3.5 2.5a.75.75 0 0 1 .75.75v9.5a.75.75 0 0 1-1.5 0v-9.5a.75.75 0 0 1 .75-.75m3 2a.75.75 0 0 1 .75.75v5.5a.75.75 0 0 1-1.5 0v-5.5a.75.75 0 0 1 .75-.75m3-3a.75.75 0 0 1 .75.75v11.5a.75.75 0 0 1-1.5 0V2.25a.75.75 0 0 1 .75-.75m3 4a.75.75 0 0 1 .75.75v3.5a.75.75 0 0 1-1.5 0v-3.5a.75.75 0 0 1 .75-.75" />
                </svg>
                <span className="truncate whitespace-nowrap">Cambiar fuente de audio</span>
              </div>
            </button>
          )}

          {labsEnabled && speedControlEnabled && (
            <button
              onClick={() => {
                openSpeedControlSheet();
                closeContextMenu();
              }}
              className={menuRowClass}
            >
              <div className="flex items-center gap-3 min-w-0">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="text-[#b3b3b3] shrink-0">
                  <circle cx="12" cy="12" r="10" />
                  <polyline points="12 6 12 12 16 14" />
                </svg>
                <span className="truncate whitespace-nowrap">Velocidad de reproducción</span>
              </div>
              <span className="text-[11px] font-medium text-[#b3b3b3] bg-white/10 px-2 py-0.5 rounded-full shrink-0">
                {playbackSpeed === 1 ? '1x' : `${playbackSpeed.toFixed(2)}x`}
              </span>
            </button>
          )}

          {(tasteRatingEnabled || isTasteRatingActive()) && targetTrack && (() => {
            const isTargetDisliked = Boolean(isNotInterested(targetTrack) || isTrackDisliked(targetTrack));
            return (
              <button
                onClick={() => {
                  if (isTargetDisliked) {
                    undoNotInterested(targetTrack);
                    useLabsStore.getState().clearTrackDislike(targetTrack);
                    showGlobalToast('Podremos volver a ponértela');
                  } else {
                    if (usePlayerStore.getState().currentTrack?.id === targetTrack.id) {
                      usePlayerStore.getState().dislikeCurrentTrack();
                    } else {
                      markNotInterested(targetTrack);
                      useLabsStore.getState().markTasteDislike(targetTrack);
                      (usePlayerStore.getState() as any).removeTrackFromPlaylistQueue?.(targetTrack);
                    }
                    showGlobalToast('No volveremos a ponerte esta canción');
                  }
                  closeContextMenu();
                }}
                className="w-full px-3 py-2 rounded-[2px] hover:bg-white/[0.09] transition-colors text-left flex items-center gap-3 text-[13px] font-medium text-white/95 hover:text-[#ff5c5c] cursor-pointer"
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill={isTargetDisliked ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={isTargetDisliked ? 'shrink-0 text-[#ff5c5c]' : 'shrink-0 text-[#b3b3b3]'}>
                  <path d="M10 15v4a3 3 0 0 0 3 3l4-9V2H5.72a2 2 0 0 0-2 1.7l-1.38 9a2 2 0 0 0 2 2.3zm7-13h3a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2h-3" />
                </svg>
                <span className="truncate whitespace-nowrap">
                  {isTargetDisliked ? 'Ya no te disgusta' : 'No me gusta esta canción'}
                </span>
              </button>
            );
          })()}
        </div>
      )}
    </div>
    )}

    {/* Credits Modal */}
    {creditsTrack && (
      <div
        className="fixed inset-0 z-[200] flex items-center justify-center p-6 bg-black/70 font-['SpotifyMixUI'] animate-in fade-in duration-150"
        onClick={() => setCreditsTrack(null)}
      >
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Créditos"
          onClick={(e) => e.stopPropagation()}
          className="w-full max-w-[420px] rounded-xl bg-[#282828] p-6 text-white shadow-[0_16px_48px_rgba(0,0,0,0.65)] border border-white/10"
        >
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-[20px] font-bold font-['SpotifyMixUITitle']">Créditos</h2>
            <button
              onClick={() => setCreditsTrack(null)}
              className="w-8 h-8 rounded-full flex items-center justify-center text-[#b3b3b3] hover:text-white hover:bg-white/10 cursor-pointer"
              aria-label="Cerrar"
            >
              <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor">
                <path d="M2.47 2.47a.75.75 0 0 1 1.06 0L8 6.94l4.47-4.47a.75.75 0 1 1 1.06 1.06L9.06 8l4.47 4.47a.75.75 0 1 1-1.06 1.06L8 9.06l-4.47 4.47a.75.75 0 0 1-1.06-1.06L6.94 8 2.47 3.53a.75.75 0 0 1 0-1.06" />
              </svg>
            </button>
          </div>
          <div className="space-y-3 text-sm">
            <div>
              <p className="text-[11px] uppercase tracking-wider text-[#a7a7a7] font-semibold">Canción</p>
              <p className="text-white font-bold mt-0.5">{creditsTrack.name}</p>
            </div>
            <div>
              <p className="text-[11px] uppercase tracking-wider text-[#a7a7a7] font-semibold">Interpretada por</p>
              <p className="text-white mt-0.5">
                {Array.isArray(creditsTrack.artists) && creditsTrack.artists.length > 0
                  ? creditsTrack.artists.map((a: any) => a.name).join(', ')
                  : 'Desconocido'}
              </p>
            </div>
            {creditsTrack.album?.name && (
              <div>
                <p className="text-[11px] uppercase tracking-wider text-[#a7a7a7] font-semibold">Álbum</p>
                <p className="text-white mt-0.5">{creditsTrack.album.name}</p>
              </div>
            )}
            {typeof creditsTrack.duration_ms === 'number' && creditsTrack.duration_ms > 0 && (
              <div>
                <p className="text-[11px] uppercase tracking-wider text-[#a7a7a7] font-semibold">Duración</p>
                <p className="text-[#b3b3b3] mt-0.5">
                  {Math.floor(creditsTrack.duration_ms / 60000)}:{String(Math.floor((creditsTrack.duration_ms % 60000) / 1000)).padStart(2, '0')}
                </p>
              </div>
            )}
          </div>
          <div className="mt-6 flex justify-end">
            <button
              onClick={() => setCreditsTrack(null)}
              className="px-5 py-2 rounded-full bg-white text-black text-sm font-bold hover:scale-104 active:scale-95 transition-transform cursor-pointer"
            >
              Cerrar
            </button>
          </div>
        </div>
      </div>
    )}
    </>
  );
};
