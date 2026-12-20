import { serveApk } from './apk-mirror.mjs';
// Standalone production server. Only expose dist and the public API handlers.
// Do not forward traffic to the old catch-all deployment.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { pathToFileURL } from 'node:url';

const root = path.resolve('dist');
const version = JSON.parse(fs.readFileSync('package.json','utf8')).version;
const {rewrites} = JSON.parse(fs.readFileSync('vercel.json','utf8'));
const aliases = rewrites.filter(r => r.destination.startsWith('/api/'));
const handlers = new Map(['audio','metadata','login','auth','search','lyrics','playlist','tts','groq']
  .map(name => ['/api/'+name, () => import('../api/'+name+'.js')]));
const types = {
  '.html':'text/html; charset=utf-8','.css':'text/css','.js':'text/javascript',
  '.mjs':'text/javascript','.json':'application/json','.webmanifest':'application/manifest+json',
  '.wasm':'application/wasm','.svg':'image/svg+xml','.woff2':'font/woff2','.woff':'font/woff',
  '.webp':'image/webp','.jpg':'image/jpeg','.jpeg':'image/jpeg','.png':'image/png',
  '.avif':'image/avif','.ico':'image/x-icon','.mp3':'audio/mpeg','.mp4':'video/mp4',
};
export function route(url) {
  for (const {source,destination} of aliases) {
    const prefix = source.endsWith('(.*)') ? source.slice(0,-4) : null;
    if (prefix ? !url.pathname.startsWith(prefix) : url.pathname !== source) continue;
    const target = new URL(destination.replace('$1',()=>url.pathname.slice(prefix?.length ?? 0)),url.origin);
    url.pathname = target.pathname;
    target.searchParams.forEach((value,key)=>url.searchParams.set(key,value));
    break;
  }
  return url;
}

async function serveApi(req,res,url) {
  const load = handlers.get(route(url).pathname);
  if (!load) return res.writeHead(404).end();
  res.status = code => { res.statusCode=code; return res; };
  res.json = data => { res.setHeader('Content-Type','application/json'); return res.end(JSON.stringify(data)); };
  res.send = data => Buffer.isBuffer(data) || typeof data==='string' ? res.end(data) : res.json(data);
  req.url = url.pathname+url.search;
  req.query = Object.fromEntries(url.searchParams);
  if (req.method==='POST' && /application\/json/i.test(req.headers['content-type']||'')) {
    const parts=[];
    let size=0;
    for await (const part of req) {
      size+=part.length;
      if (size>4*1024*1024) return res.status(413).end();
      parts.push(part);
    }
    try { req.body=JSON.parse(Buffer.concat(parts).toString()||'{}'); }
    catch { return res.status(400).json({error:'Invalid JSON'}); }
  }
  if (url.pathname==='/api/tts' || url.pathname==='/api/groq') {
    res.setHeader('Cache-Control','no-store');
    if (req.method!=='POST' && req.method!=='GET') return res.status(405).end();
    if (url.pathname==='/api/tts' && String(req.query.text || req.body?.text || '').length>1200)
      return res.status(413).json({error:'Speech too long'});
  }
  const handler = (await load()).default;
  return handler(req,res);
}

const compressed = new Map();
async function serve(req,res) {
  const url = new URL(req.url,'http://localhost');
  if (url.pathname==='/health') {
    const ready=fs.existsSync(path.join(root,'index.html'));
    return res.writeHead(ready?200:503,{'Content-Type':'application/json','Cache-Control':'no-store'})
      .end(JSON.stringify({version,ready}));
  }
  if (url.pathname.startsWith('/api/')) return serveApi(req,res,url);
  if (!['GET','HEAD'].includes(req.method)) return res.writeHead(405).end();
  if (url.pathname==='/Spotifree.apk' || url.pathname==='/apk.json')
    return serveApk(req,res,url.pathname==='/apk.json');
  const requested = ['/instalar','/install'].includes(url.pathname) ? '/instalar.html' : decodeURIComponent(url.pathname);
  const file=path.resolve(root,'.'+requested);
  if (file!==root && !file.startsWith(root+path.sep)) return res.writeHead(404).end();
  const actual=fs.statSync(file,{throwIfNoEntry:false})?.isFile() ? file :
    (requested.startsWith('/assets/') ? null : path.join(root,'index.html'));
  if (!actual) return res.writeHead(404).end();
  const ext=path.extname(actual);
  const hashed=actual.startsWith(path.join(root,'assets')+path.sep) && /-[\w-]{8,}\./.test(path.basename(actual));
  res.setHeader('Content-Type',types[ext]||'application/octet-stream');
  res.setHeader('Cache-Control',hashed?'public,max-age=31536000,immutable':'no-cache');
  res.setHeader('Vary','Accept-Encoding');
  if (/\bgzip\b/.test(req.headers['accept-encoding']||'') && ['.html','.js','.css','.json','.svg'].includes(ext)) {
    let bytes=compressed.get(actual);
    if (!bytes) {
      bytes=gzipSync(await fs.promises.readFile(actual),{level:4});
      if (compressed.size<100 && bytes.length<2000000) compressed.set(actual,bytes);
    }
    res.setHeader('Content-Encoding','gzip');
    return res.end(bytes);
  }
  fs.createReadStream(actual).on('error',()=>res.destroy()).pipe(res);
}
export function createServer() {
  return http.createServer((req,res)=>serve(req,res).catch(()=>{
    if (res.headersSent) return res.destroy();
    res.writeHead(500,{'Content-Type':'application/json'}).end('{"error":"Service unavailable"}');
  }));
}
if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href)
  createServer().listen(Number(process.env.PORT)||10000,'0.0.0.0');
