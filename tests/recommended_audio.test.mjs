import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
const src = readFileSync('api/_lib/musicFallback.js','utf8');
const select = new Function(src.slice(src.indexOf('function selectSoundCloudTranscodings'),src.indexOf('function storeHlsBuffer'))+';return selectSoundCloudTranscodings')();
const format = {protocol:'progressive',mime_type:'audio/mpeg'};
const low = {url:'a',preset:'mp3_128k',format};
const high = {...low,url:'b',preset:'mp3_256k'};
const item = {id:123,duration:200000,media:{transcodings:[low,high,{...high,snipped:true,preset:'mp3_320k'}]}};
assert.deepEqual(select(item).map(x=>x.transcoding.url),['b','a']);
assert.equal(select({...item,policy:'SNIP'}).length,0);
const pending = new Map();
let calls=0;
const extract = new Function('SC_PENDING','SC_TRACK_CACHE','fetchSoundCloudJson','resolveSoundCloudItemToStream',
  src.slice(src.indexOf('export async function extractViaSoundCloud'),src.indexOf('export async function findInstrumentalOnSoundCloud'))
  .replace('export async','async')+';return extractViaSoundCloud')(pending,new Map(),async()=>{calls++;return item},async()=>({id:'sc:123'}));
const play = ()=>extract({explicitId:'sc:123'});
await Promise.all([play(),play(),play()]);
assert.equal(calls,1);
assert.equal(pending.size,0);
await play();
assert.equal(calls,2);
console.log('RESULT SoundCloud full formats and overlapping preload/play share a single lookup');
