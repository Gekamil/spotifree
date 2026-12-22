import type { Track } from '../types/spotify';

// Cue the official Mix in a separate player. Never load or play a video on
// the active audio deck. Only the ordered video IDs come from this player.
async function mixIds(id: string): Promise<string[]> {
  const Player = (window as any).YT?.Player;
  if (!Player || !/^[\w-]{11}$/.test(id)) return [];
  const host = document.createElement('div');
  host.style.cssText = 'position:fixed;left:-400px;width:320px;height:240px;pointer-events:none';
  host.setAttribute('aria-hidden','true');
  host.inert = true;
  const slot = host.appendChild(document.createElement('div'));
  document.body.appendChild(host);
  let player: any;
  let poll: ReturnType<typeof setInterval> | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await new Promise<string[]>(resolve => {
      timer = setTimeout(() => resolve([]), 7000);
      const list = 'RD' + id;
      player = new Player(slot, {
        width:320, height:240,
        playerVars:{listType:'playlist',list,autoplay:0},
        events:{
          onReady:(e:any)=>{
            e.target.cuePlaylist({list,listType:'playlist'});
            poll = setInterval(()=>{
              const ids: string[] = e.target.getPlaylist?.() || [];
              if (ids.length > 1) resolve([...new Set(ids.filter(v => v !== id && /^[\w-]{11}$/.test(v)))]);
            },200);
          },
          onError:()=>resolve([]),
        },
      });
    });
  } finally {
    clearInterval(poll);
    clearTimeout(timer);
    try { player?.destroy(); } catch {}
    host.remove();
  }
}

export async function youtubeMix(id: string, active: () => boolean): Promise<Track[]> {
  let ids = await mixIds(id);
  if (!ids.length && active()) ids = await mixIds(id);
  const items: Track[] = [];
  for (let i=0; i<Math.min(16,ids.length) && active(); i+=4) {
    const rows = await Promise.all(ids.slice(i,i+4).map(async video => {
      try {
        const url = 'https://www.youtube.com/watch?v=' + video;
        const response = await fetch('https://www.youtube.com/oembed?format=json&url=' + encodeURIComponent(url), {signal:AbortSignal.timeout(3500)});
        if (!response.ok) return;
        const data = await response.json();
        if (!data.title) return;
        return {
          id:'yt-'+video, name:data.title, duration_ms:0,
          artists:[{id:'yt-artist-'+encodeURIComponent(data.author_name || ''),name:data.author_name || 'YouTube'}],
          album:{id:'yt-album-'+video,name:data.title,images:[{url:data.thumbnail_url || 'https://i.ytimg.com/vi/'+video+'/hqdefault.jpg'}]},
        } as Track;
      } catch { return; }
    }));
    for (const row of rows) if (row) items.push(row);
    if (items.length >= 12) break;
  }
  return items;
}
