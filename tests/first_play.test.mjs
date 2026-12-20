import {stripTypeScriptTypes} from 'node:module';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {choosePlayback, savedPlayback, rememberPlayable} from '../src/services/playbackLookup.ts';

const code=readFileSync('src/services/audioEngine.ts','utf8');
const section=(a,b)=>code.slice(code.indexOf(a),code.indexOf(b,code.indexOf(a)));
const methods=stripTypeScriptTypes('class AudioEngine {static cleanId(id){return id;}'+
  section('  private async prepareQueueSource(', '  public async preloadUpcomingTracks(')+
  section('  private candidateJobs=', '  private async lookupSourceCandidates')+
  section('  private warmSequence =', '  public async playTrack(')+'}');
const state={isPlaying:false,currentTrack:null,progressMs:0};
let manual=null;
let stored='';
globalThis.localStorage={getItem:()=>stored,setItem:(k,v)=>{stored=v}};
const engine=new Function('usePlayerStore','isLocalTrackId','getSourceOverride','findDeviceMatch','savedPlayback',methods+';return new AudioEngine()')(
  {getState:()=>state},id=>id.startsWith('local-'),()=>manual,()=>null,savedPlayback);
const tracks=Array.from({length:8},(_,i)=>({id:'s'+i,name:'Song '+i,artists:[{name:'Artist'}]}));
const id='ABCDEFGHIJK';
let lookups=0, cues=[],ready=Promise.resolve();
Object.assign(engine,{playSequenceId:0,ytPlayer:{
  cueVideoById:p=>cues.push(p),getPlayerState:()=>5,getVideoData:()=>({video_id:cues.at(-1)?.videoId})},
  ensureYouTubeReady:()=>ready,isDownloadedContextActive:()=>false,
  lookupSourceCandidates:async()=>{lookups++;await new Promise(r=>setTimeout(r,200));return [{match:true,videoId:id}]}
});
const tick=()=>new Promise(r=>setImmediate(r));
const lookup=()=>choosePlayback(tracks[0],new Set(),()=>engine.fetchSourceCandidates(tracks[0],true).then(rows=>rows[0].videoId),async()=>null);
engine.warmupInitialTracks(tracks);
engine.warmupInitialTracks(tracks);
const tap=performance.now();
assert.equal(await lookup(),id);
const cold=performance.now()-tap;
await tick();
assert.equal(lookups,1);
assert.equal(cues.length,1);
assert.equal(engine.consumeFirstCue(id,0),true);
assert.equal(engine.consumeFirstCue(id,0),false);
const second=performance.now();
assert.equal(await lookup(),id);
console.log('RESULT lookup ms (200 ms artificial delay), pending and already prepared',cold,performance.now()-second,'requests',lookups);
state.currentTrack=tracks[0];
state.progressMs=32500;
engine.warmupInitialTracks(tracks);
await tick();
assert.equal(cues.at(-1).startSeconds,32);
assert.equal(engine.consumeFirstCue(id,0),false);
manual='01234567890';
engine.warmupInitialTracks(tracks);
await tick();
assert.equal(engine.consumeFirstCue(manual,32),true);
manual=null;
state.currentTrack=null;
let release;
ready=new Promise(resolve=>release=resolve);
engine.warmupInitialTracks(tracks);
await tick();
engine.playSequenceId++;
release();
await tick();
assert.equal(cues.length,3);
engine.warmupInitialTracks([{id:'local-1',name:'local'}]);
rememberPlayable(tracks[1],id);
engine.warmupInitialTracks([tracks[1]]);
await tick();
assert.equal(engine.consumeFirstCue(id,0),true);
assert.equal(lookups,1);
assert.match(readFileSync('index.html','utf8'),/<script async src="https:\/\/www.youtube.com\/iframe_api"/);
engine.playlistMixActive=()=>false;
assert.equal(await engine.prepareQueueSource(tracks[0],'Song 0 Artist'),'ABCDEFGHIJK');
assert.equal(lookups,1);
engine.activeEngine='youtube';
engine.karaokeState={active:false};
engine.activeYtIndex=0;
engine.secondaryYtPlayer=engine.ytPlayer;
engine.preloadedNext={track:tracks[1],videoId:id};
assert.equal(engine.reuseQueueCue('different',0),false);
assert.equal(engine.reuseQueueCue(tracks[1].id,15),false);
assert.equal(engine.reuseQueueCue(tracks[1].id,0),true);
assert.equal(engine.activeYtIndex,1);
assert.equal(engine.consumeFirstCue('wrong',0),false);
assert.equal(engine.reuseQueueCue(tracks[1].id,0),true);
assert.equal(engine.consumeFirstCue(id,0),true);
const empty={getPlayerState:()=>5,getVideoUrl:()=>'https://www.youtube.com/watch',cueVideoById(){}};
engine.cueSong(empty,id,0);
assert.equal(engine.matchesCue(empty,id,0),false);
assert.equal(engine.cueReceipts.get(empty).ready,false);
engine.cueReceipts.get(empty).ready=true;
assert.equal(engine.matchesCue(empty,id,0),true);
const idle={getPlayerState:()=>-1,cueVideoById(){}};
engine.cueSong(idle,id,0);
idle.getPlayerState=()=>5;
assert.equal(engine.matchesCue(idle,id,0),false);
engine.cueReceipts.get(idle).ready=true;
assert.equal(engine.matchesCue(idle,id,0),true);
assert.equal(engine.matchesCue(idle,id,30),false);
idle.getVideoData=()=>({video_id:'different'});
assert.equal(engine.matchesCue(idle,id,0),false);
console.log('RESULT cold play, resume, manual, late response, local and verified ID passed');
process.exit(0);
