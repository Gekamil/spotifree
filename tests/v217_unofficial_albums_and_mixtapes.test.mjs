import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  getUnofficialReleaseById,
  getUnofficialReleasesForArtist,
  searchUnofficialCatalog,
  UNOFFICIAL_RELEASES,
} from '../src/data/unofficialReleases.js';
import {
  filterAndSortDiscography,
  formatDesktopReleaseSubtitle,
  formatMobileReleaseSubtitle,
  mergeUnofficialArtistDiscography,
} from '../src/utils/artistDiscography.ts';

const ROOT = process.cwd();
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

test('Curated unofficial archive includes Frank Ocean nostalgia ULTRA with American Wedding & iconic mixtapes', () => {
  assert.ok(UNOFFICIAL_RELEASES.length >= 25);

  const byQuery = searchUnofficialCatalog('frank ocean nostalgia');
  assert.equal(byQuery.albums[0]?.name, 'nostalgia, ULTRA.');
  assert.equal(byQuery.albums[0]?.id, 'alb-unrel-frank-ocean-nostalgia-ultra');
  assert.ok(byQuery.playlists.some((p) => p.id === 'alb-unrel-frank-ocean-nostalgia-ultra'));

  const bySong = searchUnofficialCatalog('american wedding');
  assert.ok(bySong.tracks.some((t) => t.name === 'American Wedding' && t.artists[0].name === 'Frank Ocean'));
  assert.ok(bySong.albums.some((a) => a.name === 'nostalgia, ULTRA.'));

  const yandhi = searchUnofficialCatalog('yandhi');
  assert.equal(yandhi.albums[0]?.name, 'Yandhi');
  assert.equal(yandhi.albums[0]?.artists?.[0]?.name, 'Kanye West');

  const exmilitary = searchUnofficialCatalog('exmilitary');
  assert.equal(exmilitary.albums[0]?.name, 'Exmilitary');
  assert.equal(exmilitary.albums[0]?.artists?.[0]?.name, 'Death Grips');
});

test('getUnofficialReleasesForArtist handles accents, $ symbols, and collaborative releases', () => {
  const frank = getUnofficialReleasesForArtist('Frank Ocean');
  assert.ok(frank.some((r) => r.name === 'nostalgia, ULTRA.'));
  assert.ok(frank.some((r) => r.name === 'Endless'));

  const asap = getUnofficialReleasesForArtist('A$AP Rocky');
  assert.ok(asap.some((r) => r.name.includes('Live.Love.A$AP')));

  const uzi = getUnofficialReleasesForArtist('Lil Uzi Vert');
  assert.ok(uzi.some((r) => r.name === '16*29'));
});

test('getUnofficialReleaseById resolves canonical and unprefixed IDs with full tracklists', () => {
  const rel1 = getUnofficialReleaseById('alb-unrel-frank-ocean-nostalgia-ultra');
  const rel2 = getUnofficialReleaseById('unrel-frank-ocean-nostalgia-ultra');
  assert.ok(rel1 && rel2);
  assert.equal(rel1.id, rel2.id);
  assert.equal(rel1.type, 'album');
  assert.ok(rel1.tracks.items.some((t) => t.name === 'American Wedding'));
  assert.ok(rel1.tracks.items.some((t) => t.name === 'Strawberry Swing'));
});

test('mergeUnofficialArtistDiscography injects unofficial albums & keeps Álbumes/Popular filtering working', () => {
  const official = [
    { id: 'alb-1', name: 'Blonde', cover: 'https://example.com/b.jpg', year: '2016', recordType: 'album', fans: 900000 },
  ];
  const merged = mergeUnofficialArtistDiscography(official, 'Frank Ocean', 'https://example.com/fo.jpg');
  assert.ok(merged.some((d) => d.name === 'Blonde'));
  assert.ok(merged.some((d) => d.name === 'nostalgia, ULTRA.' && d.isUnofficial === true));
  assert.ok(merged.some((d) => d.name === 'Endless' && d.isUnofficial === true));

  const albumsOnly = filterAndSortDiscography(merged, 'album');
  assert.ok(albumsOnly.some((d) => d.name === 'nostalgia, ULTRA.'));

  const nu = merged.find((d) => d.name === 'nostalgia, ULTRA.');
  assert.match(formatDesktopReleaseSubtitle(nu), /Mixtape/);
  assert.match(formatMobileReleaseSubtitle(nu), /Mixtape/);
});

test('Search, discover, playlist, albumService, and search views wire unofficial releases cleanly', () => {
  assert.match(read('api/search.js'), /searchUnofficialCatalog/);
  assert.match(read('api/search.js'), /searchDynamicUnofficialAlbumsAndSets/);
  assert.match(read('api/playlist.js'), /hydrateUnofficialRelease/);
  assert.match(read('api/playlist.js'), /alb-sc-pl-/);
  assert.match(read('api/metadata.js'), /getUnofficialDiscographyForArtist/);
  assert.match(read('src/services/spotifyApi.ts'), /searchUnofficialCatalog/);
  assert.match(read('src/services/spotifyApi.ts'), /getUnofficialReleaseById/);
  assert.match(read('src/services/albumService.ts'), /getUnofficialReleaseById/);
  assert.match(read('src/components/desktop/DesktopSearchView.tsx'), /sc-pl-/);
  assert.match(read('src/components/mobile/MobileSearchView.tsx'), /sc-pl-/);
  assert.match(read('src/components/desktop/DesktopPlaylistView.tsx'), /mergeUnofficialArtistDiscography/);
  assert.match(read('src/components/mobile/MobilePlaylistView.tsx'), /mergeUnofficialArtistDiscography/);
});

test('Unofficial catalog modules obey Zero-Emoji rule', () => {
  const emojiRegex = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;
  for (const rel of [
    'src/data/unofficialReleases.js',
    'src/data/unofficialReleases.d.ts',
    'api/_lib/unofficialCatalog.js',
    'src/utils/artistDiscography.ts',
    'src/services/albumService.ts',
  ]) {
    assert.equal(emojiRegex.test(read(rel)), false, `${rel} must remain emoji-free`);
  }
});
