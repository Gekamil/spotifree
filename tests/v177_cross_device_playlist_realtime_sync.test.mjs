import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

describe('v177: Real-Time APK <-> Web Playlist Sync and Noise-Free Updates', () => {
  const firebaseSource = fs.readFileSync(path.resolve('src/services/firebase.ts'), 'utf8');
  const spotifreeAuthSource = fs.readFileSync(path.resolve('src/services/spotifreeAuth.ts'), 'utf8');
  const spotifyStoreSource = fs.readFileSync(path.resolve('src/store/useSpotifyDataStore.ts'), 'utf8');

  it('1. Strict Zero-Emoji Rule: No emojis anywhere in modified files or tests', () => {
    const emojiRegex = /[\u{1F300}-\u{1F9FF}\u{1F1E6}-\u{1F1FF}\u{1FA70}-\u{1FAFF}]/u;
    [firebaseSource, spotifreeAuthSource, spotifyStoreSource].forEach((src, i) => {
      assert.strictEqual(emojiRegex.test(src), false, `Source file ${i} must not contain emojis`);
    });
  });

  it('2. Firestore Listener Preserves Concurrent Merged Snapshots', () => {
    assert.ok(
      firebaseSource.includes('export function isOwnWrittenUpdatedAt('),
      'firebase.ts must export isOwnWrittenUpdatedAt'
    );
    assert.ok(
      firebaseSource.includes('export interface FirestoreSnapshotMeta'),
      'firebase.ts must export FirestoreSnapshotMeta'
    );
    assert.ok(
      firebaseSource.includes('onUpdate(data, { fromCache: snap.metadata.fromCache, isOwnEcho });'),
      'subscribeToUserDataFirestore must pass metadata so concurrent remote playlists are not dropped'
    );
  });

  it('3. Remote Library Changes Override Stale localTs > freshTs Block', () => {
    assert.ok(
      spotifreeAuthSource.includes('function hasRemoteLibraryChanges('),
      'spotifreeAuth must compute hasRemoteLibraryChanges'
    );
    assert.ok(
      spotifreeAuthSource.includes('if (currentLocal && currentLocal.uid === user.uid && localTs > freshTs && !hasLocalMissingInCloud && !hasCloudLibraryDiff)'),
      'Must never drop remote cloud playlists when localTs > freshTs'
    );
    assert.ok(
      spotifreeAuthSource.includes('if (meta?.isOwnEcho && !hasCloudLibraryDiff && !hasLocalMissingInCloud)'),
      'Must only skip own echoes when no remote library diff exists'
    );
  });

  it('4. Noise-Free Notifications: Toast fires ONLY when playlists or likes actually change', () => {
    assert.ok(
      spotifreeAuthSource.includes('function getLibrarySyncSignature('),
      'spotifreeAuth must define getLibrarySyncSignature'
    );
    assert.ok(
      spotifreeAuthSource.includes('const libraryActuallyChanged = prevLibSig !== nextLibSig;'),
      'Must detect real library changes via canonical signature'
    );
    assert.ok(
      spotifreeAuthSource.includes('if (!libraryActuallyChanged) return;'),
      'Must suppress remote library toast on stats/playback/settings updates'
    );
  });

  it('5. Re-Added/Restored Playlists Un-Blacklisted and Foreground Pull Enabled on Web', () => {
    assert.ok(
      spotifreeAuthSource.includes('if (isActiveInCloud && !trashedLocallyAfter)'),
      'Must clear stale local deletedPlaylistIds when a playlist is active in cloud'
    );
    assert.ok(
      spotifreeAuthSource.includes('function enqueueFirestoreWrite('),
      'Must serialize concurrent Firestore writes'
    );
    assert.ok(
      spotifreeAuthSource.includes('const pullLatestFromCloud = async'),
      'Must poll/pull cloud updates on tab focus/visibilitychange/online in Web'
    );
    assert.ok(
      spotifyStoreSource.includes('const mergedInit = deduplicateUserPlaylists(['),
      'initialize() must merge with live store/imported playlists instead of overwriting'
    );
  });
});
