// Retired Spotify playlists: the app must not link to them, and saved copies must still open
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { RETIRED_PLAYLISTS, resolveSpotifyPlaylist } from '../api/playlist.js';

const retired = Object.keys(RETIRED_PLAYLISTS);
for (const id of Object.values(RETIRED_PLAYLISTS)) assert(!RETIRED_PLAYLISTS[id], `${id} replaces one and is retired too`);

for (const file of fs.readdirSync('src', { recursive: true }).filter((f) => /\.tsx?$/.test(f))) {
  const code = fs.readFileSync(path.join('src', file), 'utf8');
  for (const id of retired) assert(!code.includes(id), `${file} links to retired playlist ${id}`);
}

const realFetch = globalThis.fetch;
const asked = [];
globalThis.fetch = async (url) => {
  asked.push(String(url));
  const entity = { name: 'MANSIÓN REGGAETÓN', trackList: [{ uri: 'spotify:track:0VjIjW4GlUZAMYd2vXMi3b', title: 'Bichote', subtitle: 'Anuel AA', duration: 180000 }] };
  const html = `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify({ props: { pageProps: { state: { data: { entity } } } } })}</script>`;
  return new Response(String(url).includes('/embed/') ? html : '{}', { status: 200 });
};
try {
  const saved = '37i9dQZF1DX8SfyweGQcsQ';
  const result = await resolveSpotifyPlaylist(saved);
  assert.equal(result.id, saved, 'keeps the id saved in the library');
  assert.equal(result.tracks.items[0].name, 'Bichote');
  assert(!asked.some((url) => url.includes(saved)), 'never asks Spotify for the retired id');
} finally {
  globalThis.fetch = realFetch;
}
console.log('retired_playlists: ok');
