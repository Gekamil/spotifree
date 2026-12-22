import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes as strip } from 'node:module';

const service = name => readFileSync('src/services/'+name+'.ts','utf8');
const auth = service('spotifreeAuth');

test('An active cache for another account cannot fill a same-ID empty playlist',()=>{
  const code=auth.slice(auth.indexOf('const hydrateEmptyPlaylistsFromDevice ='),auth.indexOf('export function initAuthListener'));
  const storage=new Map();
  const hydrate=new Function('window','getActiveUserId','cleanPid','getSharedPlaylistById',strip(code)+';return hydrateEmptyPlaylistsFromDevice')(
    {localStorage:{getItem:k=>storage.get(k)}},()=> 'a',x=>x,()=>null);
  const empty=[{id:'p',tracks:{items:[],total:1}}];
  const row=id=>({id:'p',tracks:{items:[{id}],total:1}});
  storage.set('spotifree_playlist_cache_active',JSON.stringify({p:row('private')}));
  storage.set('user_imported_playlists',JSON.stringify([row('private')]));
  assert.equal(hydrate(empty,'b').recoveredAny,false);
  assert.equal(hydrate(empty,'a').recoveredAny,true);
  storage.set('spotifree_playlist_cache_b',JSON.stringify({p:row('own')}));
  assert.equal(hydrate(empty,'b').playlists[0].tracks.items[0].id,'own');
});

test('Late cloud reads after a different sign-in or listener shutdown are ignored',async()=>{
  let notify, finish;
  const code=auth.slice(auth.indexOf('export function initAuthListener')).replace('export ','');
  const start=new Function('onFirebaseAuthStateChanged','getUserDataFromFirestore',strip(code)+';return initAuthListener')(
    fn=>{notify=fn;return ()=>{}},()=>new Promise(resolve=>{finish=resolve}));
  const stop=start();
  const first=notify({uid:'a'});
  const resolveA=finish;
  const second=notify({uid:'b'});
  resolveA({});
  await first;
  stop();
  finish({});
  await second;
});

test('DJ voice timeout covers stalled response body after successful headers',async()=>{
  const src=service('aiDJVoiceService');
  const code=src.slice(src.indexOf('  private async fetchSpeech('),src.indexOf('  private saveData()'));
  let expire, cleared=false;
  const Voice=new Function('fetch','setTimeout','clearTimeout',strip('class Voice {'+code+'}')+';return Voice')(
    async (_,options)=>({ok:true,headers:new Headers(),blob:()=>new Promise((_,reject)=>{
      options.signal.addEventListener('abort',()=>reject(options.signal.reason));
    })}),fn=>{expire=fn;return 1},()=>{cleared=true});
  const v=Object.assign(new Voice(),{ttsParams:()=>new URLSearchParams(),saveData:()=>false,config:{}});
  const result=v.fetchSpeech('test','es','test');
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(cleared,false);
  expire();
  await assert.rejects(result,{name:'AbortError'});
  assert.equal(cleared,true);
});

test('A slow discovery lookup releases the network and timer',async()=>{
  const src=service('djSegments');
  const code=src.slice(src.indexOf('async function searchArtistTracks('),src.indexOf('export function interleave5050'));
  let expire,signal,cleared=false;
  const run=new Function('searchSpotify','setTimeout','clearTimeout',strip(code)+';return searchArtistTracks')(
    (_,opts)=>{signal=opts.signal;return new Promise(()=>{})},fn=>{expire=fn;return 1},()=>{cleared=true});
  const result=run('example');
  expire();
  assert.deepEqual(await result,[]);
  assert.ok(cleared && signal.aborted);
});
