/// <reference lib="webworker" />
import { alignInstrumental, analyzeAudio } from '../utils/audioAnalysis';
import { composeMashup } from '../utils/autoMashup';

// Runs the BPM / key / structure analysis off the main thread.
type Alignment = { type: 'align'; a: Float32Array; b: Float32Array; sr: number; start: number; duration: number };
type Mashup = { type: 'mashup'; auto?:boolean;tempoA?:number;tempoB?:number;tags?:string; first: Float32Array; second: Float32Array };
// A conservative fallback when the long arrangement has too few phrases.
function overlap(m:Mashup) {
  const {first:a,second:b,tempoA:x,tempoB:y}=m;
  if(!m.auto || !x || !y || !a.length || !b.length) return;
  const rate= Math.abs(x/y-1)<0.035 ? x/y : 1;
  const gentle=/lo[ -]?fi|ambient/i.test(m.tags||'') || x<100;
  const bars=gentle?8:x>=135 || /rock|punk|metal/i.test(m.tags||'')?2:4;
  const n=Math.floor(Math.min(22050*240*bars/x,a.length/3,b.length/3));
  if(n<22050) return;
  const output=new Float32Array(a.length+b.length-n);
  output.set(a.subarray(0,a.length-n));
  for(let i=0;i<n;i++){
    const p=i/n, angle=p*Math.PI/2;
    const pos=i+(rate-1)*i*(1-p);
    const k=Math.floor(pos), sample=b[k]+(b[k+1]-b[k])*(pos-k);
    const sum=a[a.length-n+i]*Math.cos(angle)+sample*Math.sin(angle);
    output[a.length-n+i]=Math.max(-1,Math.min(1,sum/(1+0.32*Math.sin(Math.PI*p))));
  }
  output.set(b.subarray(n),a.length);
  return {output};
}
self.onmessage = (e: MessageEvent<Mashup | Alignment | { reqId: number; channels: Float32Array[]; sampleRate: number; detailed?: boolean }>) => {
  if ('type' in e.data) {
    if (e.data.type === 'mashup') {
      const mix = composeMashup(e.data.first, e.data.second) ?? overlap(e.data);
      (self as unknown as Worker).postMessage(mix, mix ? [mix.output.buffer] : []);
      return;
    }
    const { a, b, sr, start, duration } = e.data;
    (self as unknown as Worker).postMessage({ shift: alignInstrumental(a, b, sr, start, duration) });
    return;
  }
  const { reqId, channels, sampleRate } = e.data;
  try {
    const result = analyzeAudio(channels, sampleRate, e.data.detailed);
    (self as unknown as Worker).postMessage({ reqId, result });
  } catch (err) {
    (self as unknown as Worker).postMessage({ reqId, error: String(err) });
  }
};
