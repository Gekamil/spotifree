import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes as strip } from 'node:module';

const src = readFileSync('src/services/audioEngine.ts','utf8');
const code = src.slice(src.indexOf('  private recoverEarlyEnd('),src.indexOf('  private checkStuckPlaybackWatchdog(')) + src.slice(src.indexOf('  private videoRetry:'),src.indexOf('    public startCarrier()'));
const id = 'pKNOCROQOLI';

function setup() {
  const timers = [], loads = [], messages = [];
  const state = {isPlaying:true,progressMs:41000,setProgress(ms){this.progressMs=ms}};
  const Engine = new Function('usePlayerStore','setTimeout','playbackMetrics','showGlobalToast',
    strip('class Engine {'+code+'}')+';return Engine')(
      {getState:()=>state},(fn,delay)=>timers.push({fn,delay}),{retry(){}},msg=>messages.push(msg));
  const engine = Object.assign(new Engine(),{
    currentTrackId:'song',currentVideoId:id,playSequenceId:1,activeEngine:'youtube',activeYtIndex:0,
    ytPlayer:{loadVideoById:args=>loads.push(args),playVideo(){},getCurrentTime:()=>41},
    secondaryYtPlayer:{loadVideoById(){}},karaokeState:{active:false},
    pause(){state.isPlaying=false;this.isExplicitlyPaused=true},
    silenceYtDeck(){},applyCurrentVolume(){},startProgressTicker(){},
  });
  const fire=delay=>{
    const index=timers.findIndex(t=>t.delay===delay);
    assert.ok(index>=0,'Missing timer '+delay);
    timers.splice(index,1)[0].fn();
  };
  return {engine,state,loads,timers,fire,messages};
}

test('YouTube error at 41 s and duplicate callbacks never search for another upload',async()=>{
  const {engine,loads,timers,fire}=setup();
  await engine.resolveAndPlayAlternate('Todo El Barrio',id);
  engine.retrySameVideo(id);
  assert.equal(timers.length,1);
  fire(250);
  assert.deepEqual(loads,[{videoId:id,startSeconds:41}]);
  engine.ytPlayer.getCurrentTime=()=>46;
  fire(5500);
  assert.equal(timers.length,0);
});

test('A stalled iframe retries the same ID three times and stops without skipping',()=>{
  const {engine,loads,state,fire,messages}=setup();
  engine.retrySameVideo(id);
  for(const ms of [250,1000,2500]) {
    fire(ms);
    state.progressMs=0;
    fire(5500);
  }
  assert.equal(loads.length,3);
  assert.ok(loads.every(x=>x.videoId===id && x.startSeconds===41));
  assert.equal(state.isPlaying,false);
  assert.equal(state.progressMs,41000);
  assert.equal(messages.length,1);
});

test('Pause, interruption, track change and manual selection cancel delayed recovery',()=>{
  for (const change of [{isExplicitlyPaused:true},{isSystemInterrupted:true},{playSequenceId:2},
    {currentTrackId:'other'},{currentVideoId:'manual-id'},{videoRetry:null}]) {
    const {engine,loads,fire}=setup();
    engine.retrySameVideo(id);
    Object.assign(engine,change);
    fire(250);
    assert.equal(loads.length,0);
  }
});

test('An exact stream is restricted to the requested YouTube ID, including URL renewal',()=>{
  const server=readFileSync('api/audio.js','utf8');
  assert.match(src,/params.set\('exact','1'\)/);
  assert.match(server,/exact\s*\? \{ audioInfo: await extractBestAudioInfo\(explicitId/);
  const refresh=server.slice(server.indexOf('const refreshOrFallbackAudio'),server.indexOf('let { audioInfo, videoId } = exact'));
  assert.ok(refresh.includes('if (exact) return null;'));
  assert.ok(refresh.indexOf('if (exact) return null;') < refresh.indexOf('resolveBestAudioStreamSource('));
});

test('The audio element receives the same video and position when the iframe is stuck',()=>{
  const {engine,fire,loads}=setup();
  let selected;
  Object.assign(engine,{
    audio:{play:()=>Promise.resolve()},activeAudioIndex:0,currentTrackQuery:'song',
    buildStreamUrl:(_track,_query,videoId)=>videoId,
    setHtml5DeckSource:(deck,videoId,position)=>{selected={deck,videoId,position}},
    getEffectiveVolume:()=>0.7,
  });
  engine.retrySameVideo(id);
  fire(250);
  fire(5500);
  fire(1000);
  assert.deepEqual(selected,{deck:0,videoId:id,position:41});
  assert.equal(engine.activeEngine,'html5');
  engine.audio.currentTime=47;
  fire(9500);
  assert.equal(loads.length,1);
});

test('an interrupted recording resumes from its actual position without changing the queue',()=>{
  const {engine,loads,fire}=setup();
  assert.equal(engine.recoverEarlyEnd(94,180),true);
  fire(250);
  assert.deepEqual(loads,[{videoId:id,startSeconds:94}]);
  assert.equal(engine.recoverEarlyEnd(179.8,180),false);
  assert.equal(engine.recoverEarlyEnd(90,NaN),false);
  engine.isExplicitlyPaused=true;
  assert.equal(engine.recoverEarlyEnd(94,180),false);
});

test('the crossfade and ticker never assume the catalog runtime is the end of the video',()=>{
  assert.ok(src.includes('let effectiveTrackEndSec = durSec;'));
  assert.ok(!src.includes('checkOutroTruncation('));
  assert.ok(src.includes('this.recoverEarlyEnd(curTime, durTime)'));
  assert.ok(src.includes('this.recoverEarlyEnd(audioEl.currentTime, audioEl.duration)'));
});
