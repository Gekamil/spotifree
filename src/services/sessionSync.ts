import { useSpotifyDataStore, buildDynamicShelves, deduplicateUserPlaylists } from '../store/useSpotifyDataStore';
import { normalizeHomeShelvesTitles } from '../utils/dynamicShelfTitle';
import { usePlayerStore } from '../store/usePlayerStore';
import type { Playlist, UserProfile, Track, SpotifyImage } from '../types/spotify';

export interface SessionSyncUser {
  id: string;
  display_name: string;
  images?: Array<{ url: string; height?: number | null; width?: number | null }>;
  avatarLetter?: string;
  avatarColor?: string;
}

export interface SessionSyncPlayback {
  isPlaying: boolean;
  item: Track | null;
}

export interface SessionSyncResponse {
  connected: boolean;
  error?: string;
  user?: SessionSyncUser | null;
  accessToken?: string | null;
  playlists?: Playlist[];
  quickAccess?: Array<{ id: string; name: string; image: string; color?: string }>;
  shelves?: any[];
  recentlyPlayed?: any[];
  featuredMessage?: string | null;
  playback?: SessionSyncPlayback;
  queue?: any[];
}

/**
 * Calls Vite dev server middleware /api/session-sync to fetch live Spotify
 * session data from Chrome running with remote debugging on port 9222.
 */
export async function fetchChromeSession(): Promise<SessionSyncResponse | null> {
  try {
    const res = await fetch('/api/session-sync', {
      method: 'GET',
      headers: {
        Accept: 'application/json',
      },
    });

    if (!res.ok) {
      console.warn(`[sessionSync] /api/session-sync responded with HTTP ${res.status}`);
      return null;
    }

    const data: SessionSyncResponse = await res.json();
    return data;
  } catch (err) {
    console.warn('[sessionSync] Failed to reach /api/session-sync:', err);
    return null;
  }
}

/**
 * Synchronizes active Chrome session into frontend localStorage and Zustand stores.
 * Returns true if session was successfully synced.
 */
export async function syncChromeSession(): Promise<boolean> {
  if (typeof window !== 'undefined') {
    window.localStorage.removeItem('spotify_logged_out');
  }
  const session = await fetchChromeSession();
  if (!session || !session.connected || !session.user) {
    return false;
  }

  // 1. Persist session token if provided
  if (session.accessToken) {
    window.localStorage.setItem('spotify_access_token', session.accessToken);
    // 30 days expiration for session tokens
    const expiresAt = Date.now() + 30 * 24 * 60 * 60 * 1000;
    window.localStorage.setItem('spotify_expires_at', expiresAt.toString());
  }

  window.localStorage.setItem('spotify_session_synced', 'true');

  // 2. Map images safely to SpotifyImage[]
  const mappedImages: SpotifyImage[] = (session.user.images || []).map((img) => ({
    url: img.url,
    ...(img.height != null ? { height: img.height } : {}),
    ...(img.width != null ? { width: img.width } : {}),
  }));

  // 3. Synchronize user profile and playlists into useSpotifyDataStore
  const userProfile: UserProfile = {
    id: session.user.id || 'user',
    display_name: session.user.display_name || 'Usuario',
    images: mappedImages,
    email: (session.user as any).email || '',
    followers: { total: 0 },
  };

  const livePlaylists =
    session.playlists && session.playlists.length > 0
      ? session.playlists
      : [];
  const msg =
    session.featuredMessage ||
    (new Date().getDay() === 5 ? '¡Hoy es viernes de novedades!' : 'Novedades populares');
  const rawShelves = (session.shelves && session.shelves.length > 0)
    ? session.shelves
    : buildDynamicShelves(
        userProfile,
        livePlaylists,
        msg,
        (session as any).featuredPlaylists || [],
        (session as any).topTracks || [],
        (session as any).topArtists || [],
        session.recentlyPlayed || []
      );
  const shelves = normalizeHomeShelvesTitles(rawShelves);

  const quickAccess = (session.quickAccess && session.quickAccess.length > 0)
    ? session.quickAccess.map((q: any) => ({
        id: q.id,
        name: q.name,
        image: q.image,
        color: q.color || '#303030',
      }))
    : [
        { id: '37i9dQZF1DWZdsS73T1ogG', name: 'el nuevo urbano', image: 'https://i.scdn.co/image/ab67706f00000002acc0778b688c66b07afc5426', color: '#704838' },
        { id: '37i9dQZF1DXcBWIGoYBM5M', name: 'Éxitos España', image: 'https://i.scdn.co/image/ab67706f00000002e8ccdd567fff6a597b87586b', color: '#1a4b4c' },
        { id: '37i9dQZF1DX10zKzsJ2jva', name: 'Viva Latino', image: 'https://i.scdn.co/image/ab67706f00000002964880811c74069be12f02b5', color: '#bd2427' },
        { id: '37i9dQZF1DX2EiUAL7Wdfc', name: 'míticas', image: 'https://i.scdn.co/image/ab67706f000000022072b736ac89da8c376e3fe6', color: '#8b3a1a' },
      ];

  // Keep the user's own lists (created/imported here) next to the synced ones
  let ownLists: Playlist[] = [];
  try {
    const raw = window.localStorage.getItem('user_imported_playlists');
    if (raw) ownLists = JSON.parse(raw);
  } catch {}

  useSpotifyDataStore.setState((state) => ({
    isAuthenticated: true,
    user: userProfile,
    playlists:
      session.playlists && session.playlists.length > 0
        ? deduplicateUserPlaylists([...session.playlists, ...ownLists])
        : state.playlists,
    quickAccessCards: quickAccess,
    featuredMessage: msg,
    dynamicShelves: shelves,
    isLoading: false,
  }));

  // 4. Synchronize playback only if Spotifree player is not currently active
  const localPlayer = usePlayerStore.getState();
  if (session.playback?.item && !localPlayer.isPlaying && !localPlayer.currentTrack) {
    const syncQueue = localPlayer.queue.length > 0 ? localPlayer.queue : [session.playback.item];
    const syncOrig = localPlayer.originalQueue.length > 0 ? localPlayer.originalQueue : syncQueue;
    usePlayerStore.setState({
      currentTrack: session.playback.item,
      isPlaying: session.playback.isPlaying,
      queue: syncQueue,
      originalQueue: syncOrig,
    });
  }

  return true;
}

let syncPollingTimer: number | null = null;

/**
 * Starts continuous background synchronization with Spotify Chrome session.
 */
export function startLiveSessionPolling(intervalMs = 15000): void {
  if (syncPollingTimer !== null) return;
  syncPollingTimer = window.setInterval(async () => {
    if (typeof window !== 'undefined' && window.localStorage.getItem('spotify_logged_out') === 'true') {
      return;
    }
    try {
      await syncChromeSession();
    } catch (e) {
      // Silent error handling for background polling
    }
  }, intervalMs);
}

/**
 * Stops continuous background synchronization.
 */
export function stopLiveSessionPolling(): void {
  if (syncPollingTimer !== null) {
    clearInterval(syncPollingTimer);
    syncPollingTimer = null;
  }
}
