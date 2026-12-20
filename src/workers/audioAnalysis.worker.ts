/// <reference lib="webworker" />
import { mashupWav } from '../utils/mashupSettings';
import { blendClips } from '../utils/mashupMix';
import { alignInstrumental, analyzeAudio } from '../utils/audioAnalysis';
import { composeMashup } from '../utils/autoMashup';

// Runs the BPM / key / structure analysis off the main thread.
type Alignment = { type: 'align'; a: Float32Array; b: Float32Array; sr: number; start: number; duration: number };
type Mashup = { type: 'mashup'; rightA?: Float32Array; rightB?: Float32Array; auto?:boolean;tempoA?:number;tempoB?:number;tags?:string; first: Float32Array; second: Float32Array };
self.onmessage = (e: MessageEvent<Mashup | Alignment | { reqId: number; channels: Float32Array[]; sampleRate: number; detailed?: boolean }>) => {
  if ('type' in e.data) {
    if (e.data.type === 'mashup') {
      const { first, second, tempoA, tempoB, tags, auto } = e.data;
      // Convert the transferred channels in place, keeping the UI thread free.
      const split = (mid: Float32Array, side?: Float32Array) => {
        if (!side) return;
        for (let i=0;i<mid.length;i++) {
          const left = mid[i], right = side[i];
          mid[i] = (left+right)*.5;
          side[i] = (left-right)*.5;
        }
      };
      const {rightA, rightB} = e.data;
      split(first,rightA);
      split(second,rightB);
      const duplicate = first.length === second.length && first.every((v,i)=>v===second[i]);
      const mix = duplicate ? undefined : (composeMashup(first,second,44100,rightA,rightB)
        ?? (auto ? blendClips(first,second,tempoA || 0,tempoB || 0,44100,tags || '',rightA,rightB) : undefined));
      (self as unknown as Worker).postMessage(mix ? {
        length: mix.output.length, blob: mashupWav(mix.output, mix.right),
      } : null);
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
