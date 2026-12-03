import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();

function readSrc(rel) {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

const MODIFIED_FILES = [
  'index.html',
  'src/index.css',
  'src/components/mobile/MobileLayout.tsx',
  'src/components/mobile/MobilePlaylistView.tsx',
  'src/components/mobile/MobileNowPlayingModal.tsx',
  'src/components/mobile/MobileProfileView.tsx',
  'src/components/mobile/MobileSettingsView.tsx',
  'src/components/mobile/MobileRecentsView.tsx',
  'src/components/mobile/MobileStatsView.tsx',
  'src/components/common/LocalFilesView.tsx',
  'src/components/dj/AIDJView.tsx',
  'src/components/mobile/LyricsFullscreen.tsx',
];

test('Strict Zero-Emoji Rule across iOS edge-to-edge layout files and 1.8 changelog highlights', () => {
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

test('iOS PWA status bar uses edge-to-edge black-translucent mode, top blackout cap, and unified #121212 surface', () => {
  const html = readSrc('index.html');
  assert.ok(
    html.includes('content="black-translucent"') && html.includes('viewport-fit=cover'),
    'index.html must use apple-mobile-web-app-status-bar-style="black-translucent" with viewport-fit=cover'
  );
  assert.ok(html.includes('sf-ios-pwa'), 'index.html should tag iOS standalone PWAs cleanly with sf-ios-pwa');
  assert.ok(html.includes('sf-ios-pwa-top-cap'), 'index.html should mount sf-ios-pwa-top-cap');
  assert.ok(html.includes('bg-[#121212]'), 'body class should match #121212 dark surface');

  const css = readSrc('src/index.css');
  assert.ok(css.includes('background-color: #121212;'), 'index.css html/body should match #121212 surface');
  assert.ok(
    css.includes('html.sf-ios-pwa') && css.includes('--ios-pwa-clearance: 10px;') && css.includes('.sf-ios-pwa-top-cap'),
    'index.css must reserve compact top blur clearance and style .sf-ios-pwa-top-cap for iOS PWA standalone mode'
  );
});

test('Mobile views extend background to top edge and pad interactive headers with var(--sat)', () => {
  const layout = readSrc('src/components/mobile/MobileLayout.tsx');
  assert.ok(layout.includes('h-[100dvh]'), 'MobileLayout should use 100dvh for accurate iOS viewport height');
  assert.equal(layout.includes('bg-[#121212]/30 backdrop-blur-sm'), false, 'Home header must not show translucent top seam at rest');
  assert.ok(layout.includes("paddingTop: 'calc(4px + var(--sat))'"), 'MobileLayout home header must pad with --sat');

  const nowPlaying = readSrc('src/components/mobile/MobileNowPlayingModal.tsx');
  assert.equal(
    nowPlaying.includes('bg-black/20 backdrop-blur-sm'),
    false,
    'MobileNowPlayingModal top header must be transparent over cover/gradient without blurry strip'
  );

  for (const rel of [
    'src/components/mobile/MobilePlaylistView.tsx',
    'src/components/mobile/MobileProfileView.tsx',
    'src/components/mobile/MobileSettingsView.tsx',
    'src/components/mobile/MobileRecentsView.tsx',
    'src/components/mobile/MobileStatsView.tsx',
    'src/components/common/LocalFilesView.tsx',
    'src/components/dj/AIDJView.tsx',
    'src/components/mobile/LyricsFullscreen.tsx',
  ]) {
    assert.ok(readSrc(rel).includes('var(--sat)'), `${rel} must apply var(--sat) top safe-area padding`);
  }
});
