import test from 'node:test';
import assert from 'node:assert/strict';
import { loadPlaylistTracks } from '../src/services/loadPlaylistTracks.ts';

test('retry same public list without expired credentials and unwrap only valid songs', async t => {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    calls.push([url, opts.headers]);
    return Response.json(calls.length === 1 ? { tracks: {items: []} } : {
      items: {items:[null, {track:null}, {item:{id:'a',name:'A'}}, {track:{id:'b',name:'B'}}]}
    });
  });
  const result = await loadPlaylistTracks('spotify:playlist:37i9dQZF1DWZjqjZMudx9T', {Authorization:'expired'}, new AbortController().signal);
  assert.deepEqual(result.tracks.items.map(x => x.id), ['a','b']);
  assert.equal(calls.length, 2);
  assert.equal(calls[0][0], calls[1][0]);
  assert.deepEqual(calls[1][1], {});
});

test('failed remote lists stay unavailable and a private collection is never retried anonymously', async t => {
  const mock = t.mock.method(globalThis, 'fetch', async () => Response.json({ tracks:{items:[]} }));
  const signal = new AbortController().signal;
  assert.equal(await loadPlaylistTracks('dz-pl-123', {}, signal), null);
  const liked = await loadPlaylistTracks('collection-tracks',{Authorization:'user'},signal);
  assert.deepEqual(liked.tracks.items, []);
  assert.equal(mock.mock.callCount(),2);
});

test('only recover imported YouTube lists with a provider identifier', async () => {
  const { isCustomLocalPlaylist } = await import('../src/utils/syntheticPlaylist.ts');
  assert.equal(isCustomLocalPlaylist('imported-yt-PLabcdefghijklm'),false);
  assert.equal(isCustomLocalPlaylist('imported-yt-1234'),true);
  assert.equal(isCustomLocalPlaylist('imported-soundcloud-1234'),true);
});
