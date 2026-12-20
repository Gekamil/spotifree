// node --experimental-strip-types tests/mashup_layers.test.mjs
import assert from 'node:assert/strict';
import { blendClips, master } from '../src/utils/mashupMix.ts';
const sr = 44100;
for (const [seconds, x, y] of [[15,120,120],[50,90,90],[16,120,123]]) {
  const tone = (hz, gain) => Float32Array.from({ length: sr*seconds },
    (_,i) => gain*Math.sin(i*2*Math.PI*hz/sr));
  const a = tone(220,.93), b = tone(660,.044);
  const { output } = blendClips(a,b,x,y,sr,'');
  assert.ok(output.every(v => Math.abs(v) <= .861));
  for (const fraction of [.1,.5,.9]) {
    const start = Math.floor(fraction*output.length);
    for (const hz of [220,660]) {
      let u=0, v=0;
      for(let i=0;i<sr;i++){
        const phase=2*Math.PI*hz*i/sr;
        u+=output[start+i]*Math.cos(phase);
        v+=output[start+i]*Math.sin(phase);
      }
      assert.ok(2*Math.hypot(u,v)/sr > .04);
    }
  }
  assert.ok(!blendClips(a,new Float32Array(a.length),x,y,sr,''));
  assert.ok(!blendClips(a,b,120,150,sr,''));
}
assert.ok(master(new Float32Array(50000).fill(2),sr).every(v=>Math.abs(v)<.861));
