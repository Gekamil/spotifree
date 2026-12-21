import type { Playlist, Track } from '../types/spotify';
export type RoomList={id:string;name:string;total:number};
export type RoomPage={lists:RoomList[];songs:Track[];list:string;offset:number;total:number;more:boolean;shared:boolean};
const clean=(v:unknown)=>typeof v==='string'?v.trim().slice(0,160):'';
const eligible=(id:string)=>!!id && !/^(?:local-|blob:|file:|data:|https?:|spotify-dj$)/i.test(id);
export function roomTrack(raw:Track):Track[] {
  const id=clean(raw?.id),name=clean(raw?.name);
  if(!eligible(id)||!name||!Array.isArray(raw?.artists)) return [];
  const artists=raw.artists.slice(0,5).map(a=>({id:clean(a?.id),name:clean(a?.name)}));
  const cover=raw.album?.images?.[0]?.url;
  const images=typeof cover==='string' && /^https:\/\/(?:i\.scdn\.co|i\.ytimg\.com|yt3\.googleusercontent\.com|[a-z0-9-]+\.dzcdn\.net|[a-z0-9-]+\.mzstatic\.com)\//i.test(cover) && cover.length<400 ? [{url:cover}] : [];
  return [{id,name,artists,duration_ms:Math.max(0,Number(raw.duration_ms)||0),
    album:{id:clean(raw.album?.id),name:clean(raw.album?.name),images}} as Track];
}
export function libraryPage(playlists:Playlist[],queue:Track[],shared:boolean,list:string,offset:number):RoomPage{
  const available=shared?playlists.filter(p=>p?.id && eligible(p.id) && !p.is_folder && !['folder','artist'].includes(p.type||'')
    && !(p as any).is_private && (p as any).public!==false && !(p as any).isPrivate):[];
  const page=Number.isSafeInteger(offset)&&offset>0?offset:0;
  const playlist=available.find(p=>p.id===list);
  const items=list==='@queue'?queue:playlist?.tracks?.items??[];
  const size=20;
  const lists=!list?available.slice(page,page+size).map(p=>({id:clean(p.id),name:clean(p.name),total:p.tracks?.total||0})):[];
  const songs=list?items.slice(page,page+size).flatMap(t=>roomTrack((t as Track & {track?:Track})?.track??t)):[];
  const total=list?items.length:available.length;
  return {list,offset:page,lists,songs,total,more:page+size<total,shared};
}
