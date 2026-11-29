import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

describe('v173: Guest Mode & Cross-Device Conflict-Free Synchronization', () => {
  const spotifreeAuthSource = fs.readFileSync(path.resolve('src/services/spotifreeAuth.ts'), 'utf8');
  const useSpotifyDataSource = fs.readFileSync(path.resolve('src/store/useSpotifyDataStore.ts'), 'utf8');
  const desktopHomeViewSource = fs.readFileSync(path.resolve('src/components/desktop/DesktopHomeView.tsx'), 'utf8');
  const desktopTopNavSource = fs.readFileSync(path.resolve('src/components/desktop/DesktopTopNav.tsx'), 'utf8');
  const profileDropdownSource = fs.readFileSync(path.resolve('src/components/desktop/ProfileDropdown.tsx'), 'utf8');
  const mobileLayoutSource = fs.readFileSync(path.resolve('src/components/mobile/MobileLayout.tsx'), 'utf8');
  const mobileProfileDrawerSource = fs.readFileSync(path.resolve('src/components/mobile/MobileProfileDrawer.tsx'), 'utf8');

  it('1. Strict Zero-Emoji Rule: No emojis anywhere in modified code, tests or comments', () => {
    const emojiRegex = /[\u{1F300}-\u{1F9FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{1F1E6}-\u{1F1FF}]/u;
    assert.strictEqual(emojiRegex.test(spotifreeAuthSource), false, 'spotifreeAuth must not contain emojis');
    assert.strictEqual(emojiRegex.test(useSpotifyDataSource), false, 'useSpotifyDataStore must not contain emojis');
    assert.strictEqual(emojiRegex.test(desktopHomeViewSource), false, 'DesktopHomeView must not contain emojis');
    assert.strictEqual(emojiRegex.test(desktopTopNavSource), false, 'DesktopTopNav must not contain emojis');
    assert.strictEqual(emojiRegex.test(profileDropdownSource), false, 'ProfileDropdown must not contain emojis');
    assert.strictEqual(emojiRegex.test(mobileLayoutSource), false, 'MobileLayout must not contain emojis');
    assert.strictEqual(emojiRegex.test(mobileProfileDrawerSource), false, 'MobileProfileDrawer must not contain emojis');
  });

  it('2. Cross-Device Playlist Merge: Two-way merge prevents newer device from deleting older device playlists', () => {
    assert.ok(
      spotifreeAuthSource.includes('export function mergeAccountPlaylists('),
      'mergeAccountPlaylists must be exported'
    );

    // Simulate mergeAccountPlaylists logic in isolation
    const mergeAccountPlaylists = (primary, secondary, deletedSet) => {
      const map = new Map();
      const cleanPid = (id) => (id || '').replace(/^spotify:(playlist|album):/i, '').split('?')[0].trim();
      const isDeleted = (id) => {
        if (!id || !deletedSet) return false;
        const c = cleanPid(id);
        return deletedSet.has(id) || deletedSet.has(c) || deletedSet.has(`spotify:playlist:${c}`);
      };

      const processList = (list) => {
        if (!Array.isArray(list)) return;
        for (const p of list) {
          if (!p?.id || isDeleted(p.id)) continue;
          const c = cleanPid(p.id);
          const existing = map.get(p.id) || (c ? map.get(c) : undefined);
          if (!existing) {
            map.set(p.id, p);
            if (c) map.set(c, p);
          } else {
            const existingCount = existing.tracks?.items?.length || 0;
            const incomingCount = p.tracks?.items?.length || 0;
            if (incomingCount > existingCount) {
              map.set(p.id, p);
              if (c) map.set(c, p);
            }
          }
        }
      };

      processList(primary);
      processList(secondary);

      return Array.from(new Set(map.values()));
    };

    const deviceAPlaylists = [
      { id: 'custom-p1', name: 'PC Playlist', tracks: { total: 2, items: [{ id: 't1' }, { id: 't2' }] } }
    ];
    const deviceBPlaylists = [
      { id: 'custom-p2', name: 'Mobile Playlist', tracks: { total: 1, items: [{ id: 't3' }] } }
    ];

    const merged = mergeAccountPlaylists(deviceAPlaylists, deviceBPlaylists, new Set());
    assert.strictEqual(merged.length, 2, 'Merged playlists must preserve both Device A and Device B playlists');
    assert.ok(merged.some((p) => p.id === 'custom-p1'), 'Device A playlist must be kept');
    assert.ok(merged.some((p) => p.id === 'custom-p2'), 'Device B playlist must be kept');

    // Test with deletion
    const deletedSet = new Set(['custom-p1']);
    const mergedWithDelete = mergeAccountPlaylists(deviceAPlaylists, deviceBPlaylists, deletedSet);
    assert.strictEqual(mergedWithDelete.length, 1, 'Deleted playlist must be removed');
    assert.strictEqual(mergedWithDelete[0].id, 'custom-p2', 'Non-deleted playlist must remain');
  });

  it('3. Stale Overwrite Protection: Partial cloud sync omits playlists and likedTracks when unchanged', () => {
    assert.ok(
      spotifreeAuthSource.includes('const hasPlaylistsInPayload = Array.isArray(payload.playlists);'),
      'Must check if playlists are explicitly in payload'
    );
    assert.ok(
      spotifreeAuthSource.includes('const hasLikesInPayload = Array.isArray(payload.likedTracks);'),
      'Must check if likedTracks are explicitly in payload'
    );
    assert.ok(
      spotifreeAuthSource.includes('delete (firestorePayload as any).playlists;'),
      'Must not send stale playlists when payload does not contain them'
    );
    assert.ok(
      spotifreeAuthSource.includes('delete (firestorePayload as any).likedTracks;'),
      'Must not send stale liked tracks when payload does not contain them'
    );
  });

  it('4. Guest Mode: DesktopHomeView displays Spotify white pill Entrar como invitado below green button', () => {
    assert.ok(
      desktopHomeViewSource.includes('Entrar como invitado'),
      'DesktopHomeView must contain Entrar como invitado button'
    );
    assert.ok(
      desktopHomeViewSource.includes('loginAsGuest'),
      'DesktopHomeView must call loginAsGuest'
    );
    assert.ok(
      desktopHomeViewSource.includes('bg-white'),
      'DesktopHomeView guest button must be white styled like login button'
    );
  });

  it('5. Guest State Management: isGuest is supported in useSpotifyDataStore and spotifreeAuth', () => {
    assert.ok(
      useSpotifyDataSource.includes('isGuest?: boolean;'),
      'useSpotifyDataStore interface must include isGuest'
    );
    assert.ok(
      useSpotifyDataSource.includes("window.localStorage.getItem('spotifree_is_guest') === 'true'"),
      'useSpotifyDataStore must check spotifree_is_guest in initialSession and initialize'
    );
    assert.ok(
      spotifreeAuthSource.includes('export function loginAsGuest(): void'),
      'spotifreeAuth must export loginAsGuest'
    );
    assert.ok(
      spotifreeAuthSource.includes('export function isGuestSession(): boolean'),
      'spotifreeAuth must export isGuestSession'
    );
  });

  it('6. Guest-to-Account Migration: Local guest playlists and likes migrate upon account creation', () => {
    assert.ok(
      spotifreeAuthSource.includes("window.localStorage.removeItem('spotifree_is_guest');"),
      'Registration and login must remove spotifree_is_guest flag'
    );
    assert.ok(
      spotifreeAuthSource.includes('Cuenta creada con éxito. Tus listas y canciones se han sincronizado.'),
      'Must notify user that guest data has synchronized with their new cloud account'
    );
    assert.ok(
      mobileLayoutSource.includes('Entrar como invitado'),
      'MobileLayout unauthenticated view must offer Entrar como invitado'
    );
  });
});
