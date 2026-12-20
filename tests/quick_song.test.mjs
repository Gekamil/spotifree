import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
const src=readFileSync('api/audio.js','utf8');
const between=(a,b)=>src.slice(src.indexOf(a),src.indexOf(b,src.indexOf(a)));
const body=between('function scoreCandidate','const songSearches')+
  between('function matchWords','async function resolveViaYouTubeMusic')+
  between('function normForMatch','/** Deezer');
const song={type:'MUSIC_VIDEO_TYPE_ATV',title:'Tema',artist:'Artista • Album',durationSec:200,videoId:'12345678901'};
async function run(quick,override,early) {
  let release;
  const slow=new Promise(r=>release=r);
  const search=async(q,filter)=>filter?[{...song,...override}]:slow;
  const collect=new Function('ytmSearch',body+';return collectCandidates')(search);
  let done=false;
  const job=collect('Tema Artista','Tema','Artista',new Set(),200,quick).then(rows=>{done=true;return rows});
  await new Promise(r=>setImmediate(r));
  assert.equal(done,early);
  release([{...song,videoId:'09876543210'}]);
  const rows=await job;
  assert.equal(rows.length,early?1:2);
}
await run(true,{},true);
await run(false,{},false);
await run(true,{durationSec:210},false);
await run(true,{title:'Tema (Live)'},false);
await run(true,{artist:'Otro'},false);
await run(true,{type:'MUSIC_VIDEO_TYPE_OMV'},false);
console.log('RESULT exact studio audio returns early, ambiguous versions and manual search wait for full ranking');

let probes=0;
const collect=new Function('ytmSearch',body+';return collectCandidates')(async()=>{probes++;return [song]});
const args=['Tema Artista','Tema','Artista',new Set(),200];
await collect(...args,true);
assert.equal(probes,2);
await collect(...args,true);
assert.equal(probes,2);
await collect(...args,false);
assert.equal(probes,4);
await collect('Tema Artista','Tema','Artista',new Set([song.videoId]),200,true);
assert.equal(probes,6);
await collect('Tema Artista','Tema','Artista',new Set(),210,true);
assert.equal(probes,8);
console.log('RESULT exact cache reused, manual, excluded and other lengths rechecked');

for (const duration of [0,198]) {
  const match = new Function('ytmSearch',body+';return collectCandidates')(
    async (_,filter)=>filter?[song]:new Promise(()=>{}));
  const result=await match('Tema Artista','Tema','Artista',new Set(),duration,true);
  assert.equal(result[0].videoId,song.videoId);
}
console.log('RESULT recommendations with missing or rounded duration survive stalled secondary search');
