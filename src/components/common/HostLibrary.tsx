import { useEffect, useState } from 'react';
import { requestLibrary,useSharedSessionStore } from '../../services/sharedSessionService';
import { usePlayerStore } from '../../store/usePlayerStore';
import { fetchPlaylistDetails } from '../../services/spotifyApi';
import type {Track} from '../../types/spotify';

export function useViewingHost(){
  return useSharedSessionStore(s=>s.isInSession&&!s.isHost&&s.libraryViewMode==='host');
}
export function HostLibrary(){
  const page=useSharedSessionStore(s=>s.hostPage);
  const name=useSharedSessionStore(s=>s.hostName);
  const mine=useSharedSessionStore(s=>s.setLibraryViewMode);
  const [title,setTitle]=useState('');
  const [catalog,setCatalog]=useState<Track[]>();
  const [filter,setFilter]=useState('');
  const list=page?.list||'',offset=page?.offset||0;
  useEffect(()=>{
    const refresh=()=>{if(!document.hidden) requestLibrary(list,offset);};
    refresh();
    const timer=setInterval(refresh,page?10000:3000);
    return ()=>clearInterval(timer);
  },[list,offset,!!page]);
  const lookup=!!page && list!=='@queue' && page.shared && !page.total && /^[a-zA-Z0-9]{22}$/.test(list);
  useEffect(()=>{
    let active=true;
    setCatalog(undefined);
    if(lookup) void fetchPlaylistDetails(list).then(p=>{
      if(active)setCatalog(p?.tracks?.items||[]);
    }).catch(()=>{if(active)setCatalog([]);});
    return ()=>{active=false;};
  },[lookup,list]);
  const songs=lookup?catalog??[]:page?.songs??[];
  const matches=(value:string)=>value.toLowerCase().includes(filter.trim().toLowerCase());
  const row='block w-full text-left py-3 px-2 rounded-lg hover:bg-white/10';
  return <section className="p-3 text-white">
    <div className="flex items-center justify-between gap-2">
      <h2 className="truncate text-lg font-bold">Biblioteca de {name}</h2>
      <button onClick={()=>mine('my')} className="shrink-0 rounded-full bg-white/10 px-3 py-2 text-xs">La mía</button>
    </div>
    {!page?<p role="status" className="mt-4 text-sm text-white/70">Esperando conexión directa con {name}…</p>:<>
      {list?<button className={row} onClick={()=>{setFilter('');requestLibrary();}}>‹ Volver · {list==='@queue'?'Cola':title}</button>
        :<button className={row+' text-[#1ed760]'} onClick={()=>{setFilter('');requestLibrary('@queue');}}>Ver cola del anfitrión</button>}
      {!list && !page.shared && <p className="text-sm text-white/70">El anfitrión puede activar «Compartir mis listas» en la sesión.</p>}
      {(songs.length>0 || page.lists.length>0) && <input className="my-2 w-full rounded-md bg-white/10 p-2 text-sm" placeholder="Filtrar esta página" aria-label="Filtrar esta página" value={filter} onChange={e=>setFilter(e.target.value)}/>}
      {page.lists.filter(p=>matches(p.name)).map(p=><button key={p.id} className={row} onClick={()=>{setFilter('');setTitle(p.name);requestLibrary(p.id);}}>
        <span className="block truncate font-semibold">{p.name}</span><span className="text-xs text-white/60">{p.total} canciones</span>
      </button>)}
      {!list && page.shared && !page.lists.length && <p>No hay listas compartidas.</p>}
      {list && !songs.length && <p className="text-sm text-white/70">{lookup&&!catalog?'Cargando…':list==='@queue'?'La cola está vacía.':'No hay canciones disponibles. Abre la lista en el dispositivo anfitrión para cargarla.'}</p>}
      {songs.map((song,i)=>matches(song.name+' '+song.artists.map(a=>a.name).join(' ')) &&
        <button key={song.id+i} className={row} onClick={()=>usePlayerStore.getState().playTrack(song,songs)}>
          <span className="block truncate font-semibold">{song.name}</span>
          <span className="block truncate text-xs text-white/60">{song.artists.map(a=>a.name).join(', ')}</span>
        </button>)}
      <div className="flex justify-between gap-3 text-sm text-[#1ed760]">
        {offset>0 && <button className="py-3" onClick={()=>{setFilter('');requestLibrary(list,offset-20);}}>Anterior</button>}
        {page.more && <button className="py-3" onClick={()=>{setFilter('');requestLibrary(list,offset+20);}}>Siguiente</button>}
      </div>
    </>}
  </section>;
}
