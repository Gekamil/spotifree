/**
 * Shared (collaborative) playlists, like Spotify's: the owner invites with a link, everyone who
 * opens it can add, remove and reorder songs, changes arrive in real time and each song shows who
 * added it.
 *
 * Storage: Firestore, collection "shared_sessions" (its rules already allow it), one document per
 * playlist with id "PL…" and kind "playlist":
 *   { kind, name, description, image, ownerId, ownerName, members: { id: {name, avatar, joinedAt} },
 *     tracks: [song + added_by {id, name} + added_at], updatedAt, updatedBy }
 * Locally it's a normal playlist of the library with `shared_id` = the document id.
 *
 * Simultaneous edits: each push is a transaction that merges this device's changes (since the
 * last version it saw) into the latest version in the cloud, so two people adding at once keep both.
 */
import { doc, getDoc, onSnapshot, runTransaction, setDoc, type Unsubscribe } from 'firebase/firestore';
import { db, isFirebaseConfigured } from './firebase';
import { useSpotifyDataStore } from '../store/useSpotifyDataStore';
import type { Playlist, Track } from '../types/spotify';
import { mergeSharedTracks, MAX_SHARED_TRACKS } from './sharedPlaylistMerge';
import { getPublicAppOrigin, buildPlaylistShareUrl, cleanPlaylistShareId } from '../utils/shareLinks';
import { showGlobalToast } from '../utils/globalToast';

export interface SharedMember {
  name: string;
  avatar?: string;
  joinedAt: number;
}
interface SharedDoc {
  kind: 'playlist' | 'snapshot' | 'closed';
  name: string;
  description?: string;
  image?: string;
  ownerId: string;
  ownerName: string;
  members: Record<string, SharedMember>;
  tracks: Track[];
  updatedAt: number;
  updatedBy: string;
  sourcePlaylistId?: string;
  collaborativeClosed?: boolean;
}

export interface SharedPlaylistPreview {
  code: string;
  kind: 'collab' | 'snapshot';
  name: string;
  description: string;
  image: string;
  ownerId: string;
  ownerName: string;
  memberCount: number;
  members?: Array<{ id: string; name: string; avatar?: string }>;
  tracks: Track[];
  collaborative: boolean;
  localId: string | null;
}

const COLLECTION = 'shared_sessions';
const MAX_TRACKS = MAX_SHARED_TRACKS;

// ---------------------------------------------------------------------------
// Who I am
// ---------------------------------------------------------------------------
export function myMemberId(): string {
  const u: any = useSpotifyDataStore.getState().user;
  if (u?.id) return String(u.id);
  try {
    let id = localStorage.getItem('spotifree_device_id');
    if (!id) {
      id = `dev-${Math.random().toString(36).slice(2, 10)}`;
      localStorage.setItem('spotifree_device_id', id);
    }
    return id;
  } catch {
    return 'anon';
  }
}
function myMember(): SharedMember {
  const u: any = useSpotifyDataStore.getState().user;
  let avatar: string | undefined;
  let displayName = u?.display_name || '';
  try {
    const rawCloud = localStorage.getItem('spotifree_current_cloud_account');
    const cloud = rawCloud ? JSON.parse(rawCloud) : null;
    if (!displayName && cloud?.displayName) displayName = cloud.displayName;
    const raw = localStorage.getItem(`spotifree_custom_profile_${u?.id || 'default'}`) || localStorage.getItem('spotifree_custom_profile');
    const custom = raw ? JSON.parse(raw)?.avatarUrl : '';
    const url = custom || cloud?.avatarUrl || cloud?.photoURL || u?.images?.[0]?.url || '';
    if (/^https?:\/\//.test(url) || (url.startsWith('data:image') && url.length < 60000)) avatar = url;
  } catch {}
  return { name: (displayName || 'Invitado').slice(0, 60), ...(avatar ? { avatar } : {}), joinedAt: Date.now() };
}

const slim = (t: any, fallbackBy?: { id: string; name: string }): Track => {
  const by = t.added_by && typeof t.added_by === 'object' && t.added_by.id ? { id: String(t.added_by.id), name: String(t.added_by.name || '') } : fallbackBy;
  return {
    id: t.id,
    name: t.name,
    duration_ms: t.duration_ms || 0,
    artists: (t.artists || []).slice(0, 3).map((a: any) => ({ id: a?.id || '', name: a?.name || '' })),
    album: { id: t.album?.id || '', name: t.album?.name || '', images: t.album?.images?.[0]?.url ? [{ url: t.album.images[0].url }] : [] },
    added_at: t.added_at || new Date().toISOString(),
    ...(by ? { added_by: by } : {}),
  } as Track;
};
const ids = (items: Track[] = []) => items.map((t) => t.id);
const newCode = () => `PL${Math.random().toString(36).slice(2, 7).toUpperCase()}${Date.now().toString(36).slice(-4).toUpperCase()}`;
const newShareCode = () => `SP${Math.random().toString(36).slice(2, 7).toUpperCase()}${Date.now().toString(36).slice(-4).toUpperCase()}`;

export const inviteLink = (code: string) => `${getPublicAppOrigin()}/?collab=${encodeURIComponent(code)}`;
export const sharedSnapshotLink = (playlistId: string, shareCode: string) =>
  buildPlaylistShareUrl(playlistId, shareCode);

// ---------------------------------------------------------------------------
// Live sync of every shared playlist in the library
// ---------------------------------------------------------------------------
const subs = new Map<string, Unsubscribe>(); // code -> unsubscribe
const lastSeen = new Map<string, Track[]>(); // code -> songs as last synced (base of the merge)
const members = new Map<string, Record<string, SharedMember>>();
const docOwners = new Map<string, string>();
let applyingRemote = false;
const pushTimers = new Map<string, ReturnType<typeof setTimeout>>();

/** Members of a shared playlist (avatars in the header and rows) */
export function getSharedMembers(code: string | undefined | null): Record<string, SharedMember> {
  return (code && members.get(code)) || {};
}

export function getSharedPlaylistOwnerId(code: string | undefined | null): string | null {
  if (!code) return null;
  const cached = docOwners.get(code);
  if (cached) return cached;
  try {
    const stored = typeof window !== 'undefined' ? window.localStorage.getItem(`spotifree_collab_owner_${code}`) : null;
    if (stored) {
      docOwners.set(code, stored);
      return stored;
    }
  } catch {}
  return null;
}

export function isSharedPlaylistCreator(code: string | undefined | null, playlist?: { owner?: { id?: string } } | null): boolean {
  const me = myMemberId();
  const knownOwner = getSharedPlaylistOwnerId(code);
  if (knownOwner) return knownOwner === me;
  if (playlist?.owner?.id) return playlist.owner.id === me || playlist.owner.id === 'user';
  return true;
}

function localIdFor(code: string): string | null {
  const p = useSpotifyDataStore.getState().playlists.find((x: any) => x.shared_id === code);
  return p?.id || null;
}

/** Codes with a change made here that isn't in the cloud yet (it must not be overwritten) */
const pending = new Set<string>();

/** Puts the cloud's songs in the local playlist */
function applyToLocal(code: string, tracks: Track[], name: string) {
  const localId = localIdFor(code);
  if (!localId) return;
  const st = useSpotifyDataStore.getState();
  const local = st.playlistDetailsCache[localId] || st.playlists.find((p) => p.id === localId);
  // The cloud decides what is in a shared playlist: songs another member added back must not stay
  // hidden here, and the device's own copies of the list's songs must match (the playlist screens
  // add those back otherwise)
  try {
    localStorage.removeItem(`spotifree_removed_tracks_${localId}`);
    const json = JSON.stringify(tracks);
    const keys = new Set([`spotifree_playlist_tracks_${localId}`]);
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith('spotifree_playlist_tracks_') && k.endsWith(`_${localId}`)) keys.add(k);
    }
    for (const k of keys) if (localStorage.getItem(k) !== json) localStorage.setItem(k, json);
  } catch {}
  const sig = (items: Track[] = []) => items.map((t: any) => `${t.id}:${t.added_by?.id || ''}`).join('|');
  if (local && sig(local.tracks?.items) === sig(tracks) && local.name === name) return;
  applyingRemote = true;
  try {
    st.updatePlaylist(localId, { name, tracks: { total: tracks.length, items: tracks } } as any);
    st.cachePlaylistDetails({ ...(local || ({} as Playlist)), id: localId, name, tracks: { total: tracks.length, items: tracks } } as Playlist);
  } finally {
    applyingRemote = false;
  }
}

function handleRemoteClosed(code: string, data: SharedDoc) {
  const unsub = subs.get(code);
  unsub?.();
  subs.delete(code);
  lastSeen.delete(code);
  members.delete(code);
  docOwners.delete(code);
  pending.delete(code);

  const localId = localIdFor(code);
  const st = useSpotifyDataStore.getState();
  if (localId) {
    const me = myMemberId();
    if (data.ownerId && data.ownerId !== me && localId.startsWith(`shared-${code}`)) {
      // Collaborators lose access to the joined collaborative playlist when the creator closes it
      st.deletePlaylist(localId);
      showGlobalToast(`El creador cerró la colaboración en «${data.name || 'Playlist'}»`);
    } else {
      st.updatePlaylist(localId, { shared_id: undefined, collaborative: false } as any);
    }
  }
  window.dispatchEvent(new CustomEvent('spotifree:shared-playlist', { detail: { code, closed: true } }));
}

function applyRemote(code: string, data: SharedDoc) {
  if (data.ownerId) rememberCollabOwner(code, data.ownerId);
  if (data.kind === 'closed' || data.collaborativeClosed) {
    handleRemoteClosed(code, data);
    return;
  }
  members.set(code, data.members || {});
  // repaint avatars / "who added it" even when the songs are the same
  window.dispatchEvent(new CustomEvent('spotifree:shared-playlist', { detail: { code } }));
  // A change made here is on its way: it gets merged with this version when it is sent
  if (pending.has(code)) return;
  lastSeen.set(code, data.tracks || []);
  applyToLocal(code, data.tracks || [], data.name);
}

function subscribe(code: string) {
  if (subs.has(code) || !db) return;
  const unsub = onSnapshot(
    doc(db, COLLECTION, code),
    (snap) => {
      if (!snap.exists() || snap.metadata.hasPendingWrites) return;
      const data = snap.data() as SharedDoc;
      if (data?.kind !== 'playlist' && data?.kind !== 'closed' && !data?.collaborativeClosed) return;
      applyRemote(code, data);
    },
    (err) => console.warn('[SharedPlaylists] subscription error', err)
  );
  subs.set(code, unsub);
}

const merge = (base: Track[], mine: Track[], remote: Track[]) => mergeSharedTracks(base, mine, remote, MAX_TRACKS);

async function push(code: string) {
  pushTimers.delete(code);
  const localId = localIdFor(code);
  const st = useSpotifyDataStore.getState();
  const local = localId ? st.playlistDetailsCache[localId] || st.playlists.find((p) => p.id === localId) : null;
  if (!db || !local) {
    pending.delete(code);
    return;
  }
  const me = myMemberId();
  const meName = myMember().name;
  const base = lastSeen.get(code) || [];
  const baseById = new Map(base.map((t) => [t.id, t]));
  // Songs this device added carry its name; the others keep who added them
  const mine = (local.tracks?.items || []).map((t: any) => slim(t, baseById.get(t.id)?.added_by as any || { id: me, name: meName }));
  let result: { tracks: Track[]; name: string } | null = null;
  try {
    await runTransaction(db, async (tx) => {
      const ref = doc(db!, COLLECTION, code);
      const snap = await tx.get(ref);
      if (!snap.exists()) return;
      const remote = (snap.data() as SharedDoc).tracks || [];
      const merged = merge(base, mine, remote);
      const name = local.name || (snap.data() as SharedDoc).name;
      tx.update(ref, { tracks: merged, name, updatedAt: Date.now(), updatedBy: me });
      result = { tracks: merged, name };
    });
  } catch (e) {
    console.warn('[SharedPlaylists] could not save the change', e);
  }
  const r = result as { tracks: Track[]; name: string } | null;
  if (r) lastSeen.set(code, r.tracks);
  // Another change made here while this one was being sent: it goes next
  if (pushTimers.has(code)) return;
  pending.delete(code);
  // What the others added meanwhile now shows here too
  if (r) applyToLocal(code, r.tracks, r.name);
}

/** A shared playlist changed on this device: send it (shortly, several changes go together) */
function schedulePush(code: string) {
  if (applyingRemote) return;
  pending.add(code);
  const t = pushTimers.get(code);
  if (t) clearTimeout(t);
  pushTimers.set(code, setTimeout(() => void push(code), 600));
}

let started = false;
/** Keeps every shared playlist of the library in sync (call once at start) */
export function initSharedPlaylists() {
  if (started || typeof window === 'undefined' || !isFirebaseConfigured()) return;
  started = true;
  const sigOf = new Map<string, string>();
  const scan = () => {
    const shared = useSpotifyDataStore.getState().playlists.filter((p: any) => p.shared_id);
    const codes = new Set(shared.map((p: any) => String(p.shared_id)));
    for (const code of codes) subscribe(code);
    for (const [code, unsub] of subs) {
      if (!codes.has(code)) {
        unsub();
        subs.delete(code);
      }
    }
    // Local changes of a shared playlist's songs or name
    const st = useSpotifyDataStore.getState();
    for (const p of shared as any[]) {
      const full = st.playlistDetailsCache[p.id] || p;
      const sig = `${p.name}|${ids(full.tracks?.items || []).join(',')}`;
      const prev = sigOf.get(p.shared_id);
      sigOf.set(p.shared_id, sig);
      if (prev !== undefined && prev !== sig && lastSeen.has(p.shared_id)) schedulePush(p.shared_id);
    }
  };
  scan();
  useSpotifyDataStore.subscribe(scan);
}

function rememberCollabOwner(code: string, ownerId: string) {
  if (!code || !ownerId) return;
  docOwners.set(code, ownerId);
  try {
    if (typeof window !== 'undefined') window.localStorage.setItem(`spotifree_collab_owner_${code}`, ownerId);
  } catch {}
}

/** Makes any playlist (including imported Spotify playlists) collaborative and returns its invitation link */
export async function shareAsCollaborative(playlistId: string): Promise<string | null> {
  if (!isFirebaseConfigured() || !db) return null;
  const st = useSpotifyDataStore.getState();
  const clean = playlistId.replace(/^spotify:(playlist|album):/i, '').split('?')[0].trim();
  const storeMatch: any = st.playlists.find((x) => x.id === playlistId || x.id === clean);
  const cacheMatch: any = st.playlistDetailsCache[playlistId] || st.playlistDetailsCache[clean];
  let p: any = cacheMatch || storeMatch;
  if (!p) {
    try {
      const { useSpotifreeMixes } = await import('./spotifreeMixes');
      p = useSpotifreeMixes.getState().mixes.find((m) => m.id === playlistId || m.id === clean) || null;
    } catch {}
  }
  if (!p) return null;

  const existingCode = p.shared_id || storeMatch?.shared_id || cacheMatch?.shared_id;
  if (existingCode) return inviteLink(existingCode);

  const code = newCode();
  const me = myMemberId();
  const member = myMember();
  const resolvedLocalId = storeMatch?.id || p.id || playlistId;

  let rawTracks: Track[] =
    (Array.isArray(cacheMatch?.tracks?.items) && cacheMatch.tracks.items.length > 0 ? cacheMatch.tracks.items : null) ||
    (Array.isArray(storeMatch?.tracks?.items) && storeMatch.tracks.items.length > 0 ? storeMatch.tracks.items : null) ||
    (Array.isArray(p?.tracks?.items) ? p.tracks.items : []);

  if (rawTracks.length === 0 && typeof window !== 'undefined') {
    try {
      const savedRaw =
        window.localStorage.getItem(`spotifree_playlist_tracks_${clean}`) ||
        window.localStorage.getItem(`spotifree_playlist_tracks_${resolvedLocalId}`);
      if (savedRaw) {
        const parsed = JSON.parse(savedRaw);
        if (Array.isArray(parsed) && parsed.length > 0) rawTracks = parsed;
      }
    } catch {}
  }

  if (rawTracks.length === 0) {
    try {
      const { fetchPlaylistDetails } = await import('./spotifyApi');
      const fetchTargetId = clean.replace(/^imported-sp-/i, '');
      const fetched = await fetchPlaylistDetails(fetchTargetId);
      if (Array.isArray(fetched?.tracks?.items) && fetched.tracks.items.length > 0) {
        rawTracks = fetched.tracks.items;
      }
    } catch {}
  }

  const tracks = rawTracks.slice(0, MAX_TRACKS).map((t: any) => slim(t, { id: me, name: member.name }));
  const image = p.images?.[0]?.url && !String(p.images[0].url).startsWith('data:') ? p.images[0].url : '';
  const data: SharedDoc = {
    kind: 'playlist',
    name: p.name || 'Playlist',
    description: p.description || '',
    image,
    ownerId: me,
    ownerName: member.name,
    members: { [me]: member },
    tracks,
    updatedAt: Date.now(),
    updatedBy: me,
  };
  await setDoc(doc(db, COLLECTION, code), data);
  lastSeen.set(code, tracks);
  members.set(code, data.members);
  rememberCollabOwner(code, me);

  const patch = {
    shared_id: code,
    collaborative: true,
    owner: { id: me, display_name: member.name },
    tracks: { total: tracks.length, items: tracks },
  } as any;

  if (storeMatch) {
    st.updatePlaylist(resolvedLocalId, patch);
  } else {
    st.addCustomPlaylist({ ...p, id: resolvedLocalId, ...patch } as Playlist);
  }
  st.cachePlaylistDetails({ ...p, id: resolvedLocalId, ...patch } as Playlist);
  subscribe(code);
  window.dispatchEvent(new CustomEvent('spotifree:shared-playlist', { detail: { code } }));
  return inviteLink(code);
}

/** Reads a shared playlist or snapshot invitation without joining or modifying the library */
export async function previewSharedPlaylist(code: string): Promise<SharedPlaylistPreview | null> {
  if (!isFirebaseConfigured() || !db || !/^(PL|SP)[A-Z0-9]{4,20}$/.test(code)) return null;
  try {
    const snap = await getDoc(doc(db, COLLECTION, code));
    if (!snap.exists()) return null;
    const data = snap.data() as SharedDoc;
    if (data.kind === 'closed' || data.collaborativeClosed) return null;
    if (data.kind !== 'playlist' && data.kind !== 'snapshot') return null;
    if (data.ownerId) docOwners.set(code, data.ownerId);
    const isCollab = data.kind === 'playlist';
    const existingLocal = isCollab ? localIdFor(code) : null;
    const membersObj = data.members && typeof data.members === 'object' ? data.members : {};
    const membersList = Object.entries(membersObj)
      .map(([id, m]) => ({ id, name: m?.name || 'Usuario', ...(m?.avatar ? { avatar: m.avatar } : {}), joinedAt: m?.joinedAt || 0 }))
      .sort((a, b) => a.joinedAt - b.joinedAt)
      .map(({ id, name, avatar }) => ({ id, name, ...(avatar ? { avatar } : {}) }));
    return {
      code,
      kind: isCollab ? 'collab' : 'snapshot',
      name: data.name || 'Playlist compartida',
      description: data.description || '',
      image: data.image || '',
      ownerId: data.ownerId || 'spotifree',
      ownerName: data.ownerName || 'Usuario',
      memberCount: Math.max(1, membersList.length),
      members: membersList,
      tracks: Array.isArray(data.tracks) ? data.tracks : [],
      collaborative: isCollab,
      localId: existingLocal,
    };
  } catch (err) {
    console.warn('[SharedPlaylists] preview error', err);
    return null;
  }
}

/** Creates or reuses a public snapshot share link so any playlist (including custom or local ones) opens cleanly for recipients */
export async function createPlaylistShareLink(playlistId: string): Promise<string> {
  const cleanId = cleanPlaylistShareId(playlistId);
  const fallbackUrl = buildPlaylistShareUrl(cleanId);
  if (!cleanId) return getPublicAppOrigin();

  const st = useSpotifyDataStore.getState();
  let p: any =
    st.playlistDetailsCache[playlistId] ||
    st.playlistDetailsCache[cleanId] ||
    st.playlists.find((x) => x.id === playlistId || x.id === cleanId);

  if (!p) {
    try {
      const { useSpotifreeMixes } = await import('./spotifreeMixes');
      p = useSpotifreeMixes.getState().mixes.find((m) => m.id === playlistId || m.id === cleanId) || null;
    } catch {}
  }

  if (p?.shared_id) {
    return inviteLink(p.shared_id);
  }

  if (!isFirebaseConfigured() || !db || !p) {
    return fallbackUrl;
  }

  const tracks = Array.isArray(p.tracks?.items) ? p.tracks.items : [];
  const shouldPublishSnapshot =
    Boolean(p.is_custom) ||
    cleanId.startsWith('custom_') ||
    cleanId.startsWith('sf-') ||
    cleanId.startsWith('shared-') ||
    cleanId.startsWith('sc-') ||
    tracks.length > 0;

  if (!shouldPublishSnapshot) {
    return fallbackUrl;
  }

  try {
    const existingCode = String(p.share_snapshot_id || '').trim();
    const code = /^(SP)[A-Z0-9]{4,20}$/.test(existingCode) ? existingCode : newShareCode();
    const me = myMemberId();
    const member = myMember();
    const slimTracks = tracks.slice(0, MAX_TRACKS).map((t: any) => slim(t, { id: me, name: member.name }));
    const rawImg = p.images?.[0]?.url || '';
    const image = rawImg && !String(rawImg).startsWith('data:') ? rawImg : '';
    const data: SharedDoc = {
      kind: 'snapshot',
      name: p.name || 'Playlist',
      description: p.description || '',
      image,
      ownerId: p.owner?.id || me,
      ownerName: p.owner?.display_name || member.name,
      members: { [me]: member },
      tracks: slimTracks,
      updatedAt: Date.now(),
      updatedBy: me,
      sourcePlaylistId: cleanId,
    };
    await setDoc(doc(db, COLLECTION, code), data);
    if (!existingCode && st.playlists.some((x) => x.id === p.id)) {
      st.updatePlaylist(p.id, { share_snapshot_id: code } as any);
    }
    return sharedSnapshotLink(cleanId, code);
  } catch (err) {
    console.warn('[SharedPlaylists] Snapshot publish fallback:', err);
    return fallbackUrl;
  }
}

/** Opens an invitation: joins the playlist or imports the snapshot and adds it to the library. Returns its local id. */
export async function joinSharedPlaylist(code: string): Promise<string | null> {
  if (!isFirebaseConfigured() || !db || !/^(PL|SP)[A-Z0-9]{4,20}$/.test(code)) return null;
  const ref = doc(db, COLLECTION, code);
  const snap = await getDoc(ref);
  if (!snap.exists()) return null;
  const data = snap.data() as SharedDoc;
  if (data.kind === 'closed' || data.collaborativeClosed) return null;
  if (data.kind !== 'playlist' && data.kind !== 'snapshot') return null;
  const collabMode = data.kind === 'playlist';
  const me = myMemberId();
  const meInfo = myMember();
  if (data.ownerId) docOwners.set(code, data.ownerId);

  if (collabMode) {
    const existingMember = data.members?.[me];
    const needsProfileUpdate =
      !existingMember || existingMember.name !== meInfo.name || existingMember.avatar !== meInfo.avatar;
    if (needsProfileUpdate) {
      await runTransaction(db, async (tx) => {
        const s = await tx.get(ref);
        if (!s.exists()) return;
        const cur = s.data() as SharedDoc;
        if (cur.kind === 'closed' || cur.collaborativeClosed) return;
        tx.update(ref, { [`members.${me}`]: meInfo, updatedAt: Date.now(), updatedBy: me });
      }).catch(() => {});
    }
  }

  const localId = collabMode ? (localIdFor(code) || `shared-${code}`) : `shared-copy-${code}`;
  if (collabMode) {
    lastSeen.set(code, data.tracks || []);
    members.set(code, { ...(data.members || {}), [me]: meInfo });
  }
  useSpotifyDataStore.getState().addCustomPlaylist({
    id: localId,
    name: data.name,
    description:
      data.description ||
      (collabMode ? `Playlist colaborativa de ${data.ownerName}` : `Compartida por ${data.ownerName}`),
    images: data.image ? [{ url: data.image }] : [],
    owner: { id: data.ownerId, display_name: data.ownerName },
    tracks: { total: (data.tracks || []).length, items: data.tracks || [] },
    is_custom: true,
    is_saved_in_library: true,
    ...(collabMode ? { shared_id: code, collaborative: true } : {}),
  } as any);
  if (collabMode) {
    subscribe(code);
    window.dispatchEvent(new CustomEvent('spotifree:shared-playlist', { detail: { code } }));
  }
  try {
    const { syncSpotifreeAccount } = await import('./spotifreeAuth');
    const st = useSpotifyDataStore.getState();
    void syncSpotifreeAccount({ playlists: st.playlists }).catch(() => {});
  } catch {}
  return localId;
}

/**
 * Creator-only: closes collaborative access for this playlist, revoking remote access
 * for all collaborators while keeping the creator's playlist intact as a private list.
 */
export async function closeCollaborativeAccess(playlistId: string): Promise<boolean> {
  const st = useSpotifyDataStore.getState();
  const clean = playlistId.replace(/^spotify:(playlist|album):/i, '').split('?')[0].trim();
  const p: any =
    st.playlists.find((x) => x.id === playlistId || x.id === clean) ||
    st.playlistDetailsCache[playlistId] ||
    st.playlistDetailsCache[clean];
  const resolvedId = p?.id || playlistId;
  const code = p?.shared_id ? String(p.shared_id) : '';
  if (!code) return false;
  if (!isSharedPlaylistCreator(code, p)) return false;

  const me = myMemberId();
  const meInfo = myMember();
  if (isFirebaseConfigured() && db) {
    try {
      await runTransaction(db, async (tx) => {
        const ref = doc(db!, COLLECTION, code);
        const snap = await tx.get(ref);
        if (!snap.exists()) return;
        const cur = snap.data() as SharedDoc;
        if (cur.ownerId && cur.ownerId !== me) return;
        tx.update(ref, {
          kind: 'closed',
          collaborativeClosed: true,
          members: { [me]: meInfo },
          updatedAt: Date.now(),
          updatedBy: me,
        });
      });
    } catch (err) {
      console.warn('[SharedPlaylists] could not close collaborative session:', err);
    }
  }

  const unsub = subs.get(code);
  unsub?.();
  subs.delete(code);
  lastSeen.delete(code);
  members.delete(code);
  docOwners.delete(code);
  try {
    if (typeof window !== 'undefined') window.localStorage.removeItem(`spotifree_collab_owner_${code}`);
  } catch {}
  pending.delete(code);
  st.updatePlaylist(resolvedId, { shared_id: undefined, collaborative: false } as any);
  if (st.playlistDetailsCache[resolvedId] || st.playlistDetailsCache[clean]) {
    const cached = st.playlistDetailsCache[resolvedId] || st.playlistDetailsCache[clean];
    st.cachePlaylistDetails({ ...cached, shared_id: undefined, collaborative: false } as any);
  }
  window.dispatchEvent(new CustomEvent('spotifree:shared-playlist', { detail: { code, closed: true } }));
  return true;
}

/** Stops sharing from this device (leaves the playlist as a normal one here) */
export function leaveSharedPlaylist(playlistId: string) {
  const st = useSpotifyDataStore.getState();
  const clean = playlistId.replace(/^spotify:(playlist|album):/i, '').split('?')[0].trim();
  const p: any =
    st.playlists.find((x) => x.id === playlistId || x.id === clean) ||
    st.playlistDetailsCache[playlistId] ||
    st.playlistDetailsCache[clean];
  if (!p?.shared_id) return;
  const resolvedId = p.id || playlistId;
  const code = String(p.shared_id);
  const unsub = subs.get(code);
  unsub?.();
  subs.delete(code);
  lastSeen.delete(code);
  members.delete(code);
  docOwners.delete(code);
  try {
    if (typeof window !== 'undefined') window.localStorage.removeItem(`spotifree_collab_owner_${code}`);
  } catch {}
  if (resolvedId.startsWith(`shared-${code}`)) {
    st.deletePlaylist(resolvedId);
  } else {
    st.updatePlaylist(resolvedId, { shared_id: undefined, collaborative: false } as any);
    if (st.playlistDetailsCache[resolvedId] || st.playlistDetailsCache[clean]) {
      const cached = st.playlistDetailsCache[resolvedId] || st.playlistDetailsCache[clean];
      st.cachePlaylistDetails({ ...cached, shared_id: undefined, collaborative: false } as any);
    }
  }
  window.dispatchEvent(new CustomEvent('spotifree:shared-playlist', { detail: { code } }));
}
