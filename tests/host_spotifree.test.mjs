import { test } from 'node:test';
import assert from 'node:assert/strict';
import { route,createServer } from '../scripts/host-spotifree.mjs';

test('Render preserves app routes without the Vercel proxy',()=>{
  for (const [from,to] of [
    ['/api/audio/chunk?q=demo','/api/audio?q=demo&action=chunk'],
    ['/api/audio/stream?id=x','/api/audio?id=x&action=stream'],
    ['/api/spotify/playlist/test','/api/playlist?id=test'],
    ['/api/spotify/search?q=a','/api/search?q=a'],
    ['/api/user-profile','/api/auth?action=profile'],
    ['/api/audio-features','/api/metadata?action=audio-features']
  ]) assert.equal(route(new URL(from,'http://localhost')).href,'http://localhost'+to);
});

test('Built frontend and API are available together',async t=>{
  const server=createServer();
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>server.close());
  const get=path=>fetch('http://127.0.0.1:'+server.address().port+path);
  assert.equal((await (await get('/health')).json()).ready,true);
  assert.match(await (await get('/')).text(),/<html/i);
  assert.equal((await get('/api/unknown')).status,404);
  assert.equal((await get('/api/audio/chunk')).status,400);
  assert.equal((await get('/assets/not-present.js')).status,404);
});
