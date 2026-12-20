export const mashupKey = 'spotifree_playlist_mashups';

export function mashupsEnabled() {
  try {
    return window.localStorage.getItem(mashupKey) === 'true';
  } catch {
    return false;
  }
}

export function mashupWav(samples: Float32Array) {
  const size = samples.length * 2;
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
  view.setUint16(22, 1, true);
  view.setUint32(24, 44100, true);
  view.setUint32(28, 88200, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  label(36, 'data');
  view.setUint32(40, size, true);
  for (let i = 0; i < samples.length; i++) view.setInt16(44 + i*2, Math.round(Math.max(-1,Math.min(1,samples[i]))*32767), true);
  return new Blob([bytes], {type:'audio/wav'});
}
