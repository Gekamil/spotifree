import { getUnofficialReleasesForArtist, normalizeUnofficialKey } from '../data/unofficialReleases.js';

export interface ArtistReleaseItem {
  id: string;
  name: string;
  cover: string | null;
  releaseDate?: string;
  year?: string;
  recordType: 'album' | 'single' | 'ep' | 'compile';
  fans?: number;
  isLatest?: boolean;
  artistName?: string;
  isUnofficial?: boolean;
}

export interface ArtistPlaylistItem {
  id: string;
  name: string;
  image: string | null;
  owner?: string;
  description?: string;
}

export type DiscographyFilter = 'popular' | 'album' | 'single_ep' | 'compile';

export function formatReleaseTypeLabel(recordType: ArtistReleaseItem['recordType'], isUnofficial?: boolean): string {
  if (isUnofficial) {
    return recordType === 'ep' ? 'EP · Inédito' : 'Mixtape · No oficial';
  }
  if (recordType === 'single') return 'Sencillo';
  if (recordType === 'ep') return 'EP';
  if (recordType === 'compile') return 'Recopilatorio';
  return 'Álbum';
}

export function formatDesktopReleaseSubtitle(item: ArtistReleaseItem): string {
  const typeLabel = formatReleaseTypeLabel(item.recordType, item.isUnofficial);
  if (item.isLatest) return `Último lanzamiento • ${typeLabel}`;
  return item.year ? `${item.year} • ${typeLabel}` : typeLabel;
}

export function formatMobileReleaseSubtitle(item: ArtistReleaseItem): string {
  const typeLabel = formatReleaseTypeLabel(item.recordType, item.isUnofficial);
  if (item.isLatest && item.year) return `Último lanzamiento • ${typeLabel} • ${item.year}`;
  if (item.isLatest) return `Último lanzamiento • ${typeLabel}`;
  return item.year ? `${typeLabel} • ${item.year}` : typeLabel;
}

/**
 * Merges unofficial / mixtape releases matching the artist into the discography list
 * without duplicating any official release already returned by Deezer/Spotify.
 */
export function mergeUnofficialArtistDiscography(
  discography: ArtistReleaseItem[],
  artistName: string,
  fallbackCover?: string
): ArtistReleaseItem[] {
  const base = Array.isArray(discography) ? [...discography] : [];
  const unofficial = getUnofficialReleasesForArtist(artistName);
  if (unofficial.length === 0) return base;

  const seenNames = new Set(base.map((d) => normalizeUnofficialKey(d.name)));
  for (const rel of unofficial) {
    const key = normalizeUnofficialKey(rel.name);
    if (seenNames.has(key)) continue;
    seenNames.add(key);
    base.push({
      id: rel.id,
      name: rel.name,
      cover: rel._resolvedCover || fallbackCover || null,
      releaseDate: rel.releaseDate,
      year: rel.year,
      recordType: rel.recordType || 'album',
      fans: rel.fans || 450000,
      artistName: rel.artist,
      isUnofficial: true,
    });
  }
  return base;
}

export function filterAndSortDiscography(
  items: ArtistReleaseItem[],
  filter: DiscographyFilter
): ArtistReleaseItem[] {
  if (!Array.isArray(items) || items.length === 0) return [];
  if (filter === 'popular') {
    return [...items].sort((a, b) => {
      const scoreA = (a.fans || 0) + (a.isLatest ? 50000 : 0) + (a.recordType === 'album' ? 15000 : 0);
      const scoreB = (b.fans || 0) + (b.isLatest ? 50000 : 0) + (b.recordType === 'album' ? 15000 : 0);
      return scoreB - scoreA;
    });
  }
  if (filter === 'album') return items.filter((it) => it.recordType === 'album');
  if (filter === 'single_ep') return items.filter((it) => it.recordType === 'single' || it.recordType === 'ep');
  return items.filter((it) => it.recordType === 'compile');
}
