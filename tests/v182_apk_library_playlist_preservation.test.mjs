import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();

function readSrc(rel) {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

const MODIFIED_FILES = [
  'src/services/spotifreeAuth.ts',
  'src/services/nativeSpotifyLogin.ts',
  'src/store/useSpotifyDataStore.ts',
];

test('Strict Zero-Emoji Rule across modified files and 1.8 changelog highlights', () => {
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

test('spotifreeAuth preserves active Spotify session and store playlists while isolating unrelated users', () => {
  const src = readSrc('src/services/spotifreeAuth.ts');

  assert.ok(src.includes('function getActiveSpotifySessionPlaylists('), 'getActiveSpotifySessionPlaylists helper must exist');
  assert.ok(src.includes('getLocalDataToMerge(targetUid'), 'getLocalDataToMerge must accept targetUid for compatibility checks');
  assert.ok(src.includes('sessionLists = getActiveSpotifySessionPlaylists('), 'getLocalDataToMerge must include active Spotify session playlists');

  // applyAccountToAppStores must compute combined lists and persist persistedPlaylists rather than overwriting localStorage with empty cloud arrays
  assert.ok(src.includes('let persistedPlaylists: Playlist[] = cleanPlaylists;'), 'applyAccountToAppStores must capture persistedPlaylists');
  assert.ok(src.includes('const preserveExistingStoreLists = !isDifferentUser || storeCookieMatches;'), 'applyAccountToAppStores must gate store preservation by user/cookie match');
  assert.ok(src.includes('persistedPlaylists = combined;'), 'applyAccountToAppStores must persist combined playlists');
  assert.ok(
    src.includes('const slimClean = persistedPlaylists.map(slimPlaylistForStorage);'),
    'user_imported_playlists must persist persistedPlaylists instead of empty cleanPlaylists'
  );
  assert.ok(
    src.includes('syncSavedLibraryIdsFromPlaylists(persistedPlaylists, deletedSet);'),
    'syncSavedLibraryIdsFromPlaylists must receive persistedPlaylists'
  );

  // initAuthListener must recover session/store playlists and push back to Firestore
  assert.ok(src.includes('const sessionListsForUser = getActiveSpotifySessionPlaylists('), 'initAuthListener must check active Spotify session playlists');
  assert.ok(src.includes('recoveredFromSessionOrStore'), 'initAuthListener must trigger needsCloudPush when session/store playlists are recovered');
});

test('nativeSpotifyLogin applies cookie session before syncing merged playlists to Spotifree cloud', () => {
  const src = readSrc('src/services/nativeSpotifyLogin.ts');
  const applyIdx = src.indexOf('useSpotifyDataStore.getState().applyCookieSession(session, cookie);');
  const syncIdx = src.indexOf('await syncSpotifreeAccount(');
  assert.ok(applyIdx > 0, 'loginWithSpotifyNative must call applyCookieSession');
  assert.ok(syncIdx > applyIdx, 'applyCookieSession must run BEFORE syncSpotifreeAccount so store playlists exist when syncing');
  assert.ok(src.includes('playlists: mergedPlaylists'), 'syncSpotifreeAccount must receive mergedPlaylists after native Spotify login');
});

test('useSpotifyDataStore refreshData preserves Spotifree/cookie/guest playlists instead of wiping library with []', () => {
  const src = readSrc('src/store/useSpotifyDataStore.ts');
  const refreshStart = src.indexOf('refreshData: async () => {');
  const refreshSlice = src.slice(refreshStart);

  assert.ok(
    refreshSlice.includes('if (validateSpotifyCookie(savedCookie).valid) {'),
    'refreshData without access token must fall back to valid Spotify cookie session'
  );
  assert.ok(
    refreshSlice.includes('const preservedPlaylists = deduplicateUserPlaylists(['),
    'refreshData when /v1/me returns null must preserve spotifreeAccount + store + guest playlists'
  );
  assert.ok(
    refreshSlice.includes('if (getSavedSpotifreeAccount() || validateSpotifyCookie(savedCookie).valid || isGuest) {'),
    'refreshData catch block must not wipe playlists for active Spotifree/cookie/guest sessions'
  );
});
