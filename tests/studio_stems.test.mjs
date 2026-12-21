import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mixStems,defaults} from '../src/utils/stemMix.ts';
const sr=44100;
const tone=hz=>Float32Array.from({length:sr*8},(_,i)=>.2*Math.sin(i*2*Math.PI*hz/sr));
const pair=hz=>{const x=tone(hz);return [x,x]};
const parts=(voice,base)=>({vocals:pair(voice),bass:pair(base),other:pair(0),drums:pair(0)});
const a=parts(440,110),b=parts(660,165);
function level(out,hz,sec) {
  let sum=0;
  for(let i=sec*sr;i<(sec+1)*sr;i++) sum+=out[i]*Math.sin(i*2*Math.PI*hz/sr);
  return 2*Math.abs(sum)/sr;
}
test('only the requested vocal and the opposite backing are present on both channels',()=>{
  const {output,right}=mixStems(a,b,120,120);
  for(const channel of [output,right]){
    for(const [sec,active,silent] of [[1,[440,165],[660,110]],[6,[660,110],[440,165]]]){
      for(const f of active)assert.ok(level(channel,f,sec)>.08);
      for(const f of silent)assert.ok(level(channel,f,sec)<.001);
    }
  }
});
test('karaoke retains backing and removes the voice',()=>{
  const {output}=mixStems(a,a,120,120,{...defaults,karaoke:true,voice:0});
  assert.ok(level(output,110,1)>.08 && level(output,440,1)<.001);
});
test('rejects silence or a tempo clash rather than playing originals',()=>{
  assert.equal(mixStems(parts(0,110),b,120,120),undefined);
  assert.equal(mixStems(a,b,90,120),undefined);
});
