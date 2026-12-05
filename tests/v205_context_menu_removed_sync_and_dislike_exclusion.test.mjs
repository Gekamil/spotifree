import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { registerHooks } from 'node:module';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

// Mock browser globals so TS utility modules can run directly in Node test runner
const storeMap = new Map();
const makeStorage = () => ({
  get length() {
    return storeMap.size;
  },
  key(i) {
    return Array.from(storeMap.keys())[i] ?? null;
  },
  getItem(k) {
    return storeMap.has(k) ? storeMap.get(k) : null;
  },
  setItem(k, v) {
    storeMap.set(String(k), String(v));
  },
  removeItem(k) {
    storeMap.delete(String(k));
  },
  clear() {
    storeMap.clear();
  },
});

if (typeof globalThis.window === 'undefined') {
  globalThis.window = {
    localStorage: makeStorage(),
    dispatchEvent() {},
    addEventListener() {},
    removeEventListener() {},
  };
}
if (typeof globalThis.localStorage === 'undefined') {
  globalThis.localStorage = globalThis.window.localStorage;
}
if (typeof globalThis.CustomEvent === 'undefined') {
  globalThis.CustomEvent = class CustomEvent {
    constructor(type, init = {}) {
      this.type = type;
      this.detail = init.detail;
    }
  };
}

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
    if (url.includes('/src/') && /\.tsx?$/.test(url)) {
      const raw = fs.readFileSync(fileURLToPath(url), 'utf8').replaceAll('import.meta.env', '({} as any)');
      const out = ts.transpileModule(raw, {
        compilerOptions: {
          module: ts.ModuleKind.ESNext,
          target: ts.ScriptTarget.ES2022,
        },
      });
      return { format: 'module', source: out.outputText, shortCircuit: true };
    }
    return nextLoad(url, context);
  },
});

const ROOT = process.cwd();
const userStorage = await import('../src/utils/userStorage.ts');
const labsService = await import('../src/services/labsService.ts');
const notInterested = await import('../src/utils/notInterested.ts');

const EMOJI_REGEX = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;

test('Zero-Emoji Rule enforced across all v205 touched files and test', () => {
  const files = [
    'src/services/labsService.ts',
    'src/services/settingsSync.ts',
    'src/utils/notInterested.ts',
    'src/utils/userStorage.ts',
    'src/services/spotifreeAuth.ts',
    'src/components/desktop/ContextMenu.tsx',
    'src/components/mobile/MobileNowPlayingModal.tsx',
    'src/services/aiDJService.ts',
    'src/services/djSegments.ts',
    'src/services/musicTaggingService.ts',
    'src/store/usePlayerStore.ts',
    'tests/v205_context_menu_removed_sync_and_dislike_exclusion.test.mjs',
  ];
  for (const rel of files) {
    const content = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.equal(EMOJI_REGEX.test(content), false, `Found disallowed emoji in ${rel}`);
  }
});

test('Removed playlist tracks sync across devices cleanly via exportRemovedTracksMap and applyRemoteRemovedTracksMap', () => {
  storeMap.clear();
  const trackA = { id: 'trk-a', name: 'Song A', artists: [{ id: 'art-1', name: 'Artist 1' }] };
  const trackB = { id: 'trk-b', name: 'Song B', artists: [{ id: 'art-2', name: 'Artist 2' }] };
  storeMap.set(
    'user_imported_playlists',
    JSON.stringify([{ id: 'pl-123', name: 'Mi Lista', tracks: { total: 2, items: [trackA, trackB] } }])
  );

  // Device A removes Song A
  userStorage.removeCustomTrackFromStorage('pl-123', 'trk-a', 'u1', trackA);
  const exported = userStorage.exportRemovedTracksMap();
  assert.ok(exported['pl-123'], 'exportRemovedTracksMap must include pl-123');
  assert.ok(exported['pl-123'].ids.includes('trk-a'), 'exported removed IDs must include trk-a');
  assert.ok(exported['pl-123'].updatedAt > 0, 'exported entry must include updatedAt timestamp');

  // Simulate Device B with fresh cache still containing Song A and Song B
  storeMap.clear();
  storeMap.set(
    'user_imported_playlists',
    JSON.stringify([{ id: 'pl-123', name: 'Mi Lista', tracks: { total: 2, items: [trackA, trackB] } }])
  );

  const changed = userStorage.applyRemoteRemovedTracksMap(exported);
  assert.equal(changed, true, 'Device B must detect remote removed tracks change');
  const filtered = userStorage.filterRemovedTracksFromList('pl-123', [trackA, trackB]);
  assert.deepEqual(
    filtered.map((t) => t.id),
    ['trk-b'],
    'Device B must filter out trackA deleted on Device A'
  );
  const updatedImp = JSON.parse(storeMap.get('user_imported_playlists'));
  assert.deepEqual(
    updatedImp[0].tracks.items.map((t) => t.id),
    ['trk-b'],
    'Cached playlists on Device B must prune deleted track immediately'
  );
});

test('Dislike and NotInterested helpers support per-track clear and unified exclusion', () => {
  storeMap.clear();
  const trk1 = { id: 'sp-1', name: 'Track One', artists: [{ id: 'a1', name: 'Artist One' }], album: { name: 'Alb', images: [] }, duration_ms: 180000 };
  const trk2 = { id: 'sp-2', name: 'Track Two', artists: [{ id: 'a2', name: 'Artist Two' }], album: { name: 'Alb', images: [] }, duration_ms: 190000 };

  labsService.useLabsStore.getState().setTasteRatingEnabled(true);
  labsService.useLabsStore.getState().markTasteDislike(trk1);
  labsService.useLabsStore.getState().markTasteDislike(trk2);
  notInterested.markNotInterested(trk1);

  assert.equal(labsService.isTrackIgnoredOrDisliked(trk1), true);
  assert.equal(labsService.isTrackIgnoredOrDisliked(trk2), true);

  // Clearing ONE track must preserve other tracks' dislikes
  labsService.useLabsStore.getState().clearTrackDislike(trk1);
  notInterested.undoNotInterested(trk1);

  assert.equal(labsService.isTrackIgnoredOrDisliked(trk1), false, 'Cleared track must no longer be ignored');
  assert.equal(labsService.isTrackIgnoredOrDisliked(trk2), true, 'Other disliked track must stay disliked');
});

test('Context menu, mobile sheets, settingsSync, queues, and AI DJ enforce full parity & exclusion', () => {
  const ctxSrc = fs.readFileSync(path.join(ROOT, 'src/components/desktop/ContextMenu.tsx'), 'utf8');
  assert.ok(ctxSrc.includes('useLayoutEffect'), 'ContextMenu must dynamically measure height so bottom items never clip');
  assert.ok(ctxSrc.includes('effectivePlaylistId'), 'ContextMenu must fall back to track.playlistId or currentContextId');
  assert.ok(ctxSrc.includes('Eliminar de esta lista'), 'ContextMenu must keep Eliminar de esta lista');
  assert.ok(ctxSrc.includes('clearTrackDislike'), 'ContextMenu must clear only target track dislike on undo');

  const authSrc = fs.readFileSync(path.join(ROOT, 'src/services/spotifreeAuth.ts'), 'utf8');
  assert.ok(authSrc.includes('existingCount === 0 && incomingCount > 0'), 'mergeAccountPlaylists must not resurrect deleted tracks from fuller stale cache');
  assert.ok(authSrc.includes('removedTracksByPlaylist'), 'spotifreeAuth must sync removedTracksByPlaylist');

  const settingsSrc = fs.readFileSync(path.join(ROOT, 'src/services/settingsSync.ts'), 'utf8');
  assert.ok(settingsSrc.includes('spotifree_taste_rating_enabled'), 'settingsSync must sync taste rating flag across devices');
  assert.ok(settingsSrc.includes('spotifree_labs_enabled'), 'settingsSync must sync Labs flag across devices');

  const dpvSrc = fs.readFileSync(path.join(ROOT, 'src/components/desktop/DesktopPlaylistView.tsx'), 'utf8');
  assert.ok(dpvSrc.includes('isTrackIgnoredOrDisliked'), 'DesktopPlaylistView must filter and badge disliked tracks');

  const mpvSrc = fs.readFileSync(path.join(ROOT, 'src/components/mobile/MobilePlaylistView.tsx'), 'utf8');
  assert.ok(mpvSrc.includes('No me gusta esta canción'), 'MobilePlaylistView track menu must include No me gusta option');
  assert.ok(mpvSrc.includes('Eliminar de esta playlist'), 'MobilePlaylistView track menu must keep Eliminar de esta playlist');

  const mnpSrc = fs.readFileSync(path.join(ROOT, 'src/components/mobile/MobileNowPlayingModal.tsx'), 'utf8');
  assert.ok(mnpSrc.includes('Eliminar de esta playlist'), 'MobileNowPlayingModal must allow removing current song from playlist');
  assert.ok(!mnpSrc.includes('clearAllDislikes()'), 'MobileNowPlayingModal must not wipe all dislikes on single track undo');

  const adjSrc = fs.readFileSync(path.join(ROOT, 'src/services/aiDJService.ts'), 'utf8');
  assert.ok(adjSrc.includes('filterPlayableDJ') && adjSrc.includes('isTrackIgnoredOrDisliked'), 'aiDJService must exclude disliked tracks everywhere');

  const djSegSrc = fs.readFileSync(path.join(ROOT, 'src/services/djSegments.ts'), 'utf8');
  assert.ok(djSegSrc.includes('isTrackIgnoredOrDisliked'), 'djSegments must exclude disliked tracks from library & discovery');
});
