// node --experimental-strip-types tests/audio_quality_21.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { blendClips } from '../src/utils/mashupMix.ts';
import { mashupWav } from '../src/utils/mashupSettings.ts';

const source = readFileSync(new URL('../api/audio.js',import.meta.url),'utf8');
const pick = new Function('mimeToExt',source.slice(source.indexOf('function pickBestAudioFormat'),source.indexOf('async function getInnertubeClient'))+';return pickBestAudioFormat;')(()=> 'm4a');
const base = {url:'base',mimeType:'audio/mp4',itag:140,bitrate:128000,contentLength:3500000};
const high = {...base,url:'high',itag:141,bitrate:256000,contentLength:7000000};
assert.equal(pick([base,high]).url,'high');
assert.equal(pick([high,base],true).url,'base');
assert.equal(pick([base,{...high,audioChannels:6}]).url,'base');
assert.equal(pick([base,{...high,contentLength:18000000}]).url,'base');
assert.equal(pick([base]).url,'base');
assert.equal(pick([]),null);

const sr=44100;
const tone = hz=>Float32Array.from({length:sr*10},(_,i)=>.6*Math.sin(i*2*Math.PI*hz/sr));
const a=tone(220), b=tone(660);
const mono=blendClips(a,b,120,123,sr,'');
const stereo=blendClips(a,b,120,123,sr,'',a,b.map(x=>-x));
const {output:left,right}=stereo;
assert.equal(left.length,mono.output.length);
assert.equal(left.length,right.length);
for (let i=0;i<left.length;i++) {
  if (Math.abs((left[i]+right[i])/2-mono.output[i])>1e-5) throw Error('phase');
  if (!(Math.max(Math.abs(left[i]),Math.abs(right[i]))<=.861)) throw Error('peaks');
}
assert.ok(left.some((x,i)=>Math.abs(x-right[i])>.1));
for(const [mix,n] of [[mono,1],[stereo,2]]) {
  const view=new DataView(await mashupWav(mix.output,mix.right).arrayBuffer());
  assert.equal(view.getUint16(22,true),n);
  assert.equal(view.getUint32(24,true),sr);
  assert.equal(view.byteLength,44+2*n*mix.output.length);
  assert.equal(view.getUint32(28,true),sr*2*n);
  if(n===2) assert.equal(view.getInt16(46+4*12345,true),Math.round(right[12345]*32767));
}

const lc={url:'lc',mimeType:'audio/x-m4a',codec:'aac-lc',audioBitrate:256,audioChannels:2};
assert.equal(pick([base,lc]).url,'lc');
assert.equal(pick([base,{...lc,codec:'opus'}]).url,'base');
const alternate=new Function(source.slice(source.indexOf('function alternateTitle'),source.indexOf('function matchWords'))+';return alternateTitle')();
assert.equal(alternate('Rosalía – Tema (Vídeo Oficial) [Lyrics]','Rosalía'),'Tema');
assert.equal(alternate('Tema (Live Remix) - 2020 Remaster','Artist'),'Tema (Live Remix)');

const estimated={...lc,audioBitrate:undefined,contentLength:6000000,approxDurationMs:200000};
assert.equal(pick([base,estimated]).url,'lc');
assert.equal(pick([base,{...high,contentLength:3000000,audioChannels:6}],true).url,'base');
assert.equal(pick([{...base,audioTrack:{audioIsDefault:true}},{...high,audioTrack:{audioIsDefault:false}}]).url,'base');

const opus={url:'opus',itag:251,mimeType:'audio/webm; codecs="opus"',audioChannels:2,bitrate:160000,contentLength:4100000};
assert.equal(pick([base,opus]).url,'base');
assert.equal(pick([base,opus],false,true).url,'opus');
assert.equal(pick([high,opus],false,true).url,'high');
assert.equal(pick([base,opus],true,true).url,'base');
assert.equal(pick([base,{...opus,audioChannels:1}],false,true).url,'base');
assert.equal(pick([base,{...high,audioSampleRate:22050}]).url,'base');
assert.equal(pick([{...base,url:'drc',isDrc:true},base]).url,'base');
const score=new Function(source.slice(source.indexOf('function scoreCandidate'),source.indexOf('const YTM_SONGS_PARAMS'))+';return scoreCandidate')();
const rank=(name,expected='Tema')=>score(expected,expected,'Artista',name,'Artista',200,200);
assert.ok(rank('Tema')>rank('Tema (Bass Boosted)')+85);
assert.ok(rank('Tema')>rank('Tema (Acoustic)'));
assert.ok(rank('Tema (Acoustic)','Tema (Acoustic)')>rank('Tema','Tema (Acoustic)'));
console.log('RESULT formats and original recording preference passed');

assert.equal(pick([base,{...high,isDrc:true}]).url,'base');
assert.equal(pick([base,{...high,audioTrack:{isAutoDubbed:true}}]).url,'base');
assert.equal(pick([base,{...high,approxDurationMs:240000,contentLength:2400000}]).url,'base');
assert.equal(pick([{...base,bitrate:48000},{...high,isDrc:true}]).url,'high');
