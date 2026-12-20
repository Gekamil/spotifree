import {readFileSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const code=readFileSync('src/services/audioEngine.ts','utf8');
const between=(a,b)=>code.slice(code.indexOf(a),code.indexOf(b,code.indexOf(a)));
const methods=stripTypeScriptTypes('class AudioTest {'+
  between('  public isAudioDucked:', '  public setMuted(')+
  between('  private updateEqHeadroom(', '  public setEqualizerBand(')+
  between('  private configureDynamics(', '  public setAllEqualizerBands(')+'}');
const state={volume:.5,isMuted:false};
const engine=new Function('usePlayerStore',methods+';return new AudioTest()')({getState:()=>state});
Object.assign(engine,{activeEngine:'html5',audio:{},audios:[{},{}],ytPlayers:[],karaokeState:{},isKaraokeVocalBlendActive:()=>false,masterGain:{gain:{value:1}},audioContext:{currentTime:0}});
engine.setDuckedVolume(.32,0);
assert.equal(engine.audio.volume,.16);
assert.equal(engine.masterGain.gain.value,1);
state.volume=.03;
engine.setVolume(.03);
assert.ok(Math.abs(engine.audio.volume-.0096)<1e-6);
engine.restoreDuckedVolume(0);
assert.equal(engine.audio.volume,.03);
state.volume=.5;
engine.setDuckedVolume(.32,100);
await new Promise(r=>setTimeout(r,45));
state.isMuted=true;
engine.restoreDuckedVolume(60);
await new Promise(r=>setTimeout(r,140));
assert.equal(engine.audio.volume,0);
assert.equal(engine.isAudioDucked,false);
state.isMuted=false;
engine.setVolume(.5);
assert.equal(engine.audio.volume,.5);
engine.activeEngine='youtube';
let vol;
engine.ytPlayer={setVolume:v=>{vol=v},unMute(){}};
engine.setDuckedVolume(.32,0);
assert.equal(vol,16);
engine.restoreDuckedVolume(0);
assert.equal(vol,50);
console.log('RESULT deck volume, mute, quiet listening, interrupted fade and YouTube OK');

if(process.env.CHECK_WEB_AUDIO){
  const {chromium}=createRequire(import.meta.url)('playwright-core');
  const browser=await chromium.launch({channel:'chrome'});
  try {
    const page=await browser.newPage();
    const results=await page.evaluate(async methods=>{
      const Engine=new Function(methods+';return AudioTest')();
      const measure=async (old,boost=0,enabled=true)=>{
        const ctx=new OfflineAudioContext(2,96000,48000);
        const e=new Engine();
        e.audioContext=ctx;
        e.masterGain=ctx.createGain();
        e.eqTargets=[boost,0,0,0,0,0];
        e.updateEqHeadroom(true);
        const eq=ctx.createBiquadFilter();eq.type='lowshelf';eq.frequency.value=60;eq.gain.value=boost;
        const comp=ctx.createDynamicsCompressor();e.compressorNode=comp;
        if(old){
          comp.threshold.value=-20;comp.ratio.value=4;comp.knee.value=12;
          comp.attack.value=.01;comp.release.value=.15;
        }else e.configureDynamics(enabled,true);
        const gain=ctx.createGain();
        const osc=ctx.createOscillator();osc.frequency.value=boost?30:1000;
        gain.gain.value=.1;gain.gain.setValueAtTime(.8,1);
        osc.connect(gain).connect(e.masterGain).connect(eq).connect(comp).connect(ctx.destination);
        osc.start();
        const buffer=await ctx.startRendering();
        const samples=buffer.getChannelData(0);
        const peak=(a,b)=>samples.slice(a,b).reduce((p,v)=>Math.max(p,Math.abs(v)),0);
        return {range:20*Math.log10(peak(80000,94000)/peak(30000,45000)),peak:peak(0,96000)};
      };
      const ctx = new OfflineAudioContext(2,48000,48000);
      const eqEngine = new Engine();
      eqEngine.audioContext = ctx;
      eqEngine.masterGain = ctx.createGain();
      eqEngine.eqFrequencies = [60,150,400,1000,2400,15000];
      eqEngine.eqTargets = [9,9,9,9,9,9];
      eqEngine.updateEqHeadroom(true);
      const reduction = -20*Math.log10(eqEngine.masterGain.gain.value);
      let chain = eqEngine.masterGain;
      const osc = ctx.createOscillator();
      osc.frequency.value=400;
      osc.connect(chain);
      eqEngine.eqFrequencies.forEach((f,i)=>{
        const filter=ctx.createBiquadFilter();
        filter.type=i===0?'lowshelf':i===5?'highshelf':'peaking';
        filter.frequency.value=f;
        filter.gain.value=9;
        chain=chain.connect(filter);
      });
      chain.connect(ctx.destination);
      osc.start();
      const out=(await ctx.startRendering()).getChannelData(0);
      const peak=out.reduce((p,v)=>Math.max(p,Math.abs(v)),0);
      return {reduction,peak,before:await measure(true),after:await measure(false),bass:await measure(false,6),off:await measure(false,0,false)};
    },methods);
    console.log('RESULT Chrome dynamics',JSON.stringify(results));
    assert(results.peak < 1 && results.reduction > 10.5);
    assert(results.after.range>results.before.range+3);
    assert(results.bass.peak<1 && results.after.peak<1);
    assert(Math.abs(results.off.range-18.062)<.1);
  } finally {await browser.close()}
}
