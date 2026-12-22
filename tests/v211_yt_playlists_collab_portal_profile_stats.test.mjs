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

describe('v211: Non-Empty YT Playlists, Collab Portal Menu + Continuous Gradient, Static Layout & Desktop Profile Stats', () => {
  it('1. api/playlist.js extracts nested playlistVideoRenderer, musicResponsiveListItemRenderer, WEB_REMIX & hydrates yt-playlists', () => {
    const apiPl = fs.readFileSync(path.join(ROOT, 'api/playlist.js'), 'utf8');
    const recsSvc = fs.readFileSync(path.join(ROOT, 'src/services/recommendations.ts'), 'utf8');

    assert.ok(apiPl.includes('function extractYouTubeTracksFromBrowseJson('), 'Must use recursive extractor for nested playlistVideoListRenderer');
    assert.ok(apiPl.includes('node.playlistVideoRenderer'), 'Must extract playlistVideoRenderer nodes');
    assert.ok(apiPl.includes('node.musicResponsiveListItemRenderer'), 'Must extract musicResponsiveListItemRenderer nodes');
    assert.ok(apiPl.includes('https://music.youtube.com/youtubei/v1/browse'), 'Must fallback to YouTube Music WEB_REMIX browse endpoint');
    const resolver = apiPl.slice(apiPl.indexOf('async function resolveYouTubePlaylist('), apiPl.indexOf('async function searchYouTubePlaylists('));
    assert.ok(resolver.includes('extractYouTubeTracksFromBrowseJson('));
    assert.ok(!resolver.includes('fetchYtmSeedRadioTracks('), 'Do not substitute unrelated radio tracks when a playlist is unavailable');
    assert.ok(apiPl.includes('resolved?.tracks?.items) && resolved.tracks.items.length >= 2'), 'searchYouTubePlaylists must filter empty playlists before returning to Home');
    assert.ok(recsSvc.includes('trackItems.length < 2'), 'recommendations must skip unhydrated empty YouTube playlists');
  });

  it('2. CollaborativePlaylistControl uses createPortal with click/mouse propagation stop and follows playlist background gradient', () => {
    const ctrl = fs.readFileSync(path.join(ROOT, 'src/components/common/CollaborativePlaylistControl.tsx'), 'utf8');
    const desktopPl = fs.readFileSync(path.join(ROOT, 'src/components/desktop/DesktopPlaylistView.tsx'), 'utf8');
    const mobilePl = fs.readFileSync(path.join(ROOT, 'src/components/mobile/MobilePlaylistView.tsx'), 'utf8');

    assert.ok(ctrl.includes("from 'react-dom'") && ctrl.includes('createPortal('), 'Collab dropdown must render in document.body portal to avoid table overlap and click-through');
    assert.ok(ctrl.includes('onMouseDown={(e) => e.stopPropagation()}') && ctrl.includes('onClick={(e) => e.stopPropagation()}'), 'Portal menu must stop click propagation');
    assert.ok(ctrl.includes('zIndex: 9999'), 'Portal menu must sit above sticky headers and track rows');
    assert.ok(ctrl.includes('accentColor'), 'Collab dropdown must support playlist accent gradient');

    assert.ok(desktopPl.includes('accentColor={hasBanner ? undefined : safeStickyHex}'), 'DesktopPlaylistView must pass ambient color to CollaborativePlaylistControl');
    assert.ok(mobilePl.includes('accentColor={extractedThemeColor}'), 'MobilePlaylistView must pass ambient color to CollaborativePlaylistControl');

    // Continuous seamless gradient without the abrupt mid-page rgba(18,18,18,0.68) seam
    assert.equal(desktopPl.includes('rgba(18, 18, 18, 0.68) 0%, rgba(18, 18, 18, 0.92)'), false, 'Must remove abrupt dark mid-step seam below hero');
    assert.ok(desktopPl.includes('h-[560px] z-0'), 'Must draw single continuous hero-to-table gradient layer');
  });

  it('3. Desktop Home & Playlist navigation eliminates vertical/horizontal layout jumps and redundant shelf flickers', () => {
    const layout = fs.readFileSync(path.join(ROOT, 'src/components/desktop/DesktopLayout.tsx'), 'utf8');
    const home = fs.readFileSync(path.join(ROOT, 'src/components/desktop/DesktopHomeView.tsx'), 'utf8');
    const pl = fs.readFileSync(path.join(ROOT, 'src/components/desktop/DesktopPlaylistView.tsx'), 'utf8');
    const dataStore = fs.readFileSync(path.join(ROOT, 'src/store/useSpotifyDataStore.ts'), 'utf8');

    assert.equal(layout.includes('spf-page-push'), false, 'DesktopLayout must keep view switches static without slide animations');
    assert.equal(layout.includes('spf-page-enter'), false, 'DesktopLayout must keep Home/Search/Profile static without vertical jumps');
    assert.equal(home.includes('animate-cascade-down'), false, 'DesktopHomeView tabs must not cascade bounce on switch');
    assert.equal(pl.includes('animate-cascade-down'), false, 'DesktopPlaylistView must not cascade bounce on open');
    assert.ok(pl.includes('min-h-[56px]'), 'DesktopPlaylistView action row must reserve stable minimum height');
    assert.ok(dataStore.includes('if (prevSig !== nextSig)'), 'enrichDailyRecommendations must skip redundant state updates when shelf cards are unchanged');
  });

  it('4. Stats store preserves Cloud/Active user listening stats when Spotify session loads and Desktop Profile displays full stats dashboard', async () => {
    const profile = fs.readFileSync(path.join(ROOT, 'src/components/desktop/DesktopProfileView.tsx'), 'utf8');
    const dataStore = fs.readFileSync(path.join(ROOT, 'src/store/useSpotifyDataStore.ts'), 'utf8');

    assert.ok(profile.includes('Estadísticas de escucha'), 'DesktopProfileView must display Listening Stats section');
    assert.ok(profile.includes('Esta semana'), 'DesktopProfileView must render weekly summary card matching mobile');
    assert.ok(profile.includes('Últimos 7 días'), 'DesktopProfileView must render 7-day chart');
    assert.ok(profile.includes('Cuándo escuchas'), 'DesktopProfileView must render 24-hour distribution chart');
    assert.ok(profile.includes('Tu personalidad de escucha'), 'DesktopProfileView must render audio personality');
    assert.ok(dataStore.includes('const statsTargetId = cloudAcc?.uid || cloudAcc?.email || session.user?.id;'), 'useSpotifyDataStore must prefer active Cloud UID before calling loadStatsForUser');

    // Behavioral check: loading an empty Spotify alias after Cloud stats are loaded must NOT wipe stats to 0
    const statsMod = await import('../src/store/useStatsStore.ts');
    globalThis.localStorage.setItem('spotifree_current_cloud_account', JSON.stringify({
      uid: 'cloud-uid-1',
      email: 'user@example.com',
      stats: {
        listeningStats: {
          totalSeconds: 1800,
          totalTracksPlayed: 12,
          artists: { quevedo: { id: 'quevedo', name: 'Quevedo', image: '', plays: 12, minutes: 30 } },
          tracks: { t1: { id: 't1', name: 'Columbia', artist: 'Quevedo', image: '', plays: 12 } },
          daily: {},
          hourly: new Array(24).fill(0),
        },
      },
    }));

    statsMod.useStatsStore.getState().loadStatsForUser('cloud-uid-1');
    assert.equal(statsMod.useStatsStore.getState().totalTracksPlayed, 12);

    statsMod.useStatsStore.getState().loadStatsForUser('spotify-alias-999');
    assert.equal(statsMod.useStatsStore.getState().totalTracksPlayed, 12, 'Must NOT wipe cloud listening stats when Spotify session ID differs');
    assert.equal(statsMod.useStatsStore.getState().totalSeconds, 1800);
  });

  it('5. Zero-Emoji Rule enforced across all modified files and v211 test', () => {
    const emojiRe = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
    const files = [
      'src/components/common/CollaborativePlaylistControl.tsx',
      'src/components/desktop/DesktopLayout.tsx',
      'src/components/desktop/DesktopHomeView.tsx',
      'src/components/desktop/DesktopProfileView.tsx',
      'src/store/useStatsStore.ts',
      'src/services/recommendations.ts',
      'tests/v211_yt_playlists_collab_portal_profile_stats.test.mjs',
    ];
    for (const rel of files) {
      const content = fs.readFileSync(path.join(ROOT, rel), 'utf8');
      assert.equal(emojiRe.test(content), false, `Found disallowed emoji in ${rel}`);
    }
  });
});
