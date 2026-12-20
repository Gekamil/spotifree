import {choosePlayback,rememberPlayable} from '../src/services/playbackLookup.ts';
import {readFileSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';
import assert from 'node:assert/strict';
import {createServer} from '../scripts/host-spotifree.mjs';
const store=new Map();
globalThis.localStorage={getItem:k=>store.get(k),setItem:(k,v)=>store.set(k,v)};
const song={id:'a',name:'Test'};
let queries=0;
const resolve=async()=>{queries++;return 'other';};
assert.equal(await choosePlayback(song,new Set(),async()=>'first',resolve),'first');
rememberPlayable(song,'12345678901');
assert.equal(await choosePlayback(song,new Set(),async()=>'first',resolve),'12345678901');
assert.equal(queries,0);
assert.equal(await choosePlayback(song,new Set(['12345678901']),async()=>undefined,resolve),'other');
assert.equal(await choosePlayback(song,new Set(),()=>new Promise(()=>{}),resolve,5),'other');
assert.equal(queries,2);

const server=createServer();
await new Promise(r=>server.listen(0,'127.0.0.1',r));
try {
  const post=(route,body)=>fetch('http://127.0.0.1:'+server.address().port+'/api/'+route,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  assert.equal((await post('tts',{text:'x'.repeat(1201)})).status,413);
  assert.equal((await post('tts',{})).status,400);
  const groq=await post('groq',{action:'segment',kind:'liked'});
  assert.equal(groq.status,200);
  assert.equal((await groq.json()).success,false);
} finally {server.close()}

const raw=readFileSync('src/services/aiDJVoiceService.ts','utf8').replace(/^import .*$/gm,'').replace(/^export /gm,'');
const create=new Function('useLanguageStore','audioEngine','usePlayerStore',stripTypeScriptTypes(raw)+';return aiDJVoiceService;');
let local=0,ended=0,calls=0;
const state={getState:()=>({language:'es'})};
const service=create(state,{restoreDuckedVolume(){},setDuckedVolume(){}},state);
globalThis.window={speechSynthesis:{cancel(){},getVoices:()=>[],speak(u){local++;u.onend()}}};
globalThis.SpeechSynthesisUtterance=class {};
globalThis.Audio=class {
  style={};setAttribute(){} pause(){}
  async play(){throw Error('test autoplay blocked')}
};
globalThis.fetch=async()=>{calls++;return new Response(new Uint8Array(1000),{headers:{'Content-Type':'audio/mpeg'}})};
service.prefetchPhrase('Hola mundo');
await service.speak('Hola mundo',{onEnd(){ended++}});
assert.equal(calls,1);
assert.equal(local,1);
assert.equal(ended,1);
assert.equal(service.getIsSpeaking(),false);
const talking=service.speak('Otra frase');
service.stopSpeaking();
await talking;
assert.equal(local,1);
console.log('Playback, DJ routes, blocked audio fallback and cancellation passed');
