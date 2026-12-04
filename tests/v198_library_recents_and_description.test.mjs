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

const { sanitizePlaylistDescription } = await import('../src/utils/formatters.ts');
const { sortPlaylistsByRecentUsage, cleanRecentPlaylistKey } = await import('../src/utils/recentPlaylists.ts');

const ROOT = process.cwd();
const FULL_EMOJI_REGEX = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;

test('Zero-Emoji Rule enforced across new & updated v198 files', () => {
  for (const rel of [
    'src/utils/recentPlaylists.ts',
    'src/utils/formatters.ts',
    'src/components/desktop/DesktopSidebar.tsx',
    'src/components/desktop/DesktopLayout.tsx',
    'src/components/desktop/DesktopRightSidebar.tsx',
    'api/metadata.js',
    'api/playlist.js',
    'tests/v198_library_recents_and_description.test.mjs',
  ]) {
    const content = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.equal(FULL_EMOJI_REGEX.test(content), false, `Found disallowed emoji in ${rel}`);
  }
});

test('sanitizePlaylistDescription strips redundant static track-count descriptions while preserving real text', () => {
  assert.equal(sanitizePlaylistDescription('4 canciones guardadas'), '');
  assert.equal(sanitizePlaylistDescription('23 canciones'), '');
  assert.equal(sanitizePlaylistDescription('150 saved songs.'), '');
  assert.equal(sanitizePlaylistDescription('Temazos para el coche y carretera'), 'Temazos para el coche y carretera');
});

test('sortPlaylistsByRecentUsage orders unpinned playlists by most recently opened/played descending', () => {
  assert.equal(cleanRecentPlaylistKey('spotify:playlist:abc123?si=9'), 'abc123');
  const playlists = [
    { id: 'pl-1', name: 'Oldest' },
    { id: 'pl-2', name: 'Middle' },
    { id: 'pl-3', name: 'Never opened' },
    { id: 'spotify:playlist:pl-4', name: 'Newest' },
  ];
  const timestamps = {
    'pl-1': 1000,
    'pl-2': 5000,
    'pl-4': 9000,
  };
  const sorted = sortPlaylistsByRecentUsage(playlists, timestamps);
  assert.deepEqual(
    sorted.map((p) => p.id),
    ['spotify:playlist:pl-4', 'pl-2', 'pl-1', 'pl-3']
  );
});

test('Sidebar, Player, RightSidebar, and API wire recent sorting, Songkick 200 UA, and description sanitization', () => {
  const desktopSidebar = fs.readFileSync(path.join(ROOT, 'src', 'components', 'desktop', 'DesktopSidebar.tsx'), 'utf8');
  assert.ok(desktopSidebar.includes('sortPlaylistsByRecentUsage(unpinnedPlaylists)'), 'DesktopSidebar must sort unpinned playlists by recent usage when sortOrder is recientes');

  const mobileLayout = fs.readFileSync(path.join(ROOT, 'src', 'components', 'mobile', 'MobileLayout.tsx'), 'utf8');
  assert.ok(mobileLayout.includes('sortPlaylistsByRecentUsage(unpinnedMobile)'), 'MobileLayout must keep pinned items above recently sorted playlists');

  const metaApi = fs.readFileSync(path.join(ROOT, 'api', 'metadata.js'), 'utf8');
  assert.ok(metaApi.includes("'User-Agent': 'Spotifree/1.9'"), 'Songkick lookup must use Spotifree UA to avoid 406');

  const sidebar = fs.readFileSync(path.join(ROOT, 'src', 'components', 'desktop', 'DesktopRightSidebar.tsx'), 'utf8');
  assert.ok(sidebar.includes('Sin próximos conciertos anunciados'), 'De gira card must render clean fallback state when artist has zero upcoming dates');
});
