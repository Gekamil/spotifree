import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  evaluateSyncedLyricsQuality,
  extractPlainFromLrc,
  handleLyricsApi,
} from '../api/lyrics.js';

const ROOT = process.cwd();

function buildCorruptedConCalmaLrc() {
  const lines = [
    '[00:08.17] Que comience el fuego',
    '[00:09.67] D-D-D-DY',
    '[00:10.65] Intro line',
    '[00:11.08] Come on',
    '[00:11.48] Como te llamas, baby',
  ];
  // 55 full lines squished 300ms apart between 00:54.00 and 01:10.42
  for (let i = 0; i < 55; i++) {
    const totalMs = 54000 + i * 290;
    const min = String(Math.floor(totalMs / 60000)).padStart(2, '0');
    const sec = ((totalMs % 60000) / 1000).toFixed(2).padStart(5, '0');
    lines.push(`[${min}:${sec}] Con calma yo quiero ver como ella lo menea ${i}`);
  }
  lines.push('[01:10.42] ');
  return lines.join('\n');
}

function buildHealthyConCalmaLrc() {
  const lines = [];
  for (let i = 0; i < 64; i++) {
    const totalMs = 3000 + i * 2900;
    const min = String(Math.floor(totalMs / 60000)).padStart(2, '0');
    const sec = ((totalMs % 60000) / 1000).toFixed(2).padStart(5, '0');
    lines.push(`[${min}:${sec}] Con calma verso sano ${i}`);
  }
  return lines.join('\n');
}

test('evaluateSyncedLyricsQuality detects squished/truncated LRCLIB timestamps vs healthy songs', () => {
  const broken = evaluateSyncedLyricsQuality(buildCorruptedConCalmaLrc(), 193, 193);
  assert.equal(broken.isHealthy, false);
  assert.equal(broken.severeCorruption, true);
  assert.ok(broken.tinyRatio >= 0.35);
  assert.ok(broken.coverage < 0.45);
  assert.ok(broken.scoreDelta <= -2000);

  const healthy = evaluateSyncedLyricsQuality(buildHealthyConCalmaLrc(), 193, 193);
  assert.equal(healthy.isHealthy, true);
  assert.equal(healthy.severeCorruption, false);
  assert.ok(healthy.coverage >= 0.9);
  assert.ok(healthy.scoreDelta > 250);
});

test('evaluateSyncedLyricsQuality does not falsely reject fast rap tracks with full coverage', () => {
  const rapLines = [];
  for (let i = 0; i < 120; i++) {
    const totalMs = 5000 + i * 2900;
    const min = String(Math.floor(totalMs / 60000)).padStart(2, '0');
    const sec = ((totalMs % 60000) / 1000).toFixed(2).padStart(5, '0');
    rapLines.push(`[${min}:${sec}] Fast double-time rap bar number ${i} going across the beat`);
  }
  // Inject two genuine short back-to-back ad-libs
  rapLines.splice(10, 0, '[00:34.20] Yeah!', '[00:34.60] Look!');
  const q = evaluateSyncedLyricsQuality(rapLines.join('\n'), 360, 360);
  assert.equal(q.isHealthy, true);
  assert.equal(q.severeCorruption, false);
});

test('handleLyricsApi rejects corrupted /api/get LRC and selects healthy candidate from broad search', async () => {
  const brokenLrc = buildCorruptedConCalmaLrc();
  const healthyLrc = buildHealthyConCalmaLrc();
  const originalFetch = globalThis.fetch;

  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes('/api/get?') && u.includes('duration=193')) {
      return {
        ok: true,
        json: async () => ({
          id: 3679401,
          trackName: 'Con Calma',
          artistName: 'Daddy Yankee',
          duration: 193,
          syncedLyrics: brokenLrc,
          plainLyrics: 'Broken plain',
        }),
      };
    }
    if (u.includes('/api/search?track_name=')) {
      return {
        ok: true,
        json: async () => [
          {
            id: 3679401,
            trackName: 'Con Calma',
            artistName: 'Daddy Yankee',
            duration: 193,
            syncedLyrics: brokenLrc,
          },
          {
            id: 18447882,
            trackName: 'Con calma',
            artistName: 'Daddy Yankee',
            duration: 211,
            syncedLyrics: healthyLrc,
          },
        ],
      };
    }
    if (u.includes('/api/search?q=')) {
      return {
        ok: true,
        json: async () => [
          {
            id: 33984221,
            trackName: 'Con Calma (con Snow)',
            artistName: 'Daddy Yankee',
            duration: 193,
            syncedLyrics: healthyLrc,
          },
        ],
      };
    }
    return { ok: false, json: async () => null };
  };

  try {
    const res = await handleLyricsApi({
      method: 'GET',
      query: { title: 'Con Calma', artist: 'Daddy Yankee', duration: '193' },
    });
    assert.equal(res.status, 200);
    assert.equal(res.payload.id, 33984221);
    assert.equal(res.payload.syncedLyrics, healthyLrc);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('handleLyricsApi demotes unsalvageably corrupt syncedLyrics to plainLyrics', async () => {
  const brokenLrc = buildCorruptedConCalmaLrc();
  const originalFetch = globalThis.fetch;

  globalThis.fetch = async () => ({
    ok: true,
    json: async () => ({
      id: 99999,
      trackName: 'Con Calma',
      artistName: 'Daddy Yankee',
      duration: 193,
      syncedLyrics: brokenLrc,
      plainLyrics: '',
    }),
  });

  try {
    const res = await handleLyricsApi({
      method: 'GET',
      query: { title: 'Con Calma', artist: 'Daddy Yankee', duration: '193' },
    });
    assert.equal(res.status, 200);
    assert.equal(res.payload.syncedLyrics, null);
    assert.equal(res.payload.syncDemotedReason, 'corrupt-timestamps');
    assert.ok(
      typeof res.payload.plainLyrics === 'string' &&
        res.payload.plainLyrics.includes('Como te llamas, baby')
    );
    assert.equal(extractPlainFromLrc('[00:05.00] Hola\n[00:10.00] Adios'), 'Hola\nAdios');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('Client lyricsService upgrades cache key to v3 and validates synced quality on read', () => {
  const clientSrc = fs.readFileSync(path.join(ROOT, 'src/utils/lyricsService.ts'), 'utf8');
  assert.ok(clientSrc.includes("spotifree_lyrics_cache_v3"));
  assert.ok(clientSrc.includes('export function evaluateSyncedLyricsQuality'));
  assert.ok(clientSrc.includes('cachedQuality.severeCorruption'));

  const emojiRegex = /[\u{1F300}-\u{1FAFF}\u2600-\u27BF]/u;
  for (const rel of [
    'api/lyrics.js',
    'src/utils/lyricsService.ts',
    'src/components/mobile/MobileNowPlayingModal.tsx',
    'src/components/desktop/DesktopRightSidebar.tsx',
    'tests/v181_lyric_quality_and_drift_protection.test.mjs',
  ]) {
    const txt = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.equal(txt.match(emojiRegex), null, `Unexpected emoji in ${rel}`);
  }
});
