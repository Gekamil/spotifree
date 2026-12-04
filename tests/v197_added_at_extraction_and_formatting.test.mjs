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

const formattersMod = await import('../src/utils/formatters.ts');
const { parseAddedAtTimestamp, formatAddedAt, backfillAddedAtFromRemote } = formattersMod;

const ROOT = process.cwd();
const FULL_EMOJI_REGEX = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
const PICT_EMOJI_REGEX = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}]/u;

test('Zero-Emoji Rule enforced across all v197 modified files', () => {
  for (const rel of [
    'src/utils/formatters.ts',
    'src/utils/playlistImporter.ts',
    'src/utils/userStorage.ts',
    'src/services/spotifyApi.ts',
    'api/playlist.js',
    'src/components/desktop/ContextMenu.tsx',
    'src/components/modals/AddToPlaylistModal.tsx',
    'src/components/mobile/PlaylistTools.tsx',
    'tests/v197_added_at_extraction_and_formatting.test.mjs',
  ]) {
    const content = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.equal(FULL_EMOJI_REGEX.test(content), false, `Found disallowed emoji in ${rel}`);
  }
  const desktop = fs.readFileSync(path.join(ROOT, 'src', 'components', 'desktop', 'DesktopPlaylistView.tsx'), 'utf8');
  assert.equal(PICT_EMOJI_REGEX.test(desktop), false, 'Found pictorial emoji in DesktopPlaylistView.tsx');
});

test('parseAddedAtTimestamp & formatAddedAt handle ISO, legacy DD/MM/YYYY, Spanish month names, and Hoy', () => {
  // Legacy Spanish slash format that previously returned NaN/blank when day > 12 or swapped month/day
  const march28 = parseAddedAtTimestamp('28/3/2025');
  assert.ok(march28 !== null);
  assert.equal(new Date(march28).getMonth(), 2); // March (0-indexed)
  assert.equal(new Date(march28).getDate(), 28);
  assert.equal(formatAddedAt('28/3/2025'), '28 mar 2025');

  const aug12 = parseAddedAtTimestamp('12/8/2025');
  assert.ok(aug12 !== null);
  assert.equal(new Date(aug12).getMonth(), 7); // August (not December)
  assert.equal(formatAddedAt('12/8/2025'), '12 ago 2025');

  // Localized Spanish string
  assert.equal(formatAddedAt('26 feb 2025'), '26 feb 2025');

  // ISO timestamp recent & old
  assert.equal(formatAddedAt('2024-06-23T15:00:00.000Z'), '23 jun 2024');
  assert.equal(formatAddedAt(new Date(Date.now() - 10 * 1000).toISOString()), 'ahora');
  assert.equal(formatAddedAt(new Date(Date.now() - 3 * 86400000).toISOString()), 'hace 3 días');

  // Legacy 'Hoy'
  assert.equal(formatAddedAt('Hoy'), 'hoy');
  assert.equal(formatAddedAt('Reciente'), '');
});

test('backfillAddedAtFromRemote restores Spotify dates for custom entries missing dates', () => {
  const custom = [
    { id: 'spotify:track:abc123', added_at: 'Hoy' },
    { id: 'def456', added_at: '2025-01-10T10:00:00Z' },
  ];
  const remote = [
    { id: 'abc123', added_at: '2024-12-28T18:30:00Z' },
    { id: 'def456', added_at: '2025-05-01T10:00:00Z' },
  ];
  const merged = backfillAddedAtFromRemote(custom, remote);
  assert.equal(merged[0].added_at, '2024-12-28T18:30:00Z');
  assert.equal(merged[1].added_at, '2025-01-10T10:00:00Z');
});

test('Extraction & playlist importers preserve real added_at instead of mangling to local slashes or forcing Hoy', () => {
  const apiPlaylist = fs.readFileSync(path.join(ROOT, 'api', 'playlist.js'), 'utf8');
  assert.equal(apiPlaylist.includes(".toLocaleDateString('es-ES')"), false, 'api/playlist.js must keep raw ISO added_at instead of es-ES slash formatting');

  const spotifyApi = fs.readFileSync(path.join(ROOT, 'src', 'services', 'spotifyApi.ts'), 'utf8');
  assert.equal(spotifyApi.includes(".toLocaleDateString('es-ES')"), false, 'spotifyApi.ts must preserve ISO added_at');

  const importer = fs.readFileSync(path.join(ROOT, 'src', 'utils', 'playlistImporter.ts'), 'utf8');
  assert.ok(importer.includes('resolveImportedDate'), 'playlistImporter.ts must keep extracted Spotify added_at dates');
  assert.ok(importer.includes('new Date().toISOString()'), 'playlistImporter.ts must stamp ISO timestamps instead of Hoy');

  const desktop = fs.readFileSync(path.join(ROOT, 'src', 'components', 'desktop', 'DesktopPlaylistView.tsx'), 'utf8');
  assert.ok(desktop.includes('h-[232px] pointer-events-none z-0'), 'DesktopPlaylistView must render seamless 232px lower gradient wash behind Action Bar');
});
