import type { Track } from '../types/spotify';
import { isNotInterested } from '../utils/notInterested';
import { isTrackDisliked } from './labsService';

const pending = new Map<string, Promise<Track[]>>();

async function loadRadio(seed: Track, videoId: string): Promise<Track[]> {
  if (videoId && typeof window !== 'undefined' && (window as any).YT?.Player) {
    const { youtubeMix } = await import('./youtubeMix');
    const picks = await youtubeMix(videoId, () => true).catch(() => []);
    if (picks.length) return picks;
  }
  const params = new URLSearchParams({ title:seed.name, artist:seed.artists?.[0]?.name || '', limit:'25' });
  if (videoId) params.set('videoId', videoId);
  const response = await fetch('/api/audio/recommendations?' + params, {signal:AbortSignal.timeout(16000)});
  if (!response.ok) return [];
  const data = await response.json();
  if (videoId && data.seedVideoId && data.seedVideoId !== videoId) return [];
  return Array.isArray(data.tracks) ? data.tracks : [];
}

// Share only concurrent requests. Each caller checks its own queue or screen
// again when YouTube responds, so refreshing cannot overwrite another song.
export async function youtubeRadio(seed: Track, active: () => boolean, playing = true): Promise<Track[]> {
  const engine = typeof window !== 'undefined' ? (window as any).__audioEngine : null;
  const activeId = () => engine?.currentTrackId === seed.id ? engine.getActiveVideoInfo?.()?.videoId : '';
  const direct = seed.id.replace(/^yt-/, '');
  if (playing && engine && !/^[\w-]{11}$/.test(direct)) {
    for (let i=0; i<30 && active() && !activeId(); i++) await new Promise(resolve=>setTimeout(resolve,200));
  }
  if (!active()) return [];
  const videoId = activeId() || (/^[\w-]{11}$/.test(direct) ? direct : '');
  const key = videoId || 'track:' + seed.id;
  let request = pending.get(key);
  if (!request) {
    request = loadRadio(seed,videoId).catch(()=>[]).finally(()=>pending.delete(key));
    pending.set(key,request);
  }
  const rows = await request;
  if (!active() || (videoId && activeId() && activeId() !== videoId)) return [];
  return rows.filter(t => t?.id && t.name && t.id !== 'yt-'+videoId && !isNotInterested(t) && !isTrackDisliked(t));
}

export async function playlistRadio(current: Track | null, tracks: Track[], offset: number,
  excludedIds: Set<string>, excludedKeys: Set<string>, active: () => boolean): Promise<Track[]> {
  const seed = current || tracks[offset % tracks.length];
  if (!seed) return [];
  const rows = await youtubeRadio(seed,active,Boolean(current));
  const ids = new Set(excludedIds);
  const keys = new Set(excludedKeys);
  const unique = (t: Track) => {
    const id = t.id.replace(/^spotify:track:/i,'').split('?')[0];
    const key = t.name.toLowerCase().trim() + '::' + (t.artists?.[0]?.name || '').toLowerCase().trim();
    const fresh = !ids.has(id) && !keys.has(key);
    ids.add(id);
    keys.add(key);
    return fresh;
  };
  [seed,...tracks].forEach(unique);
  // A suggestion added to a playlist is an ordinary track, not a transient shuffle entry.
  return rows.filter(unique).slice(0,8).map(t=>({...t,isSmartRecommendation:false}));
}
