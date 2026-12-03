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
    if (url.includes('/src/') && /\.tsx$/.test(url)) {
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
    const result = nextLoad(url, context);
    if (url.includes('/src/') && /\.ts$/.test(url) && result.source) {
      const src = String(result.source);
      if (src.includes('import.meta.env')) {
        return { ...result, source: src.replaceAll('import.meta.env', '({} as any)') };
      }
    }
    return result;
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
if (!globalThis.Audio) {
  globalThis.Audio = class MockAudio {
    constructor() { this.crossOrigin = ''; this.preload = ''; }
    addEventListener() {}
    removeEventListener() {}
    pause() {}
    load() {}
    play() { return Promise.resolve(); }
  };
}
if (!globalThis.AudioContext && !globalThis.webkitAudioContext) {
  globalThis.AudioContext = class MockAudioContext {
    constructor() { this.state = 'suspended'; this.destination = {}; }
    createGain() { return { gain: { value: 1, setValueAtTime() {}, linearRampToValueAtTime() {} }, connect() {} }; }
    createBiquadFilter() { return { type: 'peaking', frequency: { value: 0 }, gain: { value: 0 }, Q: { value: 1 }, connect() {} }; }
    createAnalyser() { return { fftSize: 256, connect() {} }; }
    createDynamicsCompressor() { return { connect() {} }; }
    createMediaElementSource() { return { connect() {} }; }
  };
}
if (!globalThis.CustomEvent) {
  globalThis.CustomEvent = class MockCustomEvent { constructor(type, init = {}) { this.type = type; this.detail = init.detail; } };
}
globalThis.document = globalThis.document || {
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
  location: { origin: 'http://localhost', pathname: '/', search: '', hostname: 'localhost' },
  dispatchEvent() {},
  addEventListener() {},
  removeEventListener() {},
};

const ROOT = process.cwd();

function readSrc(rel) {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

const MODIFIED_FILES = [
  'src/services/spotifreeMixes.ts',
  'src/services/recommendations.ts',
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

test('User-seeded daily recommendations and Pop pools differ across accounts and days', async () => {
  const recsMod = await import('../src/services/recommendations.ts');
  const d1 = new Date(2026, 11, 3);
  const d2 = new Date(2026, 11, 4);

  const cardsUserA = recsMod.getDailyRotatingPlaylists(d1, 8, 'user-alpha-1');
  const cardsUserB = recsMod.getDailyRotatingPlaylists(d1, 8, 'user-beta-2');
  const cardsUserADay2 = recsMod.getDailyRotatingPlaylists(d2, 8, 'user-alpha-1');

  assert.equal(cardsUserA.length, 8);
  assert.equal(cardsUserB.length, 8);
  assert.notEqual(
    cardsUserA.map((c) => c.id).join('|'),
    cardsUserB.map((c) => c.id).join('|'),
    'Different users must get different daily recommendation orders'
  );
  assert.notEqual(
    cardsUserA.map((c) => c.id).join('|'),
    cardsUserADay2.map((c) => c.id).join('|'),
    'Same user must get rotated recommendations across consecutive days'
  );
});

test('Personalized pool selection & distinct Pop/Editorial/Duotone cover generation vary by user and day', async () => {
  const mixesMod = await import('../src/services/spotifreeMixes.ts');
  const popDef = mixesMod.ERA_PLAYLIST_DEFINITIONS.find((d) => d.id === 'sf-era-pop');
  assert.ok(popDef && popDef.pool.length >= 40, 'Pop definition must exist with expanded >= 40 track pool');

  const user1Tracks = mixesMod.selectPersonalizedPoolTracks(popDef.pool, 'user-one:2026-12-03:sf-era-pop', 25);
  const user2Tracks = mixesMod.selectPersonalizedPoolTracks(popDef.pool, 'user-two:2026-12-03:sf-era-pop', 25);
  assert.equal(user1Tracks.length, 25);
  assert.equal(user2Tracks.length, 25);
  assert.notEqual(
    user1Tracks.map((t) => t.name).join('|'),
    user2Tracks.map((t) => t.name).join('|'),
    'Pop track selection must differ between users'
  );

  // Covers must differ visually across users/styles
  const popGallery = mixesMod.CATEGORY_HERO_GALLERY.pop;
  assert.ok(Array.isArray(popGallery) && popGallery.length >= 5, 'Pop hero gallery must offer multiple varied portraits');

  const edCover = mixesMod.makeEditorialCoverSvg('Mix Pop Legendario', '#e91e63', [popGallery[0]], 'user1:2026-12-03');
  const duoCover = mixesMod.makeDuotoneCoverSvg('Mix Pop Legendario', '#e91e63', [popGallery[1]], 'user2:2026-12-03');
  assert.ok(edCover.startsWith('data:image/svg+xml'), 'Editorial SVG cover must render valid data URI');
  assert.ok(duoCover.startsWith('data:image/svg+xml'), 'Duotone SVG cover must render valid data URI');
  assert.notEqual(edCover, duoCover, 'Distinct cover styles & user seeds must produce visually different covers');

  const palA = mixesMod.getBannerPalette('Mix Pop Legendario', '#e91e63', 'user-a:2026-12-03');
  const palB = mixesMod.getBannerPalette('Mix Pop Legendario', '#e91e63', 'user-b:2026-12-03');
  assert.ok(palA.banner && palB.banner);
});

test('Multi-algorithm playlist builders (YouTube follow-up, Spotify extraction, archetypes) and store wiring exist', () => {
  const mixesSrc = readSrc('src/services/spotifreeMixes.ts');
  const recsSrc = readSrc('src/services/recommendations.ts');
  const storeSrc = readSrc('src/store/useSpotifyDataStore.ts');

  assert.ok(mixesSrc.includes('mixes_v10:${uid()}'), 'Cache key must be upgraded to mixes_v10');
  assert.ok(mixesSrc.includes('sf-algo-yt-chain-1'), 'Must build YouTube Music follow-up chain playlist');
  assert.ok(mixesSrc.includes('/api/audio/recommendations?'), 'Must query YouTube Music follow-up endpoint');
  assert.ok(mixesSrc.includes('sf-algo-sp-extract-1'), 'Must build Spotify extracted playlist mix');
  assert.ok(mixesSrc.includes('/api/spotify/search?'), 'Must search live Spotify playlists');
  assert.ok(mixesSrc.includes('/api/spotify/playlist/'), 'Must extract Spotify playlist tracks');
  assert.ok(mixesSrc.includes('sf-algo-pop-dynamic'), 'Must build dynamic anti-clone Pop mix');
  assert.ok(mixesSrc.includes('sf-algo-gem-1'), 'Must build novel discovery capsule mix');
  assert.ok(mixesSrc.includes('sf-algo-bridge-1'), 'Must build cross-artist bridge mix');
  assert.ok(mixesSrc.includes('sf-algo-context-1'), 'Must build context/time-of-day archetype mix');
  assert.ok(mixesSrc.includes('sf-algo-daily'), 'withSpotifreeShelves must expose daily algorithmic shelf');

  assert.ok(recsSrc.includes('buildYouTubeAlgorithmCard'), 'recommendations must build YouTube algorithm card');
  assert.ok(storeSrc.includes('fetchDailyRotatingShelves'), 'useSpotifyDataStore must import fetchDailyRotatingShelves');
  assert.ok(storeSrc.includes('enrichDailyRecommendations'), 'useSpotifyDataStore must define and call enrichDailyRecommendations');
});

test('fetchDailyRotatingShelves enriches with YouTube recommendation card and caches playlist safely', async () => {
  const origFetch = globalThis.fetch;
  const cachedPlaylists = [];
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes('/api/audio/recommendations')) {
      return new Response(
        JSON.stringify({
          success: true,
          tracks: [
            { id: 'yt-1', name: 'Track One', artists: [{ name: 'Aitana' }], album: { images: [{ url: 'https://i.ytimg.com/vi/abc12345678/hqdefault.jpg' }] } },
            { id: 'yt-2', name: 'Track Two', artists: [{ name: 'Morat' }], album: { images: [{ url: 'https://i.ytimg.com/vi/def12345678/hqdefault.jpg' }] } },
            { id: 'yt-3', name: 'Track Three', artists: [{ name: 'Dua Lipa' }], album: { images: [{ url: 'https://i.ytimg.com/vi/ghi12345678/hqdefault.jpg' }] } },
            { id: 'yt-4', name: 'Track Four', artists: [{ name: 'Quevedo' }], album: { images: [{ url: 'https://i.ytimg.com/vi/jkl12345678/hqdefault.jpg' }] } },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return new Response(JSON.stringify({ playlists: { items: [] } }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  };

  try {
    const recsMod = await import('../src/services/recommendations.ts');
    const shelves = await recsMod.fetchDailyRotatingShelves(new Date(2026, 11, 3), {
      userId: 'user-yt-test',
      topArtists: ['Aitana'],
      seedTracks: [{ title: 'Las Babys', artist: 'Aitana' }],
      forceRefresh: true,
      onCachePlaylist: (pl) => cachedPlaylists.push(pl),
    });

    assert.equal(shelves.length, 1);
    assert.ok(shelves[0].cards.some((c) => c.id.startsWith('sf-yt-rec-')), 'Must surface YouTube chain card on daily shelf');
    assert.equal(cachedPlaylists.length, 1, 'Must cache generated YouTube playlist tracks immediately');
    assert.equal(cachedPlaylists[0].tracks.items.length, 4);
  } finally {
    globalThis.fetch = origFetch;
  }
});
