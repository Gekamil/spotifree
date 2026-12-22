import { useEffect, useMemo } from 'react';
import { useSpotifyDataStore, type DynamicShelf } from '../store/useSpotifyDataStore';

const remoteShelves = new Set(['shelf-daily-recommendations','shelf-community-youtube',
  'shelf-global-hits','shelf-top-charts','shelf-french-hits','shelf-popular-playlists']);

export function useHomePlaylists(shelves: DynamicShelf[]) {
  const cache = useSpotifyDataStore(s=>s.playlistDetailsCache);
  const account = useSpotifyDataStore(s=>s.user?.id);
  const ids = [...new Set(shelves.filter(s=>remoteShelves.has(s.id))
    .flatMap(s=>s.cards.map(c=>c.id).filter(id=>/^(?:[a-zA-Z0-9]{22}|dz-(?:pl-)?[0-9]+)$/.test(id)).slice(0,4)))].join(',');
  useEffect(()=>{
    const controller = new AbortController();
    const pending = ids.split(',').filter(Boolean);
    const worker = async () => {
      while (pending.length && !controller.signal.aborted) {
        const id = pending.shift()!;
        if (useSpotifyDataStore.getState().playlistDetailsCache[id]?.tracks?.items?.length) continue;
        const request = new AbortController();
        const abort = () => request.abort();
        controller.signal.addEventListener('abort',abort);
        const timer = setTimeout(abort,7000);
        try {
          const res = await fetch('/api/spotify/playlist/'+encodeURIComponent(id), {signal:request.signal});
          if (!res.ok) continue;
          const playlist = await res.json();
          const items = playlist?.tracks?.items;
          if (!Array.isArray(items) || !items.length || !items.every(t=>t?.id && t.name)) continue;
          if (controller.signal.aborted || useSpotifyDataStore.getState().user?.id!==account) return;
          // Keep the public preview in memory without saving it to the user's library.
          useSpotifyDataStore.setState(s=>s.playlistDetailsCache[id]?.tracks?.items?.length ? s : ({
            playlistDetailsCache:{...s.playlistDetailsCache,[id]:{...playlist,id}}
          }));
        } catch { /* Leave unavailable public playlists out of Home. */ }
        finally { clearTimeout(timer); controller.signal.removeEventListener('abort',abort); }
      }
    };
    void worker();
    void worker();
    return ()=>controller.abort();
  },[ids,account]);
  return useMemo(()=>shelves.map(s=>remoteShelves.has(s.id) ? {...s,cards:s.cards
    .filter(c=>cache[c.id]?.tracks?.items?.length)
    .map(c=>({...c,title:cache[c.id]?.name || c.title}))} : s).filter(s=>s.cards.length),[cache,shelves]);
}
