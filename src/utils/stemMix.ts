import { stretch, master } from './mashupMix.ts';
export type Parts = Record<'vocals'|'bass'|'drums'|'other', Float32Array[]>;
export type MixLevels = { voice: number; drums: number; bass: number; other: number; reverse: boolean; alternate: boolean; karaoke?:boolean };
export const defaults: MixLevels = { voice: 1, drums: 1, bass: 1, other: 1, reverse: false, alternate: true };
const sr = 44100;
function rms(samples: Float32Array) {
  let sum = 0;
  for (const v of samples) sum += v*v;
  return Math.sqrt(sum / samples.length);
}
export function mixStems(a: Parts,b: Parts,x: number,y: number,options = defaults) {
  if (!(x>=45 && y>=45 && x<=240 && y<=240)) return;
  if (x/y>1.8) y*=2;
  else if (y/x>1.8) x*=2;
  if (Math.max(x/y,y/x)>1.06) return;
  const bpm = Math.sqrt(x*y);
  const bar = sr*240/bpm;
  const bars = Math.floor(Math.min(a.vocals[0].length*x,b.vocals[0].length*y)/(240*sr));
  if (bars < 2) return;
  const n = Math.floor(bar*bars);
  const levels = (v:number)=> Math.max(0,Math.min(v,1.3));
  const channels = [new Float32Array(n),new Float32Array(n)];
  const change = Math.round(bar*Math.floor(bars/2));
  const fade = Math.round(sr*.08);
  const render = (swap:boolean,from:number,to:number) => {
    const singer = swap ? b : a, band = swap ? a : b;
    const vocalRate = bpm/(swap ? y : x), bandRate = bpm/(swap ? x : y);
    const length=to-from;
    const backing=band.bass.map((channel,c)=>{
      const result=new Float32Array(channel.length);
      for(let i=0;i<channel.length;i++) result[i]=channel[i]*levels(options.bass)
        +band.drums[c][i]*levels(options.drums)+band.other[c][i]*levels(options.other);
      return result;
    });
    const align=(channels:Float32Array[],rate:number)=>{
      const right=new Float32Array(length);
      const left=stretch(channels[0],Math.round(from*rate),rate,length,sr,channels[1],right);
      return [left,right];
    };
    const voice=align(singer.vocals,vocalRate), music=align(backing,bandRate);
    const v=Math.max(...voice.map(rms)),m=Math.max(...music.map(rms));
    if (!(v>.003 && m>.003)) return false;
    const voiceGain=Math.min(4,.085/v)*levels(options.voice);
    const musicGain=Math.min(4,.095/m);
    // A linked stereo envelope makes room for syllables without boosting the master.
    let envelope=0;
    for(let i=from;i<to;i++) {
      const amplitude=Math.max(Math.abs(voice[0][i-from]),Math.abs(voice[1][i-from]))*voiceGain;
      envelope+=(amplitude-envelope)*(amplitude > envelope ? .003 : .00015);
      const duck=1-Math.min(.14,envelope*.8);
      for(let c=0;c<2;c++) {
        const gain=Math.min(1,from?(i-from)/fade:1,to<n?(to-i)/fade:1);
        channels[c][i]+=gain*(voice[c][i-from]*voiceGain+music[c][i-from]*musicGain*duck);
      }
    }
    return true;
  };
  if (!options.karaoke && options.alternate && bars>=4) {
    if (!render(options.reverse,0,change+fade) || !render(!options.reverse,change,n)) return;
  } else if (!render(options.reverse,0,n)) return;
  const [mid,side] = channels;
  for(let i=0;i<n;i++) {
    const left=mid[i], right=side[i];
    mid[i]=(left+right)*.5;
    side[i]=(left-right)*.5;
  }
  if(master(mid,sr,side)) return {output:mid,right:side};
}
