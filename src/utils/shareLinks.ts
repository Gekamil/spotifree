import { Capacitor } from '@capacitor/core';

export const PUBLIC_SPOTIFREE_ORIGIN = 'https://spotifreeweb.vercel.app';

/**
 * Resolves a shareable public HTTP(S) origin so links copied from web, desktop PWA,
 * or Android Capacitor builds always open the real Spotifree app.
 */
export function getPublicAppOrigin(): string {
  if (typeof window === 'undefined') return PUBLIC_SPOTIFREE_ORIGIN;
  try {
    const origin = window.location?.origin || '';
    const hostname = window.location?.hostname || '';
    const isNative = Capacitor.isNativePlatform();
    const isLocalCapacitorShell =
      (hostname === 'localhost' || hostname === '127.0.0.1') && !window.location?.port;
    if (
      isNative ||
      !origin ||
      origin === 'null' ||
      origin.startsWith('capacitor://') ||
      origin.startsWith('file://') ||
      isLocalCapacitorShell
    ) {
      return PUBLIC_SPOTIFREE_ORIGIN;
    }
    return origin;
  } catch {
    return PUBLIC_SPOTIFREE_ORIGIN;
  }
}

export function cleanPlaylistShareId(playlistId?: string | null): string {
  return (playlistId || '')
    .replace(/^spotify:(playlist|album):/i, '')
    .split('?')[0]
    .trim();
}

export function cleanTrackShareId(trackId?: string | null): string {
  return (trackId || '')
    .replace(/^spotify:track:/i, '')
    .replace(/^(track-|sp-)/, '')
    .split('?')[0]
    .trim();
}

export function buildPlaylistShareUrl(playlistId: string, shareCode?: string | null): string {
  const cleanPl = cleanPlaylistShareId(playlistId);
  const origin = getPublicAppOrigin();
  if (!cleanPl) return origin;
  const params = new URLSearchParams({ playlist: cleanPl });
  if (shareCode) params.set('share', shareCode);
  return `${origin}/?${params.toString()}`;
}

export function buildTrackShareUrl(trackId: string, playlistId?: string | null): string {
  const cleanTrack = cleanTrackShareId(trackId);
  const cleanPl = cleanPlaylistShareId(playlistId);
  const origin = getPublicAppOrigin();
  const params = new URLSearchParams();
  if (cleanTrack) params.set('track', cleanTrack);
  if (cleanPl) params.set('playlist', cleanPl);
  const qs = params.toString();
  return qs ? `${origin}/?${qs}` : origin;
}

export function buildArtistShareUrl(artistIdOrName: string): string {
  const clean = (artistIdOrName || '').replace(/^spotify:artist:/i, '').split('?')[0].trim();
  const origin = getPublicAppOrigin();
  return clean ? `${origin}/?artist=${encodeURIComponent(clean)}` : origin;
}
