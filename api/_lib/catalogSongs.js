const normalize = text => String(text || '').toLowerCase().normalize('NFD')
  .replace(/\p{M}/gu,'').replace(/[^\p{L}\p{N}]+/gu,' ').trim();

export function exactTrack(query, track) {
  const title=normalize(track.name);
  return track.artists?.some(a=>{
    const artist=normalize(a.name);
    return artist && (query===artist || query===artist+' '+title || query===title+' '+artist);
  });
}

export function additionalSongs(query, rows) {
  const q=normalize(query);
  if (!q) return [];
  const songs=new Map();
  for(const row of rows) {
    if(row.type!=='MUSIC_VIDEO_TYPE_ATV' || !row.title || !row.durationSec || !/^[\w-]{11}$/.test(row.videoId)) continue;
    const fields=row.artist.split(/\s*•\s*/).filter(x=>!/^\d+:\d\d$/.test(x));
    if(/^(song|canción)$/i.test(fields[0])) fields.shift();
    const [artist,album]=fields;
    if(!artist) continue;
    const artists=row.credits?.length ? row.credits : [{name:artist,id:'yt-artist-'+encodeURIComponent(artist)}];
    const name=row.title;
    const words=new Set(normalize(name+' '+artist).split(' '));
    if (!q.split(' ').every(w=>words.has(w))) continue;
    const id='yt-'+row.videoId;
    if(!songs.has(id)) songs.set(id,{id,name,artists,duration_ms:row.durationSec*1000,
      album:{id:'yt-album-'+row.videoId,name:album||name,images:row.image?[{url:row.image}]:[]}});
  }
  return [...songs.values()].sort((a,b)=>Number(exactTrack(q,b))-Number(exactTrack(q,a)));
}

export function mergeSongs(query,tracks,artists,rows) {
  const q=normalize(query);
  const key=t=>normalize(t.name)+'|'+normalize(t.artists?.[0]?.name);
  const existing=new Set(tracks.map(key));
  const added=[];
  for(const t of additionalSongs(q,rows)){
    for(const a of t.artists) if(normalize(a.name)===q && !artists.some(x=>normalize(x.name)===q)){
      artists.unshift({...a,images:t.album.images});
    }
    if(existing.has(key(t)) || tracks.some(x=>x.id===t.id)) continue;
    existing.add(key(t));
    added.push(t);
  }
  tracks.push(...added);
  tracks.sort((a,b)=>Number(exactTrack(q,b))-Number(exactTrack(q,a)));
}
