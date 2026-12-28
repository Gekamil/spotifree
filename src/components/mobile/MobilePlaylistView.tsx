import { playlistRadio } from '../../services/youtubeRadio';
import { loadPlaylistTracks } from '../../services/loadPlaylistTracks';
import { mashupsEnabled, subscribeMashups } from '../../utils/mashupSettings';
import { PlaylistFusion } from '../PlaylistFusion';
import React, { useState, useEffect, useRef, useMemo } from 'react';
import { createPortal } from 'react-dom';
import type { Playlist, Track } from '../../types/spotify';
import { openAudioSourceSheet } from '../../utils/audioSourceSheet';
import { usePlayerStore, matchTrackId } from '../../store/usePlayerStore';
import { useShallow } from 'zustand/react/shallow';
import { useSpotifyDataStore } from '../../store/useSpotifyDataStore';
import { useUIStore } from '../../store/useUIStore';
import { resolveVibrantColor, extractDominantColorFromImage } from '../../utils/spotifyColor';
import { pickPlaylistStartTrack } from '../../utils/shuffleOrder';
import {
  PlayNativeIcon,
  PauseNativeIcon,
  AddTrackNativeIcon,
  CheckTrackNativeIcon,
  ShuffleNativeIcon,
  SmartShuffleNativeIcon,
  VerifiedArtistNativeIcon,
  OptionsNativeIcon,
  ShareNativeIcon,
  DownloadCircleNativeIcon,
  DownloadActiveCircleNativeIcon,
  AutomixNativeIcon,
  EditNativeIcon,
  TrashNativeIcon,
  PlusCircleNativeIcon,
  CheckCircleNativeIcon,
  QueueNativeIcon,
  SpotifyBadgeIcon,
} from '../icons/SpotifyNativeIcons';
import { formatDuration, sanitizePlaylistDescription, toHDImage } from '../../utils/formatters';
import { useSpotifreeMixes, refreshSpotifreeMixes } from '../../services/spotifreeMixes';
import { preloadCatalog, restoreDJAnalyses, bpmLabel, cleanTrackId, fetchAudioFeaturesBatch, resolveClientSideRealFeature, TRACK_ANALYSIS_EVENT, type AudioFeature } from '../../utils/audioFeatures';
import { searchSpotify, fetchPlaylistRecommendations } from '../../services/spotifyApi';
import { fetchArtistTopTracks, resolveArtistName } from '../../services/artistService';
import { fetchAlbumTracks } from '../../services/albumService';
import {
  MobileArtistDiscoverySections,
  type ArtistReleaseItem,
  type ArtistPlaylistItem,
} from '../common/ArtistDiscoverySections';
import { mergeUnofficialArtistDiscography } from '../../utils/artistDiscography';
import { handleImageError } from '../../utils/imageFallback';
import { PlaylistClipsMiniPlayer } from '../playlist/PlaylistClipsMiniPlayer';
import {
  isSpotifreeGeneratedPlaylist,
  isSpotifreeRadioPlaylistId,
  isCustomLocalPlaylist,
  isRemoteSyncableSpotifyPlaylist,
  buildPreservedSyncPlaylist,
} from '../../utils/syntheticPlaylist';
import {
  downloadPlaylist,
  deleteDownloadedPlaylist,
  isPlaylistDownloaded,
  getAllDownloadedTrackIds,
  onDownloadsChanged,
} from '../../utils/offlineStorage';
import { downloadTrackEverywhere, removeTrackDownload } from '../../utils/downloadTrack';
import { MobileSheet, SheetHeader, SheetItem, SheetList } from './MobileSheet';
import { PlaylistToolbar, PlaylistSortSheet, loadPlaylistSort, savePlaylistSort, sortPlaylistTracks, type PlaylistSortKey } from './PlaylistTools';
import { PlaylistAddSongsScreen } from './PlaylistAddSongsScreen';
import { PlaylistEditScreen } from './PlaylistEditScreen';
import { confirmDialog } from '../common/ConfirmDialog';
import { openPlaylistVersions } from '../common/PlaylistVersionsDialog';
import { AddedByAvatar, SharedMembersRow, useSharedCode, useSharedMembers } from '../common/SharedPlaylistBits';
import { CollaborativePlaylistControl } from '../common/CollaborativePlaylistControl';
import {
  closeCollaborativeAccess,
  createPlaylistShareLink,
  inviteLink,
  isSharedPlaylistCreator,
  leaveSharedPlaylist,
  shareAsCollaborative,
} from '../../services/sharedPlaylists';
import { PinIcon } from '../icons/SpotifyIcons';
import { togglePlaylistPin } from '../../utils/playlistPin';
import { shrinkImageFileToDataUrl } from '../../utils/imageUpload';
import { isNotInterested, markNotInterested, undoNotInterested } from '../../utils/notInterested';
import { useLabsStore, isTrackDisliked } from '../../services/labsService';
import { showGlobalToast } from '../../utils/globalToast';
import { findDeviceMatch } from '../../utils/nativeLocalMusic';
import { EMPTY_PLAYLIST_COVER, getAutoPlaylistCover, useAutoCovers } from '../../utils/playlistCover';
import { TransitionEditorModal } from '../modals/TransitionEditorModal';
import { djTransitionService } from '../../services/djTransitionService';
import { getDJSessionSeed, alternateDJPair, orderMeasuredDJTracks, registerDJPlaylist, buildDJSetOrder, getSessionFlavour, mixStyleName, mixStyleOf, SET_STRATEGY_LABELS, startNewDJSession } from '../../services/djMixPlanner';
import { prepareDJAnalyses } from '../../services/trackAnalysisService';
import { audioEngine } from '../../services/audioEngine';
import { AIDJView } from '../dj/AIDJView';
import { resolvePlaylistBanner } from '../../utils/playlistBanner';
import { filterMusicTracksOnly } from '../../utils/trackFilter';
import {
  getTrackCoverUrl,
  resolveTrackCoversBatch,
  TrackArtwork,
} from '../../utils/trackCovers';
import { parseTrackArtists } from '../../utils/trackArtists';
import { ExplicitBadge, isExplicitTrack } from '../common/ExplicitBadge';
import {
  getCustomLikedSongs,
  saveCustomLikedSong,
  removeCustomLikedSong,
  getSavedCustomTracks,
  saveCustomTrackToStorage,
  getRemovedTrackIdsForPlaylist,
  saveSharedPlaylist,
  getSharedPlaylistById,
} from '../../utils/userStorage';
import { deduplicateTracks } from '../../utils/trackDeduplication';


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

interface MobilePlaylistViewProps {
  playlist: Playlist;
  onBack: () => void;
  onSelectPlaylistById?: (id: string, name?: string, image?: string) => void;
}

export const MobilePlaylistView: React.FC<MobilePlaylistViewProps> = ({
  playlist,
  onBack,
  onSelectPlaylistById,
}) => {
  const {
    currentTrack,
    isPlaying,
    playTrack,
    togglePlay,
    toggleLike,
    likedTrackIds,
    shuffleMode,
    toggleShuffle,
  } = usePlayerStore(
    useShallow((s) => ({ currentTrack: s.currentTrack, isPlaying: s.isPlaying, playTrack: s.playTrack, togglePlay: s.togglePlay, toggleLike: s.toggleLike, likedTrackIds: s.likedTrackIds, shuffleMode: s.shuffleMode, toggleShuffle: s.toggleShuffle }))
  );
  const { user, playlists: allUserPlaylists, updatePlaylist, deletePlaylist } = useSpotifyDataStore();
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
  void dislikedTasteKeys;
  useAutoCovers((s) => s.version); // repaint when the songs' collage is ready

  const [activePlaylist, setActivePlaylist] = useState<Playlist>(playlist);
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [editName, setEditName] = useState(playlist.name || '');
  const [editDesc, setEditDesc] = useState(playlist.description || '');
  const [editCover, setEditCover] = useState(playlist.images?.[0]?.url || '');
  const [activeTrackMenu, setActiveTrackMenu] = useState<Track | null>(null);
  const [isAddToPlaylistModalOpen, setIsAddToPlaylistModalOpen] = useState(false);
  const [transitionModalPair, setTransitionModalPair] = useState<{ trackA: Track; trackB: Track } | null>(null);

  const isLikedPlaylist =
    playlist.id === 'liked-songs' ||
    playlist.id === 'tracks' ||
    playlist.id.includes('collection:tracks') ||
    playlist.id.includes('collection-tracks') ||
    /^(canciones que te gustan|canciones que me gustan|tus me gusta|liked songs|liked tracks|saved songs|saved tracks|favoritas|favorites|my favorites|favorite songs)$/i.test(
      (playlist.name || '').trim()
    );

  useEffect(() => {
    setActivePlaylist(playlist);
    setEditName(playlist.name || '');
    setEditDesc(playlist.description || '');
    setEditCover(playlist.images?.[0]?.url || '');
  }, [playlist]);

  const cleanId = (activePlaylist.id || playlist.id || '')
    .replace(/^spotify:(playlist|album):/, '')
    .split('?')[0];

  const isArtist =
    playlist.type === 'artist' ||
    playlist.description === 'Artista' ||
    cleanId.startsWith('art-') ||
    cleanId.startsWith('artist-');

  const [similarArtists, setSimilarArtists] = useState<Array<{ id?: string; name: string; picture?: string | null; fans?: number }>>([]);
  const [isLoadingSimilar, setIsLoadingSimilar] = useState(false);
  const [artistDiscography, setArtistDiscography] = useState<ArtistReleaseItem[]>([]);
  const [artistPlaylists, setArtistPlaylists] = useState<ArtistPlaylistItem[]>([]);
  const [artistBio, setArtistBio] = useState<string | null>(null);
  const [showAllArtistTracks, setShowAllArtistTracks] = useState(false);
  const editCoverInputRef = useRef<HTMLInputElement>(null);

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
    const cleanArtistName = resolveArtistName(cleanId, playlist.name);
    setIsLoadingSimilar(true);

    fetch(`/api/discover?artist=${encodeURIComponent(cleanArtistName)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (cancelled || !data) return;
        if (Array.isArray(data.related)) {
          setSimilarArtists(data.related.filter((r: any) => r && r.name));
        }
        if (Array.isArray(data.discography)) {
          setArtistDiscography(mergeUnofficialArtistDiscography(data.discography, cleanArtistName, playlist.images?.[0]?.url));
        } else {
          setArtistDiscography(mergeUnofficialArtistDiscography([], cleanArtistName, playlist.images?.[0]?.url));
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
          setArtistDiscography(mergeUnofficialArtistDiscography([], cleanArtistName, playlist.images?.[0]?.url));
        }
      })
      .finally(() => {
        if (!cancelled) setIsLoadingSimilar(false);
      });

    return () => {
      cancelled = true;
    };
  }, [cleanId, playlist.name, isArtist]);

  const [tracks, setTracks] = useState<Track[]>(() => {
    const removedSet = getRemovedTrackIdsForPlaylist(isLikedPlaylist ? 'liked-songs' : cleanId);
    const isNotRemoved = (t: Track) => {
      const c = (t.id || '').replace(/^spotify:track:/i, '').split('?')[0].trim();
      return !removedSet.has(t.id) && !removedSet.has(c);
    };

    if (isLikedPlaylist) {
      const liked = getCustomLikedSongs(user?.id);
      const base = (playlist.tracks?.items || []).filter(isNotRemoved);
      const merged = deduplicateTracks([...liked, ...base]).filter(isNotRemoved);
      if (merged.length > 0) return merged;
    }
    if (playlist.tracks?.items && playlist.tracks.items.length > 0) {
      return playlist.tracks.items.filter(isNotRemoved);
    }
    const cached =
      useSpotifyDataStore.getState().playlistDetailsCache[cleanId] ||
      useSpotifyDataStore.getState().playlistDetailsCache[playlist.id];
    if (cached?.tracks?.items && cached.tracks.items.length > 0) {
      return cached.tracks.items.filter(isNotRemoved);
    }
    const sfMix = useSpotifreeMixes.getState().mixes.find((m) => m.id === cleanId || m.id === playlist.id);
    if (sfMix?.tracks?.items && sfMix.tracks.items.length > 0) {
      return sfMix.tracks.items.filter(isNotRemoved);
    }
    if (typeof window !== 'undefined') {
      try {
        const storedTracks = window.localStorage.getItem(`spotifree_playlist_tracks_${cleanId}`);
        if (storedTracks) {
          const parsed = JSON.parse(storedTracks);
          if (Array.isArray(parsed) && parsed.length > 0) return parsed.filter(isNotRemoved);
        }
        const offlineRaw =
          window.localStorage.getItem(`spotifree_offline_meta_${cleanId}`) ||
          window.localStorage.getItem(`spotifree_offline_meta_${playlist.id}`);
        if (offlineRaw) {
          const offlinePl = JSON.parse(offlineRaw);
          if (Array.isArray(offlinePl?.tracks?.items) && offlinePl.tracks.items.length > 0) {
            return offlinePl.tracks.items.filter(isNotRemoved);
          }
        }
      } catch {}
    }
    if (isLikedPlaylist) {
      return getCustomLikedSongs(user?.id).filter(isNotRemoved);
    }
    return getSavedCustomTracks(cleanId, false, user?.id).filter(isNotRemoved);
  });

  // Reactive listener for real-time liked songs synchronization in mobile
  useEffect(() => {
    if (!isLikedPlaylist) return;
    const handleLikedUpdate = (e: any) => {
      const rawTracks = e.detail?.tracks;
      const removedSet = getRemovedTrackIdsForPlaylist('liked-songs');
      const isNotRemoved = (t: Track) => {
        const c = (t.id || '').replace(/^spotify:track:/i, '').split('?')[0].trim();
        const sig = t.name && t.artists?.[0]?.name ? `sig:${t.name.toLowerCase().trim()}::${t.artists[0].name.toLowerCase().trim()}` : '';
        return !removedSet.has(t.id) && !removedSet.has(c) && (!sig || !removedSet.has(sig));
      };

      if (rawTracks && Array.isArray(rawTracks)) {
        const cleanUpdated = rawTracks.filter(isNotRemoved);
        setTracks((prev) => {
          if (cleanUpdated.length >= prev.length) {
            return cleanUpdated;
          }
          return deduplicateTracks([...cleanUpdated, ...prev]).filter(isNotRemoved);
        });
        setActivePlaylist((prev) => ({
          ...prev,
          tracks: { total: cleanUpdated.length, items: cleanUpdated },
        }));
      } else {
        const custom = getCustomLikedSongs(user?.id).filter(isNotRemoved);
        setTracks((prev) => deduplicateTracks([...custom, ...prev]).filter(isNotRemoved));
      }
    };
    window.addEventListener('spotifree_liked_songs_updated', handleLikedUpdate);
    return () => window.removeEventListener('spotifree_liked_songs_updated', handleLikedUpdate);
  }, [isLikedPlaylist, user?.id]);

  // Reactive listener for removed tracks from this playlist in mobile
  useEffect(() => {
    const handleTrackRemoved = (e: any) => {
      const { playlistId: targetPlId, trackId: targetTrackId, trackObj } = e.detail || {};
      const cleanCurrent = (activePlaylist.id || cleanId || '').replace(/^spotify:playlist:/i, '').split('?')[0].trim();
      const cleanTarget = (targetPlId || '').replace(/^spotify:playlist:/i, '').split('?')[0].trim();
      const isLikedTarget =
        cleanTarget === 'liked-songs' ||
        cleanTarget === 'tracks' ||
        cleanTarget.includes('collection:tracks') ||
        cleanTarget === 'user-liked-songs';

      const matchesThisPlaylist =
        cleanCurrent === cleanTarget ||
        activePlaylist.id === targetPlId ||
        cleanId === targetPlId ||
        (isLikedPlaylist && isLikedTarget);

      if (matchesThisPlaylist) {
        const cleanTrack = (targetTrackId || '').replace(/^spotify:track:/i, '').split('?')[0].trim();
        const filterFn = (t: Track) => {
          const c = (t.id || '').replace(/^spotify:track:/i, '').split('?')[0].trim();
          const matchId = t.id === targetTrackId || t.id === cleanTrack || c === cleanTrack || t.id === `spotify:track:${cleanTrack}`;
          const matchName = trackObj && t.name?.toLowerCase().trim() === trackObj.name?.toLowerCase().trim() &&
            t.artists?.[0]?.name?.toLowerCase().trim() === trackObj.artists?.[0]?.name?.toLowerCase().trim();
          return !matchId && !matchName;
        };

        setTracks((prev) => prev.filter(filterFn));
        setActivePlaylist((prev) => {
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
  }, [activePlaylist.id, cleanId, isLikedPlaylist]);

  // Reactive listener for cloud-synced & updated playlists in mobile (real-time cross-device updates)
  useEffect(() => {
    const handlePlaylistsSynced = (e: any) => {
      const syncedPlaylists: Playlist[] = e.detail?.playlists || [];
      const currentClean = (activePlaylist.id || cleanId || '').replace(/^spotify:playlist:/i, '').split('?')[0].trim();
      const updated = syncedPlaylists.find((p) => {
        if (!p) return false;
        const pClean = (p.id || '').replace(/^spotify:playlist:/i, '').split('?')[0].trim();
        return p.id === activePlaylist.id || p.id === cleanId || pClean === currentClean;
      });
      if (updated?.tracks?.items && updated.tracks.items.length > 0) {
        const removedSet = getRemovedTrackIdsForPlaylist(currentClean);
        const isNotRemoved = (t: Track) => {
          const c = (t.id || '').replace(/^spotify:track:/i, '').split('?')[0].trim();
          const sig = t.name && t.artists?.[0]?.name ? `sig:${t.name.toLowerCase().trim()}::${t.artists[0].name.toLowerCase().trim()}` : '';
          return !removedSet.has(t.id) && !removedSet.has(c) && (!sig || !removedSet.has(sig));
        };
        const filtered = updated.tracks.items.filter(isNotRemoved);
        setTracks(filtered);
        setActivePlaylist((prev) => ({
          ...prev,
          ...updated,
          tracks: { total: filtered.length, items: filtered },
        }));
      }
    };

    const handlePlaylistUpdated = (e: any) => {
      const { id: updatedId, cleanId: updatedCleanId, updatedPlaylist } = e.detail || {};
      const currentClean = (activePlaylist.id || cleanId || '').replace(/^spotify:playlist:/i, '').split('?')[0].trim();
      if (
        (activePlaylist.id === updatedId || cleanId === updatedId || currentClean === updatedCleanId) &&
        updatedPlaylist?.tracks?.items &&
        Array.isArray(updatedPlaylist.tracks.items)
      ) {
        const removedSet = getRemovedTrackIdsForPlaylist(currentClean);
        const isNotRemoved = (t: Track) => {
          const c = (t.id || '').replace(/^spotify:track:/i, '').split('?')[0].trim();
          const sig = t.name && t.artists?.[0]?.name ? `sig:${t.name.toLowerCase().trim()}::${t.artists[0].name.toLowerCase().trim()}` : '';
          return !removedSet.has(t.id) && !removedSet.has(c) && (!sig || !removedSet.has(sig));
        };
        const filtered = updatedPlaylist.tracks.items.filter(isNotRemoved);
        setTracks(filtered);
        setActivePlaylist((prev) => ({
          ...prev,
          ...updatedPlaylist,
          tracks: { total: filtered.length, items: filtered },
        }));
      }
    };

    window.addEventListener('spotifree_playlists_synced', handlePlaylistsSynced);
    window.addEventListener('spotifree_playlist_updated', handlePlaylistUpdated);
    return () => {
      window.removeEventListener('spotifree_playlists_synced', handlePlaylistsSynced);
      window.removeEventListener('spotifree_playlist_updated', handlePlaylistUpdated);
    };
  }, [activePlaylist.id, cleanId]);

  const [loading, setLoading] = useState(false);
  const [networkError, setNetworkError] = useState(false);
  const [reloadCounter, setReloadCounter] = useState(0);
  const checkIsInLibrary = (id: string, clean: string): boolean => {
    if (!id) return false;
    if (id === 'liked-songs' || id === 'collection:tracks' || clean === 'liked-songs') return true;
    const normId = (val: string) => (val || '').replace(/^spotify:(playlist|album):/i, '').split('?')[0].trim();
    if (allUserPlaylists && allUserPlaylists.some((p) => p.id === id || p.id === clean || normId(p.id) === clean)) return true;
    if (typeof window !== 'undefined') {
      try {
        const saved = window.localStorage.getItem('spotifree_saved_library_playlists');
        if (saved) {
          const list: string[] = JSON.parse(saved);
          if (list.some((x) => x === id || x === clean || normId(x) === clean)) return true;
        }
        const userPlaylistsRaw = window.localStorage.getItem('spotifree_user_playlists');
        if (userPlaylistsRaw) {
          const list = JSON.parse(userPlaylistsRaw);
          if (Array.isArray(list) && list.some((p: any) => p.id === id || p.id === clean || normId(p.id) === clean)) return true;
        }
      } catch {}
    }
    return false;
  };

  const [isSavedInLibrary, setIsSavedInLibrary] = useState<boolean>(() => checkIsInLibrary(playlist.id, cleanId));

  useEffect(() => {
    setIsSavedInLibrary(checkIsInLibrary(playlist.id, cleanId));
  }, [playlist.id, cleanId, allUserPlaylists]);

  // Añadir / Editar / Ordenar (Spotify's row under the play button)
  const [sortKey, setSortKey] = useState<PlaylistSortKey>(() => loadPlaylistSort(playlist.id));
  const [isAddScreenOpen, setIsAddScreenOpen] = useState(false);
  const [isEditScreenOpen, setIsEditScreenOpen] = useState(false);
  const [isSortSheetOpen, setIsSortSheetOpen] = useState(false);
  useEffect(() => setSortKey(loadPlaylistSort(playlist.id)), [playlist.id]);

  // Track search state for empty lists
  const [addSearchQuery, setAddSearchQuery] = useState('');
  const [addSearchResults, setAddSearchResults] = useState<Track[]>([]);
  const [isSearchingAdd, setIsSearchingAdd] = useState(false);
  const [popularSuggestions, setPopularSuggestions] = useState<Track[]>([]);
  const [isLoadingSuggestions, setIsLoadingSuggestions] = useState(false);
  const [isOptionsOpen, setIsOptionsOpen] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  // Artist SoundCloud Vault inline filter (Remixes, Leaks y Slowed)
  const [showRemixesOnly, setShowRemixesOnly] = useState(false);
  const [artistVaultTracks, setArtistVaultTracks] = useState<Track[]>([]);
  const [isLoadingVault, setIsLoadingVault] = useState(false);

  useEffect(() => {
    setShowRemixesOnly(false);
    setArtistVaultTracks([]);
  }, [playlist.id]);

  const [extractedThemeColor, setExtractedThemeColor] = useState<string>(() =>
    resolveVibrantColor(playlist.id, playlist.name, (playlist as any).color)
  );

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
      const recs = await playlistRadio(currentTrack, tracks, recSeedOffsetRef.current,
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
      console.warn('[MobilePlaylistView] loadRecommendations error:', err);
    } finally {
      if (reqId === recRequestIdRef.current) {
        setIsLoadingSuggestions(false);
      }
    }
  };

  const recTracksReadyKey = `${playlist.id}:${tracks.length > 0 ? 'loaded' : 'empty'}:${tracks[0]?.id || ''}`;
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
        const data = await searchSpotify(q);
        if (!cancelled) {
          setAddSearchResults(filterMusicTracksOnly(data?.tracks?.items || []));
        }
      } catch {
        if (!cancelled) setAddSearchResults([]);
      } finally {
        if (!cancelled) setIsSearchingAdd(false);
      }
    }, 250);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [addSearchQuery]);

  const prevPlaylistIdRef = useRef<string>(cleanId);

  // Load tracks accurately if playlist only had stub or is an artist
  useEffect(() => {
    let cancelled = false;
    setLoading(false);
    setNetworkError(false);
    const switchedPlaylist = prevPlaylistIdRef.current !== cleanId;
    prevPlaylistIdRef.current = cleanId;
    if (switchedPlaylist) {
      setTracks([]);
    }

    // A. ARTIST PROFILE: Fetch real popular top songs for this artist immediately
    const isArtist =
      playlist.type === 'artist' ||
      playlist.description === 'Artista' ||
      cleanId.startsWith('art-') ||
      cleanId.startsWith('artist-');

    if (isArtist) {
      setLoading(true);
      (async () => {
        try {
          const songs = await fetchArtistTopTracks(cleanId, playlist.name);
          if (!cancelled && songs.length > 0) {
            setTracks(songs);
            useSpotifyDataStore.getState().cachePlaylistDetails({
              ...playlist,
              name: resolveArtistName(cleanId, playlist.name),
              tracks: { total: songs.length, items: songs },
            });
          }
        } finally {
          if (!cancelled) setLoading(false);
        }
      })();
      return () => {
        cancelled = true;
      };
    }

    // A2. ALBUM: Fetch real album songs via dedicated album service immediately
    const isAlbum =
      playlist.type === 'album' ||
      playlist.description === 'Álbum' ||
      playlist.description === 'Album' ||
      cleanId.startsWith('alb-') ||
      cleanId.startsWith('album-') ||
      playlist.id.startsWith('alb-') ||
      playlist.id.startsWith('album-');

    if (isAlbum) {
      setLoading(true);
      (async () => {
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
            setTracks(albumRes.tracks);
            setActivePlaylist(updatedAlbum);
            useSpotifyDataStore.getState().cachePlaylistDetails(updatedAlbum);
          } else if (!cancelled) {
            if (playlist.tracks?.items?.length) setTracks(playlist.tracks.items);
            else setNetworkError(true);
          }
        } catch (err) {
          if (!cancelled) setNetworkError(true);
          console.warn('Error loading mobile album tracks:', err);
        } finally {
          if (!cancelled) setLoading(false);
        }
      })();
      return () => {
        cancelled = true;
      };
    }

    // B. LIKED SONGS: Merge saved custom liked songs with any playlist tracks (filtering removed IDs)
    if (isLikedPlaylist) {
      const removedSet = getRemovedTrackIdsForPlaylist('liked-songs');
      const isNotRemoved = (t: Track) => {
        const c = (t.id || '').replace(/^spotify:track:/i, '').split('?')[0].trim();
        const sig = t.name && t.artists?.[0]?.name ? `sig:${t.name.toLowerCase().trim()}::${t.artists[0].name.toLowerCase().trim()}` : '';
        return !removedSet.has(t.id) && !removedSet.has(c) && (!sig || !removedSet.has(sig));
      };
      const customLiked = getCustomLikedSongs(user?.id).filter(isNotRemoved);
      const baseTracks = (playlist.tracks?.items || []).filter(isNotRemoved);
      const merged = deduplicateTracks([...customLiked, ...baseTracks]).filter(isNotRemoved);
      if (merged.length > 0) {
        setTracks(merged);
      }
      // Continue to fetchTracks() below to ensure complete and up-to-date liked songs from Spotify
    }

    // C. REGULAR PLAYLIST: Merge with any saved custom tracks
    const removedIds = getRemovedTrackIdsForPlaylist(cleanId);
    const filterOutRemoved = (list: Track[]) =>
      list.filter((t) => {
        const tClean = (t.id || '').replace(/^spotify:track:/i, '').split('?')[0].trim();
        return !removedIds.has(t.id) && !removedIds.has(tClean);
      });

    const savedCustom = filterOutRemoved(getSavedCustomTracks(cleanId, false, user?.id));
    const mergeWithCustom = (baseList: Track[]): Track[] => {
      const cleanBase = filterOutRemoved(baseList);
      if (savedCustom.length === 0) return deduplicateTracks(cleanBase);
      const baseIds = new Set(cleanBase.map((t) => (t.id || '').replace(/^spotify:track:/i, '').split('?')[0].trim()));
      const toAdd = savedCustom.filter((t) => !baseIds.has((t.id || '').replace(/^spotify:track:/i, '').split('?')[0].trim()));
      return deduplicateTracks([...toAdd, ...cleanBase]);
    };

    // 1. Direct items
    if (!isLikedPlaylist && playlist.tracks?.items && playlist.tracks.items.length > 0) {
      setTracks(mergeWithCustom(playlist.tracks.items));
      if (playlist.tracks.total && playlist.tracks.items.length >= playlist.tracks.total) {
        return;
      }
    }

    // 1b. Check Spotifree mixes store
    const sfMix = useSpotifreeMixes.getState().mixes.find((m) => m.id === cleanId || m.id === playlist.id);
    if (sfMix?.tracks?.items && sfMix.tracks.items.length > 0) {
      setTracks(mergeWithCustom(sfMix.tracks.items));
      return;
    }

    // 2. Check playlistDetailsCache
    const cached =
      useSpotifyDataStore.getState().playlistDetailsCache[cleanId] ||
      useSpotifyDataStore.getState().playlistDetailsCache[playlist.id];
    if (cached?.tracks?.items && cached.tracks.items.length > 0) {
      setTracks(mergeWithCustom(cached.tracks.items));
      // SWR: Revalidate in background only for real remote Spotify playlists
      if (
        typeof navigator !== 'undefined' &&
        navigator.onLine &&
        isRemoteSyncableSpotifyPlaylist(cleanId, cached)
      ) {
        fetchTracks().catch(() => {});
      }
      return;
    }

    // 4. Check store user playlists
    const storePl = useSpotifyDataStore.getState().playlists.find((p) => p.id === cleanId || p.id === playlist.id);
    if (storePl?.tracks?.items && storePl.tracks.items.length > 0) {
      setTracks(mergeWithCustom(storePl.tracks.items));
      if (
        typeof navigator !== 'undefined' &&
        navigator.onLine &&
        isRemoteSyncableSpotifyPlaylist(cleanId, storePl)
      ) {
        fetchTracks().catch(() => {});
      }
      return;
    }

    // 5. Check custom saved tracks in localStorage
    if (savedCustom.length > 0) {
      setTracks(savedCustom);
      return;
    }

    // 5b. Check offline downloaded metadata / localStorage playlist tracks
    if (typeof window !== 'undefined') {
      try {
        const offlineRaw =
          window.localStorage.getItem(`spotifree_offline_meta_${cleanId}`) ||
          window.localStorage.getItem(`spotifree_offline_meta_${playlist.id}`);
        if (offlineRaw) {
          const offlinePl = JSON.parse(offlineRaw);
          if (Array.isArray(offlinePl?.tracks?.items) && offlinePl.tracks.items.length > 0) {
            setTracks(mergeWithCustom(offlinePl.tracks.items));
            return;
          }
        }
        const storedRaw = window.localStorage.getItem(`spotifree_playlist_tracks_${cleanId}`);
        if (storedRaw) {
          const storedItems = JSON.parse(storedRaw);
          if (Array.isArray(storedItems) && storedItems.length > 0) {
            setTracks(mergeWithCustom(storedItems));
            return;
          }
        }
      } catch {}
    }

    // 5c. Check shared collaborative playlist storage
    const sharedPl = getSharedPlaylistById(cleanId);
    if (sharedPl && sharedPl.tracks && sharedPl.tracks.length > 0) {
      setTracks(mergeWithCustom(sharedPl.tracks));
      return;
    }

    // 5c. If it's a Spotifree mix and wasn't loaded yet, build/refresh it
    if (cleanId.startsWith('sf-')) {
      setLoading(true);
      refreshSpotifreeMixes(true)
        .then(() => {
          if (cancelled) return;
          const fresh = useSpotifreeMixes.getState().mixes.find((m) => m.id === cleanId || m.id === playlist.id);
          setNetworkError(!fresh?.tracks?.items?.length);
          if (fresh?.tracks?.items && fresh.tracks.items.length > 0) {
            const merged = fresh.tracks.items;
            setTracks(merged);
            setActivePlaylist((prev) => ({
              ...prev,
              ...fresh,
              tracks: { total: merged.length, items: merged },
            }));
          }
          setLoading(false);
        })
        .catch(() => {
          if (!cancelled) { setNetworkError(true); setLoading(false); }
        });
      return;
    }

    // 5d. Handle Spotifree-generated radio / synthetic playlists locally without overwrites from /api/spotify/playlist
    if (isSpotifreeGeneratedPlaylist(cleanId, playlist)) {
      const seedTracks = (playlist.tracks?.items || []) as Track[];
      if (seedTracks.length > 0) {
        setTracks(mergeWithCustom(seedTracks));
      }
      if (seedTracks.length <= 1 && isSpotifreeRadioPlaylistId(cleanId)) {
        setLoading(seedTracks.length === 0);
        fetchPlaylistRecommendations(cleanId, playlist.name, seedTracks, 20)
          .then((recs) => {
            if (cancelled || recs.length === 0) return;
            const latestCached = useSpotifyDataStore.getState().playlistDetailsCache[cleanId] || useSpotifyDataStore.getState().playlistDetailsCache[playlist.id];
            const base = (latestCached?.tracks?.items && latestCached.tracks.items.length > seedTracks.length)
              ? latestCached.tracks.items
              : seedTracks;
            const existingIds = new Set(base.map((t) => t.id));
            const merged = deduplicateTracks([...base, ...recs.filter((r) => !existingIds.has(r.id))]);
            setTracks(mergeWithCustom(merged));
            const updatedRadio: Playlist = {
              ...playlist,
              ...(latestCached || {}),
              id: playlist.id,
              name: latestCached?.name || playlist.name,
              images: latestCached?.images?.length ? latestCached.images : playlist.images,
              tracks: { total: merged.length, items: merged },
            };
            setActivePlaylist(updatedRadio);
            useSpotifyDataStore.getState().cachePlaylistDetails(updatedRadio);
          })
          .catch(() => {})
          .finally(() => {
            if (!cancelled) setLoading(false);
          });
      }
      return;
    }

    // 6. Fetch from backend endpoint with Spotify session / cookies
    async function fetchTracks() {
      const isImportedSpotify = /^imported-sp-/i.test(cleanId);
      const isNonRemoteCustom =
        !isLikedPlaylist &&
        !isImportedSpotify &&
        isCustomLocalPlaylist(cleanId, playlist);
      if (isNonRemoteCustom) {
        const scPlId = (playlist as any).scPlaylistId as string | undefined;
        const sourceUrl = (playlist as any).sourceUrl as string | undefined;
        const isSoundCloudImport =
          Boolean(scPlId) ||
          cleanId.startsWith('imported-soundcloud-') ||
          /soundcloud/i.test(playlist.description || '') ||
          (sourceUrl ? /soundcloud\.com/i.test(sourceUrl) : false);
        if (tracks.length === 0 && typeof navigator !== 'undefined' && navigator.onLine !== false) {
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
            const scController = new AbortController();
            const scTimeout = setTimeout(() => scController.abort(), 12000);
            try {
              const scRes = await fetch(recoveryEndpoint, { signal: scController.signal });
              if (scRes.ok) {
                const scData = await scRes.json();
                if (!cancelled && Array.isArray(scData?.tracks?.items) && scData.tracks.items.length > 0) {
                  const scTracks: Track[] = mergeWithCustom(scData.tracks.items);
                  const updatedSc: Playlist = {
                    ...playlist,
                    id: playlist.id,
                    is_custom: true,
                    ...(scData.sourceUrl ? { sourceUrl: scData.sourceUrl } : sourceUrl ? { sourceUrl } : {}),
                    ...(scData.scPlaylistId ? { scPlaylistId: scData.scPlaylistId } : scPlId ? { scPlaylistId: scPlId } : {}),
                    tracks: { total: Math.max(scData.tracks?.total || 0, scTracks.length), items: scTracks },
                  } as any;
                  setTracks(scTracks);
                  setActivePlaylist(updatedSc);
                  useSpotifyDataStore.getState().cachePlaylistDetails(updatedSc);
                  try {
                    window.localStorage.setItem(`spotifree_playlist_tracks_${cleanId}`, JSON.stringify(scTracks));
                  } catch {}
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
        setNetworkError(true);
        setLoading(false);
        return;
      }
      setNetworkError(false);
      if ((switchedPlaylist || tracks.length === 0) && !cached?.tracks?.items?.length && !storePl?.tracks?.items?.length) {
        setLoading(true);
      }
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 15000);
      try {
        const userCookie = typeof window !== 'undefined' ? window.localStorage.getItem('user_spotify_cookie') || '' : '';
        const accessToken = typeof window !== 'undefined' ? window.localStorage.getItem('spotify_access_token') || '' : '';
        const headers: Record<string, string> = {};
        if (userCookie) headers['x-spotify-cookie'] = userCookie;
        if (accessToken) headers['Authorization'] = `Bearer ${accessToken}`;

        const fetchId = isLikedPlaylist
          ? 'collection-tracks'
          : isImportedSpotify
          ? cleanId.replace(/^imported-sp-/i, '')
          : cleanId;
        const data = await loadPlaylistTracks(fetchId, headers, controller.signal);
        if (cancelled) return;
        if (data) {
          setNetworkError(false);
          if (!cancelled && Array.isArray(data.tracks?.items) && data.tracks.items.length > 0) {
            const merged = isLikedPlaylist
              ? deduplicateTracks([...getCustomLikedSongs(user?.id), ...data.tracks.items])
              : mergeWithCustom(data.tracks.items);
            const updatedActive = buildPreservedSyncPlaylist(playlist, data, merged, isImportedSpotify);
            setTracks(merged);
            setActivePlaylist(updatedActive);
            try {
              const pState = usePlayerStore.getState();
              const cleanCtxId = (pState.currentContextId || '').replace(/^spotify:(playlist|album):/i, '').split('?')[0].trim();
              const isPlayingThisCtx = cleanCtxId === cleanId || (pState.currentTrack as any)?.playlistId === playlist.id;
              if (isPlayingThisCtx && merged.length > pState.originalQueue.length) {
                const playableMerged = merged
                  .filter((t) => !isNotInterested(t) && !isTrackDisliked(t))
                  .map((t) => ({ ...t, playlistId: playlist.id }));
                if (playableMerged.length > 0) {
                  pState.syncContextQueue(playableMerged, playlist.id, updatedActive.name || playlist.name);
                }
              }
            } catch {}
            if (typeof window !== 'undefined') {
              try {
                window.localStorage.setItem(`spotifree_playlist_tracks_${cleanId}`, JSON.stringify(merged));
              } catch {}
            }
            useSpotifyDataStore.getState().cachePlaylistDetails(updatedActive);
            setLoading(false);
            return;
          }
        } else {
          setNetworkError(true);
        }
      } catch (err) {
        console.warn('Backend playlist fetch notice:', err);
        setNetworkError(true);
      } finally {
        clearTimeout(timeoutId);
      }

      if (!cancelled) setLoading(false);
    }

    fetchTracks();
    return () => {
      cancelled = true;
    };
  }, [playlist.id, playlist.name, isLikedPlaylist, user?.id, reloadCounter]);

  // Synchronize tracks when refreshed from ContextMenu or account refresh
  useEffect(() => {
    const handlePlaylistRefreshed = (e: any) => {
      const { playlistId, data } = e.detail || {};
      const cleanPlId = (playlist.id || '').replace(/^spotify:(playlist|album):/i, '').split('?')[0].trim();
      if (
        (playlistId === playlist.id ||
          playlistId === cleanPlId ||
          (isLikedPlaylist && (playlistId === 'liked-songs' || playlistId === 'collection-tracks'))) &&
        data?.tracks?.items
      ) {
        const removedSet = getRemovedTrackIdsForPlaylist(cleanPlId);
        const isNotRemoved = (t: Track) => {
          const c = (t.id || '').replace(/^spotify:track:/i, '').split('?')[0].trim();
          return !removedSet.has(t.id) && !removedSet.has(c);
        };
        const currentCustom = getSavedCustomTracks(cleanPlId, isLikedPlaylist, user?.id);
        const customIds = new Set(currentCustom.map((t) => (t.id || '').replace(/^spotify:track:/i, '').split('?')[0].trim()));
        const filtered = (data.tracks.items || []).filter(isNotRemoved);
        const merged = deduplicateTracks([
          ...currentCustom.filter(isNotRemoved),
          ...filtered.filter((t: Track) => {
            const c = (t.id || '').replace(/^spotify:track:/i, '').split('?')[0].trim();
            return !customIds.has(c) && isNotRemoved(t);
          }),
        ]);
        setTracks(merged);
        setActivePlaylist((prev) => ({
          ...prev,
          ...data,
          tracks: { total: Math.max(data.tracks?.total || 0, merged.length), items: merged },
        }));
      }
    };
    window.addEventListener('spotifree:playlist-refreshed', handlePlaylistRefreshed);
    return () => window.removeEventListener('spotifree:playlist-refreshed', handlePlaylistRefreshed);
  }, [playlist.id, isLikedPlaylist, user?.id]);

  // Batch resolve individual track covers asynchronously on mobile
  useEffect(() => {
    if (!tracks || tracks.length === 0) return;
    let cancelled = false;

    const playlistCover = playlist.images?.[0]?.url;
    resolveTrackCoversBatch(tracks, playlistCover, (updates) => {
      if (cancelled || updates.size === 0) return;
      setTracks((prev) =>
        prev.map((t) => {
          if (updates.has(t.id)) {
            const newUrl = updates.get(t.id)!;
            return {
              ...t,
              album: {
                ...t.album,
                id: t.album?.id || `alb-${t.id}`,
                name: t.album?.name || t.name,
                images: [{ url: newUrl }],
              },
            };
          }
          return t;
        })
      );
    });

    return () => {
      cancelled = true;
    };
  }, [tracks.length, cleanId, playlist.images]);

  // Preload and pre-warm audio & video IDs for top tracks in this playlist for instant 0ms playback
  useEffect(() => {
    if (!tracks || tracks.length === 0) return;
    audioEngine.warmupInitialTracks(tracks.slice(0, 8));
  }, [cleanId, tracks.length]);

  const handleToggleLibrary = () => {
    const next = !isSavedInLibrary;
    setIsSavedInLibrary(next);
    if (typeof window !== 'undefined') {
      try {
        const raw = window.localStorage.getItem('spotifree_saved_library_playlists');
        let list: string[] = raw ? JSON.parse(raw) : [];
        if (next) {
          const resolvedTracks =
            tracks.length > 0
              ? tracks
              : activePlaylist.tracks?.items?.length
              ? activePlaylist.tracks.items
              : playlist.tracks?.items || [];
          const fullToSave: Playlist = {
            ...playlist,
            ...activePlaylist,
            is_saved_in_library: true,
            tracks: {
              total: resolvedTracks.length || activePlaylist.tracks?.total || playlist.tracks?.total || 0,
              items: resolvedTracks,
            },
          } as Playlist;
          if (fullToSave.id && !list.includes(fullToSave.id)) list.push(fullToSave.id);
          if (playlist.id && !list.includes(playlist.id)) list.push(playlist.id);
          if (cleanId && !list.includes(cleanId)) list.push(cleanId);
          window.localStorage.setItem('spotifree_saved_library_playlists', JSON.stringify(list));
          useSpotifyDataStore.getState().addCustomPlaylist(fullToSave);
        } else {
          list = list.filter((id) => {
            const c = (id || '').replace(/^spotify:(playlist|album):/i, '').split('?')[0].trim();
            return id !== playlist.id && id !== cleanId && c !== cleanId;
          });
          window.localStorage.setItem('spotifree_saved_library_playlists', JSON.stringify(list));
          useSpotifyDataStore.getState().deletePlaylist(activePlaylist.id || playlist.id);
        }
      } catch {}
    }
  };

  // Playlist tracks maintain their original sequence (Spotify parity: shuffle does not rearrange the visible list)
  // Ordenar (Spotify): only how the list is shown; the playlist keeps its own order
  const [isAutomixActive, setIsAutomixActive] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    try {
      return (
        window.localStorage.getItem('spotifree_dj_mode') === 'true' ||
        window.localStorage.getItem('spotifree_dj_mode_desktop') === 'true'
      );
    } catch {
      return false;
    }
  });

  // Spotify Audio Features (BPM, Key, Mode, Camelot Wheel)
  const displayTracks = useMemo(() => {
    if (isAutomixActive && !isArtist) return tracks;
    if (isArtist && showRemixesOnly && artistVaultTracks.length > 0) {
      return sortPlaylistTracks(artistVaultTracks, sortKey);
    }
    return sortPlaylistTracks(tracks, sortKey);
  }, [tracks, isAutomixActive, sortKey, isArtist, showRemixesOnly, artistVaultTracks]);

  // Real-time synchronization for deleted tracks & deleted playlists
  useEffect(() => {
    const handleTrackRemoved = (e: any) => {
      const { playlistId: targetPlId, trackId: targetTrackId } = e.detail || {};
      const cleanTarget = (targetPlId || '').replace(/^spotify:playlist:/i, '').split('?')[0].trim();
      if (cleanId === cleanTarget || activePlaylist.id === targetPlId) {
        const cleanTrack = (targetTrackId || '').replace(/^spotify:track:/i, '').split('?')[0].trim();
        setTracks((prev) =>
          prev.filter((t) => {
            const c = (t.id || '').replace(/^spotify:track:/i, '').split('?')[0].trim();
            return t.id !== targetTrackId && t.id !== cleanTrack && c !== cleanTrack;
          })
        );
      }
    };
    const handlePlaylistDeleted = (e: any) => {
      const { id: deletedId } = e.detail || {};
      const cleanDeleted = (deletedId || '').replace(/^spotify:playlist:/i, '').split('?')[0].trim();
      if (cleanId === cleanDeleted || activePlaylist.id === deletedId) {
        onBack();
      }
    };
    window.addEventListener('spotifree_track_removed', handleTrackRemoved);
    window.addEventListener('spotifree_playlist_deleted', handlePlaylistDeleted);
    return () => {
      window.removeEventListener('spotifree_track_removed', handleTrackRemoved);
      window.removeEventListener('spotifree_playlist_deleted', handlePlaylistDeleted);
    };
  }, [cleanId, activePlaylist.id, onBack]);

  // Collaborative playlist: members in the header and who added each song
  const sharedCode = useSharedCode(activePlaylist.id, playlist.id, cleanId);
  const sharedMembers = useSharedMembers(sharedCode);

  const isAlbum = playlist.type === 'album' || cleanId.startsWith('alb-') || cleanId.startsWith('album-');
  const isFolder = playlist.type === 'folder';

  // Only allow adding tracks and viewing recommendations on user-owned/saved playlists, never on artists or albums
  const canAddTracksToThisList = !isArtist && !isAlbum && !isFolder && (isLikedPlaylist || isSavedInLibrary || (playlist as any).is_custom);
  // Like Spotify, only your own playlists can be edited (not the ones you just follow)
  const ownerOf = (activePlaylist as any).owner || (playlist as any).owner || {};
  const isOwnPlaylist =
    isLikedPlaylist ||
    Boolean((playlist as any).is_custom || (activePlaylist as any).is_custom) ||
    /^(custom-|pl-custom-|imported-|local-)/.test(String(playlist.id || '')) ||
    (!!user?.id && ownerOf.id === user.id) ||
    (!!user?.display_name && ownerOf.display_name === user.display_name);

  // Allow adding, editing and sorting on all playlists saved in library
  const canManageThisPlaylist = !isArtist && !isAlbum && !isFolder && (isLikedPlaylist || isSavedInLibrary || isOwnPlaylist || Boolean((playlist as any).is_custom));

  const handleTrackClick = (track: Track) => {
    const playableTracks = audioEngine.djQueue(displayTracks
      .filter((t) => !isNotInterested(t) && !isTrackDisliked(t))
      .map((t) => ({ ...t, playlistId: playlist.id })),isAutomixActive);
    if (currentTrack?.id === track.id || matchTrackId(currentTrack?.id, track.id)) {
      const pState = usePlayerStore.getState();
      const cleanCtxId = (pState.currentContextId || '').replace(/^spotify:(playlist|album):/i, '').split('?')[0].trim();
      if (playableTracks.length > 1 && (pState.queue.length <= 1 || (cleanCtxId && cleanCtxId !== cleanId))) {
        pState.syncContextQueue(playableTracks, playlist.id, activePlaylist.name || playlist.name);
      }
      togglePlay();
    } else {
      if (isNotInterested(track) || isTrackDisliked(track)) {
        showGlobalToast('Canción marcada como No me gusta (puedes reactivarla desde su icono o menú)');
        return;
      }
      const clickedTrack = { ...track, playlistId: playlist.id };
      // Pass clean un-shuffled playlist tracks as context so originalQueue is preserved for toggling shuffle off
      playTrack(clickedTrack, playableTracks.length > 0 ? playableTracks : [clickedTrack], playlist.id, activePlaylist.name || playlist.name);
    }
  };

  const handlePlayAll = () => {
    if (displayTracks.length === 0) return;
    const playableTracks = audioEngine.djQueue(displayTracks
      .filter((t) => !isNotInterested(t) && !isTrackDisliked(t))
      .map((t) => ({ ...t, playlistId: playlist.id })),isAutomixActive);
    if (playableTracks.length === 0) {
      showGlobalToast('Todas las canciones de esta lista están marcadas como No me gusta');
      return;
    }
    const pState = usePlayerStore.getState();
    const cleanCtxId = (pState.currentContextId || '').replace(/^spotify:(playlist|album):/i, '').split('?')[0].trim();
    const sameOrMissingContext = !cleanCtxId || cleanCtxId === cleanId;
    const queueHasPlaylist = playableTracks.length <= 1 || pState.queue.length > 1;
    const currentMatchesPlaylist = Boolean(
      currentTrack && playableTracks.some((t) => t.id === currentTrack.id || matchTrackId(t.id, currentTrack.id))
    );

    // 1. If this playlist is currently active (playing or paused), simply toggle play/pause!
    // This resumes smoothly without restarting to 0, skipping, or causing silence.
    if (currentMatchesPlaylist && sameOrMissingContext) {
      if (!queueHasPlaylist) {
        pState.syncContextQueue(playableTracks, playlist.id, activePlaylist.name || playlist.name);
      }
      togglePlay();
      return;
    }

    // 2. Starting fresh playback on this playlist
    const isShuffleActive = pState.shuffleMode !== 'off' || pState.isShuffle || shuffleMode !== 'off';
    const startTrack = pickPlaylistStartTrack(playableTracks, isShuffleActive) || playableTracks[0];

    playTrack(startTrack, playableTracks, playlist.id, activePlaylist.name || playlist.name);
  };

  const [rotatingTrackIndex, setRotatingTrackIndex] = useState(0);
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
        const nextTracks = tracks.filter((t) => {
          const tClean = (t.id || '').replace(/^spotify:track:/i, '').split('?')[0].trim();
          const matchId = t.id === track.id || t.id === clean || tClean === clean;
          const matchName = t.name && track.name &&
            t.name.toLowerCase().trim() === track.name.toLowerCase().trim() &&
            t.artists?.[0]?.name?.toLowerCase().trim() === track.artists?.[0]?.name?.toLowerCase().trim();
          return !matchId && !matchName;
        });
        setTracks(nextTracks);
        setActivePlaylist((prev) => ({
          ...prev,
          tracks: { total: nextTracks.length, items: nextTracks },
        }));
        setToastMessage('Canción eliminada de Canciones que te gustan');
        setTimeout(() => setToastMessage(null), 2500);
      }
    } else {
      openAddToPlaylistModal(track);
    }
  };

  useEffect(() => {
    if (!displayTracks || displayTracks.length <= 1 || isClipsModalOpen) return;
    const interval = setInterval(() => {
      setRotatingTrackIndex((prev) => (prev + 1) % displayTracks.length);
    }, 4000);
    return () => clearInterval(interval);
  }, [displayTracks, isClipsModalOpen]);

  const handleAddTrack = (track: Track) => {
    // (who added it only matters in shared playlists)
    const trackWithMeta: Track = {
      ...track,
      added_at: new Date().toISOString(),
    };

    // Like Spotify: a new song goes to the end
    const updatedTracks = [...tracks.filter((t) => t.id !== track.id), trackWithMeta];
    setTracks(updatedTracks);
    setActivePlaylist((prev) => ({
      ...prev,
      tracks: { total: updatedTracks.length, items: updatedTracks },
    }));

    if (isLikedPlaylist) {
      saveCustomLikedSong(trackWithMeta, user?.id, updatedTracks);
      const curLiked = usePlayerStore.getState().likedTrackIds;
      if (!curLiked.includes(track.id)) {
        usePlayerStore.setState({ likedTrackIds: [...curLiked, track.id] });
      }
    } else {
      saveCustomTrackToStorage(cleanId, false, trackWithMeta, user?.id, updatedTracks);
    }

    // Persist to store, cache, localStorage, and cloud Firestore
    const targetKey = isLikedPlaylist ? 'liked-songs' : cleanId;
    useSpotifyDataStore.getState().updatePlaylist(targetKey, {
      tracks: { total: updatedTracks.length, items: updatedTracks },
    });
    useSpotifyDataStore.getState().cachePlaylistDetails({
      ...activePlaylist,
      id: targetKey,
      tracks: { total: updatedTracks.length, items: updatedTracks },
    });
  };

  const isCurrentPlaylistPlaying =
    isPlaying && tracks.some((t) => t.id === currentTrack?.id);

  const containerRef = useRef<HTMLDivElement>(null);
  const [scrollY, setScrollY] = useState(0);

  useEffect(() => {
    const scrollParent = containerRef.current?.closest('.overflow-y-auto') || containerRef.current?.parentElement || window;
    const handleScroll = () => {
      if (scrollParent === window) {
        setScrollY(window.scrollY);
      } else {
        setScrollY((scrollParent as HTMLElement).scrollTop);
      }
    };
    scrollParent.addEventListener('scroll', handleScroll, { passive: true });
    return () => scrollParent.removeEventListener('scroll', handleScroll);
  }, []);

  const convertPhotosToBanners = useUIStore((s) => s.convertPhotosToBanners);
  const openAddToPlaylistModal = useUIStore((s) => s.openAddToPlaylistModal);
  const resolvedBanner = resolvePlaylistBanner(activePlaylist) || undefined;
  const shouldShowFullBleed = Boolean(convertPhotosToBanners || resolvedBanner);
  const bannerImgUrl = resolvedBanner || (convertPhotosToBanners ? activePlaylist.images?.[0]?.url : undefined);

  const coverUrl =
    isLikedPlaylist
      ? 'https://misc.scdn.co/liked-songs/liked-songs-640.jpg'
      : (resolvedBanner ||
          activePlaylist.images?.[0]?.url ||
          // No photo of its own: collage of its songs (or the first song's cover), like Spotify
          (getAutoPlaylistCover(tracks) !== EMPTY_PLAYLIST_COVER ? getAutoPlaylistCover(tracks) : undefined));

  useEffect(() => {
    let cancelled = false;
    if (coverUrl) {
      extractDominantColorFromImage(coverUrl).then((hex) => {
        if (!cancelled && hex) {
          setExtractedThemeColor(hex);
        }
      });
    }
    return () => {
      cancelled = true;
    };
  }, [coverUrl]);

  // Offline download state
  const [isDownloaded, setIsDownloaded] = useState<boolean>(() => isPlaylistDownloaded(cleanId));
  const [isDownloading, setIsDownloading] = useState<boolean>(false);
  const [downloadedTrackIds, setDownloadedTrackIds] = useState<Set<string>>(new Set());

  useEffect(() => {
    setIsDownloaded(isPlaylistDownloaded(cleanId));
    getAllDownloadedTrackIds().then(setDownloadedTrackIds);
    const unsubscribe = onDownloadsChanged(() => {
      getAllDownloadedTrackIds().then(setDownloadedTrackIds);
      setIsDownloaded(isPlaylistDownloaded(cleanId));
    });
    return unsubscribe;
  }, [cleanId]);

  // Automix / Transiciones inteligentes (Modo DJ)
  const allowMashups=React.useSyncExternalStore(subscribeMashups,mashupsEnabled,()=>false);
  const [mixStatus,setMixStatus]=useState('Buscando tonos…');
  const orderedSession = React.useRef<string>("");
  React.useSyncExternalStore(audioEngine.subscribeMixRows, audioEngine.getMixRows, audioEngine.getMixRows);
  useEffect(() => {
    if (isAutomixActive || !tracks?.length) return;
    const stop = new AbortController();
    void restoreDJAnalyses(tracks).catch(()=>{}).then(()=>preloadCatalog(tracks,stop.signal,()=>{}));
    return ()=>stop.abort();
  },[tracks,isAutomixActive]);

  const [audioFeatures, setAudioFeatures] = useState<Record<string, AudioFeature>>({});
  const originalTracksRef = useRef<Track[] | null>(null);
  useEffect(() => { originalTracksRef.current = null; }, [playlist.id]);

  useEffect(() => {
    let cancelled = false;
    if (!isAutomixActive) return;
    const stop = new AbortController();
    registerDJPlaylist(playlist.id);
    const source = tracks;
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
      setTracks(order);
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
  }, [tracks, isAutomixActive, playlist.id, allowMashups]);

  // Refresh BPM / key badges as soon as a song's real audio analysis arrives
  useEffect(() => {
    const onAnalysis = (e: Event) => {
      const id = (e as CustomEvent<{ id?: string }>).detail?.id;
      if (!id) return;
      const t = tracks.find((x) => cleanTrackId(x.id) === id);
      if (!t) return;
      setAudioFeatures((prev) => ({ ...prev, [id]: resolveClientSideRealFeature(id, t.name, t.artists?.[0]?.name) }));
    };
    window.addEventListener(TRACK_ANALYSIS_EVENT, onAnalysis);
    return () => window.removeEventListener(TRACK_ANALYSIS_EVENT, onAnalysis);
  }, [tracks]);

  const handleToggleDownload = async () => {
    if (isDownloading) return;
    if (isDownloaded) {
      await deleteDownloadedPlaylist(cleanId, tracks.map((t) => t.id));
      setIsDownloaded(false);
      setToastMessage('Descargas eliminadas de este dispositivo');
      setTimeout(() => setToastMessage(null), 2500);
    } else {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        setToastMessage('Estás en modo avión: conéctate a internet para descargar');
        setTimeout(() => setToastMessage(null), 3000);
        return;
      }
      if (!tracks || tracks.length === 0) {
        setToastMessage('No hay canciones para descargar en esta lista');
        setTimeout(() => setToastMessage(null), 2500);
        return;
      }
      setIsDownloading(true);
      setToastMessage(`Descargando ${tracks.length} canciones para modo avión...`);
      try {
        const res = await downloadPlaylist(activePlaylist, tracks, (completed, total) => {
          setToastMessage(`Descargando canciones (${completed}/${total})...`);
        });
        if (res && res.downloaded > 0) {
          setIsDownloaded(true);
          setToastMessage(`¡${res.downloaded} de ${res.total} canciones listas para modo avión!`);
        } else {
          setIsDownloaded(false);
          setToastMessage(res?.offline ? 'Sin conexión a internet para descargar' : 'No se ha podido extraer el audio de estas canciones');
        }
      } catch {
        setToastMessage('Error al descargar canciones');
      } finally {
        setIsDownloading(false);
        setTimeout(() => setToastMessage(null), 4000);
      }
    }
  };

  const [isRefreshingTracks, setIsRefreshingTracks] = useState(false);

  const handleSyncPlaylistSongs = async () => {
    if (isRefreshingTracks) return;
    const plId = activePlaylist.id || playlist.id;
    const cleanPl = plId.replace(/^spotify:(playlist|album):/i, '').split('?')[0].trim();
    const isImportedSpotify = /^imported-sp-/i.test(cleanPl);

    if (!isRemoteSyncableSpotifyPlaylist(plId, activePlaylist)) {
      if (cleanPl.startsWith('sf-')) {
        setIsRefreshingTracks(true);
        try {
          await refreshSpotifreeMixes(true);
          const fresh = useSpotifreeMixes.getState().mixes.find((m) => m.id === cleanPl || m.id === plId);
          if (fresh?.tracks?.items && fresh.tracks.items.length > 0) {
            const merged = fresh.tracks.items;
            setTracks(merged);
            setActivePlaylist((prev) => ({ ...prev, tracks: { total: merged.length, items: merged } }));
            setToastMessage(`Mix actualizado (${merged.length} canciones)`);
            setTimeout(() => setToastMessage(null), 3000);
            return;
          }
        } catch {}
        finally {
          setIsRefreshingTracks(false);
        }
      }
      setToastMessage('Lista propia de Spotifree');
      setTimeout(() => setToastMessage(null), 3000);
      return;
    }

    setIsRefreshingTracks(true);
    setToastMessage('Sincronizando canciones...');
    try {
      const isLiked = isLikedPlaylist;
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
            activePlaylist || playlist,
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
          setToastMessage(`Lista actualizada (${preservedData.tracks?.items?.length || data.tracks.items.length} canciones)`);
          return;
        }
      }
      setToastMessage('No se pudieron obtener canciones nuevas');
    } catch {
      setToastMessage('Error al actualizar la lista');
    } finally {
      setIsRefreshingTracks(false);
      setTimeout(() => setToastMessage(null), 3000);
    }
  };

  const handleSavePlaylistEdit = () => {
    const trimmedName = editName.trim() || activePlaylist.name;
    const trimmedDesc = editDesc.trim();
    const updatedImages = editCover.trim() ? [{ url: editCover.trim() }] : activePlaylist.images;
    
    const updated: Partial<Playlist> = {
      name: trimmedName,
      description: trimmedDesc,
      images: updatedImages,
      custom_metadata_edited: true,
    } as any;

    updatePlaylist(activePlaylist.id, updated);
    setActivePlaylist((prev) => ({ ...prev, ...updated }));
    setIsEditModalOpen(false);
    setToastMessage('Playlist actualizada con éxito');
    setTimeout(() => setToastMessage(null), 2500);
  };

  /** Editar › Guardar: removed songs go through the usual removal (kept removed, synced) and the
   *  new order is saved to the playlist (store, this device and the account) */
  const handleEditSave = (order: Track[], removed: Track[]) => {
    const targetKey = isLikedPlaylist ? 'liked-songs' : cleanId;
    for (const t of removed) handleRemoveTrackFromPlaylist(t.id, t);
    setTracks(order);
    setActivePlaylist((prev) => ({ ...prev, tracks: { total: order.length, items: order } }));
    // A hand-made order is shown as it is
    setSortKey('custom');
    savePlaylistSort(playlist.id, 'custom');
    useSpotifyDataStore.getState().updatePlaylist(targetKey, { tracks: { total: order.length, items: order } });
    useSpotifyDataStore.getState().cachePlaylistDetails({ ...activePlaylist, id: targetKey, tracks: { total: order.length, items: order } });
    setToastMessage(removed.length ? `Playlist actualizada · ${removed.length} quitada${removed.length === 1 ? '' : 's'}` : 'Orden guardado');
    setTimeout(() => setToastMessage(null), 2500);
  };

  const handleRemoveTrackFromPlaylist = (trackId: string, trackObj?: Track) => {
    useSpotifyDataStore.getState().removeTrackFromPlaylist(activePlaylist.id, trackId, trackObj);
    useSpotifyDataStore.getState().removeTrackFromPlaylist(cleanId, trackId, trackObj);
    const cleanTrack = (trackId || '').replace(/^spotify:track:/i, '').split('?')[0].trim();
    const filterFn = (t: Track) => {
      const c = (t.id || '').replace(/^spotify:track:/i, '').split('?')[0].trim();
      const matchId = t.id === trackId || t.id === cleanTrack || c === cleanTrack || t.id === `spotify:track:${cleanTrack}`;
      const matchName = trackObj && t.name && trackObj.name &&
        t.name.toLowerCase().trim() === trackObj.name.toLowerCase().trim() &&
        t.artists?.[0]?.name?.toLowerCase().trim() === trackObj.artists?.[0]?.name?.toLowerCase().trim();
      return !matchId && !matchName;
    };

    setTracks((prev) => prev.filter(filterFn));
    setActivePlaylist((prev) => {
      const nextItems = (prev.tracks?.items || []).filter(filterFn);
      return {
        ...prev,
        tracks: { total: nextItems.length, items: nextItems },
      };
    });
    setToastMessage('Canción eliminada de la playlist');
    setTimeout(() => setToastMessage(null), 2500);
  };

  // Synchronize DJ / Automix state when toggled externally (e.g. mutual exclusivity from shuffle)
  useEffect(() => {
    const handleDjChange = (e: any) => {
      const enabled = Boolean(e?.detail?.enabled);
      setIsAutomixActive(enabled);
      if (!enabled && originalTracksRef.current && originalTracksRef.current.length > 0) {
        setTracks(deduplicateTracks(originalTracksRef.current));
        originalTracksRef.current = null;
      }
    };
    window.addEventListener('spotifree_dj_mode_changed', handleDjChange);
    return () => window.removeEventListener('spotifree_dj_mode_changed', handleDjChange);
  }, []);

  const handleToggleAutomix = () => {
    const next = !isAutomixActive;
    setIsAutomixActive(next);
    try {
      window.localStorage.setItem('spotifree_dj_mode', String(next));
      window.localStorage.setItem('spotifree_dj_mode_desktop', String(next));
      window.dispatchEvent(new CustomEvent('spotifree_dj_mode_changed', { detail: { enabled: next } }));
      (audioEngine as any).resetTransitionState?.();
    } catch {}

    if (next) {
      // Mutual Exclusivity: Turning DJ ON automatically disables Shuffle
      const pState = usePlayerStore.getState();
      const currentTrk = pState.currentTrack;

      // 1. Save original order before harmonic sorting (deduplicated)
      if (!originalTracksRef.current || originalTracksRef.current.length === 0) {
        originalTracksRef.current = deduplicateTracks([...tracks]);
      }
      // 2. New DJ session: build harmonious set order
      const seed = startNewDJSession();
      const { order: proposed, strategy } = buildDJSetOrder(tracks, seed);
      const initial = tracks;
      const order = initial.some((t,i)=>i>0 && djTransitionService.getSavedTransitionConfig(initial[i-1].id,t.id)) ? initial : proposed;
      console.info(`[DJ] Nueva sesión: orden "${SET_STRATEGY_LABELS[strategy]}" (${getSessionFlavour(seed)})`);

      // If a song is actively playing from this playlist, keep it at the top so it doesn't reset or jump!
      let finalOrder = order;
      if (currentTrk && tracks.some((t) => t.id === currentTrk.id || matchTrackId(t.id, currentTrk.id))) {
        const withoutCurrent = order.filter((t) => t.id !== currentTrk.id && !matchTrackId(t.id, currentTrk.id));
        const playingTrackObj = tracks.find((t) => t.id === currentTrk.id || matchTrackId(t.id, currentTrk.id)) || currentTrk;
        finalOrder = [playingTrackObj, ...withoutCurrent];
      }

      setTracks(deduplicateTracks(finalOrder));

      if (pState.isShuffle || pState.shuffleMode !== 'off') {
        usePlayerStore.setState({
          shuffleMode: 'off',
          isShuffle: false,
          shuffleVersion: pState.shuffleVersion + 1,
          playedInShuffle: [],
          preselectedNextTrackId: null,
          queue: deduplicateTracks(finalOrder),
          originalQueue: deduplicateTracks(finalOrder),
        });
      } else if (pState.currentContextId === playlist.id && currentTrk) {
        // Keep upcoming tracks in DJ set order without interrupting current playback
        usePlayerStore.setState({
          queue: deduplicateTracks(finalOrder),
        });
      }

    } else {
      // 3. Restore exact original order when leaving DJ mode
      if (originalTracksRef.current && originalTracksRef.current.length > 0) {
        setTracks(deduplicateTracks(originalTracksRef.current));
        originalTracksRef.current = null;
      }
    }
  };

  const handleSharePlaylist = async () => {
    const fallbackUrl = `${window.location.origin}/?playlist=${encodeURIComponent(cleanId)}`;
    const shareUrl = await createPlaylistShareLink(cleanId).catch(() => fallbackUrl);
    const shareData = {
      title: playlist.name,
      text: `Escucha ${playlist.name} en Spotifree`,
      url: shareUrl,
    };

    saveSharedPlaylist({
      id: cleanId,
      name: playlist.name,
      description: playlist.description,
      coverUrl,
      ownerId: user?.id || 'me',
      ownerName: playlist.owner?.display_name || user?.display_name || 'Spotify',
      tracks,
      isCollaborative: true,
      updatedAt: Date.now(),
    });

    if (navigator.share) {
      try {
        await navigator.share(shareData);
        return;
      } catch (e) {}
    }

    try {
      await navigator.clipboard.writeText(shareUrl);
      setToastMessage('¡Enlace copiado al portapapeles!');
      setTimeout(() => setToastMessage(null), 3000);
    } catch {
      setToastMessage('¡Playlist compartida!');
      setTimeout(() => setToastMessage(null), 2500);
    }
  };

  if (
    playlist.id === 'spotify-dj' ||
    playlist.id === 'dj' ||
    playlist.name?.toLowerCase().trim() === 'dj' ||
    (playlist as any).is_dj
  ) {
    return (
      <AIDJView
        isMobile
        onBack={() => onBack?.()}
        onOpenPlayer={() => {
          if (typeof window !== 'undefined') {
            window.dispatchEvent(new CustomEvent('spotifree_open_full_player'));
          }
        }}
      />
    );
  }

  const joined=isAutomixActive&&allowMashups?audioEngine.djRows(displayTracks):[];
  return (
    <div
      ref={containerRef}
      className="select-none min-h-screen text-white font-['SpotifyMixUI'] pb-36 relative overflow-hidden"
      style={{
        backgroundColor: extractedThemeColor,
        backgroundImage: 'linear-gradient(180deg, rgba(0,0,0,0.15) 0%, rgba(18,18,18,0.85) 280px, #121212 420px)',
      }}
    >
      {/* Ambient atmospheric aura & glow shine at the top */}
      <div
        className="absolute -top-20 left-1/2 -translate-x-1/2 w-[340px] h-[340px] rounded-full pointer-events-none blur-[90px] opacity-50 z-0"
        style={{ backgroundColor: extractedThemeColor }}
      />

      {/* Hero / Header matching Spotify Mobile */}
      {isArtist ? (
        <div className="relative w-full">
          {/* Full panoramic artist hero banner */}
          <div className="relative w-full h-80 overflow-hidden bg-[#242424]">
            {coverUrl ? (
              <img
                src={coverUrl}
                alt={playlist.name}
                onError={handleImageError}
                className="w-full h-full object-cover object-top"
              />
            ) : (
              <div className="w-full h-full flex items-center justify-center text-white/40">
                <svg width="72" height="72" viewBox="0 0 24 24" fill="currentColor">
                  <path d="M12 12c2.21 0 4-1.79 4-4s-1.79-4-4-4-4 1.79-4 4 1.79 4 4 4zm0 2c-2.67 0-8 1.34-8 4v2h16v-2c0-2.66-5.33-4-8-4z" />
                </svg>
              </div>
            )}
            <div className="absolute inset-0 bg-gradient-to-t from-[#121212] via-black/35 to-black/30" />
            
            {/* Top Bar Floating Buttons */}
            <div
              className="absolute top-0 left-0 right-0 z-20 px-4 pb-3 flex items-center justify-between"
              style={{ paddingTop: 'calc(12px + var(--sat))' }}
            >
              <button
                onClick={onBack}
                className="p-1.5 text-white hover:text-white/80 active:scale-90 transition-transform -ml-1 cursor-pointer"
                title="Atrás"
              >
                <svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor">
                  <path d="M15.54 21.15L6.39 12l9.15-9.15.71.71L7.81 12l8.44 8.44-.71.71z" />
                </svg>
              </button>
            </div>

            {/* Bottom Artist Info */}
            <div className="absolute bottom-5 left-5 right-5 space-y-1">
              <div className="flex items-center gap-1.5 text-xs font-bold text-white mb-1.5">
                <VerifiedArtistNativeIcon size={20} className="text-[#3d91f4]" />
                <span>Artista verificado</span>
              </div>
              <h1 className="text-4xl font-black text-white font-['SpotifyMixUITitle'] leading-none truncate">
                {playlist.name}
              </h1>
              <p className="text-xs text-[#b3b3b3] font-medium pt-1">
                {getArtistMonthlyListeners(playlist.name)}
              </p>
            </div>
          </div>
        </div>
      ) : (
        <>
          {/* Dynamic Top Floating Navigation Bar (becomes solid opaque sticky header on scroll) */}
          <div
            className={`sticky top-0 z-30 px-3 sm:px-4 pb-2.5 sm:pb-3 flex items-center justify-between transition-colors duration-200 ${
              scrollY > 160
                ? 'bg-[#121212] shadow-md'
                : 'bg-transparent'
            }`}
            style={{ paddingTop: 'calc(10px + var(--sat))' }}
          >
            <button
              onClick={onBack}
              className="w-8 h-8 sm:w-9 sm:h-9 rounded-full flex items-center justify-center text-white hover:text-white/80 active:scale-90 transition-transform -ml-1 cursor-pointer bg-black/40 backdrop-blur-sm shrink-0"
              title="Atrás"
            >
              <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor">
                <path d="M15.54 21.15L6.39 12l9.15-9.15.71.71L7.81 12l8.44 8.44-.71.71z" />
              </svg>
            </button>

            <span
              className={`font-bold text-xs sm:text-sm text-white truncate max-w-[170px] sm:max-w-[220px] transition-opacity duration-200 ${
                scrollY > 160 ? 'opacity-100' : 'opacity-0 pointer-events-none'
              }`}
            >
              {activePlaylist.name}
            </span>

            <button
              onClick={() => setIsOptionsOpen(true)}
              className="w-8 h-8 sm:w-9 sm:h-9 rounded-full flex items-center justify-center text-white hover:text-white/80 cursor-pointer active:scale-90 transition-transform bg-black/40 backdrop-blur-sm shrink-0"
              title="Más opciones de la playlist"
            >
              <OptionsNativeIcon size={18} className="text-white" />
            </button>
          </div>

          {shouldShowFullBleed ? (
            /* Full-Bleed Hero for Mobile (matching Spotify Photo 7 1:1) */
            <>
              <div
                className="relative w-full -mt-[52px] h-[340px] overflow-hidden flex flex-col justify-end p-5 select-none"
                style={{
                  transform: `translateY(-${Math.min(scrollY * 0.25, 40)}px)`,
                  transition: 'transform 0.1s ease-out',
                }}
              >
                <img
                  src={toHDImage(bannerImgUrl || coverUrl)}
                  alt={playlist.name}
                  onError={handleImageError}
                  className="absolute inset-0 w-full h-full object-cover object-center pointer-events-none"
                />
                {/* Dynamic Gradient darkening towards the bottom for pure contrast */}
                <div className="absolute inset-0 bg-gradient-to-t from-[#121212] via-black/40 to-transparent pointer-events-none" />

                <div className="relative z-10 space-y-1">
                  <h1 className="text-4xl md:text-5xl font-black text-white font-['SpotifyMixUITitle'] leading-none tracking-tight drop-shadow-lg">
                    {playlist.name}
                  </h1>
                </div>
              </div>

              {/* Sub-header details under the full bleed photo */}
              <div className="px-5 pt-3 pb-2 space-y-2">
                {sanitizePlaylistDescription(playlist.description) && (
                  <p className="text-[13px] font-medium text-white/85 leading-relaxed">
                    {sanitizePlaylistDescription(playlist.description)}
                  </p>
                )}
                <div className="flex items-center gap-1.5 text-xs text-white/90 font-bold">
                  <SpotifyBadgeIcon size={18} />
                  <span className="text-white font-black">{playlist.owner?.display_name || user?.display_name || 'Spotify'}</span>
                </div>
                {sharedCode && <SharedMembersRow code={sharedCode} />}
                <div className="text-xs text-[#b3b3b3] font-medium">
                  {tracks.length} {tracks.length === 1 ? 'canción' : 'canciones'}
                </div>
              </div>
            </>
          ) : (
            /* Classic Regular Playlist Hero (Centered Square Cover Box) */
            <div className="px-6 pt-4 pb-4 flex flex-col items-center text-center">
              <div
                onClick={() => {
                  if (canManageThisPlaylist) setIsEditScreenOpen(true);
                }}
                className={`w-52 h-52 rounded-lg overflow-hidden shadow-[0_16px_36px_rgba(0,0,0,0.85)] bg-black mb-4 border border-white/10 relative z-10 shrink-0 ${canManageThisPlaylist ? 'cursor-pointer active:scale-98 transition-transform' : ''}`}
                title={canManageThisPlaylist ? 'Toca para editar imagen y nombre' : undefined}
              >
                {coverUrl ? (
                  <img
                    src={toHDImage(coverUrl)}
                    alt={playlist.name}
                    onError={handleImageError}
                    className="w-full h-full object-cover opacity-100 block"
                  />
                ) : (
                  <div className="w-full h-full flex items-center justify-center text-white/40">
                    <svg width="56" height="56" viewBox="0 0 24 24" fill="currentColor">
                      <path d="M12 3v10.55c-.59-.34-1.27-.55-2-.55-2.21 0-4 1.79-4 4s1.79 4 4 4 4-1.79 4-4V7h4V3h-6z" />
                    </svg>
                  </div>
                )}
              </div>
              <h1
                onClick={() => {
                  if (canManageThisPlaylist) setIsEditScreenOpen(true);
                }}
                className={`text-2xl font-black text-white font-['SpotifyMixUITitle'] leading-tight mb-2 ${canManageThisPlaylist ? 'cursor-pointer hover:underline' : ''}`}
                title={canManageThisPlaylist ? 'Toca para editar el nombre' : undefined}
              >
                {activePlaylist.name}
              </h1>
              {sanitizePlaylistDescription(activePlaylist.description) && (
                <p className="text-[13px] font-medium text-white/70 leading-relaxed max-w-sm mb-2">
                  {sanitizePlaylistDescription(activePlaylist.description)}
                </p>
              )}
              <div className="flex items-center gap-1.5 text-xs text-[#b3b3b3] font-medium flex-wrap justify-center">
                <SpotifyBadgeIcon size={16} />
                <span className="text-white font-bold">{activePlaylist.owner?.display_name || user?.display_name || 'Spotify'}</span>
                <span>•</span>
                <span>
                  {activePlaylist.type === 'album' || cleanId.startsWith('alb-')
                    ? `Álbum${(activePlaylist as any).release_date ? ` • ${String((activePlaylist as any).release_date).split('-')[0]}` : ''}`
                    : `${tracks.length} ${tracks.length === 1 ? 'canción' : 'canciones'}`}
                </span>
              </div>
              {sharedCode && (
                <div className="mt-2">
                  <SharedMembersRow code={sharedCode} />
                </div>
              )}
            </div>
          )}
        </>
      )}

      {/* Action Row matching Spotify Mobile */}
      <div className="px-3 sm:px-5 py-2 flex items-center justify-between gap-1 flex-nowrap">
        {/* Left cluster: 1) Slides/Clips preview, 2) Add/Check (+ / ✓) to library, 3) Share (+ Download) */}
        <div className="flex items-center gap-2 sm:gap-3.5 shrink-0">
          {/* 1. Slides / Previews / Clips of songs on the far left */}
          {displayTracks.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setClipsTracks(displayTracks);
                setClipsInitialIndex(rotatingTrackIndex);
                setIsClipsModalOpen(true);
              }}
              className="group/thumb relative w-8 h-8 sm:w-9 sm:h-9 rounded-lg overflow-hidden shadow-md bg-[#282828] shrink-0 border border-white/20 active:scale-90 transition-all cursor-pointer ring-1 ring-white/10"
              title="Ver clips y avances de la playlist"
            >
              <img
                key={displayTracks[rotatingTrackIndex]?.id || rotatingTrackIndex}
                src={
                  displayTracks[rotatingTrackIndex]?.album?.images?.[0]?.url ||
                  (displayTracks[rotatingTrackIndex] as any)?.image ||
                  coverUrl
                }
                alt={displayTracks[rotatingTrackIndex]?.name || 'Preview clip'}
                onError={handleImageError}
                className="w-full h-full object-cover transition-all duration-700"
              />
              <div className="absolute inset-0 bg-black/25 flex items-center justify-center">
                <div className="w-4 h-4 rounded-full bg-black/60 backdrop-blur-sm flex items-center justify-center text-white">
                  <PlayNativeIcon size={8} className="ml-0.5 text-white" />
                </div>
              </div>
            </button>
          )}

          {/* 2. Add (+ / ✓) to Library */}
          {isArtist ? (
            <button
              onClick={handleToggleLibrary}
              className="px-2.5 py-1 sm:px-4 sm:py-1.5 rounded-full border border-white/30 text-white font-bold text-[11px] sm:text-xs uppercase hover:border-white active:scale-95 transition-all cursor-pointer whitespace-nowrap"
            >
              {isSavedInLibrary ? 'Siguiendo' : 'Seguir'}
            </button>
          ) : (
            <button
              onClick={handleToggleLibrary}
              className="text-white hover:scale-105 active:scale-90 transition-transform cursor-pointer"
              title={isSavedInLibrary ? 'Guardada en tu biblioteca (clic para eliminar)' : 'Añadir a tu biblioteca'}
            >
              {isSavedInLibrary ? (
                <CheckCircleNativeIcon size={24} className="text-[#1ed760]" />
              ) : (
                <PlusCircleNativeIcon size={24} className="text-white/80 hover:text-white" />
              )}
            </button>
          )}

          {/* 3. Share playlist button */}
          <button
            onClick={handleSharePlaylist}
            className="text-white/80 hover:text-white active:scale-90 transition-transform cursor-pointer p-0.5"
            title="Compartir playlist"
          >
            <ShareNativeIcon size={20} className="text-white/80 hover:text-white" />
          </button>

          {Boolean(sharedCode) && !isLikedPlaylist && !isArtist && !isAlbum && !isFolder && (
            <CollaborativePlaylistControl
              playlist={activePlaylist}
              sharedCode={sharedCode}
              compact
              accentColor={extractedThemeColor}
            />
          )}

          {/* Download button (compact beside share) */}
          {!isArtist && (
            <button
              onClick={handleToggleDownload}
              className="hover:scale-105 active:scale-90 transition-transform cursor-pointer p-0.5"
              title={isDownloaded ? 'Descargado (escucha offline)' : 'Descargar para escuchar offline'}
            >
              {isDownloading ? (
                <div className="w-5 h-5 border-2 border-white/30 border-t-[#1ed760] rounded-full animate-spin" />
              ) : isDownloaded ? (
                <DownloadActiveCircleNativeIcon size={21} className="text-[#1ed760]" />
              ) : (
                <DownloadCircleNativeIcon size={21} className="text-white/80 hover:text-white" />
              )}
            </button>
          )}

          {/* 3-dots More options button (...) */}
          <button
            onClick={() => setIsOptionsOpen(true)}
            className="text-white/80 hover:text-white active:scale-90 transition-transform cursor-pointer p-0.5"
            title={isArtist ? 'Más opciones del artista' : 'Más opciones de la playlist'}
          >
            <OptionsNativeIcon size={20} className="text-white/80 hover:text-white" />
          </button>
        </div>

        {/* Subtle spacing gap between left tools and playback controls */}
        <div className="flex-1 min-w-[6px]" />

        {/* Right cluster: 4) DJ Mode, 5) Shuffle selector, 6) Large Play */}
        <div className="flex items-center gap-1 sm:gap-2.5 shrink-0">
          {/* 4. DJ Mixer Faders Toggle Button */}
          <button
            onClick={handleToggleAutomix}
            className={`p-1.5 sm:p-2 rounded-full transition-all cursor-pointer relative flex items-center justify-center active:scale-90 ${
              isAutomixActive ? 'text-[#1ed760]' : 'text-white/70 hover:text-white'
            }`}
            title={
              isAutomixActive
                ? 'Modo DJ activado: BPM, tonalidad armónica y transiciones inteligentes'
                : 'Activar Modo DJ'
            }
          >
            <AutomixNativeIcon
              size={22}
              className={isAutomixActive ? 'text-[#1ed760]' : 'text-white/70 hover:text-white'}
            />
          </button>
            {isAutomixActive && allowMashups && <span role="status" className="text-[11px] leading-tight text-[#b3b3b3] max-w-[78px]">{joined.length ? joined.length+' mashup'+(joined.length===1?'':'s') : mixStatus}</span>}

          {/* 5. Shuffle button (dos flechitas) */}
          <button
            onClick={toggleShuffle}
            className={`p-1.5 sm:p-2 transition-colors relative flex flex-col items-center active:scale-90 cursor-pointer ${
              shuffleMode !== 'off' ? 'text-[#1ed760]' : 'text-white/70 hover:text-white'
            }`}
            title="Reproducción aleatoria"
          >
            {shuffleMode === 'smart' ? (
              <SmartShuffleNativeIcon size={22} className="text-[#1ed760]" />
            ) : (
              <ShuffleNativeIcon size={22} className={shuffleMode === 'all' ? 'text-[#1ed760]' : 'text-white/70'} />
            )}
          </button>

          {/* 6. Play Button: Authentic Vinyl Turntable (Modo DJ) or Classic Green */}
          {isAutomixActive ? (
            <button
              onClick={handlePlayAll}
              className="relative w-12 h-12 sm:w-14 sm:h-14 rounded-full p-[2px] sm:p-[2.5px] bg-[#1ed760] shadow-[0_0_20px_rgba(30,215,96,0.7)] hover:scale-105 active:scale-95 transition-all flex items-center justify-center cursor-pointer group shrink-0"
              title={isCurrentPlaylistPlaying ? 'Pausar (Modo DJ)' : 'Reproducir con transiciones DJ'}
            >
              {/* Outer vinyl chassis */}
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

                <div className="relative z-10 w-6 h-6 sm:w-7 sm:h-7 rounded-full bg-[#181818] border border-white/15 flex items-center justify-center shadow-lg pointer-events-none">
                  {isCurrentPlaylistPlaying ? (
                    <PauseNativeIcon size={14} className="text-white drop-shadow-md" />
                  ) : (
                    <PlayNativeIcon size={14} className="text-white ml-0.5 drop-shadow-md" />
                  )}
                </div>
              </div>
            </button>
          ) : (
            <button
              onClick={handlePlayAll}
              className="w-12 h-12 sm:w-14 sm:h-14 rounded-full bg-[#1ed760] hover:scale-106 active:scale-95 shadow-2xl flex items-center justify-center text-black transition-all cursor-pointer shrink-0"
              title={isCurrentPlaylistPlaying ? 'Pausar' : 'Reproducir'}
            >
              {isCurrentPlaylistPlaying ? (
                <PauseNativeIcon size={22} className="text-black" />
              ) : (
                <PlayNativeIcon size={22} className="text-black ml-0.5" />
              )}
            </button>
          )}
        </div>
      </div>

      {!isArtist && !isAlbum && !isFolder && (tracks.length > 0 || canManageThisPlaylist) && (
        <PlaylistToolbar
          canEdit={canManageThisPlaylist}
          sortKey={sortKey}
          onAdd={() => setIsAddScreenOpen(true)}
          onEdit={() => setIsEditScreenOpen(true)}
          onSort={() => setIsSortSheetOpen(true)}
        />
      )}

      {isArtist && (
        <div className="px-5 pt-3 pb-1 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-xl font-black text-white font-['SpotifyMixUITitle']">
            {showRemixesOnly ? 'Remixes, Leaks e Inéditas' : 'Populares'}
          </h2>
          <button
            type="button"
            onClick={async () => {
              if (showRemixesOnly) {
                setShowRemixesOnly(false);
                return;
              }
              if (artistVaultTracks.length === 0) {
                setIsLoadingVault(true);
                try {
                  const res = await fetch(`/api/spotify/playlist/sc-vault-${encodeURIComponent(playlist.name)}`);
                  if (res.ok) {
                    const data = await res.json();
                    const items = Array.isArray(data?.tracks?.items) ? data.tracks.items : [];
                    setArtistVaultTracks(items);
                  }
                } catch {} finally {
                  setIsLoadingVault(false);
                }
              }
              setShowRemixesOnly(true);
            }}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[11px] font-bold border transition-all cursor-pointer ${
              showRemixesOnly
                ? 'bg-white text-black border-white shadow-sm'
                : 'bg-white/10 active:bg-white/20 text-white/90 border-white/10 hover:border-white/40'
            }`}
            title="Filtrar canciones populares por remixes, versiones slowed e inéditas"
          >
            <span>{isLoadingVault ? 'Cargando remixes...' : 'Remixes, Leaks y Slowed'}</span>
          </button>
        </div>
      )}


      {/* Track List */}
      <div className="px-4 pt-2 space-y-1">
        {loading ? (
          <div className="space-y-1 py-1" aria-label="Cargando canciones">
            {[0, 1, 2, 3, 4, 5, 6, 7].map((n) => (
              <div key={n} className="flex items-center gap-3 py-1.5" style={{ opacity: 1 - n * 0.09 }}>
                <div className="w-12 h-12 rounded spf-skeleton shrink-0" />
                <div className="flex-1 space-y-2">
                  <div className="h-3.5 rounded-full spf-skeleton" style={{ width: `${62 - (n % 3) * 12}%` }} />
                  <div className="h-3 rounded-full spf-skeleton" style={{ width: `${38 - (n % 2) * 10}%` }} />
                </div>
              </div>
            ))}
          </div>
        ) : tracks.length === 0 ? (
          <div className="p-4 text-center space-y-4">
            {((typeof navigator !== 'undefined' && navigator.onLine === false) || networkError) ? (
              <div className="py-12 px-4 flex flex-col items-center justify-center text-center">
                <div className="w-16 h-16 rounded-full bg-white/5 border border-white/10 flex items-center justify-center mb-4 text-[#b3b3b3]">
                  <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <line x1="1" y1="1" x2="23" y2="23" />
                    <path d="M16.72 11.06A10.94 10.94 0 0 1 19 12.55" />
                    <path d="M5 12.55a10.94 10.94 0 0 1 5.17-2.39" />
                    <path d="M10.71 5.05A16 16 0 0 1 22.58 9" />
                    <path d="M1.42 9a15.91 15.91 0 0 1 4.7-2.88" />
                    <path d="M8.53 16.11a6 6 0 0 1 6.95 0" />
                    <line x1="12" y1="20" x2="12.01" y2="20" />
                  </svg>
                </div>
                <h3 className="text-base font-bold text-white mb-1.5 font-['SpotifyMixUITitle']">{navigator.onLine === false ? 'Sin conexión a Internet' : 'No se pudieron cargar las canciones'}</h3>
                <p className="text-xs text-[#b3b3b3] max-w-xs mb-5">
                  {navigator.onLine === false ? 'Comprueba tu conexión de red o el modo avión. El contenido de esta playlist no está disponible sin conexión porque aún no se ha descargado.' : 'Inténtalo de nuevo o comprueba si tienes acceso a este contenido.'}
                </p>
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => {
                      setNetworkError(false);
                      setReloadCounter((c) => c + 1);
                    }}
                    className="px-5 py-2.5 rounded-full bg-white text-black text-xs font-bold hover:scale-105 active:scale-95 transition-transform cursor-pointer"
                  >
                    Reintentar
                  </button>
                  <button
                    type="button"
                    onClick={onBack}
                    className="px-5 py-2.5 rounded-full bg-white/10 text-white text-xs font-bold hover:bg-white/20 active:scale-95 transition-colors border border-white/10 cursor-pointer"
                  >
                    Volver
                  </button>
                </div>
              </div>
            ) : isLikedPlaylist ? (
              <div className="p-4 bg-[#181818] border border-white/10 rounded-2xl text-left space-y-2 shadow-lg">
                <div className="flex items-center gap-2 font-bold text-white text-sm">
                  <svg width="18" height="18" viewBox="0 0 16 16" fill="#1ed760" className="shrink-0">
                    <path d="M8 0a8 8 0 1 0 0 16A8 8 0 0 0 8 0m.75 4.5v5h-1.5v-5zm0 6.5v1.5h-1.5V11z"/>
                  </svg>
                  <span>Colección privada en Spotify</span>
                </div>
                <p className="text-xs text-[#b3b3b3] leading-relaxed">
                  Tu lista de <em>«Canciones que te gustan»</em> es una colección personal privada y protegida en Spotify. Añade tus temas favoritos con el buscador inferior para crear y personalizar tu lista aquí.
                </p>
              </div>
            ) : (
              <div className="py-2">
                <p className="text-sm font-bold text-white">Esta lista está vacía</p>
                <p className="text-xs text-[#b3b3b3] mt-1">Busca canciones a continuación para añadirlas a tu lista.</p>
              </div>
            )}

            {/* In-place Track Searcher matching Spotify Mobile (Only shown if user can add tracks and is online) */}
            {canAddTracksToThisList && !networkError && (typeof navigator === 'undefined' || navigator.onLine !== false) && (
              <div className="space-y-3 pt-2">
              <div className="relative w-full">
                <div className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#b3b3b3] pointer-events-none">
                  <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor">
                    <path d="M7 1.75a5.25 5.25 0 1 0 0 10.5 5.25 5.25 0 0 0 0-10.5zM.25 7a6.75 6.75 0 1 1 12.096 4.12l3.184 3.185a.75.75 0 1 1-1.06 1.06L11.286 12.18A6.75 6.75 0 0 1 .25 7z" />
                  </svg>
                </div>
                <input
                  type="text"
                  value={addSearchQuery}
                  onChange={(e) => setAddSearchQuery(e.target.value)}
                  placeholder="Buscar canciones o artistas para añadir..."
                  className="w-full h-11 pl-10 pr-9 bg-[#242424] text-white text-xs rounded-full outline-none placeholder:text-[#a7a7a7] border border-white/10 focus:border-white/30 transition-all"
                />
                {addSearchQuery && (
                  <button
                    onClick={() => {
                      setAddSearchQuery('');
                      setAddSearchResults([]);
                    }}
                    className="absolute right-3.5 top-1/2 -translate-y-1/2 text-[#b3b3b3] hover:text-white text-xs p-1 cursor-pointer"
                  >
                    ✕
                  </button>
                )}
              </div>

              {isSearchingAdd && (
                <div className="py-3 text-xs text-[#b3b3b3] flex items-center justify-center gap-2">
                  <div className="w-3.5 h-3.5 border-2 border-white/20 border-t-white rounded-full animate-spin" />
                  <span>Buscando temas...</span>
                </div>
              )}

              <div className="space-y-1.5 text-left">
                {!addSearchQuery && (
                  <div className="flex items-center justify-between px-1 pt-1 pb-1">
                    <p className="text-xs font-bold text-[#b3b3b3]">{noNewSuggestions ? 'Sin nuevas sugerencias de YouTube' : 'Recomendadas para ti'}</p>
                    <button
                      onClick={() => loadRecommendations(true)}
                      disabled={isLoadingSuggestions}
                      className="text-[11px] font-bold text-[#1ed760] active:scale-95 flex items-center gap-1 cursor-pointer"
                      title="Actualizar recomendaciones"
                    >
                      <svg
                        width="10"
                        height="10"
                        viewBox="0 0 16 16"
                        fill="currentColor"
                        className={isLoadingSuggestions ? 'animate-spin' : ''}
                      >
                        <path d="M13.65 2.35a8 8 0 1 0 1.63 8.65.75.75 0 1 0-1.39-.56A6.5 6.5 0 1 1 12.5 3.5H9.75a.75.75 0 0 0 0 1.5H14a.75.75 0 0 0 .75-.75V0a.75.75 0 0 0-1.5 0v2.35z" />
                      </svg>
                      <span>{isLoadingSuggestions ? 'Actualizando...' : 'Actualizar'}</span>
                    </button>
                  </div>
                )}
                {(addSearchQuery ? addSearchResults : popularSuggestions).map((trk) => {
                  const alreadyInList = tracks.some(
                    (t) => t.id === trk.id || (t.name === trk.name && t.artists[0]?.name === trk.artists[0]?.name)
                  );
                  const trackCover = trk.album?.images?.[0]?.url;

                  return (
                    <div
                      key={trk.id}
                      onClick={() => {
                        const currentClean = (currentTrack?.id || '').replace(/^spotify:track:/i, '').split('?')[0].trim();
                        const trkClean = (trk.id || '').replace(/^spotify:track:/i, '').split('?')[0].trim();
                        if (currentClean && currentClean === trkClean) {
                          togglePlay();
                        } else {
                          const list = addSearchQuery ? addSearchResults : popularSuggestions;
                          playTrack(trk, [trk, ...list.filter((t) => (t.id || '').replace(/^spotify:track:/i, '').split('?')[0].trim() !== trkClean)], 'search-suggestions');
                        }
                      }}
                      className="flex items-center justify-between py-2 px-2 rounded-lg cursor-pointer active:bg-white/5 transition-colors"
                    >
                      <div className="flex items-center gap-3 min-w-0 flex-1 pr-2">
                        <div className="w-11 h-11 rounded overflow-hidden bg-[#242424] shrink-0 shadow relative">
                          <TrackArtwork src={trackCover} alt={trk.name} className="w-11 h-11 rounded object-cover" size={44} />
                        </div>
                        <div className="flex flex-col min-w-0">
                          <span className="font-bold text-white text-xs truncate">{trk.name}</span>
                          <span className="text-[11px] text-[#b3b3b3] truncate mt-0.5">
                            {parseTrackArtists(trk.artists).map((a) => a.name).join(', ')}
                          </span>
                        </div>
                      </div>
                      <button
                        disabled={alreadyInList}
                        onClick={(e) => {
                          e.stopPropagation();
                          handleAddTrack(trk);
                        }}
                        className={`px-3.5 py-1.5 rounded-full text-xs font-bold shrink-0 transition-transform active:scale-95 ${
                          alreadyInList
                            ? 'bg-white/10 text-white/40 cursor-default'
                            : 'bg-white text-black hover:bg-[#1ed760]'
                        }`}
                      >
                        {alreadyInList ? '✓ Añadida' : 'Añadir'}
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
            )}
          </div>
        ) : (
          <>
            {(isArtist && !showAllArtistTracks && !showRemixesOnly ? displayTracks.slice(0, 5) : displayTracks).map((track, idx) => {
              const mix = joined.find(r => r.position === idx);
              const hidden = joined.some(r => r.other === idx);
              const partner = mix ? displayTracks[mix.other] : undefined;
              const rowTitle = partner ? (mix && mix.duration<90000?'Mashup corto · ':'Mashup · ') + track.name + ' × ' + partner.name : track.name;
              const playRow = () => handleTrackClick(mix?.audio ?? track);
              const isThisPlaying = isPlaying && currentTrack?.id === (mix?.audio.id ?? track.id);
              const trackCover = getTrackCoverUrl(track, isLikedPlaylist ? undefined : playlist.images?.[0]?.url);
              const isLiked = isTrackLiked(track.id, track);
              const isDisliked = Boolean(isNotInterested(track) || isTrackDisliked(track));
              const cleanTrackId = (track.id || '').replace(/^spotify:track:/i, '').split('?')[0].trim();
              const feat =
                (isAutomixActive ? undefined : audioFeatures[cleanTrackId]) || resolveClientSideRealFeature(cleanTrackId, track.name, track.artists?.[0]?.name);

              return (
                <React.Fragment key={track.id || idx}>
                  {!hidden && <div
                    onPointerUp={event=>{
                      if (!event.isPrimary || event.button!==0 || mix || isDisliked ||
                          (event.target as Element).closest('button,a,[role="button"]') ||
                          !useSpotifyDataStore.getState().isAuthenticated) return;
                      audioEngine.primeSelection(track,playlist.id);
                    }}
                    onClick={() => playRow()}
                    className="flex items-center justify-between p-2.5 rounded-lg active:bg-white/10 cursor-pointer transition-colors group"
                  >
                    {/* Left: Cover or Number + Info */}
                    <div className={`flex items-center gap-3 min-w-0 flex-1 mr-3 ${isDisliked ? 'opacity-55' : ''}`}>
                      {isArtist && (
                        <span className={`w-4 text-center text-xs font-bold shrink-0 ${isThisPlaying ? 'text-[#1ed760]' : 'text-[#b3b3b3]'}`}>
                          {idx + 1}
                        </span>
                      )}

                      <div className="w-11 h-11 rounded overflow-hidden bg-[#242424] shrink-0 shadow relative">
                        <TrackArtwork
                          src={trackCover}
                          alt={rowTitle}
                          className="w-11 h-11 rounded"
                          size={44}
                        />
                      </div>
                      {partner && <div className="flex items-center gap-1 shrink-0 -ml-2">
                        <button type="button" aria-label="Editar mezcla" className="text-[#b3b3b3] hover:text-white px-1"
                          onClick={e => {e.stopPropagation(); setTransitionModalPair({trackA:track,trackB:partner});}}>+</button>
                        <TrackArtwork src={getTrackCoverUrl(partner, playlist.images?.[0]?.url)} alt={partner.name} size={44}
                          className="w-11 h-11 rounded shrink-0 object-cover" />
                      </div>}

                      <div className="flex flex-col min-w-0">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span
                            className={`font-bold text-sm truncate ${
                              isThisPlaying ? 'text-[#1ed760]' : isDisliked ? 'text-[#a7a7a7] line-through decoration-white/30' : 'text-white'
                            }`}
                          >
                            {rowTitle}
                          </span>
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
                              className="inline-flex items-center justify-center w-4 h-4 rounded-full bg-[#ff5c5c]/20 text-[#ff5c5c] shrink-0 cursor-pointer"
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
                        <span className="text-xs text-[#b3b3b3] truncate mt-0.5 flex items-center gap-1.5">
                          {isExplicitTrack(track) && <ExplicitBadge />}
                          {sharedCode && <AddedByAvatar members={sharedMembers} track={track} />}
                          {(findDeviceMatch(track) || downloadedTrackIds.has(cleanTrackId)) && (
                            <span title="Suena sin conexión (Modo avión)" className="shrink-0 -mr-0.5">
                              <DownloadActiveCircleNativeIcon size={12} className="text-[#1ed760]" />
                            </span>
                          )}
                          <span className="truncate">
                            {parseTrackArtists(partner ? [...track.artists, ...partner.artists] : track.artists).map((a) => a.name).join(', ') || 'Artista'}
                          </span>
                        </span>
                      </div>
                    </div>

                    {/* Right: DJ Mode (BPM + Camelot chip + Duration + Options) or Regular Mode */}
                    {isAutomixActive ? (
                      <div className="flex flex-col items-end gap-1 shrink-0">
                        {/* Top: BPM */}
                        <span className="text-[12px] font-bold text-white/90 font-['SpotifyMixUI'] tracking-tight">
                          {bpmLabel(feat)} bpm
                        </span>

                        {/* Bottom: Camelot chip + Duration + Options */}
                        <div className="flex items-center gap-2">
                          <span
                            className="px-1.5 py-0.5 rounded-[3px] text-[10px] font-black leading-none tracking-tight uppercase"
                            style={{
                              backgroundColor: feat?.color || '#9d78db',
                              color: feat?.textColor || '#ffffff',
                            }}
                          >
                            {feat?.camelot || '—'}
                          </span>

                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              handleToggleTrackLike(track);
                            }}
                            className="p-1 cursor-pointer active:scale-90 transition-transform"
                            title={isLiked ? (isLikedPlaylist ? "Eliminar de Canciones que te gustan" : "Guardada en Canciones que te gustan") : "Añadir a playlist"}
                          >
                            {isLiked ? (
                              <CheckCircleNativeIcon size={18} className="text-[#1ed760]" />
                            ) : (
                              <PlusCircleNativeIcon size={18} className="text-white/60 hover:text-white" />
                            )}
                          </button>

                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              setActiveTrackMenu(track);
                            }}
                            className="p-1 text-[#b3b3b3] hover:text-white cursor-pointer active:scale-90 transition-transform -mr-1"
                            title="Opciones de la canción"
                          >
                            <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor">
                              <path d="M3 8a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0zm6.5 0a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0zm6.5 0a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0z" />
                            </svg>
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="flex items-center gap-2.5 shrink-0 text-[#b3b3b3]">
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            handleToggleTrackLike(track);
                          }}
                          className="p-1 cursor-pointer active:scale-90 transition-transform"
                          title={isLiked ? (isLikedPlaylist ? "Eliminar de Canciones que te gustan" : "Guardada en Canciones que te gustan") : "Añadir a playlist"}
                        >
                          {isLiked ? (
                            <CheckCircleNativeIcon size={18} className="text-[#1ed760] shrink-0" />
                          ) : (
                            <PlusCircleNativeIcon size={18} className="text-white/60 hover:text-white shrink-0" />
                          )}
                        </button>
                        <span className="text-xs font-['SpotifyMixUI'] tabular-nums text-[#b3b3b3]">{formatDuration(mix?.duration ?? track.duration_ms)}</span>
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            setActiveTrackMenu(track);
                          }}
                          className="p-1 text-[#b3b3b3] hover:text-white cursor-pointer active:scale-90 transition-transform"
                          title="Opciones de la canción"
                        >
                          <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor">
                            <path d="M3 8a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0zm6.5 0a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0zm6.5 0a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0z" />
                          </svg>
                        </button>
                      </div>
                    )}
                  </div>}

                  {/* DJ Mode Transition Indicator between tracks */}
                  {isAutomixActive && !hidden && !partner && idx < displayTracks.length - 1 && (() => {
                    const nextTrack = displayTracks[idx + 1];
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
                      <div className="relative pl-7 py-1 flex items-center">
                        <div className="absolute left-[34px] top-0 bottom-0 w-[1.5px] bg-white/15" />
                        <button
                          onClick={() => {
                            if (nextTrack) {
                              setTransitionModalPair({ trackA: track, trackB: nextTrack });
                            }
                          }}
                          className="relative z-10 ml-2 h-7 px-3 rounded-[6px] bg-[#222222] hover:bg-[#2a2a2a] active:bg-[#333333] border border-white/10 flex items-center gap-2 cursor-pointer shadow-sm transition-all"
                          title={`Editar transición DJ: ${smartTrans.detail || ''}`}
                        >
                          <div className="w-3.5 h-3.5 rounded-[3px] bg-[#1ed760] flex items-center justify-center text-black text-[9px] font-black">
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

            {isArtist && !showRemixesOnly && displayTracks.length > 5 && (
              <div className="pt-2 pb-1 px-2">
                <button
                  type="button"
                  onClick={() => setShowAllArtistTracks((v) => !v)}
                  className="text-xs font-bold text-[#b3b3b3] hover:text-white active:scale-95 transition-all cursor-pointer"
                >
                  {showAllArtistTracks ? 'Mostrar menos' : 'Ver más'}
                </button>
              </div>
            )}

            {/* Mobile Artist Releases ("Títulos populares"), Bio & Artist Playlists ("Listas del artista") */}
            {isArtist && (
              <MobileArtistDiscoverySections
                artistName={resolveArtistName(cleanId, playlist.name)}
                discography={artistDiscography}
                isLoadingDiscography={isLoadingSimilar}
                playlists={artistPlaylists}
                bio={artistBio}
                onSelectAlbum={(item) => onSelectPlaylistById?.(item.id, item.name, item.cover || undefined)}
                onSelectPlaylist={(pl) => onSelectPlaylistById?.(pl.id, pl.name, pl.image || undefined)}
              />
            )}

            {/* Similar Artists Shelf ("Fans también escuchan") - Spotify Mobile Carousel */}
            {isArtist && (similarArtists.length > 0 || isLoadingSimilar) && (
              <div className="pt-6 pb-6 border-t border-white/10 mt-6 px-1">
                <div className="flex items-center justify-between mb-3">
                  <h3 className="text-base font-bold text-white font-['SpotifyMixUITitle']">
                    Fans también escuchan
                  </h3>
                </div>

                <div className="flex gap-3.5 overflow-x-auto pb-2 scrollbar-none -mx-4 px-4 snap-x">
                  {isLoadingSimilar && similarArtists.length === 0
                    ? [1, 2, 3, 4, 5].map((idx) => (
                        <div key={`m-skel-${idx}`} className="w-28 shrink-0 flex flex-col items-center animate-pulse">
                          <div className="w-24 h-24 rounded-full bg-[#242424] mb-2" />
                          <div className="h-3 w-16 bg-[#242424] rounded mb-1" />
                          <div className="h-2.5 w-10 bg-[#242424] rounded" />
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
                            className="w-28 sm:w-32 shrink-0 flex flex-col items-center text-center cursor-pointer active:scale-95 transition-transform snap-start"
                          >
                            <div className="w-24 h-24 sm:w-28 sm:h-28 rounded-full overflow-hidden mb-2 shadow-lg bg-[#242424] flex items-center justify-center relative">
                              {relArtist.picture ? (
                                <img
                                  src={relArtist.picture}
                                  alt={relArtist.name}
                                  className="w-full h-full object-cover"
                                  loading="lazy"
                                />
                              ) : (
                                <div className="w-full h-full rounded-full bg-gradient-to-tr from-[#5018f0] to-[#1ed760] flex items-center justify-center text-black font-black text-xl shadow">
                                  {relArtist.name.charAt(0).toUpperCase()}
                                </div>
                              )}
                            </div>
                            <p className="font-bold text-white text-xs truncate w-full">
                              {relArtist.name}
                            </p>
                            <p className="text-[11px] text-[#b3b3b3] mt-0.5 truncate w-full">
                              {formattedFans}
                            </p>
                          </div>
                        );
                      })}
                </div>
              </div>
            )}

            {/* Bottom Recommendations & Add Songs section matching Spotify Mobile (Only shown if user can add tracks) */}
            {canAddTracksToThisList && (
              <div className="pt-6 pb-6 border-t border-white/10 mt-6 px-1">
              <div className="flex items-center justify-between mb-2">
                <div>
                  <h3 className="text-base font-bold text-white">
                    Recomendadas para ti
                  </h3>
                  <p className="text-xs text-[#b3b3b3]">
                    {noNewSuggestions ? 'YouTube no ha devuelto más canciones. Vuelve a intentarlo.' : 'Recomendaciones de YouTube a partir de tu lista'}
                  </p>
                </div>
                <button
                  onClick={() => loadRecommendations(true)}
                  disabled={isLoadingSuggestions}
                  className="px-2.5 py-1 rounded-full border border-white/20 text-[11px] font-bold text-[#b3b3b3] hover:text-white flex items-center gap-1 active:scale-95 cursor-pointer"
                  title="Actualizar recomendaciones"
                >
                  <svg
                    width="10"
                    height="10"
                    viewBox="0 0 16 16"
                    fill="currentColor"
                    className={isLoadingSuggestions ? 'animate-spin' : ''}
                  >
                    <path d="M13.65 2.35a8 8 0 1 0 1.63 8.65.75.75 0 1 0-1.39-.56A6.5 6.5 0 1 1 12.5 3.5H9.75a.75.75 0 0 0 0 1.5H14a.75.75 0 0 0 .75-.75V0a.75.75 0 0 0-1.5 0v2.35z" />
                  </svg>
                  <span>{isLoadingSuggestions ? 'Actualizando...' : 'Actualizar'}</span>
                </button>
              </div>

              {/* Capsule Search Bar */}
              <div className="relative w-full mb-3">
                <div className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#b3b3b3] pointer-events-none">
                  <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor">
                    <path d="M7 1.75a5.25 5.25 0 1 0 0 10.5 5.25 5.25 0 0 0 0-10.5zM.25 7a6.75 6.75 0 1 1 12.096 4.12l3.184 3.185a.75.75 0 1 1-1.06 1.06L11.286 12.18A6.75 6.75 0 0 1 .25 7z" />
                  </svg>
                </div>
                <input
                  type="text"
                  value={addSearchQuery}
                  onChange={(e) => setAddSearchQuery(e.target.value)}
                  placeholder="Buscar más canciones o artistas..."
                  className="w-full h-10 pl-9 pr-9 bg-[#242424] text-white text-xs rounded-full outline-none placeholder:text-[#a7a7a7] border border-white/10 focus:border-white/30"
                />
                {addSearchQuery && (
                  <button
                    onClick={() => {
                      setAddSearchQuery('');
                      setAddSearchResults([]);
                    }}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-[#b3b3b3] hover:text-white text-xs p-1"
                  >
                    ✕
                  </button>
                )}
              </div>

              {isSearchingAdd && (
                <div className="py-2 text-xs text-[#b3b3b3] text-center flex items-center justify-center gap-2">
                  <div className="w-3.5 h-3.5 border-2 border-white/20 border-t-white rounded-full animate-spin" />
                  <span>Buscando canciones...</span>
                </div>
              )}

              {/* Suggestions / Results */}
              <div className="space-y-1.5">
                {(addSearchQuery ? addSearchResults : popularSuggestions).map((trk) => {
                  const alreadyInList = tracks.some(
                    (t) => t.id === trk.id || (t.name === trk.name && t.artists[0]?.name === trk.artists[0]?.name)
                  );
                  const trackCover = trk.album?.images?.[0]?.url;

                  return (
                    <div
                      key={trk.id}
                      onClick={() => {
                        const currentClean = (currentTrack?.id || '').replace(/^spotify:track:/i, '').split('?')[0].trim();
                        const trkClean = (trk.id || '').replace(/^spotify:track:/i, '').split('?')[0].trim();
                        if (currentClean && currentClean === trkClean) {
                          togglePlay();
                        } else {
                          const list = addSearchQuery ? addSearchResults : popularSuggestions;
                          playTrack(trk, [trk, ...list.filter((t) => (t.id || '').replace(/^spotify:track:/i, '').split('?')[0].trim() !== trkClean)], 'recommended');
                        }
                      }}
                      className="flex items-center justify-between py-2 px-2 rounded-lg cursor-pointer active:bg-white/5 transition-colors"
                    >
                      <div className="flex items-center gap-3 min-w-0 flex-1 pr-2">
                        <div className="w-11 h-11 rounded overflow-hidden bg-[#242424] shrink-0 shadow relative">
                          <TrackArtwork src={trackCover} alt={trk.name} className="w-11 h-11 rounded object-cover" size={44} />
                        </div>

                        <div className="flex flex-col min-w-0">
                          <span className="font-bold text-white text-xs truncate">{trk.name}</span>
                          <span className="text-[11px] text-[#b3b3b3] truncate mt-0.5">
                            {parseTrackArtists(trk.artists).map((a) => a.name).join(', ')}
                          </span>
                        </div>
                      </div>

                      <button
                        disabled={alreadyInList}
                        onClick={(e) => {
                          e.stopPropagation();
                          handleAddTrack(trk);
                        }}
                        className={`px-3.5 py-1.5 rounded-full text-xs font-bold shrink-0 transition-transform active:scale-95 ${
                          alreadyInList
                            ? 'bg-white/10 text-white/40 cursor-default'
                            : 'bg-white text-black hover:bg-[#1ed760]'
                        }`}
                      >
                        {alreadyInList ? '✓ Añadida' : 'Añadir'}
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
            )}
          </>
        )}
      </div>

      {/* Options Bottom Sheet Modal (Portaled to body to fix positioning) */}
      <MobileSheet open={isOptionsOpen} onClose={() => setIsOptionsOpen(false)} zIndex={200}>
            <SheetHeader
              image={coverUrl || 'https://misc.scdn.co/liked-songs/liked-songs-640.jpg'}
              title={playlist.name}
              subtitle={isArtist ? 'Artista' : (playlist.owner?.display_name || 'Spotify')}
            />

            <SheetList>
              {isArtist ? (
                <>
                  <SheetItem
                    icon={isSavedInLibrary ? <CheckTrackNativeIcon size={22} className="text-[#1ed760]" /> : <AddTrackNativeIcon size={22} className="text-white" />}
                    label={isSavedInLibrary ? 'Siguiendo (dejar de seguir)' : 'Seguir artista'}
                    onClick={() => {
                      handleToggleLibrary();
                      setIsOptionsOpen(false);
                      setToastMessage(isSavedInLibrary ? 'Has dejado de seguir al artista' : 'Siguiendo al artista');
                      setTimeout(() => setToastMessage(null), 2500);
                    }}
                  />

                  <SheetItem
                    icon={
                      <svg width="20" height="20" viewBox="0 0 16 16" fill="currentColor">
                        <path d="M15 15H1v-1.5h14zm0-4.5H1V9h14zm-14-7A2.5 2.5 0 0 1 3.5 1h9a2.5 2.5 0 0 1 0 5h-9A2.5 2.5 0 0 1 1 3.5m2.5-1a1 1 0 0 0 0 2h9a1 1 0 1 0 0-2z" />
                      </svg>
                    }
                    label="Añadir canciones a la cola"
                    onClick={() => {
                      setIsOptionsOpen(false);
                      if (tracks.length > 0) {
                        usePlayerStore.getState().addToQueue(tracks.slice(0, 20));
                        setToastMessage('Canciones del artista añadidas a la cola');
                      } else {
                        setToastMessage('No hay canciones disponibles');
                      }
                      setTimeout(() => setToastMessage(null), 2500);
                    }}
                  />

                  <SheetItem
                    icon={
                      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M4.9 19.1C1 15.2 1 8.8 4.9 4.9M7.8 16.2c-2.3-2.3-2.3-6.1 0-8.5M12 12h.01M16.2 7.8c2.3 2.3 2.3 6.1 0 8.5M19.1 4.9c3.9 3.9 3.9 10.2 0 14.2" />
                      </svg>
                    }
                    label="Ir a la radio del artista"
                    onClick={() => {
                      setIsOptionsOpen(false);
                      const radioId = `radio-artist-${encodeURIComponent(playlist.name)}`;
                      const radioName = `Radio de ${playlist.name}`;
                      if (onSelectPlaylistById) {
                        onSelectPlaylistById(radioId, radioName);
                      } else {
                        window.dispatchEvent(new CustomEvent('spotifree:navigate-playlist', {
                          detail: { id: radioId, name: radioName }
                        }));
                      }
                    }}
                  />

                  <SheetItem
                    icon={<ShareNativeIcon size={20} className="text-white" />}
                    label="Compartir artista"
                    onClick={() => {
                      setIsOptionsOpen(false);
                      handleSharePlaylist();
                    }}
                  />

                  <SheetItem
                    icon={
                      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
                        <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
                      </svg>
                    }
                    label="Copiar enlace del artista"
                    onClick={async () => {
                      setIsOptionsOpen(false);
                      const shareUrl = `${window.location.origin}/?artist=${encodeURIComponent(cleanId)}`;
                      try {
                        await navigator.clipboard.writeText(shareUrl);
                        setToastMessage('Enlace del artista copiado al portapapeles');
                      } catch {
                        setToastMessage('Enlace listo');
                      }
                      setTimeout(() => setToastMessage(null), 2500);
                    }}
                  />
                </>
              ) : (
                <>
                  <SheetItem
                    icon={<ShareNativeIcon size={20} className="text-white" />}
                    label="Compartir playlist"
                    onClick={() => {
                      setIsOptionsOpen(false);
                      handleSharePlaylist();
                    }}
                  />

                  <SheetItem
                    icon={isSavedInLibrary ? <CheckTrackNativeIcon size={22} className="text-[#1ed760]" /> : <AddTrackNativeIcon size={22} className="text-white" />}
                    label={isSavedInLibrary ? 'Eliminar de tu biblioteca' : 'Añadir a tu biblioteca'}
                    onClick={() => {
                      handleToggleLibrary();
                      setIsOptionsOpen(false);
                      setToastMessage(isSavedInLibrary ? 'Eliminada de tu biblioteca' : 'Añadida a tu biblioteca');
                      setTimeout(() => setToastMessage(null), 2500);
                    }}
                  />

                  {!isAlbum && !isFolder && cleanId !== 'liked-songs' && cleanId !== 'collection:tracks' && (
                    <SheetItem
                      icon={
                        <PinIcon
                          size={20}
                          className={(activePlaylist as any)?.is_pinned ? 'text-[#1ed760]' : 'text-white'}
                        />
                      }
                      label={(activePlaylist as any)?.is_pinned ? 'Desfijar de tu biblioteca' : 'Fijar en tu biblioteca'}
                      onClick={() => {
                        const nextPinned = togglePlaylistPin(activePlaylist.id);
                        setActivePlaylist((prev) => ({ ...prev, is_pinned: nextPinned } as any));
                        setIsOptionsOpen(false);
                        setToastMessage(nextPinned ? 'Fijada en tu biblioteca' : 'Desfijada de tu biblioteca');
                        setTimeout(() => setToastMessage(null), 2500);
                      }}
                    />
                  )}

                  {(isSavedInLibrary || isOwnPlaylist) && !isAlbum && !isFolder && cleanId !== 'liked-songs' && cleanId !== 'collection:tracks' && (
                    <SheetItem
                      icon={<EditNativeIcon size={20} className="text-white" />}
                      label="Editar detalles de la playlist"
                      onClick={() => {
                        setIsOptionsOpen(false);
                        setIsEditModalOpen(true);
                      }}
                    />
                  )}

                  {!isArtist && isRemoteSyncableSpotifyPlaylist(cleanId, activePlaylist) && (
                    <SheetItem
                      icon={
                        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={isRefreshingTracks ? 'animate-spin text-[#1ed760]' : 'text-white'}>
                          <path d="M21.5 2v6h-6M2.5 22v-6h6M2 11.5a10 10 0 0 1 18.8-4.3L21.5 8M22 12.5a10 10 0 0 1-18.8 4.2L2.5 16" />
                        </svg>
                      }
                      label="Actualizar canciones de la lista"
                      onClick={() => {
                        setIsOptionsOpen(false);
                        handleSyncPlaylistSongs();
                      }}
                    />
                  )}

                  <SheetItem
                    icon={
                      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
                        <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
                      </svg>
                    }
                    label="Copiar enlace"
                    onClick={async () => {
                      setIsOptionsOpen(false);
                      const fallbackUrl = `${window.location.origin}/?playlist=${encodeURIComponent(cleanId)}`;
                      const shareUrl = await createPlaylistShareLink(cleanId).catch(() => fallbackUrl);
                      try {
                        await navigator.clipboard.writeText(shareUrl);
                        setToastMessage('¡Enlace copiado al portapapeles!');
                      } catch {
                        setToastMessage('Enlace listo');
                      }
                      setTimeout(() => setToastMessage(null), 2500);
                    }}
                  />

                  {!isLikedPlaylist && !isArtist && !isAlbum && !isFolder && cleanId !== 'spotify-dj' && cleanId !== 'dj' && !(activePlaylist as any).is_dj && (
                    <>
                      <SheetItem
                        icon={
                          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                            <circle cx="9" cy="8" r="3.5" />
                            <path d="M2.5 20c.8-3.6 3.4-5.5 6.5-5.5s5.7 1.9 6.5 5.5" />
                            <path d="M19 8v6M16 11h6" />
                          </svg>
                        }
                        label={sharedCode ? 'Invitar a más personas' : 'Invitar a colaborar'}
                        sublabel={sharedCode ? 'Copiar enlace de invitación colaborativa' : 'Cualquier amigo podrá añadir y quitar canciones'}
                        onClick={async () => {
                          setIsOptionsOpen(false);
                          const link = sharedCode ? inviteLink(sharedCode) : await shareAsCollaborative(activePlaylist.id).catch(() => null);
                          if (!link) {
                            showGlobalToast('No se ha podido crear la invitación');
                            return;
                          }
                          try {
                            await navigator.clipboard.writeText(link);
                            showGlobalToast(sharedCode ? 'Enlace de invitación copiado' : 'Playlist colaborativa activada · Enlace copiado');
                          } catch {
                            showGlobalToast(link);
                          }
                        }}
                      />

                      {sharedCode && (
                        <SheetItem
                          danger
                          icon={
                            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                              <path d="M18 6 6 18M6 6l12 12" />
                            </svg>
                          }
                          label={isSharedPlaylistCreator(sharedCode, activePlaylist) ? 'Cerrar colaboración' : 'Quitar de colaborar'}
                          sublabel={isSharedPlaylistCreator(sharedCode, activePlaylist) ? 'Quitar el acceso al resto de personas' : undefined}
                          onClick={async () => {
                            setIsOptionsOpen(false);
                            if (isSharedPlaylistCreator(sharedCode, activePlaylist)) {
                              const closed = await closeCollaborativeAccess(activePlaylist.id);
                              showGlobalToast(closed ? 'Colaboración cerrada · Acceso quitado al resto' : 'No se pudo cerrar');
                            } else {
                              leaveSharedPlaylist(activePlaylist.id);
                              showGlobalToast('Has salido de la playlist colaborativa');
                            }
                          }}
                        />
                      )}
                    </>
                  )}

                  {canAddTracksToThisList && !isLikedPlaylist && (
                    <SheetItem
                      icon={
                        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                          <path d="M3 12a9 9 0 1 0 3-6.7M3 4v4h4" />
                          <path d="M12 7v5l3 2" />
                        </svg>
                      }
                      label="Historial de versiones"
                      sublabel="Vuelve a como estaba antes"
                      onClick={() => {
                        setIsOptionsOpen(false);
                        openPlaylistVersions(activePlaylist.id, activePlaylist.name || playlist.name);
                      }}
                    />
                  )}

                  {cleanId !== 'liked-songs' && cleanId !== 'collection:tracks' && (
                    <SheetItem
                      icon={<TrashNativeIcon size={20} />}
                      label="Eliminar playlist"
                      onClick={async () => {
                        setIsOptionsOpen(false);
                        const ok = await confirmDialog({
                          title: '¿Eliminar de Tu biblioteca?',
                          body: `Se eliminará «${activePlaylist.name}» de Tu biblioteca. Podrás recuperarla durante 90 días en Ajustes › Recuperar playlists.`,
                          confirmLabel: 'Eliminar',
                        });
                        if (!ok) return;
                        deletePlaylist(activePlaylist.id);
                        deletePlaylist(cleanId);
                        showGlobalToast(`Se ha eliminado «${activePlaylist.name}» de Tu biblioteca`);
                        onBack();
                      }}
                    />
                  )}
                </>
              )}
            </SheetList>
      </MobileSheet>

      {/* Track 3-Dots Action Sheet */}
      <MobileSheet open={!!activeTrackMenu} onClose={() => setActiveTrackMenu(null)}>
        {activeTrackMenu && (
          <>
            <SheetHeader
              image={getTrackCoverUrl(activeTrackMenu)}
              title={activeTrackMenu.name}
              subtitle={parseTrackArtists(activeTrackMenu.artists).map((a) => a.name).join(', ') || 'Artista'}
            />

            <SheetList>
              {/* One option, like Spotify: the window has "Canciones que te gustan", your playlists and "Nueva playlist" */}
              <SheetItem
                icon={
                  isTrackLiked(activeTrackMenu.id, activeTrackMenu) ? (
                    <CheckTrackNativeIcon size={24} className="text-[#1ed760]" />
                  ) : (
                    <AddTrackNativeIcon size={24} className="text-white" />
                  )
                }
                label="Añadir a playlist"
                sublabel={isTrackLiked(activeTrackMenu.id, activeTrackMenu) ? 'Guardada en Canciones que te gustan' : undefined}
                onClick={() => {
                  const t = activeTrackMenu;
                  setActiveTrackMenu(null);
                  setTimeout(() => useUIStore.getState().openAddToPlaylistModal(t), 150);
                }}
              />

              <SheetItem
                icon={<QueueNativeIcon size={20} className="text-white" />}
                label="Añadir a la cola"
                onClick={() => {
                  usePlayerStore.getState().addToQueue(activeTrackMenu);
                  setActiveTrackMenu(null);
                  setToastMessage('Añadido a la cola');
                  setTimeout(() => setToastMessage(null), 2500);
                }}
              />

              {/* No me gusta (Labs) + No me interesa */}
              {tasteRatingEnabled && (
                <SheetItem
                  icon={
                    <svg width="20" height="20" viewBox="0 0 24 24" fill={isNotInterested(activeTrackMenu) || isTrackDisliked(activeTrackMenu) ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={isNotInterested(activeTrackMenu) || isTrackDisliked(activeTrackMenu) ? 'text-[#ff5c5c]' : 'text-white'}>
                      <path d="M10 15v4a3 3 0 0 0 3 3l4-9V2H5.72a2 2 0 0 0-2 1.7l-1.38 9a2 2 0 0 0 2 2.3zm7-13h3a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2h-3" />
                    </svg>
                  }
                  label={isNotInterested(activeTrackMenu) || isTrackDisliked(activeTrackMenu) ? 'Ya no te disgusta' : 'No me gusta esta canción'}
                  sublabel={isNotInterested(activeTrackMenu) || isTrackDisliked(activeTrackMenu) ? undefined : 'No saldrá en listas, cola ni DJ'}
                  onClick={() => {
                    const t = activeTrackMenu;
                    const disliked = isNotInterested(t) || isTrackDisliked(t);
                    setActiveTrackMenu(null);
                    if (disliked) {
                      undoNotInterested(t);
                      useLabsStore.getState().clearTrackDislike(t);
                      showGlobalToast('Podremos volver a ponértela');
                    } else if (usePlayerStore.getState().currentTrack?.id === t.id) {
                      usePlayerStore.getState().dislikeCurrentTrack();
                    } else {
                      markNotInterested(t);
                      useLabsStore.getState().markTasteDislike(t);
                      (usePlayerStore.getState() as any).removeTrackFromPlaylistQueue?.(t);
                      showGlobalToast('No volveremos a ponerte esta canción');
                    }
                  }}
                />
              )}

              {/* No me interesa: out of recommendations, mixes and smart shuffle */}
              <SheetItem
                icon={
                  <svg width="20" height="20" viewBox="0 0 16 16" fill="currentColor">
                    <path d="M8 1.5a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13M0 8a8 8 0 1 1 16 0A8 8 0 0 1 0 8" />
                    <path d="M12.03 3.97a.75.75 0 0 1 0 1.06l-7 7a.75.75 0 0 1-1.06-1.06l7-7a.75.75 0 0 1 1.06 0" />
                  </svg>
                }
                label={isNotInterested(activeTrackMenu) ? 'Te interesa de nuevo' : 'No me interesa'}
                sublabel={isNotInterested(activeTrackMenu) ? undefined : 'No te la recomendaremos'}
                onClick={() => {
                  const t = activeTrackMenu;
                  setActiveTrackMenu(null);
                  if (isNotInterested(t)) {
                    undoNotInterested(t);
                    useLabsStore.getState().clearTrackDislike(t);
                    showGlobalToast('Podremos volver a recomendártela');
                  } else {
                    markNotInterested(t);
                    useLabsStore.getState().markTasteDislike(t);
                    (usePlayerStore.getState() as any).removeTrackFromPlaylistQueue?.(t);
                    showGlobalToast('No volveremos a recomendarte esta canción');
                  }
                }}
              />

              {activeTrackMenu.artists?.[0]?.name && onSelectPlaylistById && (
                <SheetItem
                  icon={
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
                      <circle cx="12" cy="7" r="4" />
                    </svg>
                  }
                  label="Ir al artista"
                  onClick={() => {
                    const aName = activeTrackMenu.artists[0].name;
                    setActiveTrackMenu(null);
                    onSelectPlaylistById('art-' + aName.toLowerCase().replace(/\s+/g, '-'), aName);
                  }}
                />
              )}

              {onSelectPlaylistById && (
                <SheetItem
                  icon={
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <circle cx="12" cy="12" r="10" />
                      <circle cx="12" cy="12" r="3" />
                    </svg>
                  }
                  label="Ir al álbum"
                  onClick={() => {
                    const t = activeTrackMenu;
                    const albName = t.album?.name || t.name;
                    const rawAlbId = t.album?.id || `alb-name-${encodeURIComponent(albName)}`;
                    const albId = rawAlbId.startsWith('alb-') || rawAlbId.startsWith('album-') ? rawAlbId : `alb-${rawAlbId}`;
                    const albCover = t.album?.images?.[0]?.url;
                    setActiveTrackMenu(null);
                    onSelectPlaylistById(albId, albName, albCover);
                  }}
                />
              )}

              {/* Descargar para escuchar sin conexión (Modo avión) */}
              <SheetItem
                icon={
                  downloadedTrackIds.has(cleanTrackId(activeTrackMenu.id)) ? (
                    <DownloadActiveCircleNativeIcon size={22} className="text-[#1ed760]" />
                  ) : (
                    <DownloadCircleNativeIcon size={22} className="text-white" />
                  )
                }
                label={downloadedTrackIds.has(cleanTrackId(activeTrackMenu.id)) ? 'Eliminar descarga' : 'Descargar'}
                sublabel={
                  downloadedTrackIds.has(cleanTrackId(activeTrackMenu.id))
                    ? 'Suena sin conexión y está en tu dispositivo'
                    : 'Sin conexión y guardada en tu dispositivo'
                }
                onClick={async () => {
                  // One option: kept in the app for airplane mode + saved as a file on the phone
                  const trk = activeTrackMenu;
                  setActiveTrackMenu(null);
                  if (downloadedTrackIds.has(cleanTrackId(trk.id))) await removeTrackDownload(trk);
                  else await downloadTrackEverywhere(trk);
                }}
              />

              {/* Mover a subcarpeta si la canción está descargada */}
              {downloadedTrackIds.has(cleanTrackId(activeTrackMenu.id)) && (
                <SheetItem
                  icon={
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" className="text-[#1ed760]">
                      <path d="M10 4H4c-1.1 0-1.99.9-1.99 2L2 18c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V8c0-1.1-.9-2-2-2h-8l-2-2z" />
                    </svg>
                  }
                  label="Mover a subcarpeta…"
                  sublabel="Organiza esta descarga en tus carpetas locales"
                  onClick={() => {
                    const trk = activeTrackMenu;
                    setActiveTrackMenu(null);
                    window.dispatchEvent(new CustomEvent('spotifree:open-move-folder', { detail: { track: trk } }));
                  }}
                />
              )}

              <SheetItem
                icon={<ShareNativeIcon size={20} className="text-white" />}
                label="Compartir canción"
                onClick={() => {
                  setActiveTrackMenu(null);
                  if (navigator.share) {
                    navigator.share({
                      title: activeTrackMenu.name,
                      text: `Escucha ${activeTrackMenu.name} en Spotifree`,
                      url: window.location.href,
                    }).catch(() => {});
                  } else {
                    navigator.clipboard?.writeText(window.location.href);
                    setToastMessage('Enlace copiado al portapapeles');
                    setTimeout(() => setToastMessage(null), 2500);
                  }
                }}
              />

              <SheetItem
                icon={
                  <svg width="20" height="20" viewBox="0 0 16 16" fill="currentColor">
                    <path d="M3.5 2.5a.75.75 0 0 1 .75.75v9.5a.75.75 0 0 1-1.5 0v-9.5a.75.75 0 0 1 .75-.75m3 2a.75.75 0 0 1 .75.75v5.5a.75.75 0 0 1-1.5 0v-5.5a.75.75 0 0 1 .75-.75m3-3a.75.75 0 0 1 .75.75v11.5a.75.75 0 0 1-1.5 0V2.25a.75.75 0 0 1 .75-.75m3 4a.75.75 0 0 1 .75.75v3.5a.75.75 0 0 1-1.5 0v-3.5a.75.75 0 0 1 .75-.75" />
                  </svg>
                }
                label="Cambiar fuente de audio"
                sublabel="Si no suena la canción correcta"
                onClick={() => {
                  const t = activeTrackMenu;
                  setActiveTrackMenu(null);
                  openAudioSourceSheet(t);
                }}
              />

              {!isArtist && !isAlbum && !isFolder && (
                <SheetItem
                  danger
                  icon={<TrashNativeIcon size={20} />}
                  label={cleanId === 'liked-songs' || isLikedPlaylist ? 'Eliminar de canciones que te gustan' : 'Eliminar de esta playlist'}
                  onClick={() => {
                    if (cleanId === 'liked-songs' || isLikedPlaylist) {
                      handleToggleTrackLike(activeTrackMenu);
                    } else {
                      handleRemoveTrackFromPlaylist(activeTrackMenu.id, activeTrackMenu);
                    }
                    setActiveTrackMenu(null);
                  }}
                />
              )}
            </SheetList>
          </>
        )}
      </MobileSheet>

      {/* Añadir / Editar / Ordenar */}
      <PlaylistAddSongsScreen
        open={isAddScreenOpen}
        playlistName={activePlaylist.name || playlist.name}
        existing={tracks}
        suggestions={popularSuggestions}
        onAdd={handleAddTrack}
        onClose={() => setIsAddScreenOpen(false)}
      />
      <PlaylistEditScreen
        open={isEditScreenOpen}
        playlistName={activePlaylist.name || playlist.name}
        tracks={tracks}
        onSave={handleEditSave}
        onClose={() => setIsEditScreenOpen(false)}
      />
      <PlaylistSortSheet
        open={isSortSheetOpen}
        value={sortKey}
        onChange={(k) => {
          setSortKey(k);
          savePlaylistSort(playlist.id, k);
        }}
        onClose={() => setIsSortSheetOpen(false)}
      />

      {/* Add To Playlist Picker */}
      <MobileSheet open={isAddToPlaylistModalOpen && !!activeTrackMenu} onClose={() => setIsAddToPlaylistModalOpen(false)} closeLabel="Cancelar" zIndex={130}>
        {activeTrackMenu && (
          <>
            <h3 className="text-base font-bold text-white text-center font-['SpotifyMixUITitle']">Añadir a una playlist</h3>
            <div className="space-y-1">
              {allUserPlaylists
                .filter((p) => p.id !== activePlaylist.id && p.id !== 'liked-songs')
                .map((targetPl) => (
                  <button
                    key={targetPl.id}
                    onClick={() => {
                      saveCustomTrackToStorage(targetPl.id, false, activeTrackMenu, user?.id);

                      // Store, cache, this device AND the account in the cloud (updatePlaylist syncs it,
                      // so the change also shows up on the web and other devices)
                      const store = useSpotifyDataStore.getState();
                      const currentPl = store.playlistDetailsCache[targetPl.id] || store.playlists.find((p) => p.id === targetPl.id);
                      if (currentPl) {
                        const existingItems = currentPl.tracks?.items || [];
                        if (!existingItems.some((t) => t.id === activeTrackMenu.id)) {
                          // Like Spotify: a new song goes to the end
                          const newItems = [...existingItems, { ...activeTrackMenu, added_at: new Date().toISOString() }];
                          store.updatePlaylist(targetPl.id, { tracks: { total: newItems.length, items: newItems } });
                        }
                      }

                      setIsAddToPlaylistModalOpen(false);
                      setActiveTrackMenu(null);
                      setToastMessage(`Añadido a «${targetPl.name}»`);
                      setTimeout(() => setToastMessage(null), 2500);
                    }}
                    className="w-full flex items-center gap-4 py-2.5 px-2 rounded-xl hover:bg-white/10 active:scale-[0.98] transition-all text-left cursor-pointer"
                  >
                    <img
                      src={targetPl.images?.[0]?.url || 'https://misc.scdn.co/liked-songs/liked-songs-640.jpg'}
                      alt={targetPl.name}
                      onError={handleImageError}
                      className="w-12 h-12 rounded-lg object-cover bg-[#181818] shrink-0"
                    />
                    <div className="min-w-0 flex-1">
                      <p className="font-bold text-sm text-white truncate">{targetPl.name}</p>
                      <p className="text-xs text-[#b3b3b3] truncate">Playlist</p>
                    </div>
                  </button>
                ))}
            </div>
          </>
        )}
      </MobileSheet>

      {/* Edit Playlist Modal */}
      {isEditModalOpen && createPortal(
        <div
          className="fixed inset-0 z-[125] bg-black/85 backdrop-blur-md flex items-center justify-center p-4 select-none"
          onClick={() => setIsEditModalOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm bg-[#282828] rounded-2xl p-6 shadow-2xl border border-white/10 space-y-4"
          >
            <h3 className="text-lg font-bold text-white text-center">Editar información</h3>

            {/* Cover image preview, upload & URL */}
            <div className="flex flex-col items-center gap-2.5">
              <button
                type="button"
                onClick={() => editCoverInputRef.current?.click()}
                className="relative w-28 h-28 rounded-lg overflow-hidden shadow-lg border border-white/10 bg-[#181818] group cursor-pointer"
                title="Elegir foto del dispositivo"
              >
                <img
                  src={editCover || activePlaylist.images?.[0]?.url || 'https://misc.scdn.co/liked-songs/liked-songs-640.jpg'}
                  alt="Carátula"
                  onError={handleImageError}
                  className="w-full h-full object-cover"
                />
                <span className="absolute inset-0 bg-black/55 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center text-[11px] font-bold text-white">
                  Subir foto
                </span>
              </button>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => editCoverInputRef.current?.click()}
                  className="px-3.5 py-1.5 rounded-full bg-white/10 hover:bg-white/15 text-xs font-bold text-white transition-all cursor-pointer"
                >
                  Subir foto del dispositivo
                </button>
                {editCover && (
                  <button
                    type="button"
                    onClick={() => setEditCover('')}
                    className="px-2.5 py-1.5 rounded-full text-xs font-semibold text-[#b3b3b3] hover:text-white cursor-pointer"
                  >
                    Quitar
                  </button>
                )}
              </div>
              <input
                ref={editCoverInputRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (!file) return;
                  try {
                    const dataUrl = await shrinkImageFileToDataUrl(file);
                    setEditCover(dataUrl);
                  } catch {}
                }}
              />
              <input
                type="text"
                value={editCover.startsWith('data:') ? '' : editCover}
                onChange={(e) => setEditCover(e.target.value)}
                placeholder="O pega URL de imagen de portada..."
                className="w-full text-xs bg-[#181818] border border-white/15 focus:border-[#1ed760] rounded-lg p-2.5 text-white placeholder:text-[#888] outline-none"
              />
            </div>

            {/* Name */}
            <div>
              <label className="text-xs text-[#b3b3b3] font-semibold block mb-1">Nombre</label>
              <input
                type="text"
                value={editName}
                onChange={(e) => setEditName(e.target.value)}
                placeholder="Nombre de la playlist..."
                className="w-full text-sm bg-[#181818] border border-white/15 focus:border-[#1ed760] rounded-lg p-2.5 text-white placeholder:text-[#888] outline-none font-bold"
              />
            </div>

            {/* Description */}
            <div>
              <label className="text-xs text-[#b3b3b3] font-semibold block mb-1">Descripción</label>
              <textarea
                value={editDesc}
                onChange={(e) => setEditDesc(e.target.value)}
                rows={2}
                placeholder="Añade una descripción opcional..."
                className="w-full text-xs bg-[#181818] border border-white/15 focus:border-[#1ed760] rounded-lg p-2.5 text-white placeholder:text-[#888] outline-none resize-none"
              />
            </div>

            {/* Actions */}
            <div className="flex items-center gap-3 pt-2">
              <button
                onClick={() => setIsEditModalOpen(false)}
                className="flex-1 py-2.5 rounded-full bg-white/10 hover:bg-white/15 text-white font-bold text-xs uppercase tracking-wider"
              >
                Cancelar
              </button>
              <button
                onClick={handleSavePlaylistEdit}
                className="flex-1 py-2.5 rounded-full bg-[#1ed760] hover:scale-103 active:scale-95 text-black font-bold text-xs uppercase tracking-wider shadow-lg"
              >
                Guardar
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* Interactive DJ Transition Editor Modal (✦ Automática) */}
      {transitionModalPair && typeof document !== 'undefined' && createPortal(
        <TransitionEditorModal
          isOpen={!!transitionModalPair}
          onClose={() => setTransitionModalPair(null)}
          studioTracks={displayTracks}
          trackA={transitionModalPair.trackA}
          trackB={transitionModalPair.trackB}
          onSaved={() => {
            setToastMessage('✦ Transición DJ guardada correctamente');
            setTimeout(() => setToastMessage(null), 3000);
          }}
        />,
        document.body
      )}

      {/* Toast Notification */}
      {toastMessage && (
        <div className="fixed bottom-24 left-1/2 -translate-x-1/2 z-[120] max-w-[90vw] text-center px-5 py-2.5 rounded-full bg-white text-black font-bold text-xs shadow-2xl animate-in fade-in slide-in-from-bottom-2 duration-200">
          {toastMessage}
        </div>
      )}

      {/* Clips Mini-Player Modal */}
      <PlaylistClipsMiniPlayer
        tracks={clipsTracks.length > 0 ? clipsTracks : displayTracks}
        initialTrackIndex={clipsTracks.length > 0 ? clipsInitialIndex : rotatingTrackIndex}
        skipShuffle={clipsTracks.length > 0}
        playlistTitle={playlist.name}
        isOpen={isClipsModalOpen}
        onClose={() => {
          setIsClipsModalOpen(false);
          setClipsTracks([]);
        }}
        onPlayFullTrack={(track, allTracks) => {
          playTrack(track, allTracks);
        }}
      />
    </div>
  );
};
