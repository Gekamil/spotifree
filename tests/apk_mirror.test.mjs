import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from '../scripts/host-spotifree.mjs';

const server=createServer();
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const base=process.env.CHECK_PUBLIC ? 'https://www.spotifree.es' : 'http://127.0.0.1:'+server.address().port;
const get=(path,opts={})=>fetch(base+path,{redirect:'error',signal:AbortSignal.timeout(110000),...opts});
try {
  const page=await (await get('/instalar')).text();
  assert.ok(page.includes('id="apk-alt" href="/Spotifree.apk"'));
  assert.ok(page.includes('id="apk-btn" href="https://github.com/'));
  const [meta,head]=await Promise.all([get('/apk.json'),get('/Spotifree.apk',{method:'HEAD'})]);
  assert.equal(head.status,200);
  assert.match(head.headers.get('content-type'),/android.package-archive/);
  const info=await meta.json();
  assert.equal(Number(head.headers.get('content-length')),info.size);
  const file=await get('/Spotifree.apk');
  const bytes=Buffer.from(await file.arrayBuffer());
  assert.equal(file.status,200);
  assert.equal(bytes.length,info.size);
  const official=await fetch('https://github.com/Gekamil/spotifree/releases/download/android-latest/Spotifree.apk');
  assert.equal(official.status,200);
  const digest=b=>createHash('sha256').update(b).digest('hex');
  assert.equal(digest(bytes),digest(Buffer.from(await official.arrayBuffer())));
  const tail=await get('/Spotifree.apk',{headers:{Range:'bytes='+(info.size-1024)+'-','If-Range':head.headers.get('etag')}});
  assert.equal(tail.status,206);
  assert.deepEqual(Buffer.from(await tail.arrayBuffer()),bytes.subarray(-1024));
  const invalid=await get('/Spotifree.apk',{headers:{Range:'bytes='+info.size+'-'}});
  assert.equal(invalid.status,416);
  console.log('Verified APK',base,bytes.length,digest(bytes),'resume',tail.status);
} finally { server.close(); }
