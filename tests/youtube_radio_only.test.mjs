import test from 'node:test';
import assert from 'node:assert/strict';
import handler from '../api/audio.js';

test('when Music is unavailable only the same video’s YouTube Mix supplies tracks, in order', async t => {
  const seed = 'kJQP7kiw5Fk';
  const ids = [seed,'abcdefghijk','12345678901'];
  const contents = ids.map(videoId=>({playlistPanelVideoRenderer:{videoId,title:{simpleText:videoId}}}));
  const data = {contents:{twoColumnWatchNextResults:{playlist:{playlist:{contents}}}}};
  const calls = [];
  t.mock.method(globalThis,'fetch',async url=>{
    calls.push(url);
    if (calls.length===1) return new Response(null,{status:403});
    return new Response('<script>var ytInitialData = '+JSON.stringify(data)+';</script>');
  });
  let result;
  await handler({method:'GET',headers:{},url:'/api/audio/recommendations?videoId='+seed,query:{videoId:seed,action:'recommendations'}},
    {setHeader(){},status(){return this},json(value){result=value}});
  assert.equal(calls.length,2);
  assert.equal(calls[1],'https://www.youtube.com/watch?v='+seed+'&list=RD'+seed);
  assert.equal(result.source,'youtube-mix');
  assert.deepEqual(result.tracks.map(t=>t.id),ids.slice(1).map(id=>'yt-'+id));
});
