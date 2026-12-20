import {createRequire} from 'node:module';
import {createServer} from 'node:http';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
const {chromium}=createRequire(import.meta.url)('playwright-core');
const source = readFileSync('api/audio.js','utf8');
const lifetime = new Function(source.slice(source.indexOf('function deviceLifetime'),source.indexOf('function sendBufferedAudioResponse'))+';return deviceLifetime')();
const policy = value => lifetime({status:206,headers:new Headers({'Cache-Control':value,'Content-Range':'bytes 0-3/8'})},0,4,8);
assert.equal(policy('public, max-age=900'),900);
for (const rule of ['private, max-age=900','public, no-store, max-age=900','public, no-cache, max-age=900']) assert.equal(policy(rule),0);
let requests=0;
const server=createServer((req,res)=>{
  if(['/audio-cache.js','/sw.js'].includes(req.url)){
    res.setHeader('content-type','application/javascript');
    return res.end(readFileSync('public'+req.url));
  }
  if(!req.url.startsWith('/api/audio/stream')){
    res.setHeader('content-type','text/html');
    return res.end('<html></html>');
  }
  requests++;
  const start=req.headers.range==='bytes=4-'?4:0;
  res.writeHead(206,{'Content-Type':'audio/mpeg','Content-Length':4,'Content-Range':'bytes '+start+'-'+(start+3)+'/8',
    'Cache-Control':req.url.includes('blocked')?'no-store':'private, max-age=900',
    'X-Device-Cache':'1','X-Device-Version':'"one"','X-Stream-Id':'song','X-Total-Length':'8',
    'X-Direct-Audio-Url':'private','X-Audio-Source':'test'});
  res.end(start?'efgh':'abcd');
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const browser=await chromium.launch({channel:'chrome'});
try{
  const p=await browser.newPage();
  await p.goto('http://127.0.0.1:'+server.address().port);
  await p.evaluate(async()=>{
    await navigator.serviceWorker.register('/sw.js');
    await navigator.serviceWorker.ready;
    await (await caches.open('musica-spotifree')).put('/download',new Response('safe'));
    window.config=opts=>new Promise(resolve=>{
      const c=new MessageChannel();
      c.port1.onmessage=e=>resolve(e.data);
      navigator.serviceWorker.controller.postMessage({type:'REPLAY_CACHE',...opts},[c.port2]);
    });
    window.audio=async(range,q='song')=>{
      const r=await fetch('/api/audio/stream?q='+q,{headers:{Range:'bytes='+range}});
      return [r.status,await r.text(),r.headers.get('X-Replay-Cache'),r.headers.get('X-Direct-Audio-Url')];
    };
  });
  await p.waitForFunction(()=>navigator.serviceWorker.controller!==null);
  assert.equal((await p.evaluate(()=>config({limit:500}))).limit,500);
  await p.evaluate(()=>audio('0-'));
  await p.waitForFunction(async()=> (await config()).used===4,null,{timeout:5000});
  assert.equal((await p.evaluate(()=>audio('0-')))[2],null);
  await p.evaluate(()=>audio('4-'));
  await p.waitForFunction(async()=> (await config()).used===8,null,{timeout:5000});
  assert.deepEqual(await p.evaluate(()=>audio('2-5')),[206,'cdef','hit',null]);
  assert.deepEqual(await p.evaluate(()=>audio('0-')),[206,'abcdefgh','hit',null]);
  assert.equal(requests,3);
  assert.equal((await p.evaluate(()=>config({clear:true}))).used,0);
  await p.evaluate(async()=>{await audio('0-','blocked');await audio('4-','blocked')});
  assert.equal((await p.evaluate(()=>config())).used,0);
  await p.evaluate(()=>config({limit:0}));
  await p.evaluate(async()=>{await audio('0-');await audio('4-')});
  assert.equal((await p.evaluate(()=>config())).used,0);
  assert.equal(await p.evaluate(async()=> (await caches.match('/download')).text()),'safe');
  console.log('RESULT cache: ranges, partial, reuse, clear, no-store, disable, downloads OK');
}finally{await browser.close();server.close()}
