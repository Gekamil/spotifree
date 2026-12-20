export const mashupKey = 'spotifree_playlist_mashups';

export function mashupsEnabled() {
  try {
    return window.localStorage.getItem(mashupKey) === 'true';
  } catch {
    return false;
  }
}

const changed = 'spotifree:mashups-changed';
export function setMashupsEnabled(value:boolean) {
  window.localStorage.setItem(mashupKey,String(value));
  window.dispatchEvent(new Event(changed));
}

export function subscribeMashups(fn:()=>void) {
  const sync=(e:StorageEvent)=>{ if (!e.key || e.key===mashupKey) fn(); };
  window.addEventListener(changed,fn);
  window.addEventListener('storage',sync);
  return ()=>{
    window.removeEventListener(changed,fn);
    window.removeEventListener('storage',sync);
  };
}

export function mashupWav(samples: Float32Array, right?: Float32Array) {
  const stride = right ? 4 : 2;
  const size = samples.length * stride;
  const bytes = new ArrayBuffer(size + 44);
  const view = new DataView(bytes);
  const label = (offset: number, value: string) => {
    for (let i = 0; i < value.length; i++) view.setUint8(offset + i, value.charCodeAt(i));
  };
  label(0, 'RIFF');
  view.setUint32(4, size + 36, true);
  label(8, 'WAVEfmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, stride / 2, true);
  view.setUint32(24, 44100, true);
  view.setUint32(28, 44100 * stride, true);
  view.setUint16(32, stride, true);
  view.setUint16(34, 16, true);
  label(36, 'data');
  view.setUint32(40, size, true);
  const pcm = (x: number) => Math.round(Math.max(-1,Math.min(1,x))*32767);
  for (let i=0; i<samples.length; i++) {
    view.setInt16(44 + i*stride, pcm(samples[i]), true);
    if (right) view.setInt16(46 + i*stride, pcm(right[i]), true);
  }
  return new Blob([bytes], {type:'audio/wav'});
}
