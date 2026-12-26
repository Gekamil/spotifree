import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { registerHooks } from 'node:module';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(import.meta.dirname, '..');

registerHooks({
  resolve(specifier, context, nextResolve) {
    if ((specifier.startsWith('./') || specifier.startsWith('../')) && !/\.[a-z0-9]+$/i.test(specifier) && context.parentURL) {
      for (const ext of ['.ts', '.tsx']) {
        const candidate = new URL(`${specifier}${ext}`, context.parentURL);
        if (fs.existsSync(fileURLToPath(candidate))) {
          return nextResolve(candidate.href, context);
        }
      }
    }
    return nextResolve(specifier, context);
  },
});

if (typeof globalThis.localStorage === 'undefined') {
  const store = new Map();
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
    clear: () => store.clear(),
  };
}
if (typeof globalThis.window === 'undefined') {
  globalThis.window = {
    localStorage: globalThis.localStorage,
    dispatchEvent() {},
    addEventListener() {},
    removeEventListener() {},
  };
}

describe('v210: Pin Icon, Dark Collab UI + Any Playlist, Community/YT Home, Fresh YT Refresh & Smooth Scroll', () => {
  it('1. PinIcon uses crisp symmetrical Spotify diagonal pushpin matching PinNativeIcon', () => {
    const icons = fs.readFileSync(path.join(ROOT, 'src/components/icons/SpotifyIcons.tsx'), 'utf8');
    const nativeIcons = fs.readFileSync(path.join(ROOT, 'src/components/icons/SpotifyNativeIcons.tsx'), 'utf8');
    const pinStart = icons.indexOf('export const PinIcon');
    const pinSlice = icons.slice(pinStart, pinStart + 400);
    assert.ok(pinSlice.includes('M8.822.797a2.72 2.72'), 'PinIcon must use clean Spotify pushpin SVG path');
    assert.equal(pinSlice.includes('M8.5 1.5a1.5 1.5'), false, 'Broken crooked PinIcon path must be removed');
    assert.ok(nativeIcons.includes('M8.822.797a2.72 2.72'), 'PinNativeIcon also uses clean Spotify pushpin SVG');
  });

  it('2. Collaborative UI stays dark/black when active, starts from 3-dots only, allows imported playlists, and shows close/leave options', () => {
    const ctrl = fs.readFileSync(path.join(ROOT, 'src/components/common/CollaborativePlaylistControl.tsx'), 'utf8');
    const desktopPl = fs.readFileSync(path.join(ROOT, 'src/components/desktop/DesktopPlaylistView.tsx'), 'utf8');
    const mobilePl = fs.readFileSync(path.join(ROOT, 'src/components/mobile/MobilePlaylistView.tsx'), 'utf8');
    const ctxMenu = fs.readFileSync(path.join(ROOT, 'src/components/desktop/ContextMenu.tsx'), 'utf8');
    const sharedSvc = fs.readFileSync(path.join(ROOT, 'src/services/sharedPlaylists.ts'), 'utf8');

    assert.equal(ctrl.includes('bg-[#1ed760]/15'), false, 'Active collaborative button must NOT use green background');
    assert.ok(ctrl.includes('bg-black/55 hover:bg-black/75 text-white'), 'Active collaborative button must use dark monochrome style');

    assert.ok(desktopPl.includes('!isLikedPlaylist && !isArtist && !isAlbum && !isFolder && Boolean(sharedCode)'), 'Desktop action bar mounts CollaborativePlaylistControl only when sharedCode is active');
    assert.ok(mobilePl.includes('Boolean(sharedCode) && !isLikedPlaylist && !isArtist && !isAlbum && !isFolder'), 'Mobile action bar mounts CollaborativePlaylistControl only when sharedCode is active');

    // ContextMenu allows any regular playlist (even imported) and shows both invite & close
    const collabStart = ctxMenu.indexOf("targetPlaylist.id !== 'spotify-dj'");
    const collabEnd = ctxMenu.indexOf('Historial de versiones', collabStart);
    assert.ok(collabStart > 0 && collabEnd > collabStart, 'ContextMenu must contain playlist collaborative section');
    const collabRegion = ctxMenu.slice(collabStart, collabEnd);
    assert.equal(collabRegion.slice(0, collabRegion.indexOf('{isUserCreatedPlaylist &&')).includes('isUserCreatedPlaylist'), false, 'Collaborative section must NOT be restricted to isUserCreatedPlaylist');
    assert.ok(collabRegion.includes('Invitar a colaborar'), 'ContextMenu must expose Invitar a colaborar');
    assert.ok(collabRegion.includes('Invitar a más personas'), 'Active collaborative context menu must offer Invitar a más personas');
    assert.ok(collabRegion.includes('Cerrar colaboración'), 'Active collaborative context menu must offer Cerrar colaboración');
    assert.ok(collabRegion.includes('Quitar de colaborar'), 'Participant context menu must offer Quitar de colaborar');

    // sharedPlaylists supports resolving tracks & storing owner for imported Spotify playlists
    assert.ok(sharedSvc.includes('rememberCollabOwner'), 'Must persist collaborative creator ownership across sessions');
    assert.ok(sharedSvc.includes('imported-sp-'), 'shareAsCollaborative must resolve tracks for imported Spotify playlists too');
  });

  it('3. Home recommendations discover Spotify user playlists & imported YouTube playlists seeded from liked songs', () => {
    const apiPlaylist = fs.readFileSync(path.join(ROOT, 'api/playlist.js'), 'utf8');
    const recsSvc = fs.readFileSync(path.join(ROOT, 'src/services/recommendations.ts'), 'utf8');
    const dataStore = fs.readFileSync(path.join(ROOT, 'src/store/useSpotifyDataStore.ts'), 'utf8');

    assert.ok(apiPlaylist.includes('async function searchYouTubePlaylists('), 'api/playlist must search real YouTube playlists');
    assert.ok(apiPlaylist.includes("if (action === 'yt-playlists')"), 'api/playlist must expose action=yt-playlists');
    assert.ok(recsSvc.includes('export async function fetchCommunityAndYouTubeHomeShelf('), 'recommendations must export fetchCommunityAndYouTubeHomeShelf');
    assert.ok(recsSvc.includes('searchYouTubeHomePlaylists'), 'recommendations must query YouTube playlists from liked songs');
    assert.ok(dataStore.includes('fetchCommunityAndYouTubeHomeShelf'), 'useSpotifyDataStore must invoke fetchCommunityAndYouTubeHomeShelf');
    assert.ok(dataStore.includes("getSavedCustomTracks('liked-songs', true"), 'enrichDailyRecommendations must include user liked tracks as seeds');
  });

  it('4. Clicking Actualizar in playlist recommendations excludes already shown songs and returns fresh YouTube Music tracks', async () => {
    const desktopPl = fs.readFileSync(path.join(ROOT, 'src/components/desktop/DesktopPlaylistView.tsx'), 'utf8');
    const mobilePl = fs.readFileSync(path.join(ROOT, 'src/components/mobile/MobilePlaylistView.tsx'), 'utf8');
    const apiMod = await import('../src/services/spotifyApi.ts');

    for (const [label, src] of [['DesktopPlaylistView', desktopPl], ['MobilePlaylistView', mobilePl]]) {
      assert.ok(src.includes('shownRecIdsRef'), `${label} must track previously displayed recommendation IDs`);
      assert.ok(src.includes('shownRecKeysRef'), `${label} must track previously displayed recommendation keys`);
      assert.ok(src.includes('await playlistRadio(currentTrack,') && src.includes('loadRecommendations(true)'), `${label} must request YouTube refresh on Actualizar click`);
    }

    const existing = [
      { id: 't1', name: 'Columbia', artists: [{ name: 'Quevedo' }], album: { images: [{ url: 'https://img/1.jpg' }] } },
      { id: 't2', name: 'LUNA', artists: [{ name: 'Feid' }], album: { images: [{ url: 'https://img/2.jpg' }] } },
    ];
    const ytGroup = [
      { id: 'yt-old1', name: 'Columbia', artists: [{ name: 'Quevedo' }], album: { images: [{ url: 'https://img/1.jpg' }] } },
      { id: 'yt-shown', name: 'Already Shown Song', artists: [{ name: 'Bad Bunny' }], album: { images: [{ url: 'https://img/3.jpg' }] } },
      { id: 'yt-fresh1', name: 'Fresh YT Track A', artists: [{ name: 'Mora' }], album: { images: [{ url: 'https://img/4.jpg' }] } },
      { id: 'yt-fresh2', name: 'Fresh YT Track B', artists: [{ name: 'Rauw Alejandro' }], album: { images: [{ url: 'https://img/5.jpg' }] } },
    ];

    const ranked = apiMod.rankEnsembleRecommendations(
      [{ method: 'youtube-radio-seed-0', weight: 44, tracks: ytGroup }],
      existing,
      ['Quevedo', 'Feid'],
      8,
      { excludeIds: ['yt-shown'], excludeKeys: ['already shown song::bad bunny'] }
    );
    const ids = ranked.map((r) => r.id);
    assert.equal(ids.includes('yt-shown'), false, 'Refresh exclusion must drop previously displayed suggestions');
    assert.ok(ids.includes('yt-fresh1') && ids.includes('yt-fresh2'), 'Must surface fresh unseen YouTube recommendations');
  });

  it('5. Desktop vertical scroll uses rAF clamping / threshold state instead of per-pixel full re-renders', () => {
    const home = fs.readFileSync(path.join(ROOT, 'src/components/desktop/DesktopHomeView.tsx'), 'utf8');
    const pl = fs.readFileSync(path.join(ROOT, 'src/components/desktop/DesktopPlaylistView.tsx'), 'utf8');
    const sidebar = fs.readFileSync(path.join(ROOT, 'src/components/desktop/DesktopRightSidebar.tsx'), 'utf8');
    const layout = fs.readFileSync(path.join(ROOT, 'src/components/desktop/DesktopLayout.tsx'), 'utf8');

    assert.ok(home.includes('requestAnimationFrame(syncScroll)'), 'DesktopHomeView scroll listener must be rAF-throttled');
    assert.ok(home.includes('scrollEl!.scrollTop >= 64 ? 64'), 'DesktopHomeView must clamp scroll state past sticky fade zone');
    assert.ok(pl.includes('isStickyHeaderVisible'), 'DesktopPlaylistView must use threshold boolean rather than per-pixel scrollY state');
    assert.equal(pl.includes('const [scrollY, setScrollY]'), false, 'DesktopPlaylistView must not hold per-pixel scrollY React state');
    assert.ok(sidebar.includes('handleNpvScroll') && sidebar.includes('requestAnimationFrame'), 'DesktopRightSidebar scroll handler must be rAF-clamped');
    assert.ok(layout.includes('overscroll-y-contain'), 'DesktopLayout scroll container must isolate scroll chaining');
  });

  it('6. Zero-Emoji Rule enforced across all edited files and v210 test', () => {
    const emojiRe = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
    const files = [
      'src/components/icons/SpotifyIcons.tsx',
      'src/components/common/CollaborativePlaylistControl.tsx',
      'src/services/sharedPlaylists.ts',
      'src/services/recommendations.ts',
      'src/components/desktop/DesktopHomeView.tsx',
      'src/components/desktop/DesktopRightSidebar.tsx',
      'src/components/desktop/DesktopLayout.tsx',
      'tests/v210_pin_collab_recs_scroll.test.mjs',
    ];
    for (const rel of files) {
      const content = fs.readFileSync(path.join(ROOT, rel), 'utf8');
      assert.equal(emojiRe.test(content), false, `Found disallowed emoji in ${rel}`);
    }
  });
});
