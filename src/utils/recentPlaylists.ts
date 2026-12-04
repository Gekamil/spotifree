const STORAGE_PREFIX = 'spotifree_recent_playlists_ts';
export const RECENT_PLAYLISTS_UPDATED_EVENT = 'spotifree_recent_playlists_updated';

function getStorageKey(): string {
  try {
    const uid = window.localStorage.getItem('spotifree_active_user_id') || 'active';
    return `${STORAGE_PREFIX}_${uid}`;
  } catch {
    return `${STORAGE_PREFIX}_active`;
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
