import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { registerHooks } from 'node:module';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const storageMap = new Map();
if (!globalThis.window) {
  globalThis.window = {
    location: { origin: 'http://localhost', search: '', pathname: '/', hash: '' },
    localStorage: {
      getItem: (k) => (storageMap.has(k) ? storageMap.get(k) : null),
      setItem: (k, v) => storageMap.set(k, String(v)),
      removeItem: (k) => storageMap.delete(k),
      clear: () => storageMap.clear(),
    },
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => true,
  };
}
if (!globalThis.localStorage) {
  globalThis.localStorage = globalThis.window.localStorage;
}
if (!globalThis.CustomEvent) {
  globalThis.CustomEvent = class CustomEvent extends Event {
    constructor(type, params) {
      super(type, params);
      this.detail = params?.detail;
    }
  };
}

registerHooks({
  resolve(specifier, context, nextResolve) {
    const parent = context.parentURL || '';
    const isProjectFile = !parent.includes('/node_modules/') && !parent.includes('\\node_modules\\');
    if (isProjectFile && (specifier.startsWith('./') || specifier.startsWith('../')) && !/\.[a-z0-9]+$/i.test(specifier) && parent) {
      for (const ext of ['.ts', '.tsx', '.js']) {
        const candidate = new URL(`${specifier}${ext}`, parent);
        if (fs.existsSync(fileURLToPath(candidate))) {
          return nextResolve(candidate.href, context);
        }
      }
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if ((url.endsWith('.tsx') || url.endsWith('.ts')) && !url.includes('/node_modules/')) {
      const source = fs
        .readFileSync(fileURLToPath(url), 'utf8')
        .replace(/\bimport\.meta\.env\b/g, '({})');
      const transpiled = ts.transpileModule(source, {
        compilerOptions: {
          module: ts.ModuleKind.ESNext,
          target: ts.ScriptTarget.ES2022,
          jsx: ts.JsxEmit.React,
        },
        fileName: fileURLToPath(url),
      });
      return { format: 'module', source: transpiled.outputText, shortCircuit: true };
    }
    return nextLoad(url, context);
  },
});

const read = (rel) => fs.readFileSync(path.join(process.cwd(), rel), 'utf8');
const hasEmoji = (txt) => /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(txt);

function makeTrack(id, name, artist = 'Artist') {
  return {
    id,
    name,
    artists: [{ id: `art-${artist}`, name: artist }],
    album: { id: `alb-${id}`, name: `Album ${id}`, images: [] },
    duration_ms: 180000,
  };
}

test('v213: pickPlaylistStartTrack starts on random non-first track when shuffle is enabled', async () => {
  const { pickPlaylistStartTrack } = await import('../src/utils/shuffleOrder.ts');

  const tracks = [
    makeTrack('trk-1', 'First Song', 'Alpha'),
    makeTrack('trk-2', 'Second Song', 'Beta'),
    makeTrack('trk-3', 'Third Song', 'Gamma'),
    makeTrack('trk-4', 'Fourth Song', 'Delta'),
    makeTrack('trk-5', 'Fifth Song', 'Epsilon'),
  ];

  // Empty & single track
  assert.equal(pickPlaylistStartTrack([], true), undefined);
  assert.equal(pickPlaylistStartTrack([tracks[0]], true)?.id, 'trk-1');

  // Shuffle OFF always starts on tracks[0]
  assert.equal(pickPlaylistStartTrack(tracks, false)?.id, 'trk-1');

  // Shuffle ON on 3+ tracks never starts on tracks[0]
  const pickedIds = new Set();
  for (let i = 0; i < 30; i++) {
    const picked = pickPlaylistStartTrack(tracks, true);
    assert.ok(picked);
    assert.notEqual(picked.id, 'trk-1');
    pickedIds.add(picked.id);
  }
  assert.ok(pickedIds.size >= 2, 'Expected varied randomized starting tracks');

  // Two-track playlist remains valid
  const twoPicked = pickPlaylistStartTrack(tracks.slice(0, 2), true);
  assert.ok(twoPicked && (twoPicked.id === 'trk-1' || twoPicked.id === 'trk-2'));
});

test('v213: Android media service, AudioEngine startup grace & multi-session sync protections are wired', () => {
  const javaSvc = read('native/android/SpotifreeMediaService.java');
  const audioEngine = read('src/services/audioEngine.ts');
  const playbackSync = read('src/services/playbackSync.ts');
  const auth = read('src/services/spotifreeAuth.ts');
  const shared = read('src/services/sharedSessionService.ts');
  const desktopPlayer = read('src/components/desktop/DesktopPlayer.tsx');

  // 1. Android SpotifreeMediaService must NOT self-interrupt when carrier + primary USAGE_MEDIA run together
  assert.ok(!javaSvc.includes('if (playing && !djSpeaking && mediaCount >= 2)'));

  // 2. AudioEngine startup grace against 1s spurious pause / karaoke-preload collision / mismatch premature mute
  assert.ok(audioEngine.includes('Date.now() - this.lastTrackStartTime < 2500'));
  assert.ok(audioEngine.includes('Date.now() - this.lastTrackStartTime < 1500'));
  assert.ok(audioEngine.includes('this.karaokeState.active || (this.karaokeState.vocalLevel !== undefined && this.karaokeState.vocalLevel < 100)'));

  // 3. DesktopPlayer normalizes IDs before re-triggering audioEngine.playTrack
  assert.ok(desktopPlayer.includes('cleanEngine !== cleanCurrent'));

  // 4. Multi-session / cross-tab / cloud echo protections
  assert.ok(playbackSync.includes('TAB_SESSION_ID'));
  assert.ok(playbackSync.includes('eng.isTransitionActive || eng.wasPlayingBeforeInterruption'));
  assert.ok(playbackSync.includes('lastLocalInteractionAt < 10_000'));
  assert.ok(playbackSync.includes('Number(cloudSnapshot.updatedAt)'));
  assert.ok(!auth.includes('applyAccountToAppStores({ ...acc, ...updated })'));
  assert.ok(auth.includes('if (st.lastPlayback && !usePlayerStore.getState().isPlaying)'));
  assert.ok(shared.includes('lastLocalPlaybackBroadcastAt'));
  assert.ok(shared.includes('blockRecentPause'));
});

test('v213: All playlist Play surfaces use pickPlaylistStartTrack & clean files stay emoji-free', () => {
  const cleanFiles = [
    'src/utils/shuffleOrder.ts',
    'src/services/playbackSync.ts',
    'src/services/sharedSessionService.ts',
    'native/android/SpotifreeMediaService.java',
    'tests/v213_playback_stability_and_shuffle_start.test.mjs',
  ];

  for (const rel of cleanFiles) {
    assert.equal(hasEmoji(read(rel)), false, `Emoji found in ${rel}`);
  }

  for (const plView of [
    'src/components/desktop/DesktopPlaylistView.tsx',
    'src/components/mobile/MobilePlaylistView.tsx',
    'src/components/desktop/DesktopHomeView.tsx',
    'src/components/desktop/DesktopSearchView.tsx',
    'src/components/mobile/MobileLayout.tsx',
    'src/components/common/LocalFilesView.tsx',
    'src/services/nativeMedia.ts',
  ]) {
    const content = read(plView);
    assert.ok(content.includes('pickPlaylistStartTrack'), `Expected pickPlaylistStartTrack in ${plView}`);
  }
});
