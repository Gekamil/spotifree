import type { Playlist, Track } from '../types/spotify';

// Retry public playlist IDs without a stale Spotify session. Never send a
// private collection, local mix or imported YouTube list to a different source.
export async function loadPlaylistTracks(rawId: string, headers: Record<string, string>, signal: AbortSignal): Promise<Playlist | null> {
  const id = rawId.replace(/^spotify:playlist:/i, '').split('?')[0];
  const retryPublic = /^[a-zA-Z0-9]{22}$/.test(id) && Object.keys(headers).length > 0;
  const request = async (auth: Record<string, string>, requestSignal: AbortSignal) => {
    try {
      const response = await fetch('/api/spotify/playlist/' + encodeURIComponent(id) + '?refresh=1', {
        headers: auth, signal: requestSignal,
      });
      if (!response.ok) return null;
      const data = await response.json();
      const page = data?.tracks?.items?.length ? data.tracks : data?.items ?? data?.tracks;
      const rows = Array.isArray(page) ? page : page?.items;
      if (!Array.isArray(rows)) return null;
      const items: Track[] = rows.map(row => row?.track ?? row?.item ?? row)
        .filter(track => track?.id && track.name);
      if (!items.length && id !== 'collection-tracks') return null;
      return { ...data, id, tracks: { ...(Array.isArray(page) ? {} : page), items, total: Math.max(page.total || 0, items.length) } };
    } catch { return null; }
  };
  if (!retryPublic) return request(headers, signal);
  const primary = new AbortController();
  const abort = () => primary.abort();
  if (signal.aborted) return null;
  signal.addEventListener('abort', abort);
  const timer = setTimeout(abort, 8500);
  try {
    const data = await request(headers, primary.signal);
    if (data || signal.aborted) return data;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', abort);
  }
  return request({}, signal);
}
