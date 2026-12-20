import fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { createHash } from 'node:crypto';

const repo = 'Gekamil/spotifree';
const url = 'https://github.com/'+repo+'/releases/download/android-latest/Spotifree.apk';
const dir = fs.mkdtempSync(join(tmpdir(),'spotifree-apk-'));
const file = join(dir,'Spotifree.apk');
let current, pending, refreshAt=0;

// Refresh only on demand. A failed refresh never replaces a complete APK.
async function refresh() {
  let asset;
  try {
    const r=await fetch('https://api.github.com/repos/'+repo+'/releases/tags/android-latest',{
      signal:AbortSignal.timeout(6000),headers:{'User-Agent':'Spotifree-APK'}
    });
    if (r.ok) asset=(await r.json()).assets?.find(a=>a.name==='Spotifree.apk' && a.state==='uploaded');
  } catch {}
  if (current && (!asset || asset.id===current.id)) return current;
  const r=await fetch(url,{signal:AbortSignal.timeout(90000)});
  if (r.status!==200 || !r.body) throw Error('Missing release');
  const expected=Number(asset?.size || r.headers.get('content-length'));
  if (!Number.isSafeInteger(expected) || expected<100000 || expected>256*1024*1024) throw Error('Invalid size');
  const hash=createHash('sha256');
  let size=0;
  try {
    await pipeline(r.body, async function* (source) {
      for await (const chunk of source) {
        size+=chunk.length;
        if(size>expected) throw Error('Oversized APK');
        hash.update(chunk);
        yield chunk;
      }
    },fs.createWriteStream(file+'.part'));
    const digest=hash.digest('hex');
    if (size!==expected || (asset?.digest && asset.digest!=='sha256:'+digest)) throw Error('Incomplete APK');
    const fd=fs.openSync(file+'.part','r');
    const header=Buffer.alloc(4);
    try { fs.readSync(fd,header); } finally { fs.closeSync(fd); }
    if (header.readUInt32LE()!==0x04034b50) throw Error('Invalid APK header');
    fs.renameSync(file+'.part',file);
    current={size,id:asset?.id,etag:'"'+digest+'"',updatedAt:asset?.updated_at || r.headers.get('last-modified')};
    return current;
  } finally { fs.rmSync(file+'.part',{force:true}); }
}

function cached() {
  if (pending) return pending;
  if (Date.now()<refreshAt) return current;
  refreshAt=Date.now()+300000;
  pending=refresh().catch(()=>{
    refreshAt=Date.now()+30000;
    return current;
  }).finally(()=>{pending=undefined;});
  return pending;
}

export async function serveApk(req,res,metadata) {
  const apk=await cached();
  if (!apk) return res.writeHead(503,{'Retry-After':'30','Cache-Control':'no-store'}).end('APK temporalmente no disponible');
  if (metadata) return res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-cache'})
    .end(JSON.stringify({size:apk.size,updatedAt:apk.updatedAt}));
  const {size,etag}=apk;
  const range=(!req.headers['if-range'] || req.headers['if-range']===etag) && req.headers.range;
  let start=0,end=size-1;
  if (range) {
    const m=/^bytes=(\d*)-(\d*)$/.exec(range);
    if (!m || (!m[1]&&!m[2])) return res.writeHead(416,{'Content-Range':'bytes */'+size}).end();
    start=m[1] ? Number(m[1]) : Math.max(0,size-Number(m[2]));
    if (m[1]&&m[2]) end=Math.min(end,Number(m[2]));
    if(start>end) return res.writeHead(416,{'Content-Range':'bytes */'+size}).end();
    res.setHeader('Content-Range','bytes '+start+'-'+end+'/'+size);
  }
  res.writeHead(range?206:200,{
    'Content-Type':'application/vnd.android.package-archive',
    'Content-Disposition':'attachment; filename="Spotifree.apk"',
    'Accept-Ranges':'bytes','Content-Length':end-start+1,
    'Cache-Control':'public, max-age=120, no-transform',ETag:etag,
    'X-Content-Type-Options':'nosniff'
  });
  if(req.method==='HEAD') return res.end();
  await pipeline(fs.createReadStream(file,{start,end}),res);
}
