/**
 * "No me interesa" (Spotify's "Not interested"): songs the user doesn't want recommended.
 * They are left out of Spotifree's mixes, recommendations, smart shuffle and autoplay, and the
 * taste engine counts it as a strong "no" (spotifreeMixes listens to the event).
 * Kept per account on this device.
 */
import type { Track } from '../types/spotify';
import { getActiveUserId } from './userStorage';

const norm = (s: string) =>
  String(s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/\s*[([].*?[)\]]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
const keyOf = (t: Pick<Track, 'name' | 'artists'>) => `${norm(t.name)}|${norm(t.artists?.[0]?.name || '')}`;
const storeKey = () => {
  try {
    const rawLocal = typeof localStorage !== 'undefined' ? localStorage.getItem('spotifree_active_user_id') : null;
    const uid = (rawLocal || getActiveUserId() || 'active').trim();
    return `spotifree_not_interested_${uid}`;
  } catch {
    return 'spotifree_not_interested_active';
  }
};
const tsKey = () => `${storeKey()}_ts`;

let cache: { key: string; set: Set<string> } | null = null;
let pushNotInterestedTimer: ReturnType<typeof setTimeout> | null = null;

function scheduleNotInterestedSync(keys: string[], updatedAt: number): void {
  if (typeof window === 'undefined') return;
  if (pushNotInterestedTimer) clearTimeout(pushNotInterestedTimer);
  pushNotInterestedTimer = setTimeout(() => {
    import('../services/spotifreeAuth')
      .then(({ getSavedSpotifreeAccount, syncSpotifreeAccount }) => {
        const acc = getSavedSpotifreeAccount();
        if (!acc?.uid) return;
        syncSpotifreeAccount({ stats: { notInterested: { keys, updatedAt } } }).catch(() => {});
      })
      .catch(() => {});
  }, 600);
}

export function resetNotInterestedCache(): void {
  cache = null;
}
function load(): Set<string> {
  const k = storeKey();
  if (cache?.key === k) return cache.set;
  let set = new Set<string>();
  try {
    set = new Set(JSON.parse(localStorage.getItem(k) || '[]'));
  } catch {}
  cache = { key: k, set };
  return set;
}
function save(set: Set<string>, syncRemote = true) {
  const keys = [...set].slice(-2000);
  const now = Date.now();
  try {
    localStorage.setItem(storeKey(), JSON.stringify(keys));
    if (syncRemote) localStorage.setItem(tsKey(), String(now));
  } catch {}
  if (syncRemote) scheduleNotInterestedSync(keys, now);
}

export function exportNotInterestedData(): { keys: string[]; updatedAt: number } {
  const keys = [...load()].slice(-2000);
  let updatedAt = 0;
  try {
    updatedAt = Number(localStorage.getItem(tsKey()) || 0);
  } catch {}
  return { keys, updatedAt };
}

export function applyRemoteNotInterestedData(remote?: { keys?: string[]; updatedAt?: number } | null): boolean {
  if (typeof window === 'undefined' || !remote || !Array.isArray(remote.keys)) return false;
  try {
    const localTs = Number(localStorage.getItem(tsKey()) || 0);
    const remoteTs = Number(remote.updatedAt || 0);
    if (localTs > 0 && remoteTs <= localTs) return false;
    const cleanKeys = remote.keys.filter((x): x is string => typeof x === 'string' && x.length > 0).slice(-2000);
    const nextSet = new Set(cleanKeys);
    const prevSet = load();
    const changed = nextSet.size !== prevSet.size || cleanKeys.some((k) => !prevSet.has(k));
    localStorage.setItem(storeKey(), JSON.stringify(cleanKeys));
    if (remoteTs > 0) localStorage.setItem(tsKey(), String(remoteTs));
    cache = { key: storeKey(), set: nextSet };
    if (changed) {
      window.dispatchEvent(new CustomEvent('spotifree:not-interested'));
    }
    return changed;
  } catch {
    return false;
  }
}

export function isNotInterested(t: Pick<Track, 'name' | 'artists'> | null | undefined): boolean {
  if (!t?.name) return false;
  return load().has(keyOf(t));
}

/** Drops the songs the user said "No me interesa" to */
export function withoutNotInterested<T extends Pick<Track, 'name' | 'artists'>>(list: T[]): T[] {
  const set = load();
  if (!set.size) return list;
  return list.filter((t) => !t?.name || !set.has(keyOf(t)));
}

export function markNotInterested(t: Track) {
  const set = load();
  set.add(keyOf(t));
  save(set);
  try {
    window.dispatchEvent(new CustomEvent('spotifree:not-interested', { detail: { track: t } }));
  } catch {}
}

export function undoNotInterested(t: Track) {
  const set = load();
  set.delete(keyOf(t));
  save(set);
  try {
    window.dispatchEvent(new CustomEvent('spotifree:not-interested', { detail: { track: t, undone: true } }));
  } catch {}
}

export function getNotInterestedCount(): number {
  return load().size;
}

export function clearAllNotInterested(): void {
  const set = new Set<string>();
  save(set);
  cache = { key: storeKey(), set };
  try {
    window.dispatchEvent(new CustomEvent('spotifree:not-interested-cleared'));
  } catch {}
}
