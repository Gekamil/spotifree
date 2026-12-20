type Song = {id:string; name:string; artists?:{name:string}[]; duration_ms?:number};
const key = (t:Song) => JSON.stringify([t.id,t.name,t.artists?.[0]?.name,t.duration_ms]);
const storageKey = 'spotifree.playable.v1';
type Entry = [string,string,number];

// Pointer, queue and play often consult the same list within one frame.
let snapshot: string | null = null;
let parsed: Entry[] = [];
function entries(): Entry[] {
  try {
    const now=Date.now();
    const raw = localStorage.getItem(storageKey) || '[]';
    if (snapshot !== raw) {
      parsed = JSON.parse(raw).filter((e:Entry) =>
        Array.isArray(e) && /^[\w-]{11}$/.test(e[1]) && Number.isFinite(e[2]));
      snapshot = raw;
    }
    return parsed.filter(e => e[2] > now);
  } catch { return []; }
}

export function rememberPlayable(track:Song,id:string|null) {
  try {
    const sig=key(track);
    const rows=entries().filter(([k])=>k!==sig);
    if (id) rows.unshift([sig,id,Date.now()+7*86400000]);
    localStorage.setItem(storageKey,JSON.stringify(rows.slice(0,256)));
  } catch { /* private browsing or quota */ }
}

export function savedPlayback(track:Song) {
  return entries().find(([k])=>k===key(track))?.[1];
}

export async function choosePlayback(track:Song, failed:Set<string>,
  ranked:()=>Promise<string|undefined>, resolve:()=>Promise<string|null>, grace=850) {
  const saved=savedPlayback(track);
  if (saved && !failed.has(saved)) return saved;
  if (saved) rememberPlayable(track,null);
  const valid=(id?:string|null)=>id && !failed.has(id) ? id : null;
  const first=ranked().then(valid,()=>null);
  let timer:ReturnType<typeof setTimeout> | undefined;
  const delay=new Promise<null>(r=>{ timer=setTimeout(()=>r(null),grace); });
  const result=await Promise.race([first,delay]);
  clearTimeout(timer);
  if (result) return result;
  const fallback=resolve().then(valid,()=>null);
  return await Promise.race([first,fallback]) || await first || await fallback;
}
