import { analyzeAudio } from './audioAnalysis';
import { mixStems, type MixLevels, type Parts } from './stemMix';
import wasm from '../../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm?url';

const sr = 44100;
// A bounded, device-local cache of two separated excerpts. The key covers both decoded channels.
async function reuse(audio:Float32Array[],run:()=>Promise<Parts>) {
  const size=audio[0].length;
  const names=['vocals','drums','bass','other'] as const;
  let cache:Cache|undefined, key='';
  try{
    const digest=await crypto.subtle.digest('SHA-256',await new Blob(audio.map(x=>x.slice().buffer)).arrayBuffer());
    key='/__studio/v1/'+Array.from(new Uint8Array(digest),v=>v.toString(16).padStart(2,'0')).join('');
    cache=await caches.open('spotifree-studio');
    const hit=await cache.match(key);
    if(hit && Date.now()-Number(hit.headers.get('x-created'))<86400000){
      const samples=new Float32Array(await hit.arrayBuffer());
      if(samples.length===8*size){
        const result={} as Parts;
        names.forEach((name,i)=>{result[name]=[0,1].map(c=>samples.subarray((2*i+c)*size,(2*i+c+1)*size));});
        return result;
      }
    }
  }catch{ /* Storage is optional in private sessions. */ }
  const parts=await run();
  if(cache && key) try{
    await cache.delete(key);
    const old=await cache.keys();
    for(const entry of old.slice(0,Math.max(0,old.length-1))) await cache.delete(entry);
    const blob=new Blob(names.flatMap(name=>parts[name].map(ch=>ch as Float32Array<ArrayBuffer>)));
    await cache.put(key,new Response(blob,{headers:{'x-created':String(Date.now())}}));
  }catch{ /* Full disk: keep the current mix playable. */ }
  return parts;
}

function excerpt(left:Float32Array,right?:Float32Array,hint?:number) {
  const info = analyzeAudio([left],sr);
  const bpm = info.tempoConfidence >= .55 || !hint ? info.tempo : hint;
  if (!(bpm>=45 && bpm<=240)) throw Error('Tempo');
  const bar = sr*240/bpm;
  // Pick a downbeat inside the song, avoiding silent introductions. Keep inference bounded.
  const length = Math.min(left.length,Math.round(sr*24));
  const beat = Math.round(info.downbeatOffsetSec*sr);
  let start=beat, best=-1;
  for(let i=beat;i<=Math.max(beat,left.length-length);i+=Math.round(bar*2)){
    let energy=0;
    for(let j=i;j<Math.min(left.length,i+length);j+=64) energy+=left[j]**2;
    if(energy>best){ best=energy; start=i; }
  }
  return { bpm, key:info.key, confidence:info.keyConfidence, audio:[left.subarray(start,start+length),(right??left).subarray(start,start+length)] };
}
export async function separatePair(data:{first:Float32Array;second:Float32Array;rightA?:Float32Array;rightB?:Float32Array;tempoA?:number;tempoB?:number;levels?:MixLevels}) {
  if(!data.levels?.karaoke && data.first.length===data.second.length && data.first.every((v,i)=>v===data.second[i])) return;
  const a=excerpt(data.first,data.rightA,data.tempoA);
  const b=data.levels?.karaoke?a:excerpt(data.second,data.rightB,data.tempoB);
  const distance=(12+a.key-b.key)%12;
  if(!data.levels && Math.min(a.confidence,b.confidence)>.72 && ![0,3,5,7,9].includes(distance)) return;
  const ratio=a.bpm/b.bpm;
  if(![.5,1,2].some(x=>Math.max(ratio/x,x/ratio)<=1.06)) return;
  const {default:separate,models}=await import('@audio/neural-separate');
  models.scnet.sha256='cc45b8c37992d258951aad0b0593272d608d36dd33bbafcdd98745594c84be50';
  models.scnet.frames=96;
  models.scnet.segment=94*1024;
  const split=async (audio:Float32Array[]) => {
    const {stems}=await separate(audio,{model:'scnet',sampleRate:sr,device:'wasm',step:.85,
      weights:new URL('/models/',self.location.origin).href,wasmPaths:{wasm:new URL(wasm,self.location.href).href}});
    return stems as Parts;
  };
  const first=await reuse(a.audio,()=>split(a.audio));
  const second=data.levels?.karaoke?first:await reuse(b.audio,()=>split(b.audio));
  return mixStems(first,second,a.bpm,b.bpm,data.levels);
}
