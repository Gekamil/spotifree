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
globalThis.window = {
  localStorage: globalThis.localStorage,
  sessionStorage: globalThis.sessionStorage,
  location: { origin: 'http://localhost', href: 'http://localhost/' },
  addEventListener: () => {},
  removeEventListener: () => {},
};
if (!globalThis.navigator) {
  Object.defineProperty(globalThis, 'navigator', { value: { language: 'es-ES', userAgent: 'node-test' }, configurable: true });
}

const {
  samplePlaylistRecommendationSeeds,
  rankEnsembleRecommendations,
} = await import('../src/services/spotifyApi.ts');

const makeTrack = (id, name, artist, img = 'https://cdn.example.com/art.jpg') => ({
  id,
  name,
  artists: [{ id: `art-${artist.toLowerCase().replace(/\s+/g, '-')}`, name: artist }],
  album: { id: `alb-${id}`, name, images: img ? [{ url: img }] : [] },
  duration_ms: 195000,
});

test('Strict Zero-Emoji Rule on all modified files in this task', () => {
  const emojiRe = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{1F1E6}-\u{1F1FF}]/u;
  const fullEmojiRe = /[\u{1F300}-\u{1FAFF}\u{1F1E6}-\u{1F1FF}]/u;
  const strictFiles = [
    'src/services/spotifyApi.ts',
    'api/playlist.js',
    'native/android/SpotifreeMediaService.java',
    'native/android/SpotifreeMediaPlugin.java',
    'src/services/nativeMedia.ts',
    'src/services/audioEngine.ts',
    'src/components/common/AudioController.tsx',
    'tests/v191_playlist_ensemble_and_car_interruption.test.mjs',
  ];
  for (const rel of strictFiles) {
    const src = fs.readFileSync(path.resolve(rel), 'utf8');
    assert.equal(emojiRe.test(src), false, `${rel} must remain emoji-free`);
  }
  for (const rel of ['src/components/mobile/MobilePlaylistView.tsx', 'src/components/desktop/DesktopPlaylistView.tsx']) {
    const src = fs.readFileSync(path.resolve(rel), 'utf8');
    assert.equal(fullEmojiRe.test(src), false, `${rel} must not contain picture emojis`);
  }
});

test('Playlist seed sampler inspects tracks inside playlist and rotates on refresh', () => {
  const playlistTracks = [
    makeTrack('t1', 'Normal', 'Feid'),
    makeTrack('t2', 'Feliz Cumpleanos Ferxxo', 'Feid'),
    makeTrack('t3', 'Columbia', 'Quevedo'),
    makeTrack('t4', 'Memorias', 'Mora'),
    makeTrack('t5', 'La Bachata', 'Manuel Turizo'),
    makeTrack('t6', 'LALA', 'Myke Towers'),
    makeTrack('t7', 'Polaris', 'Saiko'),
    makeTrack('t8', 'Desesperados', 'Rauw Alejandro'),
  ];

  const sample0 = samplePlaylistRecommendationSeeds(playlistTracks, { maxSongs: 4, maxArtists: 6, seedOffset: 0 });
  const sample1 = samplePlaylistRecommendationSeeds(playlistTracks, { maxSongs: 4, maxArtists: 6, seedOffset: 1 });

  assert.equal(sample0.seedSongs.length, 4);
  assert.equal(sample0.weightedArtists[0], 'Feid', 'Most frequent artist in playlist should lead weightedArtists');
  assert.ok(sample0.existingKeys.includes('normal::feid'));
  assert.notDeepEqual(
    sample0.seedSongs.map((s) => s.id),
    sample1.seedSongs.map((s) => s.id),
    'Refreshing recommendations (seedOffset) must sample a different subset of songs'
  );
});

test('Ensemble ranker rewards multi-method YouTube + Spotify/Deezer consensus and excludes existing tracks', () => {
  const existing = [
    makeTrack('ex1', 'Normal', 'Feid'),
    makeTrack('ex2', 'LALA', 'Myke Towers'),
  ];

  const candidateGroups = [
    {
      method: 'youtube-radio-seed-0',
      weight: 30,
      tracks: [
        makeTrack('yt-dup', 'Normal (Remastered)', 'Feid'),
        makeTrack('yt-only', 'Cancion Sola YT', 'Artista A'),
        makeTrack('yt-shared', 'Ferxxo 100', 'Feid'),
      ],
    },
    {
      method: 'youtube-radio-seed-1',
      weight: 30,
      tracks: [
        makeTrack('yt-shared-2', 'Modelito', 'Mora'),
        makeTrack('yt-shared', 'Ferxxo 100', 'Feid'),
      ],
    },
    {
      method: 'playlist-backend-ensemble',
      weight: 28,
      tracks: [
        makeTrack('sp-ferxxo', 'Ferxxo 100', 'Feid'),
        makeTrack('sp-modelito', 'Modelito', 'Mora'),
        makeTrack('sp-1', 'Extra 1', 'Saiko'),
        makeTrack('sp-2', 'Extra 2', 'Quevedo'),
        makeTrack('sp-3', 'Extra 3', 'Feid'),
      ],
    },
  ];

  const ranked = rankEnsembleRecommendations(candidateGroups, existing, ['Feid', 'Mora'], 6);
  const names = ranked.map((t) => t.name);

  assert.equal(names.some((n) => n.toLowerCase().includes('normal')), false, 'Songs already inside playlist must never be recommended');
  assert.equal(names[0], 'Ferxxo 100', 'Song recommended by multiple YouTube seeds AND backend ensemble must rank first');
  assert.equal(ranked[0].id, 'sp-ferxxo', 'Consensus merge should prefer rich Spotify/Deezer ID + cover metadata');
  assert.ok(names.includes('Modelito'));
});

test('Backend api/playlist.js uses ensemble methods (YouTube Music Radio + Spotify Pathfinder + Deezer Related Artists)', () => {
  const apiSrc = fs.readFileSync(path.resolve('api/playlist.js'), 'utf8');
  assert.ok(apiSrc.includes('fetchYtmSeedRadioTracks') && apiSrc.includes('RDAMVM'), 'Backend must query YouTube Music radio chains');
  assert.ok(apiSrc.includes('fetchDeezerRelatedArtistTracks') && apiSrc.includes('/related?limit='), 'Backend must query Deezer related artists');
  assert.ok(apiSrc.includes("seedSongs = ''") && apiSrc.includes("existingKeys = ''"), 'Recommendations handler must accept playlist seedSongs & existingKeys');

  const mobileView = fs.readFileSync(path.resolve('src/components/mobile/MobilePlaylistView.tsx'), 'utf8');
  const desktopView = fs.readFileSync(path.resolve('src/components/desktop/DesktopPlaylistView.tsx'), 'utf8');
  assert.ok(mobileView.includes('recTracksReadyKey'), 'MobilePlaylistView must refresh recommendations when playlist tracks hydrate');
  assert.ok(desktopView.includes('recTracksReadyKey'), 'DesktopPlaylistView must refresh recommendations when playlist tracks hydrate');
});

test('Android external audio interruption pauses cleanly during WhatsApp voice notes/car audio and resumes when finished', () => {
  const serviceJava = fs.readFileSync(path.resolve('native/android/SpotifreeMediaService.java'), 'utf8');
  const pluginJava = fs.readFileSync(path.resolve('native/android/SpotifreeMediaPlugin.java'), 'utf8');
  const nativeMediaTs = fs.readFileSync(path.resolve('src/services/nativeMedia.ts'), 'utf8');
  const engineTs = fs.readFileSync(path.resolve('src/services/audioEngine.ts'), 'utf8');
  const controllerTsx = fs.readFileSync(path.resolve('src/components/common/AudioController.tsx'), 'utf8');

  assert.ok(serviceJava.includes('AudioPlaybackCallback') && serviceJava.includes('CONTENT_TYPE_SPEECH'));
  assert.ok(serviceJava.includes('MODE_IN_COMMUNICATION') && serviceJava.includes('ACTION_SCO_AUDIO_STATE_UPDATED'));
  assert.ok(serviceJava.includes('ACTION_AUDIO_BECOMING_NOISY') && serviceJava.includes('!djSpeaking'));
  assert.ok(serviceJava.includes('resumeAfterSettleTask') && serviceJava.includes('"audioInterruption"'));

  assert.ok(pluginJava.includes('getExternalAudioState') && pluginJava.includes('interruptedBySystem'));
  assert.ok(nativeMediaTs.includes("case 'audioInterruption'") && nativeMediaTs.includes('pauseForSystemInterruption'));
  assert.ok(engineTs.includes('public pauseForSystemInterruption') && engineTs.includes('public isSystemInterrupted'));

  assert.ok(controllerTsx.includes('isExternalAudioActiveNative'), 'AudioController must verify native external audio stopped before resuming');
  assert.equal(controllerTsx.includes('if (timeSince > 2500) {\n          audioEngine.recoverFromSystemInterruption();'), false, 'AudioController must never blindly resume over ongoing WhatsApp audio on APK');
});
