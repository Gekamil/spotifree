import React, { useEffect, useState } from 'react';

type Info = { limit:number, used:number };
function requestCache(options: {limit?:number, clear?:boolean}): Promise<Info> {
  return new Promise((resolve,reject) => {
    const worker = navigator.serviceWorker?.controller;
    if (!worker) return reject();
    const channel = new MessageChannel();
    const timer = setTimeout(() => { channel.port1.close(); reject(); },4000);
    channel.port1.onmessage = ({data}) => {
      clearTimeout(timer);
      channel.port1.close();
      if (data) resolve(data);
      else reject();
    };
    worker.postMessage({type:'REPLAY_CACHE', ...options},[channel.port2]);
  });
}

export function AudioCacheSettings() {
  const [info,setInfo] = useState<Info>();
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState(false);
  async function update(options: {limit?:number, clear?:boolean} = {}) {
    setBusy(true);
    try { setInfo(await requestCache(options)); setError(false); }
    catch { setError(true); }
    finally { setBusy(false); }
  }
  useEffect(() => {
    const refresh = () => { void update(); };
    refresh();
    navigator.serviceWorker?.addEventListener('controllerchange',refresh);
    return () => navigator.serviceWorker?.removeEventListener('controllerchange',refresh);
  },[]);
  return <section className="rounded-xl bg-[#181818] px-4 py-3.5 text-sm text-white">
    <div className="flex items-center justify-between gap-3">
      <label className="font-semibold" htmlFor="audio-cache-limit">Caché de audio</label>
      {info && <select id="audio-cache-limit" className="bg-[#303030] text-white rounded-lg px-2 py-2"
        disabled={busy} value={info.limit} onChange={e => update({limit:Number(e.target.value)})}>
        <option value="0">Desactivada</option>
        <option value="250">250 MB</option>
        <option value="500">500 MB</option>
        <option value="1000">1 GB</option>
      </select>}
    </div>
    <p className="text-xs text-[#b3b3b3] mt-2">Reutiliza el audio compatible en este dispositivo. Vaciar la caché o desactivarla conserva tus descargas.</p>
    <div className="flex items-center justify-between mt-2 gap-3">
      <span className="text-xs text-[#b3b3b3]" role="status">{error ? 'Caché no disponible' : info ? (info.used/1e6).toLocaleString('es-ES',{maximumFractionDigits:2})+' MB usados' : 'Consultando…'}</span>
      <button type="button" className="font-semibold text-sm py-2 disabled:opacity-50" disabled={busy}
        onClick={() => update(error ? {} : {clear:true})}>{error ? 'Reintentar' : 'Vaciar caché'}</button>
    </div>
  </section>;
}
