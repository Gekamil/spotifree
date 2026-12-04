import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const FULL_EMOJI_REGEX = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
const PICT_EMOJI_REGEX = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}]/u;

test('Zero-Emoji Rule enforced across samplePreview, MobileSpotlightCard, PlayerExtras, MobileLayout, and v203 test', () => {
  for (const rel of [
    'src/utils/samplePreview.ts',
    'src/components/mobile/MobileSpotlightCard.tsx',
    'src/components/desktop/DesktopSpotlightCard.tsx',
    'src/components/desktop/PlayerExtras.tsx',
    'tests/v203_mobile_spotlight_and_miniplayer.test.mjs',
  ]) {
    const content = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.equal(FULL_EMOJI_REGEX.test(content), false, `Found disallowed emoji in ${rel}`);
  }
  const mobileLayout = fs.readFileSync(path.join(ROOT, 'src', 'components', 'mobile', 'MobileLayout.tsx'), 'utf8');
  assert.equal(PICT_EMOJI_REGEX.test(mobileLayout), false, 'Found disallowed pictorial emoji in MobileLayout.tsx');
});

test('MobileSpotlightCard renders horizontal cover-tinted Spotify card with sample preview, + save, and white Play', () => {
  const mobCard = fs.readFileSync(path.join(ROOT, 'src', 'components', 'mobile', 'MobileSpotlightCard.tsx'), 'utf8');
  assert.ok(mobCard.includes('Escuchar muestra de la lista'), 'Must use official Spotify Mobile sample pill copy');
  assert.ok(mobCard.includes('Silenciar muestra'), 'Must allow stopping active sample preview cleanly');
  assert.ok(mobCard.includes('extractDominantColorFromImage'), 'Must tint mobile spotlight card using cover dominant color');
  assert.ok(mobCard.includes('onMoreOptions'), 'Must expose 3-dots options button');
  assert.ok(mobCard.includes('spotifree_saved_library_playlists'), 'Must toggle library save with + / check button');
  assert.ok(mobCard.includes('bg-white text-black'), 'Must render white circular Play button');

  const mobileLayout = fs.readFileSync(path.join(ROOT, 'src', 'components', 'mobile', 'MobileLayout.tsx'), 'utf8');
  assert.ok(mobileLayout.includes('<MobileSpotlightCard'), 'MobileLayout must render MobileSpotlightCard at bottom of Home');
  assert.ok(mobileLayout.includes('mobileSpotlightItems'), 'MobileLayout must derive bottom Especialmente para ti picks without duplicates');
});

test('MiniPlayerWindow in PlayerExtras uses dynamic ambient color, Canvas video option, responsive smooth scrolling lyrics, hover 3-dots menu, full-bleed cover option, and Shuffle/Repeat', () => {
  const extras = fs.readFileSync(path.join(ROOT, 'src', 'components', 'desktop', 'PlayerExtras.tsx'), 'utf8');

  assert.ok(extras.includes('extractDominantColorFromImage') && extras.includes('ambientHex'), 'MiniPlayer must use extracted dominant cover color for its background');
  assert.ok(extras.includes('fetchTrackCanvas') && extras.includes('spotifree_pip_bg_mode'), 'MiniPlayer must allow switching between dynamic color and Canvas video background');
  assert.ok(extras.includes('ResizeObserver') && extras.includes('activeLyricPx'), 'MiniPlayer lyrics and cover size must scale dynamically with miniplayer dimensions');
  assert.ok(extras.includes('sf-pip-lyrics-scroll') && extras.includes("behavior: 'smooth'"), 'Lyrics in MiniPlayer must scroll smoothly downward as playback progresses');
  assert.ok(extras.includes('requestAnimationFrame') && extras.includes('smoothMs'), 'MiniPlayer progress bar must update continuously at 60fps');
  assert.equal(extras.includes('animate-pulse'), false, 'Lyrics in MiniPlayer must not pulse awkwardly in neon green');
  assert.equal(extras.includes('text-[#1ed760] truncate'), false, 'Must replace old green lyric pill with clean crisp white lyrics');
  assert.ok(extras.includes('font-black text-white'), 'Active lyric line must render in crisp white');
  assert.ok(extras.includes('sf-pip-root:hover .sf-pip-menu-btn') && extras.includes('Opciones del minirreproductor'), 'Controls for lyrics/side/background must sit inside a hover-only 3-dots menu');
  assert.ok(extras.includes('spotifree_pip_lyrics_mode') && extras.includes('toggleLyricsMode'), 'MiniPlayer must expose persisted Modo Letra / full-bleed cover toggle');
  assert.ok(extras.includes('spotifree_pip_art_side') && extras.includes("flex-row-reverse") && extras.includes("flex-row"), 'MiniPlayer must switch between Cover Left / Lyrics Right and Lyrics Left / Cover Right');
  assert.ok(extras.includes('toggleShuffle') && extras.includes('toggleRepeat'), 'MiniPlayer must include Shuffle and Repeat controls');
});
