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
globalThis.CustomEvent = class MockCustomEvent { constructor(type, init = {}) { this.type = type; this.detail = init.detail; } };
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

test('Version 1.9.0 bump across package.json, changelog.ts, and Strict Zero-Emoji Rule', () => {
  const pkg = JSON.parse(readSrc('package.json'));
  assert.equal(pkg.version, '1.9.0', 'package.json version must be 1.9.0');

  const changelog = readSrc('src/data/changelog.ts');
  assert.ok(changelog.includes("export const APP_VERSION = '1.9.0';"), 'APP_VERSION must be 1.9.0');
  assert.ok(changelog.includes("version: '1.9'"), 'CHANGELOG_RELEASES must include 1.9 entry');

  const emojiRegex = /[\u{1F300}-\u{1FAFF}\u{1F1E6}-\u{1F1FF}]/u;
  const v19And18Block = changelog.slice(0, changelog.indexOf("version: '1.7.1'"));
  assert.equal(v19And18Block.match(emojiRegex), null, 'Changelog 1.9 and 1.8 must not contain emojis');
  assert.equal(readSrc('src/services/spotifreeMixes.ts').match(emojiRegex), null);
  assert.equal(readSrc('src/store/useSpotifyDataStore.ts').match(emojiRegex), null);
});

test('Radio covers vary background color by playlist and enlarge bottom typography', async () => {
  const mixesMod = await import('../src/services/spotifreeMixes.ts');
  const titles = [
    'Similar a: Verano',
    'Similar a: Worth it',
    'Similar a: COCOTEO FM',
    'Similar a: J+L(2026)',
  ];
  const bgColors = new Set(titles.map((t, i) => mixesMod.getRadioPalette(t, undefined, `u1:2026-12-03:${i}`).bg));
  assert.ok(bgColors.size >= 3, `Expected varied Radio background colors, got ${[...bgColors].join(', ')}`);

  const svg = decodeURIComponent(
    mixesMod.makeRadioCoverSvg('Similar a: Worth it', undefined, ['https://cdn-images.dzcdn.net/images/artist/4a9cdc7737e2a0e59b4917b47884b859/500x500-000000-80-0-0.jpg'], 'seed-1')
  );
  const match = svg.match(/font-size="(\d+)"[^>]*>Similar a:/);
  assert.ok(match && Number(match[1]) >= 42, `Radio bottom title font-size must be >= 42px on 600px SVG, got ${match?.[1]}`);
});

test('dedupeHomeShelves and DEFAULT_PUBLIC_SHELVES prevent duplicate playlists and repeated covers across Home', async () => {
  const mixesMod = await import('../src/services/spotifreeMixes.ts');
  const storeMod = await import('../src/store/useSpotifyDataStore.ts');

  const inputShelves = [
    {
      id: 'shelf-a',
      title: 'Primero',
      type: 'featured',
      cards: [
        { id: 'pl-1', title: 'Mix Pop Legendario', subtitle: 's1', image: 'https://img/1.jpg' },
        { id: 'pl-2', title: 'Top 50: Global', subtitle: 's2', image: 'https://img/2.jpg' },
      ],
    },
    {
      id: 'shelf-b',
      title: 'Dos secciones abajo',
      type: 'mixes',
      cards: [
        { id: 'pl-1', title: 'Mix Pop Legendario', subtitle: 's1', image: 'https://img/1.jpg' },
        { id: 'pl-3', title: 'Top 50: global', subtitle: 's3', image: 'https://img/3.jpg' },
        { id: 'pl-4', title: 'Lista Unica', subtitle: 's4', image: 'https://img/4.jpg' },
      ],
    },
  ];

  const deduped = mixesMod.dedupeHomeShelves(inputShelves);
  const allIds = deduped.flatMap((s) => s.cards.map((c) => c.id));
  assert.deepEqual(allIds, ['pl-1', 'pl-2', 'pl-4'], 'dedupeHomeShelves must drop cross-shelf ID and title duplicates');

  // Verify DEFAULT_PUBLIC_SHELVES cards across all default shelves use distinct image URLs
  const defaultImgs = storeMod.DEFAULT_PUBLIC_SHELVES.flatMap((s) => s.cards.map((c) => c.image));
  assert.equal(new Set(defaultImgs).size, defaultImgs.length, 'DEFAULT_PUBLIC_SHELVES must not repeat static cover images');

  // Verify mixes cache bumped to v11
  const mixesSrc = readSrc('src/services/spotifreeMixes.ts');
  assert.ok(mixesSrc.includes('mixes_v11:${uid()}'), 'spotifreeMixes must bump IndexedDB cache key to mixes_v11');
});
