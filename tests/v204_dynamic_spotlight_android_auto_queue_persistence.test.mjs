import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { registerHooks } from 'node:module';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const storeMemory = new Map();
const origSetInterval = globalThis.setInterval;
globalThis.setInterval = (...args) => {
  const handle = origSetInterval(...args);
  if (handle && typeof handle.unref === 'function') handle.unref();
  return handle;
};
const origSetTimeout = globalThis.setTimeout;
globalThis.setTimeout = (...args) => {
  const handle = origSetTimeout(...args);
  if (handle && typeof handle.unref === 'function') handle.unref();
  return handle;
};
if (typeof globalThis.window === 'undefined') {
  globalThis.window = globalThis;
}
if (typeof globalThis.window.addEventListener !== 'function') {
  globalThis.window.addEventListener = () => {};
}
if (typeof globalThis.window.removeEventListener !== 'function') {
  globalThis.window.removeEventListener = () => {};
}
if (typeof globalThis.window.dispatchEvent !== 'function') {
  globalThis.window.dispatchEvent = () => true;
}
if (typeof globalThis.Audio === 'undefined') {
  globalThis.Audio = class MockAudio {
    src = '';
    volume = 1;
    currentTime = 0;
    duration = 0;
    paused = true;
    addEventListener() {}
    removeEventListener() {}
    pause() { this.paused = true; }
    play() { this.paused = false; return Promise.resolve(); }
    load() {}
  };
}
if (typeof globalThis.document === 'undefined') {
  globalThis.document = {
    visibilityState: 'visible',
    title: 'Spotifree',
    addEventListener() {},
    removeEventListener() {},
    createElement() { return { style: {}, appendChild() {}, setAttribute() {} }; },
    head: { appendChild() {} },
    body: { appendChild() {} },
    getElementById() { return null; },
    querySelectorAll() { return []; },
  };
}
if (typeof globalThis.BroadcastChannel !== 'undefined') {
  globalThis.BroadcastChannel = class MockBroadcastChannel {
    postMessage() {}
    close() {}
  };
}
if (typeof globalThis.localStorage === 'undefined') {
  globalThis.localStorage = {
    getItem: (k) => (storeMemory.has(k) ? storeMemory.get(k) : null),
    setItem: (k, v) => { storeMemory.set(k, String(v)); },
    removeItem: (k) => { storeMemory.delete(k); },
    clear: () => { storeMemory.clear(); },
  };
}
if (typeof globalThis.sessionStorage === 'undefined') {
  globalThis.sessionStorage = {
    getItem: () => null,
    setItem: () => {},
    removeItem: () => {},
    clear: () => {},
  };
}

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (
      (specifier.startsWith('./') || specifier.startsWith('../')) &&
      !/\.[a-z0-9]+$/i.test(specifier) &&
      context.parentURL &&
      !context.parentURL.includes('/node_modules/')
    ) {
      for (const ext of ['.ts', '.tsx', '.js', '.json']) {
        const candidate = new URL(`${specifier}${ext}`, context.parentURL);
        if (fs.existsSync(fileURLToPath(candidate))) {
          return nextResolve(candidate.href, context);
        }
      }
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url.includes('/src/') && url.endsWith('.json')) {
      const jsonRaw = fs.readFileSync(fileURLToPath(url), 'utf8');
      return { format: 'module', source: `export default ${jsonRaw};`, shortCircuit: true };
    }
    if (url.includes('/src/') && /\.tsx?$/.test(url)) {
      const raw = fs.readFileSync(fileURLToPath(url), 'utf8').replaceAll('import.meta.env', '({} as any)');
      const out = ts.transpileModule(raw, {
        compilerOptions: {
          module: ts.ModuleKind.ESNext,
          target: ts.ScriptTarget.ES2022,
          jsx: ts.JsxEmit.ReactJSX,
        },
      });
      return { format: 'module', source: out.outputText, shortCircuit: true };
    }
    return nextLoad(url, context);
  },
});

const { selectDynamicSpotlightPicks } = await import('../src/utils/spotlightRecommendations.ts');
const { usePlayerStore } = await import('../src/store/usePlayerStore.ts');
const {
  initPlaybackSync,
  capturePlaybackSnapshot,
  flushLocalPlaybackSnapshotSync,
  applyRemotePlayback,
  resetPlaybackSyncCoordinator,
} = await import('../src/services/playbackSync.ts');

describe('v204: Dynamic Recommendation Spotlights, Android Auto Discovery & Update-Safe Queue Persistence', () => {
  beforeEach(() => {
    storeMemory.clear();
    resetPlaybackSyncCoordinator();
    usePlayerStore.setState({
      currentTrack: null,
      isPlaying: false,
      progressMs: 0,
      durationMs: 0,
      isShuffle: false,
      shuffleMode: 'off',
      repeatMode: 'off',
      queue: [],
      originalQueue: [],
      history: [],
      playedInShuffle: [],
      currentContextId: null,
      currentContextName: null,
      preselectedNextTrackId: null,
    });
  });

  it('1. Strict Zero-Emoji Rule across modified & added files', () => {
    const files = [
      'src/utils/spotlightRecommendations.ts',
      'src/components/desktop/DesktopHomeView.tsx',
      'src/components/mobile/MobileLayout.tsx',
      'src/services/playbackSync.ts',
      'src/services/nativeMedia.ts',
      'native/android/SpotifreeMediaService.java',
      'native/android/SpotifreeMediaPlugin.java',
      'scripts/setup-android-native.mjs',
      'tests/v204_dynamic_spotlight_android_auto_queue_persistence.test.mjs',
    ];
    const emojiRegex = /[\u{1F600}-\u{1F64F}\u{1F300}-\u{1F5FF}\u{1F680}-\u{1F6FF}\u{1F1E0}-\u{1F1FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{1F900}-\u{1F9FF}\u{1FA70}-\u{1FAFF}]/u;
    for (const f of files) {
      const content = fs.readFileSync(path.resolve(f), 'utf8');
      assert.ok(!emojiRegex.test(content), `File ${f} must contain zero emojis`);
    }
  });

  it('2. Spotlight picks prioritize recommendation shelves, rotate across sessions, and avoid duplicate Home cards', () => {
    const mkCards = (prefix, count, artist = '') =>
      Array.from({ length: count }, (_, i) => ({
        id: `${prefix}-c${i + 1}`,
        title: `${artist ? `${artist} ` : ''}Mix ${prefix} ${i + 1}`,
        subtitle: artist ? `Con ${artist} y mas` : 'Playlist recomendada',
        image: `https://example.com/${prefix}-${i + 1}.jpg`,
      }));

    const shelves = [
      { id: 'sf-trending', title: 'Exitos globales', cards: mkCards('trend', 7) },
      { id: 'sf-top-artists', title: 'Artistas populares', type: 'artist', cards: mkCards('art', 7) },
      { id: 'sf-recent-radios', title: 'Basadas en lo escuchado recientemente', cards: mkCards('radio', 6, 'Bad Bunny') },
      { id: 'sf-algo-daily', title: 'Especialmente para ti', cards: mkCards('algo', 6, 'Quevedo') },
      { id: 'sf-inspired-shelves', title: 'Porque te gusto Karol G', cards: mkCards('insp', 6, 'Karol G') },
    ];

    const runA = selectDynamicSpotlightPicks(shelves, {
      maxPicks: 3,
      minCarouselRemainder: 3,
      sessionSeed: 101,
      dateKey: '2026-12-04',
      recentArtists: ['Quevedo', 'Karol G'],
    });

    const runB = selectDynamicSpotlightPicks(shelves, {
      maxPicks: 3,
      minCarouselRemainder: 3,
      sessionSeed: 9099,
      dateKey: '2026-12-05',
      recentArtists: ['Bad Bunny'],
    });

    assert.equal(runA.picks.length, 3, 'Should select 3 spotlight picks for desktop');
    assert.equal(runB.picks.length, 3, 'Should select 3 spotlight picks for rotated session');

    // Never pick artist shelves or duplicate IDs
    const allIdsA = runA.picks.map((p) => p.card.id);
    assert.equal(new Set(allIdsA).size, allIdsA.length, 'Spotlight picks must have unique IDs');
    assert.ok(allIdsA.every((id) => !id.startsWith('art-')), 'Artist shelves must not be promoted into Spotlight');

    // Promoted cards must be pruned from carousels so Home never renders duplicates
    const carouselIdsA = new Set(runA.updatedShelves.flatMap((s) => s.cards.map((c) => c.id)));
    for (const id of allIdsA) {
      assert.ok(!carouselIdsA.has(id), `Promoted card ${id} must not be duplicated in carousels`);
    }

    // Dynamic variation across sessions / recommendations (not hardcoded slices)
    const allIdsB = runB.picks.map((p) => p.card.id);
    assert.notDeepEqual(allIdsA, allIdsB, 'Spotlight picks should rotate dynamically across sessions/recommendations');
  });

  it('3. Android Auto service manifest, queries, foreground safety, and cold-start resilience', () => {
    const setupNative = fs.readFileSync(path.resolve('scripts/setup-android-native.mjs'), 'utf8');
    assert.ok(setupNative.includes('com.google.android.projection.gearhead'), 'Manifest queries must include Android Auto');
    assert.ok(setupNative.includes('android.media.browse.MediaBrowserService'), 'Manifest must expose MediaBrowserService action');
    assert.ok(setupNative.includes('com.google.android.gms.car.application'), 'Manifest must declare car application metadata');
    assert.ok(setupNative.includes('android:stopWithTask="false"'), 'Media service must declare stopWithTask=false');

    const serviceJava = fs.readFileSync(path.resolve('native/android/SpotifreeMediaService.java'), 'utf8');
    assert.ok(serviceJava.includes('FLAG_HANDLES_MEDIA_BUTTONS'), 'MediaSession must declare transport/button flags');
    assert.ok(serviceJava.includes('ensureForegroundSafeForStartCommand'), 'Service must guard against ForegroundServiceDidNotStartInTimeException');
    assert.ok(serviceJava.includes('createDefaultStarterExplore'), 'Service must provide cold-start Explore fallback');
    assert.ok(serviceJava.includes('savePlaylistTracksSnapshot'), 'Service must persist playlist tracks for offline/cold car browsing');
    assert.ok(serviceJava.includes('saveLastPlaybackState'), 'Service must persist queue/track metadata for Android Auto cold connect');
    assert.ok(serviceJava.includes('BrowserRoot.EXTRA_RECENT'), 'Service must handle EXTRA_RECENT root queries cleanly');
    assert.ok(serviceJava.includes('pendingOpenTimeoutTask'), 'Service must recover cleanly if background UI launch times out');

    const pluginJava = fs.readFileSync(path.resolve('native/android/SpotifreeMediaPlugin.java'), 'utf8');
    assert.ok(pluginJava.includes('ConcurrentLinkedQueue'), 'Pending car commands must queue without overwriting');
    assert.ok(pluginJava.includes('savePlaybackBackup') && pluginJava.includes('getPlaybackBackup'), 'Native SharedPreferences queue backup must exist');
  });

  it('4. User-built multi-artist custom queue persists synchronously and restores across automatic updates without auto-play', () => {
    const t1 = {
      id: 'trk-badbunny-1',
      name: 'Tití Me Preguntó',
      duration_ms: 243000,
      explicit: true,
      artists: [{ id: 'art-bb', name: 'Bad Bunny' }],
      album: { id: 'alb-uvst', name: 'Un Verano Sin Ti', images: [{ url: 'https://i.scdn.co/image/1' }] },
    };
    const t2 = {
      id: 'trk-quevedo-2',
      name: 'Columbia',
      duration_ms: 192000,
      artists: [{ id: 'art-qv', name: 'Quevedo' }],
      album: { id: 'alb-qv', name: 'Buenas Noches', images: [{ url: 'https://i.scdn.co/image/2' }] },
    };
    const t3 = {
      id: 'trk-karolg-3',
      name: 'Provenza',
      duration_ms: 210000,
      artists: [{ id: 'art-kg', name: 'KAROL G' }],
      album: { id: 'alb-ms', name: 'Mañana Será Bonito', images: [{ url: 'https://i.scdn.co/image/3' }] },
    };

    const unsub = initPlaybackSync();

    // User builds a multi-artist queue via setQueue + addToQueue before reloading / updating
    usePlayerStore.getState().setQueue([t1, t2]);
    usePlayerStore.getState().addToQueue(t3);
    flushLocalPlaybackSnapshotSync();

    const snap = capturePlaybackSnapshot();
    assert.ok(snap, 'Snapshot should be captured even when building queue across multiple artists');
    assert.equal(snap.queue.length, 3, 'All 3 multi-artist tracks must be preserved');
    assert.deepEqual(snap.queue.map((t) => t.id), ['trk-badbunny-1', 'trk-quevedo-2', 'trk-karolg-3']);

    // Verify durable version-independent backup was written synchronously
    const durableRaw = storeMemory.get('spotifree_durable_queue_v1_guest');
    assert.ok(durableRaw, 'Durable queue backup key must be written synchronously');

    unsub();
    resetPlaybackSyncCoordinator();

    // Simulate automatic update / fresh boot: in-memory store wiped, primary key cleared, only durable key remains
    usePlayerStore.setState({ currentTrack: null, queue: [], originalQueue: [], isPlaying: false });
    storeMemory.delete('spotifree_last_playback_guest');

    const unsubAfterUpdate = initPlaybackSync();
    const restored = usePlayerStore.getState();
    assert.equal(restored.isPlaying, false, 'Restored queue after automatic update must stay paused (never forced auto-play)');
    assert.deepEqual(
      restored.queue.map((t) => t.id),
      ['trk-badbunny-1', 'trk-quevedo-2', 'trk-karolg-3'],
      'Exact multi-artist queue order must survive automatic updates'
    );

    // An older stale cloud snapshot arriving later must NOT overwrite the user's newer restored queue
    const staleRemoteApplied = applyRemotePlayback({
      version: 1,
      updatedAt: Date.now() - 600000,
      deviceId: 'other-device',
      wasPlaying: false,
      progressMs: 0,
      durationMs: 180000,
      currentContextId: null,
      currentContextName: null,
      shuffleMode: 'off',
      isShuffle: false,
      repeatMode: 'off',
      playedInShuffle: [],
      preselectedNextTrackId: null,
      currentTrack: t1,
      queue: [t1],
      originalQueue: [t1],
      djState: null,
    });
    assert.equal(staleRemoteApplied, false, 'Older cloud snapshot must not overwrite restored multi-artist queue');
    assert.equal(usePlayerStore.getState().queue.length, 3);
    unsubAfterUpdate();
  });

  it('5. Nuevas listas button removed from Home and cross-device sync uses non-intrusive top-right spinner instead of center toast', () => {
    const authSrc = fs.readFileSync(path.resolve('src/services/spotifreeAuth.ts'), 'utf8');
    assert.equal(
      authSrc.includes('Tu biblioteca se ha actualizado con los cambios de otro dispositivo'),
      false,
      'Must replace centered toast with subtle corner sync indicator'
    );
    assert.ok(authSrc.includes('useCloudSync.setState({ receivedAt: Date.now() })'), 'Must still trigger receivedAt pulse for header indicator');

    const desktopNav = fs.readFileSync(path.resolve('src/components/desktop/DesktopTopNav.tsx'), 'utf8');
    const mobileHeader = fs.readFileSync(path.resolve('src/components/mobile/MobileHeader.tsx'), 'utf8');
    const spinner = fs.readFileSync(path.resolve('src/components/common/CloudSyncSpinnerIndicator.tsx'), 'utf8');

    assert.ok(desktopNav.includes('<CloudSyncSpinnerIndicator'), 'Desktop top nav must mount CloudSyncSpinnerIndicator beside Instalar app');
    assert.ok(mobileHeader.includes('<CloudSyncSpinnerIndicator'), 'Mobile header must mount CloudSyncSpinnerIndicator in top-right corner');
    assert.ok(spinner.includes('animate-spin') && spinner.includes('2600'), 'Spinner must animate cleanly and auto-hide shortly after sync');
  });

  it('6. Exact playlist shortcut play, synced RightSidebar context header, MusicVideoCard design, and Tour loading in sidebars', () => {
    const desktopHome = fs.readFileSync(path.resolve('src/components/desktop/DesktopHomeView.tsx'), 'utf8');
    assert.ok(desktopHome.includes('fetchPlaylistDetails(card.id)'), 'Home shortcut play must resolve full playlist details via fetchPlaylistDetails');
    assert.ok(desktopHome.includes('playTrack(start, items, card.id, contextNameHint || card.name)'), 'Home quick play must pass exact playlist contextId and contextName');

    const rightSidebar = fs.readFileSync(path.resolve('src/components/desktop/DesktopRightSidebar.tsx'), 'utf8');
    assert.ok(rightSidebar.includes('currentContextId') && rightSidebar.includes('currentContextName'), 'RightSidebar header must subscribe to active playback context');
    assert.ok(rightSidebar.includes('resolveSidebarArtistConcerts'), 'RightSidebar must load artist tour concerts reliably');
    assert.ok(rightSidebar.includes('<MusicVideoCard'), 'RightSidebar must render Spotify-style MusicVideoCard');

    const mobileModal = fs.readFileSync(path.resolve('src/components/mobile/MobileNowPlayingModal.tsx'), 'utf8');
    assert.ok(mobileModal.includes('<MusicVideoCard'), 'MobileNowPlayingModal must render Spotify-style MusicVideoCard');
    assert.ok(mobileModal.includes('resolveSidebarArtistConcerts'), 'MobileNowPlayingModal must display artist tour concerts');

    const mvCard = fs.readFileSync(path.resolve('src/components/common/MusicVideoCard.tsx'), 'utf8');
    assert.ok(mvCard.includes('maxresdefault.jpg') && mvCard.includes('hqdefault.jpg') && mvCard.includes('playingInline'), 'MusicVideoCard must show clean 16:9 thumbnail preview before starting inline video playback');
  });
});
