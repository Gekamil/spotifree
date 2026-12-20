/// <reference lib="webworker" />
import { blendClips } from '../utils/mashupMix';
import { alignInstrumental, analyzeAudio } from '../utils/audioAnalysis';
import { composeMashup } from '../utils/autoMashup';

// Runs the BPM / key / structure analysis off the main thread.
type Alignment = { type: 'align'; a: Float32Array; b: Float32Array; sr: number; start: number; duration: number };
type Mashup = { type: 'mashup'; auto?:boolean;tempoA?:number;tempoB?:number;tags?:string; first: Float32Array; second: Float32Array };
self.onmessage = (e: MessageEvent<Mashup | Alignment | { reqId: number; channels: Float32Array[]; sampleRate: number; detailed?: boolean }>) => {
  if ('type' in e.data) {
    if (e.data.type === 'mashup') {
      const { first, second, tempoA, tempoB, tags, auto } = e.data;
      const duplicate = first.length === second.length && first.every((v,i)=>v===second[i]);
      const mix = duplicate ? undefined : (composeMashup(first,second,44100)
        ?? (auto ? blendClips(first,second,tempoA || 0,tempoB || 0,44100,tags || '') : undefined));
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
