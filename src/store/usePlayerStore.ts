import { create } from 'zustand';
import type { Track } from '../types/spotify';
import { useStatsStore } from './useStatsStore';
import { recordHistoryItem } from '../services/listeningHistory';
import {
  saveCustomLikedSong,
  removeCustomLikedSong,
  getCustomLikedSongs,
  getActiveUserId,
} from '../utils/userStorage';
import { deduplicateTracks } from '../utils/trackDeduplication';
import { shuffleTracks } from '../utils/shuffleOrder';
import { TRACK_COVER_CACHE, isPlaylistOrGenericCover, resolveTrackCoversBatch } from '../utils/trackCovers';
import { isTasteRatingActive, isTrackDisliked, useLabsStore } from '../services/labsService';
import { isNotInterested, markNotInterested } from '../utils/notInterested';
import { showGlobalToast } from '../utils/globalToast';
import { useUIStore } from './useUIStore';
import { useSpotifyDataStore } from './useSpotifyDataStore';
import { recordRecentPlaylistUsage, recordPlaylistPlayCount } from '../utils/recentPlaylists';

function queueIdentity(id?:string|null) {
  return (id || '').replace(/^spotify:track:/i,'').replace(/^(search-add-|artist-song-|imported-|itunes-|search-)/i,'').split('?')[0].trim().toLowerCase();
}

export function matchTrackId(a?: string | null, b?: string | null): boolean {
  if (!a || !b) return false;
  if (a === b) return true;
  const ca = queueIdentity(a);
  const cb = queueIdentity(b);
  return Boolean(ca && cb && ca === cb);
}

export function isSmartOrInjectedTrack(t?: any): boolean {
  if (!t) return false;
  if (t.isSmartRecommendation || t.isSmartTrack || t.isSmart || t.isAutoplayRecommendation || t.isRecommended) return true;
  if (typeof t.queueId === 'string' && (t.queueId.startsWith('smart-rec-') || t.queueId.startsWith('autoplay-rec-'))) return true;
  if (typeof t.id === 'string' && (t.id.startsWith('smart-rec-') || t.id.startsWith('autoplay-rec-'))) return true;
  return false;
}

export function findTrackIndexInQueue(queue: Track[], currentTrack: Track | null | undefined): number {
  if (!currentTrack || !queue || queue.length === 0) return -1;
  // 1. Direct ID or stripped ID match
  let idx = queue.findIndex((t) => t && (t.id === currentTrack.id || matchTrackId(t.id, currentTrack.id)));
  if (idx !== -1) return idx;

  // 2. Normalized title + primary artist
  const norm = (s?: string) =>
    (s || '')
      .toLowerCase()
      .replace(/\s*\(.*?\)/g, '')
      .replace(/\s*\[.*?\]/g, '')
      .replace(/\s*-\s*(remaster|remix|version|radio|edit|live).*$/i, '')
      .replace(/[^\p{L}\p{N}]/gu, '')
      .trim();

  const curTitle = norm(currentTrack.name);
  const curArtist = norm(currentTrack.artists?.[0]?.name || (currentTrack as any)?.artist);

  if (curTitle) {
    idx = queue.findIndex((t) => {
      if (!t) return false;
      const tTitle = norm(t.name);
      const tArtist = norm(t.artists?.[0]?.name || (t as any)?.artist);
      if (tTitle === curTitle && (!curArtist || !tArtist || curArtist === tArtist)) {
        return true;
      }
      return false;
    });
    if (idx !== -1) return idx;
  }

  return -1;
}

export function resolveTrackCover(track: any): string {
  if (!track) return '';

  const rawId = track.id || '';
  const cleanId = rawId.replace(/^spotify:track:/i, '').split('?')[0].trim();

  // 1. The song's own album images (its real cover) always win
  if (track.album?.images && track.album.images.length > 0) {
    for (const img of track.album.images) {
      if (img && img.url && !isPlaylistOrGenericCover(img.url)) return img.url;
    }
  }

  // 2. A cover found for this exact song (exact title + artist match, see trackCovers.tsx)
  if (rawId && TRACK_COVER_CACHE.has(rawId)) {
    const cached = TRACK_COVER_CACHE.get(rawId);
    if (cached && !isPlaylistOrGenericCover(cached)) return cached;
  }
  if (cleanId && TRACK_COVER_CACHE.has(cleanId)) {
    const cached = TRACK_COVER_CACHE.get(cleanId);
    if (cached && !isPlaylistOrGenericCover(cached)) return cached;
  }
  if (track.album?.images && track.album.images.length > 0) {
    const first = track.album.images[0]?.url;
    if (first && !first.includes('liked-songs') && !first.includes('mosaic.scdn.co')) return first;
  }

  // 3. Fallback direct properties on track
  if (track.coverUrl && !isPlaylistOrGenericCover(track.coverUrl)) return track.coverUrl;
  if (track.imageUrl && !isPlaylistOrGenericCover(track.imageUrl)) return track.imageUrl;
  if (track.image && !isPlaylistOrGenericCover(track.image)) return track.image;
  if (track.thumbnail && !isPlaylistOrGenericCover(track.thumbnail)) return track.thumbnail;

  const directProp = track.coverUrl || track.imageUrl || track.image || track.thumbnail;
  if (directProp && !directProp.includes('liked-songs') && !directProp.includes('mosaic.scdn.co')) return directProp;

  // 4. Check spotifree_track_covers in localStorage
  if (typeof window !== 'undefined') {
    try {
      const rawCovers = window.localStorage.getItem('spotifree_track_covers_v2');
      if (rawCovers) {
        const parsed = JSON.parse(rawCovers);
        if (parsed[rawId] && !isPlaylistOrGenericCover(parsed[rawId])) return parsed[rawId];
        if (cleanId && parsed[cleanId] && !isPlaylistOrGenericCover(parsed[cleanId])) return parsed[cleanId];
      }
    } catch {}
  }

  // 5. Guaranteed fallback for YouTube tracks
  const ytMatch = (rawId || '').replace(/^yt-/i, '').trim();
  if (/^[a-zA-Z0-9_-]{11}$/.test(ytMatch)) {
    return `https://i.ytimg.com/vi/${ytMatch}/hqdefault.jpg`;
  }

  return '';
}

function getMediaSessionArtwork(imageUrl?: string) {
  let base = imageUrl || '';
  if (!base && typeof window !== 'undefined') {
    base = `${window.location.origin}/icon-512.png`;
  }
  if (base.startsWith('/') && typeof window !== 'undefined') {
    base = `${window.location.origin}${base}`;
  }

  // Ensure HD 640x640 CDN image for crisp lockscreen artwork
  const hd = base
    .replace(/\/ab67616d[0-9a-f]{8}([0-9a-f]{24})/, '/ab67616d0000b273$1')
    .replace(/\/ab67706f[0-9a-f]{8}([0-9a-f]{24})/, '/ab67706f00000002$1')
    .replace(/\/ab676161[0-9a-f]{8}([0-9a-f]{24})/, '/ab6761610000e5eb$1')
    .replace(/\/ab67706c[0-9a-f]{8}([0-9a-f]{24})/, '/ab67706c0000d72c$1')
    .replace('mosaic.scdn.co/60/', 'mosaic.scdn.co/640/')
    .replace('mosaic.scdn.co/300/', 'mosaic.scdn.co/640/')
    .replace('liked-songs-64.png', 'liked-songs-640.jpg')
    .replace('liked-songs-300.png', 'liked-songs-640.jpg');

  const mime = hd.toLowerCase().endsWith('.png') ? 'image/png' : hd.toLowerCase().endsWith('.webp') ? 'image/webp' : 'image/jpeg';

  return [
    { src: hd, sizes: '96x96', type: mime },
    { src: hd, sizes: '128x128', type: mime },
    { src: hd, sizes: '192x192', type: mime },
    { src: hd, sizes: '256x256', type: mime },
    { src: hd, sizes: '384x384', type: mime },
    { src: hd, sizes: '512x512', type: mime },
  ];
}

export function sanitizeTrack(track: any): Track {
  if (!track || typeof track !== 'object') {
    return {
      id: `fallback-${Date.now()}`,
      name: 'Canción',
      artists: [{ id: 'art-unknown', name: 'Desconocido' }],
      album: { id: 'alb-unknown', name: 'Desconocido', images: [] },
      duration_ms: 180000,
    } as Track;
  }
  const artists = Array.isArray(track.artists) && track.artists.length > 0
    ? track.artists.map((a: any) => ({
        id: a?.id || 'art-unknown',
        name: a?.name || 'Desconocido',
      }))
    : [{ id: 'art-unknown', name: track.artist || track.artists?.[0]?.name || 'Desconocido' }];

  const albumImages = Array.isArray(track.album?.images) ? track.album.images : [];
  const album = {
    id: track.album?.id || `alb-${track.id || Date.now()}`,
    name: track.album?.name || track.name || 'Desconocido',
    images: albumImages,
  };

  return {
    ...track,
    id: String(track.id || `track-${Date.now()}`),
    name: String(track.name || 'Canción'),
    artists,
    album,
    duration_ms: Number(track.duration_ms) || 180000,
  } as Track;
}

export function hydrateTrackCoverSync(track: Track): Track {
  const s = sanitizeTrack(track);
  const curUrl = s.album?.images?.[0]?.url;
  if (curUrl && !isPlaylistOrGenericCover(curUrl)) return s;
  const resolved = resolveTrackCover(s);
  if (!resolved) return s;
  return {
    ...s,
    album: {
      ...s.album,
      id: s.album?.id || `alb-${s.id}`,
      name: s.album?.name || s.name,
      images: [{ url: resolved }],
    },
  };
}

function patchTrackCoverUrl(t: Track, url: string): Track {
  return {
    ...t,
    album: {
      ...t.album,
      id: t.album?.id || `alb-${t.id}`,
      name: t.album?.name || t.name,
      images: [{ url, height: 300, width: 300 }],
    },
  };
}

function hydrateCoversAndSyncStores(
  targets: Track[],
  setState: (fn: (s: PlayerState) => Partial<PlayerState> | PlayerState) => void,
  getState: () => PlayerState
) {
  const deduped = deduplicateTracks(targets).filter(Boolean);
  if (deduped.length === 0) return;

  resolveTrackCoversBatch(deduped, undefined, (updates) => {
    if (!updates || updates.size === 0) return;

    const patchIfUpdated = (t: Track): Track => {
      const url = updates.get(t.id);
      if (!url || isPlaylistOrGenericCover(url)) return t;
      return patchTrackCoverUrl(t, url);
    };

    let updatedCurrent: Track | null = null;
    setState((s) => {
      const nextCurrent = s.currentTrack && updates.has(s.currentTrack.id)
        ? patchIfUpdated(s.currentTrack)
        : s.currentTrack;
      if (nextCurrent && nextCurrent !== s.currentTrack) {
        updatedCurrent = nextCurrent;
      }
      const nextQueue = s.queue.some((t) => updates.has(t.id)) ? s.queue.map(patchIfUpdated) : s.queue;
      const nextOriginal = s.originalQueue.some((t) => updates.has(t.id)) ? s.originalQueue.map(patchIfUpdated) : s.originalQueue;
      return {
        currentTrack: nextCurrent,
        queue: nextQueue,
        originalQueue: nextOriginal,
      };
    });

    if (updatedCurrent) {
      const snap = getState();
      updateMediaSessionTrack(updatedCurrent, (snap.progressMs || 0) / 1000, snap.isPlaying);
    }

    if (typeof window !== 'undefined') {
      try {
        const aiDjStore = (window as any).__useAIDJStore;
        const djState = aiDjStore?.getState?.();
        if (djState?.djTracks?.some((t: Track) => updates.has(t.id))) {
          aiDjStore.setState({
            djTracks: djState.djTracks.map(patchIfUpdated),
          });
        }
      } catch {}
    }
  }).catch(() => {});
}

export function updateDocumentTitle(track?: Track | null, isPlaying: boolean = true) {
  if (typeof document === 'undefined') return;
  try {
    if (track && track.name && isPlaying) {
      const artist = track.artists?.map((a) => a.name).filter(Boolean).join(', ');
      document.title = artist ? `${track.name} • ${artist}` : `${track.name} • Spotifree`;
    } else {
      document.title = 'Spotifree';
    }
  } catch {}
}

function updateMediaSessionTrack(track: Track, positionSec: number = 0, isPlaying: boolean = true) {
  updateDocumentTitle(track, isPlaying);
  if (typeof navigator === 'undefined' || !('mediaSession' in navigator) || !track) return;
  try {
    registerMediaSessionHandlers();
    const coverUrl = resolveTrackCover(track);
    navigator.mediaSession.metadata = new MediaMetadata({
      title: track.name,
      artist: track.artists?.map((a) => a.name).join(', ') || 'Spotifree',
      album: track.album?.name || 'Spotifree',
      artwork: getMediaSessionArtwork(coverUrl),
    });
    navigator.mediaSession.playbackState = isPlaying ? 'playing' : 'paused';
    if ((navigator.mediaSession as any).setPositionState && track.duration_ms > 0) {
      (navigator.mediaSession as any).setPositionState({
        duration: Math.max(1, track.duration_ms / 1000),
        playbackRate: 1,
        position: Math.max(0, positionSec),
      });
      lastMediaSessionPositionUpdate = Date.now();
    }

    // If artwork is not resolved yet, resolve in background and re-apply crisp lockscreen artwork immediately
    if (!coverUrl && track.name) {
      resolveTrackCoversBatch([track]).then(() => {
        const freshCover = resolveTrackCover(track);
        if (freshCover && typeof navigator !== 'undefined' && 'mediaSession' in navigator) {
          navigator.mediaSession.metadata = new MediaMetadata({
            title: track.name,
            artist: track.artists?.map((a) => a.name).join(', ') || 'Spotifree',
            album: track.album?.name || 'Spotifree',
            artwork: getMediaSessionArtwork(freshCover),
          });
        }
      }).catch(() => {});
    }
  } catch {}
}
let lastMediaSessionPositionUpdate = 0;

export interface HydratedPlaybackSession {
  currentTrack: Track | null;
  progressMs?: number;
  durationMs?: number;
  queue?: Track[];
  originalQueue?: Track[];
  shuffleMode?: 'off' | 'all' | 'smart';
  isShuffle?: boolean;
  repeatMode?: 'off' | 'all' | 'one';
  currentContextId?: string | null;
  currentContextName?: string | null;
  playedInShuffle?: string[];
  preselectedNextTrackId?: string | null;
}

interface PlayerState {
  currentTrack: Track | null;
  isPlaying: boolean;
  progressMs: number;
  durationMs: number;
  volume: number;
  previousVolume: number;
  isMuted: boolean;
  isShuffle: boolean;
  shuffleMode: 'off' | 'all' | 'smart';
  shuffleVersion: number;
  repeatMode: 'off' | 'all' | 'one';
  queue: Track[];
  originalQueue: Track[];
  history: Track[];
  playedInShuffle: string[];
  likedTrackIds: string[];
  currentContextId: string | null;
  currentContextName: string | null;
  preselectedNextTrackId: string | null;

  // Actions
  playTrack: (track: Track, newQueue?: Track[], contextId?: string, contextName?: string, isNavigatingHistory?: boolean) => void;
  hydratePlaybackSession: (session: HydratedPlaybackSession) => void;
  setContextId: (id: string | null, name?: string | null) => void;
  togglePlay: () => void;
  nextTrack: () => void;
  getNextTrack: () => Track | null;
  getUpcomingTracks: (count?: number) => Track[];
  completeCrossfadeTrack: (track: Track, initialProgressMs?: number) => void;
  triggerAutoplaySimilar: (track: Track) => Promise<void>;
  triggerSmartShuffleRecommendation: (track: Track) => Promise<void>;
  populateSmartShuffleRecommendations: (baseTracks?: Track[]) => Promise<void>;
  previousTrack: () => void;
  setProgress: (ms: number) => void;
  setDuration: (ms: number) => void;
  setVolume: (volume: number) => void;
  toggleMute: () => void;
  toggleShuffle: () => void;
  setShuffleMode: (mode: 'off' | 'all' | 'smart') => void;
  toggleRepeat: () => void;
  toggleLike: (trackId: string, trackObj?: Track) => void;
  dislikeCurrentTrack: () => void;
  removeTrackFromPlaylistQueue: (track: Track) => void;
  addToQueue: (tracks: Track | Track[]) => void;
  setQueue: (tracks: Track[]) => void;
  syncContextQueue: (tracks: Track[], contextId?: string, contextName?: string) => void;
  reorderQueue: (fromIndex: number, toIndex: number) => void;
}

const getInitialLikedTrackIds = (): string[] => {
  if (typeof window !== 'undefined') {
    try {
      const saved = window.localStorage.getItem('spotifree_liked_tracks');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {}
  }
  return [];
};

/** When a song was last heard (this account's stats), for 'recent songs at the end' */
function lastPlayedAt(t: Track): number {
  try {
    const st = useStatsStore.getState().tracks || {};
    return st[t.id]?.lastPlayedAt || 0;
  } catch {
    return 0;
  }
}

/** Listening time not yet counted (less than a second), see setProgress */
let statCarryMs = 0;
let statLastMs = -1;

const store = create<PlayerState>((set, get) => ({
  currentTrack: null,
  isPlaying: false,
  progressMs: 0,
  durationMs: 0,
  volume: 0.7,
  previousVolume: 0.7,
  isMuted: false,
  isShuffle: false,
  shuffleMode: 'off',
  shuffleVersion: 0,
  repeatMode: 'off',
  queue: [],
  originalQueue: [],
  history: [],
  playedInShuffle: [],
  likedTrackIds: getInitialLikedTrackIds(),
  currentContextId: null,
  currentContextName: null,
  preselectedNextTrackId: null,

  setContextId: (id: string | null, name?: string | null) => set({
    currentContextId: id,
    ...(name !== undefined ? { currentContextName: name } : {}),
  }),

  removeTrackFromPlaylistQueue: (track: Track) => {
    if (!track) return;
    const clean = (track.id || '').replace(/^spotify:track:/i, '').split('?')[0].trim();
    const targetName = (track.name || '').toLowerCase().trim();
    const targetArt = (track.artists?.[0]?.name || '').toLowerCase().trim();
    const keepTrack = (t?: Track | null) => {
      if (!t) return false;
      const tc = (t.id || '').replace(/^spotify:track:/i, '').split('?')[0].trim();
      if (t.id === track.id || (clean && (tc === clean || t.id === `spotify:track:${clean}`))) return false;
      if (targetName && (t.name || '').toLowerCase().trim() === targetName) {
        const ta = (t.artists?.[0]?.name || '').toLowerCase().trim();
        if (!targetArt || !ta || ta === targetArt) return false;
      }
      return true;
    };
    set((s) => ({
      queue: s.queue.filter(keepTrack),
      originalQueue: s.originalQueue.filter(keepTrack),
      playedInShuffle: s.playedInShuffle.filter((id) => id !== track.id && id !== clean),
    }));
    if (typeof window !== 'undefined') (window as any).__spotifreeFlushLocalQueue?.();
  },

  dislikeCurrentTrack: () => {
    const { currentTrack, repeatMode } = get();
    if (!currentTrack) return;
    markNotInterested(currentTrack);
    useLabsStore.getState().markTasteDislike(currentTrack);
    showGlobalToast('No volveremos a ponerte esta canción');
    const nextCandidate = get().getNextTrack();
    get().removeTrackFromPlaylistQueue(currentTrack);
    if (repeatMode === 'one') {
      set({ repeatMode: 'off' });
    }
    if (nextCandidate && nextCandidate.id !== currentTrack.id) {
      get().playTrack(nextCandidate);
    } else {
      get().nextTrack();
    }
  },

  addToQueue: (tracks: Track | Track[]) => {
    const list = Array.isArray(tracks) ? tracks : [tracks];
    const cleanList = list.filter((t: any) => !isSmartOrInjectedTrack(t));
    set((s) => ({
      queue: deduplicateTracks([...s.queue, ...list]),
      originalQueue: deduplicateTracks([...s.originalQueue.filter((t: any) => !isSmartOrInjectedTrack(t)), ...cleanList]),
    }));
    if (typeof window !== 'undefined') (window as any).__spotifreeFlushLocalQueue?.();
  },

  setQueue: (tracks: Track[]) => {
    const deduped = deduplicateTracks(tracks);
    const cleanOriginal = deduplicateTracks(tracks.filter((t: any) => !isSmartOrInjectedTrack(t)));
    set({
      queue: deduped,
      originalQueue: cleanOriginal.length > 0 ? cleanOriginal : deduped,
    });
    if (typeof window !== 'undefined') (window as any).__spotifreeFlushLocalQueue?.();
  },

  syncContextQueue: (tracks: Track[], contextId?: string, contextName?: string) => {
    const state = get();
    const curr = state.currentTrack;
    const isExcludedTrack = (t?: Track | null) => Boolean(t && (isNotInterested(t) || isTrackDisliked(t)));
    const cleanOriginal = deduplicateTracks(
      tracks
        .filter((t: any) => t && t.id && !isSmartOrInjectedTrack(t))
        .filter((t) => !isExcludedTrack(t) || (curr && matchTrackId(t.id, curr.id)))
    ).map(hydrateTrackCoverSync);
    if (cleanOriginal.length === 0) return;

    const effectiveShuffleMode: 'off' | 'all' | 'smart' =
      state.shuffleMode === 'smart' || state.shuffleMode === 'all'
        ? state.shuffleMode
        : state.isShuffle
        ? 'all'
        : 'off';
    const isShuffleActive = effectiveShuffleMode !== 'off';

    let nextQueue: Track[];
    if (isShuffleActive) {
      const others = shuffleTracks(
        cleanOriginal.filter((t) => !curr || !matchTrackId(t.id, curr.id)),
        lastPlayedAt
      );
      const currInList = curr ? cleanOriginal.find((t) => matchTrackId(t.id, curr.id)) || curr : null;
      nextQueue = currInList ? [currInList, ...others] : others;
    } else {
      nextQueue = cleanOriginal;
    }

    set({
      queue: nextQueue,
      originalQueue: cleanOriginal,
      shuffleMode: effectiveShuffleMode,
      isShuffle: isShuffleActive,
      ...(contextId !== undefined ? { currentContextId: contextId } : {}),
      ...(contextName !== undefined ? { currentContextName: contextName } : {}),
    });

    if (effectiveShuffleMode === 'smart') {
      get().populateSmartShuffleRecommendations(cleanOriginal);
    }
    if (typeof window !== 'undefined') (window as any).__spotifreeFlushLocalQueue?.();
  },

  reorderQueue: (fromIndex: number, toIndex: number) => {
    const current = [...get().queue];
    if (
      fromIndex < 0 ||
      fromIndex >= current.length ||
      toIndex < 0 ||
      toIndex >= current.length
    )
      return;
    const [moved] = current.splice(fromIndex, 1);
    current.splice(toIndex, 0, moved);
    // In shuffle the original order is kept (turning shuffle off brings it back)
    set(get().isShuffle ? { queue: current } : { queue: current, originalQueue: current });
    if (typeof window !== 'undefined') (window as any).__spotifreeFlushLocalQueue?.();
  },

  playTrack: (
    track: Track,
    newQueue?: Track[],
    contextId?: string,
    contextName?: string,
    isNavigatingHistory: boolean = false
  ) => {
    if (typeof window !== 'undefined' && !(typeof process !== 'undefined' && process.release?.name === 'node')) {
      if (!useSpotifyDataStore.getState().isAuthenticated) {
        useUIStore.getState().openLoginModal();
        return;
      }
    }
    const state = get();
    if(typeof window!=='undefined' && (window as any).__spotifreeRemoteQueue?.(track)) return;
    const hydratedTrack = hydrateTrackCoverSync(sanitizeTrack(track));
    const cleanCur = (state.currentTrack?.id || '').replace(/^spotify:track:/i, '').split('?')[0].trim();
    const cleanNew = (hydratedTrack?.id || '').replace(/^spotify:track:/i, '').split('?')[0].trim();

    if (cleanNew !== cleanCur && typeof window !== 'undefined') {
      (window as any).__audioEngine?.primeSelection?.(hydratedTrack,contextId);
    }

    // Guard originalQueue against smart recommendations and preserve original un-shuffled playlist order
    const isClickFromActiveQueue = Boolean(
      newQueue &&
      (newQueue === state.queue ||
        (newQueue.length === state.queue.length && newQueue.length > 0 && newQueue.every((t, i) => t.id === state.queue[i]?.id)))
    );
    const baseSource = (newQueue && !isClickFromActiveQueue
      ? newQueue
      : state.originalQueue.length > 0
      ? state.originalQueue
      : (newQueue || state.queue)
    ).filter((t: any) => !isSmartOrInjectedTrack(t));

    const isShuffleActive = state.isShuffle || state.shuffleMode !== 'off';
    const isExcludedTrack = (t?: Track | null) => Boolean(t && (isNotInterested(t) || isTrackDisliked(t)));
    const rawOriginal = deduplicateTracks(baseSource)
      .filter((t) => !isExcludedTrack(t) || t.id === hydratedTrack.id || matchTrackId(t.id, hydratedTrack.id))
      .map(hydrateTrackCoverSync);
    let activeQueue: Track[];
    if (newQueue) {
      if (isShuffleActive) {
        const others = shuffleTracks(
          rawOriginal.filter((t) => !matchTrackId(t.id, hydratedTrack.id)),
          lastPlayedAt
        );
        activeQueue = [hydratedTrack, ...others];
      } else {
        const filteredClickQueue = isClickFromActiveQueue
          ? newQueue.filter(
              (t) =>
                (state.shuffleMode === 'smart' || !isSmartOrInjectedTrack(t)) &&
                (!isExcludedTrack(t) || t.id === hydratedTrack.id || matchTrackId(t.id, hydratedTrack.id))
            )
          : rawOriginal;
        activeQueue = isClickFromActiveQueue ? filteredClickQueue.map(hydrateTrackCoverSync) : rawOriginal.slice();
      }
    } else {
      const exists = state.queue.some((t) => t && (t.id === hydratedTrack.id || matchTrackId(t.id, hydratedTrack.id)));
      const cleanedStateQueue = state.queue
        .filter(
          (t) =>
            (state.shuffleMode === 'smart' || !isSmartOrInjectedTrack(t)) &&
            (!isExcludedTrack(t) || t.id === hydratedTrack.id || matchTrackId(t.id, hydratedTrack.id))
        )
        .map(hydrateTrackCoverSync);
      if (!exists && hydratedTrack) {
        activeQueue = [hydratedTrack, ...cleanedStateQueue];
      } else {
        activeQueue = cleanedStateQueue;
      }
    }

    if (cleanCur && cleanNew && cleanCur === cleanNew && state.isPlaying) {
      // Already playing this song, update queue if newQueue is provided, but do NOT restart to 0!
      if (newQueue) {
        set({
          queue: activeQueue,
          originalQueue: rawOriginal,
          isShuffle: isShuffleActive,
          currentContextId: contextId !== undefined ? contextId : state.currentContextId,
          currentContextName: contextName !== undefined ? contextName : state.currentContextName,
        });
        if (state.shuffleMode === 'smart' && !activeQueue.some((t) => isSmartOrInjectedTrack(t))) {
          get().populateSmartShuffleRecommendations(activeQueue);
        }
      }
      return;
    }

    const updatedHistory = isNavigatingHistory
      ? state.history
      : state.currentTrack
      ? [state.currentTrack, ...state.history]
      : state.history;
    try {
      useStatsStore.getState().recordTrackPlayed(hydratedTrack);
      recordHistoryItem({
        id: hydratedTrack.id,
        name: hydratedTrack.name || 'Canción',
        subtitle: hydratedTrack.artists?.[0]?.name ? `Canción • ${hydratedTrack.artists[0].name}` : 'Canción',
        image: hydratedTrack.album?.images?.[0]?.url || '',
        type: 'track',
        track: hydratedTrack,
      });
    } catch {}

    const updatedShuffle = isShuffleActive
      ? [...state.playedInShuffle.filter((id) => !matchTrackId(id, hydratedTrack.id)), hydratedTrack.id]
      : [];

    let nextPreselectedId: string | null = null;
    if (isShuffleActive && activeQueue.length > 1) {
      const played = new Set(updatedShuffle.map(id=>queueIdentity(id)));
      const unplayed = activeQueue.filter(t=>!played.has(queueIdentity(t.id)));
      if (unplayed.length > 0) {
        const rnd = Math.floor(Math.random() * unplayed.length);
        nextPreselectedId = unplayed[rnd].id;
      } else {
        const candidates = activeQueue.filter((t) => !matchTrackId(t.id, hydratedTrack.id));
        if (candidates.length > 0) {
          const rnd = Math.floor(Math.random() * candidates.length);
          nextPreselectedId = candidates[rnd].id;
        }
      }
    }

    const resolvedContextId = contextId !== undefined ? contextId : (state.currentContextId || hydratedTrack.album?.id);
    if (resolvedContextId) {
      recordRecentPlaylistUsage(resolvedContextId);
      recordPlaylistPlayCount(resolvedContextId);
    }

    set({
      currentTrack: hydratedTrack,
      currentContextId: resolvedContextId,
      currentContextName: contextName !== undefined ? contextName : (state.currentContextName || hydratedTrack.album?.name || null),
      isPlaying: true,
      isShuffle: isShuffleActive,
      progressMs: 0,
      durationMs: hydratedTrack.duration_ms,
      queue: activeQueue,
      originalQueue: rawOriginal,
      history: updatedHistory,
      playedInShuffle: updatedShuffle,
      preselectedNextTrackId: nextPreselectedId,
    });

    if (state.shuffleMode === 'smart') {
      const curIdx = activeQueue.findIndex((t) => t.id === hydratedTrack.id);
      const upcomingCount = curIdx >= 0 ? activeQueue.length - (curIdx + 1) : activeQueue.length - 1;
      if (newQueue || upcomingCount < 10) {
        get().populateSmartShuffleRecommendations(activeQueue);
      }
    }

    // Resolve exact album covers for current track + upcoming queue slice starting after current index
    const curPlayIdx = activeQueue.findIndex((t) => t.id === hydratedTrack.id || matchTrackId(t.id, hydratedTrack.id));
    const upcomingCoverSlice = curPlayIdx >= 0
      ? [...activeQueue.slice(curPlayIdx + 1, curPlayIdx + 7), ...activeQueue.slice(0, Math.min(curPlayIdx, 2))]
      : activeQueue.slice(0, 6);
    const engine = typeof window !== 'undefined' ? (window as any).__audioEngine : null;
    if (engine) {
      engine.unlockAudio?.();
      const artistName = hydratedTrack.artists?.[0]?.name || '';
      const query = `${hydratedTrack.name} ${artistName}`.trim();
      engine.playTrack(hydratedTrack.id, query, 0);

      // Immediately preload the next 2 tracks (N+1 and N+2) in the background for zero-lag instant transitions
      setTimeout(() => {
        try {
          if (typeof engine.preloadUpcomingTracks === 'function') {
            engine.preloadUpcomingTracks();
          } else {
            const nextCandidate = get().getNextTrack?.();
            if (nextCandidate && typeof engine.resolveVideoId === 'function') {
              const nextArtist = nextCandidate.artists?.[0]?.name || '';
              const nextQuery = `${nextCandidate.name} ${nextArtist}`.trim();
              engine.resolveVideoId(nextQuery, nextCandidate.id).catch(() => {});
            }
          }
        } catch {}
      }, 500);
    }

    hydrateCoversAndSyncStores([hydratedTrack, ...upcomingCoverSlice], set, get);
    updateMediaSessionTrack(hydratedTrack, 0);
  },

  hydratePlaybackSession: (session: HydratedPlaybackSession) => {
    const hasCurrent = Boolean(session?.currentTrack?.id);
    const incomingQueue = Array.isArray(session?.queue) ? session.queue.filter((t) => t && t.id) : [];
    const incomingOrig = Array.isArray(session?.originalQueue) ? session.originalQueue.filter((t) => t && t.id) : [];
    if (!hasCurrent && incomingQueue.length === 0 && incomingOrig.length === 0) return;

    const shuffleMode: 'off' | 'all' | 'smart' =
      session.shuffleMode === 'smart' || session.shuffleMode === 'all'
        ? session.shuffleMode
        : session.isShuffle
        ? 'all'
        : 'off';
    const isShuffle = shuffleMode !== 'off';

    const safeCurrent = hasCurrent && session.currentTrack
      ? hydrateTrackCoverSync(sanitizeTrack(session.currentTrack))
      : null;
    const rawQueueFiltered = incomingQueue.filter(
      (t) => shuffleMode === 'smart' || !isSmartOrInjectedTrack(t)
    );
    const rawQueue = rawQueueFiltered.length > 0
      ? deduplicateTracks(rawQueueFiltered.map(hydrateTrackCoverSync))
      : (safeCurrent ? [safeCurrent] : []);
    const hasCurrentInQueue = safeCurrent ? rawQueue.some((t) => matchTrackId(t.id, safeCurrent.id)) : true;
    const finalQueue = safeCurrent && !hasCurrentInQueue ? [safeCurrent, ...rawQueue] : rawQueue;

    const rawOrig = incomingOrig.length > 0
      ? deduplicateTracks(incomingOrig.filter((t) => !isSmartOrInjectedTrack(t)).map(hydrateTrackCoverSync))
      : finalQueue;
    const repeatMode: 'off' | 'all' | 'one' =
      session.repeatMode === 'one' || session.repeatMode === 'all' ? session.repeatMode : 'off';

    const durationMs = Math.max(0, Number(session.durationMs) || safeCurrent?.duration_ms || (safeCurrent ? 180000 : 0));
    const progressMs = safeCurrent ? Math.max(0, Math.min(Number(session.progressMs) || 0, durationMs)) : 0;

    statCarryMs = 0;
    statLastMs = -1;

    set((s) => ({
      currentTrack: safeCurrent,
      isPlaying: false,
      progressMs,
      durationMs,
      queue: finalQueue,
      originalQueue: rawOrig,
      shuffleMode,
      isShuffle,
      shuffleVersion: s.shuffleVersion + 1,
      repeatMode,
      currentContextId: session.currentContextId !== undefined ? session.currentContextId : (safeCurrent?.album?.id || null),
      currentContextName: session.currentContextName !== undefined ? session.currentContextName : (safeCurrent?.album?.name || null),
      playedInShuffle: Array.isArray(session.playedInShuffle) ? session.playedInShuffle : [],
      preselectedNextTrackId: session.preselectedNextTrackId ?? null,
    }));

    const engine = typeof window !== 'undefined' ? (window as any).__audioEngine : null;
    if (engine) {
      if (typeof engine.resetForRestoredTrack === 'function') {
        engine.resetForRestoredTrack();
      } else if (typeof engine.pause === 'function') {
        engine.pause();
      }
    }

    if (safeCurrent) {
      engine?.warmupInitialTracks?.([safeCurrent]);
      updateMediaSessionTrack(safeCurrent, progressMs / 1000, false);

      const curIdx = finalQueue.findIndex((t) => matchTrackId(t.id, safeCurrent.id));
      const upcomingSlice = curIdx >= 0
        ? finalQueue.slice(curIdx + 1, curIdx + 7)
        : finalQueue.slice(0, 6);
      hydrateCoversAndSyncStores([safeCurrent, ...upcomingSlice], set, get);
    } else if (finalQueue.length > 0) {
      hydrateCoversAndSyncStores(finalQueue.slice(0, 6), set, get);
    }
  },

  togglePlay: () => {
    if (typeof window !== 'undefined' && !(typeof process !== 'undefined' && process.release?.name === 'node')) {
      if (!useSpotifyDataStore.getState().isAuthenticated) {
        useUIStore.getState().openLoginModal();
        return;
      }
    }
    const nextState = !get().isPlaying;
    set({ isPlaying: nextState });
    updateDocumentTitle(get().currentTrack, nextState);
    const engine = typeof window !== 'undefined' ? (window as any).__audioEngine : null;
    if (engine) {
      if (nextState) {
        engine.unlockAudio?.();
        engine.resume();
      } else {
        engine.pause();
        if (typeof window !== 'undefined') {
          try {
            (window as any).__aiDJVoiceService?.stopSpeaking();
            engine.restoreDuckedVolume?.(0);
          } catch {}
        }
      }
    }
    if (typeof navigator !== 'undefined' && 'mediaSession' in navigator) {
      try {
        navigator.mediaSession.playbackState = nextState ? 'playing' : 'paused';
      } catch {}
    }
  },

  nextTrack: () => {
    // Debounce and lock against rapid manual button spamming to prevent concurrent track resolution collisions
    if ((usePlayerStore as any).isSkippingLock) return;
    (usePlayerStore as any).isSkippingLock = true;
    setTimeout(() => {
      (usePlayerStore as any).isSkippingLock = false;
    }, 120);

    const { queue, currentTrack } = get();
    if (queue.length === 0) return;

    const nextTrackCandidate = get().getNextTrack();

    if (!nextTrackCandidate) {
      // 1. If currently in AI DJ mode, trigger DJ set completion with conversational transition & 15 new songs
      const currentContextId = get().currentContextId;
      const isDJSession =
        currentContextId === 'dj-session' ||
        (typeof window !== 'undefined' && Boolean((window as any).__useAIDJStore?.getState?.()?.isDJModeActive));

      if (isDJSession) {
        const aiDJStore = typeof window !== 'undefined' ? (window as any).__useAIDJStore?.getState?.() : null;
        if (aiDJStore && typeof aiDJStore.handleSetCompletion === 'function') {
          aiDJStore.handleSetCompletion();
          return;
        }
      }

      const currentIndex = findTrackIndexInQueue(queue, currentTrack);
      const isActuallyAtEndOfQueue = currentIndex >= queue.length - 1;
      const activeShuffleMode = get().shuffleMode;

      // Only Smart Shuffle adds new recommended songs when reaching the end of a playlist;
      // sequential ("off") and normal shuffle ("all") play strictly the playlist's own tracks.
      if (activeShuffleMode === 'smart' && currentTrack && isActuallyAtEndOfQueue) {
        get().triggerAutoplaySimilar(currentTrack);
        return;
      }

      // If not legitimately at end of queue (e.g. index glitch), play next sequential item in queue
      if (currentIndex >= 0 && currentIndex < queue.length - 1) {
        get().playTrack(queue[currentIndex + 1], queue, currentContextId || undefined);
        return;
      }

      // End of playlist in 'off' or 'all' (with repeat off): stop cleanly without adding songs
      const engine = typeof window !== 'undefined' ? (window as any).__audioEngine : null;
      if (engine && typeof engine.pause === 'function') {
        try { engine.pause(); } catch {}
      }
      set({ isPlaying: false, progressMs: 0 });
      return;
    }

    // "Siguiente" changes song at once, like Spotify: the crossfade / DJ mix is only for songs that
    // end by themselves. (On the computer it used to start a crossfade: both songs played together
    // for several seconds and further presses were ignored meanwhile.) playTrack stops the deck
    // that was fading in, if any.
    get().playTrack(nextTrackCandidate);
    if (get().shuffleMode === 'smart') {
      const q = get().queue;
      const curIdx = q.findIndex((t) => t.id === nextTrackCandidate.id);
      const upcomingCount = curIdx >= 0 ? q.length - (curIdx + 1) : 0;
      if (upcomingCount < 10) {
        get().populateSmartShuffleRecommendations();
      }
    }
  },

  triggerAutoplaySimilar: async (track: Track) => {
    const startContextId = get().currentContextId;
    if (get().shuffleMode !== 'smart') return;
    try {
      const { fetchRecommendations } = await import('../services/spotifyApi');
      const seedArtist = track.artists?.[0]?.name;
      const seedArtistId = track.artists?.[0]?.id;
      const seedTrackId = track.id && !track.id.startsWith('yt-') && !track.id.startsWith('itunes-') ? track.id : undefined;

      // Extract context from recent queue to enrich seed
      const recentTracks = get().queue.slice(-5);
      const seedArtists = Array.from(new Set([
        seedArtistId,
        ...recentTracks.map((t) => t.artists?.[0]?.id).filter(Boolean),
      ])).filter((id): id is string => Boolean(id && !id.startsWith('art-')));

      const candidateTracks = await fetchRecommendations({
        seedTracks: seedTrackId ? [seedTrackId] : undefined,
        seedArtists: seedArtists.length > 0 ? seedArtists.slice(0, 3) : undefined,
        artistName: seedArtist,
        trackName: track.name,
        limit: 15,
      });

      const existingIds = new Set(get().queue.map((t) => t.id));
      existingIds.add(track.id);
      const existingTitles = new Set(get().queue.map((t) => (t.name || '').toLowerCase().trim()));
      existingTitles.add((track.name || '').toLowerCase().trim());

      const validTracks = candidateTracks.filter(
        (t) =>
          !existingIds.has(t.id) &&
          !existingTitles.has((t.name || '').toLowerCase().trim()) &&
          !isNotInterested(t) &&
          (!isTasteRatingActive() || !isTrackDisliked(t))
      );

      if (validTracks.length > 0) {
        if (get().shuffleMode !== 'smart' || get().currentContextId !== startContextId) return;
        const toAdd = validTracks.slice(0, 10).map((t) => ({
          ...t,
          isAutoplayRecommendation: true,
        }));
        set((s) => ({
          queue: [...s.queue, ...toAdd],
        }));
        get().playTrack(toAdd[0]);
        return;
      }
    } catch (err) {
      console.warn('[Autoplay] Failed to fetch similar tracks:', err);
    }

    // Fallback if no similar tracks found: restart playlist
    const currentQueue = get().queue;
    if (currentQueue.length > 0) {
      get().playTrack(currentQueue[0]);
    } else {
      set({ isPlaying: false, progressMs: 0 });
    }
  },

  triggerSmartShuffleRecommendation: async (track: Track) => {
    const startContextId = get().currentContextId;
    if (get().shuffleMode !== 'smart') return;
    try {
      const existingIds = new Set(get().queue.map((t) => t.id));
      existingIds.add(track.id);
      const existingTitles = new Set(get().queue.map((t) => (t.name || '').toLowerCase().trim()));

      let bestCandidate: Track | undefined;

      // 1. Primary: YouTube Music Radio Algorithm (RDAMVM real radio recommendation for this track)
      try {
        const isYtId = (id: string) => /^[a-zA-Z0-9_-]{11}$/.test(id);
        const rawVideoId = isYtId(track.id || '') ? track.id : (track.id || '').startsWith('yt-') ? track.id.replace(/^yt-/i, '') : '';
        const title = track.name || '';
        const artist = track.artists?.[0]?.name || '';
        const res = await fetch(
          `/api/audio/recommendations?videoId=${encodeURIComponent(rawVideoId)}&title=${encodeURIComponent(title)}&artist=${encodeURIComponent(artist)}&limit=10`
        );
        if (res.ok) {
          const data = await res.json();
          if (data.success && Array.isArray(data.tracks) && data.tracks.length > 0) {
            bestCandidate = (data.tracks as Track[]).find((c) => {
              if (!c?.id || existingIds.has(c.id)) return false;
              const cTitle = (c.name || '').toLowerCase().trim();
              if (existingTitles.has(cTitle)) return false;
              if (isNotInterested(c) || isTrackDisliked(c)) return false;
              return true;
            });
          }
        }
      } catch (ytmErr) {
        console.warn('[SmartShuffle] YTM recommendations endpoint error:', ytmErr);
      }

      // 2. Fallback: Query related artist songs via discover (strictly related to this artist, never user library playlists)
      if (!bestCandidate) {
        try {
          const primaryArtist = track.artists?.[0]?.name || '';
          if (primaryArtist) {
            const discRes = await fetch(`/api/discover?artist=${encodeURIComponent(primaryArtist)}`);
            if (discRes.ok) {
              const discData = await discRes.json();
              const relatedTops: Track[] = (discData.related || []).flatMap((r: any) => r.top || []);
              bestCandidate = relatedTops.find((c) => {
                if (!c?.id || existingIds.has(c.id)) return false;
                const cTitle = (c.name || '').toLowerCase().trim();
                if (existingTitles.has(cTitle)) return false;
                if (isNotInterested(c) || isTrackDisliked(c)) return false;
                return true;
              });
            }
          }
        } catch {}
      }

      if (bestCandidate) {
        if (get().shuffleMode !== 'smart' || get().currentContextId !== startContextId) return;
        const smartTrack: Track = {
          ...bestCandidate,
          isSmartRecommendation: true,
        };
        const currentQueue = get().queue;
        const currentIdx = get().currentTrack ? currentQueue.findIndex((t) => t.id === get().currentTrack?.id) : -1;
        const insertIdx = currentIdx >= 0 ? currentIdx + 2 : currentQueue.length;
        set({
          queue: [...currentQueue.slice(0, insertIdx), smartTrack, ...currentQueue.slice(insertIdx)],
        });
      }
    } catch (e) {
      console.warn('[SmartShuffle] Failed to inject recommendation:', e);
    }
  },

  populateSmartShuffleRecommendations: async (baseTracks?: Track[]) => {
    const startContextId = get().currentContextId;
    if (get().shuffleMode !== 'smart') return;
    try {
      const currentQ = get().queue;
      const cleanTracks = (baseTracks || currentQ).filter((t: any) => !t.isSmartRecommendation);
      if (cleanTracks.length === 0) return;

      const currentTrack = get().currentTrack || cleanTracks[0];
      const otherPlaylistTracks = cleanTracks.filter((t) => t.id !== currentTrack?.id);

      // 1. Thoroughly randomize/shuffle the playlist's own tracks (Fisher-Yates)
      const shuffledPlaylistTracks = shuffleTracks(otherPlaylistTracks);

      // Target: always at least 10 upcoming tracks in Smart Shuffle
      const MIN_UPCOMING = 10;
      const neededRecs = Math.max(10, MIN_UPCOMING - shuffledPlaylistTracks.length + 3);

      const existingIds = new Set(get().queue.map((t) => t.id));
      if (currentTrack) existingIds.add(currentTrack.id);
      const existingTitles = new Set(get().queue.map((t) => (t.name || '').toLowerCase().trim()));
      if (currentTrack?.name) existingTitles.add(currentTrack.name.toLowerCase().trim());
      const recommendedCandidates: Track[] = [];

      // Sample representative seeds: current track + middle track + end track
      const seeds: Track[] = [currentTrack || cleanTracks[0]];
      if (shuffledPlaylistTracks.length > 0) {
        seeds.push(shuffledPlaylistTracks[0]);
      }
      if (shuffledPlaylistTracks.length > 4) {
        seeds.push(shuffledPlaylistTracks[Math.floor(shuffledPlaylistTracks.length / 2)]);
      }

      const fetchLimit = Math.min(25, Math.max(15, neededRecs + 4));

      for (const seedTrack of seeds) {
        if (!seedTrack) continue;
        try {
          const isYtId = (id: string) => /^[a-zA-Z0-9_-]{11}$/.test(id);
          const rawVideoId = isYtId(seedTrack.id || '') ? seedTrack.id : (seedTrack.id || '').startsWith('yt-') ? seedTrack.id.replace(/^yt-/i, '') : '';
          const title = seedTrack.name || '';
          const artist = seedTrack.artists?.[0]?.name || '';
          const res = await fetch(
            `/api/audio/recommendations?videoId=${encodeURIComponent(rawVideoId)}&title=${encodeURIComponent(title)}&artist=${encodeURIComponent(artist)}&limit=${fetchLimit}`
          );
          if (res.ok) {
            const data = await res.json();
            if (data.success && Array.isArray(data.tracks)) {
              for (const item of data.tracks as Track[]) {
                if (!item?.id || existingIds.has(item.id)) continue;
                const cleanTitle = (item.name || '').toLowerCase().trim();
                if (existingTitles.has(cleanTitle)) continue;
                if (isNotInterested(item) || isTrackDisliked(item)) continue;

                existingIds.add(item.id);
                existingTitles.add(cleanTitle);
                recommendedCandidates.push({
                  ...item,
                  isSmartRecommendation: true,
                  queueId: `smart-rec-${item.id}-${Math.random().toString(36).slice(2, 7)}`,
                } as any);
                if (recommendedCandidates.length >= neededRecs + 5) break;
              }
            }
          }
        } catch (err) {
          console.warn('[SmartShuffle] YTM bulk recommendations error:', err);
        }
        if (recommendedCandidates.length >= neededRecs + 5) break;
      }

      // Fallback: If YTM returned fewer candidates than needed, fetch related artist tracks
      if (recommendedCandidates.length < neededRecs) {
        try {
          const playlistArtists = Array.from(new Set(cleanTracks.map((t) => t.artists?.[0]?.name).filter(Boolean))).slice(0, 4);
          for (const artName of playlistArtists) {
            if (!artName) continue;
            const discRes = await fetch(`/api/discover?artist=${encodeURIComponent(artName)}`);
            if (discRes.ok) {
              const discData = await discRes.json();
              const relatedTops: Track[] = (discData.related || []).flatMap((r: any) => r.top || []);
              for (const item of relatedTops) {
                if (!item?.id || existingIds.has(item.id)) continue;
                const cleanTitle = (item.name || '').toLowerCase().trim();
                if (existingTitles.has(cleanTitle)) continue;
                if (isNotInterested(item) || isTrackDisliked(item)) continue;

                existingIds.add(item.id);
                existingTitles.add(cleanTitle);
                recommendedCandidates.push({
                  ...item,
                  isSmartRecommendation: true,
                  queueId: `smart-rec-${item.id}-${Math.random().toString(36).slice(2, 7)}`,
                } as any);
                if (recommendedCandidates.length >= neededRecs + 5) break;
              }
            }
            if (recommendedCandidates.length >= neededRecs + 5) break;
          }
        } catch {}
      }

      // 2. Interleave recommendations evenly across the entire queue
      const upcoming: Track[] = [];
      let pIdx = 0;
      let rIdx = 0;

      if (shuffledPlaylistTracks.length <= 4) {
        // Few playlist tracks (e.g. 1, 2, or 3 songs): interleave recommendations immediately
        while (pIdx < shuffledPlaylistTracks.length || rIdx < recommendedCandidates.length) {
          if (rIdx < recommendedCandidates.length && (upcoming.length % 2 === 0 || pIdx >= shuffledPlaylistTracks.length)) {
            upcoming.push(recommendedCandidates[rIdx++]);
          } else if (pIdx < shuffledPlaylistTracks.length) {
            upcoming.push(shuffledPlaylistTracks[pIdx++]);
          } else if (rIdx < recommendedCandidates.length) {
            upcoming.push(recommendedCandidates[rIdx++]);
          }
        }
      } else {
        // Standard playlist with many tracks: 2 playlist tracks, then 1 recommendation
        while (pIdx < shuffledPlaylistTracks.length || rIdx < recommendedCandidates.length) {
          if (pIdx < shuffledPlaylistTracks.length) {
            upcoming.push(shuffledPlaylistTracks[pIdx++]);
          }
          if (pIdx < shuffledPlaylistTracks.length) {
            upcoming.push(shuffledPlaylistTracks[pIdx++]);
          }
          if (rIdx < recommendedCandidates.length) {
            upcoming.push(recommendedCandidates[rIdx++]);
          }
          if (pIdx >= shuffledPlaylistTracks.length && upcoming.length < MIN_UPCOMING && rIdx < recommendedCandidates.length) {
            upcoming.push(recommendedCandidates[rIdx++]);
          }
        }
      }

      // Guarantee at least MIN_UPCOMING upcoming tracks
      while (upcoming.length < MIN_UPCOMING && rIdx < recommendedCandidates.length) {
        upcoming.push(recommendedCandidates[rIdx++]);
      }

      // Attach stable queueId to playlist tracks if not present
      const finalUpcoming = upcoming.map((t, idx) => ({
        ...t,
        queueId: (t as any).queueId || `q-${t.id}-${idx}`,
      }));

      const finalQueue = currentTrack ? [
        { ...currentTrack, queueId: (currentTrack as any).queueId || `q-cur-${currentTrack.id}` },
        ...finalUpcoming,
      ] : finalUpcoming;

      if (get().shuffleMode !== 'smart' || get().currentContextId !== startContextId) return;
      set({ queue: finalQueue });
    } catch (e) {
      console.warn('[SmartShuffle] Error populating recommendations:', e);
    }
  },


  getNextTrack: (): Track | null => {
    const { queue, currentTrack, repeatMode, preselectedNextTrackId } = get();
    if (queue.length === 0) return null;

    const isExcluded = (t?: Track | null) => Boolean(!t || isNotInterested(t) || isTrackDisliked(t));

    if (repeatMode === 'one' && currentTrack && !isExcluded(currentTrack)) {
      return currentTrack;
    }

    const currentIndex = findTrackIndexInQueue(queue, currentTrack);

    // Follow the queue sequentially (works for both sequential mode AND pre-shuffled queue!)
    if (currentIndex >= 0 && currentIndex < queue.length - 1) {
      for (let i = currentIndex + 1; i < queue.length; i++) {
        if (!isExcluded(queue[i])) return queue[i];
      }
    }

    if (preselectedNextTrackId) {
      const found = queue.find((t) => matchTrackId(t.id, preselectedNextTrackId) && !matchTrackId(t.id, currentTrack?.id));
      if (found && !isExcluded(found)) return found;
    }

    // End of queue:
    if (repeatMode === 'all') {
      if (get().isShuffle && queue.length > 2) {
        // Reshuffle the playlist for the next loop so the user gets a fresh random sequence
        const base = get().originalQueue.length > 0 ? get().originalQueue : queue;
        const reshuffled = shuffleTracks(base, lastPlayedAt);
        set({ queue: reshuffled, playedInShuffle: [] });
        const firstValid = reshuffled.find((t) => !isExcluded(t));
        if (firstValid) return firstValid;
        return reshuffled[0] || null;
      }
      const firstValid = queue.find((t) => !isExcluded(t));
      if (firstValid) return firstValid;
      return queue[0] || null;
    }

    // If current track was not in queue (currentIndex === -1) and queue has tracks,
    // play from start of queue rather than returning null!
    if (currentIndex === -1 && queue.length > 0) {
      const firstValid = queue.find((t) => !isExcluded(t));
      if (firstValid) return firstValid;
      return queue[0];
    }

    return null;
  },

  getUpcomingTracks: (count: number = 2): Track[] => {
    const { queue, currentTrack, repeatMode, preselectedNextTrackId } = get();
    if (queue.length === 0) return [];

    if (repeatMode === 'one' && currentTrack) {
      return Array(count).fill(currentTrack);
    }

    const isExcluded = (t?: Track | null) => Boolean(!t || isNotInterested(t) || isTrackDisliked(t));
    const currentIndex = findTrackIndexInQueue(queue, currentTrack);
    const result: Track[] = [];

    if (currentIndex >= 0) {
      let step = 1;
      const maxSteps = queue.length * 2;
      while (result.length < count && step <= maxSteps) {
        const targetIdx = currentIndex + step;
        step++;
        if (targetIdx < queue.length) {
          const cand = queue[targetIdx];
          if (!isExcluded(cand)) result.push(cand);
        } else if (repeatMode === 'all') {
          const wrapIdx = (targetIdx - queue.length) % queue.length;
          const cand = queue[wrapIdx];
          if (!isExcluded(cand)) result.push(cand);
        } else {
          break;
        }
      }
      if (result.length > 0) return result;
    }

    if (preselectedNextTrackId) {
      const found = queue.find((t) => matchTrackId(t.id, preselectedNextTrackId) && !matchTrackId(t.id, currentTrack?.id));
      if (found) {
        result.push(found);
        const nextIdx = queue.findIndex((t) => matchTrackId(t.id, found.id));
        if (nextIdx >= 0 && nextIdx < queue.length - 1) {
          result.push(queue[nextIdx + 1]);
        }
        return result;
      }
    }

    if (queue.length > 0 && repeatMode === 'all') {
      return queue.slice(0, count);
    }

    return [];
  },

  completeCrossfadeTrack: (track: Track, initialProgressMs: number = 0) => {
    const state = get();
    const hydratedTrack = hydrateTrackCoverSync(sanitizeTrack(track));
    const updatedHistory = [hydratedTrack, ...state.history.filter((t) => t.id !== hydratedTrack.id)].slice(0, 50);
    try {
      useStatsStore.getState().recordTrackPlayed(hydratedTrack);
      recordHistoryItem({
        id: hydratedTrack.id,
        name: hydratedTrack.name || 'Canción',
        subtitle: hydratedTrack.artists?.[0]?.name ? `Canción • ${hydratedTrack.artists[0].name}` : 'Canción',
        image: hydratedTrack.album?.images?.[0]?.url || '',
        type: 'track',
        track: hydratedTrack,
      });
    } catch {}

    const updatedShuffle = state.isShuffle
      ? [...state.playedInShuffle.filter((id) => id !== hydratedTrack.id), hydratedTrack.id]
      : [];

    let nextPreselectedId: string | null = null;
    if (state.isShuffle && state.queue.length > 1) {
      const unplayed = state.queue.filter((t) => !updatedShuffle.includes(t.id));
      if (unplayed.length > 0) {
        const rnd = Math.floor(Math.random() * unplayed.length);
        nextPreselectedId = unplayed[rnd].id;
      } else {
        const candidates = state.queue.filter((t) => t.id !== hydratedTrack.id);
        if (candidates.length > 0) {
          const rnd = Math.floor(Math.random() * candidates.length);
          nextPreselectedId = candidates[rnd].id;
        }
      }
    }

    const patchQueueCover = (list: Track[]) =>
      hydratedTrack.album?.images?.[0]?.url && list.some((t) => t.id === hydratedTrack.id && isPlaylistOrGenericCover(t.album?.images?.[0]?.url))
        ? list.map((t) => (t.id === hydratedTrack.id ? hydratedTrack : t))
        : list;

    set({
      currentTrack: hydratedTrack,
      currentContextId: state.currentContextId || hydratedTrack.album?.id,
      currentContextName: state.currentContextName || hydratedTrack.album?.name || null,
      isPlaying: true,
      progressMs: Math.max(0, initialProgressMs),
      durationMs: hydratedTrack.duration_ms,
      queue: patchQueueCover(state.queue),
      originalQueue: patchQueueCover(state.originalQueue),
      history: updatedHistory,
      playedInShuffle: updatedShuffle,
      preselectedNextTrackId: nextPreselectedId,
    });

    updateMediaSessionTrack(hydratedTrack, initialProgressMs / 1000, true);

    // Resolve crisp artwork for incoming track + next queued songs across player UI, DJ drawer & lockscreen
    hydrateCoversAndSyncStores([hydratedTrack, ...get().getUpcomingTracks(6)], set, get);

    // Preload next upcoming tracks N+1 and N+2
    const engine = typeof window !== 'undefined' ? (window as any).__audioEngine : null;
    if (engine && typeof engine.preloadUpcomingTracks === 'function') {
      setTimeout(() => {
        try {
          engine.preloadUpcomingTracks();
        } catch {}
      }, 500);
    }
  },

  previousTrack: () => {
    const { queue, currentTrack, progressMs, isShuffle, history, playedInShuffle } = get();
    // Pressed during the automatic fade at the end of a song: stop the incoming song first, or it
    // kept playing on top of the restarted one
    const eng = typeof window !== 'undefined' ? (window as any).__audioEngine : null;
    if (eng?.isCrossfading && typeof eng.resetTransitionState === 'function') eng.resetTransitionState();
    if (progressMs > 3000) {
      set({ progressMs: 0 });
      if (typeof window !== 'undefined' && (window as any).__audioEngine) {
        (window as any).__audioEngine.seek(0);
      }
      return;
    }
    if (queue.length === 0) return;

    // In shuffle mode: Going backward navigates through the actual history of songs that already played
    if (isShuffle) {
      if (history.length > 0) {
        const historyIdx = history.findIndex((t) => t.id !== currentTrack?.id);
        if (historyIdx >= 0) {
          const prevTrackFromHistory = history[historyIdx];
          const remainingHistory = history.slice(historyIdx + 1);
          const remainingShuffle = currentTrack ? playedInShuffle.filter((id) => id !== currentTrack.id) : playedInShuffle;
          set({
            playedInShuffle: remainingShuffle,
            history: remainingHistory,
          });
          get().playTrack(prevTrackFromHistory, undefined, undefined, undefined, true);
          return;
        }
      }
    }

    // Normal sequential playback previous track
    const currentIndex = findTrackIndexInQueue(queue, currentTrack);
    const safeIdx = currentIndex >= 0 ? currentIndex : 0;
    const prevIndex = (safeIdx - 1 + queue.length) % queue.length;
    const prev = queue[prevIndex];
    if (prev) {
      get().playTrack(prev);
    }
  },

  setProgress: (ms: number) => {
    const prev = get().progressMs;
    const current = get().currentTrack;
    // Listening time: the player reports progress every 0.1-0.25 s, so the real elapsed time is
    // added up and counted second by second (jumps from seeking are not listening time)
    const delta = statLastMs >= 0 ? ms - statLastMs : 0;
    statLastMs = ms;
    if (current && get().isPlaying && delta > 0 && delta <= 2000) {
      statCarryMs += delta;
      while (statCarryMs >= 1000) {
        statCarryMs -= 1000;
        try {
          useStatsStore.getState().recordPlaybackSecond(current);
        } catch {}
      }
    }
    // Smoothness: while a song simply plays on, screens get its position ~4 times a second (enough
    // for the bar and the lyrics) instead of 10; seeks, pauses and new songs go through at once
    if (get().isPlaying && ms > prev && ms - prev < 240) return;
    set({ progressMs: ms });

    // Update native lockscreen / notification position state (throttled to every 1.5s or on manual seek)
    if (typeof navigator !== 'undefined' && 'mediaSession' in navigator && (navigator.mediaSession as any).setPositionState) {
      const { durationMs, isPlaying } = get();
      const now = Date.now();
      const isManualSeek = Math.abs(ms - prev) > 1500;
      if (durationMs > 0 && (isManualSeek || now - lastMediaSessionPositionUpdate > 1500)) {
        lastMediaSessionPositionUpdate = now;
        try {
          const safeDuration = Math.max(1, durationMs / 1000);
          const safePosition = Math.min(safeDuration, Math.max(0, ms / 1000));
          (navigator.mediaSession as any).setPositionState({
            duration: safeDuration,
            playbackRate: isPlaying ? 1 : 0,
            position: safePosition,
          });
        } catch {}
      }
    }
  },

  setDuration: (ms: number) => {
    set({ durationMs: ms });
    if (typeof navigator !== 'undefined' && 'mediaSession' in navigator && (navigator.mediaSession as any).setPositionState) {
      try {
        const safeDuration = Math.max(1, ms / 1000);
        const safePosition = Math.min(safeDuration, Math.max(0, get().progressMs / 1000));
        (navigator.mediaSession as any).setPositionState({
          duration: safeDuration,
          playbackRate: get().isPlaying ? 1 : 0,
          position: safePosition,
        });
      } catch {}
    }
  },

  setVolume: (volume: number) => {
    set({ volume, isMuted: volume === 0 });
  },

  toggleMute: () => {
    const { isMuted, volume, previousVolume } = get();
    if (isMuted) {
      set({ isMuted: false, volume: previousVolume > 0 ? previousVolume : 0.5 });
    } else {
      set({ isMuted: true, previousVolume: volume, volume: 0 });
    }
  },

  toggleShuffle: () => {
    const state = get();
    const currentMode = state.shuffleMode !== 'off' ? state.shuffleMode : state.isShuffle ? 'all' : 'off';
    const nextShuffle = currentMode === 'off' ? 'all' : currentMode === 'all' ? 'smart' : 'off';
    get().setShuffleMode(nextShuffle);
  },

  setShuffleMode: (mode: 'off' | 'all' | 'smart') => {
    const state = get();

    // Recover full context tracks if originalQueue/queue was slimmed to <= 1 song (e.g. session sync or cloud cap)
    const recoverContextTracks = (existing: Track[]): Track[] => {
      if (existing.length > 1 || !state.currentContextId) return existing;
      try {
        const dataState = useSpotifyDataStore.getState();
        const rawCtx = state.currentContextId;
        const cleanCtx = rawCtx.replace(/^spotify:(playlist|album):/i, '').split('?')[0].trim();
        const cached = dataState.playlistDetailsCache[rawCtx] || dataState.playlistDetailsCache[cleanCtx];
        const storePl = dataState.playlists.find((p) => {
          const pid = String(p?.id || '').replace(/^spotify:(playlist|album):/i, '').split('?')[0].trim();
          return p?.id === rawCtx || pid === cleanCtx;
        });
        const found = (cached?.tracks?.items?.length || 0) >= (storePl?.tracks?.items?.length || 0) ? cached : storePl;
        const items = found?.tracks?.items;
        if (Array.isArray(items) && items.length > existing.length) {
          return deduplicateTracks(
            items
              .filter((t: any) => t && t.id && !isSmartOrInjectedTrack(t))
              .filter((t: any) => (!isNotInterested(t) && !isTrackDisliked(t)) || (state.currentTrack && matchTrackId(t.id, state.currentTrack.id)))
          ).map(hydrateTrackCoverSync);
        }
      } catch {}
      return existing;
    };

    // Mutual exclusivity: Activating shuffle automatically deactivates DJ mode
    if (mode !== 'off' && typeof window !== 'undefined') {
      window.localStorage.setItem('spotifree_dj_mode', 'false');
      window.localStorage.setItem('spotifree_dj_mode_desktop', 'false');
      window.dispatchEvent(new CustomEvent('spotifree_dj_mode_changed', { detail: { enabled: false } }));
      try {
        (window as any).__audioEngine?.resetTransitionState?.();
        const dj = (window as any).__useAIDJStore?.getState?.();
        if (dj?.isDJModeActive) {
          dj.stopDJSession?.();
        }
      } catch {}
    }

    if (mode === 'off') {
      const source = state.originalQueue.length > 0 ? state.originalQueue : state.queue;
      const cleanQueue = recoverContextTracks(deduplicateTracks(source.filter((t: any) => !isSmartOrInjectedTrack(t))));
      set({
        shuffleMode: 'off',
        isShuffle: false,
        shuffleVersion: state.shuffleVersion + 1,
        playedInShuffle: [],
        preselectedNextTrackId: null,
        queue: cleanQueue,
        originalQueue: cleanQueue,
      });
      return;
    }

    if (mode === 'all') {
      const source = state.originalQueue.length > 0 ? state.originalQueue : state.queue;
      const baseTracks = recoverContextTracks(deduplicateTracks(source.filter((t: any) => !isSmartOrInjectedTrack(t))));
      const curr = state.currentTrack;
      // Order from Settings › Ajustes avanzados (balanced by artist, recent songs at the end)
      const others = shuffleTracks(baseTracks.filter((t) => !curr || !matchTrackId(t.id, curr.id)), lastPlayedAt);
      const shuffledQueue = curr ? [curr, ...others] : others;
      set({
        shuffleMode: 'all',
        isShuffle: true,
        shuffleVersion: state.shuffleVersion + 1,
        playedInShuffle: curr ? [curr.id] : [],
        preselectedNextTrackId: others[0]?.id || null,
        queue: shuffledQueue,
        originalQueue: state.originalQueue.length > 1 ? state.originalQueue : baseTracks,
      });
      return;
    }

    if (mode === 'smart') {
      const source = state.originalQueue.length > 0 ? state.originalQueue : state.queue;
      const baseTracks = recoverContextTracks(deduplicateTracks(source.filter((t: any) => !isSmartOrInjectedTrack(t))));
      const curr = state.currentTrack;
      const others = shuffleTracks(baseTracks.filter((t) => !curr || !matchTrackId(t.id, curr.id)), lastPlayedAt);
      const shuffledQueue = curr ? [curr, ...others] : others;
      set({
        shuffleMode: 'smart',
        isShuffle: true,
        shuffleVersion: state.shuffleVersion + 1,
        playedInShuffle: curr ? [curr.id] : [],
        preselectedNextTrackId: others[0]?.id || null,
        queue: shuffledQueue,
        originalQueue: state.originalQueue.length > 1 ? state.originalQueue : baseTracks,
      });
      get().populateSmartShuffleRecommendations(shuffledQueue);
      return;
    }
  },

  toggleRepeat: () => {
    set((state) => {
      const nextMode = state.repeatMode === 'off' ? 'all' : state.repeatMode === 'all' ? 'one' : 'off';
      return { repeatMode: nextMode };
    });
  },

  toggleLike: (trackId: string, trackObj?: Track) => {
    set((state) => {
      const cleanId = (trackId || '').replace(/^spotify:track:/i, '').split('?')[0].trim();
      const exists =
        state.likedTrackIds.includes(trackId) ||
        state.likedTrackIds.includes(cleanId) ||
        state.likedTrackIds.includes(`spotify:track:${cleanId}`);

      const updated = exists
        ? state.likedTrackIds.filter(
            (id) => id !== trackId && id !== cleanId && id !== `spotify:track:${cleanId}`
          )
        : [...new Set([...state.likedTrackIds, trackId, cleanId])];

      if (typeof window !== 'undefined') {
        try {
          window.localStorage.setItem('spotifree_liked_tracks', JSON.stringify(updated));

          const activeUserId = getActiveUserId();
          let updatedLikedTracks: Track[];
          if (exists) {
            updatedLikedTracks = removeCustomLikedSong(trackId, activeUserId, trackObj);
          } else if (trackObj) {
            updatedLikedTracks = saveCustomLikedSong(trackObj, activeUserId);
            if(window.localStorage.getItem('spotifree_smart_downloads_'+activeUserId)==='true'){
              void import('../utils/smartDownload').then(m=>m.scheduleFavorite(trackObj,activeUserId)).catch(()=>{});
            }
          } else {
            updatedLikedTracks = getCustomLikedSongs(activeUserId);
          }

          // Update liked-songs in SpotifyDataStore and persist everywhere
          import('./useSpotifyDataStore').then(({ useSpotifyDataStore }) => {
            const ds = useSpotifyDataStore.getState();
            const isLikedTarget = (pid: string, pname?: string) =>
              pid === 'liked-songs' ||
              pid === 'user-liked-songs' ||
              pid === 'tracks' ||
              pid.includes('collection:tracks') ||
              /^(canciones que te gustan|canciones que me gustan|tus me gusta|liked songs|liked tracks)$/i.test((pname || '').trim());

            const updatedPlaylists = ds.playlists.map((p) => {
              if (isLikedTarget(p.id, p.name)) {
                return {
                  ...p,
                  tracks: { total: updatedLikedTracks.length, items: updatedLikedTracks },
                };
              }
              return p;
            });
            useSpotifyDataStore.setState({ playlists: updatedPlaylists });
            // Sync with cloud
            import('../services/spotifreeAuth').then(({ syncSpotifreeAccount }) => {
              syncSpotifreeAccount({ playlists: updatedPlaylists, likedTracks: updated }).catch(() => {});
            }).catch(() => {});
          }).catch(() => {});

          // Dispatch event so any currently open playlist view reactively adds/removes the song
          window.dispatchEvent(
            new CustomEvent('spotifree_liked_songs_updated', {
              detail: { trackId, liked: !exists, tracks: updatedLikedTracks },
            })
          );
        } catch (e) {
          console.error('Error toggling like:', e);
        }
      }

      return { likedTrackIds: updated };
    });
  },
}));

export const usePlayerStore =
  typeof window !== 'undefined' && (window as any).__usePlayerStore
    ? ((window as any).__usePlayerStore as typeof store)
    : store;

export function registerMediaSessionHandlers() {
  if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
  try {
    const getEngine = () => typeof window !== 'undefined' ? (window as any).__audioEngine : null;

    navigator.mediaSession.setActionHandler('play', () => {
      usePlayerStore.setState({ isPlaying: true });
      updateDocumentTitle(usePlayerStore.getState().currentTrack, true);
      const engine = getEngine();
      if (engine && typeof engine.resume === 'function') {
        engine.resume();
      }
      try { navigator.mediaSession.playbackState = 'playing'; } catch {}
    });

    navigator.mediaSession.setActionHandler('pause', () => {
      usePlayerStore.setState({ isPlaying: false });
      updateDocumentTitle(usePlayerStore.getState().currentTrack, false);
      const engine = getEngine();
      if (engine && typeof engine.pause === 'function') {
        engine.pause();
      }
      try { navigator.mediaSession.playbackState = 'paused'; } catch {}
      // Re-affirm handlers when paused so previous and next STAY active and visible!
      registerMediaSessionHandlers();
    });

    navigator.mediaSession.setActionHandler('previoustrack', () => {
      try {
        usePlayerStore.getState().previousTrack();
        const engine = getEngine();
        if (engine) {
          engine.unlockAudio?.();
          if (typeof engine.resume === 'function') engine.resume();
        }
        try { navigator.mediaSession.playbackState = 'playing'; } catch {}
      } catch (err) {
        console.warn('[MediaSession] previoustrack error:', err);
      }
    });

    navigator.mediaSession.setActionHandler('nexttrack', () => {
      try {
        usePlayerStore.getState().nextTrack();
        const engine = getEngine();
        if (engine) {
          engine.unlockAudio?.();
          if (typeof engine.resume === 'function') engine.resume();
        }
        try { navigator.mediaSession.playbackState = 'playing'; } catch {}
      } catch (err) {
        console.warn('[MediaSession] nexttrack error:', err);
      }
    });

    navigator.mediaSession.setActionHandler('seekto', (details) => {
      if (details.seekTime != null) {
        usePlayerStore.getState().setProgress(details.seekTime * 1000);
        const engine = getEngine();
        if (engine && typeof engine.seek === 'function') engine.seek(details.seekTime);
      }
    });

    // Register seekbackward (la flecha curva hacia atrás ↺ 10) and seekforward (↻ 10)
    navigator.mediaSession.setActionHandler('seekbackward', (details) => {
      const skip = details.seekOffset || 10;
      const currentSec = usePlayerStore.getState().progressMs / 1000;
      const targetSec = Math.max(0, currentSec - skip);
      usePlayerStore.getState().setProgress(targetSec * 1000);
      const engine = getEngine();
      if (engine && typeof engine.seek === 'function') engine.seek(targetSec);
    });

    navigator.mediaSession.setActionHandler('seekforward', (details) => {
      const skip = details.seekOffset || 10;
      const currentSec = usePlayerStore.getState().progressMs / 1000;
      const durSec = usePlayerStore.getState().durationMs / 1000;
      const targetSec = Math.min(durSec > 0 ? durSec : currentSec + skip, currentSec + skip);
      usePlayerStore.getState().setProgress(targetSec * 1000);
      const engine = getEngine();
      if (engine && typeof engine.seek === 'function') engine.seek(targetSec);
    });

    // Register shuffle action (W3C standard is 'toggleshuffle', also provide fallback)
    try {
      (navigator.mediaSession as any).setActionHandler('toggleshuffle', () => {
        usePlayerStore.getState().toggleShuffle();
      });
    } catch {}
    try {
      (navigator.mediaSession as any).setActionHandler('shuffle', () => {
        usePlayerStore.getState().toggleShuffle();
      });
    } catch {}

    navigator.mediaSession.setActionHandler('stop', () => {
      usePlayerStore.setState({ isPlaying: false });
      updateDocumentTitle(null, false);
      const engine = getEngine();
      if (engine && typeof engine.pause === 'function') engine.pause();
      try { navigator.mediaSession.playbackState = 'paused'; } catch {}
    });
  } catch {}
}

if (typeof window !== 'undefined') {
  (window as any).__usePlayerStore = usePlayerStore;
  registerMediaSessionHandlers();
}
