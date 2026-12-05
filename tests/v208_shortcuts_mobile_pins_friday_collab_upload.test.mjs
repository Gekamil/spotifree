import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');

describe('v208: Dynamic Shortcuts, Mobile Pins, Dynamic Day Headings, Collaborative Menu & Photo Upload', () => {
  it('1. Home shortcut grid computes dynamic most-listened, recent, pinned, and reordered ranking across Desktop & Mobile', () => {
    const helperSrc = fs.readFileSync(path.join(ROOT, 'src/utils/homeShortcuts.ts'), 'utf8');
    assert.ok(helperSrc.includes('export function computeDynamicHomeShortcuts'), 'Must export computeDynamicHomeShortcuts');
    assert.ok(helperSrc.includes('playCounts'), 'Ranking must include direct playlist playCounts');
    assert.ok(helperSrc.includes('trackStats'), 'Ranking must include accumulated trackStats');
    assert.ok(helperSrc.includes('recentTimestamps'), 'Ranking must include recent playlist timestamps');
    assert.ok(helperSrc.includes('is_pinned'), 'Ranking must include pinned state');
    assert.ok(helperSrc.includes('libraryOrderScore'), 'Ranking must respond to library reordering');

    const desktopHome = fs.readFileSync(path.join(ROOT, 'src/components/desktop/DesktopHomeView.tsx'), 'utf8');
    const mobileLayout = fs.readFileSync(path.join(ROOT, 'src/components/mobile/MobileLayout.tsx'), 'utf8');
    const playerStore = fs.readFileSync(path.join(ROOT, 'src/store/usePlayerStore.ts'), 'utf8');

    assert.ok(desktopHome.includes('computeDynamicHomeShortcuts('), 'DesktopHomeView must use computeDynamicHomeShortcuts');
    assert.ok(desktopHome.includes('PLAYLIST_PLAYS_UPDATED_EVENT'), 'DesktopHomeView must react to playlist play updates');
    assert.ok(mobileLayout.includes('computeDynamicHomeShortcuts('), 'MobileLayout must use computeDynamicHomeShortcuts');
    assert.ok(mobileLayout.includes('PLAYLIST_PLAYS_UPDATED_EVENT'), 'MobileLayout must react to playlist play updates');
    assert.ok(playerStore.includes('recordPlaylistPlayCount(resolvedContextId)'), 'usePlayerStore must increment playlist play count on play');
  });

  it('2. Mobile Library and Playlist View display Pin indicators and toggle pin/unpin cleanly', () => {
    const mobileLayout = fs.readFileSync(path.join(ROOT, 'src/components/mobile/MobileLayout.tsx'), 'utf8');
    const mobilePlaylist = fs.readFileSync(path.join(ROOT, 'src/components/mobile/MobilePlaylistView.tsx'), 'utf8');
    const pinUtil = fs.readFileSync(path.join(ROOT, 'src/utils/playlistPin.ts'), 'utf8');

    assert.ok(pinUtil.includes('export function togglePlaylistPin'), 'Must export togglePlaylistPin helper');
    assert.ok(mobileLayout.includes('<PinIcon size={11}'), 'Mobile Grid cards must show PinIcon');
    assert.ok(mobileLayout.includes('<PinIcon size={13}'), 'Mobile List rows must show PinIcon');
    assert.ok(mobileLayout.includes("Fijar en tu biblioteca"), 'Mobile long-press sheet must offer Fijar/Desfijar');
    assert.ok(mobileLayout.includes('togglePlaylistPin(playlistMenuTarget.id)'), 'Mobile library sheet must invoke togglePlaylistPin');
    assert.ok(mobilePlaylist.includes('togglePlaylistPin(activePlaylist.id)'), 'MobilePlaylistView options must invoke togglePlaylistPin');
    assert.ok(mobilePlaylist.includes("Desfijar de tu biblioteca"), 'MobilePlaylistView must toggle pin label');
  });

  it('3. Spotify imported Friday headings adapt dynamically to actual calendar day everywhere', () => {
    const titleHelper = fs.readFileSync(path.join(ROOT, 'src/utils/dynamicShelfTitle.ts'), 'utf8');
    assert.ok(titleHelper.includes('export function normalizeDaySensitiveShelfTitle'), 'Must export normalizeDaySensitiveShelfTitle');
    assert.ok(titleHelper.includes('Novedades para este '), 'Must map frozen Friday titles to current weekday when not Friday');

    const desktopHome = fs.readFileSync(path.join(ROOT, 'src/components/desktop/DesktopHomeView.tsx'), 'utf8');
    const mobileLayout = fs.readFileSync(path.join(ROOT, 'src/components/mobile/MobileLayout.tsx'), 'utf8');
    const dataStore = fs.readFileSync(path.join(ROOT, 'src/store/useSpotifyDataStore.ts'), 'utf8');
    const sessionSync = fs.readFileSync(path.join(ROOT, 'src/services/sessionSync.ts'), 'utf8');
    const extractor = fs.readFileSync(path.join(ROOT, 'api/_lib/extract-session.js'), 'utf8');
    const liveFeed = fs.readFileSync(path.join(ROOT, 'src/data/liveUserFeed.ts'), 'utf8');

    assert.ok(desktopHome.includes('normalizeHomeShelvesTitles('), 'DesktopHomeView must normalize shelf titles');
    assert.ok(mobileLayout.includes('normalizeHomeShelvesTitles('), 'MobileLayout must normalize shelf titles');
    assert.ok(dataStore.includes('normalizeHomeShelvesTitles('), 'useSpotifyDataStore must normalize extracted/refreshed shelf titles');
    assert.ok(sessionSync.includes('normalizeHomeShelvesTitles('), 'sessionSync must normalize synced shelf titles');
    assert.ok(extractor.includes('Novedades para este '), 'Server session extractor must normalize frozen Friday shelf titles');
    assert.equal(liveFeed.includes('¡Hoy es viernes de novedades!'), false, 'liveUserFeed static shelf title must not hardcode Friday');
  });

  it('4. Collaborative playlists preserve state in storage, offer button dropdown, creator close access, real join, and member profile photos', () => {
    const dataStore = fs.readFileSync(path.join(ROOT, 'src/store/useSpotifyDataStore.ts'), 'utf8');
    const sharedSvc = fs.readFileSync(path.join(ROOT, 'src/services/sharedPlaylists.ts'), 'utf8');
    const control = fs.readFileSync(path.join(ROOT, 'src/components/common/CollaborativePlaylistControl.tsx'), 'utf8');
    const inviteModal = fs.readFileSync(path.join(ROOT, 'src/components/common/SharedPlaylistInviteModal.tsx'), 'utf8');
    const desktopPl = fs.readFileSync(path.join(ROOT, 'src/components/desktop/DesktopPlaylistView.tsx'), 'utf8');
    const mobilePl = fs.readFileSync(path.join(ROOT, 'src/components/mobile/MobilePlaylistView.tsx'), 'utf8');
    const ctxMenu = fs.readFileSync(path.join(ROOT, 'src/components/desktop/ContextMenu.tsx'), 'utf8');

    // Storage persistence fixes
    assert.ok(dataStore.includes('if ((p as any).shared_id) out.shared_id = (p as any).shared_id;'), 'slimPlaylistForStorage must preserve shared_id');
    assert.ok(dataStore.includes('if ((p as any).collaborative !== undefined) out.collaborative = (p as any).collaborative;'), 'slimPlaylistForStorage must preserve collaborative flag');
    assert.ok(dataStore.includes("typeof t.added_by === 'object'"), 'slimTrackForStorage must preserve added_by objects');

    // Creator revocation + profile photos + real join
    assert.ok(sharedSvc.includes('export async function closeCollaborativeAccess('), 'sharedPlaylists must export closeCollaborativeAccess');
    assert.ok(sharedSvc.includes('export function isSharedPlaylistCreator('), 'sharedPlaylists must export isSharedPlaylistCreator');
    assert.ok(sharedSvc.includes('collaborativeClosed: true'), 'Closing must mark Firestore session collaborativeClosed: true');
    assert.ok(sharedSvc.includes('handleRemoteClosed(code, data)'), 'Subscriber must revoke access on remote close');
    assert.ok(sharedSvc.includes('membersList'), 'Preview must return collaborator member avatars & names');

    // Dropdown ("pestañita") + UI mounting
    assert.ok(control.includes('Copiar enlace de invitación'), 'Dropdown must expose Copiar enlace de invitación');
    assert.ok(control.includes('Cerrar colaboración'), 'Dropdown must expose creator-only Cerrar colaboración');
    assert.ok(control.includes('MemberAvatar'), 'Dropdown must display collaborator profile avatars');
    assert.ok(desktopPl.includes('<CollaborativePlaylistControl'), 'DesktopPlaylistView must mount CollaborativePlaylistControl');
    assert.ok(mobilePl.includes('<CollaborativePlaylistControl'), 'MobilePlaylistView must mount CollaborativePlaylistControl');
    assert.ok(ctxMenu.includes('closeCollaborativeAccess'), 'ContextMenu must support closing collaborative access');
    assert.ok(inviteModal.includes('preview.members'), 'SharedPlaylistInviteModal must render collaborator avatars');
  });

  it('5. Edit playlist allows both device photo file upload and URL across Desktop and Mobile', () => {
    const uploadUtil = fs.readFileSync(path.join(ROOT, 'src/utils/imageUpload.ts'), 'utf8');
    const desktopEdit = fs.readFileSync(path.join(ROOT, 'src/components/desktop/EditPlaylistModal.tsx'), 'utf8');
    const mobileLayout = fs.readFileSync(path.join(ROOT, 'src/components/mobile/MobileLayout.tsx'), 'utf8');
    const mobilePlaylist = fs.readFileSync(path.join(ROOT, 'src/components/mobile/MobilePlaylistView.tsx'), 'utf8');

    assert.ok(uploadUtil.includes('export function shrinkImageFileToDataUrl'), 'Must provide shared shrinkImageFileToDataUrl helper');
    for (const [label, src] of [
      ['EditPlaylistModal', desktopEdit],
      ['MobileLayout', mobileLayout],
      ['MobilePlaylistView', mobilePlaylist],
    ]) {
      assert.ok(src.includes('shrinkImageFileToDataUrl('), `${label} must use shrinkImageFileToDataUrl`);
      assert.ok(src.includes('type="file"'), `${label} must include file upload input`);
      assert.ok(src.includes('accept="image/*"'), `${label} must accept image/* files`);
      assert.ok(src.includes('URL'), `${label} must also preserve URL input option`);
    }
  });

  it('6. Enforces strict Zero-Emoji rule across all added and cleanly edited files', () => {
    const newAndCleanFiles = [
      'src/utils/imageUpload.ts',
      'src/utils/dynamicShelfTitle.ts',
      'src/utils/playlistPin.ts',
      'src/utils/homeShortcuts.ts',
      'src/utils/recentPlaylists.ts',
      'src/store/usePlayerStore.ts',
      'src/store/usePlaylistInviteStore.ts',
      'src/services/sharedPlaylists.ts',
      'src/services/sessionSync.ts',
      'src/utils/deepLinkHandler.ts',
      'src/components/common/SharedPlaylistBits.tsx',
      'src/components/common/SharedPlaylistInviteModal.tsx',
      'src/components/common/CollaborativePlaylistControl.tsx',
      'src/components/desktop/DesktopHomeView.tsx',
      'src/components/desktop/EditPlaylistModal.tsx',
      'src/components/desktop/ContextMenu.tsx',
      'tests/v208_shortcuts_mobile_pins_friday_collab_upload.test.mjs',
    ];
    const emojiRe = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
    for (const rel of newAndCleanFiles) {
      const content = fs.readFileSync(path.join(ROOT, rel), 'utf8');
      assert.equal(emojiRe.test(content), false, `Emoji detected in ${rel}`);
    }
  });
});
