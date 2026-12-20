// Optional integration check. Only talk to the local test server and its public music sources.
import {createServer} from '../scripts/host-spotifree.mjs';
import assert from 'node:assert/strict';
const server=createServer();
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const get=path=>fetch('http://127.0.0.1:'+server.address().port+path,{signal:AbortSignal.timeout(60000)});
try {
  const song=new URLSearchParams({title:'Blinding Lights',artist:'The Weeknd',q:'Blinding Lights The Weeknd'});
  const results=await Promise.allSettled([
    (async()=>{
      const res=await get('/api/search?fast=1&limit=5&q=Blinding%20Lights');
      const count=(await res.json()).tracks?.items?.length || 0;
      console.log('Search:',res.status,count);
      assert.ok(count>0);
    })(),
    (async()=>{
      const res=await get('/api/audio/candidates?'+song);
      const count=(await res.json()).candidates?.length || 0;
      console.log('Candidates:',res.status,count);
      assert.ok(count>0);
    })(),
    (async()=>{
      const res=await get('/api/audio/chunk?sample=1&'+song);
      const size=(await res.arrayBuffer()).byteLength;
      console.log('Audio sample:',res.status,res.headers.get('content-type'),size);
      assert.ok(res.ok && size>60000 && size<=1048576);
    })(),
  ]);
  assert.ok(results.every(x=>x.status==='fulfilled'));
} finally {
  server.close();
}
