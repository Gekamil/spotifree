import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes as strip } from 'node:module';
const read=p=>readFileSync('src/services/'+p+'.ts','utf8');

test('uncertain metadata never silences, pauses or replaces playing audio',()=>{
 const src=read('audioEngine');
 const method=src.slice(src.indexOf('  private verifyPlayingSource('),src.indexOf('  /** Unified Fast Video'));
 const track={id:'a',name:'Song'};
 const Engine=new Function('usePlayerStore','judgeSource','getSourceOverride','getAutoSource',strip('class AudioEngine {static cleanId(id){return id} '+method+'};')+'return AudioEngine')(
   {getState:()=>({currentTrack:track})},()=>({ok:false}),()=>null,()=>null);
 const player=Object.assign(new Engine(),{lastTrackStartTime:0,currentVideoId:'123',currentTrackId:'a',karaokeState:{},verifiedSources:new Set(),ytPlayer:{getVideoData:()=>({title:'Different',video_id:'123'}),setVolume:()=>assert.fail()}});
 player.verifyPlayingSource(1,151);
 player.verifyPlayingSource(2,151);
 assert.ok(player.verifiedSources.has('a|123'));
});

test('car lists unverified versions, ignores late requests and applies explicit choice to current song only',async()=>{
 const src=read('nativeMedia');
 const body=src.slice(src.indexOf("    case 'loadSources':"),src.indexOf("    case 'playQueueIndex':"));
 const player={currentTrack:{id:'a'}}, output=[];
 const run=new Function('player','engine','SpotifreeMedia','usePlayerStore',strip('async function handle(c){switch(c.action){'+body+'}}')+';return handle')(
 player,()=>({getActiveVideoInfo:()=>null,fetchSourceCandidates:async()=>[{title:'Song',artist:'Singer',durationSec:157,videoId:'12345678901',match:false}],switchSource:(...args)=>output.push(args)}),
 {setSources:async o=>output.push(o)},{getState:()=>player});
 const query={action:'loadSources',id:'a',requestId:'1'};
 await run(query);
 assert.equal(output.pop().sources[0].id,'12345678901');
 const pending=run(query);
 player.currentTrack={id:'b'};
 await pending;
 const choose={action:'selectSource',mediaId:'12345678901',id:'a'};
 await run(choose);
 assert.equal(output.length,0);
 await run({...choose,id:'b'});
 assert.deepEqual(output,[['12345678901',{manual:true}]]);
});

test('editorial lists only draw from their own pools and use stable track keys',()=>{
 const src=read('spotifreeMixes');
 assert.doesNotMatch(src,/blendUserTracksIntoCategory|personalFallback/);
 assert.equal(src.match(/interleaveByArtist\(dedupe\((poolItems|baseItems)\)\)/g)?.length,3);
 assert.match(src,/mixes: out.filter/);
 assert.match(src,/sf-era-.+track-.+hash\(trackKey/);
});
