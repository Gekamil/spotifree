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

const syntheticMod = await import('../src/utils/syntheticPlaylist.ts');
const {
  isSpotifreeRadioPlaylistId,
  isSpotifreeGeneratedPlaylist,
  isCustomLocalPlaylist,
  isRemoteSyncableSpotifyPlaylist,
  buildPreservedSyncPlaylist,
} = syntheticMod;

const ROOT = process.cwd();
const filesToCheck = [
  path.join(ROOT, 'src', 'utils', 'syntheticPlaylist.ts'),
  path.join(ROOT, 'src', 'components', 'desktop', 'DesktopPlaylistView.tsx'),
  path.join(ROOT, 'src', 'components', 'mobile', 'MobilePlaylistView.tsx'),
  path.join(ROOT, 'src', 'components', 'desktop', 'ContextMenu.tsx'),
  path.join(ROOT, 'tests', 'v195_radio_and_sync_guards.test.mjs'),
];

const FULL_EMOJI_REGEX = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
const PICT_EMOJI_REGEX = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}]/u;

test('Zero-Emoji Rule enforced across all modified files and v195 test', () => {
  for (const fp of [filesToCheck[0], filesToCheck[3], filesToCheck[4]]) {
    const content = fs.readFileSync(fp, 'utf8');
    assert.equal(FULL_EMOJI_REGEX.test(content), false, `Found disallowed emoji in ${path.basename(fp)}`);
  }
  for (const fp of [filesToCheck[1], filesToCheck[2]]) {
    const content = fs.readFileSync(fp, 'utf8');
    assert.equal(PICT_EMOJI_REGEX.test(content), false, `Found disallowed pictorial emoji in ${path.basename(fp)}`);
  }
});

test('syntheticPlaylist classifies Spotifree radios, mixes, custom lists, and real Spotify playlists accurately', () => {
  assert.equal(isSpotifreeRadioPlaylistId('radio-track-7ABLbnD53c'), true);
  assert.equal(isSpotifreeRadioPlaylistId('pl-radio-myke-towers'), true);
  assert.equal(isSpotifreeRadioPlaylistId('37i9dQZF1DXcBWIGoYBM5M'), false);

  assert.equal(isSpotifreeGeneratedPlaylist('sf-daily-1'), true);
  assert.equal(isSpotifreeGeneratedPlaylist('radio-track-7ABLbnD53c'), true);
  assert.equal(isSpotifreeGeneratedPlaylist('any-id', { owner: { id: 'spotifree', display_name: 'Spotifree' } }), true);
  assert.equal(isCustomLocalPlaylist('pl-custom-123'), true);
  assert.equal(isCustomLocalPlaylist('imported-sp-37i9dQZF1DXcBWIGoYBM5M'), false);

  // Sync guards: Spotifree & local lists are NOT remote Spotify sync targets
  assert.equal(isRemoteSyncableSpotifyPlaylist('sf-daily-1'), false);
  assert.equal(isRemoteSyncableSpotifyPlaylist('radio-track-7ABLbnD53c'), false);
  assert.equal(isRemoteSyncableSpotifyPlaylist('pl-custom-123'), false);
  assert.equal(isRemoteSyncableSpotifyPlaylist('custom-abc'), false);
  assert.equal(isRemoteSyncableSpotifyPlaylist('local-files'), false);

  // Real Spotify playlists, Liked Songs, and imported-sp playlists ARE syncable
  assert.equal(isRemoteSyncableSpotifyPlaylist('37i9dQZF1DXcBWIGoYBM5M'), true);
  assert.equal(isRemoteSyncableSpotifyPlaylist('liked-songs'), true);
  assert.equal(isRemoteSyncableSpotifyPlaylist('imported-sp-37i9dQZF1DXcBWIGoYBM5M'), true);
});

test('buildPreservedSyncPlaylist blocks slug fallback titles and preserves existing valid cover & owner', () => {
  const original = {
    id: 'radio-track-7ABLbnD53c',
    name: 'Radio de LALA',
    description: 'Basada en LALA · Myke Towers',
    images: [{ url: 'https://cdn.example.com/lala.jpg' }],
    owner: { id: 'spotifree', display_name: 'Spotifree' },
  };
  const pollutedRemote = {
    id: 'radio-track-7ABLbnD53c',
    name: 'radio track 7ABLbnD53c',
    images: [{ url: 'https://misc.scdn.co/liked-songs/liked-songs-640.png' }],
    owner: { id: 'spotify', display_name: 'Spotify' },
    tracks: { total: 5, items: [] },
  };
  const merged = buildPreservedSyncPlaylist(original, pollutedRemote, [{ id: 't1', name: 'Track 1' }], false);
  assert.equal(merged.name, 'Radio de LALA');
  assert.equal(merged.images[0].url, 'https://cdn.example.com/lala.jpg');
  assert.equal(merged.tracks.total, 5);
  assert.equal(merged.tracks.items.length, 1);
});

test('Desktop, Mobile, and ContextMenu wire syntheticPlaylist guards and require non-empty remote sync tracks', () => {
  const desktop = fs.readFileSync(path.join(ROOT, 'src', 'components', 'desktop', 'DesktopPlaylistView.tsx'), 'utf8');
  const mobile = fs.readFileSync(path.join(ROOT, 'src', 'components', 'mobile', 'MobilePlaylistView.tsx'), 'utf8');
  const menu = fs.readFileSync(path.join(ROOT, 'src', 'components', 'desktop', 'ContextMenu.tsx'), 'utf8');

  assert.ok(desktop.includes('isSpotifreeGeneratedPlaylist(playlist.id, playlist)'), 'DesktopPlaylistView must short-circuit remote fetch for Spotifree generated playlists');
  assert.ok(desktop.includes('isRemoteSyncableSpotifyPlaylist(dynamicPlaylist.id, dynamicPlaylist)'), 'DesktopPlaylistView must only show Spotify sync on remote syncable playlists');
  assert.ok(desktop.includes('Array.isArray(data?.tracks?.items) && data.tracks.items.length > 0'), 'Desktop sync must ignore empty remote responses');

  assert.ok(mobile.includes('isSpotifreeGeneratedPlaylist(cleanId, playlist)'), 'MobilePlaylistView must handle Spotifree generated playlists locally');
  assert.ok(mobile.includes('isRemoteSyncableSpotifyPlaylist(cleanId, activePlaylist)'), 'MobilePlaylistView must hide Spotify sync on non-remote playlists');

  assert.ok(menu.includes('isRemoteSyncableSpotifyPlaylist(targetPlaylist?.id || contextMenu.playlistId, targetPlaylist)'), 'ContextMenu must hide Actualizar canciones on non-Spotify lists');
});
