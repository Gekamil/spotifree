import type { Playlist } from '../types/spotify';

/** Removes Spotify URI prefixes and query params from a playlist/entity ID. */
export function cleanSpotifyPlaylistId(id?: string | null): string {
  return (id || '')
    .replace(/^spotify:(playlist|album|artist):/i, '')
    .split('?')[0]
    .trim();
}

/** True for dynamically constructed Spotifree radio playlists (track or artist radio). */
export function isSpotifreeRadioPlaylistId(id?: string | null): boolean {
  const c = cleanSpotifyPlaylistId(id).toLowerCase();
  return (
    c.startsWith('radio-') ||
    c.startsWith('pl-radio-') ||
    c.startsWith('search-radio-')
  );
}

/** True for any Spotifree-generated playlist (daily mixes, radios, editorial/search virtuals, DJ). */
export function isSpotifreeGeneratedPlaylist(
  id?: string | null,
  playlist?: Partial<Playlist> | null
): boolean {
  const c = cleanSpotifyPlaylistId(id).toLowerCase();
  if (!c) return false;
  if (
    c.startsWith('sf-') ||
    c.startsWith('radio-') ||
    c.startsWith('pl-radio-') ||
    c.startsWith('pl-this-is-') ||
    c.startsWith('pl-mix-') ||
    c.startsWith('search-radio-') ||
    c.startsWith('search-pl-') ||
    c.startsWith('search-mix-') ||
    c.startsWith('ai-dj')
  ) {
    return true;
  }
  return (playlist as any)?.owner?.id === 'spotifree';
}

/** True for user-created or locally stored non-Spotify playlists. */
export function isCustomLocalPlaylist(
  id?: string | null,
  playlist?: Partial<Playlist> | null
): boolean {
  const c = cleanSpotifyPlaylistId(id).toLowerCase();
  if (!c) return false;
  if (/^imported-(?:sp-|yt-(?:PL|RD|OLAK5uy_|UU)[a-zA-Z0-9_-]{8,}$)/i.test(c)) return false;
  if (
    c === 'liked-songs' ||
    c === 'tracks' ||
    c.includes('collection:tracks') ||
    c.includes('collection-tracks')
  ) {
    return false;
  }
  return (
    c.startsWith('custom-') ||
    c.startsWith('pl-custom-') ||
    c.startsWith('local-') ||
    c.startsWith('imported-') ||
    Boolean((playlist as any)?.is_custom)
  );
}

/** True only when a playlist has a real remote Spotify playlist/collection backing it. */
export function isRemoteSyncableSpotifyPlaylist(
  id?: string | null,
  playlist?: Partial<Playlist> | null
): boolean {
  const c = cleanSpotifyPlaylistId(id);
  if (!c) return false;
  if (
    c === 'liked-songs' ||
    c === 'tracks' ||
    c.includes('collection:tracks') ||
    c.includes('collection-tracks') ||
    /^imported-sp-/i.test(c)
  ) {
    return true;
  }
  if (isSpotifreeGeneratedPlaylist(c, playlist) || isCustomLocalPlaylist(c, playlist)) {
    return false;
  }
  const lower = c.toLowerCase();
  if (
    lower.startsWith('art-') ||
    lower.startsWith('artist-') ||
    lower.startsWith('alb-') ||
    lower.startsWith('album-') ||
    lower === 'nueva-carpeta' ||
    (playlist as any)?.type === 'artist' ||
    (playlist as any)?.type === 'album'
  ) {
    return false;
  }
  return true;
}

/** Merges synced remote metadata without overwriting existing names/covers with fallback slugs or broken placeholders. */
export function buildPreservedSyncPlaylist(
  original: Partial<Playlist> & { id: string },
  remote: any,
  mergedTracks: any[],
  isImportedSpotify: boolean
): Playlist {
  const cleanId = cleanSpotifyPlaylistId(original.id);
  const remoteName = typeof remote?.name === 'string' ? remote.name.trim() : '';
  const slugFromId = cleanId.replace(/[-_]+/g, ' ').trim().toLowerCase();
  const isSlugOrGenericName =
    !remoteName ||
    remoteName.toLowerCase() === slugFromId ||
    remoteName.toLowerCase() === 'tu biblioteca' ||
    remoteName.toLowerCase() === 'playlist' ||
    remoteName.toLowerCase() === 'lista' ||
    /^radio\s+track\s+/i.test(remoteName) ||
    /^sf\s+/i.test(remoteName);

  const origImg = original.images?.[0]?.url || '';
  const hasOriginalImg = Boolean(origImg && !origImg.includes('liked-songs'));
  const remoteImg = remote?.images?.[0]?.url || '';
  const hasRemoteImg = Boolean(remoteImg && !remoteImg.includes('liked-songs'));

  const remoteOwnerName = remote?.owner?.display_name;
  const resolvedOwner =
    remoteOwnerName && remoteOwnerName !== 'Spotifree' && remoteOwnerName !== 'Spotify'
      ? remote.owner
      : original.owner || remote?.owner;

  const hasUserEditedMetadata = Boolean((original as any)?.custom_metadata_edited);

  return {
    ...(original as Playlist),
    ...(remote || {}),
    id: original.id,
    name: hasUserEditedMetadata
      ? (original.name || (!isSlugOrGenericName ? remoteName : 'Playlist'))
      : (!isSlugOrGenericName ? remoteName : original.name || remoteName || 'Playlist'),
    description: hasUserEditedMetadata
      ? (original.description ?? remote?.description ?? '')
      : (remote?.description || original.description || ''),
    images: hasUserEditedMetadata && original.images
      ? original.images
      : (hasOriginalImg ? (original.images as any) : hasRemoteImg ? remote.images : original.images || []),
    color: remote?.color || original.color,
    owner: resolvedOwner,
    ...(isImportedSpotify || (original as any)?.is_custom ? { is_custom: true } : {}),
    ...(hasUserEditedMetadata ? { custom_metadata_edited: true } : {}),
    tracks: {
      total: Math.max(remote?.tracks?.total || 0, mergedTracks.length),
      items: mergedTracks,
    },
  };
}
