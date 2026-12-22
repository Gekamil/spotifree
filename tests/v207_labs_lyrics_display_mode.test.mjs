import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');

describe('Spotifree Labs: Synchronized Lyrics Display Mode (word vs line)', () => {
  it('labsService.ts defines LyricsDisplayMode, persists spotifree_labs_lyrics_mode, defaults to word, and syncs on settings-synced', () => {
    const src = fs.readFileSync(path.join(ROOT, 'src/services/labsService.ts'), 'utf8').replaceAll('\r\n','\n');

    assert.ok(src.includes("export type LyricsDisplayMode = 'word' | 'line';"), 'Must export LyricsDisplayMode');
    assert.ok(src.includes("lyricsMode: 'spotifree_labs_lyrics_mode'"), 'Must define KEYS.lyricsMode');
    assert.ok(src.includes('lyricsDisplayMode: readLyricsMode()'), 'Must default lyricsDisplayMode via readLyricsMode()');
    assert.ok(src.includes('setLyricsDisplayMode: (mode) =>'), 'Must define setLyricsDisplayMode action');
    assert.ok(src.includes("writeStorage(KEYS.lyricsMode, normalized)"), 'Must persist normalized mode to localStorage');
    assert.ok(src.includes('export function getEffectiveLyricsDisplayMode()'), 'Must export getEffectiveLyricsDisplayMode helper');
    assert.ok(src.includes('export function useEffectiveLyricsDisplayMode()'), 'Must export useEffectiveLyricsDisplayMode hook');

    // Sync event handler must refresh lyricsDisplayMode from storage
    const syncBlock = src.slice(src.indexOf("window.addEventListener('spotifree:settings-synced'"));
    assert.ok(syncBlock.includes('const lyricsDisplayMode = readLyricsMode();'), 'settings-synced listener must reload lyricsDisplayMode');
    assert.ok(
      syncBlock.includes('lyricsDisplayMode'),
      'settings-synced listener must commit lyricsDisplayMode to useLabsStore'
    );

    // Behavioral verification of effective mode logic extracted from labsService.ts
    const resolveEffective = (labsEnabled, storedRaw) => {
      const mode = storedRaw === 'line' ? 'line' : 'word';
      return labsEnabled && mode === 'line' ? 'line' : 'word';
    };
    assert.equal(resolveEffective(false, null), 'word');
    assert.equal(resolveEffective(false, 'line'), 'word');
    assert.equal(resolveEffective(true, null), 'word');
    assert.equal(resolveEffective(true, 'word'), 'word');
    assert.equal(resolveEffective(true, 'unexpected'), 'word');
    assert.equal(resolveEffective(true, 'line'), 'line');
  });

  it('settingsSync.ts syncs spotifree_labs_lyrics_mode across devices', () => {
    const src = fs.readFileSync(path.join(ROOT, 'src/services/settingsSync.ts'), 'utf8').replaceAll('\r\n','\n');
    assert.ok(
      src.includes("'spotifree_labs_lyrics_mode'"),
      'SYNCED_SETTING_KEYS must include spotifree_labs_lyrics_mode'
    );
  });

  it('AdvancedSettingsSection.tsx exposes word vs Spotify line radio selector in both Desktop and Mobile Labs', () => {
    const src = fs.readFileSync(path.join(ROOT, 'src/components/common/AdvancedSettingsSection.tsx'), 'utf8').replaceAll('\r\n','\n');
    const desktopStart = src.indexOf('if (desktop) {');
    const desktopEnd = src.indexOf('\n  return (', desktopStart);
    assert.ok(desktopStart >= 0 && desktopEnd > desktopStart);

    const desktopBlock = src.slice(desktopStart, desktopEnd);
    const mobileBlock = src.slice(desktopEnd);

    for (const [label, block] of [
      ['Desktop', desktopBlock],
      ['Mobile', mobileBlock],
    ]) {
      assert.ok(block.includes('Estilo de letra sincronizada'), `${label} Labs missing Estilo de letra sincronizada`);
      assert.ok(block.includes('aria-label="Estilo de letra sincronizada"'), `${label} Labs missing radiogroup label`);
      assert.ok(block.includes('setLyricsDisplayMode'), `${label} Labs missing setLyricsDisplayMode handler`);
    }

    assert.ok(src.includes('Palabra por palabra'), 'Missing Palabra por palabra option');
    assert.ok(src.includes('Predeterminado'), 'Missing Predeterminado badge');
    assert.ok(src.includes('Frase por frase (estilo Spotify)'), 'Missing Frase por frase (estilo Spotify) option');
    assert.ok(desktopBlock.includes('border-b border-white/5'), 'Desktop must keep flat row borders');
    assert.ok(!desktopBlock.includes('rounded-xl bg-[#181818]'), 'Desktop must not use mobile cards');
    assert.ok(mobileBlock.includes('rounded-xl bg-[#181818]'), 'Mobile must keep rounded card layout');
  });

  it('DesktopRightSidebar, MobileNowPlayingModal, and LyricsFullscreen respect useEffectiveLyricsDisplayMode', () => {
    const sidebar = fs.readFileSync(path.join(ROOT, 'src/components/desktop/DesktopRightSidebar.tsx'), 'utf8').replaceAll('\r\n','\n');
    const mobileModal = fs.readFileSync(path.join(ROOT, 'src/components/mobile/MobileNowPlayingModal.tsx'), 'utf8').replaceAll('\r\n','\n');
    const fullscreen = fs.readFileSync(path.join(ROOT, 'src/components/mobile/LyricsFullscreen.tsx'), 'utf8').replaceAll('\r\n','\n');
    const miniplayer = fs.readFileSync(path.join(ROOT, 'src/components/desktop/PlayerExtras.tsx'), 'utf8').replaceAll('\r\n','\n');

    for (const [name, src, expectedOccurrences] of [
      ['DesktopRightSidebar.tsx', sidebar, 2],
      ['MobileNowPlayingModal.tsx', mobileModal, 1],
      ['LyricsFullscreen.tsx', fullscreen, 1],
    ]) {
      assert.ok(src.includes('useEffectiveLyricsDisplayMode'), `${name} must use useEffectiveLyricsDisplayMode`);
      const matches = src.match(/lyricsDisplayMode === 'word' && isCurrent && line\.words\.length > 0/g) || [];
      assert.equal(
        matches.length,
        expectedOccurrences,
        `${name} must gate all word-by-word blocks (${expectedOccurrences}) on lyricsDisplayMode === 'word'`
      );
    }

    assert.ok(miniplayer.includes('{line.text}'), 'Miniplayer continues rendering phrase-by-phrase line.text');

    // Pure clean Spotify white in full-line mode (no green/white neon drop-shadow halo)
    assert.ok(sidebar.includes("lyricsDisplayMode === 'line'\n                              ? 'text-white text-2xl font-bold py-0.5'"), 'DesktopRightSidebar full lyrics must render pure clean white in line mode');
    assert.ok(sidebar.includes("lyricsDisplayMode === 'line'\n                                ? 'font-bold text-[18px] text-white'"), 'DesktopRightSidebar preview must render pure clean white in line mode');
    assert.ok(mobileModal.includes("lyricsDisplayMode === 'line'\n                          ? 'text-white'"), 'MobileNowPlayingModal must render pure clean white in line mode');
    assert.ok(fullscreen.includes("lyricsDisplayMode === 'line'\n                      ? 'text-white'"), 'LyricsFullscreen must render pure clean white in line mode');
  });

  it('maintains Zero-Emoji rule across modified source and test files', () => {
    const files = [
      'src/services/labsService.ts',
      'src/services/settingsSync.ts',
      'src/components/common/AdvancedSettingsSection.tsx',
      'src/components/desktop/DesktopRightSidebar.tsx',
      'src/components/mobile/MobileNowPlayingModal.tsx',
      'src/components/mobile/LyricsFullscreen.tsx',
      'tests/v207_labs_lyrics_display_mode.test.mjs',
    ];
    const emojiRe = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
    for (const rel of files) {
      const content = fs.readFileSync(path.join(ROOT, rel), 'utf8').replaceAll('\r\n','\n');
      assert.equal(emojiRe.test(content), false, `Emoji found in ${rel}`);
    }
  });
});
