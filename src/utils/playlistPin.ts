import { useSpotifyDataStore } from '../store/useSpotifyDataStore';

/**
 * Toggles is_pinned on a library playlist across Zustand, user storage, extracted session cache,
 * and cloud account sync. Returns the resulting pinned boolean.
 */
export function togglePlaylistPin(playlistId: string, explicitNext?: boolean): boolean {
  if (!playlistId) return false;
  const st = useSpotifyDataStore.getState();
  const cleanId = playlistId.replace(/^spotify:(playlist|album):/i, '').split('?')[0].trim();
  const target =
    st.playlists.find((p) => p.id === playlistId || p.id === cleanId) ||
    st.playlistDetailsCache[playlistId] ||
    st.playlistDetailsCache[cleanId];
  const nextPinned = explicitNext !== undefined ? explicitNext : !Boolean((target as any)?.is_pinned);

  st.updatePlaylist(target?.id || playlistId, { is_pinned: nextPinned } as any);

  if (typeof window !== 'undefined') {
    try {
      const savedRaw = window.localStorage.getItem('spotify_extracted_session');
      if (savedRaw) {
        const parsed = JSON.parse(savedRaw);
        if (Array.isArray(parsed.playlists)) {
          parsed.playlists = parsed.playlists.map((p: any) =>
            p.id === playlistId || p.id === cleanId ? { ...p, is_pinned: nextPinned } : p
          );
          window.localStorage.setItem('spotify_extracted_session', JSON.stringify(parsed));
        }
      }
    } catch {}
  }

  return nextPinned;
}
