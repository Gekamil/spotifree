import {stripTypeScriptTypes} from 'node:module';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
test('a late mix only replaces two unplayed songs while there is time to preload',async()=>{
 const src=readFileSync('src/services/audioEngine.ts','utf8');
 const body=src.slice(src.indexOf('  public readyTrack('),src.indexOf('  public async preparePlaylistAudio('));
 const list=[{id:'one'},{id:'two'}],currentTrack={id:'now'},tail={id:'tail'};
 const state={currentTrack,currentContextId:'playlist',durationMs:120000,progressMs:3000};
 const store={getState:()=>state,setState:v=>Object.assign(state,v)};
 const engine=new Function('mashupsEnabled','usePlayerStore','getMixTrackInfo','djTransitionService',stripTypeScriptTypes('class E {'+body+'}')+';return new E()')(
   ()=>true,store,()=>({camelot:'1A',tempo:120}),{getSavedTransitionConfig:()=>null});
 engine.preparePlaylistAudio=async()=>engine.readyAudio.set('local-dj-one~two',{track:{id:'mix',djSources:list}});
 let preloads=0;
 engine.preloadUpcomingTracks=()=>preloads++;
 for(const [ms,ids] of [[3000,['now','mix','tail']],[115000,['now','one','two','tail']]]){
   state.progressMs=ms;state.queue=[currentTrack,...list,tail];
   engine.readyAudio=new Map();
   await engine.fillDJRows(list,'playlist',()=>true,new Set(),()=>{});
   assert.deepEqual(state.queue.map(t=>t.id),ids);
 }
 assert.equal(preloads,1);
});
test('remote controls require a joined guest and queue only validated catalog tracks',()=>{
 const src=readFileSync('src/services/sharedSessionService.ts','utf8');
 const code=src.slice(src.indexOf('const roomMembers='),src.indexOf('function handleIncomingP2PAsHost'));
 const events=[];
 const {roomMembers,receiveRoomCommand}=new Function('usePlayerStore',stripTypeScriptTypes(code)+';return {roomMembers,receiveRoomCommand}')({getState:()=>({togglePlay:()=>events.push('play'),addToQueue:t=>events.push(t)})});
 const conn={};
 receiveRoomCommand({action:'toggle'},conn);
 assert.equal(events.length,0);
 roomMembers.add(conn);
 receiveRoomCommand({action:'toggle'},conn);
 receiveRoomCommand({action:'toggle'},conn);
 assert.deepEqual(events,['play']);
 for(const id of ['local-track','a'.repeat(22)]){
   const guest={};roomMembers.add(guest);
   receiveRoomCommand({action:'queue',track:{id,name:'A',artist:'B',duration:180000,url:'ignored'}},guest);
 }
 assert.equal(events.length,2);
 assert.equal(events[1].url,undefined);
});
