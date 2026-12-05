const STORAGE_PREFIX = 'spotifree_recent_playlists_ts';
const PLAY_COUNTS_PREFIX = 'spotifree_playlist_play_counts';
export const RECENT_PLAYLISTS_UPDATED_EVENT = 'spotifree_recent_playlists_updated';
export const PLAYLIST_PLAYS_UPDATED_EVENT = 'spotifree_playlist_plays_updated';

function getStorageKey(prefix = STORAGE_PREFIX): string {
  try {
    const uid = window.localStorage.getItem('spotifree_active_user_id') || 'active';
    return `${prefix}_${uid}`;
  } catch {
    return `${prefix}_active`;
  }
}

export function cleanRecentPlaylistKey(id?: string | null): string {
  return (id || '')
    .replace(/^spotify:(playlist|album|collection):/i, '')
    .split('?')[0]
    .trim();
}

export function getRecentPlaylistTimestamps(): Record<string, number> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(getStorageKey());
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

let monotonicSeq = 0;

/** Records the most recent open/play interaction timestamp for a playlist/context. */
export function recordRecentPlaylistUsage(playlistId?: string | null, timestamp?: number): void {
  const cleanId = cleanRecentPlaylistKey(playlistId);
  if (!cleanId || typeof window === 'undefined') return;
  const now = typeof timestamp === 'number' && Number.isFinite(timestamp)
    ? timestamp
    : Date.now() + (++monotonicSeq % 1000) * 0.001;

  try {
    const map = getRecentPlaylistTimestamps();
    map[cleanId] = now;
    if (playlistId && playlistId !== cleanId) {
      map[playlistId] = now;
    }

    // Keep at most 250 recent entries
    const entries = Object.entries(map);
    if (entries.length > 250) {
      entries.sort((a, b) => Number(b[1]) - Number(a[1]));
      const trimmed: Record<string, number> = {};
      for (const [k, v] of entries.slice(0, 250)) {
        trimmed[k] = Number(v);
      }
      window.localStorage.setItem(getStorageKey(), JSON.stringify(trimmed));
    } else {
      window.localStorage.setItem(getStorageKey(), JSON.stringify(map));
    }
    window.dispatchEvent(new CustomEvent(RECENT_PLAYLISTS_UPDATED_EVENT, { detail: { id: cleanId, ts: now } }));
  } catch {}
}

/** Sorts playlists so the most recently opened/played appear first, preserving original order on ties. */
export function sortPlaylistsByRecentUsage<T extends { id: string; uri?: string }>(
  list: T[],
  timestamps: Record<string, number> = getRecentPlaylistTimestamps()
): T[] {
  return list
    .map((item, idx) => {
      const cleanId = cleanRecentPlaylistKey(item.id);
      const uriClean = cleanRecentPlaylistKey((item as any).uri);
      const ts = Math.max(
        Number(timestamps[item.id] || 0),
        Number(timestamps[cleanId] || 0),
        Number(uriClean ? timestamps[uriClean] || 0 : 0)
      );
      return { item, idx, ts };
    })
    .sort((a, b) => {
      if (a.ts !== b.ts) return b.ts - a.ts;
      return a.idx - b.idx;
    })
    .map((x) => x.item);
}

export function getPlaylistPlayCounts(): Record<string, number> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(getStorageKey(PLAY_COUNTS_PREFIX));
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

/** Increments direct play count for a playlist/context so "most listened" home shortcuts stay live. */
export function recordPlaylistPlayCount(playlistId?: string | null, amount = 1): void {
  const cleanId = cleanRecentPlaylistKey(playlistId);
  if (!cleanId || typeof window === 'undefined') return;
  try {
    const counts = getPlaylistPlayCounts();
    counts[cleanId] = Math.max(0, Number(counts[cleanId] || 0)) + amount;
    if (playlistId && playlistId !== cleanId) {
      counts[playlistId] = Math.max(0, Number(counts[playlistId] || 0)) + amount;
    }
    const entries = Object.entries(counts);
    if (entries.length > 250) {
      entries.sort((a, b) => Number(b[1]) - Number(a[1]));
      window.localStorage.setItem(
        getStorageKey(PLAY_COUNTS_PREFIX),
        JSON.stringify(Object.fromEntries(entries.slice(0, 250)))
      );
    } else {
      window.localStorage.setItem(getStorageKey(PLAY_COUNTS_PREFIX), JSON.stringify(counts));
    }
    window.dispatchEvent(new CustomEvent(PLAYLIST_PLAYS_UPDATED_EVENT, { detail: { id: cleanId } }));
  } catch {}
}
