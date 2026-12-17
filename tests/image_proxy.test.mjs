import { afterEach, it } from 'node:test';
import assert from 'node:assert/strict';
import { isAllowedImageUrl, fetchProxiedImage } from '../api/_lib/imageProxy.js';

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

it('allows the cover CDNs and rejects everything else', () => {
  for (const ok of [
    'https://i.scdn.co/image/abc',
    'https://image-cdn-fa.spotifycdn.com/x',
    'https://cdn-images.dzcdn.net/x.jpg',
    'https://i1.sndcdn.com/artworks-x.jpg',
    'https://lh3.googleusercontent.com/x',
    'https://yt3.ggpht.com/x',
  ]) assert.equal(isAllowedImageUrl(ok), true, ok);
  for (const bad of [
    'http://169.254.169.254/latest/meta-data',
    'http://localhost:10000/health',
    'https://evil.com/i.scdn.co',
    'https://scdn.co.evil.com/x',
    'https://evilscdn.co/x',
    'https://i.scdn.co@evil.com/x',
    'https://i.scdn.co:8443/x',
    'https://foo.googleusercontent.com/x',
    'file:///etc/passwd',
    'nope',
  ]) assert.equal(isAllowedImageUrl(bad), false, bad);
});

it('follows a redirect between allowed hosts but not out of them', async () => {
  const redirectTo = (location) => async (url) =>
    String(url).includes('api.deezer.com')
      ? new Response(null, { status: 302, headers: { location } })
      : new Response('img', { headers: { 'content-type': 'image/jpeg' } });

  globalThis.fetch = redirectTo('https://cdn-images.dzcdn.net/x.jpg');
  assert.equal((await fetchProxiedImage('https://api.deezer.com/artist/1/image')).status, 200);

  globalThis.fetch = redirectTo('http://169.254.169.254/');
  assert.equal((await fetchProxiedImage('https://api.deezer.com/artist/1/image')).status, 403);
});

it('rejects content that is not an image', async () => {
  globalThis.fetch = async () => new Response('<html>', { headers: { 'content-type': 'text/html' } });
  assert.equal((await fetchProxiedImage('https://i.scdn.co/x')).status, 415);
});
