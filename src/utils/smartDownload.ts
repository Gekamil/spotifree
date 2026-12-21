import { Network } from '@capacitor/network';
import { Capacitor } from '@capacitor/core';
import type { Track } from '../types/spotify';
import { getActiveUserId } from './userStorage';
import { downloadTrackAudio } from './offlineStorage';
import { showGlobalToast } from './globalToast';

let pending = Promise.resolve();
export function scheduleFavorite(track:Track,uid:string) {
  if(track.id.startsWith('local-')) return;
  pending=pending.then(async()=>{
    const connection=(navigator as Navigator & {connection?:{type?:string;saveData?:boolean}}).connection;
    const type=Capacitor.isPluginAvailable('Network') && Capacitor.isNativePlatform()
      ? (await Network.getStatus()).connectionType : connection?.type;
    if(type!=='wifi'||connection?.saveData || !navigator.onLine) return;
    const space=await navigator.storage?.estimate?.();
    if(!space?.quota || space.quota-(space.usage??0)<128*1024*1024) return;
    if(getActiveUserId()!==uid || localStorage.getItem('spotifree_smart_downloads_'+uid)!=='true') return;
    if(!await downloadTrackAudio(track)) showGlobalToast('No se pudo descargar '+track.name);
  }).catch(()=>showGlobalToast('Descarga automática no disponible'));
  return pending;
}
