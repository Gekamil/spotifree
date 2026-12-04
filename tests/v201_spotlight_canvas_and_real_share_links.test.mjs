import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { registerHooks } from 'node:module';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === '@capacitor/core') {
      return {
        url: 'data:text/javascript,export const Capacitor = { isNativePlatform: () => false };',
        shortCircuit: true,
      };
    }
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

const { buildPlaylistShareUrl, buildTrackShareUrl, buildArtistShareUrl } = await import('../src/utils/shareLinks.ts');

const ROOT = process.cwd();
const FULL_EMOJI_REGEX = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;

test('Zero-Emoji Rule enforced across Spotlight, shareLinks, RightSidebar, ContextMenu, and deepLinkHandler', () => {
  for (const rel of [
    'src/utils/shareLinks.ts',
    'src/components/desktop/DesktopSpotlightCard.tsx',
    'src/components/desktop/DesktopHomeView.tsx',
    'src/components/desktop/DesktopRightSidebar.tsx',
    'src/components/desktop/ContextMenu.tsx',
    'src/utils/deepLinkHandler.ts',
    'src/services/sharedPlaylists.ts',
    'tests/v201_spotlight_canvas_and_real_share_links.test.mjs',
  ]) {
    const content = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.equal(FULL_EMOJI_REGEX.test(content), false, `Found disallowed emoji in ${rel}`);
  }
});

test('shareLinks generates functional Spotifree URLs with public domain instead of external Spotify links', () => {
  const plUrl = buildPlaylistShareUrl('spotify:playlist:37i9dQZF1DXcBWIGoYBM5M?si=abc');
  assert.equal(plUrl, 'https://spotifreeweb.vercel.app/?playlist=37i9dQZF1DXcBWIGoYBM5M');

  const plSnapUrl = buildPlaylistShareUrl('custom_123', 'SP98765');
  assert.equal(plSnapUrl, 'https://spotifreeweb.vercel.app/?playlist=custom_123&share=SP98765');

  const trUrl = buildTrackShareUrl('spotify:track:4cOdK2wGLETKBW3PvgPWqT', 'spotify:playlist:37i9dQZF1DXcBWIGoYBM5M');
  assert.equal(trUrl, 'https://spotifreeweb.vercel.app/?track=4cOdK2wGLETKBW3PvgPWqT&playlist=37i9dQZF1DXcBWIGoYBM5M');
  assert.equal(trUrl.includes('open.spotify.com'), false, 'Share link must point to Spotifree app rather than open.spotify.com');

  const artUrl = buildArtistShareUrl('art-malcolm-todd');
  assert.equal(artUrl, 'https://spotifreeweb.vercel.app/?artist=art-malcolm-todd');
});

test('DesktopSpotlightCard renders tall Canvas-on-hover card with multi-source Muestra, options, library +, and white Play', () => {
  const spotlightSrc = fs.readFileSync(path.join(ROOT, 'src', 'components', 'desktop', 'DesktopSpotlightCard.tsx'), 'utf8');
  const samplePreviewSrc = fs.readFileSync(path.join(ROOT, 'src', 'utils', 'samplePreview.ts'), 'utf8');
  assert.ok(spotlightSrc.includes('h-[460px] lg:h-[510px]'), 'Spotlight card must be large vertical portrait format');
  assert.ok(spotlightSrc.includes('vid.play()') && spotlightSrc.includes('vid.pause()'), 'Canvas video must stay paused at rest and play on hover');
  assert.ok(
    spotlightSrc.includes('Muestra') &&
      samplePreviewSrc.includes('/api/metadata?action=preview') &&
      samplePreviewSrc.includes('/api/audio?action=chunk'),
    'Must support multi-source 30s Muestra sample preview playback'
  );
  assert.equal(samplePreviewSrc.includes("crossOrigin = 'anonymous'"), false, 'Must not block external third-party preview audio with CORS');
  assert.equal(spotlightSrc.includes('bg-[#1ed760] text-black border-[#1ed760]'), false, 'Active Muestra pill must keep native Spotify dark styling without synthetic green glow');
  assert.equal(spotlightSrc.includes('scale-[1.06]'), false, 'Static covers without Canvas must not apply synthetic CSS zoom');
  assert.ok(spotlightSrc.includes('openContextMenu('), 'Must open playlist context menu via 3 dots');
  assert.ok(spotlightSrc.includes('spotifree_saved_library_playlists'), 'Must toggle playlist library save via + button');
  assert.ok(spotlightSrc.includes('bg-white hover:bg-[#f0f0f0] text-black'), 'Must render white circular Play button');

  const metadataApi = fs.readFileSync(path.join(ROOT, 'api', 'metadata.js'), 'utf8');
  assert.ok(metadataApi.includes('handleTrackPreview') && metadataApi.includes('itunes.apple.com/search'), 'api/metadata must serve fast multi-source Deezer + iTunes 30s previews');

  const homeSrc = fs.readFileSync(path.join(ROOT, 'src', 'components', 'desktop', 'DesktopHomeView.tsx'), 'utf8');
  assert.ok(homeSrc.includes('DesktopSpotlightCard'), 'DesktopHomeView must render DesktopSpotlightCard');
  assert.ok(homeSrc.includes('ensureBottomSpotlight'), 'DesktopHomeView must ensure bottom spotlight cards appear cleanly');
});

test('RightSidebar, ContextMenu, and deepLinkHandler wire functional Spotifree playlist & track sharing', () => {
  const rightSidebar = fs.readFileSync(path.join(ROOT, 'src', 'components', 'desktop', 'DesktopRightSidebar.tsx'), 'utf8');
  assert.equal(rightSidebar.includes('open.spotify.com/track/'), false, 'RightSidebar share must never copy external Spotify URL');
  assert.ok(rightSidebar.includes('buildTrackShareUrl('), 'RightSidebar share must copy functional Spotifree track URL');
  assert.ok(rightSidebar.includes('Compartir enlace de la playlist'), 'RightSidebar header must allow sharing active playlist');

  const ctx = fs.readFileSync(path.join(ROOT, 'src', 'components', 'desktop', 'ContextMenu.tsx'), 'utf8');
  assert.equal(ctx.includes('Denunciar'), false, 'ContextMenu must omit Denunciar option');
  assert.equal(ctx.includes('open.spotify.com/track/'), false, 'ContextMenu copyTrackLink must point to Spotifree app');
  assert.ok(ctx.includes('Compartir') && ctx.includes('Copiar enlace de la playlist'), 'ContextMenu must support Compartir playlist submenu');

  const deepLink = fs.readFileSync(path.join(ROOT, 'src', 'utils', 'deepLinkHandler.ts'), 'utf8');
  assert.ok(deepLink.includes('openResolvedPlaylistInUI'), 'deepLinkHandler must open shared playlist directly inside the app when authenticated');
  assert.ok(deepLink.includes('preferredTrackId'), 'deepLinkHandler must preserve track context inside shared playlist URL');
});
