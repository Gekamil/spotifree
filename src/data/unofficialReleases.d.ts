import type { Playlist, Track } from '../types/spotify';

export interface UnofficialTrackDef {
  name: string;
  durationSec: number;
  extraArtists: string[];
}

export interface UnofficialReleaseDef {
  id: string;
  slug: string;
  name: string;
  artist: string;
  artistAliases: string[];
  year: string;
  releaseDate: string;
  recordType: 'album' | 'ep';
  fans: number;
  searchQuery: string;
  description: string;
  tracks: UnofficialTrackDef[];
  _resolvedCover?: string;
}

export declare const UNOFFICIAL_RELEASES: UnofficialReleaseDef[];
export declare function normalizeUnofficialKey(str?: string): string;
export declare function resolveCanonicalUnofficialId(rawId?: string): string;
export declare function getUnofficialReleasesForArtist(artistName?: string): UnofficialReleaseDef[];
export declare function buildUnofficialTrackObject(release: UnofficialReleaseDef, trackDef: UnofficialTrackDef, index: number, coverUrl?: string): Track;
export declare function buildUnofficialPlaylistObject(release: UnofficialReleaseDef, resolvedCover?: string): Playlist | null;
export declare function getUnofficialReleaseById(rawId?: string): Playlist | null;
export declare function searchUnofficialCatalog(query?: string): {
  albums: Array<{
    id: string;
    name: string;
    artists: Array<{ name: string; id: string }>;
    images: Array<{ url: string }>;
    release_date?: string;
    record_type?: string;
    isUnofficial?: boolean;
  }>;
  playlists: Playlist[];
  tracks: Track[];
  matchedReleases: UnofficialReleaseDef[];
};
