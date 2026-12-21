import {createServer} from '../scripts/host-spotifree.mjs';
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
import assert from 'node:assert/strict';
const server=createServer();
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const browser=await puppeteer.launch({executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,protocolTimeout:300000});
try{
 const page=await browser.newPage();
 page.on('console',m=>console.log(m.text()));
 page.on('requestfailed',r=>console.log(r.url(),r.failure()));
 await page.goto('http://127.0.0.1:'+server.address().port+'/health');
 const worker=fs.readdirSync('dist/assets').find(n=>n.startsWith('audioAnalysis.worker-'));
 const result=await page.evaluate(async path=>{
   const sr=44100,ctx=new OfflineAudioContext(1,1,sr);
   async function song(file,hz){
     const speech=(await ctx.decodeAudioData(await (await fetch('/'+file+'.mp3')).arrayBuffer())).getChannelData(0);
     return Float32Array.from({length:sr*16},(_,i)=>speech[i%speech.length]*.65+.14*Math.sin(2*Math.PI*hz*i/sr)+.32*Math.exp(-30*((i/sr)%.5))*Math.sin(2*Math.PI*66*i/sr));
   }
   const w=new Worker('/assets/'+path,{type:'module'});
   const message=new Promise((res,rej)=>{w.onmessage=e=>res(e.data);w.onerror=e=>rej(Error(e.message))});
   const payload={type:'mashup',first:await song('compare_alvaro',110),second:await song('compare_sebastian',165),tempoA:120,tempoB:120};
   w.postMessage(payload);
   const mix=await message;
   if(!mix) return null;
   w.terminate();
   const repeat=new Worker('/assets/'+path,{type:'module'});
   const cached=new Promise((res,rej)=>{repeat.onmessage=e=>res(e.data);repeat.onerror=e=>rej(Error(e.message))});
   const before=performance.now();
   repeat.postMessage({...payload,levels:{voice:1,bass:1,drums:1,other:1,alternate:false,reverse:true}});
   const other=await cached;
   if(!other || performance.now()-before>15000) throw Error('Stem cache unavailable');
   repeat.terminate();
   const samples=(await ctx.decodeAudioData(await mix.blob.arrayBuffer())).getChannelData(0);
   const tone=(hz,start)=>{let x=0,y=0;for(let i=start;i<start+sr;i++){x+=samples[i]*Math.cos(i*2*Math.PI*hz/sr);y+=samples[i]*Math.sin(i*2*Math.PI*hz/sr)}return Math.hypot(x,y)*2/sr};
   return {duration:samples.length/sr,first:[tone(110,sr),tone(165,sr)],last:[tone(110,samples.length-2*sr),tone(165,samples.length-2*sr)],peak:samples.reduce((m,x)=>Math.max(m,Math.abs(x)),0)};
 },worker);
 console.log(result);
 assert.ok(result && result.peak<.87 && result.duration>8);
 assert.ok(result.first[1]>2*result.first[0] && result.last[0]>2*result.last[1]);
}finally{await browser.close();server.close()}
