import {useEffect,useState} from 'react';
import {fetchTrackCanvas} from '../../services/spotifyApi';
import type {Track} from '../../types/spotify';

export function mixSources(track?: Track|null) {
  return (track as (Track & {djSources?:Track[]})|null)?.djSources;
}

export function MashupArtwork({track,video=false}:{track:Track;video?:boolean}) {
  const sources=mixSources(track);
  const [side,setSide]=useState(0);
  const [clips,setClips]=useState<(string|null)[]>([]);
  useEffect(()=>{
    if(!sources) return;
    let active=true;
    const timer=setInterval(()=>setSide(i=>1-i),6500);
    if(video && localStorage.getItem('spotifree_hide_canvas')!=='true'){
      sources.forEach((s,i)=>{
        void fetchTrackCanvas(s.id,s.name,s.artists?.[0]?.name).then(url=>{
          if(active && url) setClips(prev=>{const next=[...prev];next[i]=url;return next;});
        }).catch(()=>{});
      });
    }
    return ()=>{active=false;clearInterval(timer);};
  },[sources,video]);
  return <div className="relative w-full h-full overflow-hidden pointer-events-none">
    {sources?.map((s,i)=><div key={s.id} className="absolute inset-0" style={{opacity:i===side?1:0,transition:'opacity 900ms ease-in-out'}}>
      <img src={s.album?.images?.[0]?.url || sources[1-i]?.album?.images?.[0]?.url} alt={s.name} className="w-full h-full object-cover"/>
      {clips[i] && <video src={clips[i]!} className="absolute inset-0 w-full h-full object-cover" muted loop playsInline autoPlay
        onError={e=>{e.currentTarget.style.display='none';}}/>}
    </div>)}
  </div>;
}
