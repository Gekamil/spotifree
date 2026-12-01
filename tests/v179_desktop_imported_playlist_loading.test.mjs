import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();

function readSrc(rel) {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

const MODIFIED_FILES = [
  'api/playlist.js',
  'api/_lib/musicFallback.js',
  'api/_lib/import-playlist.js',
  'src/utils/playlistImporter.ts',
  'src/store/useSpotifyDataStore.ts',
  'src/services/firebase.ts',
  'src/services/spotifreeAuth.ts',
  'src/components/desktop/DesktopPlaylistView.tsx',
  'src/components/mobile/MobilePlaylistView.tsx',
];

test('Strict Zero-Emoji Rule across all modified files and 1.8 changelog highlights', () => {
  const emojiRegex = /[\u{1F300}-\u{1FAFF}\u{1F1E6}-\u{1F1FF}]/u;
  for (const rel of MODIFIED_FILES) {
    const content = readSrc(rel);
    const match = content.match(emojiRegex);
    assert.equal(match, null, `Found forbidden emoji in ${rel}: ${match?.[0]}`);
  }
  const changelog = readSrc('src/data/changelog.ts');
  const v18Block = changelog.slice(0, changelog.indexOf("version: '1.7.1'"));
  assert.equal(v18Block.match(emojiRegex), null, 'Found forbidden emoji in 1.8 changelog section');
});

test('api/playlist.js strips imported-sp- prefix when resolving Spotify playlists', () => {
  const src = readSrc('api/playlist.js');
  const fnStart = src.indexOf('export async function resolveSpotifyPlaylist(');
  const fnSlice = src.slice(fnStart, fnStart + 500);
  assert.ok(fnSlice.includes(".replace(/^imported-sp-/i, '')"), 'resolveSpotifyPlaylist must strip imported-sp-');
  assert.ok(src.includes("id.startsWith('imported-yt-')"), 'handler must handle imported-yt- safely');
});

test('playlistImporter marks imported playlists as custom and auth/store compaction preserves tracks', () => {
  const importerSrc = readSrc('src/utils/playlistImporter.ts');
  const matches = importerSrc.match(/is_custom:\s*true/g) || [];
  assert.ok(matches.length >= 3, 'All imported playlist builders in playlistImporter.ts must set is_custom: true');

  const authSrc = readSrc('src/services/spotifreeAuth.ts');
  const storeSrc = readSrc('src/store/useSpotifyDataStore.ts');
  assert.ok(authSrc.includes('isPreservedListForStorage'), 'spotifreeAuth must use isPreservedListForStorage');
  assert.ok(storeSrc.includes('isPreservedListForStorage'), 'useSpotifyDataStore must use isPreservedListForStorage');
  assert.ok(authSrc.includes('getSharedPlaylistById(p.id)'), 'applyAccountToAppStores must check shared playlist storage fallback');
  assert.ok(authSrc.includes('spotifree_playlist_tracks_${c}'), 'applyAccountToAppStores must warm per-playlist tracks storage');
});

test('DesktopPlaylistView resolves imported playlist tracks locally and handles imported-sp- cleanly', () => {
  const src = readSrc('src/components/desktop/DesktopPlaylistView.tsx');
  assert.ok(src.includes('getSharedPlaylistById'), 'DesktopPlaylistView must fall back to getSharedPlaylistById');
  assert.ok(src.includes('storePlEarly'), 'DesktopPlaylistView useEffect must check store playlists');
  assert.ok(src.includes('isNonRemoteCustom'), 'DesktopPlaylistView must avoid Spotify API fetch for non-Spotify imported/custom lists');
  assert.ok(src.includes("cleanInitId.replace(/^imported-sp-/i, '')"), 'DesktopPlaylistView must strip imported-sp- before fetching Spotify');
  assert.ok(src.includes('activeAbortController.abort()'), 'DesktopPlaylistView must abort/timeout hanging fetches');
  assert.ok(src.includes('id: playlist.id,'), 'DesktopPlaylistView must preserve imported-* playlist ID on update');
  assert.ok(src.includes("playlist.tracks?.items?.length || 0"), 'DesktopPlaylistView must react to async cloud track hydration');
});

test('SoundCloud imported playlist recovery & deduplicateUserPlaylists preservation', () => {
  const mfSrc = readSrc('api/_lib/musicFallback.js');
  const plApiSrc = readSrc('api/playlist.js');
  const impSrc = readSrc('src/utils/playlistImporter.ts');
  const storeSrc = readSrc('src/store/useSpotifyDataStore.ts');
  const authSrc = readSrc('src/services/spotifreeAuth.ts');
  const desktopSrc = readSrc('src/components/desktop/DesktopPlaylistView.tsx');

  assert.ok(mfSrc.includes('export async function resolveSoundCloudPlaylistById('));
  assert.ok(mfSrc.includes('export async function searchSoundCloudPlaylistByName('));
  assert.ok(plApiSrc.includes("id.startsWith('sc-pl-')") && plApiSrc.includes("id.startsWith('sc-search-pl:')"));
  assert.ok(impSrc.includes('sourceUrl:') && impSrc.includes('scPlaylistId'));
  assert.ok(storeSrc.includes('seenIdx') && storeSrc.includes('if (existingPl && (finalPl.tracks?.items?.length || 0) > (existingPl.tracks?.items?.length || 0))'));
  assert.ok(authSrc.includes('hydrateEmptyPlaylistsFromDevice') && authSrc.includes('needsCloudPush'));
  assert.ok(desktopSrc.includes('sc-search-pl:') && desktopSrc.includes('handleReimportFromUrl'));
});
