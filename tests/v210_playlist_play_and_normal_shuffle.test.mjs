import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire, registerHooks } from 'node:module';
import { pathToFileURL, fileURLToPath } from 'node:url';

const ROOT = path.resolve(import.meta.dirname, '..');
const require = createRequire(import.meta.url);
const ts = require(path.join(ROOT, 'node_modules/typescript/lib/typescript.js'));

function setupBrowserGlobals() {
  const lsData = {};
  if (!globalThis.window) {
    globalThis.window = {
      location: { origin: 'http://localhost:3000', pathname: '/', search: '', hash: '' },
      localStorage: {
        getItem: (k) => (k in lsData ? lsData[k] : null),
        setItem: (k, v) => { lsData[k] = String(v); },
        removeItem: (k) => { delete lsData[k]; },
      },
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => {},
      CustomEvent: class CustomEvent { constructor(t, d) { this.type = t; this.detail = d?.detail; } },
      matchMedia: () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }),
    };
  }
  if (!globalThis.localStorage) globalThis.localStorage = globalThis.window.localStorage;
  try {
    if (!globalThis.navigator) {
      Object.defineProperty(globalThis, 'navigator', {
        value: { mediaSession: null, userAgent: 'node' },
        configurable: true,
      });
    }
  } catch {}
  if (!globalThis.document) {
    globalThis.document = { visibilityState: 'visible', addEventListener: () => {} };
  }
}

let tsHooksRegistered = false;
function ensureTsHooks() {
  if (tsHooksRegistered) return;
  tsHooksRegistered = true;
  registerHooks({
    resolve(specifier, context, nextResolve) {
      if (specifier.startsWith('./') || specifier.startsWith('../')) {
        const parentPath = context.parentURL ? fileURLToPath(context.parentURL) : path.join(ROOT, 'index.js');
        const dir = path.dirname(parentPath);
        for (const ext of ['', '.ts', '.tsx', '.js', '.mjs']) {
          const candidate = path.resolve(dir, specifier + ext);
          if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
            return { url: pathToFileURL(candidate).href, shortCircuit: true };
          }
        }
      }
      return nextResolve(specifier, context);
    },
    load(url, context, nextLoad) {
      if (url.endsWith('.ts') || url.endsWith('.tsx')) {
        const filePath = fileURLToPath(url);
        const source = fs.readFileSync(filePath, 'utf8');
        const transpiled = ts.transpileModule(source, {
          fileName: filePath,
          compilerOptions: {
            module: ts.ModuleKind.ESNext,
            target: ts.ScriptTarget.ES2022,
            jsx: ts.JsxEmit.ReactJSX,
            esModuleInterop: true,
          },
        });
        return { format: 'module', source: transpiled.outputText, shortCircuit: true };
      }
      return nextLoad(url, context);
    },
  });
}

const makeTracks = (n, playlistId = 'pl-test-1') =>
  Array.from({ length: n }, (_, i) => ({
    id: `trk-${i + 1}`,
    name: `Track ${i + 1}`,
    duration_ms: 190000,
    artists: [{ id: `art-${(i % 4) + 1}`, name: `Artist ${(i % 4) + 1}` }],
    album: { id: `alb-${i + 1}`, name: `Album ${i + 1}`, images: [{ url: 'https://example.com/cover.jpg' }] },
    playlistId,
  }));

describe('v210: Playlist Play All, First-Track Play, and Normal Shuffle Progression', async () => {
  setupBrowserGlobals();
  ensureTsHooks();

  const { usePlayerStore } = await import(pathToFileURL(path.join(ROOT, 'src/store/usePlayerStore.ts')).href);
  const { useSpotifyDataStore } = await import(pathToFileURL(path.join(ROOT, 'src/store/useSpotifyDataStore.ts')).href);

  function resetPlayer(mode = 'off') {
    usePlayerStore.setState({
      currentTrack: null,
      currentContextId: null,
      currentContextName: null,
      isPlaying: false,
      progressMs: 0,
      durationMs: 0,
      queue: [],
      originalQueue: [],
      history: [],
      playedInShuffle: [],
      preselectedNextTrackId: null,
      shuffleMode: mode,
      isShuffle: mode !== 'off',
      repeatMode: 'off',
    });
    usePlayerStore.isSkippingLock = false;
  }

  it('merges smart picks into the live queue from YouTube and preserves manual additions', async (t) => {
    resetPlayer('smart');
    const [current, next, manual] = makeTracks(3);
    const picks = makeTracks(15).slice(3);
    let resolve;
    const pending = new Promise(done => { resolve = done; });
    t.mock.method(globalThis, 'fetch', async url => {
      assert.ok(url.startsWith('/api/audio/recommendations?'));
      return pending;
    });
    usePlayerStore.setState({ currentTrack: current, queue: [current,next], originalQueue: [current,next] });
    const load = usePlayerStore.getState().populateSmartShuffleRecommendations();
    usePlayerStore.getState().addToQueue(manual);
    resolve(Response.json({tracks: [current, manual, ...picks, ...picks]}));
    await load;
    const s = usePlayerStore.getState();
    const upcoming = s.getUpcomingTracks(30);
    assert.ok(upcoming.length >= 10);
    assert.equal(s.getNextTrack().id, upcoming[0].id);
    assert.equal(upcoming[0].id, manual.id);
    assert.ok(upcoming[1].isSmartRecommendation);
    assert.deepEqual(upcoming.filter(x => !x.isSmartRecommendation).map(x => x.id), [manual.id, next.id]);
    assert.equal(new Set(upcoming.map(x => x.id)).size, upcoming.length);
    s.setShuffleMode('all');
    assert.deepEqual(usePlayerStore.getState().queue.map(x => x.id).sort(), [current.id,next.id,manual.id].sort());
  });

  it('only requests the YouTube radio of the active recording, including when it fails', async t => {
    resetPlayer('smart');
    const [current,next] = makeTracks(2);
    usePlayerStore.setState({currentTrack:current,queue:[current,next],originalQueue:[current,next]});
    const old = window.__audioEngine;
    window.__audioEngine = {currentTrackId:current.id,getActiveVideoInfo:()=>({videoId:'pKNOCROQOLI'})};
    t.after(()=>{window.__audioEngine=old});
    const calls = [];
    t.mock.method(globalThis,'fetch',async url=>{calls.push(url);return new Response(null,{status:503})});
    await usePlayerStore.getState().populateSmartShuffleRecommendations();
    assert.equal(calls.length,1);
    assert.ok(calls[0].startsWith('/api/audio/recommendations?'));
    assert.equal(new URL(calls[0],'https://localhost').searchParams.get('videoId'),'pKNOCROQOLI');
    assert.deepEqual(usePlayerStore.getState().queue,[current,next]);
  });

  it('playlist footer and queue share the active YouTube recording, preserving order and manual exclusions',async t=>{
    const {playlistRadio,youtubeRadio}=await import('../src/services/youtubeRadio.ts');
    const [current,existing,a,b,c] = makeTracks(5);
    const old = window.__audioEngine;
    window.__audioEngine={currentTrackId:current.id,getActiveVideoInfo:()=>({videoId:'pKNOCROQOLI'})};
    t.after(()=>{window.__audioEngine=old});
    const calls=[];
    t.mock.method(globalThis,'fetch',async url=>{
      calls.push(url);
      return Response.json({tracks:[existing,{...a,isSmartRecommendation:true},b,a,c]});
    });
    const [footer,queue]=await Promise.all([
      playlistRadio(current,[current,existing],0,new Set([b.id]),new Set(),()=>true),
      youtubeRadio(current,()=>true)
    ]);
    assert.equal(calls.length,2);
    assert.equal(calls.filter(url=>url.includes('videoId=pKNOCROQOLI')).length,1);
    assert.equal(queue.length,5);
    assert.deepEqual(footer.map(x=>x.id),[a.id,c.id]);
    assert.equal(footer[0].isSmartRecommendation,false);
    assert.deepEqual(await playlistRadio(current,[],0,new Set(),new Set(),()=>false),[]);
  });

  it('rotates multiple YouTube mixes on refresh and skips unrelated playback', async t=>{
    const {playlistRadio}=await import('../src/services/youtubeRadio.ts');
    const tracks=makeTracks(16);
    const calls=[];
    t.mock.method(globalThis,'fetch',async url=>{
      const title=new URL(url,'https://localhost').searchParams.get('title');
      calls.push(title);
      return Response.json({tracks:makeTracks(10).map((row,i)=>({...row,id:title+'-recommendation-'+i,name:title+' Pick '+i}))});
    });
    let previous=[];
    const seen=new Set();
    const batches=[];
    for (let offset=0;offset<3;offset++){
      const rows=await playlistRadio(tracks[0],tracks,offset,seen,new Set(),()=>true,previous);
      assert.equal(rows.length,8);
      const titles=calls.splice(0);
      assert.equal(new Set(titles).size,4);
      assert.deepEqual(rows.slice(0,4).map(x=>x.name),titles.map(name=>name+' Pick 0'));
      batches.push(titles.slice().sort());
      rows.forEach(x=>seen.add(x.id));
      previous=rows;
    }
    assert.equal(seen.size,24);
    assert.notDeepEqual(batches[0],batches[1]);
    assert.notDeepEqual(batches[1],batches[2]);
    await playlistRadio(makeTracks(17)[16],tracks,0,new Set(),new Set(),()=>true);
    assert.ok(!calls.includes('Track 17'));
  });

  it('uses another YouTube mix after exhaustion and tolerates an unavailable seed',async t=>{
    const {playlistRadio}=await import('../src/services/youtubeRadio.ts');
    const [a,b,c,d,e]=makeTracks(5);
    t.mock.method(globalThis,'fetch',async url=>{
      const title=new URL(url,'https://localhost').searchParams.get('title');
      if(title===a.name) throw Error('unavailable');
      return Response.json({tracks:title===b.name?[c,d]:[c,d,e]});
    });
    const first=await playlistRadio(null,[a,b],0,new Set(),new Set(),()=>true);
    assert.deepEqual(first.map(x=>x.id),[c.id,d.id]);
    const second=await playlistRadio(null,[a,b],1,new Set(),new Set(),()=>true,first);
    assert.deepEqual(second.map(x=>x.id),[e.id]);
  });

  it('moves played and distant manual picks into the upcoming shuffle once and in order', () => {
    resetPlayer('all');
    const tracks = makeTracks(50);
    usePlayerStore.setState({currentTrack: tracks[2], queue: tracks, originalQueue: tracks});
    const s = usePlayerStore.getState();
    s.addToQueue(tracks[0]);
    s.addToQueue(tracks[49]);
    assert.deepEqual(s.getUpcomingTracks(2).map(t => t.id),[tracks[0].id,tracks[49].id]);
    assert.equal(s.getNextTrack().id, tracks[0].id);
    assert.equal(usePlayerStore.getState().queue.length, 50);
    assert.deepEqual(usePlayerStore.getState().originalQueue, tracks);
  });

  for (const change of ['context','mode']) {
    it('discards smart results after a change of ' + change, async t => {
      resetPlayer('smart');
      const [current, next, other] = makeTracks(3);
      usePlayerStore.setState({currentTrack:current,queue:[current,next],originalQueue:[current,next],currentContextId:'old'});
      t.mock.method(globalThis,'fetch',async () => Response.json({tracks:[other]}));
      const load = usePlayerStore.getState().populateSmartShuffleRecommendations();
      if (change === 'mode') usePlayerStore.getState().setShuffleMode('off');
      else usePlayerStore.setState({currentContextId:'new'});
      await load;
      assert.deepEqual(usePlayerStore.getState().queue.map(t=>t.id),[current.id,next.id]);
    });
  }

  it('ignores a late batch after changing the current track', async t => {
    resetPlayer('smart');
    const [current,next,other] = makeTracks(3);
    usePlayerStore.setState({currentTrack: current, queue: [current,next], originalQueue: [current,next]});
    t.mock.method(globalThis, 'fetch', async () => Response.json({tracks:[other]}));
    const load = usePlayerStore.getState().populateSmartShuffleRecommendations();
    usePlayerStore.setState({currentTrack: next});
    await load;
    assert.deepEqual(usePlayerStore.getState().queue, [current,next]);
  });

  it('plays full playlist sequentially when starting from first track and stops cleanly at end', () => {
    const tracks = makeTracks(5, 'pl-seq');
    resetPlayer('off');
    usePlayerStore.getState().playTrack(tracks[0], tracks, 'pl-seq', 'Sequential PL');

    const visited = [usePlayerStore.getState().currentTrack?.id];
    for (let i = 0; i < 4; i++) {
      usePlayerStore.isSkippingLock = false;
      usePlayerStore.getState().nextTrack();
      visited.push(usePlayerStore.getState().currentTrack?.id);
    }
    assert.deepEqual(visited, ['trk-1', 'trk-2', 'trk-3', 'trk-4', 'trk-5']);
    assert.equal(usePlayerStore.getState().originalQueue.length, 5);

    usePlayerStore.isSkippingLock = false;
    usePlayerStore.getState().nextTrack();
    assert.equal(usePlayerStore.getState().isPlaying, false);
  });

  it('normal shuffle (all) shuffles all playlist tracks without dropping queue and preserves originalQueue', () => {
    const tracks = makeTracks(8, 'pl-shuf');
    resetPlayer('off');
    usePlayerStore.getState().playTrack(tracks[0], tracks, 'pl-shuf', 'Shuffle PL');

    usePlayerStore.getState().toggleShuffle(); // off -> all
    let s = usePlayerStore.getState();
    assert.equal(s.shuffleMode, 'all');
    assert.equal(s.isShuffle, true);
    assert.equal(s.queue.length, 8);
    assert.deepEqual(
      s.originalQueue.map((t) => t.id),
      tracks.map((t) => t.id)
    );

    const expected = s.queue.map(t => t.id);
    const played = [s.currentTrack?.id];
    for (let i = 0; i < 7; i++) {
      usePlayerStore.isSkippingLock = false;
      usePlayerStore.getState().nextTrack();
      played.push(usePlayerStore.getState().currentTrack?.id);
    }
    assert.equal(new Set(played).size, 8, 'Normal shuffle must play all 8 unique playlist tracks');

    assert.deepEqual(played, expected);
    assert.deepEqual(s.getUpcomingTracks(30), []);
    assert.equal(s.getNextTrack(), null);
    usePlayerStore.setState({preselectedNextTrackId: played[0]});
    assert.equal(s.getNextTrack(), null, 'A stale preselection cannot restart the queue');
    assert.deepEqual(s.getUpcomingTracks(30), []);

    // Cycling smart -> off must restore un-shuffled playlist order
    usePlayerStore.getState().setShuffleMode('off');
    s = usePlayerStore.getState();
    assert.equal(s.shuffleMode, 'off');
    assert.equal(s.isShuffle, false);
    assert.deepEqual(
      s.queue.map((t) => t.id),
      tracks.map((t) => t.id)
    );
  });

  it('syncContextQueue upgrades a 1-track or empty restored queue into full playlist queue in off and all shuffle modes', () => {
    const tracks = makeTracks(6, 'pl-upgrade');
    resetPlayer('all');
    usePlayerStore.setState({
      currentTrack: tracks[0],
      currentContextId: 'pl-upgrade',
      queue: [tracks[0]],
      originalQueue: [tracks[0]],
      isPlaying: false,
      shuffleMode: 'all',
      isShuffle: true,
    });

    usePlayerStore.getState().syncContextQueue(tracks, 'pl-upgrade', 'Upgraded PL');
    const s = usePlayerStore.getState();
    assert.equal(s.currentTrack?.id, 'trk-1');
    assert.equal(s.queue.length, 6);
    assert.equal(s.originalQueue.length, 6);
    assert.ok(s.getNextTrack() !== null, 'Next track must be available after queue upgrade');
  });

  it('setShuffleMode("all") recovers full playlist from useSpotifyDataStore if originalQueue was slimmed to 1 track', () => {
    const tracks = makeTracks(7, 'pl-recover');
    useSpotifyDataStore.getState().cachePlaylistDetails({
      id: 'pl-recover',
      name: 'Recovered Playlist',
      description: '',
      images: [],
      owner: { id: 'me', display_name: 'Me' },
      tracks: { total: 7, items: tracks },
    });

    resetPlayer('off');
    usePlayerStore.setState({
      currentTrack: tracks[0],
      currentContextId: 'pl-recover',
      queue: [tracks[0]],
      originalQueue: [],
      shuffleMode: 'off',
      isShuffle: false,
    });

    usePlayerStore.getState().setShuffleMode('all');
    const s = usePlayerStore.getState();
    assert.equal(s.shuffleMode, 'all');
    assert.equal(s.isShuffle, true);
    assert.equal(s.queue.length, 7);
    assert.equal(s.originalQueue.length, 7);
  });

  it('UI playlist handlers & sessionSync do not trap users in 1-track queues or desync isShuffle', () => {
    const desktopPl = fs.readFileSync(path.join(ROOT, 'src/components/desktop/DesktopPlaylistView.tsx'), 'utf8');
    const mobilePl = fs.readFileSync(path.join(ROOT, 'src/components/mobile/MobilePlaylistView.tsx'), 'utf8');
    const sessionSync = fs.readFileSync(path.join(ROOT, 'src/services/sessionSync.ts'), 'utf8');
    const playbackSync = fs.readFileSync(path.join(ROOT, 'src/services/playbackSync.ts'), 'utf8');

    assert.ok(desktopPl.includes('pState.syncContextQueue(playableTracks'), 'DesktopPlaylistView must upgrade <=1-track queues via syncContextQueue');
    assert.equal(desktopPl.includes('const sequentialQueue = clickedIndex >= 0'), false, 'DesktopPlaylistView must not rotate original playlist order on click');
    assert.ok(mobilePl.includes('pState.syncContextQueue(playableTracks'), 'MobilePlaylistView must upgrade <=1-track queues via syncContextQueue');
    assert.ok(sessionSync.includes('queue: syncQueue'), 'sessionSync must initialize queue alongside currentTrack');
    assert.ok(sessionSync.includes('originalQueue: syncOrig'), 'sessionSync must initialize originalQueue alongside currentTrack');
    assert.ok(!playbackSync.includes('isShuffle: Boolean(ps.isShuffle)'), 'playbackSync must derive isShuffle cleanly from resolved shuffleMode');
  });
});
