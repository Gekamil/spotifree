import { API_BASE } from '../config';
import type { Playlist, Track } from '../types/spotify';
import {
  isFirebaseConfigured,
  registerWithFirebase,
  loginWithFirebase,
  loginWithGoogleFirebase,
  logoutFirebase,
  saveUserDataToFirestore,
  lastCloudSaveError,
  getUserDataFromFirestore,
  subscribeToUserDataFirestore,
  onFirebaseAuthStateChanged,
  type FirestoreSnapshotMeta,
} from './firebase';
import {
  useSpotifyDataStore,
  slimPlaylistForStorage,
  deduplicateUserPlaylists,
  buildDynamicShelves,
  getGuestPlaylists,
  DEFAULT_SESSION_USER,
  DEFAULT_PUBLIC_SHELVES,
} from '../store/useSpotifyDataStore';
import { useUIStore } from '../store/useUIStore';
import { usePlayerStore } from '../store/usePlayerStore';
import { useStatsStore } from '../store/useStatsStore';
import { useLabsStore, applyRemoteTasteRatingData, exportTasteRatingData } from './labsService';
import { useAIDJStore } from './aiDJService';
import { audioEngine } from './audioEngine';
import { getRemovedTrackIdsForPlaylist, getSharedPlaylistById, getActiveUserId, setActiveUserId, clearActiveUserId, filterRemovedTracksFromList, exportRemovedTracksMap, applyRemoteRemovedTracksMap } from '../utils/userStorage';
import { deduplicateTracks } from '../utils/trackDeduplication';
import { applyRemoteSettings } from './settingsSync';
import { applyRemotePlayback, resetPlaybackSyncCoordinator } from './playbackSync';
import { clearNativePlaybackBackup } from './nativeMedia';
import { resetSpotifreeMixes, refreshSpotifreeMixes } from './spotifreeMixes';
import { resetNotInterestedCache, applyRemoteNotInterestedData, exportNotInterestedData } from '../utils/notInterested';
import { notifyRecentSearchesUpdated, getRecentSearches } from '../utils/recentSearches';
import { showGlobalToast } from '../utils/globalToast';
import { create } from 'zustand';
import { mergeCloudTrash, usePlaylistTrash } from './playlistTrash';

/** Notices about saving to the account: once per session / at most once a minute */
let warnedNoAccount = false;
let lastSaveWarning = 0;
let lastRemoteNotice = 0;
let firestoreWriteQueue: Promise<boolean> = Promise.resolve(true);

function enqueueFirestoreWrite(task: () => Promise<boolean>): Promise<boolean> {
  const next = firestoreWriteQueue.catch(() => false).then(task);
  firestoreWriteQueue = next.catch(() => false);
  return next;
}

function cleanPid(id?: string): string {
  return String(id || '').replace(/^spotify:(playlist|album):/i, '').split('?')[0].trim();
}

function getLocalTrashedAt(id: string): number {
  try {
    const clean = cleanPid(id);
    const entries = usePlaylistTrash.getState().entries || [];
    const hit = entries.find((e) => e && (e.id === id || cleanPid(e.id) === clean));
    return hit?.deletedAt || 0;
  } catch {
    return 0;
  }
}

function getLibrarySyncSignature(
  playlists: Playlist[] | undefined,
  likedTracks: string[] | undefined,
  deletedIds: string[] | undefined
): string {
  const pls = Array.isArray(playlists)
    ? playlists
        .filter((p) => p && p.id)
        .map((p) => {
          const items = Array.isArray(p.tracks?.items) ? p.tracks.items : [];
          const firstId = items[0]?.id || '';
          const lastId = items[items.length - 1]?.id || '';
          const total = p.tracks?.total ?? items.length;
          const img = p.images?.[0]?.url || '';
          return `${cleanPid(p.id)}:${p.name || ''}:${total}:${items.length}:${firstId}:${lastId}:${img.slice(-24)}`;
        })
        .sort()
        .join('|')
    : '';
  const likes = Array.isArray(likedTracks) ? [...likedTracks].map((x) => cleanPid(x)).sort().join(',') : '';
  const dels = Array.isArray(deletedIds) ? [...deletedIds].map((x) => cleanPid(x)).sort().join(',') : '';
  return `${pls}##${likes}##${dels}`;
}

/**
 * Computes whether a cloud snapshot brings playlist/like/deletion differences that local does not yet have.
 */
function hasRemoteLibraryChanges(
  cloudPlaylists: Playlist[],
  localPlaylists: Playlist[],
  cloudLikes: string[],
  localLikes: string[],
  deletedSet: Set<string>
): boolean {
  const localByClean = new Map<string, Playlist>();
  for (const lp of localPlaylists) {
    if (!lp?.id) continue;
    localByClean.set(lp.id, lp);
    const c = cleanPid(lp.id);
    if (c) localByClean.set(c, lp);
  }

  for (const cp of cloudPlaylists) {
    if (!cp?.id) continue;
    const c = cleanPid(cp.id);
    if (deletedSet.has(cp.id) || (c && deletedSet.has(c))) continue;
    const localMatch = localByClean.get(cp.id) || (c ? localByClean.get(c) : undefined);
    if (!localMatch) return true;

    const cloudItems = cp.tracks?.items || [];
    const localItems = localMatch.tracks?.items || [];
    const cloudTotal = cp.tracks?.total ?? cloudItems.length;
    const localTotal = localMatch.tracks?.total ?? localItems.length;

    if (cloudItems.length > localItems.length) return true;
    if (cloudItems.length > 0 && cloudItems.length < localItems.length) return true;
    if (cloudTotal === 0 && cloudItems.length === 0 && localItems.length > 0) return true;
    if (cloudTotal > localTotal) return true;
    if ((cp.name || '') !== (localMatch.name || '')) return true;
    if ((cp.description || '') !== (localMatch.description || '')) return true;
    if ((cp.images?.[0]?.url || '') !== (localMatch.images?.[0]?.url || '')) return true;
    if (cloudItems.length > 0 && cloudItems.length === localItems.length) {
      if (cloudItems[0]?.id !== localItems[0]?.id || cloudItems[cloudItems.length - 1]?.id !== localItems[localItems.length - 1]?.id) {
        return true;
      }
    }
  }

  const localLikeSet = new Set(localLikes.map((id) => cleanPid(id)));
  for (const id of cloudLikes) {
    if (id && !localLikeSet.has(cleanPid(id))) return true;
  }

  return false;
}

/** State of the account's sync, shown in Settings (and used for the "updated from another device" notice) */
export type CloudSyncState = 'idle' | 'saving' | 'saved' | 'error' | 'offline' | 'local';
export const useCloudSync = create<{ state: CloudSyncState; savedAt: number; receivedAt: number; error: string }>(() => ({
  state: 'idle',
  savedAt: 0,
  receivedAt: 0,
  error: '',
}));

export interface SpotifreeAccount {
  uid?: string;
  email: string;
  displayName: string;
  avatarUrl: string | null;
  bannerUrl: string | null;
  spotifyCookie?: string;
  playlists: Playlist[];
  deletedPlaylistIds?: string[];
  likedTracks: string[];
  history?: Track[];
  stats?: any;
  customTransitions?: Record<string, any>;
  /** App settings that follow the account (see settingsSync.ts) */
  settings?: { values: Record<string, string | null>; updatedAt: number };
  theme?: 'standard' | 'oled' | 'platinum';
  createdAt?: number;
  updatedAt?: number;
}

const STORAGE_KEY = 'spotifree_current_cloud_account';
const LOCAL_ACCOUNTS_KEY = 'spotifree_local_accounts_db';

function getLocalAccountsDb(): Record<string, any> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(LOCAL_ACCOUNTS_KEY);
    if (raw) return JSON.parse(raw);
  } catch {}
  return {};
}

function saveLocalAccountsDb(db: Record<string, any>): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(LOCAL_ACCOUNTS_KEY, JSON.stringify(db));
  } catch {}
}

export function getSavedSpotifreeAccount(): SpotifreeAccount | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw) return JSON.parse(raw);
  } catch {}
  return null;
}

export function isGuestSession(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem('spotifree_is_guest') === 'true';
  } catch {
    return false;
  }
}

export function loginAsGuest(): void {
  if (typeof window !== 'undefined') {
    window.localStorage.removeItem('spotify_logged_out');
    window.localStorage.setItem('spotifree_active_user_id', 'guest');
    window.localStorage.setItem('spotifree_is_guest', 'true');
  }

  const guestPlaylists = getGuestPlaylists();

  useSpotifyDataStore.setState({
    isAuthenticated: true,
    isGuest: true,
    user: DEFAULT_SESSION_USER,
    playlists: guestPlaylists,
    dynamicShelves: DEFAULT_PUBLIC_SHELVES,
    quickAccessCards: [],
    isLoading: false,
  });

  if (typeof window !== 'undefined') {
    try {
      const rawLikes = window.localStorage.getItem('spotifree_liked_tracks');
      const likedIds = rawLikes ? JSON.parse(rawLikes) : [];
      usePlayerStore.setState({ likedTrackIds: likedIds });
    } catch {}
  }

  useUIStore.getState().closeLoginModal();
  showGlobalToast('Has entrado como Invitado. Tus cambios se guardarán solo en este dispositivo.');
}

function safeSetLocalStorage(key: string, value: string, fallbackValue?: () => string): boolean {
  if (typeof window === 'undefined') return false;
  try {
    window.localStorage.setItem(key, value);
    return true;
  } catch {
    try {
      window.localStorage.removeItem('spotifree_playlist_cache_active');
      window.localStorage.setItem(key, value);
      return true;
    } catch {
      if (fallbackValue) {
        try {
          window.localStorage.setItem(key, fallbackValue());
          return true;
        } catch {}
      }
      return false;
    }
  }
}

function syncSavedLibraryIdsFromPlaylists(playlists: Playlist[], deletedSet: Set<string>): void {
  if (typeof window === 'undefined' || !Array.isArray(playlists)) return;
  try {
    const cleanPid = (id: string) => (id || '').replace(/^spotify:(playlist|album):/i, '').split('?')[0].trim();
    const isDeleted = (id: string) => {
      if (!id) return false;
      const c = cleanPid(id);
      return deletedSet.has(id) || deletedSet.has(c) || deletedSet.has(`spotify:playlist:${c}`);
    };
    const raw = window.localStorage.getItem('spotifree_saved_library_playlists');
    const existing: string[] = raw ? JSON.parse(raw) : [];
    const nextSet = new Set<string>(existing.filter((id) => id && !isDeleted(id)));
    for (const p of playlists) {
      if (!p?.id || isDeleted(p.id)) continue;
      if (p.id === 'liked-songs' || p.id === 'user-liked-songs' || p.id === 'spotify-dj' || p.id.includes('collection:tracks')) {
        continue;
      }
      nextSet.add(p.id);
      const c = cleanPid(p.id);
      if (c) nextSet.add(c);
    }
    window.localStorage.setItem('spotifree_saved_library_playlists', JSON.stringify(Array.from(nextSet)));
  } catch {}
}

/**
 * Merges two playlist collections (e.g. cloud snapshot and local device playlists),
 * ensuring newly created playlists on mobile/desktop are never erased by cross-device sync
 * unless explicitly present in deletedSet.
 */
export function mergeAccountPlaylists(
  primary: Playlist[],
  secondary: Playlist[],
  deletedSet?: Set<string>
): Playlist[] {
  const map = new Map<string, Playlist>();
  const cleanPid = (id: string) => (id || '').replace(/^spotify:(playlist|album):/i, '').split('?')[0].trim();
  const isDeleted = (id: string) => {
    if (!id || !deletedSet) return false;
    const c = cleanPid(id);
    return deletedSet.has(id) || deletedSet.has(c) || deletedSet.has(`spotify:playlist:${c}`);
  };

  const processList = (list: Playlist[]) => {
    if (!Array.isArray(list)) return;
    for (const rawP of list) {
      if (!rawP?.id || isDeleted(rawP.id)) continue;
      const filteredItems = Array.isArray(rawP.tracks?.items)
        ? filterRemovedTracksFromList(rawP.id, rawP.tracks.items)
        : undefined;
      const p: Playlist = filteredItems !== undefined
        ? { ...rawP, tracks: { ...rawP.tracks, total: filteredItems.length, items: filteredItems } }
        : rawP;
      const c = cleanPid(p.id);
      const existing = map.get(p.id) || (c ? map.get(c) : undefined);
      if (!existing) {
        map.set(p.id, p);
        if (c) map.set(c, p);
      } else {
        const existingCount = existing.tracks?.items?.length || 0;
        const incomingCount = p.tracks?.items?.length || 0;
        // Only fill a stub from secondary; never let stale secondary tracks overwrite primary's removals/edits
        if (existingCount === 0 && incomingCount > 0) {
          map.set(p.id, p);
          if (c) map.set(c, p);
        }
      }
    }
  };

  processList(primary);
  processList(secondary);

  return Array.from(new Set(map.values()));
}

const isPreservedListForStorage = (p: any): boolean =>
  Boolean(p?.is_custom || /^(custom-|pl-custom-|imported-|local-)/.test(String(p?.id || '')) || p?.id === 'liked-songs');

export function saveCurrentSpotifreeAccount(account: SpotifreeAccount | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (account) {
      const slimPlaylists = Array.isArray(account.playlists)
        ? account.playlists.map(slimPlaylistForStorage)
        : account.playlists;
      const slimAccount: SpotifreeAccount = {
        ...account,
        playlists: slimPlaylists,
      };
      safeSetLocalStorage(STORAGE_KEY, JSON.stringify(slimAccount), () => {
        const ultraSlim = Array.isArray(slimPlaylists)
          ? slimPlaylists.map((p: any) =>
              isPreservedListForStorage(p)
                ? { ...p, tracks: { total: p.tracks?.total || 0, items: (p.tracks?.items || []).slice(0, 120) } }
                : { ...p, tracks: { total: p.tracks?.total || 0, items: [] } }
            )
          : slimPlaylists;
        return JSON.stringify({ ...slimAccount, playlists: ultraSlim });
      });
    } else {
      window.localStorage.removeItem(STORAGE_KEY);
    }
  } catch {}
}

function cleanCookieStr(raw?: string | null): string {
  return String(raw || '').replace(/^sp_dc=/i, '').trim();
}

function getActiveSpotifySessionPlaylists(
  expectedCookie?: string,
  deletedSet?: Set<string>
): Playlist[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem('spotify_extracted_session');
    if (!raw) return [];
    const session = JSON.parse(raw);
    const list: Playlist[] = Array.isArray(session?.playlists) ? session.playlists : [];
    if (list.length === 0) return [];
    const storedCookie = cleanCookieStr(
      session?._cookie || window.localStorage.getItem('user_spotify_cookie')
    );
    const targetCookie = cleanCookieStr(expectedCookie);
    if (targetCookie && targetCookie !== storedCookie) {
      return [];
    }
    return list.filter((p) => {
      if (!p?.id) return false;
      const c = cleanPid(p.id);
      return !deletedSet?.has(p.id) && (!c || !deletedSet?.has(c));
    });
  } catch {
    return [];
  }
}

function getLocalDataToMerge(targetUid?: string) {
  let cookie = '';
  let playlists: any[] = [];
  let likedTracks: string[] = [];
  let avatarUrl: string | null = null;
  let bannerUrl: string | null = null;

  if (typeof window !== 'undefined') {
    try {
      const activeUser = window.localStorage.getItem('spotifree_active_user_id');
      const extractedRaw = window.localStorage.getItem('spotify_extracted_session');
      let extractedUserId = '';
      try {
        extractedUserId = extractedRaw ? String(JSON.parse(extractedRaw)?.user?.id || '') : '';
      } catch {}
      // If local data belongs to a completely different Spotifree user (not guest, not current Spotify user, not targetUid), DO NOT leak it!
      if (
        activeUser &&
        activeUser !== 'guest' &&
        targetUid &&
        activeUser !== targetUid &&
        (!extractedUserId || activeUser !== extractedUserId)
      ) {
        return { cookie: '', playlists: [], likedTracks: [], avatarUrl: null, bannerUrl: null };
      }

      cookie = window.localStorage.getItem('user_spotify_cookie') || '';
      const rawPl = window.localStorage.getItem('user_imported_playlists');
      const imported = rawPl ? JSON.parse(rawPl) : [];
      const sessionLists = getActiveSpotifySessionPlaylists(cookie);
      const storePlaylists = useSpotifyDataStore.getState().playlists || [];
      playlists = deduplicateUserPlaylists([
        ...(Array.isArray(imported) ? imported : []),
        ...sessionLists,
        ...storePlaylists,
      ]);

      const rawLikes = window.localStorage.getItem('spotifree_liked_tracks');
      if (rawLikes) likedTracks = JSON.parse(rawLikes);
      const rawProf = window.localStorage.getItem('spotifree_custom_profile');
      if (rawProf) {
        const parsed = JSON.parse(rawProf);
        if (parsed.avatarUrl) avatarUrl = parsed.avatarUrl;
        if (parsed.bannerUrl) bannerUrl = parsed.bannerUrl;
      }
    } catch {}
  }

  return { cookie, playlists, likedTracks, avatarUrl, bannerUrl };
}

/**
 * Registers a real, cloud-verified user account with Firebase Authentication
 * and creates a permanent profile document in Cloud Firestore.
 */
export async function registerSpotifreeAccount(
  email: string,
  password: string,
  displayName?: string
): Promise<{ success: boolean; account?: SpotifreeAccount; error?: string }> {
  const local = getLocalDataToMerge();
  const cleanEmail = email.trim().toLowerCase();
  const cleanName = displayName?.trim() || cleanEmail.split('@')[0] || 'Usuario';

  // 1. Firebase Authentication (Real Cloud Database & Auth)
  if (isFirebaseConfigured()) {
    const fbRes = await registerWithFirebase(cleanEmail, password, cleanName);
    if (!fbRes.success || !fbRes.user) {
      return { success: false, error: fbRes.error || 'Error al registrar en Firebase.' };
    }

    const newAcc: SpotifreeAccount = {
      uid: fbRes.user.uid,
      email: cleanEmail,
      displayName: cleanName,
      avatarUrl: local.avatarUrl || fbRes.user.photoURL || null,
      bannerUrl: local.bannerUrl || null,
      spotifyCookie: local.cookie,
      playlists: local.playlists,
      likedTracks: local.likedTracks,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };

    // Save to Cloud Firestore
    await saveUserDataToFirestore(fbRes.user.uid, newAcc);

    // Save locally
    saveCurrentSpotifreeAccount(newAcc);
    const db = getLocalAccountsDb();
    db[cleanEmail] = { ...newAcc, password };
    saveLocalAccountsDb(db);

    // Sync stores
    applyAccountToAppStores(newAcc);
    if (typeof window !== 'undefined') {
      window.localStorage.removeItem('spotifree_is_guest');
    }
    showGlobalToast('Cuenta creada con éxito. Tus listas y canciones se han sincronizado.');

    return { success: true, account: newAcc };
  }

  // 2. Server API Fallback if Firebase not reachable
  try {
    const res = await fetch(`${API_BASE}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: cleanEmail,
        password,
        displayName: cleanName,
        spotifyCookie: local.cookie,
        playlists: local.playlists,
        likedTracks: local.likedTracks,
      }),
    });

    if (res.ok) {
      const data = await res.json();
      if (data.success && data.account) {
        saveCurrentSpotifreeAccount(data.account);
        applyAccountToAppStores(data.account);
        return { success: true, account: data.account };
      }
      if (data.error) {
        return { success: false, error: data.error };
      }
    }
  } catch {}

  // 3. Fallback
  return { success: false, error: 'No se pudo conectar con el servidor de autenticación.' };
}

/**
 * Logs in with email/password via Firebase Authentication
 * and retrieves real-time cloud data from Cloud Firestore.
 */
export async function loginSpotifreeAccount(
  email: string,
  password: string
): Promise<{ success: boolean; account?: SpotifreeAccount; error?: string }> {
  const cleanEmail = email.trim().toLowerCase();

  // 1. Firebase Authentication
  if (isFirebaseConfigured()) {
    const fbRes = await loginWithFirebase(cleanEmail, password);
    if (!fbRes.success || !fbRes.user) {
      return { success: false, error: fbRes.error || 'Credenciales incorrectas.' };
    }

    const uid = fbRes.user.uid;
    const local = getLocalDataToMerge(uid);
    const cloudData = await getUserDataFromFirestore(uid);

    // If cloud data exists, it is authoritative! Only use local data as fallback if cloud has no record
    const hasCloudPlaylists = Array.isArray(cloudData?.playlists);
    const hasCloudLikes = Array.isArray(cloudData?.likedTracks);

    const mergedAcc: SpotifreeAccount = {
      uid,
      email: cleanEmail,
      displayName: cloudData?.displayName || fbRes.user.displayName || cleanEmail.split('@')[0] || 'Usuario',
      avatarUrl: cloudData?.avatarUrl || cloudData?.photoURL || fbRes.user.photoURL || local.avatarUrl || null,
      bannerUrl: cloudData?.bannerUrl || local.bannerUrl || null,
      spotifyCookie: cloudData?.spotifyCookie || local.cookie || undefined,
      playlists: hasCloudPlaylists ? (cloudData!.playlists || []) : local.playlists,
      deletedPlaylistIds: cloudData?.deletedPlaylistIds || [],
      likedTracks: hasCloudLikes ? (cloudData!.likedTracks || []) : local.likedTracks,
      stats: (cloudData as any)?.stats,
      updatedAt: Date.now(),
    };

    // Save locally
    saveCurrentSpotifreeAccount(mergedAcc);

    // Sync stores
    applyAccountToAppStores(mergedAcc);
    if (typeof window !== 'undefined') {
      window.localStorage.removeItem('spotifree_is_guest');
    }

    return { success: true, account: mergedAcc };
  }

  // 2. Server API fallback
  try {
    const local = getLocalDataToMerge();
    const res = await fetch(`${API_BASE}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: cleanEmail,
        password,
        spotifyCookie: local.cookie,
        playlists: local.playlists,
        likedTracks: local.likedTracks,
      }),
    });

    if (res.ok) {
      const data = await res.json();
      if (data.success && data.account) {
        saveCurrentSpotifreeAccount(data.account);
        applyAccountToAppStores(data.account);
        return { success: true, account: data.account };
      }
      if (data.error) {
        return { success: false, error: data.error };
      }
    }
  } catch {}

  return { success: false, error: 'Correo o contraseña incorrectos.' };
}

/**
 * 1-Click Google Sign In with Firebase
 */
export async function loginWithGoogleAccount(): Promise<{ success: boolean; account?: SpotifreeAccount; error?: string }> {
  if (!isFirebaseConfigured()) {
    return { success: false, error: 'Firebase no está configurado.' };
  }

  const fbRes = await loginWithGoogleFirebase();
  if (!fbRes.success || !fbRes.user) {
    return { success: false, error: fbRes.error || 'Error con Google Sign In.' };
  }

  const uid = fbRes.user.uid;
  const local = getLocalDataToMerge(uid);
  const cloudData = await getUserDataFromFirestore(uid);

  const acc: SpotifreeAccount = {
    uid,
    email: fbRes.user.email || '',
    displayName: cloudData?.displayName || fbRes.user.displayName || 'Usuario Google',
    avatarUrl: cloudData?.avatarUrl || cloudData?.photoURL || fbRes.user.photoURL || local.avatarUrl || null,
    bannerUrl: cloudData?.bannerUrl || local.bannerUrl || null,
    spotifyCookie: cloudData?.spotifyCookie || local.cookie || undefined,
    playlists: Array.isArray(cloudData?.playlists) && cloudData.playlists.length > 0 ? cloudData.playlists : local.playlists,
    likedTracks: Array.isArray(cloudData?.likedTracks) && cloudData.likedTracks.length > 0 ? cloudData.likedTracks : local.likedTracks,
    stats: (cloudData as any)?.stats,
    updatedAt: Date.now(),
  };

  await saveUserDataToFirestore(uid, acc);
  saveCurrentSpotifreeAccount(acc);
  applyAccountToAppStores(acc);
  if (typeof window !== 'undefined') {
    window.localStorage.removeItem('spotifree_is_guest');
  }

  return { success: true, account: acc };
}

export async function logoutSpotifreeAccount(): Promise<void> {
  saveCurrentSpotifreeAccount(null);

  // 1. Immediately and synchronously stop audio engine to eliminate ghost audio
  try {
    audioEngine.pause();
    audioEngine.resetForRestoredTrack();
  } catch {}

  // 2. Synchronously clear player store state
  try {
    usePlayerStore.setState({
      isPlaying: false,
      currentTrack: null,
      queue: [],
      originalQueue: [],
      likedTrackIds: [],
      progressMs: 0,
      playedInShuffle: [],
      currentContextId: null,
      currentContextName: null,
      preselectedNextTrackId: null,
    });
  } catch {}

  // 3. Stop AI DJ session
  try {
    useAIDJStore.getState().stopDJSession?.();
  } catch {}

  // 4. Reset playback sync coordinator
  try {
    resetPlaybackSyncCoordinator();
  } catch {}

  // 5. Reset mixes, stats, and taste
  try {
    resetSpotifreeMixes();
  } catch {}
  try {
    useStatsStore.getState().resetStats();
  } catch {}
  try {
    useLabsStore.getState().resetTasteKeys?.();
  } catch {}
  try {
    resetNotInterestedCache();
  } catch {}

  // 6. Clean localStorage
  if (typeof window !== 'undefined') {
    window.localStorage.removeItem('spotifree_current_cloud_account');
    window.localStorage.removeItem('spotifree_account');
    window.localStorage.removeItem('user_spotify_cookie');
    window.localStorage.removeItem('spotify_access_token');
    window.localStorage.removeItem('spotify_refresh_token');
    window.localStorage.removeItem('spotify_expires_at');
    window.localStorage.removeItem('spotify_session_synced');
    window.localStorage.removeItem('spotify_sp_dc');
    window.localStorage.removeItem('user_imported_playlists');
    window.localStorage.removeItem('spotifree_saved_library_playlists');
    window.localStorage.removeItem('spotify_extracted_session');
    window.localStorage.removeItem('spotifree_active_user_id');
    window.localStorage.removeItem('spotifree_custom_profile');
    window.localStorage.removeItem('spotifree_playlist_cache_active');
    window.localStorage.removeItem('spotifree_liked_tracks');
    window.localStorage.removeItem('spotifree_guest_liked_songs');
    window.localStorage.removeItem('spotifree_last_playback_local');
    window.localStorage.removeItem('spotifree_last_playback_guest');
    window.localStorage.removeItem('spotifree_durable_queue_v1_local');
    window.localStorage.removeItem('spotifree_durable_queue_v1_guest');
    const activeUidForClear = getActiveUserId();
    if (activeUidForClear && activeUidForClear !== 'guest') {
      window.localStorage.removeItem(`spotifree_last_playback_${activeUidForClear}`);
      window.localStorage.removeItem(`spotifree_durable_queue_v1_${activeUidForClear}`);
    }
    void clearNativePlaybackBackup();
    window.localStorage.removeItem('spotifree_is_guest');
    window.localStorage.setItem('spotify_logged_out', 'true');
    window.sessionStorage.removeItem('spotify_403_premium');
  }

  // 7. Clear active user ID and notify search views
  clearActiveUserId();
  notifyRecentSearchesUpdated([]);

  // 8. Logout Firebase
  await logoutFirebase();

  // 9. Reset Spotify Data Store
  try {
    useSpotifyDataStore.getState().logout?.();
  } catch {}
}

/**
 * Synchronizes user playlists and liked songs to Cloud Firestore.
 */
export async function syncSpotifreeAccount(
  payload: Partial<SpotifreeAccount>
): Promise<SpotifreeAccount | null> {
  const current = getSavedSpotifreeAccount();
  const email = (payload.email || current?.email || '').trim().toLowerCase();
  const uid = payload.uid || current?.uid;

  if (!email) {
    useCloudSync.setState({ state: 'local' });
    // Changes without a Spotifree account stay on this device: say so once
    if ((payload.playlists || payload.likedTracks) && !warnedNoAccount) {
      warnedNoAccount = true;
      showGlobalToast('Guardado en este dispositivo. Entra con tu cuenta de Spotifree para verlo también en tus otros dispositivos.');
    }
    return null;
  }

  // Gather all deleted playlist IDs
  const deletedSet = new Set<string>(
    Array.isArray(payload.deletedPlaylistIds)
      ? payload.deletedPlaylistIds
      : Array.isArray(current?.deletedPlaylistIds)
      ? current.deletedPlaylistIds
      : []
  );
  if (typeof window !== 'undefined') {
    try {
      const rawD = window.localStorage.getItem('spotifree_deleted_playlist_ids');
      if (rawD) {
        (JSON.parse(rawD) as string[]).forEach((id) => deletedSet.add(id));
      }
    } catch {}
  }

  // Source of playlists
  const storeState = useSpotifyDataStore.getState();
  const sameStoreUser = storeState.isAuthenticated && (storeState.user?.id === uid || storeState.user?.email === email);
  const hasPlaylistsInPayload = Array.isArray(payload.playlists);
  const rawPlaylists = hasPlaylistsInPayload
    ? mergeAccountPlaylists(payload.playlists!, current?.playlists || [], deletedSet)
    : (sameStoreUser && storeState.playlists.length > (current?.playlists?.length || 0)
        ? mergeAccountPlaylists(storeState.playlists, current?.playlists || [], deletedSet)
        : current?.playlists || []);
  const cleanPlaylists = rawPlaylists
    .filter((p) => p && p.id && !deletedSet.has(p.id))
    .map((p) => {
      if (!p.tracks?.items || !Array.isArray(p.tracks.items)) return p;
      const removedSet = getRemovedTrackIdsForPlaylist(p.id);
      if (removedSet.size === 0) return p;
      const filteredItems = p.tracks.items.filter((t) => {
        const c = (t.id || '').replace(/^spotify:track:/i, '').split('?')[0].trim();
        const sig = t.name && t.artists?.[0]?.name ? `sig:${t.name.toLowerCase().trim()}::${t.artists[0].name.toLowerCase().trim()}` : '';
        return !removedSet.has(t.id) && !removedSet.has(c) && (!sig || !removedSet.has(sig));
      });
      return {
        ...p,
        tracks: {
          ...p.tracks,
          total: filteredItems.length,
          items: filteredItems,
        },
      };
    });

  // Source of liked tracks
  const hasLikesInPayload = Array.isArray(payload.likedTracks);
  const likedRemovedSet = getRemovedTrackIdsForPlaylist('liked-songs');
  const rawLikedTracks = hasLikesInPayload
    ? payload.likedTracks!
    : (current?.likedTracks || []);
  const cleanLikedTracks = Array.from(
    new Set(
      rawLikedTracks.filter((id) => {
        const c = (id || '').replace(/^spotify:track:/i, '').split('?')[0].trim();
        return !likedRemovedSet.has(id) && !likedRemovedSet.has(c) && !likedRemovedSet.has(`spotify:track:${c}`);
      })
    )
  );

  const merged: SpotifreeAccount = {
    ...(current || {}),
    ...payload,
    // stats is a map of independent parts (settings, taste, taste, trash…): a payload adds to it
    ...(payload.stats ? { stats: { ...((current as any)?.stats || {}), ...payload.stats } } : {}),
    playlists: cleanPlaylists,
    deletedPlaylistIds: Array.from(deletedSet),
    likedTracks: cleanLikedTracks,
    email,
    uid,
    updatedAt: Date.now(),
  } as SpotifreeAccount;

  try {
    const localStatsExport = useStatsStore.getState().getExportableStats();
    if (localStatsExport.totalSeconds > 0) {
      if (!merged.stats) (merged as any).stats = {};
      (merged as any).stats.listeningStats = localStatsExport;
    }
    if (hasPlaylistsInPayload || hasLikesInPayload) {
      const removedMap = exportRemovedTracksMap();
      if (Object.keys(removedMap).length > 0) {
        if (!merged.stats) (merged as any).stats = {};
        (merged as any).stats.removedTracksByPlaylist = removedMap;
      }
      const tasteData = exportTasteRatingData();
      if (tasteData.updatedAt > 0 || tasteData.dislikedTasteKeys.length > 0 || tasteData.likedTasteKeys.length > 0) {
        if (!merged.stats) (merged as any).stats = {};
        (merged as any).stats.tasteRating = tasteData;
      }
      const notIntData = exportNotInterestedData();
      if (notIntData.updatedAt > 0 || notIntData.keys.length > 0) {
        if (!merged.stats) (merged as any).stats = {};
        (merged as any).stats.notInterested = notIntData;
      }
    }
  } catch {}

  // 0. Persist synchronously to localStorage BEFORE async network Firestore save
  // so swiping/closing the Android APK right after saving never loses changes
  saveCurrentSpotifreeAccount(merged);
  syncSavedLibraryIdsFromPlaylists(cleanPlaylists, deletedSet);

  // 1. Sync to Cloud Firestore if user is authenticated with Firebase
  if (uid && isFirebaseConfigured()) {
    const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
    // Offline the save waits in Firestore's queue and goes out when the connection is back
    useCloudSync.setState({ state: offline ? 'offline' : 'saving' });

    // Partial payload: only overwrite playlists or likedTracks in the cloud when explicitly provided
    // This prevents background stats/settings/playback syncs from overwriting cloud playlists with an outdated snapshot
    const firestorePayload: Partial<SpotifreeAccount> = {
      ...payload,
      email,
      uid,
      updatedAt: Date.now(),
    };
    if (hasPlaylistsInPayload) {
      firestorePayload.playlists = cleanPlaylists;
      firestorePayload.deletedPlaylistIds = Array.from(deletedSet);
    } else {
      delete (firestorePayload as any).playlists;
      delete (firestorePayload as any).deletedPlaylistIds;
    }
    if (hasLikesInPayload) {
      firestorePayload.likedTracks = cleanLikedTracks;
    } else {
      delete (firestorePayload as any).likedTracks;
    }
    if (merged.stats) {
      firestorePayload.stats = merged.stats;
    }

    const ok = await enqueueFirestoreWrite(() => saveUserDataToFirestore(uid, firestorePayload));
    if (ok) useCloudSync.setState({ state: 'saved', savedAt: Date.now(), error: '' });
    else useCloudSync.setState({ state: 'error', error: lastCloudSaveError || 'sin conexión' });
    // A failed save used to be silent: the change then never reached the other devices
    if (!ok && Date.now() - lastSaveWarning > 60000) {
      lastSaveWarning = Date.now();
      showGlobalToast(`No se pudo guardar en tu cuenta (${lastCloudSaveError || 'sin conexión'}). Se reintentará con el próximo cambio.`);
    }
  }

  // Only re-apply stores if profile metadata / cookie / settings changed
  if (
    payload.displayName !== undefined ||
    payload.avatarUrl !== undefined ||
    payload.bannerUrl !== undefined ||
    payload.spotifyCookie !== undefined ||
    payload.settings !== undefined
  ) {
    applyAccountToAppStores(merged);
  }
  return merged;
}

let statsPushTimer: any = null;
export function scheduleCloudStatsSync(): void {
  if (statsPushTimer) return;
  statsPushTimer = setTimeout(() => {
    statsPushTimer = null;
    const current = getSavedSpotifreeAccount();
    if (!current?.uid) return;
    const statsExport = useStatsStore.getState().getExportableStats();
    if (statsExport.totalSeconds > 0) {
      void syncSpotifreeAccount({
        stats: { listeningStats: statsExport },
      });
    }
  }, 8000);
}

if (typeof window !== 'undefined') {
  (window as any).__spotifree_syncStats = scheduleCloudStatsSync;
}

function matchesLinkedSession(id?: string, cookie?: string): boolean {
  if (!id || !cookie || typeof window === 'undefined') return false;
  try {
    const session = JSON.parse(window.localStorage.getItem('spotify_extracted_session') || 'null');
    const linked = cleanCookieStr(session?._cookie || window.localStorage.getItem('user_spotify_cookie'));
    return !!linked && session?.user?.id === id && linked === cleanCookieStr(cookie);
  } catch { return false; }
}

/**
 * Pushes account data into live React stores (Spotify Store, Player Store, Library)
 * and ensures any cloud-synced Spotify cookie and custom profile are applied.
 */
export function applyAccountToAppStores(acc: SpotifreeAccount): void {
  // Photos uploaded from a device travel in stats (avatarUrl only takes web addresses)
  const st: any = (acc as any).stats || {};
  if (!acc.avatarUrl && typeof st.avatarImage === 'string') acc = { ...acc, avatarUrl: st.avatarImage };
  if (!acc.bannerUrl && typeof st.bannerImage === 'string') acc = { ...acc, bannerUrl: st.bannerImage };
  const userId = acc.uid || acc.email || 'spotifree-user';
  const displayName = acc.displayName || acc.email.split('@')[0] || 'Usuario';
  const images = acc.avatarUrl ? [{ url: acc.avatarUrl, height: 300, width: 300 }] : [];

  const previousUserId = useSpotifyDataStore.getState().user?.id;
  const isDifferentUser = Boolean(previousUserId && previousUserId !== userId);

  // Determine ownership before replacing the active identity or linked cookie.
  const switchingAccount = isDifferentUser && previousUserId !== 'guest' && !matchesLinkedSession(previousUserId, acc.spotifyCookie);

  // 0. Set active user identity and load per-user stores
  setActiveUserId(userId);
  try {
    useStatsStore.getState().loadStatsForUser(userId);
    if (st.listeningStats) {
      useStatsStore.getState().syncWithCloudStats(st.listeningStats);
    }
  } catch {}
  try {
    useLabsStore.getState().loadTasteKeysForUser(userId);
    if (st.tasteRating) applyRemoteTasteRatingData(st.tasteRating);
  } catch {}
  try {
    resetNotInterestedCache();
    if (st.notInterested) applyRemoteNotInterestedData(st.notInterested);
  } catch {}
  try {
    if (st.removedTracksByPlaylist) applyRemoteRemovedTracksMap(st.removedTracksByPlaylist);
  } catch {}

  // If switching accounts: stop audio and reset player if no remote playback
  if (isDifferentUser) {
    if (switchingAccount || !st.lastPlayback) {
      try {
        audioEngine.pause();
        audioEngine.resetForRestoredTrack();
        usePlayerStore.setState({
          isPlaying: false,
          currentTrack: null,
          queue: [],
          originalQueue: [],
          likedTrackIds: [],
          progressMs: 0,
          playedInShuffle: [],
          currentContextId: null,
          currentContextName: null,
          preselectedNextTrackId: null,
        });
      } catch {}
    }
    try {
      useAIDJStore.getState().stopDJSession?.();
    } catch {}
  }

  // 1. Sync Spotify cookie to localStorage and reinitialize store if new
  if (acc.spotifyCookie && typeof window !== 'undefined') {
    const currentCookie = window.localStorage.getItem('user_spotify_cookie');
    if (currentCookie !== acc.spotifyCookie) {
      window.localStorage.setItem('user_spotify_cookie', acc.spotifyCookie);
      useSpotifyDataStore.getState().initialize?.();
    }
  }

  // 1a. Settings saved by another device (equalizer, DJ, language...)
  // (in the cloud they are stored as stats.appSettings, see saveUserDataToFirestore)
  // The local copy of the account and the cloud document may both carry them: newest wins
  const candidates = [acc.settings, (acc as any).stats?.appSettings].filter((x) => x && x.values);
  const syncedSettings = candidates.sort((a: any, b: any) => (b.updatedAt || 0) - (a.updatedAt || 0))[0];
  if (syncedSettings) applyRemoteSettings(syncedSettings);

  // 1a-ter. Playback continuity from another device (exact song, second, queue & Smart Shuffle tracks)
  if (st.lastPlayback && !usePlayerStore.getState().isPlaying) {
    applyRemotePlayback(st.lastPlayback);
  }

  // 1a-bis. Trash of deleted playlists and the ones restored on another device: a restored playlist
  // must stop being "deleted" here too, or this device would keep hiding it
  if (st.playlistTrash || st.restoredPlaylistIds) {
    const restored: string[] = Array.isArray(st.restoredPlaylistIds) ? st.restoredPlaylistIds : [];
    mergeCloudTrash(Array.isArray(st.playlistTrash) ? st.playlistTrash : [], restored);
    if (restored.length) {
      const r = new Set(restored);
      acc = { ...acc, deletedPlaylistIds: (acc.deletedPlaylistIds || []).filter((x) => !r.has(x)) };
      try {
        const localD: string[] = JSON.parse(window.localStorage.getItem('spotifree_deleted_playlist_ids') || '[]');
        window.localStorage.setItem('spotifree_deleted_playlist_ids', JSON.stringify(localD.filter((x) => !r.has(x))));
      } catch {}
    }
  }

  // 1b. Sync deleted playlist IDs if present in cloud account
  if (Array.isArray(acc.deletedPlaylistIds) && typeof window !== 'undefined') {
    try {
      const rawD = window.localStorage.getItem('spotifree_deleted_playlist_ids');
      const localD: string[] = rawD ? JSON.parse(rawD) : [];
      const mergedSet = new Set([...localD, ...acc.deletedPlaylistIds]);
      window.localStorage.setItem('spotifree_deleted_playlist_ids', JSON.stringify(Array.from(mergedSet)));
    } catch {}
  }

  // 2. Persist custom profile info (avatar, banner, display name) across all local profile keys
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem('spotifree_active_user_id', userId);
      window.localStorage.removeItem('spotify_logged_out');
      const customProf = {
        displayName,
        avatarUrl: acc.avatarUrl || undefined,
        bannerUrl: acc.bannerUrl || undefined,
      };
      window.localStorage.setItem('spotifree_custom_profile', JSON.stringify(customProf));
      window.localStorage.setItem(`spotifree_custom_profile_${userId}`, JSON.stringify(customProf));
    } catch {}
  }

  // 3. Update active user in Spotify Data store
  useSpotifyDataStore.setState((s) => ({
    isAuthenticated: true,
    user: {
      id: userId,
      display_name: displayName,
      email: acc.email,
      images: images.length > 0 ? images : switchingAccount ? [] : (s.user?.images || []),
      bannerUrl: acc.bannerUrl || (!switchingAccount && (s.user as any)?.bannerUrl) || null,
      followers: (!switchingAccount && s.user?.followers) || { total: 0 },
    } as any,
    ...(switchingAccount ? { playlists: [], playlistDetailsCache: {}, dynamicShelves: [], quickAccessCards: [] } : {}),
    ...(isDifferentUser ? { recentlyPlayed: [], topArtists: [], topTracks: [] } : {}),
  }));

  // 4. Sync playlists to local storage, cache, and store (authoritative from cloud, filtering deleted IDs)
  if (Array.isArray(acc.playlists)) {
    const cloudDeletedSet = new Set(Array.isArray(acc.deletedPlaylistIds) ? acc.deletedPlaylistIds : []);
    const activeCloudIds = new Set<string>();
    acc.playlists.forEach((p) => {
      if (!p?.id) return;
      const c = cleanPid(p.id);
      if (!cloudDeletedSet.has(p.id) && (!c || !cloudDeletedSet.has(c))) {
        activeCloudIds.add(p.id);
        if (c) activeCloudIds.add(c);
      }
    });

    const deletedSet = new Set(Array.isArray(acc.deletedPlaylistIds) ? acc.deletedPlaylistIds : []);
    const accTs = Number(acc.updatedAt || 0);
    if (typeof window !== 'undefined') {
      try {
        const rawD = window.localStorage.getItem('spotifree_deleted_playlist_ids');
        if (rawD) {
          const localD: string[] = JSON.parse(rawD);
          const keptLocalDeleted: string[] = [];
          localD.forEach((id) => {
            const c = cleanPid(id);
            const isActiveInCloud = activeCloudIds.has(id) || (c && activeCloudIds.has(c));
            const trashedLocallyAfter = getLocalTrashedAt(id) > accTs;
            if (isActiveInCloud && !trashedLocallyAfter) {
              // Playlist was re-added/restored on another device: un-blacklist it locally
              return;
            }
            deletedSet.add(id);
            keptLocalDeleted.push(id);
          });
          if (keptLocalDeleted.length !== localD.length) {
            window.localStorage.setItem('spotifree_deleted_playlist_ids', JSON.stringify(keptLocalDeleted));
          }
        }
      } catch {}
    }

    // Filter out any deleted playlists and removed tracks from each playlist
    const cleanPlaylists = acc.playlists
      .filter((p) => p && p.id && !deletedSet.has(p.id))
      .map((p) => {
        if (!p.tracks?.items || !Array.isArray(p.tracks.items)) return p;
        const removedSet = getRemovedTrackIdsForPlaylist(p.id);
        if (removedSet.size === 0) return p;
        const filteredItems = p.tracks.items.filter((t) => {
          const c = (t.id || '').replace(/^spotify:track:/i, '').split('?')[0].trim();
          const sig = t.name && t.artists?.[0]?.name ? `sig:${t.name.toLowerCase().trim()}::${t.artists[0].name.toLowerCase().trim()}` : '';
          return !removedSet.has(t.id) && !removedSet.has(c) && (!sig || !removedSet.has(sig));
        });
        return {
          ...p,
          tracks: {
            ...p.tracks,
            total: filteredItems.length,
            items: filteredItems,
          },
        };
      });

    let persistedPlaylists: Playlist[] = cleanPlaylists;
    useSpotifyDataStore.setState((s) => {
      const systemPlaylists = s.playlists.filter((p) => p.id === 'liked-songs' || p.id === 'user-liked-songs');
      const cleanIds = new Set(cleanPlaylists.map((p) => p.id));
      const remainingSystem = systemPlaylists.filter((p) => !cleanIds.has(p.id));
      // A list that came from the cloud without its songs keeps any songs this device already has
      const withSongs = cleanPlaylists.map((p) => {
        if ((p.tracks?.items?.length || 0) > 0) return p;
        const c = cleanPid(p.id);
        const local =
          s.playlistDetailsCache[p.id] ||
          (c ? s.playlistDetailsCache[c] : undefined) ||
          s.playlists.find((x) => x.id === p.id || (c && cleanPid(x.id) === c));
        if (local?.tracks?.items?.length) {
          return { ...p, tracks: local.tracks };
        }
        const shared = getSharedPlaylistById(p.id) || (c ? getSharedPlaylistById(c) : null);
        if (shared?.tracks?.length) {
          return { ...p, tracks: { total: Math.max(p.tracks?.total || 0, shared.tracks.length), items: shared.tracks } };
        }
        return p;
      });
      // Preserve locally created/imported custom playlists and, for the same active user or linked
      // Spotify session, never let an empty/partial cloud snapshot wipe existing library playlists.
      const preserveExistingStoreLists = !switchingAccount;
      const localPreserved = s.playlists.filter((p) => {
        if (!p?.id || deletedSet.has(p.id) || deletedSet.has(cleanPid(p.id)) || cleanIds.has(p.id)) return false;
        return (p as any).is_custom || preserveExistingStoreLists;
      });
      const sessionFallback = preserveExistingStoreLists && acc.spotifyCookie
        ? getActiveSpotifySessionPlaylists(acc.spotifyCookie, deletedSet).filter((p) => !cleanIds.has(p.id))
        : [];
      const combined = deduplicateUserPlaylists([...withSongs, ...localPreserved, ...sessionFallback, ...remainingSystem]);
      persistedPlaylists = combined;
      const updatedCache = { ...s.playlistDetailsCache };
      combined.forEach((p) => {
        if (p && p.id) {
          updatedCache[p.id] = p;
        }
      });
      const prevCustomCount = s.playlists.filter((p) => (p as any).is_custom).length;
      const nextCustomCount = combined.filter((p) => (p as any).is_custom).length;
      const nextUser = {
        id: userId,
        display_name: displayName,
        email: acc.email,
        images: images.length > 0 ? images : switchingAccount ? [] : (s.user?.images || []),
        bannerUrl: acc.bannerUrl || (!switchingAccount && (s.user as any)?.bannerUrl) || null,
        followers: (!switchingAccount && s.user?.followers) || { total: 0 },
      } as any;
      return {
        playlists: combined,
        playlistDetailsCache: updatedCache,
        ...(prevCustomCount !== nextCustomCount || s.dynamicShelves.length === 0
          ? { dynamicShelves: buildDynamicShelves(nextUser, combined, s.featuredMessage) }
          : {}),
      };
    });

    if (typeof window !== 'undefined') {
      try {
        const slimClean = persistedPlaylists.map(slimPlaylistForStorage);
        safeSetLocalStorage('user_imported_playlists', JSON.stringify(slimClean), () =>
          JSON.stringify(slimClean.map((p: any) =>
            isPreservedListForStorage(p)
              ? { ...p, tracks: { total: p.tracks?.total || 0, items: (p.tracks?.items || []).slice(0, 120) } }
              : { ...p, tracks: { total: p.tracks?.total || 0, items: [] } }
          ))
        );
        syncSavedLibraryIdsFromPlaylists(persistedPlaylists, deletedSet);

        // Prime cache for each playlist so tracks and items are instantly accessible
        const rawCache = window.localStorage.getItem(`spotifree_playlist_cache_${userId}`);
        const cacheObj: Record<string, Playlist> = rawCache ? JSON.parse(rawCache) : {};
        slimClean.forEach((p) => {
          if (p && p.id) {
            const c = cleanPid(p.id);
            const cleanedItems = Array.isArray(p.tracks?.items)
              ? filterRemovedTracksFromList(p.id, p.tracks.items)
              : [];
            const incomingCount = cleanedItems.length;
            const existingItems = cacheObj[p.id]?.tracks?.items;
            const existingCount = existingItems?.length || 0;
            if (Array.isArray(p.tracks?.items) && (incomingCount > 0 || (p.tracks?.total ?? 0) === 0 || existingCount === 0)) {
              cacheObj[p.id] = { ...p, tracks: { total: incomingCount, items: cleanedItems } };
            } else if (existingCount > 0 && Array.isArray(existingItems)) {
              const filteredExisting = filterRemovedTracksFromList(p.id, existingItems);
              cacheObj[p.id] = { ...cacheObj[p.id], tracks: { total: filteredExisting.length, items: filteredExisting } };
            }
            if (Array.isArray(p.tracks?.items) && isPreservedListForStorage(p) && c) {
              try {
                window.localStorage.setItem(`spotifree_playlist_tracks_${c}`, JSON.stringify(cleanedItems));
              } catch {}
            }
          }
        });
        safeSetLocalStorage(`spotifree_playlist_cache_${userId}`, JSON.stringify(cacheObj));

        // If liked-songs has tracks, prime custom liked songs for this user (filtering blacklisted items)
        const isLikedPl = (p: any) =>
          p.id === 'liked-songs' ||
          p.id === 'user-liked-songs' ||
          p.id === 'tracks' ||
          p.id?.includes('collection:tracks') ||
          /^(canciones que te gustan|canciones que me gustan|tus me gusta|liked songs)/i.test((p.name || '').trim());

        const likedPl = persistedPlaylists.find(isLikedPl);
        if (likedPl?.tracks?.items && Array.isArray(likedPl.tracks.items) && likedPl.tracks.items.length > 0) {
          const likedRemovedSet = getRemovedTrackIdsForPlaylist('liked-songs');
          const cleanLikedItems = likedPl.tracks.items.filter((t) => {
            const c = (t.id || '').replace(/^spotify:track:/i, '').split('?')[0].trim();
            const sig = t.name && t.artists?.[0]?.name ? `sig:${t.name.toLowerCase().trim()}::${t.artists[0].name.toLowerCase().trim()}` : '';
            return !likedRemovedSet.has(t.id) && !likedRemovedSet.has(c) && (!sig || !likedRemovedSet.has(sig));
          });

          const rawExisting = window.localStorage.getItem(`spotifree_custom_liked_songs_${userId}`);
          const existingLikedRaw: any[] = rawExisting ? JSON.parse(rawExisting) : [];
          const existingLiked: any[] = existingLikedRaw.filter((t) => {
            const c = (t?.id || '').replace(/^spotify:track:/i, '').split('?')[0].trim();
            const sig = t?.name && t?.artists?.[0]?.name ? `sig:${t.name.toLowerCase().trim()}::${t.artists[0].name.toLowerCase().trim()}` : '';
            return !likedRemovedSet.has(t?.id) && !likedRemovedSet.has(c) && (!sig || !likedRemovedSet.has(sig));
          });
          // Preserve existing liked tracks if cleanLikedItems is smaller
          const mergedLiked = cleanLikedItems.length >= existingLiked.length
            ? cleanLikedItems
            : deduplicateTracks([...cleanLikedItems, ...existingLiked]).filter((t) => {
                const c = (t.id || '').replace(/^spotify:track:/i, '').split('?')[0].trim();
                const sig = t.name && t.artists?.[0]?.name ? `sig:${t.name.toLowerCase().trim()}::${t.artists[0].name.toLowerCase().trim()}` : '';
                return !likedRemovedSet.has(t.id) && !likedRemovedSet.has(c) && (!sig || !likedRemovedSet.has(sig));
              });

          window.localStorage.setItem(`spotifree_custom_liked_songs_${userId}`, JSON.stringify(mergedLiked));
          window.dispatchEvent(new CustomEvent('spotifree_liked_songs_updated', {
            detail: { tracks: mergedLiked },
          }));
        }
      } catch {}

      // Notify all active playlist views in real time that cloud sync has arrived
      window.dispatchEvent(
        new CustomEvent('spotifree_playlists_synced', {
          detail: { playlists: persistedPlaylists },
        })
      );
    }
  }

  // 5. Sync liked tracks to local storage and player store (filtering removed IDs)
  if (Array.isArray(acc.likedTracks)) {
    const likedRemovedSet = getRemovedTrackIdsForPlaylist('liked-songs');
    const cleanLikedIds = acc.likedTracks.filter((id) => {
      const c = (id || '').replace(/^spotify:track:/i, '').split('?')[0].trim();
      return !likedRemovedSet.has(id) && !likedRemovedSet.has(c);
    });
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.setItem('spotifree_liked_tracks', JSON.stringify(cleanLikedIds));
      } catch {}
    }
    usePlayerStore.setState({
      likedTrackIds: cleanLikedIds,
    });
  }

  if (isDifferentUser || !previousUserId) {
    // 6. Reset and rebuild mixes for the active user
    resetSpotifreeMixes();
    void refreshSpotifreeMixes(true);

    // 7. Notify search views with the active user's searches
    notifyRecentSearchesUpdated(getRecentSearches(userId));
  }
}

/**
 * Reconciles initial Firestore user document with any newer local changes
 * made right before closing the app (e.g. offline or Android APK quick swipe-close).
 */
export function reconcileAccountWithLocalSnapshot(
  baseCloudAcc: SpotifreeAccount,
  localSaved: SpotifreeAccount | null
): { account: SpotifreeAccount; hasNewerLocal: boolean; hasUnsyncedLists: boolean } {
  if (!localSaved || !localSaved.uid || localSaved.uid !== baseCloudAcc.uid) {
    return { account: baseCloudAcc, hasNewerLocal: false, hasUnsyncedLists: false };
  }

  const cloudTs = Number(baseCloudAcc.updatedAt || 0);
  const localTs = Number(localSaved.updatedAt || 0);

  // Union deleted playlist IDs
  const deletedSet = new Set<string>([
    ...(Array.isArray(baseCloudAcc.deletedPlaylistIds) ? baseCloudAcc.deletedPlaylistIds : []),
    ...(Array.isArray(localSaved.deletedPlaylistIds) ? localSaved.deletedPlaylistIds : []),
  ]);

  const hasNewerLocal = localTs > cloudTs;
  try {
    applyRemoteRemovedTracksMap((baseCloudAcc as any)?.stats?.removedTracksByPlaylist);
    applyRemoteTasteRatingData((baseCloudAcc as any)?.stats?.tasteRating);
    applyRemoteNotInterestedData((baseCloudAcc as any)?.stats?.notInterested);
  } catch {}

  // Two-way merge playlists so newer edits/removals win and no playlist is lost
  const cloudPlaylists = Array.isArray(baseCloudAcc.playlists) ? baseCloudAcc.playlists : [];
  const localPlaylists = Array.isArray(localSaved.playlists) ? localSaved.playlists : [];
  const mergedPlaylists = hasNewerLocal
    ? mergeAccountPlaylists(localPlaylists, cloudPlaylists, deletedSet)
    : mergeAccountPlaylists(cloudPlaylists, localPlaylists, deletedSet);

  // Two-way merge liked tracks
  const likedRemovedSet = getRemovedTrackIdsForPlaylist('liked-songs');
  const cloudLikes = Array.isArray(baseCloudAcc.likedTracks) ? baseCloudAcc.likedTracks : [];
  const localLikes = Array.isArray(localSaved.likedTracks) ? localSaved.likedTracks : [];
  const mergedLikes = Array.from(new Set([...cloudLikes, ...localLikes])).filter((id) => {
    const c = (id || '').replace(/^spotify:track:/i, '').split('?')[0].trim();
    return !likedRemovedSet.has(id) && !likedRemovedSet.has(c);
  });

  const hasLocalPlaylistsMissingInCloud = localPlaylists.some(
    (lp) => lp && lp.id && !cloudPlaylists.some((cp) => cp && cp.id === lp.id) && !deletedSet.has(lp.id)
  );

  const reconciled: SpotifreeAccount = {
    ...baseCloudAcc,
    ...(hasNewerLocal ? localSaved : {}),
    playlists: mergedPlaylists,
    deletedPlaylistIds: Array.from(deletedSet),
    likedTracks: mergedLikes,
    stats: {
      ...(hasNewerLocal ? baseCloudAcc.stats : localSaved.stats),
      ...(hasNewerLocal ? localSaved.stats : baseCloudAcc.stats),
    },
    updatedAt: Math.max(cloudTs, localTs),
  };

  return {
    account: reconciled,
    hasNewerLocal,
    hasUnsyncedLists: hasLocalPlaylistsMissingInCloud,
  };
}

/**
 * Initializes automatic background authentication session restoration
 * so users stay logged in across app restarts, reloads, and mobile PWA launches,
 * and maintains real-time bidirectional synchronization with Cloud Firestore.
 */
const hydrateEmptyPlaylistsFromDevice = (playlists: Playlist[], userId?: string): { playlists: Playlist[]; recoveredAny: boolean } => {
  if (!Array.isArray(playlists) || typeof window === 'undefined') {
    return { playlists, recoveredAny: false };
  }
  const ownsDeviceData = !!userId && getActiveUserId() === userId;
  let cacheObj: Record<string, Playlist> = {};
  let importedList: Playlist[] = [];
  try {
    const rawCache =
      (userId ? window.localStorage.getItem(`spotifree_playlist_cache_${userId}`) : null) ||
      (ownsDeviceData ? window.localStorage.getItem('spotifree_playlist_cache_active') : null);
    if (rawCache) cacheObj = JSON.parse(rawCache) || {};
  } catch {}
  try {
    const rawImp = window.localStorage.getItem('user_imported_playlists');
    if (ownsDeviceData && rawImp) importedList = JSON.parse(rawImp) || [];
  } catch {}

  let recoveredAny = false;
  const out = playlists.map((p) => {
    if (!p?.id || (p.tracks?.items?.length || 0) > 0) return p;
    const c = cleanPid(p.id);

    let fallbackItems: Track[] = [];
    const shared = ownsDeviceData ? getSharedPlaylistById(p.id) || (c ? getSharedPlaylistById(c) : null) : null;
    if (shared?.tracks?.length) fallbackItems = shared.tracks;

    if (!fallbackItems.length) {
      const impHit = importedList.find((x) => x?.id === p.id || (c && cleanPid(x?.id || '') === c));
      if (impHit?.tracks?.items?.length) fallbackItems = impHit.tracks.items;
    }

    if (!fallbackItems.length) {
      const cacheHit = cacheObj[p.id] || (c ? cacheObj[c] : undefined);
      if (cacheHit?.tracks?.items?.length) fallbackItems = cacheHit.tracks.items;
    }

    if (ownsDeviceData && !fallbackItems.length && c) {
      try {
        const rawTracks = window.localStorage.getItem(`spotifree_playlist_tracks_${c}`);
        if (rawTracks) {
          const parsed = JSON.parse(rawTracks);
          if (Array.isArray(parsed) && parsed.length > 0) fallbackItems = parsed;
        }
      } catch {}
    }

    if (ownsDeviceData && !fallbackItems.length && c) {
      try {
        const rawOff =
          window.localStorage.getItem(`spotifree_offline_meta_${c}`) ||
          window.localStorage.getItem(`spotifree_offline_meta_${p.id}`);
        if (rawOff) {
          const parsed = JSON.parse(rawOff);
          if (Array.isArray(parsed?.tracks?.items) && parsed.tracks.items.length > 0) {
            fallbackItems = parsed.tracks.items;
          }
        }
      } catch {}
    }

    if (fallbackItems.length > 0) {
      recoveredAny = true;
      return {
        ...p,
        tracks: {
          total: Math.max(p.tracks?.total || 0, fallbackItems.length),
          items: fallbackItems,
        },
      };
    }
    return p;
  });

  return { playlists: out, recoveredAny };
};

export function initAuthListener(): () => void {
  let unsubscribeFirestore: (() => void) | null = null;
  let cleanupForegroundSync: (() => void) | null = null;

  let generation = 0;
  const unsubAuth = onFirebaseAuthStateChanged(async (user) => {
    const request = ++generation;
    if (unsubscribeFirestore) {
      unsubscribeFirestore();
      unsubscribeFirestore = null;
    }
    if (cleanupForegroundSync) {
      cleanupForegroundSync();
      cleanupForegroundSync = null;
    }

    if (user) {
      const cloudData = await getUserDataFromFirestore(user.uid);
      if (request !== generation) return;
      const saved = getSavedSpotifreeAccount();
      const localSaved = saved?.uid === user.uid ? saved : null;
      const baseAcc: SpotifreeAccount = {
        uid: user.uid,
        email: user.email || cloudData?.email || localSaved?.email || '',
        displayName: cloudData?.displayName || user.displayName || localSaved?.displayName || 'Usuario',
        avatarUrl: cloudData?.avatarUrl || cloudData?.photoURL || user.photoURL || localSaved?.avatarUrl || null,
        bannerUrl: cloudData?.bannerUrl || localSaved?.bannerUrl || null,
        spotifyCookie: cloudData?.spotifyCookie || localSaved?.spotifyCookie,
        playlists: cloudData?.playlists || [],
        deletedPlaylistIds: cloudData?.deletedPlaylistIds || [],
        likedTracks: cloudData?.likedTracks || [],
        stats: (cloudData as any)?.stats,
        updatedAt: cloudData?.updatedAt || 0,
      };

      const hydratedLocal = localSaved?.playlists
        ? hydrateEmptyPlaylistsFromDevice(localSaved.playlists, user.uid)
        : { playlists: [], recoveredAny: false };
      const localSavedHydrated = localSaved
        ? { ...localSaved, playlists: hydratedLocal.playlists }
        : null;

      const { account: reconciledAccRaw, hasNewerLocal, hasUnsyncedLists } = reconcileAccountWithLocalSnapshot(baseAcc, localSavedHydrated);
      const sameDeviceUser = getActiveUserId() === user.uid;
      const sessionListsForUser = (reconciledAccRaw.spotifyCookie || (sameDeviceUser && !saved))
        ? getActiveSpotifySessionPlaylists(reconciledAccRaw.spotifyCookie) : [];
      const prevStoreState = useSpotifyDataStore.getState();
      const prevUid = prevStoreState.user?.id || '';
      const canMergeStoreLists = prevUid === user.uid || (!prevUid && sameDeviceUser) ||
        matchesLinkedSession(prevUid, reconciledAccRaw.spotifyCookie);
      const preExistingLists = [
        ...sessionListsForUser,
        ...(canMergeStoreLists ? prevStoreState.playlists || [] : []),
      ];
      const mergedInitialLists = mergeAccountPlaylists(
        reconciledAccRaw.playlists || [],
        preExistingLists,
        new Set(reconciledAccRaw.deletedPlaylistIds || [])
      );
      const hydratedReconciled = hydrateEmptyPlaylistsFromDevice(mergedInitialLists, user.uid);
      const reconciledAcc: SpotifreeAccount = {
        ...reconciledAccRaw,
        playlists: hydratedReconciled.playlists,
      };
      const recoveredFromSessionOrStore =
        hydratedReconciled.playlists.length > (reconciledAccRaw.playlists?.length || 0);
      const needsCloudPush =
        hasNewerLocal || hasUnsyncedLists || hydratedLocal.recoveredAny || hydratedReconciled.recoveredAny || recoveredFromSessionOrStore;
      if (!reconciledAcc.updatedAt) {
        reconciledAcc.updatedAt = Date.now();
      }
      saveCurrentSpotifreeAccount(reconciledAcc);
      applyAccountToAppStores(reconciledAcc);

      // Push unsynced local changes to Firestore so other devices receive them
      if (needsCloudPush) {
        void enqueueFirestoreWrite(() => saveUserDataToFirestore(user.uid, reconciledAcc)).catch(() => {});
      }

      // Realtime listener & foreground reconciliation for cross-device updates (APK <-> Web)
      let firstSnapshot = true;

      const processRemoteCloudData = (fresh: any, meta?: FirestoreSnapshotMeta) => {
        if (!fresh || generation !== request) return;
        const currentLocal = getSavedSpotifreeAccount();
        if (currentLocal?.uid !== user.uid) return;
        const freshTs = Number(fresh.updatedAt || 0);
        const localTs = Number(currentLocal?.updatedAt || 0);

        const cloudPlaylists = Array.isArray(fresh.playlists) ? fresh.playlists : [];
        const localPlaylists = Array.isArray(currentLocal?.playlists) ? currentLocal.playlists : [];
        const remoteRemovedChanged = applyRemoteRemovedTracksMap((fresh as any)?.stats?.removedTracksByPlaylist);
        applyRemoteTasteRatingData((fresh as any)?.stats?.tasteRating);
        applyRemoteNotInterestedData((fresh as any)?.stats?.notInterested);
        const cloudDeletedIds = Array.isArray(fresh.deletedPlaylistIds) ? fresh.deletedPlaylistIds : [];
        const localDeletedIds = Array.isArray(currentLocal?.deletedPlaylistIds) ? currentLocal.deletedPlaylistIds : [];

        // If a playlist is actively in cloudPlaylists (and not in cloudDeletedIds), do not let stale local deletions hide it
        const cloudDeletedSet = new Set<string>(cloudDeletedIds.flatMap((id: string) => [id, cleanPid(id)]).filter(Boolean));
        const activeCloudIds = new Set<string>();
        cloudPlaylists.forEach((cp: Playlist) => {
          if (!cp?.id) return;
          const c = cleanPid(cp.id);
          if (!cloudDeletedSet.has(cp.id) && (!c || !cloudDeletedSet.has(c))) {
            activeCloudIds.add(cp.id);
            if (c) activeCloudIds.add(c);
          }
        });

        const deletedSet = new Set<string>(cloudDeletedIds);
        for (const id of localDeletedIds) {
          const c = cleanPid(id);
          const isActiveInCloud = activeCloudIds.has(id) || (c && activeCloudIds.has(c));
          const trashedLocallyAfter = getLocalTrashedAt(id) > freshTs;
          if (isActiveInCloud && !trashedLocallyAfter) continue;
          deletedSet.add(id);
        }

        const likedRemovedSet = getRemovedTrackIdsForPlaylist('liked-songs');
        const cloudLikes = Array.isArray(fresh.likedTracks) ? fresh.likedTracks : [];
        const localLikes = Array.isArray(currentLocal?.likedTracks) ? currentLocal.likedTracks : [];

        const hasCloudLibraryDiff =
          remoteRemovedChanged ||
          hasRemoteLibraryChanges(
            cloudPlaylists,
            localPlaylists,
            cloudLikes,
            localLikes,
            deletedSet
          );
        const hasLocalMissingInCloud = localPlaylists.some((lp) => {
          if (!lp?.id) return false;
          const c = cleanPid(lp.id);
          if (deletedSet.has(lp.id) || (c && deletedSet.has(c))) return false;
          return !cloudPlaylists.some((cp: Playlist) => cp && (cp.id === lp.id || (c && cleanPid(cp.id) === c)));
        });

        // Skip pure own echoes unless cloud carried concurrent changes from another device
        if (meta?.isOwnEcho && !hasCloudLibraryDiff && !hasLocalMissingInCloud) {
          if (firstSnapshot) firstSnapshot = false;
          return;
        }

        // Never drop remote playlists/likes just because localTs > freshTs (stats/playback/clock skew)
        if (currentLocal && currentLocal.uid === user.uid && localTs > freshTs && !hasLocalMissingInCloud && !hasCloudLibraryDiff) {
          if (firstSnapshot) {
            firstSnapshot = false;
          }
          return;
        }

        const mergedPlaylists = mergeAccountPlaylists(cloudPlaylists, localPlaylists, deletedSet);
        const mergedLikes = Array.from(new Set([...cloudLikes, ...localLikes])).filter((id) => {
          const c = cleanPid(id);
          return !likedRemovedSet.has(id) && !likedRemovedSet.has(c);
        });

        const prevLibSig = getLibrarySyncSignature(localPlaylists, localLikes, currentLocal?.deletedPlaylistIds);
        const nextDeletedArr = Array.from(deletedSet);
        const nextLibSig = getLibrarySyncSignature(mergedPlaylists, mergedLikes, nextDeletedArr);
        const libraryActuallyChanged = prevLibSig !== nextLibSig;

        // Also check store directly in case playlists store drifted from currentLocal
        const storePlaylists = useSpotifyDataStore.getState().playlists || [];
        const storeOutOfSync = hasRemoteLibraryChanges(
          mergedPlaylists,
          storePlaylists,
          mergedLikes,
          usePlayerStore.getState().likedTrackIds || [],
          deletedSet
        );

        const freshAcc: SpotifreeAccount = {
          uid: user.uid,
          email: fresh.email || user.email || '',
          displayName: fresh.displayName || user.displayName || 'Usuario',
          avatarUrl: fresh.avatarUrl || fresh.photoURL || user.photoURL || null,
          bannerUrl: fresh.bannerUrl || null,
          spotifyCookie: fresh.spotifyCookie,
          playlists: mergedPlaylists,
          deletedPlaylistIds: nextDeletedArr,
          likedTracks: mergedLikes,
          stats: (fresh as any).stats,
          updatedAt: Math.max(fresh.updatedAt || Date.now(), localTs),
        };

        if (firstSnapshot || libraryActuallyChanged || storeOutOfSync || freshTs > localTs || remoteRemovedChanged) {
          saveCurrentSpotifreeAccount(freshAcc);
          applyAccountToAppStores(freshAcc);
        }

        if (hasLocalMissingInCloud && !meta?.fromCache) {
          void enqueueFirestoreWrite(() => saveUserDataToFirestore(user.uid, freshAcc)).catch(() => {});
        }

        if (firstSnapshot) {
          firstSnapshot = false;
          return;
        }

        // Notify header indicator subtly when playlists/likes/library changed from another device
        if (!libraryActuallyChanged) return;
        useCloudSync.setState({ receivedAt: Date.now() });
        if (Date.now() - lastRemoteNotice > 30000) {
          lastRemoteNotice = Date.now();
        }
      };

      unsubscribeFirestore = subscribeToUserDataFirestore(user.uid, (fresh, meta) => {
        processRemoteCloudData(fresh, meta);
      });

      // Fallback pull when returning to Web tab/window or periodically while open in case WebSocket paused
      if (typeof window !== 'undefined' && typeof document !== 'undefined') {
        let lastPullAt = Date.now();
        let pulling = false;
        const pullLatestFromCloud = async (minIntervalMs = 4000) => {
          if (pulling || document.hidden || (typeof navigator !== 'undefined' && navigator.onLine === false)) return;
          const now = Date.now();
          if (now - lastPullAt < minIntervalMs) return;
          lastPullAt = now;
          pulling = true;
          try {
            const latest = await getUserDataFromFirestore(user.uid);
            if (latest) processRemoteCloudData(latest, { fromCache: false, isOwnEcho: false });
          } catch {}
          finally {
            pulling = false;
          }
        };

        const onVis = () => {
          if (!document.hidden) void pullLatestFromCloud(3500);
        };
        const onFocus = () => {
          void pullLatestFromCloud(4000);
        };
        const onOnline = () => {
          void pullLatestFromCloud(2000);
        };
        document.addEventListener('visibilitychange', onVis);
        window.addEventListener('focus', onFocus);
        window.addEventListener('online', onOnline);
        const safetyTimer = window.setInterval(() => {
          if (!document.hidden) void pullLatestFromCloud(40000);
        }, 45000);

        cleanupForegroundSync = () => {
          document.removeEventListener('visibilitychange', onVis);
          window.removeEventListener('focus', onFocus);
          window.removeEventListener('online', onOnline);
          window.clearInterval(safetyTimer);
        };
      }
    } else {
      // Never wipe out a locally stored account/cookie just because Firebase user is null (e.g. offline/APK)
      if (typeof window !== 'undefined') {
        const explicitLoggedOut = window.localStorage.getItem('spotify_logged_out') === 'true';
        const current = getSavedSpotifreeAccount();
        const hasLocalCookie = window.localStorage.getItem('user_spotify_cookie');
        if (explicitLoggedOut || (!current?.uid && !current?.spotifyCookie && !hasLocalCookie)) {
          saveCurrentSpotifreeAccount(null);
        }
      }
    }
  });

  return () => {
    generation++;
    unsubAuth();
    if (unsubscribeFirestore) unsubscribeFirestore();
    if (cleanupForegroundSync) cleanupForegroundSync();
  };
}
