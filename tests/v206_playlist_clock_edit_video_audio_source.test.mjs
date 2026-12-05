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

const ROOT = process.cwd();
const { buildPreservedSyncPlaylist } = await import('../src/utils/syntheticPlaylist.ts');

const EMOJI_REGEX = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;

test('Zero-Emoji Rule enforced across all v206 modified files and test', () => {
  for (const rel of [
    'src/components/desktop/ContextMenu.tsx',
    'src/components/desktop/EditPlaylistModal.tsx',
    'src/components/common/MusicVideoCard.tsx',
    'src/components/common/AudioSourceSheet.tsx',
    'src/utils/syntheticPlaylist.ts',
    'src/store/useSpotifyDataStore.ts',
    'src/services/audioEngine.ts',
    'tests/v206_playlist_clock_edit_video_audio_source.test.mjs',
  ]) {
    const content = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.equal(EMOJI_REGEX.test(content), false, `Found disallowed emoji in ${rel}`);
  }
});

test('Playlist clock header aligns directly with duration column and sticky bar avoids transition-all/white border flash', () => {
  const dpv = fs.readFileSync(path.join(ROOT, 'src/components/desktop/DesktopPlaylistView.tsx'), 'utf8');
  assert.ok(dpv.includes('<div className="flex items-center justify-end gap-3 pr-4">'), 'Header clock must align with row right padding');
  assert.ok(dpv.includes('<span className="w-6 shrink-0" aria-hidden="true" />'), 'Header clock must reserve 3-dots spacer width');
  assert.ok(!dpv.includes("opacity-100 backdrop-blur-xl border-b border-white/5 pointer-events-auto shadow-2xl"), 'Sticky header must not toggle border-b inside transition-all (prevents white line flash)');
  assert.ok(dpv.includes('transition-opacity duration-200 will-change-[opacity]'), 'Sticky header must fade cleanly with opacity only');
});

test('Saved Spotify-imported playlists allow editing details and keep edited metadata on sync', () => {
  const ctx = fs.readFileSync(path.join(ROOT, 'src/components/desktop/ContextMenu.tsx'), 'utf8');
  assert.ok(ctx.includes('const canEditPlaylist = Boolean('), 'ContextMenu must define canEditPlaylist');
  assert.ok(ctx.includes('(isUserCreatedPlaylist || isSavedInLibrary)'), 'canEditPlaylist must include saved Spotify playlists');
  assert.ok(ctx.includes('{canEditPlaylist && ('), 'Editar datos must render for canEditPlaylist');

  const mpv = fs.readFileSync(path.join(ROOT, 'src/components/mobile/MobilePlaylistView.tsx'), 'utf8');
  assert.ok(mpv.includes('(isSavedInLibrary || isOwnPlaylist) && !isAlbum && !isFolder'), 'Mobile playlist options must gate editing on saved/owned playlists');

  const preserved = buildPreservedSyncPlaylist(
    {
      id: 'imported-sp-random123',
      name: 'Mi Nombre Editado',
      description: 'Mi descripción personalizada',
      images: [{ url: 'data:image/jpeg;base64,abc' }],
      custom_metadata_edited: true,
    },
    {
      id: 'random123',
      name: 'Random Spotify Original',
      description: 'Spotify description',
      images: [{ url: 'https://i.scdn.co/image/original' }],
      tracks: { total: 9, items: [] },
    },
    [],
    true
  );
  assert.equal(preserved.name, 'Mi Nombre Editado', 'Custom edited playlist name must survive Spotify sync');
  assert.equal(preserved.description, 'Mi descripción personalizada', 'Custom edited description must survive Spotify sync');
  assert.equal(preserved.images[0].url, 'data:image/jpeg;base64,abc', 'Custom edited cover must survive Spotify sync');
});

test('MusicVideoCard is borderless at rest, highlights with play icon on hover, removes 3-dots, and supports fullscreen inline playback', () => {
  const mv = fs.readFileSync(path.join(ROOT, 'src/components/common/MusicVideoCard.tsx'), 'utf8');
  assert.ok(!mv.includes('rounded-xl bg-[#1f1f1f]'), 'MusicVideoCard must not render static outer grey box at rest');
  assert.ok(mv.includes('hover:bg-[#1f1f1f]'), 'MusicVideoCard must show subtle highlight container only on hover');
  assert.ok(mv.includes('opacity-0 group-hover/mv:opacity-100'), 'Play icon must only appear on hover like Spotify');
  assert.ok(mv.includes('requestFullscreen'), 'MusicVideoCard must support fullscreen playback toggle');
  assert.ok(!mv.includes('Más opciones del videoclip'), 'MusicVideoCard must not render 3-dots button');
  assert.ok(mv.includes('Vídeos musicales relacionados'), 'MusicVideoCard must keep section heading');
  assert.ok(mv.includes('setPlayingInline(true)'), 'Clicking thumbnail or title must still start video playback');
});

test('Audio engine & AudioSourceSheet default to candidate #1 unless 100% certain mismatch', () => {
  const sheet = fs.readFileSync(path.join(ROOT, 'src/components/common/AudioSourceSheet.tsx'), 'utf8');
  assert.ok(sheet.includes('setAutoSource(track.id, null, query)'), 'Automatic choice must clear stale auto-source overrides');
  assert.ok(sheet.includes('cands?.[0] && cands[0].match !== false'), 'Automatic choice must prefer candidate #1 first');

  const engine = fs.readFileSync(path.join(ROOT, 'src/services/audioEngine.ts'), 'utf8');
  assert.ok(engine.includes('function compactAlnum'), 'audioEngine must normalize stylized punctuation before rejecting candidates');
  assert.ok(engine.includes('const autoPick = isScTrack ? getAutoSource(trackId) : null;'), 'Standard tracks must default to resolver candidate #1 unless manually overridden');
});
