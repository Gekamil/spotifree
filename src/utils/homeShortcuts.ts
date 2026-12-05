import type { Playlist } from '../types/spotify';
import type { ArtistStat, TrackStat } from '../store/useStatsStore';
import { getPlaylistCover } from './playlistCover';
import { cleanRecentPlaylistKey } from './recentPlaylists';
import { resolveVibrantColor } from './spotifyColor';

export interface HomeShortcutCard {
  id: string;
  name: string;
  image: string;
  color: string;
}

export interface ComputeShortcutsInput {
  playlists: Playlist[];
  quickAccessCards?: Array<{ id: string; name: string; image: string; color?: string }>;
  fallbackShortcuts?: Array<{ id: string; name: string; image: string; color?: string }>;
  deletedIds?: Set<string>;
  recentTimestamps?: Record<string, number>;
  playCounts?: Record<string, number>;
  trackStats?: Record<string, TrackStat>;
  artistStats?: Record<string, ArtistStat>;
  limit?: number;
}

function isValidShortcutName(name?: string): boolean {
  const n = (name || '').trim().toLowerCase();
  if (!n) return false;
  if (/^(lista sin t[íi]tulo|untitled playlist|untitled|sin t[íi]tulo)$/i.test(n)) return false;
  if (n.startsWith('lista sin t')) return false;
  return true;
}

/**
 * Computes the top 8 Home shortcut cards dynamically from:
 *  - most listened playlists (direct playlist plays + accumulated track/artist plays),
 *  - most recently played/opened playlists,
 *  - pinned playlists and the user's current library order (so reordering or pinning shifts the grid).
 */
export function computeDynamicHomeShortcuts(input: ComputeShortcutsInput): HomeShortcutCard[] {
  const {
    playlists = [],
    quickAccessCards = [],
    fallbackShortcuts = [],
    deletedIds = new Set<string>(),
    recentTimestamps = {},
    playCounts = {},
    trackStats = {},
    artistStats = {},
    limit = 8,
  } = input;

  // Build ordered recency ranks so recent plays beat stale static lists
  const recencyEntries = Object.entries(recentTimestamps)
    .filter(([, ts]) => Number(ts) > 0)
    .sort(([, a], [, b]) => Number(b) - Number(a));
  const recencyRankMap = new Map<string, number>();
  recencyEntries.forEach(([k], idx) => {
    const ck = cleanRecentPlaylistKey(k);
    if (k && !recencyRankMap.has(k)) recencyRankMap.set(k, idx);
    if (ck && !recencyRankMap.has(ck)) recencyRankMap.set(ck, idx);
  });

  type Candidate = {
    id: string;
    cleanId: string;
    name: string;
    image: string;
    color: string;
    score: number;
    tieOrder: number;
  };

  const candidates = new Map<string, Candidate>();
  let orderCounter = 0;

  const validPlaylists = playlists.filter((p) => {
    if (!p || !p.id || deletedIds.has(p.id)) return false;
    if (p.type === 'folder' || p.id.includes('collection:tracks')) return false;
    return isValidShortcutName(p.name);
  });

  validPlaylists.forEach((p, idx) => {
    const cleanId = cleanRecentPlaylistKey(p.id) || p.id;
    const directPlays = Math.max(
      Number(playCounts[p.id] || 0),
      Number(playCounts[cleanId] || 0)
    );

    // Sum top played tracks inside this playlist (weighted toward actually played playlists/songs)
    const items = Array.isArray(p.tracks?.items) ? p.tracks.items : [];
    let trackPlayScore = 0;
    if (items.length > 0) {
      const perTrackPlays: number[] = [];
      for (const item of items) {
        const tid = (item as any)?.id || (item as any)?.track?.id || '';
        const cTid = cleanRecentPlaylistKey(tid);
        const stat = trackStats[tid] || trackStats[cTid];
        if (stat?.plays) perTrackPlays.push(stat.plays);
      }
      perTrackPlays.sort((a, b) => b - a);
      const topPlaysSum = perTrackPlays.slice(0, 12).reduce((acc, v) => acc + v, 0);
      trackPlayScore = topPlaysSum * 6;
    }

    // Artist playlists get their artist play weight directly from stats
    let artistPlayScore = 0;
    if (p.type === 'artist' || p.id.startsWith('art-') || p.id.startsWith('artist-')) {
      const artKey = (p.name || '').toLowerCase().replace(/[^a-z0-9]/g, '-');
      const aStat = artistStats[artKey];
      if (aStat?.plays) artistPlayScore = aStat.plays * 12;
    }

    const rRank = recencyRankMap.get(p.id) ?? recencyRankMap.get(cleanId);
    const recencyScore = rRank !== undefined ? Math.max(0, 110 - rRank * 12) : 0;

    // Pinned lists + explicit library position ensure reordering/pinning changes the top 8 frame
    const pinScore = (p as any).is_pinned ? 28 : 0;
    const libraryOrderScore = Math.max(0, 48 - idx * 3.5);

    const score = directPlays * 60 + trackPlayScore + artistPlayScore + recencyScore + pinScore + libraryOrderScore;

    candidates.set(cleanId, {
      id: p.id,
      cleanId,
      name: p.name,
      image: getPlaylistCover(p),
      color: resolveVibrantColor(p.id, p.name, (p as any).color),
      score,
      tieOrder: orderCounter++,
    });
  });

  // Merge quickAccessCards from session extraction (lower baseline than played/pinned library lists)
  quickAccessCards.forEach((q, idx) => {
    if (!q || !q.id || deletedIds.has(q.id) || !isValidShortcutName(q.name)) return;
    const cleanId = cleanRecentPlaylistKey(q.id) || q.id;
    const existing = candidates.get(cleanId);
    if (existing) {
      if (!existing.image && q.image) existing.image = q.image;
      return;
    }
    const directPlays = Math.max(Number(playCounts[q.id] || 0), Number(playCounts[cleanId] || 0));
    const rRank = recencyRankMap.get(q.id) ?? recencyRankMap.get(cleanId);
    const recencyScore = rRank !== undefined ? Math.max(0, 110 - rRank * 12) : 0;
    const score = directPlays * 60 + recencyScore + Math.max(0, 20 - idx * 2.5);
    candidates.set(cleanId, {
      id: q.id,
      cleanId,
      name: q.name,
      image: q.image || '',
      color: resolveVibrantColor(q.id, q.name, q.color),
      score,
      tieOrder: orderCounter++,
    });
  });

  if (candidates.size < limit) {
    fallbackShortcuts.forEach((f, idx) => {
      if (!f || !f.id || deletedIds.has(f.id) || !isValidShortcutName(f.name)) return;
      const cleanId = cleanRecentPlaylistKey(f.id) || f.id;
      if (candidates.has(cleanId)) return;
      candidates.set(cleanId, {
        id: f.id,
        cleanId,
        name: f.name,
        image: f.image || '',
        color: resolveVibrantColor(f.id, f.name, f.color),
        score: -10 - idx,
        tieOrder: orderCounter++,
      });
    });
  }

  return Array.from(candidates.values())
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return a.tieOrder - b.tieOrder;
    })
    .slice(0, limit)
    .map(({ id, name, image, color }) => ({ id, name, image, color }));
}
