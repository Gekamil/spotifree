import assert from 'node:assert/strict';
import {Resolver,resolveCname,resolve4,resolveNs} from 'node:dns/promises';
const base='https://www.spotifree.es';
const get=path=>fetch(base+path,{signal:AbortSignal.timeout(85000)});
const dns=new Resolver({timeout:3000,tries:1});
dns.setServers(await resolve4('dns1.nominalia.com'));
console.log('Authoritative',await dns.resolve4('spotifree.es').catch(()=>[]),await dns.resolveCname('www.spotifree.es').catch(()=>[]));
await Promise.all(['spotifree.es','www.spotifree.es','spotifree-pxtl.onrender.com'].map(async host=>{
  console.log('DNS',host,await resolveCname(host).catch(()=>[]),await resolve4(host).catch(()=>[]));
  try {
    const r=await fetch('https://'+host+'/',{signal:AbortSignal.timeout(90000)});
    const page=await r.text();
    console.log('Site',host,r.status,new URL(r.url).host,r.headers.get('x-vercel-error'),page.includes('Spotifree'));
    if(host===new URL(base).hostname){
      const asset=page.match(/src="(\/assets\/[^"]+\.js)"/)?.[1];
      if(asset) console.log('App JS',(await get(asset)).status);
    }
  } catch(e){console.log('Site error',host,e.cause?.code)}
}));
console.log('NS',await resolveNs('spotifree.es').catch(()=>[]));
const health=await get('/health');
console.log('Health',health.status,(await health.text()).slice(0,100));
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
      const bytes=Buffer.from(await res.arrayBuffer()); const size=bytes.length;
      console.log('File signature',bytes.subarray(0,12).toString('hex'));
      console.log('Audio sample:',res.status,res.headers.get('content-type'),size);
      assert.ok(res.ok && size>60000 && size<=1048576);
    })(),
  ]);
  for(const x of results) if(x.status==='rejected')console.log('Failed',x.reason.message.slice(0,100));
  assert.ok(results.every(x=>x.status==='fulfilled'));
