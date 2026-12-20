// Separate from user downloads. No signed links or request credentials in storage.
const deviceAudio = (() => {
  const MB = 1000000;
  let database;
  function open() {
    if (!database) database = new Promise((resolve, reject) => {
      const request = indexedDB.open('spotifree-replay-v1', 1);
      request.onupgradeneeded = () => {
        for (const name of ['state','tracks','parts']) request.result.createObjectStore(name);
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    }).catch(error => { database = null; throw error; });
    return database;
  }
  const read = request => new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  async function transaction(fn) {
    const db = await open();
    const tx = db.transaction(['state','tracks','parts'], 'readwrite');
    const done = new Promise((resolve,reject) => {
      tx.oncomplete = resolve;
      tx.onabort = () => reject(tx.error);
    });
    try {
      const state = tx.objectStore('state');
      const config = await read(state.get(0)) || {limit:250, epoch:0};
      const value = await fn(config, tx.objectStore('tracks'), tx.objectStore('parts'), state);
      await done;
      return value;
    } catch (error) {
      try { tx.abort(); } catch {}
      await done.catch(() => {});
      throw error;
    }
  }
  function remove(track, tracks, parts) {
    tracks.delete(track.key);
    parts.delete(IDBKeyRange.bound([track.key,0],[track.key,Number.MAX_SAFE_INTEGER]));
  }
  async function trim(config, tracks, parts, clear = false) {
    const rows = (await read(tracks.getAll())).sort((a,b) => b.at - a.at);
    let used = 0, count = 0;
    for (const row of rows) {
      if (clear || row.until <= Date.now() || used + row.bytes > config.limit * MB || count >= 500) {
        remove(row, tracks, parts);
      } else {
        used += row.bytes;
        count++;
      }
    }
    return {limit:config.limit, used};
  }
  self.addEventListener('message', event => {
    const msg = event.data;
    if (msg?.type !== 'REPLAY_CACHE' || !event.ports[0]) return;
    event.waitUntil(transaction((config, tracks, parts, state) => {
      if ([0,250,500,1000].includes(msg.limit)) config.limit = msg.limit;
      if (msg.clear || msg.limit === 0) config.epoch++;
      state.put(config, 0);
      return trim(config, tracks, parts, msg.clear);
    }).then(result => event.ports[0].postMessage(result), () => event.ports[0].postMessage(null)));
  });

  function lookup(key, range) {
    return transaction(async (config, tracks, parts) => {
      if (!config.limit) return {};
      const miss = {epoch:config.epoch};
      const track = await read(tracks.get(key));
      if (!track || !track.complete) return miss;
      if (track.until <= Date.now()) {
        remove(track, tracks, parts);
        return miss;
      }
      const match = range && /^bytes=(\d+)-(\d*)$/.exec(range);
      if (range && !match) return miss;
      const start = match ? Number(match[1]) : 0;
      const end = Math.min(track.total - 1, match?.[2] ? Number(match[2]) : track.total - 1);
      if (start > end) return miss;
      const blocks = await read(parts.getAll(IDBKeyRange.bound([key,0],[key,end])));
      const file = new Blob(blocks);
      if (file.size <= end) return miss;
      track.at = Date.now();
      tracks.put(track,key);
      const headers = new Headers(track.headers);
      headers.set('Cache-Control','no-store');
      headers.set('Content-Length',String(end-start+1));
      headers.set('X-Replay-Cache','hit');
      if (range) headers.set('Content-Range','bytes '+start+'-'+end+'/'+track.total);
      return {response:new Response(file.slice(start,end+1,headers.get('Content-Type')),
        {headers,status:range ? 206 : 200})};
    });
  }

  async function save(key, response, epoch) {
    const h = response.headers;
    const policy = h.get('cache-control') || '';
    const seconds = Number(policy.match(/max-age=(\d+)/i)?.[1]) - Number(h.get('age') || 0);
    const id = h.get('X-Stream-Id');
    const mime = h.get('content-type');
    const size = Number(h.get('content-length'));
    const total = Number(h.get('X-Total-Length'));
    const version = h.get('X-Device-Version');
    if (h.get('X-Device-Cache') !== '1' || !id || !/^audio\//i.test(mime) ||
        /no-store|no-cache/i.test(policy) || !(seconds > 0) || !(size > 0 && size <= total && total <= 32000000) ||
        h.get('X-Audio-Source') === 'preview' || h.has('content-disposition')) return;
    const range = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(h.get('content-range'));
    if (response.status === 206 ? !range || +range[3] !== total || +range[2] >= total ||
        +range[2] - +range[1] + 1 !== size : response.status !== 200 || size !== total || range) return;
    if (size < total && !/^"[^"]+"$/.test(version)) return;
    const start = range ? +range[1] : 0;
    const until = Date.now() + Math.min(seconds,86400)*1000;
    const blob = await response.clone().blob();
    if (blob.size !== size) return;
    const signature = JSON.stringify([id,version,mime,total,h.get('X-Audio-Source')]);
    await transaction(async (config, tracks, parts) => {
      if (!config.limit || epoch !== config.epoch) return;
      let track = await read(tracks.get(key));
      if (track && (track.signature !== signature || track.until <= Date.now())) {
        remove(track,tracks,parts);
        track = null;
      }
      if (!track) {
        const headers = {};
        for (const name of ['Content-Type','Accept-Ranges','X-Total-Length','X-Stream-Id',
          'X-Video-Id','X-Audio-Source','X-Audio-Mime','X-Audio-Ext']) {
          if (h.has(name)) headers[name] = h.get(name);
        }
        track = {key,signature,total,headers,until,bytes:0,segments:[]};
      }
      if (track.complete || track.segments.length >= 128) return;
      if (size === total) {
        remove(track,tracks,parts);
        track.segments = [];
        track.bytes = 0;
      }
      if (track.segments.some(([a,b]) => a < start+size && b > start)) return;
      parts.put(blob,[key,start]);
      track.segments.push([start,start+size]);
      track.bytes += size;
      track.complete = track.bytes === total;
      track.until = Math.min(track.until,until);
      track.at = Date.now();
      tracks.put(track,key);
      await trim(config,tracks,parts);
    });
  }
  async function notify(event,response,hit) {
    const client = event.clientId && await self.clients.get(event.clientId);
    const h = response.headers;
    const duration = Number(new URL(event.request.url).searchParams.get('duration'));
    const total = Number(h.get('X-Total-Length'));
    const estimatedKbps = duration > 0 && total > 0 ? Math.round(total*8/1000/duration) : null;
    client?.postMessage?.({type:'REPLAY_STATS',estimatedKbps,hit,bytes:Number(h.get('content-length')) || 0,
      source:h.get('X-Audio-Source'),mime:h.get('Content-Type'),status:response.status});
  }
  return async event => {
    const req = event.request;
    const url = new URL(req.url);
    const allowed = ['videoId','trackId','q','title','artist','duration','opus'];
    if (![...url.searchParams.keys()].every(name => allowed.includes(name))) {
      return {response:await fetch(req)};
    }
    const key = req.url;
    // Never block playback on a locked or unavailable database.
    const result = await Promise.race([lookup(key,req.headers.get('range')).catch(() => ({})),
      new Promise(resolve => setTimeout(() => resolve({}), 50))]);
    const response = result.response || await fetch(req,{cache:'no-store'});
    const background = Promise.allSettled([notify(event,response,!!result.response),
      result.epoch !== undefined && save(key,response,result.epoch)]);
    return {response,background};
  };
})();
