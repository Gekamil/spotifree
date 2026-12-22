import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { registerHooks } from 'node:module';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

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
  load(url, context, nextLoad) {
    if (url.includes('/src/') && url.endsWith('.json')) {
      const jsonText = fs.readFileSync(fileURLToPath(url), 'utf8');
      return { format: 'module', source: `export default ${jsonText};`, shortCircuit: true };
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

class MockStorage {
  constructor() { this.store = new Map(); }
  getItem(k) { return this.store.has(k) ? this.store.get(k) : null; }
  setItem(k, v) { this.store.set(k, String(v)); }
  removeItem(k) { this.store.delete(k); }
  clear() { this.store.clear(); }
}

globalThis.localStorage = new MockStorage();
globalThis.sessionStorage = new MockStorage();
globalThis.Audio = class MockAudio {
  constructor() { this.crossOrigin = ''; this.preload = ''; }
  addEventListener() {}
  removeEventListener() {}
  pause() {}
  load() {}
  play() { return Promise.resolve(); }
};
globalThis.AudioContext = class MockAudioContext {
  constructor() { this.state = 'suspended'; this.destination = {}; }
  createGain() { return { gain: { value: 1, setValueAtTime() {}, linearRampToValueAtTime() {} }, connect() {} }; }
  createBiquadFilter() { return { type: 'peaking', frequency: { value: 0 }, gain: { value: 0 }, Q: { value: 1 }, connect() {} }; }
  createAnalyser() { return { fftSize: 256, connect() {} }; }
  createDynamicsCompressor() { return { connect() {} }; }
  createMediaElementSource() { return { connect() {} }; }
};
globalThis.document = {
  hidden: false,
  addEventListener() {},
  removeEventListener() {},
  getElementById() { return null; },
};
globalThis.window = {
  localStorage: globalThis.localStorage,
  sessionStorage: globalThis.sessionStorage,
  AudioContext: globalThis.AudioContext,
  document: globalThis.document,
  location: { origin: 'http://localhost', href: 'http://localhost/', pathname: '/', search: '', hostname: 'localhost' },
  dispatchEvent() {},
  addEventListener() {},
  removeEventListener() {},
};
if (!globalThis.navigator) {
  Object.defineProperty(globalThis, 'navigator', { value: { language: 'es-ES', userAgent: 'node-test' }, configurable: true });
}

const {
  interleaveByArtist,
  withSpotifreeShelves,
} = await import('../src/services/spotifreeMixes.ts');

const makeTrack = (id, name, artist) => ({
  id,
  name,
  artists: [{ id: `art-${artist.toLowerCase()}`, name: artist }],
  album: { id: `alb-${id}`, name, images: [] },
  duration_ms: 195000,
});

test('Strict Zero-Emoji Rule across all modified files', () => {
  const emojiRe = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{1F1E6}-\u{1F1FF}]/u;
  const files = [
    'src/services/spotifreeMixes.ts',
    'src/components/desktop/DesktopTopNav.tsx',
    'src/components/desktop/DesktopHomeView.tsx',
    'src/components/desktop/DesktopShelfCarousel.tsx',
    'src/components/mobile/MobileLayout.tsx',
    'tests/v192_playlist_quantity_personalization_and_nav.test.mjs',
  ];
  for (const rel of files) {
    const src = fs.readFileSync(path.resolve(rel), 'utf8');
    assert.equal(emojiRe.test(src), false, `${rel} must remain emoji-free`);
  }
});

test('DesktopTopNav removed non-functional history back/forward arrow buttons', () => {
  const topNavSrc = fs.readFileSync(path.resolve('src/components/desktop/DesktopTopNav.tsx'), 'utf8');
  assert.equal(topNavSrc.includes('title="Atrás"'), false, 'Back arrow button must be removed');
  assert.equal(topNavSrc.includes('title="Adelante"'), false, 'Forward arrow button must be removed');
  assert.equal(topNavSrc.includes('window.history.forward()'), false, 'Non-functional forward navigation must be removed');
  assert.ok(topNavSrc.includes('SpotifyLogoNativeIcon'), 'Logo button must stay intact');
});

test('interleaveByArtist spreads artists cleanly without consecutive clustering', () => {
  const stacked = [
    makeTrack('1', 'Song A1', 'Quevedo'),
    makeTrack('2', 'Song A2', 'Quevedo'),
    makeTrack('3', 'Song A3', 'Quevedo'),
    makeTrack('4', 'Song B1', 'Feid'),
    makeTrack('5', 'Song B2', 'Feid'),
    makeTrack('6', 'Song C1', 'Mora'),
  ];
  const spaced = interleaveByArtist(stacked, 1);
  assert.equal(spaced.length, 6);
  for (let i = 1; i < spaced.length; i++) {
    const prevA = spaced[i - 1].artists[0].name;
    const curA = spaced[i].artists[0].name;
    if (i < 5) {
      assert.notEqual(curA, prevA, `Expected interleaved artist transition at index ${i}`);
    }
  }
});

test('spotifreeMixes expands daily personalization without Camelot and mounts Recent Radios shelf', () => {
  const mixesSrc = fs.readFileSync(path.resolve('src/services/spotifreeMixes.ts'), 'utf8');

  assert.equal(/camelot|Sesión Armónica/i.test(mixesSrc), false, 'Camelot features must NOT be used in spotifreeMixes');
  assert.ok(mixesSrc.includes('mixes_v12:'), 'IndexedDB cache key bumped to mixes_v12');
  assert.ok(mixesSrc.includes("k: 'complete'") && mixesSrc.includes('skip: -1.1'), 'Deep completion & skip penalty active');
  assert.ok(mixesSrc.includes('dislikedTasteKeys') && mixesSrc.includes('isTrackDisliked'), 'Labs dislikes filter active');
  assert.ok(mixesSrc.includes('selectPersonalizedPoolTracks(def.pool, seedKey, 30)') && mixesSrc.includes('interleaveByArtist(dedupe(poolItems))'), 'Personalize era and genre mixes within their own repertoire');
  assert.ok(mixesSrc.includes('sf-weekly-loop') && mixesSrc.includes('sf-monthly-archive'), 'Temporal mixes implemented');
  assert.ok(mixesSrc.includes('sf-algo-search-intent') && mixesSrc.includes('sf-algo-bridge-2'), 'Search-intent & dual bridges implemented');
  assert.ok(mixesSrc.includes('pickedYtSeeds') && mixesSrc.includes('chosenSpTopics'), 'Multi-chain YouTube & multi-topic Spotify extractors active');
  assert.ok(mixesSrc.includes('sf-recent-radios') && mixesSrc.includes('regenerateSpotifreeMixesNow'), 'Instant recent-track radios and manual regeneration exported');

  // Verify withSpotifreeShelves produces dedicated Recent Radios and Daily Algo shelves
  const sampleMixes = [
    { id: 'sf-algo-yt-chain-1', sfKind: 'yt-chain', name: 'Secuencia YouTube: Feid', description: 'YT', type: 'playlist', images: [{ url: 'https://img/1.jpg' }], owner: { display_name: 'Spotifree', id: 'sf' }, tracks: { total: 10, items: [] } },
    { id: 'sf-recent-radio-1', sfKind: 'recent-radio', name: 'Radio de Columbia', description: 'Radio', type: 'playlist', images: [{ url: 'https://img/2.jpg' }], owner: { display_name: 'Spotifree', id: 'sf' }, tracks: { total: 10, items: [] } },
    { id: 'sf-weekly-loop', sfKind: 'temporal', name: 'Tu semana en bucle', description: 'Semana', type: 'playlist', images: [{ url: 'https://img/3.jpg' }], owner: { display_name: 'Spotifree', id: 'sf' }, tracks: { total: 10, items: [] } },
  ];
  const shelves = withSpotifreeShelves([], sampleMixes, 'Jorge', []);
  assert.ok(shelves.some((s) => s.id === 'sf-algo-daily'), 'Must create sf-algo-daily shelf');
  assert.ok(shelves.some((s) => s.id === 'sf-recent-radios'), 'Must create sf-recent-radios shelf');
});

test('Home removes manual Nuevas listas clutter buttons while preserving personalized daily mixes service', () => {
  const desktopHome = fs.readFileSync(path.resolve('src/components/desktop/DesktopHomeView.tsx'), 'utf8');
  const mobileLayout = fs.readFileSync(path.resolve('src/components/mobile/MobileLayout.tsx'), 'utf8');

  assert.equal(desktopHome.includes('onRefreshShelf='), false, 'Desktop Home must not mount manual Nuevas listas button');
  assert.equal(mobileLayout.includes('Generar nuevas playlists'), false, 'Mobile Home must not mount manual Nuevas button');
});
