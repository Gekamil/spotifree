import { filterMusicTracksOnly } from '../utils/trackFilter';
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

const cleanId = (id: string) => id.replace(/^spotify:track:/i,'').split('?')[0];
const artist = (t: Track) => (t.artists?.[0]?.name || '').toLowerCase().trim();
const keyOf = (t: Track) => t.name.toLowerCase().trim() + '::' + artist(t);

// Sample across the playlist, rotating each section on refresh. Prefer different
// artists before filling spare slots from a single-artist playlist.
function playlistSeeds(current: Track | null, tracks: Track[], offset: number, previous: Track[]) {
  const pool = tracks.filter(t => t?.id && t.name && !isNotInterested(t) && !isTrackDisliked(t));
  const seeds: Track[] = [];
  const seen = new Set<string>();
  const artists = new Set<string>();
  function add(t: Track) {
    if (seen.has(cleanId(t.id))) return;
    seeds.push(t);
    seen.add(cleanId(t.id));
    artists.add(artist(t));
  }
  if (current && (!tracks.length || (!offset && pool.some(t=>cleanId(t.id) === cleanId(current.id))))) add(current);
  const anchor = seeds[0] ? pool.findIndex(t=>cleanId(t.id) === cleanId(seeds[0].id)) : -1;
  const count = Math.min(4, pool.length);
  for (let section=0; section<count; section++) {
    const base = Math.floor(section*pool.length/count);
    const size = Math.floor((section+1)*pool.length/count) - base;
    if (anchor >= base && anchor < base+size) continue;
    let fallback: Track | undefined;
    for (let i=0; i<size; i++) {
      const t = pool[base+(offset+i)%size];
      if (seen.has(cleanId(t.id))) continue;
      fallback ??= t;
      if (!artists.has(artist(t))) {
        fallback = t;
        break;
      }
    }
    if (fallback) add(fallback);
  }
  // With only one song, follow a second YouTube radio from the last batch.
  if (offset && seeds.length === 1 && previous.length) add(previous[(offset-1)%previous.length]);
  return seeds;
}

export async function playlistRadio(current: Track | null, tracks: Track[], offset: number,
  excludedIds: Set<string>, excludedKeys: Set<string>, active: () => boolean, previous: Track[] = []): Promise<Track[]> {
  const seeds = playlistSeeds(current, tracks, offset, previous);
  if (!seeds.length || !active()) return [];
  const ids = new Set(excludedIds);
  const keys = new Set(excludedKeys);
  function fresh(t: Track) {
    const id = cleanId(t.id);
    const key = keyOf(t);
    const unseen = !ids.has(id) && !keys.has(key);
    ids.add(id);
    keys.add(key);
    return unseen;
  }
  for (const t of tracks) if (t?.id && t.name) fresh(t);
  if (current) fresh(current);
  previous.forEach(fresh);

  async function radio(seed: Track) {
    const engine = typeof window !== 'undefined' ? (window as any).__audioEngine : null;
    let source = seed;
    if (seed !== current && engine?.resolveVideoIdForTrack && !/^(?:yt-)?[\w-]{11}$/.test(seed.id)) {
      const query = [seed.name, seed.artists?.[0]?.name].filter(Boolean).join(' ');
      const video = await engine.resolveVideoIdForTrack(query,seed.id).catch(()=>null);
      if (video && /^[\w-]{11}$/.test(video)) source = {...seed,id:'yt-'+video};
    }
    if (!active()) return [];
    ids.add(cleanId(source.id));
    return filterMusicTracksOnly(await youtubeRadio(source,active,seed === current));
  }
  const groups = await Promise.all(seeds.map(seed => radio(seed).catch(()=>[])));
  if (!active()) return [];
  // Take one result from each radio per round, keeping YouTube's ordering.
  const result: Track[] = [];
  for (let i=0; groups.some(group=>i<group.length) && result.length<8; i++) {
    for (const group of groups) {
      const t = group[i];
      if (t && fresh(t)) result.push({...t,isSmartRecommendation:false});
      if (result.length === 8) break;
    }
  }
  // A small playlist can exhaust all its Mixes. Ask YouTube for related
  // tracks from distinct previous picks, without recycling displayed rows.
  if (!result.length && offset && previous.length) {
    const next = previous.filter(t=>!seeds.some(seed=>seed.id===t.id));
    if (next.length) return playlistRadio(null,next,offset,ids,keys,active,[]);
  }
  return result;
}
