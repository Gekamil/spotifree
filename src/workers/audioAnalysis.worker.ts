/// <reference lib="webworker" />
import { mashupWav } from '../utils/mashupSettings';
import { separatePair } from '../utils/separatePair';
import type { MixLevels } from '../utils/stemMix';
import { alignInstrumental, analyzeAudio } from '../utils/audioAnalysis';


// Runs the BPM / key / structure analysis off the main thread.
type Alignment = { type: 'align'; a: Float32Array; b: Float32Array; sr: number; start: number; duration: number };
type Mashup = { levels?: MixLevels; type: 'mashup'; rightA?: Float32Array; rightB?: Float32Array; auto?:boolean;tempoA?:number;tempoB?:number;tags?:string; first: Float32Array; second: Float32Array };
self.onmessage = async (e: MessageEvent<Mashup | Alignment | { reqId: number; channels: Float32Array[]; sampleRate: number; detailed?: boolean }>) => {
  if ('type' in e.data) {
    if (e.data.type === 'mashup') {
      const mix = await separatePair(e.data).catch(error => { console.warn('[DJ]',error); return undefined; });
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
