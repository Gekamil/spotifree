import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
const src = readFileSync('src/services/trackAnalysisService.ts','utf8');
test('Playlist scans bound remote downloads and keep offline tracks',async()=>{
  const fn=stripTypeScriptTypes(src.slice(src.indexOf('export async function prepareDJAnalyses')).replace('export ',''));
  const calls=[];
  const nav={onLine:true,connection:{saveData:false}};
  const run=new Function('navigator','getTrackAnalysis','reusableAnalysis','isLocalTrackId','resolveClientSideRealFeature','analyzeTrackAudio','cleanTrackId',fn+';return prepareDJAnalyses')(
    nav,id=>id==='measured',x=>x,id=>id.startsWith('local'),id=>({camelot:id==='catalog'?'1A':''}),t=>calls.push(t.id),id=>id);
  const tracks=['measured','catalog','0',...Array.from({length:100},(_,i)=>String(i)),'local-1'].map(id=>({id}));
  const controller=new AbortController();
  await run(tracks,controller.signal);
  assert.deepEqual(calls,['0','1','2','3','4','5','local-1']);
  calls.length=0;
  nav.connection.saveData=true;
  await run(tracks,controller.signal);
  assert.deepEqual(calls,['local-1']);
});
test('Repeated pair attempts share the same audio clip',async()=>{
  const block=src.slice(src.indexOf('const snippets ='),src.indexOf('const inflight =')).replace('export ','');
  let n=0;
  const load=new Function('fetch','API_BASE',stripTypeScriptTypes(block)+';return mashupClip')(async()=>{
    n++;
    return new Response(new Uint8Array(90000));
  },'');
  const t={name:'Test'};
  const [a,b]=await Promise.all([load(t),load(t)]);
  assert.equal(a.size,90000);
  assert.equal(a,b);
  assert.equal(await load(t),a);
  assert.equal(n,1);
});
