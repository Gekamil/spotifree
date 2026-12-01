import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  handleLyricsApi,
  getCommunityLyricOffset,
  setCommunityLyricOffset,
} from '../api/lyrics.js';

const ROOT = process.cwd();

function readSrc(rel) {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

const MODIFIED_FILES = [
  'src/services/audioEngine.ts',
  'src/utils/lyricsService.ts',
  'api/lyrics.js',
  'server.mjs',
  'src/components/mobile/LyricsFullscreen.tsx',
  'src/components/mobile/MobileNowPlayingModal.tsx',
  'src/components/desktop/DesktopRightSidebar.tsx',
];

test('Strict Zero-Emoji Rule across all modified files and 1.8 changelog highlights', () => {
  const emojiRegex = /[\u{1F300}-\u{1FAFF}\u2600-\u27BF]/u;
  for (const rel of MODIFIED_FILES) {
    const content = readSrc(rel);
    const match = content.match(emojiRegex);
    assert.equal(match, null, `Found forbidden emoji in ${rel}: ${match?.[0]}`);
  }
  const changelog = readSrc('src/data/changelog.ts');
  const v18Block = changelog.slice(0, changelog.indexOf("version: '1.7.1'"));
  assert.equal(v18Block.match(emojiRegex), null, 'Found forbidden emoji in 1.8 changelog section');
});

test('audioEngine toggleKaraokeMode preserves playback position without resetting to 0:00', () => {
  const src = readSrc('src/services/audioEngine.ts');

  const toggleStart = src.indexOf('public async toggleKaraokeMode(');
  const toggleEnd = src.indexOf('public async setKaraokeLevel(', toggleStart);
  assert.ok(toggleStart !== -1 && toggleEnd > toggleStart, 'toggleKaraokeMode method must exist');
  const toggleBody = src.slice(toggleStart, toggleEnd);

  assert.ok(toggleBody.includes('await this.prepareKaraokeDeck(track)'), 'Should warm dual karaoke deck');
  assert.ok(toggleBody.includes('await this.setKaraokeLevel(nextLevel, track)'), 'Should cross-fade using setKaraokeLevel');
  const turnOnBranch = toggleBody.slice(toggleBody.indexOf('if (!currentlyActive)'), toggleBody.indexOf('} else {'));
  assert.equal(
    turnOnBranch.includes('seamlessAudioSourceSwap'),
    false,
    'Turning on karaoke must not destructively swap/reload the primary audio source'
  );
  assert.ok(
    toggleBody.includes('const isPrimaryInstrumental = Boolean(inst?.sourceId && this.currentVideoId === inst.sourceId)'),
    'Turning off karaoke should keep primary deck intact unless primary deck itself holds the instrumental'
  );

  // Ensure exiting karaoke in setKaraokeLevel does not reverse-seek the primary track backward
  const levelStart = src.indexOf('public async setKaraokeLevel(');
  const levelEnd = src.indexOf('private verifyPlayingSource(', levelStart);
  assert.ok(levelStart !== -1 && levelEnd > levelStart, 'setKaraokeLevel method must exist');
  const levelBody = src.slice(levelStart, levelEnd);

  assert.equal(
    levelBody.includes('activeYt.seekTo(secTime'),
    false,
    'setKaraokeLevel must not reverse-seek primary YouTube deck when leaving karaoke'
  );
  assert.equal(
    levelBody.includes('this.audio.currentTime = this.secondaryAudio.currentTime'),
    false,
    'setKaraokeLevel must not reverse-seek primary HTML5 deck to secondaryAudio time'
  );

  // Ensure loadAudioSourceAtPosition guards against transient 0:00 HTML5 timeupdate before metadata loads
  const loadStart = src.indexOf('private async loadAudioSourceAtPosition(');
  const loadEnd = src.indexOf('public async toggleKaraokeMode(', loadStart);
  assert.ok(loadStart !== -1 && loadEnd > loadStart, 'loadAudioSourceAtPosition method must exist');
  const loadBody = src.slice(loadStart, loadEnd);
  assert.ok(
    loadBody.includes('if (startSeconds > 0)') && loadBody.includes('this.isSeeking = true'),
    'loadAudioSourceAtPosition must guard progressMs before setting el.src when startSeconds > 0'
  );
});

test('api/lyrics.js & server.mjs support duration scoring and community lyric offsets', async () => {
  const serverSrc = readSrc('server.mjs');
  assert.ok(
    serverSrc.includes("import { handleLyricsApi } from './api/lyrics.js';") &&
      serverSrc.includes('handleLyricsApi('),
    'server.mjs must delegate /api/lyrics to handleLyricsApi'
  );

  const offsetsFile = path.join(ROOT, 'src/data/communityLyricOffsets.json');
  const backup = fs.existsSync(offsetsFile) ? fs.readFileSync(offsetsFile, 'utf8') : '{}';

  try {
    const saved = setCommunityLyricOffset({
      trackId: 'test-umbrella-id-v178',
      title: 'Umbrella',
      artist: 'Rihanna',
      isKaraoke: false,
      offsetMs: 24500,
    });
    assert.equal(saved, 24500);

    const savedKaraoke = setCommunityLyricOffset({
      trackId: 'test-umbrella-id-v178',
      title: 'Umbrella',
      artist: 'Rihanna',
      isKaraoke: true,
      offsetMs: 18000,
    });
    assert.equal(savedKaraoke, 18000);

    assert.equal(
      getCommunityLyricOffset({
        trackId: 'test-umbrella-id-v178',
        title: 'Umbrella',
        artist: 'Rihanna',
        isKaraoke: false,
      }),
      24500
    );
    assert.equal(
      getCommunityLyricOffset({
        trackId: 'test-umbrella-id-v178',
        title: 'Umbrella',
        artist: 'Rihanna',
        isKaraoke: true,
      }),
      18000
    );

    const postRes = await handleLyricsApi({
      method: 'POST',
      body: {
        action: 'set-offset',
        trackId: 'test-umbrella-id-v178-post',
        title: 'Umbrella',
        artist: 'Rihanna',
        isKaraoke: false,
        offsetMs: 999999,
      },
    });
    assert.equal(postRes.status, 200);
    assert.equal(postRes.payload.ok, true);
    assert.equal(postRes.payload.communityOffsetMs, 60000);
  } finally {
    fs.writeFileSync(offsetsFile, backup, 'utf8');
  }
});

test('lyricsService exports per-track & 1-tap sync API while keeping default 850ms compatibility', () => {
  const src = readSrc('src/utils/lyricsService.ts');
  for (const sym of [
    'TRACK_LYRIC_OFFSETS_KEY',
    'COMMUNITY_LYRIC_OFFSETS_KEY',
    'LYRIC_OFFSET_CHANGED_EVENT',
    'getTrackLyricOffsetMs',
    'setTrackLyricOffsetMs',
    'clearTrackLyricOffsetMs',
    'hasCustomTrackLyricOffset',
    'syncLineToPlaybackMs',
    'cacheCommunityLyricOffset',
    'getSynchronizedLyricProgress',
  ]) {
    assert.ok(src.includes(sym), `lyricsService.ts must export ${sym}`);
  }
  assert.ok(src.includes('DEFAULT_LYRIC_SYNC_OFFSET_MS = 850'));
});

test('Manual lyric sync controls exist in LyricsFullscreen and DesktopRightSidebar without breaking preview', () => {
  const fullscreenSrc = readSrc('src/components/mobile/LyricsFullscreen.tsx');
  const desktopSrc = readSrc('src/components/desktop/DesktopRightSidebar.tsx');
  const modalSrc = readSrc('src/components/mobile/MobileNowPlayingModal.tsx');

  for (const label of ['Sincronizar', '-5 s', '-2 s', '-0.5 s', '+0.5 s', '+2 s', '+5 s', 'Auto', 'syncLineToPlaybackMs']) {
    assert.ok(fullscreenSrc.includes(label), `LyricsFullscreen.tsx must include "${label}"`);
    assert.ok(desktopSrc.includes(label), `DesktopRightSidebar.tsx must include "${label}"`);
  }

  assert.ok(fullscreenSrc.includes('Toca el verso que está sonando ahora'));
  assert.ok(desktopSrc.includes('Toca el verso que está sonando ahora'));
  assert.ok(modalSrc.includes('LYRIC_OFFSET_CHANGED_EVENT'));
  assert.ok(desktopSrc.includes('Vista previa de la letra'));
});
