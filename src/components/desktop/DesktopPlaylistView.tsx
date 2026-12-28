import { playlistRadio } from '../../services/youtubeRadio';
import { loadPlaylistTracks } from '../../services/loadPlaylistTracks';
import { mashupsEnabled, subscribeMashups } from '../../utils/mashupSettings';
import { PlaylistFusion } from '../PlaylistFusion';
import React, { useState, useEffect, useRef, useMemo } from 'react';
import type { Playlist, Track } from '../../types/spotify';
import {
  PlayNativeIcon,
  PauseNativeIcon,
  ShuffleNativeIcon,
  SmartShuffleNativeIcon,
  VerifiedArtistNativeIcon,
  CheckCircleNativeIcon,
  PlusCircleNativeIcon,
  DownloadActiveCircleNativeIcon,
  DownloadCircleNativeIcon,
  AutomixNativeIcon,
  SpotifyBadgeIcon,
} from '../icons/SpotifyNativeIcons';
import { ClockIcon } from '../icons/SpotifyIcons';
import { usePlayerStore, matchTrackId, isSmartOrInjectedTrack } from '../../store/usePlayerStore';
import { useShallow } from 'zustand/react/shallow';
import { useUIStore } from '../../store/useUIStore';
import { showGlobalToast } from '../../utils/globalToast';
import { isFollowingArtist, toggleFollowArtist } from '../../utils/artistFollow';
import { useSpotifyDataStore } from '../../store/useSpotifyDataStore';
import { useLabsStore, isTrackIgnoredOrDisliked } from '../../services/labsService';
import { undoNotInterested } from '../../utils/notInterested';
import { useSpotifreeMixes, refreshSpotifreeMixes } from '../../services/spotifreeMixes';
import { formatDuration, stripHtml, sanitizePlaylistDescription, formatAddedAt, parseAddedAtTimestamp, backfillAddedAtFromRemote } from '../../utils/formatters';
import { resolveVibrantColor, extractDominantColorFromImage } from '../../utils/spotifyColor';
import { getSavedCustomTracks, saveCustomTrackToStorage, saveCustomLikedSong, removeCustomLikedSong, getCustomLikedSongs, getRemovedTrackIdsForPlaylist, getSharedPlaylistById, saveSharedPlaylist } from '../../utils/userStorage';
import { importExternalPlaylist } from '../../utils/playlistImporter';
import { audioEngine } from '../../services/audioEngine';
import { pickPlaylistStartTrack } from '../../utils/shuffleOrder';
import { setHoveredShortcutTrack } from '../../utils/desktopShortcuts';
import {
  isPlaylistDownloaded,
  downloadPlaylist,
  deleteDownloadedPlaylist,
  getAllDownloadedTrackIds,
  onDownloadsChanged,
} from '../../utils/offlineStorage';
import { downloadTrackEverywhere, removeTrackDownload } from '../../utils/downloadTrack';
import { preloadCatalog, restoreDJAnalyses, bpmLabel, cleanTrackId, fetchAudioFeaturesBatch, resolveClientSideRealFeature, TRACK_ANALYSIS_EVENT, type AudioFeature } from '../../utils/audioFeatures';
import { djTransitionService } from '../../services/djTransitionService';
import { getDJSessionSeed, alternateDJPair, orderMeasuredDJTracks, registerDJPlaylist, buildDJSetOrder, getSessionFlavour, mixStyleName, mixStyleOf, SET_STRATEGY_LABELS, startNewDJSession } from '../../services/djMixPlanner';
import { prepareDJAnalyses } from '../../services/trackAnalysisService';
import { TransitionEditorModal } from '../modals/TransitionEditorModal';
import { AIDJView } from '../dj/AIDJView';
import { isAIDJPlaylist } from '../../utils/djIdentifiers';
import { PlaylistClipsMiniPlayer } from '../playlist/PlaylistClipsMiniPlayer';
import { filterMusicTracksOnly } from '../../utils/trackFilter';
import {
  isSpotifreeGeneratedPlaylist,
  isSpotifreeRadioPlaylistId,
  isCustomLocalPlaylist,
  isRemoteSyncableSpotifyPlaylist,
  buildPreservedSyncPlaylist,
} from '../../utils/syntheticPlaylist';

function getArtistMonthlyListeners(name: string): string {
  const n = name.toLowerCase();
  if (n.includes('romeo santos')) return '24.819.340 oyentes mensuales';
  if (n.includes('prince royce')) return '18.940.110 oyentes mensuales';
  if (n.includes('trueno')) return '16.540.890 oyentes mensuales';
  if (n.includes('bad bunny')) return '68.420.912 oyentes mensuales';
  if (n.includes('ozuna')) return '32.140.780 oyentes mensuales';
  if (n.includes('feid')) return '41.290.450 oyentes mensuales';
  if (n.includes('quevedo')) return '22.380.120 oyentes mensuales';
  if (n.includes('rosalía') || n.includes('rosalia')) return '28.450.600 oyentes mensuales';
  if (n.includes('myke towers')) return '35.620.300 oyentes mensuales';
  let hash = 0;
  for (let i = 0; i < name.length; i++) hash = (hash * 31 + name.charCodeAt(i)) % 80000000;
  const count = Math.max(1200000, hash + 3500000);
  return `${count.toLocaleString('es-ES')} oyentes mensuales`;
}


import { handleImageError } from '../../utils/imageFallback';
import { parseTrackArtists } from '../../utils/trackArtists';
import { getTrackCoverUrl, resolveTrackCoversBatch, TRACK_COVER_CACHE, TrackArtwork } from '../../utils/trackCovers';
import { fetchArtistTopTracks, resolveArtistName } from '../../services/artistService';
import { fetchAlbumTracks } from '../../services/albumService';
import { getArtistPicture, ARTIST_IMAGE_CACHE } from '../../utils/artistImage';
import {
  DesktopArtistDiscographySection,
  DesktopArtistPlaylistsSection,
  DesktopArtistAboutCard,
  type ArtistReleaseItem,
  type ArtistPlaylistItem,
} from '../common/ArtistDiscoverySections';
import { mergeUnofficialArtistDiscography } from '../../utils/artistDiscography';
import { toHDImage } from '../../utils/formatters';
import { EMPTY_PLAYLIST_COVER, getAutoPlaylistCover, useAutoCovers } from '../../utils/playlistCover';
import { deduplicateTracks } from '../../utils/trackDeduplication';
import { PLAYLIST_SORTS, loadPlaylistSort, savePlaylistSort, sortPlaylistTracks, type PlaylistSortKey } from '../mobile/PlaylistTools';
import { AddedByAvatar, SharedMembersRow, useSharedCode, useSharedMembers } from '../common/SharedPlaylistBits';
import { CollaborativePlaylistControl } from '../common/CollaborativePlaylistControl';
import { ExplicitBadge, isExplicitTrack } from '../common/ExplicitBadge';
import { ArtistTourSection } from '../common/ArtistTourSection';

/** A column title of the song table: click to sort by it (again to reverse) */
const SortHeader: React.FC<{ label: React.ReactNode; title?: string; active: boolean; desc: boolean; onClick: () => void }> = ({ label, title, active, desc, onClick }) => (
  <button
    type="button"
    onClick={onClick}
    title={title || (typeof label === 'string' ? `Ordenar por ${label.toLowerCase()}` : undefined)}
    className={`flex items-center gap-1.5 min-w-0 text-left uppercase tracking-wider cursor-pointer hover:text-white transition-colors ${active ? 'text-white' : ''}`}
  >
    <span className="truncate">{label}</span>
    {active && (
      <svg width="12" height="12" viewBox="0 0 16 16" fill="#1ed760" className="shrink-0" style={{ transform: desc ? 'rotate(180deg)' : undefined }}>
        <path d="M.47 11.03a.75.75 0 0 0 1.06 0L8 4.56l6.47 6.47a.75.75 0 1 0 1.06-1.06L8 2.44.47 9.97a.75.75 0 0 0 0 1.06" />
      </svg>
    )}
  </button>
);

import { fetchPlaylistRecommendations } from '../../services/spotifyApi';

import { resolvePlaylistBanner } from '../../utils/playlistBanner';

interface DesktopPlaylistViewProps {
  playlist: Playlist;
  onSelectPlaylistById?: (id: string, customName?: string, customImage?: string) => void;
}

const PlaylistClipsThumbButton: React.FC<{
  tracks: Track[];
  fallbackCover?: string;
  isClipsModalOpen?: boolean;
  onOpen: () => void;
}> = React.memo(({ tracks, fallbackCover, isClipsModalOpen, onOpen }) => {
  const [index, setIndex] = useState(0);

  useEffect(() => {
    if (!tracks || tracks.length <= 1 || isClipsModalOpen) return;
    const interval = setInterval(() => {
      setIndex((prev) => (prev + 1) % tracks.length);
    }, 4000);
    return () => clearInterval(interval);
  }, [tracks, isClipsModalOpen]);

  const current = tracks[index] || tracks[0];
  const cover =
    current?.album?.images?.[0]?.url ||
    (current as any)?.image ||
    fallbackCover;

  return (
    <button
      type="button"
      onClick={onOpen}
      className="group/thumb relative w-11 h-11 rounded-lg overflow-hidden shadow-lg bg-[#282828] shrink-0 border border-white/10 hover:border-white/30 transition-all hover:scale-105 active:scale-95 cursor-pointer"
      title="Ver clips y avances de la playlist"
    >
      <img
        key={current?.id || index}
        src={cover}
        alt=""
        onError={handleImageError}
        className="w-full h-full object-cover transition-all duration-700 group-hover/thumb:scale-110"
      />
      <div className="absolute inset-0 bg-black/40 opacity-0 group-hover/thumb:opacity-100 flex items-center justify-center transition-opacity">
        <PlayNativeIcon size={14} className="text-white ml-0.5 drop-shadow" />
      </div>
    </button>
  );
});

export const DesktopPlaylistView: React.FC<DesktopPlaylistViewProps> = ({ playlist, onSelectPlaylistById }) => {
  const {
    currentTrack,
    isPlaying,
    likedTrackIds,
    playTrack,
    togglePlay,
    toggleLike,
    shuffleMode,
    toggleShuffle,
  } = usePlayerStore(
    useShallow((s) => ({ currentTrack: s.currentTrack, isPlaying: s.isPlaying, likedTrackIds: s.likedTrackIds, playTrack: s.playTrack, togglePlay: s.togglePlay, toggleLike: s.toggleLike, shuffleMode: s.shuffleMode, toggleShuffle: s.toggleShuffle }))
  );

  const { openContextMenu, openEditPlaylistModal, openAddToPlaylistModal, setActiveMainTab } = useUIStore();
  const { user, playlists: allUserPlaylists } = useSpotifyDataStore();
  const { tasteRatingEnabled, dislikedTasteKeys } = useLabsStore();
  const [, setDislikeVersion] = useState(0);
  useEffect(() => {
    const bump = () => setDislikeVersion((v) => v + 1);
    window.addEventListener('spotifree:not-interested', bump);
    window.addEventListener('spotifree:not-interested-cleared', bump);
    return () => {
      window.removeEventListener('spotifree:not-interested', bump);
      window.removeEventListener('spotifree:not-interested-cleared', bump);
    };
  }, []);
  void tasteRatingEnabled;
  void dislikedTasteKeys;
  useAutoCovers((s) => s.version); // repaint when the songs' collage is ready
  const [isDownloaded, setIsDownloaded] = useState<boolean>(() => isPlaylistDownloaded(playlist.id));
  const [isDownloading, setIsDownloading] = useState(false);
  const [downloadProgress, setDownloadProgress] = useState({ current: 0, total: 0 });
  const [downloadedTrackIds, setDownloadedTrackIds] = useState<Set<string>>(new Set());
  const [downloadingTrackIds, setDownloadingTrackIds] = useState<Set<string>>(new Set());


  const [isRefreshingTracks, setIsRefreshingTracks] = useState(false);
  const [reimportUrl, setReimportUrl] = useState('');
  const [isReimporting, setIsReimporting] = useState(false);

  const handleReimportFromUrl = async () => {
    const cleanUrl = reimportUrl.trim();
    if (!cleanUrl || isReimporting) return;
    setIsReimporting(true);
    try {
      const res = await importExternalPlaylist(cleanUrl, user || undefined);
      const recovered: Track[] = res.playlist?.tracks?.items || [];
      if (res.success && res.playlist && recovered.length > 0) {
        const plId = dynamicPlaylist.id || playlist.id;
        const cleanPl = plId.replace(/^spotify:(playlist|album):/i, '').split('?')[0].trim();
        const updatedPl: Playlist = {
          ...dynamicPlaylist,
          sourceUrl: cleanUrl,
          ...((res.playlist as any).scPlaylistId ? { scPlaylistId: (res.playlist as any).scPlaylistId } : {}),
          is_custom: true,
          tracks: { total: recovered.length, items: recovered },
        } as any;
        setDynamicTracks(recovered);
        setDynamicPlaylist(updatedPl);
        useSpotifyDataStore.getState().cachePlaylistDetails(updatedPl);
        useSpotifyDataStore.getState().updatePlaylist(plId, {
          tracks: { total: recovered.length, items: recovered },
          ...((updatedPl as any).sourceUrl ? { sourceUrl: (updatedPl as any).sourceUrl } : {}),
        } as any);
        try {
          window.localStorage.setItem(`spotifree_playlist_tracks_${cleanPl}`, JSON.stringify(recovered));
        } catch {}
        saveSharedPlaylist({
          id: plId,
          name: updatedPl.name,
          description: stripHtml(updatedPl.description),
          coverUrl: updatedPl.images?.[0]?.url,
          ownerId: user?.id || 'me',
          ownerName: user?.display_name || 'Tú',
          tracks: recovered,
          isCollaborative: true,
          updatedAt: Date.now(),
        });
        setReimportUrl('');
        showGlobalToast(`Se cargaron ${recovered.length} canciones`);
      } else {
        showGlobalToast(res.error || 'No se pudieron recuperar las canciones de ese enlace.');
      }
    } catch {
      showGlobalToast('Error al leer el enlace de la playlist.');
    } finally {
      setIsReimporting(false);
    }
  };

  const handleSyncPlaylistSongs = async () => {
    if (isRefreshingTracks) return;
    const plId = dynamicPlaylist.id || playlist.id;
    const cleanPl = plId.replace(/^spotify:(playlist|album):/i, '').split('?')[0].trim();
    const isImportedSpotify = /^imported-sp-/i.test(cleanPl);

    if (!isRemoteSyncableSpotifyPlaylist(plId, dynamicPlaylist)) {
      if (cleanPl.startsWith('sf-')) {
        setIsRefreshingTracks(true);
        try {
          await refreshSpotifreeMixes(true);
          const fresh = useSpotifreeMixes.getState().mixes.find((m) => m.id === cleanPl || m.id === plId);
          if (fresh?.tracks?.items && fresh.tracks.items.length > 0) {
            setDynamicTracks(fresh.tracks.items);
            setDynamicPlaylist((prev) => ({ ...prev, tracks: fresh.tracks }));
            showGlobalToast(`Mix actualizado (${fresh.tracks.items.length} canciones)`);
            return;
          }
        } catch {}
        finally {
          setIsRefreshingTracks(false);
        }
      } else if (isSpotifreeRadioPlaylistId(cleanPl)) {
        setIsRefreshingTracks(true);
        try {
          const recs = await fetchPlaylistRecommendations(plId, dynamicPlaylist.name, dynamicTracks, 20);
          if (recs.length > 0) {
            const seed = dynamicTracks.slice(0, 1);
            const seedIds = new Set(seed.map((t) => t.id));
            const merged = [...seed, ...recs.filter((r) => !seedIds.has(r.id))];
            const updatedRadio = { ...dynamicPlaylist, tracks: { total: merged.length, items: merged } };
            setDynamicTracks(merged);
            setDynamicPlaylist(updatedRadio);
            useSpotifyDataStore.getState().cachePlaylistDetails(updatedRadio);
            showGlobalToast(`Radio actualizada (${merged.length} canciones)`);
            return;
          }
        } catch {}
        finally {
          setIsRefreshingTracks(false);
        }
      }
      showGlobalToast('Lista guardada localmente en Spotifree');
      return;
    }

    setIsRefreshingTracks(true);
    showGlobalToast('Sincronizando canciones...');
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 15000);
    try {
      const isLiked = isLikedInitially;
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

      const res = await fetch(`/api/spotify/playlist/${encodeURIComponent(fetchId)}?refresh=1`, {
        headers,
        signal: controller.signal,
      });
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data?.tracks?.items) && data.tracks.items.length > 0) {
          const preservedData = buildPreservedSyncPlaylist(dynamicPlaylist, data, data.tracks.items, isImportedSpotify);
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
    } finally {
      clearTimeout(timeoutId);
      setIsRefreshingTracks(false);
    }
  };

  const [loading, setLoading] = useState(false);
  const [networkError, setNetworkError] = useState(false);
  const [reloadCounter, setReloadCounter] = useState(0);
  const pendingPlayAllRef = useRef(false);
  const isLikedInitially =
    playlist.id === 'liked-songs' ||
    playlist.id === 'tracks' ||
    playlist.id.includes('collection:tracks') ||
    playlist.id.includes('collection-tracks') ||
    /^(canciones que te gustan|canciones que me gustan|tus me gusta|liked songs|liked tracks|saved songs|saved tracks|favoritas|favorites|my favorites|favorite songs)$/i.test(
      (playlist.name || '').trim()
    );

  const customSaved = getSavedCustomTracks(playlist.id, isLikedInitially, user?.id);
  const storePl = useSpotifyDataStore.getState().playlists.find((p) => p.id === playlist.id);
  const sfMix = useSpotifreeMixes.getState().mixes.find((m) => m.id === playlist.id);
  const cleanInitId = playlist.id.replace(/^spotify:(playlist|album):/, '').split('?')[0];
  let offlineFallbackTracks: Track[] = [];
  if (typeof window !== 'undefined') {
    try {
      const offlineRaw =
        window.localStorage.getItem(`spotifree_offline_meta_${cleanInitId}`) ||
        window.localStorage.getItem(`spotifree_offline_meta_${playlist.id}`);
      if (offlineRaw) {
        const parsed = JSON.parse(offlineRaw);
        if (Array.isArray(parsed?.tracks?.items)) offlineFallbackTracks = parsed.tracks.items;
      }
      if (offlineFallbackTracks.length === 0) {
        const storedRaw = window.localStorage.getItem(`spotifree_playlist_tracks_${cleanInitId}`);
        if (storedRaw) {
          const parsed = JSON.parse(storedRaw);
          if (Array.isArray(parsed)) offlineFallbackTracks = parsed;
        }
      }
    } catch {}
  }
  const sharedInitPl = getSharedPlaylistById(playlist.id) || getSharedPlaylistById(cleanInitId);
  const rawBaseTracks = isLikedInitially
    ? deduplicateTracks([...customSaved, ...(playlist.tracks?.items || []), ...(storePl?.tracks?.items || []), ...(sfMix?.tracks?.items || []), ...offlineFallbackTracks])
    : ((playlist.tracks?.items && playlist.tracks.items.length > 0)
    ? playlist.tracks.items
    : (sfMix?.tracks?.items && sfMix.tracks.items.length > 0)
    ? sfMix.tracks.items
    : (storePl?.tracks?.items && storePl.tracks.items.length > 0)
    ? storePl.tracks.items
    : offlineFallbackTracks.length > 0
    ? offlineFallbackTracks
    : (sharedInitPl?.tracks && sharedInitPl.tracks.length > 0)
    ? sharedInitPl.tracks
    : customSaved);

  const removedTrackIds = getRemovedTrackIdsForPlaylist(playlist.id);
  const baseTracks = rawBaseTracks.filter((t: any) => {
    const cleanT = (t.id || '').replace(/^spotify:track:/i, '').split('?')[0].trim();
    return !removedTrackIds.has(t.id) && !removedTrackIds.has(cleanT);
  });

  const initialTracks = deduplicateTracks(baseTracks).map((t) => {
    if (TRACK_COVER_CACHE.has(t.id)) {
      return {
        ...t,
        album: {
          ...t.album,
          id: t.album?.id || `alb-${t.id}`,
          name: t.album?.name || t.name,
          images: [{ url: TRACK_COVER_CACHE.get(t.id)! }],
        },
      };
    }
    return t;
  });

  const [dynamicTracks, setDynamicTracks] = useState<Track[]>(deduplicateTracks(initialTracks));
  const [dynamicPlaylist, setDynamicPlaylist] = useState<Playlist>(playlist);

  useEffect(() => {
    const onSync = (e: any) => {
      if (!e.detail?.playlistId || e.detail?.playlistId === dynamicPlaylist.id || e.detail?.playlistId === playlist.id) {
        handleSyncPlaylistSongs();
      }
    };
    window.addEventListener('spotifree_sync_playlist_now', onSync);
    return () => window.removeEventListener('spotifree_sync_playlist_now', onSync);
  }, [dynamicPlaylist.id, playlist.id]);
  const [trackCovers, setTrackCovers] = useState<Record<string, string>>(() => {
    const initial: Record<string, string> = {};
    for (const t of initialTracks) {
      if (t.id && TRACK_COVER_CACHE.has(t.id)) {
        initial[t.id] = TRACK_COVER_CACHE.get(t.id)!;
      }
    }
    return initial;
  });

  // Reactive listener for real-time liked songs synchronization
  useEffect(() => {
    if (!isLikedInitially) return;
    const handleLikedUpdate = (e: any) => {
      const rawUpdated = e.detail?.tracks;
      const remSet = getRemovedTrackIdsForPlaylist('liked-songs');
      const isNotRemoved = (t: Track) => {
        const c = (t.id || '').replace(/^spotify:track:/i, '').split('?')[0].trim();
        const sig = t.name && t.artists?.[0]?.name ? `sig:${t.name.toLowerCase().trim()}::${t.artists[0].name.toLowerCase().trim()}` : '';
        return !remSet.has(t.id) && !remSet.has(c) && (!sig || !remSet.has(sig));
      };

      if (rawUpdated && Array.isArray(rawUpdated)) {
        const cleanUpdated = rawUpdated.filter(isNotRemoved);
        setDynamicTracks((prev) => {
          if (cleanUpdated.length >= prev.length) {
            return cleanUpdated;
          }
          return deduplicateTracks([...cleanUpdated, ...prev]).filter(isNotRemoved);
        });
        setDynamicPlaylist((prev) => ({
          ...prev,
          tracks: { total: cleanUpdated.length, items: cleanUpdated },
        }));
      } else {
        const custom = getSavedCustomTracks(playlist.id, true, user?.id).filter(isNotRemoved);
        setDynamicTracks((prev) => deduplicateTracks([...custom, ...prev]).filter(isNotRemoved));
      }
    };
    window.addEventListener('spotifree_liked_songs_updated', handleLikedUpdate);
    return () => window.removeEventListener('spotifree_liked_songs_updated', handleLikedUpdate);
  }, [isLikedInitially, playlist.id, user?.id]);

  // Reactive listener for removed tracks from this playlist
  useEffect(() => {
    const handleTrackRemoved = (e: any) => {
      const { playlistId: targetPlId, trackId: targetTrackId, trackObj } = e.detail || {};
      const cleanCurrent = (dynamicPlaylist.id || '').replace(/^spotify:playlist:/i, '').split('?')[0].trim();
      const cleanTarget = (targetPlId || '').replace(/^spotify:playlist:/i, '').split('?')[0].trim();
      const isLikedTarget =
        cleanTarget === 'liked-songs' ||
        cleanTarget === 'tracks' ||
        cleanTarget.includes('collection:tracks') ||
        cleanTarget === 'user-liked-songs';

      const matchesThisPlaylist =
        cleanCurrent === cleanTarget ||
        dynamicPlaylist.id === targetPlId ||
        (isLikedInitially && isLikedTarget);

      if (matchesThisPlaylist) {
        const cleanTrack = (targetTrackId || '').replace(/^spotify:track:/i, '').split('?')[0].trim();
        const filterFn = (t: Track) => {
          const c = (t.id || '').replace(/^spotify:track:/i, '').split('?')[0].trim();
          const matchId = t.id === targetTrackId || t.id === cleanTrack || c === cleanTrack || t.id === `spotify:track:${cleanTrack}`;
          const matchName = trackObj && t.name?.toLowerCase().trim() === trackObj.name?.toLowerCase().trim() &&
            t.artists?.[0]?.name?.toLowerCase().trim() === trackObj.artists?.[0]?.name?.toLowerCase().trim();
          return !matchId && !matchName;
        };

        setDynamicTracks((prev) => prev.filter(filterFn));
        setDynamicPlaylist((prev) => {
          const nextItems = (prev.tracks?.items || []).filter(filterFn);
          return {
            ...prev,
            tracks: { total: nextItems.length, items: nextItems },
          };
        });
      }
    };
    window.addEventListener('spotifree_track_removed', handleTrackRemoved);
    return () => window.removeEventListener('spotifree_track_removed', handleTrackRemoved);
  }, [dynamicPlaylist.id, isLikedInitially]);

  // Reactive listener for deleted playlists: return to home immediately if this playlist is deleted
  useEffect(() => {
    const handlePlaylistDeleted = (e: any) => {
      const { id: deletedId } = e.detail || {};
      const cleanCurrent = (dynamicPlaylist.id || '').replace(/^spotify:playlist:/i, '').split('?')[0].trim();
      const cleanDeleted = (deletedId || '').replace(/^spotify:playlist:/i, '').split('?')[0].trim();
      if (cleanCurrent === cleanDeleted || dynamicPlaylist.id === deletedId) {
        useUIStore.getState().setActiveMainTab('home');
      }
    };
    window.addEventListener('spotifree_playlist_deleted', handlePlaylistDeleted);
    return () => window.removeEventListener('spotifree_playlist_deleted', handlePlaylistDeleted);
  }, [dynamicPlaylist.id]);

  // Reactive listener for cloud-synced & updated playlists (cross-device & cross-browser real-time updates)
  useEffect(() => {
    const handlePlaylistsSynced = (e: any) => {
      const syncedPlaylists: Playlist[] = e.detail?.playlists || [];
      const cleanCurrent = (dynamicPlaylist.id || '').replace(/^spotify:playlist:/i, '').split('?')[0].trim();
      const updated = syncedPlaylists.find((p) => {
        if (!p) return false;
        const pClean = (p.id || '').replace(/^spotify:playlist:/i, '').split('?')[0].trim();
        return p.id === dynamicPlaylist.id || pClean === cleanCurrent;
      });
      if (updated?.tracks?.items && updated.tracks.items.length > 0) {
        const removedSet = getRemovedTrackIdsForPlaylist(cleanCurrent);
        const isNotRemoved = (t: Track) => {
          const c = (t.id || '').replace(/^spotify:track:/i, '').split('?')[0].trim();
          const sig = t.name && t.artists?.[0]?.name ? `sig:${t.name.toLowerCase().trim()}::${t.artists[0].name.toLowerCase().trim()}` : '';
          return !removedSet.has(t.id) && !removedSet.has(c) && (!sig || !removedSet.has(sig));
        };
        const filtered = updated.tracks.items.filter(isNotRemoved);
        setDynamicTracks(filtered);
        setDynamicPlaylist((prev) => ({
          ...prev,
          ...updated,
          id: playlist.id,
          tracks: { total: filtered.length, items: filtered },
        }));
        setLoading(false);
        setNetworkError(false);
      }
    };

    const handlePlaylistUpdated = (e: any) => {
      const { id: updatedId, cleanId: updatedCleanId, updatedPlaylist } = e.detail || {};
      const cleanCurrent = (dynamicPlaylist.id || '').replace(/^spotify:playlist:/i, '').split('?')[0].trim();
      if (
        (dynamicPlaylist.id === updatedId || cleanCurrent === updatedCleanId) &&
        updatedPlaylist?.tracks?.items &&
        Array.isArray(updatedPlaylist.tracks.items)
      ) {
        const removedSet = getRemovedTrackIdsForPlaylist(cleanCurrent);
        const isNotRemoved = (t: Track) => {
          const c = (t.id || '').replace(/^spotify:track:/i, '').split('?')[0].trim();
          const sig = t.name && t.artists?.[0]?.name ? `sig:${t.name.toLowerCase().trim()}::${t.artists[0].name.toLowerCase().trim()}` : '';
          return !removedSet.has(t.id) && !removedSet.has(c) && (!sig || !removedSet.has(sig));
        };
        const filtered = updatedPlaylist.tracks.items.filter(isNotRemoved);
        setDynamicTracks(filtered);
        setDynamicPlaylist((prev) => ({
          ...prev,
          ...updatedPlaylist,
          id: playlist.id,
          tracks: { total: filtered.length, items: filtered },
        }));
        setLoading(false);
        setNetworkError(false);
      }
    };

    window.addEventListener('spotifree_playlists_synced', handlePlaylistsSynced);
    window.addEventListener('spotifree_playlist_updated', handlePlaylistUpdated);
    return () => {
      window.removeEventListener('spotifree_playlists_synced', handlePlaylistsSynced);
      window.removeEventListener('spotifree_playlist_updated', handlePlaylistUpdated);
    };
  }, [dynamicPlaylist.id]);

  // Collaborative playlist: members in the header and who added each song
  const sharedCode = useSharedCode(dynamicPlaylist.id, playlist.id);
  const sharedMembers = useSharedMembers(sharedCode);

  // DJ Mode and Transitions State (Desktop)
  const allowMashups=React.useSyncExternalStore(subscribeMashups,mashupsEnabled,()=>false);
  const [mixStatus,setMixStatus]=useState('Buscando tonos…');
  const orderedSession = React.useRef<string>("");
  React.useSyncExternalStore(audioEngine.subscribeMixRows, audioEngine.getMixRows, audioEngine.getMixRows);
  const [isAutomixActive, setIsAutomixActive] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return (
      window.localStorage.getItem('spotifree_dj_mode_desktop') === 'true' ||
      window.localStorage.getItem('spotifree_dj_mode') === 'true'
    );
  });
  useEffect(() => {
    if (isAutomixActive || !dynamicTracks?.length) return;
    const stop = new AbortController();
    void restoreDJAnalyses(dynamicTracks).catch(()=>{}).then(()=>preloadCatalog(dynamicTracks,stop.signal,()=>{}));
    return ()=>stop.abort();
  },[dynamicTracks,isAutomixActive]);

  const [audioFeatures, setAudioFeatures] = useState<Record<string, AudioFeature>>({});
  const [transitionModalPair, setTransitionModalPair] = useState<{ trackA: Track; trackB: Track } | null>(null);
  const originalTracksRef = useRef<Track[] | null>(null);
  useEffect(() => { originalTracksRef.current = null; }, [playlist.id]);

  // Load real Spotify Audio Features in batch for DJ mode
  useEffect(() => {
    if (!isAutomixActive || dynamicTracks.length === 0) return;
    let cancelled = false;
    const stop = new AbortController();
    registerDJPlaylist(playlist.id);
    const source = dynamicTracks;
    const updateOrder = (alternate?: {a:string;b:string}) => {
      if (cancelled || source.length < 3 || playlist.type === 'artist' || playlist.type === 'album') return;
      const player = usePlayerStore.getState();
      const live = player.currentContextId === playlist.id && !!player.currentTrack;
      const session=playlist.id+':'+getDJSessionSeed();
      if (live || orderedSession.current===session) return;
      orderedSession.current=session;
      const current = live ? source.findIndex(t=>t.id===player.currentTrack?.id) : -1;
      if (live && (current < 0 || player.isShuffle)) return;
      // Do not discard an independently edited playback queue.
      const ids = new Set(source.map(t=>t.id));
      if (live && player.queue.some(t => !ids.has(t.id))) return;
      const locked = live && (audioEngine.djPairLocked() || (player.durationMs > 0 && player.durationMs-player.progressMs<30000));
      // Leave one opener before the first pair so it can render while this track plays.
      const fixed = Math.max(1,current + 1 + (locked ? 2 : 0));
      if (alternate && (!live || source[current+1]?.id!==alternate.a || source[current+2]?.id!==alternate.b)) return;
      const order = alternate ? alternateDJPair(source,current+1) : orderMeasuredDJTracks(source, fixed);
      if (order.every((t,i)=>t.id===source[i].id)) return;
      const positions = new Map(order.map((t,i)=>[t.id,i]));
      if (source.some((t,i)=>i>0 && positions.get(t.id)! !== positions.get(source[i-1].id)!+1 &&
          djTransitionService.getSavedTransitionConfig(source[i-1].id,t.id))) return;
      if (!originalTracksRef.current) originalTracksRef.current = [...source];
      setDynamicTracks(order);
      if (live) player.syncContextQueue(order,playlist.id,playlist.name);
    };
    const alternate = (event:Event) => updateOrder((event as CustomEvent).detail);
    if (allowMashups) {
      setMixStatus('Buscando tonos…');
      window.addEventListener('spotifree-dj-alternate',alternate);
    }
    void restoreDJAnalyses(source).catch(()=>{}).then(() => {
      if (cancelled) return;
      const seed=getDJSessionSeed();
      const valid=()=>!cancelled && !stop.signal.aborted && getDJSessionSeed()===seed;
      const catalog=preloadCatalog(source,stop.signal,()=>{});
      void Promise.race([catalog,new Promise(resolve=>setTimeout(resolve,1800))]).then(async()=>{
        if(!valid()) return;
        updateOrder();
        if (!allowMashups || !mashupsEnabled()) return;
        await new Promise(resolve=>setTimeout(resolve,350));
        if(!valid()) return;
        const attempted=new Set<string>();
        let running=false;
        const scan=async()=>{
          if(running||!valid()||!mashupsEnabled())return;
          running=true;
          try { await audioEngine.fillDJRows(source,playlist.id,valid,attempted,setMixStatus); }
          finally {running=false;}
        };
        const timer=setInterval(()=>{if(valid()) void scan();else clearInterval(timer);},4500);
        stop.signal.addEventListener('abort',()=>clearInterval(timer),{once:true});
        try {
          await scan();
          if(!valid()||!mashupsEnabled()) return;
          await prepareDJAnalyses(source,stop.signal,()=>audioEngine.djNetworkBusy());
          await catalog;
          if(valid()) await scan();
          if(valid()&&!attempted.size&&!audioEngine.djRows(source).length)setMixStatus('Sin tonos coincidentes');
        } finally {clearInterval(timer);}
      }).catch(()=>{});
      void fetchAudioFeaturesBatch(source).then(feats => {
        if (!cancelled) setAudioFeatures(prev=>({...prev,...feats}));
      });
    });
    return () => {
      window.removeEventListener('spotifree-dj-alternate',alternate);
      cancelled = true;
      stop.abort();
    };
  }, [isAutomixActive, dynamicTracks, playlist.id, allowMashups]);

  // Refresh BPM / key badges as soon as a song's real audio analysis arrives
  useEffect(() => {
    const onAnalysis = (e: Event) => {
      const id = (e as CustomEvent<{ id?: string }>).detail?.id;
      if (!id) return;
      const t = dynamicTracks.find((x) => cleanTrackId(x.id) === id);
      if (!t) return;
      setAudioFeatures((prev) => ({ ...prev, [id]: resolveClientSideRealFeature(id, t.name, t.artists?.[0]?.name) }));
    };
    window.addEventListener(TRACK_ANALYSIS_EVENT, onAnalysis);
    return () => window.removeEventListener(TRACK_ANALYSIS_EVENT, onAnalysis);
  }, [dynamicTracks]);

  // Preload and pre-warm audio & video IDs for top tracks in this playlist for instant 0ms playback
  useEffect(() => {
    if (dynamicTracks && dynamicTracks.length > 0) {
      audioEngine.warmupInitialTracks(dynamicTracks.slice(0, 8));
    }
  }, [dynamicTracks.length, dynamicPlaylist.id]);

  // Synchronize DJ / Automix state when toggled externally (e.g. mutual exclusivity from shuffle)
  useEffect(() => {
    const handleDjChange = (e: any) => {
      const enabled = Boolean(e?.detail?.enabled);
      setIsAutomixActive(enabled);
      if (!enabled && originalTracksRef.current && originalTracksRef.current.length > 0) {
        setDynamicTracks(deduplicateTracks(originalTracksRef.current));
        originalTracksRef.current = null;
      }
    };
    window.addEventListener('spotifree_dj_mode_changed', handleDjChange);
    return () => window.removeEventListener('spotifree_dj_mode_changed', handleDjChange);
  }, []);

  const handleToggleAutomix = () => {
    const next = !isAutomixActive;
    setIsAutomixActive(next);
    if (typeof window !== 'undefined') {
      window.localStorage.setItem('spotifree_dj_mode_desktop', String(next));
      window.localStorage.setItem('spotifree_dj_mode', String(next));
      window.dispatchEvent(new CustomEvent('spotifree_dj_mode_changed', { detail: { enabled: next } }));
      try {
        (audioEngine as any).resetTransitionState?.();
      } catch {}
    }

    if (next) {
      // Mutual Exclusivity: Turning DJ ON automatically disables Shuffle
      const pState = usePlayerStore.getState();
      if (pState.isShuffle || pState.shuffleMode !== 'off') {
        const source = pState.originalQueue.length > 0 ? pState.originalQueue : pState.queue;
        const cleanQueue = deduplicateTracks(source.filter((t: any) => !isSmartOrInjectedTrack(t)));
        usePlayerStore.setState({
          shuffleMode: 'off',
          isShuffle: false,
          shuffleVersion: pState.shuffleVersion + 1,
          playedInShuffle: [],
          preselectedNextTrackId: null,
          queue: cleanQueue,
          originalQueue: cleanQueue,
        });
      }

      // 1. Save original playlist order before harmonic DJ set sorting (deduplicated)
      if (!originalTracksRef.current || originalTracksRef.current.length === 0) {
        originalTracksRef.current = deduplicateTracks([...dynamicTracks]);
      }
      // 2. New DJ session: a different set order and different transitions every time.
      //    The order follows real BPM / key / energy (when measured) with a random strategy.
      const seed = startNewDJSession();
      const { order: proposed, strategy } = buildDJSetOrder(dynamicTracks, seed);
      const initial = dynamicTracks;
      const order = initial.some((t,i)=>i>0 && djTransitionService.getSavedTransitionConfig(initial[i-1].id,t.id)) ? initial : proposed;
      console.info(`[DJ] Nueva sesión: orden "${SET_STRATEGY_LABELS[strategy]}" (${getSessionFlavour(seed)})`);
      const current = pState.currentTrack;
      const active = current && order.find(t => t.id === current.id);
      const ordered = deduplicateTracks(active ? [active, ...order.filter(t => t.id !== active.id)] : order);
      setDynamicTracks(ordered);
      if (active && pState.currentContextId === playlist.id) pState.syncContextQueue(ordered);
    } else {
      // 3. Restore exact original order when leaving DJ mode
      if (originalTracksRef.current && originalTracksRef.current.length > 0) {
        setDynamicTracks(deduplicateTracks(originalTracksRef.current));
        originalTracksRef.current = null;
      }
    }
  };
  useEffect(() => {
    setIsDownloaded(isPlaylistDownloaded(dynamicPlaylist.id));
    getAllDownloadedTrackIds().then(setDownloadedTrackIds);
    const unsubscribe = onDownloadsChanged(() => {
      getAllDownloadedTrackIds().then(setDownloadedTrackIds);
      setIsDownloaded(isPlaylistDownloaded(dynamicPlaylist.id));
    });
    return unsubscribe;
  }, [dynamicPlaylist.id]);

  const handleToggleTrackDownload = async (track: Track) => {
    const clean = cleanTrackId(track.id);
    if (downloadedTrackIds.has(clean)) {
      await removeTrackDownload(track);
    } else {
      setDownloadingTrackIds((prev) => new Set(prev).add(clean));
      await downloadTrackEverywhere(track);
      setDownloadingTrackIds((prev) => {
        const next = new Set(prev);
        next.delete(clean);
        return next;
      });
    }
  };

  const handleToggleDownload = async () => {
    if (isDownloading) return;
    if (isDownloaded) {
      await deleteDownloadedPlaylist(dynamicPlaylist.id, dynamicTracks.map((t) => t.id));
      setIsDownloaded(false);
    } else {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        try {
          window.dispatchEvent(new CustomEvent('spotifree:toast', { detail: { message: 'Modo avión: conéctate para descargar' } }));
        } catch {}
        return;
      }
      setIsDownloading(true);
      try {
        const res = await downloadPlaylist(dynamicPlaylist, dynamicTracks, (cur, tot) => {
          setDownloadProgress({ current: cur, total: tot });
        });
        if (res.downloaded > 0) {
          setIsDownloaded(true);
          try {
            window.dispatchEvent(
              new CustomEvent('spotifree:toast', {
                detail: { message: `${res.downloaded} de ${res.total} canciones descargadas para modo avión` },
              })
            );
          } catch {}
        } else {
          setIsDownloaded(false);
          try {
            window.dispatchEvent(
              new CustomEvent('spotifree:toast', {
                detail: { message: 'No se pudo descargar ninguna canción. Inténtalo de nuevo.' },
              })
            );
          } catch {}
        }
      } finally {
        setIsDownloading(false);
      }
    }
  };

  // Library Saved status (add / check)
  const checkIsInLibrary = (id: string): boolean => {
    if (!id) return false;
    const clean = id.replace(/^spotify:(playlist|album):/, '').split('?')[0];
    const isTargetArtist = Boolean(
      dynamicPlaylist?.description?.toLowerCase() === 'artista' ||
      dynamicPlaylist?.description?.toLowerCase().includes('artista') ||
      (dynamicPlaylist as any)?.type === 'artist' ||
      (dynamicPlaylist as any)?.is_artist === true ||
      id.startsWith('art-') ||
      id.startsWith('artist-')
    );
    if (isTargetArtist) {
      return isFollowingArtist(id, dynamicPlaylist?.name || playlist.name);
    }
    if (id === 'liked-songs' || id === 'collection:tracks' || clean === 'liked-songs') return true;
    if (allUserPlaylists && allUserPlaylists.some((p) => p.id === id || p.id === clean)) return true;
    if (typeof window !== 'undefined') {
      try {
        const saved = window.localStorage.getItem('spotifree_saved_library_playlists');
        if (saved) {
          const list: string[] = JSON.parse(saved);
          if (list.includes(id) || list.includes(clean)) return true;
        }
        const userPlaylistsRaw = window.localStorage.getItem('spotifree_user_playlists');
        if (userPlaylistsRaw) {
          const list = JSON.parse(userPlaylistsRaw);
          if (Array.isArray(list) && list.some((p: any) => p.id === id || p.id === clean)) return true;
        }
      } catch {}
    }
    return false;
  };

  const [isSavedInLibrary, setIsSavedInLibrary] = useState<boolean>(() => checkIsInLibrary(playlist.id));

  useEffect(() => {
    setIsSavedInLibrary(checkIsInLibrary(playlist.id));
  }, [playlist.id, allUserPlaylists, dynamicPlaylist?.name]);

  const handleToggleLibrary = () => {
    const next = !isSavedInLibrary;
    setIsSavedInLibrary(next);
    if (typeof window !== 'undefined') {
      try {
        const cleanId = dynamicPlaylist.id.replace(/^spotify:(playlist|album):/i, '').replace(/^custom-|^playlist-/, '').split('?')[0].trim();
        const raw = window.localStorage.getItem('spotifree_saved_library_playlists');
        let list: string[] = raw ? JSON.parse(raw) : [];
        if (next) {
          const resolvedTracks =
            dynamicTracks.length > 0
              ? dynamicTracks
              : dynamicPlaylist.tracks?.items || [];
          const fullToSave: Playlist = {
            ...dynamicPlaylist,
            is_saved_in_library: true,
            tracks: {
              total: resolvedTracks.length || dynamicPlaylist.tracks?.total || 0,
              items: resolvedTracks,
            },
          } as Playlist;
          if (!list.includes(dynamicPlaylist.id)) list.push(dynamicPlaylist.id);
          if (cleanId && !list.includes(cleanId)) list.push(cleanId);
          window.localStorage.setItem('spotifree_saved_library_playlists', JSON.stringify(list));
          useSpotifyDataStore.getState().addCustomPlaylist(fullToSave);
        } else {
          list = list.filter((id) => {
            const c = (id || '').replace(/^spotify:(playlist|album):/i, '').split('?')[0].trim();
            return id !== dynamicPlaylist.id && id !== cleanId && c !== cleanId;
          });
          window.localStorage.setItem('spotifree_saved_library_playlists', JSON.stringify(list));
          useSpotifyDataStore.getState().deletePlaylist(dynamicPlaylist.id);
        }
      } catch {}
    }
    showGlobalToast(next ? 'Añadida a Tu biblioteca' : 'Eliminada de Tu biblioteca');
  };

  const handleToggleFollowArtist = () => {
    const next = toggleFollowArtist({
      id: dynamicPlaylist.id,
      name: dynamicPlaylist.name,
      image: dynamicPlaylist.images?.[0]?.url,
    });
    setIsSavedInLibrary(next);
    showGlobalToast(next ? 'Añadido a Tu biblioteca' : 'Eliminado de Tu biblioteca');
  };

  // States for Spotify "Busquemos algo para tu lista" inline track searcher
  const [addSearchQuery, setAddSearchQuery] = useState('');
  const [addSearchResults, setAddSearchResults] = useState<Track[]>([]);
  const [isSearchingAdd, setIsSearchingAdd] = useState(false);
  const [popularSuggestions, setPopularSuggestions] = useState<Track[]>([]);
  const [isLoadingSuggestions, setIsLoadingSuggestions] = useState(false);

  const [noNewSuggestions, setNoNewSuggestions] = useState(false);
  const recSeedOffsetRef = useRef(0);
  const recRequestIdRef = useRef(0);
  const shownRecIdsRef = useRef<Set<string>>(new Set());
  const shownRecKeysRef = useRef<Set<string>>(new Set());

  // Keep the YouTube Mix order and discard responses from previous tracks.
  const loadRecommendations = async (advanceSeed = false) => {
    const reqId = ++recRequestIdRef.current;
    setNoNewSuggestions(false);
    if (advanceSeed) {
      recSeedOffsetRef.current += 1;
      for (const s of popularSuggestions) {
        const cid = String(s?.id || '').replace(/^spotify:track:/i, '').split('?')[0].trim();
        if (cid) shownRecIdsRef.current.add(cid);
        const title = (s?.name || '').toLowerCase().trim();
        const artist = (s?.artists?.[0]?.name || '').toLowerCase().trim();
        if (title) shownRecKeysRef.current.add(`${title}::${artist}`);
      }
    } else {
      shownRecIdsRef.current.clear();
      shownRecKeysRef.current.clear();
    }
    setIsLoadingSuggestions(true);
    try {
      const recs = await playlistRadio(currentTrack, dynamicTracks, recSeedOffsetRef.current,
        shownRecIdsRef.current, shownRecKeysRef.current, () => reqId === recRequestIdRef.current, advanceSeed ? popularSuggestions : []);
      if (reqId === recRequestIdRef.current && !recs.length) setNoNewSuggestions(true);
      if (reqId === recRequestIdRef.current && recs && recs.length > 0) {
        const cleaned = filterMusicTracksOnly(recs);
        for (const r of cleaned) {
          const cid = String(r?.id || '').replace(/^spotify:track:/i, '').split('?')[0].trim();
          if (cid) shownRecIdsRef.current.add(cid);
          const title = (r?.name || '').toLowerCase().trim();
          const artist = (r?.artists?.[0]?.name || '').toLowerCase().trim();
          if (title) shownRecKeysRef.current.add(`${title}::${artist}`);
        }
        setPopularSuggestions(cleaned);
      }
    } catch (err) {
      console.warn('[DesktopPlaylistView] loadRecommendations error:', err);
    } finally {
      if (reqId === recRequestIdRef.current) {
        setIsLoadingSuggestions(false);
      }
    }
  };

  const recTracksReadyKey = `${playlist.id}:${dynamicTracks.length > 0 ? 'loaded' : 'empty'}:${dynamicTracks[0]?.id || ''}`;
  useEffect(() => {
    recSeedOffsetRef.current = 0;
    setPopularSuggestions([]);
    void loadRecommendations(false);
    return () => { recRequestIdRef.current++; };
  }, [playlist.id, playlist.name, recTracksReadyKey, currentTrack?.id]);

  // Debounced search for adding tracks to playlist
  useEffect(() => {
    const q = addSearchQuery.trim();
    if (!q) {
      setAddSearchResults([]);
      setIsSearchingAdd(false);
      return;
    }

    let cancelled = false;
    setIsSearchingAdd(true);
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(`https://itunes.apple.com/search?term=${encodeURIComponent(q)}&media=music&entity=song&limit=8`);
        if (res.ok) {
          const data = await res.json();
          if (!cancelled && data.results) {
            const mapped: Track[] = data.results.map((t: any, idx: number) => ({
              id: `search-add-${t.trackId || idx}`,
              name: t.trackName || 'Canción',
              duration_ms: (t.trackTimeMillis && t.trackTimeMillis > 35000) ? t.trackTimeMillis : 210000,
              artists: [{ id: `art-${t.artistId || idx}`, name: t.artistName || 'Artista' }],
              album: {
                id: `alb-itunes-${t.collectionId || idx}`,
                name: t.collectionName || t.trackName,
                images: [{ url: (t.artworkUrl100 || '').replace('100x100bb', '600x600bb') }],
              },
            }));
            setAddSearchResults(filterMusicTracksOnly(mapped));
          }
        }
      } catch {} finally {
        if (!cancelled) setIsSearchingAdd(false);
      }
    }, 250);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [addSearchQuery]);

  const handleAddTrack = (track: Track) => {
    if (dynamicTracks.some((t) => t.id === track.id || (t.name === track.name && t.artists[0]?.name === track.artists[0]?.name))) {
      return;
    }

    const newTrack: Track = {
      ...track,
      added_at: new Date().toISOString(),
    };

    const updated = [...dynamicTracks, newTrack];
    setDynamicTracks(updated);
    setDynamicPlaylist((prev) => ({
      ...prev,
      tracks: {
        total: updated.length,
        items: updated,
      },
    }));

    if (isLikedInitially) {
      saveCustomLikedSong(newTrack, user?.id, updated);
      usePlayerStore.setState((s) => ({
        likedTrackIds: Array.from(new Set([...s.likedTrackIds, newTrack.id, (newTrack.id || '').replace(/^spotify:track:/i, '')])),
      }));
    } else {
      saveCustomTrackToStorage(dynamicPlaylist.id, false, newTrack, user?.id, updated);
    }

    // Persist to store, cache, localStorage, and cloud Firestore
    useSpotifyDataStore.getState().updatePlaylist(dynamicPlaylist.id, {
      tracks: { total: updated.length, items: updated },
    });
  };

  useEffect(() => {
    let cancelled = false;
    const activeAbortController = new AbortController();
    const cleanInitId = (playlist.id || '').replace(/^spotify:(playlist|album):/i, '').split('?')[0].trim();
    const currentCustom = getSavedCustomTracks(playlist.id, isLikedInitially, user?.id);
    const customIds = new Set(currentCustom.map((t) => t.id));
    const storeState = useSpotifyDataStore.getState();
    const cachedDetailsEarly =
      storeState.playlistDetailsCache[playlist.id] ||
      storeState.playlistDetailsCache[cleanInitId];
    const storePlEarly = storeState.playlists.find(
      (p) => p.id === playlist.id || (cleanInitId && p.id.replace(/^spotify:(playlist|album):/i, '').split('?')[0].trim() === cleanInitId)
    );
    const sharedPlEarly = getSharedPlaylistById(playlist.id) || getSharedPlaylistById(cleanInitId);
    let storageFallbackEarly: Track[] = [];
    if (typeof window !== 'undefined') {
      try {
        const storedRaw =
          window.localStorage.getItem(`spotifree_playlist_tracks_${cleanInitId}`) ||
          window.localStorage.getItem(`spotifree_playlist_tracks_${playlist.id}`);
        if (storedRaw) {
          const parsed = JSON.parse(storedRaw);
          if (Array.isArray(parsed)) storageFallbackEarly = parsed;
        }
        if (storageFallbackEarly.length === 0) {
          const offlineRaw =
            window.localStorage.getItem(`spotifree_offline_meta_${cleanInitId}`) ||
            window.localStorage.getItem(`spotifree_offline_meta_${playlist.id}`);
          if (offlineRaw) {
            const parsed = JSON.parse(offlineRaw);
            if (Array.isArray(parsed?.tracks?.items)) storageFallbackEarly = parsed.tracks.items;
          }
        }
      } catch {}
    }
    const foundMixEarly = playlist.id.startsWith('sf-')
      ? useSpotifreeMixes.getState().mixes.find((m) => m.id === playlist.id)
      : null;
    const baseItems =
      (cachedDetailsEarly?.tracks?.items && cachedDetailsEarly.tracks.items.length > (playlist.tracks?.items?.length || 0))
        ? cachedDetailsEarly.tracks.items
        : (playlist.tracks?.items && playlist.tracks.items.length > 0)
        ? playlist.tracks.items
        : (storePlEarly?.tracks?.items && storePlEarly.tracks.items.length > 0)
        ? storePlEarly.tracks.items
        : (foundMixEarly?.tracks?.items && foundMixEarly.tracks.items.length > 0)
        ? foundMixEarly.tracks.items
        : (sharedPlEarly?.tracks && sharedPlEarly.tracks.length > 0)
        ? sharedPlEarly.tracks
        : storageFallbackEarly;
    const removedSet = getRemovedTrackIdsForPlaylist(playlist.id);
    const isNotRemoved = (t: Track) => {
      const c = (t.id || '').replace(/^spotify:track:/i, '').split('?')[0].trim();
      const sig = t.name && t.artists?.[0]?.name ? `sig:${t.name.toLowerCase().trim()}::${t.artists[0].name.toLowerCase().trim()}` : '';
      return !removedSet.has(t.id) && !removedSet.has(c) && (!sig || !removedSet.has(sig));
    };
    const sourceTracks = isLikedInitially
      ? deduplicateTracks([...currentCustom.filter(isNotRemoved), ...baseItems.filter(isNotRemoved)])
      : [
          ...currentCustom.filter(isNotRemoved),
          ...baseItems.filter((t) => !customIds.has(t.id) && isNotRemoved(t)),
        ];

    let mapped = sourceTracks.map((t) => {
      if (TRACK_COVER_CACHE.has(t.id)) {
        return {
          ...t,
          album: {
            ...t.album,
            id: t.album?.id || `alb-${t.id}`,
            name: t.album?.name || t.name,
            images: [{ url: TRACK_COVER_CACHE.get(t.id)! }],
          },
        };
      }
      return t;
    });

    // Do NOT wipe out existing dynamicTracks if we already have them for THIS playlist;
    // DO reset when switching to a genuinely different playlist/artist/vault ID.
    const switchingPlaylist = playlist.id !== dynamicPlaylist.id;
    setDynamicTracks((prev) => {
      if (switchingPlaylist) return mapped;
      if (mapped.length === 0 && prev.length > 0) {
        return prev.filter(isNotRemoved);
      }
      if (prev.length > mapped.length) {
        return deduplicateTracks([...mapped, ...prev]).filter(isNotRemoved);
      }
      return mapped;
    });
    setDynamicPlaylist(playlist);

    async function loadTracks() {
      if (playlist.id.startsWith('sf-')) {
        const foundMix = useSpotifreeMixes.getState().mixes.find((m) => m.id === playlist.id);
        if (foundMix?.tracks?.items && foundMix.tracks.items.length > 0) {
          setDynamicTracks(foundMix.tracks.items);
          setDynamicPlaylist((prev) => ({ ...prev, ...foundMix, tracks: foundMix.tracks }));
          setLoading(false);
          if (pendingPlayAllRef.current) {
            pendingPlayAllRef.current = false;
            handlePlayAll(foundMix.tracks.items);
          }
          return;
        }
        if (mapped.length) {
          setLoading(false);
          if (pendingPlayAllRef.current) {
            pendingPlayAllRef.current = false;
            handlePlayAll(mapped);
          }
          return;
        }
        setLoading(true);
        refreshSpotifreeMixes(true)
          .then(() => {
            if (cancelled) return;
            const fresh = useSpotifreeMixes.getState().mixes.find((m) => m.id === playlist.id);
            setNetworkError(!fresh?.tracks?.items?.length);
            if (fresh?.tracks?.items && fresh.tracks.items.length > 0) {
              setDynamicTracks(fresh.tracks.items);
              setDynamicPlaylist((prev) => ({ ...prev, ...fresh, tracks: fresh.tracks }));
            }
            setLoading(false);
            if (pendingPlayAllRef.current) {
              pendingPlayAllRef.current = false;
              handlePlayAll(fresh?.tracks?.items);
            }
          })
          .catch(() => {
            if (!cancelled) { setNetworkError(true); setLoading(false); }
          });
        return;
      }

      if (isSpotifreeGeneratedPlaylist(playlist.id, playlist)) {
        const cachedGen = useSpotifyDataStore.getState().playlistDetailsCache[playlist.id];
        const seedTracks = (cachedGen?.tracks?.items && cachedGen.tracks.items.length > 0
          ? cachedGen.tracks.items
          : mapped.length > 0
          ? mapped
          : playlist.tracks?.items || []) as Track[];
        if (seedTracks.length > 0) {
          setDynamicTracks(seedTracks);
          setDynamicPlaylist((prev) => ({
            ...prev,
            ...(cachedGen || {}),
            id: playlist.id,
            name: cachedGen?.name || prev.name || playlist.name,
            images: cachedGen?.images?.length ? cachedGen.images : prev.images,
            tracks: { total: seedTracks.length, items: seedTracks },
          }));
        }
        if (seedTracks.length <= 1 && isSpotifreeRadioPlaylistId(playlist.id)) {
          setLoading(seedTracks.length === 0);
          try {
            const recs = await fetchPlaylistRecommendations(playlist.id, playlist.name, seedTracks, 20);
            if (!cancelled && recs.length > 0) {
              const latestCached = useSpotifyDataStore.getState().playlistDetailsCache[playlist.id];
              const base = (latestCached?.tracks?.items && latestCached.tracks.items.length > seedTracks.length)
                ? latestCached.tracks.items
                : seedTracks;
              const existingIds = new Set(base.map((t) => t.id));
              const merged = deduplicateTracks([...base, ...recs.filter((r) => !existingIds.has(r.id))]);
              const updatedRadio: Playlist = {
                ...playlist,
                ...(latestCached || {}),
                id: playlist.id,
                name: latestCached?.name || playlist.name,
                images: latestCached?.images?.length ? latestCached.images : playlist.images,
                tracks: { total: merged.length, items: merged },
              };
              setDynamicTracks(merged);
              setDynamicPlaylist(updatedRadio);
              useSpotifyDataStore.getState().cachePlaylistDetails(updatedRadio);
            }
          } catch {}
        }
        if (!cancelled) setLoading(false);
        return;
      }

      const isArtist = Boolean(
        !playlist.id.startsWith('sf-') &&
        (playlist.type === 'artist' ||
          playlist.description === 'Artista' ||
          (playlist as any).is_artist === true ||
          playlist.id.startsWith('art-') ||
          playlist.id.startsWith('artist-'))
      );

      if (isArtist) {
        const cleanArtistName = resolveArtistName(playlist.id, playlist.name);
        const cachedDetails = useSpotifyDataStore.getState().playlistDetailsCache[playlist.id];
        if (cachedDetails?.tracks?.items && cachedDetails.tracks.items.length > 0) {
          setDynamicTracks(cachedDetails.tracks.items);
          setDynamicPlaylist((prev) => ({
            ...prev,
            ...cachedDetails,
            type: 'artist',
            tracks: cachedDetails.tracks,
          }));
          setLoading(false);
        } else {
          setLoading(true);
        }

        try {
          const cachedPic = ARTIST_IMAGE_CACHE.get(cleanArtistName.toLowerCase());
          const resolvedPic = cachedPic || (await getArtistPicture(cleanArtistName));
          const artistTracks = await fetchArtistTopTracks(playlist.id, cleanArtistName);

          if (!cancelled && artistTracks.length > 0) {
            const cachedDetails = useSpotifyDataStore.getState().playlistDetailsCache[playlist.id];
            const artistImg =
              resolvedPic ||
              cachedDetails?.images?.[0]?.url ||
              playlist.images?.[0]?.url ||
              artistTracks[0]?.album?.images?.[0]?.url ||
              '';

            const updatedArtistPlaylist: Playlist = {
              ...playlist,
              name: cleanArtistName,
              description: 'Artista oficial • Verificado en Spotify',
              type: 'artist',
              images: [{ url: artistImg }],
              tracks: {
                total: artistTracks.length,
                items: artistTracks,
              },
            };
            setDynamicTracks(artistTracks);
            setDynamicPlaylist(updatedArtistPlaylist);
            setLoading(false);
            if (pendingPlayAllRef.current) {
              pendingPlayAllRef.current = false;
              const pState = usePlayerStore.getState();
              const playableArtistTracks = artistTracks.filter((t) => !isTrackIgnoredOrDisliked(t));
              if (playableArtistTracks.length > 0) {
                const isShuffleActive = pState.shuffleMode !== 'off' || pState.isShuffle || shuffleMode !== 'off';
                const start = pickPlaylistStartTrack(playableArtistTracks, isShuffleActive) || playableArtistTracks[0];
                playTrack(start, playableArtistTracks, playlist.id);
              }
            }
            artistTracks.slice(0, 3).forEach((t) => {
              const q = `${t.name} ${t.artists?.[0]?.name || ''}`.trim();
              audioEngine.prefetchTrack(q, t.id);
            });
            return;
          }
        } catch (err) {
          console.error('Error loading artist tracks:', err);
        } finally {
          if (!cancelled) setLoading(false);
        }
        return;
      }

      const isAlbum =
        playlist.type === 'album' ||
        playlist.description === 'Álbum' ||
        playlist.description === 'Album' ||
        cleanInitId.startsWith('alb-') ||
        cleanInitId.startsWith('album-') ||
        playlist.id.startsWith('alb-') ||
        playlist.id.startsWith('album-');

      if (isAlbum) {
        setLoading(true);
        try {
          setNetworkError(false);
          const albumRes = await fetchAlbumTracks(
            playlist.id,
            playlist.name,
            playlist.owner?.display_name && playlist.owner.display_name !== 'Spotify'
              ? playlist.owner.display_name
              : undefined,
            playlist.images?.[0]?.url
          );
          if (!cancelled && albumRes.tracks && albumRes.tracks.length > 0) {
            const updatedAlbum: Playlist = {
              ...playlist,
              ...(albumRes.album || {}),
              id: playlist.id,
              type: 'album',
              tracks: {
                total: albumRes.tracks.length,
                items: albumRes.tracks,
              },
            };
            setDynamicTracks(albumRes.tracks);
            setDynamicPlaylist(updatedAlbum);
            setLoading(false);
            if (pendingPlayAllRef.current) {
              pendingPlayAllRef.current = false;
              handlePlayAll(albumRes.tracks);
            }
            return;
          }
        } catch (err) {
          console.warn('Error loading album tracks:', err);
        } finally {
          if (!cancelled) setLoading(false);
        }
        if (!cancelled && !mapped.length) setNetworkError(true);
        return;
      }

      const hasExistingTracks = Boolean(
        mapped.length > 0 || (playlist.tracks?.items && playlist.tracks.items.length > 0)
      );
      const isImportedSpotify = /^imported-sp-/i.test(cleanInitId);
      const isNonRemoteCustom =
        !isLikedInitially &&
        !isImportedSpotify &&
        isCustomLocalPlaylist(cleanInitId, playlist);

      if (hasExistingTracks) {
        setNetworkError(false);
        setLoading(false);
      }

      // Custom and non-Spotify imported playlists are stored locally / synced via cloud account;
      // if empty on this device, automatically try recovering via saved sourceUrl, scPlaylistId, or SoundCloud playlist search.
      if (isNonRemoteCustom) {
        const scPlId = (playlist as any).scPlaylistId as string | undefined;
        const sourceUrl = (playlist as any).sourceUrl as string | undefined;
        const isSoundCloudImport =
          Boolean(scPlId) ||
          cleanInitId.startsWith('imported-soundcloud-') ||
          /soundcloud/i.test(playlist.description || '') ||
          (sourceUrl ? /soundcloud\.com/i.test(sourceUrl) : false);

        if (mapped.length === 0 && typeof navigator !== 'undefined' && navigator.onLine !== false) {
          let recoveryEndpoint: string | null = null;
          if (scPlId) {
            recoveryEndpoint = `/api/spotify/playlist/${encodeURIComponent(scPlId)}`;
          } else if (sourceUrl && /soundcloud\.com/i.test(sourceUrl)) {
            recoveryEndpoint = `/api/spotify/playlist/${encodeURIComponent(`sc-pl-url:${sourceUrl}`)}`;
          } else if (isSoundCloudImport && playlist.name) {
            recoveryEndpoint = `/api/spotify/playlist/${encodeURIComponent(`sc-search-pl:${playlist.name}`)}?total=${playlist.tracks?.total || 0}`;
          }

          if (recoveryEndpoint) {
            setLoading(true);
            const scTimeout = setTimeout(() => activeAbortController.abort(), 12000);
            try {
              const scRes = await fetch(recoveryEndpoint, { signal: activeAbortController.signal });
              if (scRes.ok) {
                const scData = await scRes.json();
                if (!cancelled && Array.isArray(scData?.tracks?.items) && scData.tracks.items.length > 0) {
                  const scTracks: Track[] = scData.tracks.items;
                  const updatedSc: Playlist = {
                    ...playlist,
                    id: playlist.id,
                    is_custom: true,
                    ...(scData.sourceUrl ? { sourceUrl: scData.sourceUrl } : sourceUrl ? { sourceUrl } : {}),
                    ...(scData.scPlaylistId ? { scPlaylistId: scData.scPlaylistId } : scPlId ? { scPlaylistId: scPlId } : {}),
                    tracks: { total: Math.max(scData.tracks?.total || 0, scTracks.length), items: scTracks },
                  } as any;
                  setDynamicTracks(scTracks);
                  setDynamicPlaylist(updatedSc);
                  useSpotifyDataStore.getState().cachePlaylistDetails(updatedSc);
                  useSpotifyDataStore.getState().updatePlaylist(playlist.id, {
                    tracks: updatedSc.tracks,
                    ...((updatedSc as any).sourceUrl ? { sourceUrl: (updatedSc as any).sourceUrl } : {}),
                    ...((updatedSc as any).scPlaylistId ? { scPlaylistId: (updatedSc as any).scPlaylistId } : {}),
                  } as any);
                  try {
                    window.localStorage.setItem(`spotifree_playlist_tracks_${cleanInitId}`, JSON.stringify(scTracks));
                  } catch {}
                  saveSharedPlaylist({
                    id: playlist.id,
                    name: updatedSc.name,
                    description: stripHtml(updatedSc.description),
                    coverUrl: updatedSc.images?.[0]?.url,
                    ownerId: user?.id || 'me',
                    ownerName: user?.display_name || 'Tú',
                    tracks: scTracks,
                    isCollaborative: true,
                    updatedAt: Date.now(),
                  });
                }
              }
            } catch {}
            finally {
              clearTimeout(scTimeout);
            }
          }
        }
        if (!cancelled) setLoading(false);
        return;
      }

      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        if (!hasExistingTracks) setNetworkError(true);
        setLoading(false);
        return;
      }

      // Skip remote refresh if an imported Spotify playlist already has all its songs AND valid dates loaded
      const hasMissingDates = mapped.some((t) => parseAddedAtTimestamp(t.added_at) === null || t.added_at === 'Hoy');
      if (isImportedSpotify && mapped.length > 0 && mapped.length >= (playlist.tracks?.total || 0) && !hasMissingDates) {
        setLoading(false);
        return;
      }

      // If we already have tracks and it's marked complete, we can skip blocking loading but revalidate in background if needed
      if (!hasExistingTracks) {
        setNetworkError(false);
        setLoading(true);
      }

      const fetchTimeout = setTimeout(() => activeAbortController.abort(), 15000);
      try {
        const fetchId = isLikedInitially
          ? 'collection-tracks'
          : isImportedSpotify
          ? cleanInitId.replace(/^imported-sp-/i, '')
          : playlist.id;
        const userCookie = typeof window !== 'undefined' ? window.localStorage.getItem('user_spotify_cookie') || '' : '';
        const accessToken = typeof window !== 'undefined' ? window.localStorage.getItem('spotify_access_token') || '' : '';

        const headers: Record<string, string> = {};
        if (userCookie) headers['x-spotify-cookie'] = userCookie;
        if (accessToken) headers['Authorization'] = `Bearer ${accessToken}`;

        // Always query with refresh=1 when revalidating or fetching Liked Songs / incomplete lists
        const data = await loadPlaylistTracks(fetchId, headers, activeAbortController.signal);
        if (cancelled) return;
        if (data) {
          setNetworkError(false);
          if (!cancelled && Array.isArray(data.tracks?.items) && data.tracks.items.length > 0) {
            const removedSet = getRemovedTrackIdsForPlaylist(playlist.id);
            const isNotRemoved = (t: Track) => {
              const c = (t.id || '').replace(/^spotify:track:/i, '').split('?')[0].trim();
              return !removedSet.has(t.id) && !removedSet.has(c);
            };
            const filteredDataItems = (data.tracks?.items || []).filter(isNotRemoved);

            // Merge with current custom tracks to preserve user additions & backfill missing dates from Spotify
            const currentCustom = getSavedCustomTracks(playlist.id, isLikedInitially, user?.id);
            const customIds = new Set(currentCustom.map((t) => (t.id || '').replace(/^spotify:track:/i, '').split('?')[0].trim()));
            const combinedTracks = deduplicateTracks([
              ...backfillAddedAtFromRemote(currentCustom.filter(isNotRemoved), filteredDataItems),
              ...filteredDataItems.filter((t: Track) => {
                const c = (t.id || '').replace(/^spotify:track:/i, '').split('?')[0].trim();
                return !customIds.has(c) && isNotRemoved(t);
              }),
            ]);

            const updated = buildPreservedSyncPlaylist(playlist, data, combinedTracks, isImportedSpotify);
            const hasValidScrapedImage = Boolean(data.images?.length > 0 && data.images[0].url && !data.images[0].url.includes('liked-songs'));
            const hasInitialHdImage = Boolean(playlist.images && playlist.images.length > 0 && playlist.images[0].url && !playlist.images[0].url.includes('liked-songs'));
            const hydrated = combinedTracks.map((t: Track) => {
              if (TRACK_COVER_CACHE.has(t.id)) {
                return {
                  ...t,
                  album: {
                    ...t.album,
                    id: t.album?.id || `alb-${t.id}`,
                    name: t.album?.name || t.name,
                    images: [{ url: TRACK_COVER_CACHE.get(t.id)! }],
                  },
                };
              }
              return t;
            });
            setDynamicTracks(hydrated);
            setDynamicPlaylist(updated);
            if (pendingPlayAllRef.current) {
              pendingPlayAllRef.current = false;
              handlePlayAll(hydrated);
            }
            try {
              const pState = usePlayerStore.getState();
              const cleanPlId = (playlist.id || '').replace(/^spotify:(playlist|album):/i, '').split('?')[0].trim();
              const cleanCtxId = (pState.currentContextId || '').replace(/^spotify:(playlist|album):/i, '').split('?')[0].trim();
              const isPlayingThisCtx = cleanCtxId === cleanPlId || (pState.currentTrack as any)?.playlistId === playlist.id;
              if (isPlayingThisCtx && hydrated.length > pState.originalQueue.length) {
                const playableHydrated = hydrated
                  .filter((t) => !isTrackIgnoredOrDisliked(t))
                  .map((t) => ({ ...t, playlistId: playlist.id }));
                if (playableHydrated.length > 0) {
                  pState.syncContextQueue(playableHydrated, playlist.id, updated.name || playlist.name);
                }
              }
            } catch {}
            try {
              // Always cache playlist details so tracks, cover art, and color remain available for instant viewing and playback
              useSpotifyDataStore.getState().cachePlaylistDetails(updated);

              // Only update library playlist if this playlist is already present in the user's library.
              // Viewing a searched or recommended playlist must NEVER auto-save it to user_imported_playlists.
              const cleanPlId = (playlist.id || '').replace(/^spotify:(playlist|album):/i, '').split('?')[0].trim();
              const currentPlaylists = useSpotifyDataStore.getState().playlists || allUserPlaylists || [];
              const inLibrary = currentPlaylists.some((p) => {
                if (!p || !p.id) return false;
                const pClean = (p.id || '').replace(/^spotify:(playlist|album):/i, '').split('?')[0].trim();
                return p.id === playlist.id || p.id === cleanPlId || pClean === cleanPlId;
              });

              if (inLibrary) {
                useSpotifyDataStore.getState().updatePlaylist(playlist.id, {
                  tracks: { total: Math.max(data.tracks?.total || 0, combinedTracks.length), items: combinedTracks },
                  ...(hasInitialHdImage ? {} : (hasValidScrapedImage ? { images: data.images } : {})),
                  ...(data.color ? { color: data.color } : {}),
                  ...(data.owner ? { owner: data.owner } : {}),
                });
              }
            } catch {}
          }
        } else {
          if (!hasExistingTracks) setNetworkError(true);
        }
      } catch (err) {
        console.error('Error loading dynamic tracks:', err);
        if (!hasExistingTracks) setNetworkError(true);
      } finally {
        clearTimeout(fetchTimeout);
        if (!cancelled) setLoading(false);
      }
    }

    loadTracks();
    return () => {
      cancelled = true;
      activeAbortController.abort();
    };
  }, [playlist.id, playlist.tracks?.items?.length || 0, reloadCounter]);

  // Synchronize dynamicPlaylist when props or cover image change from EditPlaylistModal
  useEffect(() => {
    const cached = useSpotifyDataStore.getState().playlistDetailsCache[playlist.id];
    const cachedCount = cached?.tracks?.items?.length || 0;
    const propCount = playlist.tracks?.items?.length || 0;
    setDynamicPlaylist(cached && cachedCount > propCount ? { ...playlist, tracks: cached.tracks } : playlist);
    setHeroCoverError(false);
  }, [playlist.id, playlist.images?.[0]?.url, playlist.name, playlist.description]);

  // Synchronize dynamicTracks when a playlist is refreshed via context menu
  useEffect(() => {
    const handlePlaylistRefreshed = (e: any) => {
      const { playlistId, data } = e.detail || {};
      if (
        (playlistId === playlist.id ||
          (isLikedInitially && (playlistId === 'liked-songs' || playlistId === 'collection-tracks'))) &&
        data?.tracks?.items
      ) {
        const removedSet = getRemovedTrackIdsForPlaylist(playlist.id);
        const isNotRemoved = (t: Track) => {
          const c = (t.id || '').replace(/^spotify:track:/i, '').split('?')[0].trim();
          return !removedSet.has(t.id) && !removedSet.has(c);
        };
        const currentCustom = getSavedCustomTracks(playlist.id, isLikedInitially, user?.id);
        const customIds = new Set(currentCustom.map((t) => (t.id || '').replace(/^spotify:track:/i, '').split('?')[0].trim()));
        const filtered = (data.tracks.items || []).filter(isNotRemoved);
        const merged = deduplicateTracks([
          ...backfillAddedAtFromRemote(currentCustom.filter(isNotRemoved), filtered),
          ...filtered.filter((t: Track) => {
            const c = (t.id || '').replace(/^spotify:track:/i, '').split('?')[0].trim();
            return !customIds.has(c) && isNotRemoved(t);
          }),
        ]);
        setDynamicTracks(merged);
        setDynamicPlaylist((prev) => ({
          ...prev,
          ...data,
          tracks: { total: Math.max(data.tracks?.total || 0, merged.length), items: merged },
        }));
      }
    };
    window.addEventListener('spotifree:playlist-refreshed', handlePlaylistRefreshed);
    return () => window.removeEventListener('spotifree:playlist-refreshed', handlePlaylistRefreshed);
  }, [playlist.id, isLikedInitially, user?.id]);

  // Asynchronously resolve individual album covers for all tracks in parallel
  useEffect(() => {
    if (!dynamicTracks || dynamicTracks.length === 0) return;
    let cancelled = false;

    const playlistCover = dynamicPlaylist.images?.[0]?.url;
    resolveTrackCoversBatch(dynamicTracks, playlistCover, (updates) => {
      if (cancelled || updates.size === 0) return;
      setTrackCovers((prev) => {
        const next = { ...prev };
        updates.forEach((url, id) => {
          next[id] = url;
        });
        return next;
      });
      setDynamicTracks((prev) =>
        prev.map((track) => {
          if (updates.has(track.id)) {
            return {
              ...track,
              album: {
                ...track.album,
                id: track.album?.id || `alb-${track.id}`,
                name: track.album?.name || track.name,
                images: [{ url: updates.get(track.id)! }],
              },
            };
          }
          return track;
        })
      );
    });

    return () => {
      cancelled = true;
    };
  }, [dynamicPlaylist.id, dynamicTracks.length]);

  const [heroCoverError, setHeroCoverError] = useState(false);

  useEffect(() => {
    setHeroCoverError(false);
  }, [dynamicPlaylist.id]);

  // Spotify's "Lista" menu: order (also by clicking a column title, again to reverse it), compact
  // view and the search inside the playlist. Only the view changes, never the playlist itself;
  // playing follows what you see.
  const [sortKey, setSortKey] = useState<PlaylistSortKey>(() => loadPlaylistSort(playlist.id));
  const [sortDesc, setSortDesc] = useState(false);
  const [filterQuery, setFilterQuery] = useState('');
  const [isFilterOpen, setIsFilterOpen] = useState(false);
  const [isViewMenuOpen, setIsViewMenuOpen] = useState(false);
  const [isCompact, setIsCompact] = useState<boolean>(() => {
    try {
      return localStorage.getItem('spotifree_desktop_compact_tracks') === '1';
    } catch {
      return false;
    }
  });
  const viewMenuRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    setSortKey(loadPlaylistSort(playlist.id));
    setSortDesc(false);
    setFilterQuery('');
    setIsFilterOpen(false);
  }, [playlist.id]);
  useEffect(() => {
    if (!isViewMenuOpen) return;
    const close = (e: MouseEvent) => {
      if (viewMenuRef.current && !viewMenuRef.current.contains(e.target as Node)) setIsViewMenuOpen(false);
    };
    window.addEventListener('mousedown', close);
    return () => window.removeEventListener('mousedown', close);
  }, [isViewMenuOpen]);
  const chooseSort = (key: PlaylistSortKey, desc = false) => {
    setSortKey(key);
    setSortDesc(desc);
    savePlaylistSort(playlist.id, key);
  };
  /** Column title clicked: sort by it, a second click reverses, a third goes back to the custom order */
  const onColumnSort = (key: PlaylistSortKey) => {
    if (sortKey !== key) chooseSort(key);
    else if (!sortDesc) setSortDesc(true);
    else chooseSort('custom');
  };
  const setCompact = (v: boolean) => {
    setIsCompact(v);
    try {
      localStorage.setItem('spotifree_desktop_compact_tracks', v ? '1' : '0');
    } catch {}
  };

  const [showRemixesOnly, setShowRemixesOnly] = useState(false);
  const [artistVaultTracks, setArtistVaultTracks] = useState<Track[]>([]);
  const [isLoadingVault, setIsLoadingVault] = useState(false);

  useEffect(() => {
    setShowRemixesOnly(false);
    setArtistVaultTracks([]);
    setIsLoadingVault(false);
  }, [dynamicPlaylist.id]);

  const handleToggleRemixes = async () => {
    if (showRemixesOnly) {
      setShowRemixesOnly(false);
      return;
    }
    setShowRemixesOnly(true);
    if (artistVaultTracks.length === 0 && !isLoadingVault) {
      setIsLoadingVault(true);
      try {
        const res = await fetch(`/api/spotify/playlist/sc-vault-${encodeURIComponent(dynamicPlaylist.name)}`);
        if (res.ok) {
          const data = await res.json();
          if (Array.isArray(data?.tracks?.items) && data.tracks.items.length > 0) {
            setArtistVaultTracks(data.tracks.items);
          }
        }
      } catch {}
      setIsLoadingVault(false);
    }
  };

  // A playlist saved in the library (e.g. imported) is never shown as an artist page
  const isLibraryPlaylist = allUserPlaylists.some((p) => p.id === dynamicPlaylist.id && (p as any).type !== 'artist');
  const isArtist = !dynamicPlaylist.id.startsWith('sf-') && !isLibraryPlaylist && Boolean(
    dynamicPlaylist.description?.toLowerCase() === 'artista' ||
    (dynamicPlaylist as any).type === 'artist' ||
    (dynamicPlaylist as any).is_artist === true ||
    dynamicPlaylist.id.startsWith('art-') ||
    dynamicPlaylist.id.startsWith('artist-'));

  const tracks = useMemo(() => {
    let sourceList = dynamicTracks;
    if (isArtist && showRemixesOnly && artistVaultTracks.length > 0) {
      sourceList = artistVaultTracks;
    }
    let list = isAutomixActive && !isArtist ? sourceList : sortPlaylistTracks(sourceList, sortKey);
    if (!isAutomixActive && sortDesc && sortKey !== 'custom') list = [...list].reverse();
    const q = filterQuery.trim().toLowerCase();
    if (q) {
      list = list.filter((t) =>
        `${t.name} ${(t.artists || []).map((a) => a.name).join(' ')} ${t.album?.name || ''}`.toLowerCase().includes(q)
      );
    }
    return list;
  }, [dynamicTracks, isAutomixActive, artistVaultTracks, isArtist, showRemixesOnly, sortKey, sortDesc, filterQuery]);

  const isDJ = isAIDJPlaylist(dynamicPlaylist) || isAIDJPlaylist(playlist);

  const isLikedPlaylist =
    dynamicPlaylist.id === 'liked-songs' ||
    dynamicPlaylist.id === 'tracks' ||
    dynamicPlaylist.id.includes('collection:tracks') ||
    dynamicPlaylist.id.includes('collection-tracks') ||
    /^(canciones que te gustan|canciones que me gustan|tus me gusta|liked songs|liked tracks|saved songs|saved tracks|favoritas|favorites|my favorites|favorite songs)$/i.test(
      (dynamicPlaylist.name || '').trim()
    );

  const isFolder =
    dynamicPlaylist.id === 'nueva-carpeta' ||
    dynamicPlaylist.description?.toLowerCase().includes('listas');

  const isAlbum =
    (dynamicPlaylist as any).type === 'album' ||
    dynamicPlaylist.id.startsWith('alb-') ||
    dynamicPlaylist.id.startsWith('album-');

  const isUserCreatedPlaylist =
    !isLikedPlaylist &&
    !isAlbum &&
    !isArtist &&
    !isFolder &&
    !dynamicPlaylist.id.startsWith('37i9dQ') &&
    dynamicPlaylist.id !== '37i9dQZF1DWZdsS73T1ogG' &&
    dynamicPlaylist.id !== '37i9dQZF1DX2EiUAL7Wdfc' &&
    dynamicPlaylist.id !== 'el-nuevo-urbano' &&
    dynamicPlaylist.id !== 'miticas' &&
    dynamicPlaylist.owner?.display_name?.toLowerCase() !== 'spotify' &&
    dynamicPlaylist.owner?.id !== 'spotify' &&
    (
      (dynamicPlaylist as any).is_custom === true ||
      dynamicPlaylist.owner?.id === 'user' ||
      (user?.id && dynamicPlaylist.owner?.id === user.id) ||
      (user?.display_name && dynamicPlaylist.owner?.display_name?.toLowerCase() === user.display_name.toLowerCase())
    );

  const canManagePlaylist = !isArtist && !isAlbum && !isFolder && (isLikedPlaylist || isSavedInLibrary || isUserCreatedPlaylist);
  const canAddTracksToThisList = canManagePlaylist;

  const tracksWithPlaylistId = tracks.map((t) => ({ ...t, playlistId: playlist.id }));

  const isCurrentPlaylistPlaying =
    isPlaying && tracks.some((t) => t.id === currentTrack?.id || matchTrackId(t.id, currentTrack?.id));

  const [isClipsModalOpen, setIsClipsModalOpen] = useState(false);
  const [clipsTracks, setClipsTracks] = useState<Track[]>([]);
  const [clipsInitialIndex, setClipsInitialIndex] = useState(0);

  const _handleOpenPreview = (selectedTrack: Track, allList: Track[]) => {
    const ordered = [selectedTrack, ...allList.filter((t) => t.id !== selectedTrack.id)];
    setClipsTracks(ordered);
    setClipsInitialIndex(0);
    setIsClipsModalOpen(true);
  };
  void _handleOpenPreview;

  const isTrackLiked = (trackId: string, trackObj?: Track) => {
    if (isLikedPlaylist) return true;
    if (!trackId) return false;
    const clean = trackId.replace(/^spotify:track:/i, '').split('?')[0].trim();
    if (
      likedTrackIds.includes(trackId) ||
      likedTrackIds.includes(clean) ||
      likedTrackIds.includes(`spotify:track:${clean}`)
    ) {
      return true;
    }
    if (trackObj && trackObj.name) {
      const activeUserId = user?.id || 'active';
      const customLiked = getCustomLikedSongs(activeUserId);
      if (
        customLiked.some(
          (t) =>
            t.id === trackId ||
            t.id === clean ||
            (t.name === trackObj.name && t.artists?.[0]?.name === trackObj.artists?.[0]?.name)
        )
      ) {
        return true;
      }
    }
    return false;
  };

  const handleToggleTrackLike = (track: Track) => {
    const liked = isTrackLiked(track.id, track);
    if (liked) {
      toggleLike(track.id, track);
      if (isLikedPlaylist) {
        const clean = track.id.replace(/^spotify:track:/i, '').split('?')[0].trim();
        removeCustomLikedSong(track.id, user?.id, track);
        removeCustomLikedSong(clean, user?.id, track);
        useSpotifyDataStore.getState().removeTrackFromPlaylist('liked-songs', track.id, track);
        useSpotifyDataStore.getState().removeTrackFromPlaylist('liked-songs', clean, track);
        setDynamicTracks((prev) =>
          prev.filter((t) => {
            const tClean = (t.id || '').replace(/^spotify:track:/i, '').split('?')[0].trim();
            return (
              t.id !== track.id &&
              tClean !== clean &&
              (t.name !== track.name || t.artists?.[0]?.name !== track.artists?.[0]?.name)
            );
          })
        );
        setDynamicPlaylist((prev) => ({
          ...prev,
          tracks: {
            total: Math.max(0, (prev.tracks?.total || 1) - 1),
            items: (prev.tracks?.items || []).filter((t) => {
              const tClean = (t.id || '').replace(/^spotify:track:/i, '').split('?')[0].trim();
              return t.id !== track.id && tClean !== clean && (t.name !== track.name || t.artists?.[0]?.name !== track.artists?.[0]?.name);
            }),
          },
        }));
      }
    } else {
      openAddToPlaylistModal(track);
    }
  };

  const handlePlayAll = (overrideTracks?: Track[] | React.MouseEvent) => {
    const freshList = Array.isArray(overrideTracks) ? overrideTracks : null;
    const sourceTracks = freshList
      ? freshList.map((t) => ({ ...t, playlistId: playlist.id }))
      : tracksWithPlaylistId;
    if (!freshList && loading && tracks.length === 0) {
      pendingPlayAllRef.current = true;
      showGlobalToast('Cargando canciones de la lista...');
      return;
    }
    if (sourceTracks.length === 0) {
      showGlobalToast('La lista no tiene canciones disponibles');
      return;
    }
    const playableTracks = audioEngine.djQueue(sourceTracks.filter((t) => !isTrackIgnoredOrDisliked(t)),isAutomixActive);
    if (playableTracks.length === 0) {
      showGlobalToast('Todas las canciones de esta lista están marcadas como No me gusta');
      return;
    }
    const pState = usePlayerStore.getState();
    const cleanPlId = (playlist.id || '').replace(/^spotify:(playlist|album):/i, '').split('?')[0].trim();
    const cleanCtxId = (pState.currentContextId || '').replace(/^spotify:(playlist|album):/i, '').split('?')[0].trim();
    const sameOrMissingContext = !cleanCtxId || cleanCtxId === cleanPlId;
    const queueHasPlaylist = playableTracks.length <= 1 || pState.queue.length > 1;
    const currentMatchesPlaylist = Boolean(
      currentTrack && playableTracks.some((t) => t.id === currentTrack.id || matchTrackId(t.id, currentTrack.id))
    );
    if (currentMatchesPlaylist && sameOrMissingContext) {
      if (!queueHasPlaylist) {
        pState.syncContextQueue(playableTracks, playlist.id, dynamicPlaylist.name || playlist.name);
      }
      togglePlay();
      return;
    }
    const isShuffleActive = pState.shuffleMode !== 'off' || pState.isShuffle || shuffleMode !== 'off';
    const startTrack = pickPlaylistStartTrack(playableTracks, isShuffleActive) || playableTracks[0];
    // Pass clean un-shuffled playlist tracks as context so originalQueue is preserved for toggling shuffle off
    playTrack(startTrack, playableTracks, playlist.id, dynamicPlaylist.name || playlist.name);
  };

  const handleTrackClick = (track: Track) => {
    const playableTracks = audioEngine.djQueue(tracksWithPlaylistId.filter((t) => !isTrackIgnoredOrDisliked(t)),isAutomixActive);
    if (currentTrack?.id === track.id || matchTrackId(currentTrack?.id, track.id)) {
      const pState = usePlayerStore.getState();
      const cleanPlId = (playlist.id || '').replace(/^spotify:(playlist|album):/i, '').split('?')[0].trim();
      const cleanCtxId = (pState.currentContextId || '').replace(/^spotify:(playlist|album):/i, '').split('?')[0].trim();
      if (playableTracks.length > 1 && (pState.queue.length <= 1 || (cleanCtxId && cleanCtxId !== cleanPlId))) {
        pState.syncContextQueue(playableTracks, playlist.id, dynamicPlaylist.name || playlist.name);
      }
      togglePlay();
    } else {
      if (isTrackIgnoredOrDisliked(track)) {
        showGlobalToast('Canción marcada como No me gusta (puedes reactivarla con su icono)');
        return;
      }
      const clickedTrack = { ...track, playlistId: playlist.id };
      // Pass clean un-shuffled playlist tracks so originalQueue order is preserved and end-of-playlist is respected
      playTrack(clickedTrack, playableTracks.length > 0 ? playableTracks : [clickedTrack], playlist.id, dynamicPlaylist.name || playlist.name);
    }
  };

  const totalDurationMs = dynamicTracks.reduce((acc, t) => acc + (t.duration_ms || 0), 0);
  const totalMinutes = Math.floor(totalDurationMs / 60000);
  const totalHours = Math.floor(totalMinutes / 60);
  const remainingMinutes = totalMinutes % 60;
  const formattedDuration =
    totalHours > 0
      ? `${totalHours} h ${remainingMinutes} min`
      : `${totalMinutes} min`;

  // Determine dominant theme color with always-on vibrant atmospheric glow (never dull grey)
  const [extractedThemeColor, setExtractedThemeColor] = useState<string>(() =>
    resolveVibrantColor(
      dynamicPlaylist.id,
      dynamicPlaylist.name,
      dynamicPlaylist.color
    )
  );

  const containerRef = useRef<HTMLDivElement>(null);
  const bannerImgRef = useRef<HTMLImageElement>(null);
  const [isStickyHeaderVisible, setIsStickyHeaderVisible] = useState(false);

  const convertPhotosToBanners = useUIStore((s) => s.convertPhotosToBanners);
  const resolvedBanner = resolvePlaylistBanner(dynamicPlaylist) || undefined;
  const bannerImgUrl = resolvedBanner || (convertPhotosToBanners ? dynamicPlaylist.images?.[0]?.url : undefined);
  const hasBanner = Boolean(bannerImgUrl);

  useEffect(() => {
    const scrollParent = containerRef.current?.closest('.overflow-y-auto') || containerRef.current?.parentElement;
    if (!scrollParent) return;
    const threshold = hasBanner ? 320 : 250;
    let rafId = 0;
    let lastVisible = scrollParent.scrollTop > threshold;
    setIsStickyHeaderVisible(lastVisible);

    const syncScroll = () => {
      rafId = 0;
      const top = scrollParent.scrollTop;
      const nextVisible = top > threshold;
      if (nextVisible !== lastVisible) {
        lastVisible = nextVisible;
        setIsStickyHeaderVisible(nextVisible);
      }
      if (bannerImgRef.current && top <= 460) {
        bannerImgRef.current.style.filter = `brightness(${Math.max(0.7, 1 - top / 500).toFixed(3)})`;
        bannerImgRef.current.style.opacity = `${Math.max(0, 1 - top / 420).toFixed(3)}`;
      }
    };
    const handleScroll = () => {
      if (!rafId) rafId = requestAnimationFrame(syncScroll);
    };
    scrollParent.addEventListener('scroll', handleScroll, { passive: true });
    return () => {
      scrollParent.removeEventListener('scroll', handleScroll);
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, [hasBanner]);

  useEffect(() => {
    let cancelled = false;
    const imgUrl = isLikedPlaylist
      ? 'https://misc.scdn.co/liked-songs/liked-songs-640.jpg'
      : (hasBanner ? bannerImgUrl : (dynamicPlaylist.images?.[0]?.url || tracks[0]?.album?.images?.[0]?.url));
    if (imgUrl) {
      extractDominantColorFromImage(imgUrl).then((hex) => {
        if (!cancelled && hex) {
          setExtractedThemeColor(hex);
        }
      });
    }
    return () => {
      cancelled = true;
    };
  }, [dynamicPlaylist.id, dynamicPlaylist.images, tracks, hasBanner, bannerImgUrl]);

  const [similarArtists, setSimilarArtists] = useState<Array<{ id?: string; name: string; picture?: string | null; fans?: number }>>([]);
  const [isLoadingSimilar, setIsLoadingSimilar] = useState(false);
  const [artistDiscography, setArtistDiscography] = useState<ArtistReleaseItem[]>([]);
  const [artistPlaylists, setArtistPlaylists] = useState<ArtistPlaylistItem[]>([]);
  const [artistBio, setArtistBio] = useState<string | null>(null);
  const [showAllArtistTracks, setShowAllArtistTracks] = useState(false);

  useEffect(() => {
    setShowAllArtistTracks(false);
    if (!isArtist) {
      setSimilarArtists([]);
      setArtistDiscography([]);
      setArtistPlaylists([]);
      setArtistBio(null);
      return;
    }
    let cancelled = false;
    const cleanArtistName = resolveArtistName(dynamicPlaylist.id, dynamicPlaylist.name);
    setIsLoadingSimilar(true);

    fetch(`/api/discover?artist=${encodeURIComponent(cleanArtistName)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (cancelled || !data) return;
        if (Array.isArray(data.related)) {
          setSimilarArtists(data.related.filter((r: any) => r && r.name));
        }
        if (Array.isArray(data.discography)) {
          setArtistDiscography(mergeUnofficialArtistDiscography(data.discography, cleanArtistName, dynamicPlaylist.images?.[0]?.url));
        } else {
          setArtistDiscography(mergeUnofficialArtistDiscography([], cleanArtistName, dynamicPlaylist.images?.[0]?.url));
        }
        if (Array.isArray(data.playlists)) {
          setArtistPlaylists(data.playlists);
        } else {
          setArtistPlaylists([]);
        }
        setArtistBio(typeof data.bio === 'string' && data.bio.trim() ? data.bio.trim() : null);
      })
      .catch(() => {
        if (!cancelled) {
          setArtistDiscography(mergeUnofficialArtistDiscography([], cleanArtistName, dynamicPlaylist.images?.[0]?.url));
        }
      })
      .finally(() => {
        if (!cancelled) setIsLoadingSimilar(false);
      });

    return () => {
      cancelled = true;
    };
  }, [dynamicPlaylist.id, dynamicPlaylist.name, isArtist]);

  const fallbackDiscography = useMemo<ArtistReleaseItem[]>(() => {
    if (!isArtist || dynamicTracks.length === 0) return [];
    const seen = new Set<string>();
    const items: ArtistReleaseItem[] = [];
    for (const t of dynamicTracks) {
      const albName = t.album?.name?.trim();
      if (!albName || seen.has(albName.toLowerCase())) continue;
      seen.add(albName.toLowerCase());
      const rawAlbId = t.album?.id;
      const albId = rawAlbId ? (rawAlbId.startsWith('alb-') ? rawAlbId : `alb-${rawAlbId}`) : `alb-${albName.toLowerCase().replace(/[\s&]+/g, '-')}`;
      const cover = t.album?.images?.[0]?.url || (t.album as any)?.cover || '';
      const year = (t.album as any)?.release_date ? String((t.album as any).release_date).substring(0, 4) : undefined;
      items.push({
        id: albId,
        name: albName,
        cover,
        year,
        recordType: 'album',
      });
    }
    return items;
  }, [isArtist, dynamicTracks]);

  const fallbackArtistPlaylists = useMemo<ArtistPlaylistItem[]>(() => {
    if (!isArtist) return [];
    const name = resolveArtistName(dynamicPlaylist.id, dynamicPlaylist.name);
    const cover = dynamicPlaylist.images?.[0]?.url || dynamicTracks[0]?.album?.images?.[0]?.url || '';
    return [
      {
        id: `pl-this-is-${name.toLowerCase().replace(/[\s&]+/g, '-')}`,
        name: `This Is ${name}`,
        image: cover,
        owner: 'Spotify',
      },
      {
        id: `pl-radio-${name.toLowerCase().replace(/[\s&]+/g, '-')}`,
        name: `Radio de ${name}`,
        image: cover,
        owner: 'Spotify',
      },
    ];
  }, [isArtist, dynamicPlaylist.id, dynamicPlaylist.name, dynamicPlaylist.images, dynamicTracks]);

  const effectiveDiscography = artistDiscography.length > 0 ? artistDiscography : fallbackDiscography;
  const effectiveArtistPlaylists = artistPlaylists.length > 0 ? artistPlaylists : fallbackArtistPlaylists;

  const handlePlayDiscographyAlbum = async (item: ArtistReleaseItem) => {
    showGlobalToast(`Reproduciendo ${item.name}...`);
    try {
      const res = await fetchAlbumTracks(item.id, item.name, dynamicPlaylist.name, item.cover || undefined);
      const playableAlb = (res.tracks || []).filter((t) => !isTrackIgnoredOrDisliked(t));
      if (playableAlb.length > 0) {
        const pState = usePlayerStore.getState();
        const isShuffleActive = pState.shuffleMode !== 'off' || pState.isShuffle || shuffleMode !== 'off';
        const startTrack = pickPlaylistStartTrack(playableAlb, isShuffleActive) || playableAlb[0];
        playTrack(startTrack, playableAlb, item.id, item.name);
        return;
      }
    } catch {}
    onSelectPlaylistById?.(item.id, item.name, item.cover || undefined);
  };

  const handlePlayDiscoveredPlaylist = async (pl: ArtistPlaylistItem) => {
    showGlobalToast(`Cargando ${pl.name}...`);
    try {
      const res = await fetch(`/api/spotify/playlist/${encodeURIComponent(pl.id)}`);
      if (res.ok) {
        const data = await res.json();
        const items = (Array.isArray(data?.tracks?.items) ? data.tracks.items : []).filter((t: Track) => !isTrackIgnoredOrDisliked(t));
        if (items.length > 0) {
          const pState = usePlayerStore.getState();
          const isShuffleActive = pState.shuffleMode !== 'off' || pState.isShuffle || shuffleMode !== 'off';
          const startTrack = pickPlaylistStartTrack(items, isShuffleActive) || items[0];
          playTrack(startTrack, items, pl.id, pl.name);
          return;
        }
      }
    } catch {}
    onSelectPlaylistById?.(pl.id, pl.name, pl.image || undefined);
  };

  const themeColor = extractedThemeColor;

  const safeStickyHex = /^#[0-9a-f]{6}$/i.test(themeColor) ? themeColor : '#121212';

  if (isDJ) {
    return (
      <AIDJView
        onBack={() => setActiveMainTab('home')}
        onOpenPlayer={() => useUIStore.getState().toggleRightSidebar('now-playing')}
      />
    );
  }

  const joined=isAutomixActive&&allowMashups?audioEngine.djRows(tracks):[];
  return (
    <div ref={containerRef} className="select-none min-h-full pb-20 relative bg-[#121212]">
      {!hasBanner && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-[560px] z-0"
          style={{
            backgroundImage: `linear-gradient(180deg, ${safeStickyHex}BF 0%, ${safeStickyHex}75 36%, ${safeStickyHex}28 66%, rgba(18, 18, 18, 0) 100%)`,
          }}
        />
      )}
      {/* Sticky Compact Header on Scroll */}
      <div
        className={`sticky top-0 z-30 px-8 py-2.5 h-[58px] -mb-[58px] flex items-center justify-between transition-opacity duration-200 will-change-[opacity] ${
          isStickyHeaderVisible
            ? 'opacity-100 pointer-events-auto shadow-[0_6px_18px_rgba(0,0,0,0.45)]'
            : 'opacity-0 pointer-events-none'
        }`}
        style={{
          backgroundColor: hasBanner ? '#121212' : safeStickyHex,
          backgroundImage: hasBanner
            ? undefined
            : 'linear-gradient(180deg, rgba(18, 18, 18, 0.52) 0%, rgba(18, 18, 18, 0.68) 100%)',
        }}
      >
        <div className="flex items-center gap-4 min-w-0">
          <button
            onClick={handlePlayAll}
            className="w-11 h-11 rounded-full bg-[#1ed760] hover:scale-105 active:scale-95 shadow-md flex items-center justify-center transition-all cursor-pointer shrink-0"
            title={isCurrentPlaylistPlaying ? 'Pausar' : 'Reproducir'}
          >
            {isCurrentPlaylistPlaying ? (
              <PauseNativeIcon size={20} className="text-black" />
            ) : (
              <PlayNativeIcon size={20} className="text-black ml-0.5" />
            )}
          </button>
          <span className="text-xl font-bold text-white font-['SpotifyMixUITitle'] truncate">
            {dynamicPlaylist.name}
          </span>
        </div>
      </div>

      {/* Return button if navigated into an artist or into the remixes vault */}
      {(dynamicPlaylist.id.startsWith('sc-vault-') || isArtist) && (
        <div className="px-8 pt-4 pb-0 z-20 relative">
          <button
            type="button"
            onClick={() => {
              if (dynamicPlaylist.id.startsWith('sc-vault-')) {
                const artistName = dynamicPlaylist.name.split(':')[0].trim();
                if (artistName && onSelectPlaylistById) {
                  onSelectPlaylistById(`art-${artistName.toLowerCase().replace(/\s+/g, '-')}`, artistName);
                } else {
                  setActiveMainTab('search');
                }
              } else {
                setActiveMainTab('search');
              }
            }}
            className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-black/50 hover:bg-black/80 active:scale-95 text-white text-xs font-bold border border-white/20 transition-all cursor-pointer backdrop-blur-md shadow-md"
            title={dynamicPlaylist.id.startsWith('sc-vault-') ? 'Volver al perfil del artista' : 'Volver a la búsqueda'}
          >
            <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor">
              <path d="M11.03.47a.75.75 0 0 1 0 1.06L4.56 8l6.47 6.47a.75.75 0 1 1-1.06 1.06L2.44 8 9.97.47a.75.75 0 0 1 1.06 0" />
            </svg>
            <span>{dynamicPlaylist.id.startsWith('sc-vault-') ? 'Volver al artista' : 'Volver a la búsqueda'}</span>
          </button>
        </div>
      )}

      {hasBanner ? (
        /* Widescreen Banner Hero (Daily Mixes / Playlists with Wide Banner matching Photos 3 & 4) */
        <div
          className="w-full h-[340px] lg:h-[380px] relative overflow-hidden flex flex-col justify-end select-none"
        >
          <img
            ref={bannerImgRef}
            src={bannerImgUrl}
            alt={dynamicPlaylist.name}
            onError={handleImageError}
            className="absolute inset-0 w-full h-full object-cover object-[center_12%] pointer-events-none will-change-[opacity,filter]"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-[#121212] via-black/40 to-transparent pointer-events-none" />
          <div className="absolute inset-0 bg-gradient-to-r from-black/70 via-black/30 to-transparent pointer-events-none" />

          <div className="relative z-10 px-8 pb-6 flex flex-col justify-end gap-1.5 select-none">
            <span className="text-xs font-bold text-white uppercase tracking-wider drop-shadow">
              Lista pública
            </span>
            <h1 className="text-6xl lg:text-7xl font-black text-white tracking-tight leading-none font-['SpotifyMixUITitle'] drop-shadow-lg truncate">
              {dynamicPlaylist.name}
            </h1>
            <p className="text-sm font-semibold text-white/95 mt-1 drop-shadow line-clamp-1">
              {dynamicPlaylist.description
                ? stripHtml(dynamicPlaylist.description)
                : tracks.length > 0
                ? `${tracks
                    .slice(0, 5)
                    .map((t) => t.artists?.[0]?.name)
                    .filter(Boolean)
                    .filter((v, i, a) => a.indexOf(v) === i)
                    .slice(0, 3)
                    .join(', ')} y más`
                : ''}
            </p>
            <div className="flex items-center gap-2 text-sm text-white font-medium mt-1 flex-wrap drop-shadow">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" className="shrink-0">
                <circle cx="12" cy="12" r="12" fill="#1ed760" />
                <path
                  fill="#000000"
                  d="M17.503 17.308c-.215.353-.676.464-1.029.248-2.818-1.721-6.364-2.111-10.541-1.156-.402.092-.801-.158-.893-.56-.092-.403.158-.802.56-.894 4.571-1.045 8.493-.595 11.655 1.338.353.216.464.677.248 1.024zm1.469-3.268c-.271.44-.847.579-1.287.308-3.226-1.982-8.143-2.557-11.957-1.399-.495.15-1.017-.13-1.168-.623-.15-.495.13-1.017.623-1.168 4.358-1.322 9.776-.682 13.489 1.595.44.271.58.847.31 1.287zm.126-3.402C15.23 8.34 8.85 8.129 5.157 9.25c-.593.18-1.22-.155-1.4-.748-.18-.593.155-1.22.748-1.4C8.75 5.819 15.789 6.068 20.242 8.71c.535.317.71 1.006.393 1.54-.316.533-1.006.71-1.539.394v-.006z"
                />
              </svg>
              <span>
                Hecha para <span onClick={() => setActiveMainTab('profile')} className="font-bold hover:underline cursor-pointer">{user?.display_name || 'ti'}</span>
              </span>
              <span>•</span>
              <span>
                {tracks.length} {tracks.length === 1 ? 'canción' : 'canciones'}, {formattedDuration}
              </span>
            </div>
          </div>
        </div>
      ) : (
        /* Dynamic Reactive Hero Header with seamless transparent background blending into single gradient */
        <div className="px-8 pt-8 pb-6 flex items-end gap-6 relative z-10 overflow-hidden">
          {/* Subtle atmospheric tint (muted like Spotify desktop, never neon) */}
          <div
            className="absolute -top-24 -left-24 w-[600px] h-[600px] rounded-full pointer-events-none blur-[120px] opacity-15 z-0"
            style={{ backgroundColor: themeColor }}
          />
          <div
            className="absolute top-0 right-1/4 w-[400px] h-[300px] rounded-full pointer-events-none blur-[140px] opacity-10 z-0"
            style={{ backgroundColor: themeColor }}
          />
          {/* Cover Art 232x232 */}
          <div
            onClick={() => canManagePlaylist && openEditPlaylistModal(dynamicPlaylist)}
            className={`w-56 h-56 shrink-0 shadow-2xl ${isArtist ? 'rounded-full' : 'rounded-[4px]'} overflow-hidden bg-[#282828] relative ${
              canManagePlaylist ? 'group cursor-pointer' : ''
            }`}
            title={canManagePlaylist ? "Elegir foto" : undefined}
          >
            {isLikedPlaylist ? (
              <img
                src="https://misc.scdn.co/liked-songs/liked-songs-640.jpg"
                alt="Canciones que te gustan"
                onError={handleImageError}
                className="w-full h-full object-cover shadow-2xl"
              />
            ) : !heroCoverError && dynamicPlaylist.images?.[0]?.url && !dynamicPlaylist.images[0].url.includes('liked-songs') ? (
              <img
                src={toHDImage(dynamicPlaylist.images[0].url)}
                alt={dynamicPlaylist.name}
                onError={() => setHeroCoverError(true)}
                className="w-full h-full object-cover shadow-2xl"
              />
            ) : isArtist ? (
              <div className="w-full h-full flex items-center justify-center bg-[#282828] text-[#b3b3b3]">
                <svg width="64" height="64" viewBox="0 0 24 24" fill="currentColor">
                  <path d="M12 12c2.21 0 4-1.79 4-4s-1.79-4-4-4-4 1.79-4 4 1.79 4 4 4zm0 2c-2.67 0-8 1.34-8 4v2h16v-2c0-2.66-5.33-4-8-4z" />
                </svg>
              </div>
            ) : isFolder ? (
              <div className="w-full h-full flex items-center justify-center bg-[#282828] text-[#b3b3b3]">
                <svg width="64" height="64" viewBox="0 0 24 24" fill="currentColor">
                  <path d="M10 4H4c-1.1 0-1.99.9-1.99 2L2 18c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V8c0-1.1-.9-2-2-2h-8l-2-2z" />
                </svg>
              </div>
            ) : getAutoPlaylistCover(tracks) !== EMPTY_PLAYLIST_COVER ? (
              // No photo of its own: collage of its songs (or the first song's cover), like Spotify
              <img
                src={toHDImage(getAutoPlaylistCover(tracks))}
                alt={dynamicPlaylist.name}
                onError={handleImageError}
                className="w-full h-full object-cover shadow-2xl"
              />
            ) : (
              <div className="w-full h-full flex items-center justify-center bg-[#282828] text-[#b3b3b3]">
                <svg width="64" height="64" viewBox="0 0 24 24" fill="currentColor">
                  <path d="M12 3v10.55c-.59-.34-1.27-.55-2-.55-2.21 0-4 1.79-4 4s1.79 4 4 4 4-1.79 4-4V7h4V3h-6z" />
                </svg>
              </div>
            )}
          </div>

          {/* Metadata */}
          {isArtist ? (
            <div className="flex flex-col gap-2 min-w-0 justify-end z-10">
              <div className="flex items-center gap-2 text-white font-bold text-sm">
                <VerifiedArtistNativeIcon size={24} className="text-[#3d91f4]" />
                <span>Artista verificado</span>
              </div>
              <h1 className="text-6xl lg:text-8xl font-black text-white tracking-tight leading-none py-1 font-['SpotifyMixUITitle'] truncate">
                {dynamicPlaylist.name}
              </h1>
              <p className="text-base text-white/90 font-medium mt-2">
                {getArtistMonthlyListeners(dynamicPlaylist.name)}
              </p>
            </div>
          ) : (
            <div className="flex flex-col gap-1.5 min-w-0">
              <span className="text-xs font-bold text-white capitalize">
                {dynamicPlaylist.id.includes('37i9dQZF1DX2EiUAL7Wdfc') || dynamicPlaylist.name.toLowerCase() === 'míticas'
                  ? 'Playlist'
                  : isAlbum
                  ? 'Álbum'
                  : isFolder
                  ? 'Carpeta'
                  : 'Lista'}
              </span>
              <h1
                onClick={() => canManagePlaylist && openEditPlaylistModal(dynamicPlaylist)}
                className={`text-5xl lg:text-7xl font-black text-white tracking-tight leading-none py-1 font-['SpotifyMixUITitle'] truncate ${
                  canManagePlaylist ? 'cursor-pointer hover:underline' : ''
                }`}
              >
                {dynamicPlaylist.name}
              </h1>

              {sanitizePlaylistDescription(dynamicPlaylist.description) && (
                <p className="text-sm text-[#b3b3b3] font-normal mt-1 line-clamp-2">
                  {sanitizePlaylistDescription(dynamicPlaylist.description)}
                </p>
              )}

              {/* Single unified metadata line matching Real Spotify */}
              <div className="flex items-center gap-1.5 text-sm text-white font-normal mt-2 flex-wrap">
                {isAlbum ? (
                  <>
                    {tracks[0]?.artists?.[0]?.name && (
                      <>
                        <span
                          onClick={() => {
                            const a = tracks[0].artists?.[0];
                            if (a && onSelectPlaylistById) {
                              const artId = a.id?.startsWith('art-') ? a.id : `art-${a.name.toLowerCase().replace(/\s+/g, '-')}`;
                              onSelectPlaylistById(artId, a.name);
                            }
                          }}
                          className="font-bold text-white hover:underline cursor-pointer"
                        >
                          {tracks[0].artists[0].name}
                        </span>
                        <span>•</span>
                      </>
                    )}
                    <span className="text-white/90">
                      {loading
                        ? 'Cargando canciones...'
                        : `${tracks.length} ${tracks.length === 1 ? 'canción' : 'canciones'}, ${formattedDuration}`}
                    </span>
                  </>
                ) : dynamicPlaylist.id.includes('37i9dQZF1DX2EiUAL7Wdfc') || dynamicPlaylist.name.toLowerCase() === 'míticas' ? (
                  <>
                    <span onClick={() => setActiveMainTab('profile')} className="font-bold text-white hover:underline cursor-pointer">Spotifree</span>
                    <span>•</span>
                    <span className="text-white/90">
                      {loading
                        ? 'Cargando canciones...'
                        : `${tracks.length} ${tracks.length === 1 ? 'canción' : 'canciones'}, ${formattedDuration}`}
                    </span>
                  </>
                ) : dynamicPlaylist.name.toLowerCase().includes('mix diario') || dynamicPlaylist.id.includes('37i9dQZF1E35QYVMBRlDph') ? (
                  <>
                    <span onClick={() => setActiveMainTab('profile')} className="font-bold text-white hover:underline cursor-pointer">Hecha para {user?.display_name || 'ti'}</span>
                    <span>•</span>
                    <span className="text-white/90">
                      {loading
                        ? 'Cargando canciones...'
                        : `${tracks.length} ${tracks.length === 1 ? 'canción' : 'canciones'}, ${formattedDuration}`}
                    </span>
                  </>
                ) : (
                  <>
                    <span onClick={() => setActiveMainTab('profile')} className="flex items-center gap-1.5 font-bold text-white hover:underline cursor-pointer">
                      <SpotifyBadgeIcon size={18} />
                      <span>{dynamicPlaylist.owner?.display_name === 'Spotify' ? 'Spotifree' : (dynamicPlaylist.owner?.display_name || 'Spotifree')}</span>
                    </span>
                    {sharedCode && (
                      <>
                        <span>•</span>
                        <SharedMembersRow code={sharedCode} />
                      </>
                    )}
                    <span>•</span>
                    <span className="text-white/90">
                      {loading
                        ? 'Cargando canciones...'
                        : `${tracks.length} ${tracks.length === 1 ? 'canción' : 'canciones'}, ${formattedDuration}`}
                    </span>
                  </>
                )}
              </div>
              {dynamicPlaylist.name.toLowerCase().includes('mix diario') && (
                <p className="text-xs text-[#a7a7a7] mt-1 font-['SpotifyMixUI']">
                  Recomendaciones e impacto de la promoción
                </p>
              )}
            </div>
          )}
        </div>
      )}

      {/* Seamless Lower Container + Action Bar & Table */}
      <div className="relative z-10">
        {hasBanner && (
          <div
            aria-hidden="true"
            className="absolute inset-x-0 top-0 h-[180px] pointer-events-none z-0"
            style={{
              backgroundImage: 'linear-gradient(180deg, rgba(18, 18, 18, 0.55) 0%, #121212 100%)',
            }}
          />
        )}

      {/* Action Bar */}
      <div className="px-8 pt-6 pb-2 flex flex-col gap-4 relative z-20">
        <div className="flex items-center justify-between min-h-[56px]">
          <div className="flex items-center gap-5">
            {/* Play Button: Turntable Platter (Modo DJ) or Classic Big Green */}
            {isAutomixActive ? (
              <button
                onClick={handlePlayAll}
                className="relative w-14 h-14 rounded-full p-[2.5px] bg-[#1ed760] shadow-[0_0_20px_rgba(30,215,96,0.7)] hover:scale-106 active:scale-95 transition-all flex items-center justify-center cursor-pointer group shrink-0"
                title={isCurrentPlaylistPlaying ? 'Pausar (Modo DJ)' : 'Reproducir con transiciones DJ'}
              >
                <div className="w-full h-full rounded-full bg-[#121212] relative overflow-hidden flex items-center justify-center">
                  <div
                    className={`absolute inset-0 rounded-full ${
                      isCurrentPlaylistPlaying ? 'animate-[spin_8s_linear_infinite]' : ''
                    }`}
                    style={{
                      background:
                        'conic-gradient(from 0deg, #111111 0deg, #2a2a2a 45deg, #0d0d0d 90deg, #2a2a2a 135deg, #111111 180deg, #2a2a2a 225deg, #0d0d0d 270deg, #2a2a2a 315deg, #111111 360deg)',
                    }}
                  >
                    <div className="absolute inset-[3px] rounded-full border border-white/[0.12] pointer-events-none" />
                    <div className="absolute inset-[6px] rounded-full border border-white/[0.08] pointer-events-none" />
                    <div className="absolute inset-[9px] rounded-full border border-white/[0.06] pointer-events-none" />
                    <div className="absolute inset-[12px] rounded-full border border-white/[0.08] pointer-events-none" />
                    <div className="absolute inset-[15px] rounded-full border border-white/[0.05] pointer-events-none" />
                    <div className="absolute inset-[18px] rounded-full border border-white/[0.07] pointer-events-none" />
                  </div>
                  <div className="relative z-10 w-7 h-7 rounded-full bg-[#181818] border border-white/15 flex items-center justify-center shadow-lg pointer-events-none">
                    {isCurrentPlaylistPlaying ? (
                      <PauseNativeIcon size={16} className="text-white drop-shadow-md" />
                    ) : (
                      <PlayNativeIcon size={16} className="text-white ml-0.5 drop-shadow-md" />
                    )}
                  </div>
                </div>
              </button>
            ) : (
              <button
                onClick={handlePlayAll}
                className="w-14 h-14 rounded-full bg-[#1ed760] hover:bg-[#1fdf64] hover:scale-106 active:scale-96 shadow-lg flex items-center justify-center transition-all duration-200 cursor-pointer shrink-0"
                title={isCurrentPlaylistPlaying ? "Pausar" : "Reproducir"}
              >
                {isCurrentPlaylistPlaying ? (
                  <PauseNativeIcon size={24} className="text-black" />
                ) : (
                  <PlayNativeIcon size={24} className="text-black ml-1" />
                )}
              </button>
            )}

            {/* Small Rotating Track Cover Thumbnail (Clips Preview Trigger - available in both normal & banner mode) */}
            {tracks.length > 0 && (
              <PlaylistClipsThumbButton
                tracks={tracks}
                fallbackCover={bannerImgUrl || dynamicPlaylist.images?.[0]?.url}
                isClipsModalOpen={isClipsModalOpen}
                onOpen={() => {
                  setClipsTracks([]);
                  setIsClipsModalOpen(true);
                }}
              />
            )}

            {/* Shuffle button */}
            <button
              onClick={toggleShuffle}
              className={`p-1.5 transition-colors relative flex flex-col items-center ${
                shuffleMode !== 'off' ? 'text-[#1ed760]' : 'text-[#b3b3b3] hover:text-white'
              }`}
              title={
                shuffleMode === 'smart'
                  ? 'Aleatorio inteligente activado'
                  : shuffleMode === 'all'
                  ? 'Aleatorio activado'
                  : 'Habilitar la reproducción aleatoria'
              }
            >
              {shuffleMode === 'smart' ? (
                <SmartShuffleNativeIcon size={20} className="text-[#1ed760]" />
              ) : (
                <ShuffleNativeIcon size={20} className={shuffleMode === 'all' ? 'text-[#1ed760]' : 'text-[#b3b3b3]'} />
              )}
            </button>

            {/* DJ Mode Toggle (Automix Faders icon) */}
            <button
              onClick={handleToggleAutomix}
              className={`p-1.5 transition-all relative flex flex-col items-center hover:scale-106 active:scale-95 cursor-pointer ${
                isAutomixActive ? 'text-[#1ed760]' : 'text-[#b3b3b3] hover:text-white'
              }`}
              title={
                isAutomixActive
                  ? 'Modo DJ activado (Orden armónico, BPM y transiciones automáticas)'
                  : 'Activar Modo DJ'
              }
            >
              <AutomixNativeIcon
                size={24}
                className={isAutomixActive ? 'text-[#1ed760]' : 'text-[#b3b3b3]'}
              />
            </button>
            {isAutomixActive && allowMashups && <span role="status" className="text-[11px] leading-tight text-[#b3b3b3] max-w-[78px]">{joined.length ? joined.length+' mashup'+(joined.length===1?'':'s') : mixStatus}</span>}

            {/* Add to Library / Checkmark toggle button (+ / check) */}
            {!isLikedPlaylist && !isFolder && !isArtist && (
              <button
                onClick={handleToggleLibrary}
                className={`w-8 h-8 rounded-full flex items-center justify-center hover:scale-106 active:scale-95 transition-all cursor-pointer ${
                  isSavedInLibrary ? 'text-[#1ed760]' : 'text-[#b3b3b3] hover:text-white'
                }`}
                title={isSavedInLibrary ? "Guardada en Tu biblioteca (clic para eliminar)" : "Añadir a Tu biblioteca"}
              >
                {isSavedInLibrary ? (
                  <CheckCircleNativeIcon size={24} className="text-[#1ed760]" />
                ) : (
                  <PlusCircleNativeIcon size={24} className="text-white/80 hover:text-white" />
                )}
              </button>
            )}

            {/* Download button (↓) Real Offline */}
            <button
              onClick={handleToggleDownload}
              disabled={isDownloading}
              className={`w-8 h-8 rounded-full flex items-center justify-center transition-all cursor-pointer ${
                isDownloaded
                  ? 'text-[#1ed760]'
                  : isDownloading
                  ? 'text-[#1ed760] animate-pulse'
                  : 'text-[#b3b3b3] hover:text-white'
              }`}
              title={
                isDownloading
                  ? `Descargando (${downloadProgress.current}/${downloadProgress.total})...`
                  : isDownloaded
                  ? "Descargada sin conexión en «musica-spotifree»"
                  : "Descargar playlist completa para escuchar sin conexión"
              }
            >
              <svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor">
                <path d="M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18M1 12C1 5.925 5.925 1 12 1s11 4.925 11 11-4.925 11-11 11S1 18.075 1 12" />
                <path d="M12 6.05a1 1 0 0 1 1 1v7.486l1.793-1.793a1 1 0 1 1 1.414 1.414L12 18.364l-4.207-4.207a1 1 0 1 1 1.414-1.414L11 14.536V7.05a1 1 0 0 1 1-1" />
              </svg>
            </button>

            {/* Collaborative Playlist Control (solo visible en la barra superior cuando colaborativa está activa) */}
            {!isLikedPlaylist && !isArtist && !isAlbum && !isFolder && Boolean(sharedCode) && (
              <CollaborativePlaylistControl
                playlist={dynamicPlaylist}
                sharedCode={sharedCode}
                accentColor={hasBanner ? undefined : safeStickyHex}
              />
            )}

            {/* More options (...) */}
            <button
              onClick={(e) => {
                const rect = e.currentTarget.getBoundingClientRect();
                openContextMenu(e.clientX || rect.left, rect.bottom + 8, undefined, dynamicPlaylist.id);
              }}
              className="text-[#b3b3b3] hover:text-white hover:scale-106 transition-all p-1 cursor-pointer"
              title={isArtist ? "Más opciones del artista" : "Más opciones para esta lista"}
            >
              <svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor">
                <path d="M4.5 13.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3m15 0a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3m-7.5 0a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3" />
              </svg>
            </button>

            {/* Sincronizar canciones con Spotify (solo playlists remotas de Spotify) */}
            {!isArtist && isRemoteSyncableSpotifyPlaylist(dynamicPlaylist.id, dynamicPlaylist) && (
              <button
                onClick={handleSyncPlaylistSongs}
                disabled={isRefreshingTracks}
                className={`w-8 h-8 rounded-full flex items-center justify-center transition-all cursor-pointer ${
                  isRefreshingTracks
                    ? 'text-[#1ed760] animate-spin'
                    : 'text-[#b3b3b3] hover:text-white hover:scale-106 active:scale-95'
                }`}
                title="Sincronizar canciones con Spotify ahora"
              >
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M21.5 2v6h-6M21.34 15.57a10 10 0 1 1-.57-8.38l5.67-5.67"/>
                </svg>
              </button>
            )}

            {isArtist && (
              <button
                type="button"
                onClick={handleToggleFollowArtist}
                className={`px-4 py-1.5 rounded-full border text-white font-bold text-sm hover:scale-105 active:scale-95 transition-all cursor-pointer ${
                  isSavedInLibrary ? 'border-white/30 hover:border-white' : 'border-white/50 hover:border-white'
                }`}
              >
                {isSavedInLibrary ? 'Siguiendo' : 'Seguir'}
              </button>
            )}
          </div>

          {/* Right: search in the playlist + "Lista" menu (order and view), like Spotify */}
          {!isArtist && dynamicTracks.length > 0 && (
            <div className="flex items-center gap-2 text-sm text-[#b3b3b3]">
              <div
                className={`flex items-center h-8 rounded-[4px] transition-all duration-300 overflow-hidden ${
                  isFilterOpen || filterQuery ? 'w-56 bg-[#2a2a2a]' : 'w-8'
                }`}
              >
                <button
                  type="button"
                  onClick={() => setIsFilterOpen((v) => !v)}
                  className="w-8 h-8 shrink-0 flex items-center justify-center rounded-full hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
                  title="Buscar en la playlist"
                  aria-label="Buscar en la playlist"
                >
                  <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor">
                    <path d="M7 1.75a5.25 5.25 0 1 0 0 10.5 5.25 5.25 0 0 0 0-10.5M.25 7a6.75 6.75 0 1 1 12.096 4.12l3.184 3.185a.75.75 0 1 1-1.06 1.06L11.304 12.2A6.75 6.75 0 0 1 .25 7" />
                  </svg>
                </button>
                {(isFilterOpen || filterQuery) && (
                  <>
                    <input
                      autoFocus
                      value={filterQuery}
                      onChange={(e) => setFilterQuery(e.target.value)}
                      onBlur={() => !filterQuery && setIsFilterOpen(false)}
                      onKeyDown={(e) => {
                        if (e.key === 'Escape') {
                          setFilterQuery('');
                          setIsFilterOpen(false);
                        }
                      }}
                      placeholder="Buscar en la playlist"
                      className="flex-1 min-w-0 bg-transparent text-[13px] text-white placeholder-[#a7a7a7] outline-none pr-1"
                    />
                    {filterQuery && (
                      <button
                        type="button"
                        onClick={() => setFilterQuery('')}
                        className="p-1 text-[#b3b3b3] hover:text-white transition-colors cursor-pointer mr-1 shrink-0"
                        title="Borrar búsqueda"
                        aria-label="Borrar búsqueda"
                      >
                        <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor">
                          <path d="M2.47 2.47a.75.75 0 0 1 1.06 0L8 6.94l4.47-4.47a.75.75 0 1 1 1.06 1.06L9.06 8l4.47 4.47a.75.75 0 0 1-1.06 1.06L8 9.06l-4.47 4.47a.75.75 0 0 1-1.06-1.06L6.94 8 2.47 3.53a.75.75 0 0 1 0-1.06z" />
                        </svg>
                      </button>
                    )}
                  </>
                )}
              </div>

              <div className="relative" ref={viewMenuRef}>
                <button
                  type="button"
                  onClick={() => setIsViewMenuOpen((v) => !v)}
                  className="flex items-center gap-2 h-8 px-2 font-semibold hover:text-white transition-colors cursor-pointer"
                  aria-haspopup="menu"
                  aria-expanded={isViewMenuOpen}
                >
                  <span>{sortKey === 'custom' ? (isCompact ? 'Compacta' : 'Lista') : PLAYLIST_SORTS.find((s) => s.id === sortKey)?.label}</span>
                  {isCompact ? (
                    <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor">
                      <path d="M15.5 13.5H.5V12h15zm0-4.75H.5v-1.5h15zm0-4.75H.5V2.5h15z" />
                    </svg>
                  ) : (
                    <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor">
                      <path d="M15 14.5H5V13h10zm0-5.75H5v-1.5h10zM15 3H5V1.5h10zM3 3H1V1.5h2zm0 11.5H1V13h2zm0-5.75H1v-1.5h2z" />
                    </svg>
                  )}
                </button>
                {isViewMenuOpen && (
                  <div role="menu" className="absolute right-0 top-9 z-50 w-56 p-1 rounded-[4px] bg-[#282828] shadow-[0_16px_24px_rgba(0,0,0,0.3),0_6px_8px_rgba(0,0,0,0.2)] text-[13px]">
                    <p className="px-3 pt-2.5 pb-1 text-[11px] font-bold text-[#b3b3b3]">Ordenar por</p>
                    {PLAYLIST_SORTS.map((s) => (
                      <button
                        key={s.id}
                        role="menuitemradio"
                        aria-checked={sortKey === s.id}
                        onClick={() => {
                          if (sortKey === s.id && s.id !== 'custom') setSortDesc((d) => !d);
                          else chooseSort(s.id);
                        }}
                        className={`w-full flex items-center justify-between px-3 py-2.5 rounded-[2px] hover:bg-[#3e3e3e] text-left cursor-pointer ${
                          sortKey === s.id ? 'text-[#1ed760]' : 'text-white/90'
                        }`}
                      >
                        <span>{s.label}</span>
                        {sortKey === s.id && (
                          <span className="flex items-center gap-1.5">
                            {s.id !== 'custom' && (
                              <svg width="12" height="12" viewBox="0 0 16 16" fill="currentColor" style={{ transform: sortDesc ? 'rotate(180deg)' : undefined }}>
                                <path d="M.47 11.03a.75.75 0 0 0 1.06 0L8 4.56l6.47 6.47a.75.75 0 1 0 1.06-1.06L8 2.44.47 9.97a.75.75 0 0 0 0 1.06" />
                              </svg>
                            )}
                            <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor">
                              <path d="M15.53 2.47a.75.75 0 0 1 0 1.06L4.907 14.153.47 9.716a.75.75 0 0 1 1.06-1.06l3.377 3.376L14.47 2.47a.75.75 0 0 1 1.06 0" />
                            </svg>
                          </span>
                        )}
                      </button>
                    ))}
                    <div className="h-px bg-white/10 mx-2 my-1" />
                    <p className="px-3 pt-2 pb-1 text-[11px] font-bold text-[#b3b3b3]">Ver como</p>
                    {[
                      { v: true, label: 'Compacta' },
                      { v: false, label: 'Lista' },
                    ].map((o) => (
                      <button
                        key={o.label}
                        role="menuitemradio"
                        aria-checked={isCompact === o.v}
                        onClick={() => setCompact(o.v)}
                        className={`w-full flex items-center justify-between px-3 py-2.5 rounded-[2px] hover:bg-[#3e3e3e] text-left cursor-pointer ${
                          isCompact === o.v ? 'text-[#1ed760]' : 'text-white/90'
                        }`}
                      >
                        <span>{o.label}</span>
                        {isCompact === o.v && (
                          <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor">
                            <path d="M15.53 2.47a.75.75 0 0 1 0 1.06L4.907 14.153.47 9.716a.75.75 0 0 1 1.06-1.06l3.377 3.376L14.47 2.47a.75.75 0 0 1 1.06 0" />
                          </svg>
                        )}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Track List Table */}
      <div className="px-8 relative z-10">
        {isArtist && (
          <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
            <h2 className="text-2xl font-black text-white font-['SpotifyMixUITitle']">
              {showRemixesOnly ? 'Remixes, Leaks y Slowed' : 'Populares'}
            </h2>
            <button
              type="button"
              onClick={handleToggleRemixes}
              className={`px-4 py-1.5 rounded-full text-xs font-bold transition-all cursor-pointer shadow-sm ${
                showRemixesOnly
                  ? 'bg-[#1ed760] text-black shadow-md'
                  : 'bg-white/10 hover:bg-white/20 text-white border border-white/15'
              }`}
              title="Filtrar remixes, inéditas y versiones alternativas"
            >
              <span>{isLoadingVault ? 'Cargando remixes...' : 'Remixes, Leaks y Slowed'}</span>
            </button>
          </div>
        )}
        {/* Table Header - Only rendered when tracks exist */}
        {tracks.length > 0 && (
          <div
            className={`grid ${
              isAutomixActive
                ? 'grid-cols-[20px_4fr_2.5fr_100px_90px_2fr_minmax(80px,1fr)]'
                : 'grid-cols-[20px_4fr_3fr_2fr_minmax(80px,1fr)]'
            } gap-4 px-4 py-2 border-b border-white/10 text-xs font-semibold text-[#b3b3b3] uppercase tracking-wider mb-2`}
          >
            <span>#</span>
            <SortHeader label="Título" active={sortKey === 'title'} desc={sortDesc} onClick={() => onColumnSort('title')} />
            <SortHeader label="Álbum" active={sortKey === 'album'} desc={sortDesc} onClick={() => onColumnSort('album')} />
            {isAutomixActive && <span>BPM</span>}
            {isAutomixActive && <span>Tono</span>}
            <SortHeader label="Fecha en la que se añadió" active={sortKey === 'added'} desc={!sortDesc} onClick={() => onColumnSort('added')} />
            <div className="flex items-center justify-end gap-3 pr-4">
              <div className="w-10 flex items-center justify-end">
                <SortHeader
                  label={<ClockIcon size={16} />}
                  title="Duración"
                  active={sortKey === 'duration'}
                  desc={sortDesc}
                  onClick={() => onColumnSort('duration')}
                />
              </div>
              <span className="w-6 shrink-0" aria-hidden="true" />
            </div>
          </div>
        )}

        {/* Skeleton Loader while loading */}
        {loading && tracks.length === 0 && (
          <div className="space-y-3 py-4">
            {[1, 2, 3, 4, 5, 6, 7, 8].map((n) => (
              <div key={n} className="flex items-center gap-4 px-4 py-2">
                <div className="w-4 h-4 spf-skeleton rounded" />
                <div className="w-10 h-10 spf-skeleton rounded" />
                <div className="flex-1 space-y-2">
                  <div className="w-1/3 h-3 spf-skeleton rounded-full" />
                  <div className="w-1/4 h-2 spf-skeleton rounded-full" />
                </div>
                <div className="w-1/4 h-3 spf-skeleton rounded-full" />
                <div className="w-12 h-3 spf-skeleton rounded-full" />
              </div>
            ))}
          </div>
        )}

        {/* Offline State when tracks.length === 0 and not loading due to no connection */}
        {!loading && tracks.length === 0 && ((typeof navigator !== 'undefined' && navigator.onLine === false) || networkError) ? (
          <div className="py-16 flex flex-col items-center justify-center text-center max-w-lg mx-auto px-4">
            <div className="w-20 h-20 rounded-full bg-[#282828] flex items-center justify-center text-[#b3b3b3] mb-5 shadow-inner">
              <svg width="36" height="36" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <line x1="1" y1="1" x2="23" y2="23" />
                <path d="M16.72 11.06A10.94 10.94 0 0 1 19 12.55" />
                <path d="M5 12.55a10.94 10.94 0 0 1 5.17-2.39" />
                <path d="M10.71 5.05A16 16 0 0 1 22.58 9" />
                <path d="M1.42 9a15.91 15.91 0 0 1 4.7-2.88" />
                <path d="M8.53 16.11a6 6 0 0 1 6.95 0" />
                <line x1="12" y1="20" x2="12.01" y2="20" />
              </svg>
            </div>
            <h2 className="text-2xl font-black text-white font-['SpotifyMixUITitle'] mb-2">
              {navigator.onLine === false ? 'Sin conexión a Internet' : 'No se pudieron cargar las canciones'}
            </h2>
            <p className="text-sm text-[#b3b3b3] leading-relaxed mb-6 max-w-md">
              {navigator.onLine === false ? 'No se han podido cargar las canciones de esta playlist porque no tienes conexión de red o Wi-Fi. Comprueba tu conexión a Internet o escucha tu música descargada.' : 'Inténtalo de nuevo o comprueba si tienes acceso a este contenido.'}
            </p>
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => setReloadCounter((c) => c + 1)}
                className="px-6 py-2.5 rounded-full bg-white hover:bg-white/90 text-black text-xs font-black uppercase tracking-wider transition-all hover:scale-105 active:scale-95 cursor-pointer shadow-lg"
              >
                Reintentar
              </button>
              <button
                type="button"
                onClick={() => setActiveMainTab('home')}
                className="px-5 py-2.5 rounded-full border border-white/20 hover:border-white text-white text-xs font-bold transition-all hover:scale-105 active:scale-95 cursor-pointer"
              >
                Ir a inicio
              </button>
            </div>
          </div>
        ) : !loading && tracks.length === 0 && (
          <div className="py-12 flex flex-col items-center justify-center text-center max-w-xl mx-auto">
            {filterQuery.trim() ? (
              <div className="space-y-3">
                <h3 className="text-xl font-bold text-white font-['SpotifyMixUITitle']">
                  No se han encontrado resultados para «{filterQuery.trim()}»
                </h3>
                <p className="text-sm text-[#b3b3b3] max-w-md mx-auto">
                  Comprueba que las palabras estén bien escritas o utiliza otras palabras clave.
                </p>
                <button
                  type="button"
                  onClick={() => setFilterQuery('')}
                  className="mt-2 px-4 py-1.5 rounded-full bg-white/10 hover:bg-white/20 text-white text-xs font-bold transition-all cursor-pointer"
                >
                  Borrar búsqueda
                </button>
              </div>
            ) : isLikedPlaylist ? (
              <div className="space-y-4">
                <div className="w-16 h-16 rounded-full bg-[#282828] flex items-center justify-center text-white/50 mx-auto shadow-inner">
                  <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z" />
                  </svg>
                </div>
                <h2 className="text-2xl font-black text-white font-['SpotifyMixUITitle']">
                  Las canciones que te gusten aparecerán aquí
                </h2>
                <p className="text-sm text-[#b3b3b3] max-w-md mx-auto">
                  Guarda canciones haciendo clic en el icono del corazón mientras escuchas música en Spotifree o búscalas abajo para añadirlas.
                </p>
                <div className="p-3.5 bg-[#181818] border border-white/10 rounded-xl text-xs text-[#a7a7a7] text-left space-y-1.5 shadow">
                  <div className="flex items-center gap-2 font-bold text-white">
                    <svg width="15" height="15" viewBox="0 0 16 16" fill="#1ed760">
                      <path d="M8 0a8 8 0 1 0 0 16A8 8 0 0 0 8 0m.75 4.5v5h-1.5v-5zm0 6.5v1.5h-1.5V11z"/>
                    </svg>
                    <span>Colección privada en Spotify</span>
                  </div>
                  <p className="text-[12px] text-[#b3b3b3] leading-relaxed">
                    Tu lista de <em>«Canciones que te gustan»</em> es una colección personal privada y protegida en Spotify, por lo que no es accesible a través de listas públicas. Utiliza el buscador interactivo de abajo para añadir tus canciones y crear tu lista personalizada en Spotifree.
                  </p>
                </div>
              </div>
            ) : (
              <div className="space-y-4">
                <div className="w-16 h-16 rounded-full bg-[#282828] flex items-center justify-center text-white/50 mx-auto shadow-inner">
                  <svg width="32" height="32" viewBox="0 0 24 24" fill="currentColor">
                    <path d="M12 3v10.55c-.59-.34-1.27-.55-2-.55-2.21 0-4 1.79-4 4s1.79 4 4 4 4-1.79 4-4V7h4V3h-6z" />
                  </svg>
                </div>
                <h2 className="text-2xl font-black text-white font-['SpotifyMixUITitle']">
                  Esta lista está vacía
                </h2>
                <p className="text-sm text-[#b3b3b3] max-w-md mx-auto">
                  Busquemos algo para tu lista para que puedas empezar a escuchar música.
                </p>
                {((dynamicPlaylist.id || playlist.id || '').startsWith('imported-') || /importad|soundcloud/i.test(dynamicPlaylist.description || '')) && (
                  <div className="pt-3 max-w-md mx-auto space-y-2">
                    <p className="text-xs text-[#a7a7a7]">
                      Si la importaste desde otro dispositivo (por ejemplo SoundCloud en el móvil), pega aquí su enlace para cargar sus canciones ahora:
                    </p>
                    <div className="flex items-center gap-2">
                      <input
                        type="url"
                        value={reimportUrl}
                        onChange={(e) => setReimportUrl(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') void handleReimportFromUrl();
                        }}
                        placeholder="https://soundcloud.com/.../sets/..."
                        disabled={isReimporting}
                        className="flex-1 px-3 py-2 rounded-full bg-[#242424] border border-white/10 text-xs text-white placeholder:text-white/40 outline-none focus:border-white/30"
                      />
                      <button
                        type="button"
                        onClick={() => void handleReimportFromUrl()}
                        disabled={!reimportUrl.trim() || isReimporting}
                        className="px-4 py-2 rounded-full bg-[#1ed760] hover:bg-[#1fdf64] text-black text-xs font-bold transition-all cursor-pointer disabled:opacity-45 shrink-0"
                      >
                        {isReimporting ? 'Cargando...' : 'Cargar canciones'}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* Track Rows */}
        {tracks.length > 0 && (
          <div className="space-y-0.5">
            {(isArtist && !showAllArtistTracks && !showRemixesOnly && !filterQuery.trim() ? tracks.slice(0, 5) : tracks).map((track, index) => {
              const mix = joined.find(r => r.position === index);
              const hidden = joined.some(r => r.other === index);
              const partner = mix ? tracks[mix.other] : undefined;
              const rowTitle = partner ? (mix && mix.duration<90000?'Mashup corto · ':'Mashup · ') + track.name + ' × ' + partner.name : track.name;
              const playRow = () => handleTrackClick(mix?.audio ?? track);
              const isThisTrackPlaying = isPlaying && currentTrack?.id === (mix?.audio.id ?? track.id);
              const isThisTrackSelected = currentTrack?.id === (mix?.audio.id ?? track.id);
              const isLiked = isTrackLiked(track.id, track);
              const isDisliked = isTrackIgnoredOrDisliked(track);

              const cleanId = (track.id || '').replace(/^spotify:track:/i, '').split('?')[0].trim();
              const feat: AudioFeature =
                (isAutomixActive ? undefined : audioFeatures[cleanId]) || resolveClientSideRealFeature(cleanId, track.name, track.artists?.[0]?.name);

              return (
                <React.Fragment key={`${track.id}-${index}`}>
                  {!hidden && <div
                    data-testid="track-row"
                    onPointerDown={event=>{
                      if (!event.isPrimary || event.button!==0 || mix || isDisliked ||
                          (event.target as Element).closest('button,a,[role="button"]') ||
                          !useSpotifyDataStore.getState().isAuthenticated) return;
                      audioEngine.primeSelection(track,playlist.id);
                    }}
                    onClick={() => playRow()}
                    onMouseEnter={() => setHoveredShortcutTrack(track, dynamicPlaylist.id)}
                    onMouseLeave={() => setHoveredShortcutTrack(null)}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      openContextMenu(e.clientX, e.clientY, track.id, dynamicPlaylist.id);
                    }}
                    className={`track-row-contain grid ${
                      isAutomixActive
                        ? 'grid-cols-[20px_4fr_2.5fr_100px_90px_2fr_minmax(80px,1fr)]'
                        : 'grid-cols-[20px_4fr_3fr_2fr_minmax(80px,1fr)]'
                    } gap-4 px-4 ${isCompact ? 'py-1' : 'py-2'} rounded-md hover:bg-white/10 cursor-pointer items-center transition-colors group ${
                      isThisTrackSelected ? 'bg-white/10' : ''
                    }`}
                  >
                    {/* Index / Play / Pause / Equalizer */}
                    <div className="flex items-center justify-center text-sm font-normal text-[#b3b3b3] w-5">
                      {isThisTrackPlaying ? (
                        <>
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              playRow();
                            }}
                            className="hidden group-hover:flex text-white hover:scale-110 transition-transform items-center justify-center"
                            title="Pausar"
                          >
                            <PauseNativeIcon size={14} className="text-white" />
                          </button>
                          <div className="flex group-hover:hidden w-4 h-4 items-end justify-center gap-[2.5px] pb-0.5" title="Reproduciendo">
                            <span className="w-[2.5px] bg-[#1ed760] rounded-full animate-spotify-eq-1" />
                            <span className="w-[2.5px] bg-[#1ed760] rounded-full animate-spotify-eq-2" />
                            <span className="w-[2.5px] bg-[#1ed760] rounded-full animate-spotify-eq-3" />
                          </div>
                        </>
                      ) : (
                        <>
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              playRow();
                            }}
                            className="hidden group-hover:flex text-white hover:scale-110 transition-transform items-center justify-center"
                            title={`Reproducir ${rowTitle}`}
                          >
                            <PlayNativeIcon size={14} className="text-white ml-0.5" />
                          </button>
                          <span className="group-hover:hidden font-['SpotifyMixUI'] tabular-nums text-xs">
                            {index + 1 - joined.filter(r => r.other < index).length}
                          </span>
                        </>
                      )}
                    </div>

                    {/* Track Title + Artists */}
                    <div className={`flex items-center gap-3 min-w-0 pr-2 ${isDisliked ? 'opacity-55' : ''}`}>
                      {(!isCompact || partner) && (
                        <TrackArtwork
                          src={trackCovers[track.id] || getTrackCoverUrl(track, dynamicPlaylist.images?.[0]?.url)}
                          alt={rowTitle}
                          size={40}
                          className="w-10 h-10 rounded shrink-0 object-cover shadow"
                        />
                      )}
                      {partner && <div className="flex items-center gap-1 shrink-0 -ml-2">
                        <button type="button" aria-label="Editar mezcla" className="text-[#b3b3b3] hover:text-white px-1"
                          onClick={e => {e.stopPropagation(); setTransitionModalPair({trackA:track,trackB:partner});}}>+</button>
                        <TrackArtwork src={trackCovers[partner.id] || getTrackCoverUrl(partner, dynamicPlaylist.images?.[0]?.url)} alt={partner.name} size={40}
                          className="w-10 h-10 rounded shrink-0 object-cover" />
                      </div>}
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 min-w-0">
                          <p
                            className={`text-sm font-semibold truncate ${
                              isThisTrackPlaying ? 'text-[#1ed760]' : isDisliked ? 'text-[#a7a7a7] line-through decoration-white/30' : 'text-white'
                            }`}
                          >
                            {rowTitle}
                          </p>
                          {isDisliked && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                undoNotInterested(track);
                                useLabsStore.getState().clearTrackDislike(track);
                                showGlobalToast('Podremos volver a ponértela');
                              }}
                              title="Canción marcada como No me gusta (clic para reactivar)"
                              aria-label="Canción marcada como No me gusta"
                              className="inline-flex items-center justify-center w-4 h-4 rounded-full bg-[#ff5c5c]/20 text-[#ff5c5c] hover:bg-[#ff5c5c]/30 shrink-0 cursor-pointer transition-colors"
                            >
                              <svg width="10" height="10" viewBox="0 0 24 24" fill="currentColor">
                                <path d="M10 15v4a3 3 0 0 0 3 3l4-9V2H5.72a2 2 0 0 0-2 1.7l-1.38 9a2 2 0 0 0 2 2.3zm7-13h3a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2h-3" />
                              </svg>
                            </button>
                          )}
                          {track.scVariant && track.scVariant !== 'official_like' && track.scVariantLabel && (
                            <span className="shrink-0 rounded-[2px] px-1.5 py-0.5 text-[9px] font-semibold bg-white/10 text-[#b3b3b3]">
                              {track.scVariantLabel}
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-[#b3b3b3] truncate mt-0.5 group-hover:text-white transition-colors flex items-center">
                          {isExplicitTrack(track) && <ExplicitBadge />}
                          {sharedCode && (
                            <span className="inline-flex align-[-2px] mr-1.5">
                              <AddedByAvatar members={sharedMembers} track={track} />
                            </span>
                          )}
                          <span className="truncate">
                            {(() => {
                              const parsed = parseTrackArtists(partner ? [...track.artists, ...partner.artists] : track.artists);
                              return parsed.map((a, aIdx) => (
                                <span
                                  key={`${track.id}-art-${aIdx}`}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    if (onSelectPlaylistById) {
                                      const artId = a.id?.startsWith('art-')
                                        ? a.id
                                        : `art-${(a.name || '').toLowerCase().replace(/[\s&]+/g, '-')}`;
                                      onSelectPlaylistById(artId, a.name);
                                    }
                                  }}
                                  className="hover:underline hover:text-white cursor-pointer"
                                >
                                  {a.name}
                                  {aIdx < parsed.length - 1 ? ', ' : ''}
                                </span>
                              ));
                            })()}
                          </span>
                        </p>
                      </div>
                    </div>

                    {/* Album Name */}
                    <div
                      onClick={(e) => {
                        const albName = track.album?.name || dynamicPlaylist.name;
                        if (albName && onSelectPlaylistById) {
                          e.stopPropagation();
                          const rawAlbId = track.album?.id || `alb-name-${encodeURIComponent(albName)}`;
                          const albId = rawAlbId.startsWith('alb-') || rawAlbId.startsWith('album-') ? rawAlbId : `alb-${rawAlbId}`;
                          const albCover = track.album?.images?.[0]?.url;
                          onSelectPlaylistById(albId, albName, albCover);
                        }
                      }}
                      className="text-xs text-[#b3b3b3] truncate group-hover:text-white hover:underline cursor-pointer transition-colors"
                      title={track.album?.name || dynamicPlaylist.name}
                    >
                      {track.album?.name || dynamicPlaylist.name}
                    </div>

                    {/* BPM Column (Modo DJ) */}
                    {isAutomixActive && (
                      <div className="text-xs text-[#a7a7a7] font-['SpotifyMixUI'] tabular-nums font-medium">
                        {bpmLabel(feat)} bpm
                      </div>
                    )}

                    {/* Camelot Tonalidad Badge (Modo DJ) */}
                    {isAutomixActive && (
                      <div className="flex items-center">
                        <span
                          className="px-2 py-0.5 rounded-[4px] text-[10px] font-black uppercase tracking-tight font-['SpotifyMixUI']"
                          style={{
                            backgroundColor: feat?.color || '#cfa23e',
                            color: feat?.textColor || '#000000',
                          }}
                        >
                          {feat?.camelot || '—'}
                        </span>
                      </div>
                    )}

                    {/* Date Added */}
                    <div className="text-sm text-[#b3b3b3] truncate">
                      {formatAddedAt(track.added_at)}
                    </div>

                    {/* Duration, Spotify Checkmark/Plus, and 3-Dots Menu */}
                    <div className="flex items-center justify-end gap-3 text-xs text-[#b3b3b3] pr-4">
                      {/* Like status: Spotify Green Checkmark if liked, + in circle on hover if not liked */}
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          handleToggleTrackLike(track);
                        }}
                        className={`transition-all cursor-pointer ${
                          isLiked
                            ? 'text-[#1ed760] opacity-100 hover:scale-110 active:scale-95'
                            : 'text-[#b3b3b3] hover:text-white opacity-0 group-hover:opacity-100 hover:scale-110 active:scale-95'
                        }`}
                        title={
                          isLiked
                            ? (isLikedPlaylist ? "Eliminar de Canciones que te gustan" : "Guardada en Canciones que te gustan (clic para quitar)")
                            : "Añadir a playlist"
                        }
                      >
                        {isLiked ? (
                          <CheckCircleNativeIcon size={16} className="text-[#1ed760]" />
                        ) : (
                          <PlusCircleNativeIcon size={16} className="text-[#b3b3b3] hover:text-white" />
                        )}
                      </button>

                      {/* Download status / trigger */}
                      {downloadingTrackIds.has(cleanId) ? (
                        <div className="w-4 h-4 border-2 border-white/20 border-t-[#1ed760] rounded-full animate-spin shrink-0" title="Descargando audio para modo avión..." />
                      ) : downloadedTrackIds.has(cleanId) ? (
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            handleToggleTrackDownload(track);
                          }}
                          className="text-[#1ed760] hover:scale-110 active:scale-95 transition-transform shrink-0 cursor-pointer"
                          title="Descargada en este dispositivo (Modo avión). Clic para eliminar."
                        >
                          <DownloadActiveCircleNativeIcon size={16} className="text-[#1ed760]" />
                        </button>
                      ) : (
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            handleToggleTrackDownload(track);
                          }}
                          className="text-[#b3b3b3] hover:text-white hover:scale-110 active:scale-95 transition-all shrink-0 cursor-pointer opacity-0 group-hover:opacity-100"
                          title="Descargar para escuchar sin conexión (Modo avión)"
                        >
                          <DownloadCircleNativeIcon size={16} className="text-[#b3b3b3] hover:text-white" />
                        </button>
                      )}

                      <span className="font-['SpotifyMixUI'] tabular-nums w-10 text-right">
                        {formatDuration(mix?.duration ?? track.duration_ms)}
                      </span>

                      {/* 3-dots button on hover */}
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          openContextMenu(e.clientX, e.clientY, track.id, dynamicPlaylist.id);
                        }}
                        className="p-1 text-[#b3b3b3] hover:text-white transition-opacity opacity-0 group-hover:opacity-100"
                        title="Más opciones de la canción"
                      >
                        <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor">
                          <path d="M3 8a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0zm6.5 0a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0zM16 8a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0z" />
                        </svg>
                      </button>
                    </div>
                  </div>}

                  {/* DJ Transition Connector between tracks */}
                  {isAutomixActive && !hidden && !partner && index < tracks.length - 1 && (() => {
                    const nextTrack = tracks[index + 1];
                    // Same plan the live mix and the editor use
                    const plannedTrans = djTransitionService.getPlannedTransition(track, nextTrack);
                    if (plannedTrans.syncRate && plannedTrans.volumeEnvelope === 'superposicion') {
                      return <PlaylistFusion a={track} b={nextTrack} bars={plannedTrans.compases}
                        detail={plannedTrans.reason || 'Editar fusión'}
                        onEdit={() => setTransitionModalPair({ trackA: track, trackB: nextTrack })} />;
                    }
                    const smartTrans = {
                      title: plannedTrans.title || mixStyleName(mixStyleOf(plannedTrans)),
                      detail: plannedTrans.reason || plannedTrans.detail || '',
                    };

                    return (
                      <div className="relative pl-14 py-1 flex items-center my-0.5">
                        <div className="absolute left-[36px] top-0 bottom-0 w-[1.5px] bg-white/15" />
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            setTransitionModalPair({
                              trackA: track,
                              trackB: nextTrack,
                            });
                          }}
                          className="relative z-10 h-7 px-3 rounded-[6px] bg-[#222222] hover:bg-[#2a2a2a] active:bg-[#333333] border border-white/10 flex items-center gap-2 cursor-pointer shadow-sm transition-all group"
                          title={`Editar transición DJ: ${smartTrans.detail || ''}`}
                        >
                          <div className="w-3.5 h-3.5 rounded-[3px] bg-[#1ed760] flex items-center justify-center text-black text-[9px] font-black group-hover:scale-105 transition-transform">
                            ✦
                          </div>
                          <span className="text-xs font-semibold text-white tracking-tight">
                            {smartTrans.title || 'Automática'}
                          </span>
                          <span className="text-white/60 text-xs font-bold leading-none">
                            ›
                          </span>
                        </button>
                      </div>
                    );
                  })()}
                </React.Fragment>
              );
            })}
            {isArtist && !showRemixesOnly && !filterQuery.trim() && tracks.length > 5 && (
              <div className="pt-2 px-4">
                <button
                  type="button"
                  onClick={() => setShowAllArtistTracks((v) => !v)}
                  className="text-xs font-bold text-[#b3b3b3] hover:text-white cursor-pointer transition-colors"
                >
                  {showAllArtistTracks ? 'Mostrar menos' : 'Ver más'}
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Artist Discography & Featuring Playlists Shelves - Only on Artist Profiles */}
      {isArtist && (
        <>
          <DesktopArtistDiscographySection
            items={effectiveDiscography}
            isLoading={isLoadingSimilar && effectiveDiscography.length === 0}
            onSelectAlbum={(item) => onSelectPlaylistById?.(item.id, item.name, item.cover || undefined)}
            onPlayAlbum={handlePlayDiscographyAlbum}
          />
          <DesktopArtistPlaylistsSection
            artistName={dynamicPlaylist.name}
            playlists={effectiveArtistPlaylists}
            onSelectPlaylist={(pl) => onSelectPlaylistById?.(pl.id, pl.name, pl.image || undefined)}
            onPlayPlaylist={handlePlayDiscoveredPlaylist}
          />
        </>
      )}

      {/* Similar Artists Shelf ("Fans también escuchan") - Only on Artist Profiles */}
      {isArtist && (similarArtists.length > 0 || isLoadingSimilar) && (
        <div className="px-8 pt-10 pb-12 mt-6 border-t border-white/10 relative group/fans">
          <div className="flex items-center justify-between mb-5">
            <h2 className="text-2xl font-black text-white font-['SpotifyMixUITitle']">
              Fans también escuchan
            </h2>
          </div>

          <div className="flex items-start gap-5 overflow-x-auto pb-4 pt-1 -mx-2 px-2 scroll-smooth no-scrollbar">
            {isLoadingSimilar && similarArtists.length === 0
              ? [1, 2, 3, 4, 5, 6].map((idx) => (
                  <div key={`skeleton-art-${idx}`} className="w-[180px] min-w-[180px] shrink-0 p-4 rounded-lg bg-[#181818] animate-pulse flex flex-col items-center">
                    <div className="w-32 h-32 rounded-full bg-[#282828] mb-3" />
                    <div className="h-4 w-20 bg-[#282828] rounded mb-2" />
                    <div className="h-3 w-12 bg-[#282828] rounded" />
                  </div>
                ))
              : similarArtists.map((relArtist) => {
                  const artId = relArtist.id ? `art-${relArtist.id}` : `art-${relArtist.name.toLowerCase().replace(/[\s&]+/g, '-')}`;
                  const formattedFans = relArtist.fans && relArtist.fans > 1000
                    ? relArtist.fans >= 1000000
                      ? `${(relArtist.fans / 1000000).toFixed(1)} M oyentes`
                      : `${Math.round(relArtist.fans / 1000)} mil oyentes`
                    : 'Artista';

                  return (
                    <div
                      key={artId}
                      onClick={() => onSelectPlaylistById?.(artId, relArtist.name, relArtist.picture || undefined)}
                      className="w-[180px] min-w-[180px] shrink-0 p-4 rounded-lg bg-[#181818] hover:bg-[#282828] transition-all cursor-pointer group flex flex-col items-center text-center shadow-md hover:shadow-xl relative"
                    >
                      <div className="w-32 h-32 rounded-full overflow-hidden mb-3 relative shadow-lg bg-[#242424] flex items-center justify-center">
                        {relArtist.picture ? (
                          <img
                            src={relArtist.picture}
                            alt={relArtist.name}
                            className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                            loading="lazy"
                          />
                        ) : (
                          <div className="w-full h-full rounded-full bg-gradient-to-tr from-[#5018f0] to-[#1ed760] flex items-center justify-center text-black font-black text-2xl shadow">
                            {relArtist.name.charAt(0).toUpperCase()}
                          </div>
                        )}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onSelectPlaylistById?.(artId, relArtist.name, relArtist.picture || undefined);
                          }}
                          className="absolute bottom-1 right-1 w-10 h-10 rounded-full bg-[#1ed760] hover:bg-[#1fdf64] hover:scale-106 shadow-xl flex items-center justify-center opacity-0 group-hover:opacity-100 transition-all duration-200 cursor-pointer"
                          title={`Ver perfil de ${relArtist.name}`}
                        >
                          <PlayNativeIcon size={16} className="text-black ml-0.5" />
                        </button>
                      </div>
                      <span className="font-bold text-white text-sm truncate w-full group-hover:underline">
                        {relArtist.name}
                      </span>
                      <span className="text-xs text-[#b3b3b3] mt-1 truncate w-full">
                        {formattedFans}
                      </span>
                    </div>
                  );
                })}
          </div>
        </div>
      )}

      {/* Artist Tour ("De gira") matching Real Spotify Image 2 */}
      {isArtist && (
        <ArtistTourSection artistName={dynamicPlaylist.name} />
      )}

      {/* Artist About / Biography Card - Always shown on Artist Profiles matching Real Spotify */}
      {isArtist && (
        <DesktopArtistAboutCard
          artistName={dynamicPlaylist.name}
          image={dynamicPlaylist.images?.[0]?.url || dynamicTracks[0]?.album?.images?.[0]?.url}
          listenersLabel={getArtistMonthlyListeners(dynamicPlaylist.name)}
          bio={artistBio}
        />
      )}

      {/* Spotify "Busquemos algo para tu lista" Section (Only shown if user can add tracks: saved or owned playlist, never on artists) */}
      {canAddTracksToThisList && (
        <div className="px-8 pt-8 pb-16 mt-4 border-t border-white/10">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-5">
          <div>
            <div className="flex items-center gap-3">
              <h3 className="text-xl font-black text-white font-['SpotifyMixUITitle']">
                Busquemos algo para tu lista
              </h3>
              <button
                onClick={() => loadRecommendations(true)}
                disabled={isLoadingSuggestions}
                className="px-3 py-1 rounded-full border border-white/20 hover:border-white text-xs font-bold text-[#b3b3b3] hover:text-white transition-all flex items-center gap-1.5 active:scale-95 cursor-pointer"
                title="Actualizar recomendaciones de YouTube"
              >
                <svg
                  width="12"
                  height="12"
                  viewBox="0 0 16 16"
                  fill="currentColor"
                  className={isLoadingSuggestions ? 'animate-spin' : ''}
                >
                  <path d="M13.65 2.35a8 8 0 1 0 1.63 8.65.75.75 0 1 0-1.39-.56A6.5 6.5 0 1 1 12.5 3.5H9.75a.75.75 0 0 0 0 1.5H14a.75.75 0 0 0 .75-.75V0a.75.75 0 0 0-1.5 0v2.35z" />
                </svg>
                <span>{isLoadingSuggestions ? 'Actualizando...' : 'Actualizar'}</span>
              </button>
            </div>
            <p className="text-xs text-[#b3b3b3] mt-0.5">
              {noNewSuggestions ? 'YouTube no ha devuelto más canciones. Vuelve a intentarlo.' : 'Recomendaciones de YouTube a partir de tu lista'}
            </p>
          </div>
          {/* Capsule search input */}
          <div className="relative w-full sm:w-80">
            <div className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#b3b3b3] pointer-events-none">
              <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor">
                <path d="M7 1.75a5.25 5.25 0 1 0 0 10.5 5.25 5.25 0 0 0 0-10.5zM.25 7a6.75 6.75 0 1 1 12.096 4.12l3.184 3.185a.75.75 0 1 1-1.06 1.06L11.286 12.18A6.75 6.75 0 0 1 .25 7z" />
              </svg>
            </div>
            <input
              type="text"
              value={addSearchQuery}
              onChange={(e) => setAddSearchQuery(e.target.value)}
              placeholder="Buscar canciones o artistas..."
              className="w-full h-10 pl-10 pr-9 rounded-full bg-[#242424] hover:bg-[#2a2a2a] focus:bg-[#2a2a2a] text-white text-xs border border-transparent focus:border-white/20 outline-none transition-all placeholder:text-[#727272]"
            />
            {addSearchQuery && (
              <button
                onClick={() => setAddSearchQuery('')}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-[#b3b3b3] hover:text-white text-xs p-1 cursor-pointer"
                title="Borrar búsqueda"
              >
                ✕
              </button>
            )}
          </div>
        </div>

        {/* Results / Suggestions Rows */}
        <div className="space-y-1">
          {isSearchingAdd ? (
            <div className="py-8 text-center text-xs text-[#b3b3b3] flex items-center justify-center gap-2">
              <div className="w-4 h-4 border-2 border-white/20 border-t-white rounded-full animate-spin" />
              <span>Buscando canciones...</span>
            </div>
          ) : (addSearchQuery ? addSearchResults : popularSuggestions).map((tr) => {
            const alreadyInList = dynamicTracks.some(
              (t) => t.id === tr.id || (t.name === tr.name && t.artists[0]?.name === tr.artists[0]?.name)
            );

            const currentClean = (currentTrack?.id || '').replace(/^spotify:track:/i, '').split('?')[0].trim();
            const trClean = (tr.id || '').replace(/^spotify:track:/i, '').split('?')[0].trim();
            const isPlayingThisTrack = isPlaying && Boolean(currentClean && currentClean === trClean);
            const isThisSelected = Boolean(currentClean && currentClean === trClean);

            const handlePlaySuggestion = () => {
              if (currentClean && currentClean === trClean) {
                togglePlay();
              } else {
                const list = addSearchQuery ? addSearchResults : popularSuggestions;
                const recQueue = [tr, ...list.filter((t) => (t.id || '').replace(/^spotify:track:/i, '').split('?')[0].trim() !== trClean)];
                playTrack(tr, recQueue, 'playlist-recommendations');
              }
            };

            return (
              <div
                key={tr.id}
                onClick={handlePlaySuggestion}
                className={`flex items-center justify-between px-3.5 py-2 rounded-md hover:bg-white/10 transition-colors group cursor-pointer ${
                  isThisSelected ? 'bg-white/5' : ''
                }`}
              >
                <div className="flex items-center gap-3 min-w-0 flex-1 pr-4">
                  {/* Artwork with play preview button overlay */}
                  <div
                    className="relative group/cover w-10 h-10 shrink-0 cursor-pointer overflow-hidden rounded shadow bg-[#282828]"
                    title={isPlayingThisTrack ? 'Pausar' : `Reproducir ${tr.name}`}
                  >
                    <TrackArtwork src={tr.album?.images?.[0]?.url} alt={tr.name} size={40} className="w-10 h-10 object-cover" />
                    {/* Hover play/pause overlay matching playlist tracks */}
                    <div className={`absolute inset-0 bg-black/50 flex items-center justify-center transition-all duration-200 ${
                      isPlayingThisTrack ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
                    }`}>
                      {isPlayingThisTrack ? (
                        <PauseNativeIcon size={16} className="text-[#1ed760] drop-shadow-md" />
                      ) : (
                        <PlayNativeIcon size={16} className="text-white ml-0.5 drop-shadow-md" />
                      )}
                    </div>
                  </div>
                  <div className="min-w-0">
                    <p className={`text-sm font-semibold truncate ${
                      isThisSelected ? 'text-[#1ed760]' : 'text-white'
                    }`}>
                      {tr.name}
                    </p>
                    <p className="text-xs text-[#b3b3b3] truncate mt-0.5">
                      {parseTrackArtists(tr.artists).map((a) => a.name).join(', ')}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-4 shrink-0">
                  <span className="text-xs text-[#b3b3b3] hidden md:block max-w-[180px] truncate">
                    {tr.album?.name}
                  </span>
                  <button
                    disabled={alreadyInList}
                    onClick={(e) => {
                      e.stopPropagation();
                      handleAddTrack(tr);
                    }}
                    className={`h-8 px-4 rounded-full border text-xs font-bold transition-all cursor-pointer ${
                      alreadyInList
                        ? 'border-white/10 text-white/40 cursor-default'
                        : 'border-white/30 text-white hover:border-white hover:scale-104 active:scale-96 hover:bg-white hover:text-black'
                    }`}
                  >
                    {alreadyInList ? 'Añadida' : 'Añadir'}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>
      )}
      </div>

      {/* Interactive DJ Transition Editor Modal (✦ Automática) */}
      {transitionModalPair && (
        <TransitionEditorModal
          isOpen={!!transitionModalPair}
          onClose={() => setTransitionModalPair(null)}
          studioTracks={tracks}
          trackA={transitionModalPair.trackA}
          trackB={transitionModalPair.trackB}
          onSaved={() => {}}
        />
      )}

      {/* 15s Clips Mini-Player Modal */}
      <PlaylistClipsMiniPlayer
        tracks={clipsTracks.length > 0 ? clipsTracks : tracks}
        initialTrackIndex={clipsTracks.length > 0 ? clipsInitialIndex : 0}
        skipShuffle={clipsTracks.length > 0}
        playlistTitle={dynamicPlaylist.name}
        isOpen={isClipsModalOpen}
        onClose={() => {
          setIsClipsModalOpen(false);
          setClipsTracks([]);
        }}
        onPlayFullTrack={(track, allTracks) => {
          playTrack(
            { ...track, playlistId: dynamicPlaylist.id },
            allTracks.map((t) => ({ ...t, playlistId: dynamicPlaylist.id }))
          );
        }}
      />
    </div>
  );
};
