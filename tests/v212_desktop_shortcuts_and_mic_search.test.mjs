import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { register } from 'node:module';
import puppeteer from 'puppeteer-core';
import searchHandler from '../api/search.js';

register('./ts_loader.mjs', import.meta.url);

if (typeof globalThis.localStorage === 'undefined') {
  const mem = new Map();
  globalThis.localStorage = {
    getItem: (k) => (mem.has(k) ? mem.get(k) : null),
    setItem: (k, v) => mem.set(k, String(v)),
    removeItem: (k) => mem.delete(k),
    clear: () => mem.clear(),
  };
}

const ROOT = process.cwd();

function synthesizeHummedMelody(baseMidi, intervals, noteDurationsMs, sourceSampleRate = 48000) {
  const notes = [baseMidi];
  for (const step of intervals) {
    notes.push(notes[notes.length - 1] + step);
  }

  const chunks = [];
  let phase = 0;
  for (let i = 0; i < notes.length; i++) {
    const durMs = noteDurationsMs[i % noteDurationsMs.length] ?? 320;
    const len = Math.floor((sourceSampleRate * durMs) / 1000);
    const freq = 440 * Math.pow(2, (notes[i] - 69) / 12);
    const buf = new Float32Array(len);
    for (let s = 0; s < len; s++) {
      const t = s / sourceSampleRate;
      const env =
        Math.min(1, s / (sourceSampleRate * 0.02)) *
        Math.min(1, (len - 1 - s) / (sourceSampleRate * 0.025));
      const vibrato = 1 + 0.004 * Math.sin(2 * Math.PI * 5 * t);
      phase += (2 * Math.PI * freq * vibrato) / sourceSampleRate;
      buf[s] =
        env *
        (0.65 * Math.sin(phase) + 0.25 * Math.sin(2 * phase) + 0.1 * Math.sin(3 * phase));
    }
    chunks.push(buf);

    // Small breath gap between notes
    const gap = new Float32Array(Math.floor(sourceSampleRate * 0.04));
    chunks.push(gap);
  }

  const totalLen = chunks.reduce((acc, c) => acc + c.length, 0);
  const out = new Float32Array(totalLen);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.length;
  }
  return out;
}

function createMockRes() {
  return {
    statusCode: 200,
    headers: {},
    body: null,
    setHeader(k, v) {
      this.headers[k] = v;
    },
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(obj) {
      this.body = obj;
      return this;
    },
    end() {
      return this;
    },
  };
}

function findChromeOrEdge() {
  const candidates = [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  ];
  return candidates.find((p) => fs.existsSync(p)) || null;
}

async function run() {
  console.log('--- v212 Tests: Desktop Keyboard Shortcuts + Real Search Mic ---');

  // 1. Desktop keyboard shortcuts parser + UI wiring checks
  const shortcutsMod = await import('../src/utils/desktopShortcuts.ts');
  const { parseShortcutKeyAction } = shortcutsMod;

  assert.equal(parseShortcutKeyAction({ key: 'q', code: 'KeyQ', altKey: false, ctrlKey: false, metaKey: false, shiftKey: false }), 'queue');
  assert.equal(parseShortcutKeyAction({ key: 'L', code: 'KeyL', altKey: false, ctrlKey: false, metaKey: false, shiftKey: true }), 'like-or-library');
  assert.equal(parseShortcutKeyAction({ key: 's', code: 'KeyS', altKey: false, ctrlKey: false, metaKey: false, shiftKey: false }), 'share');
  assert.equal(parseShortcutKeyAction({ key: 'r', code: 'KeyR', altKey: false, ctrlKey: false, metaKey: false, shiftKey: false }), 'radio');
  assert.equal(parseShortcutKeyAction({ key: 'a', code: 'KeyA', altKey: false, ctrlKey: false, metaKey: false, shiftKey: false }), 'go-album');
  assert.equal(parseShortcutKeyAction({ key: 'æ', code: 'KeyA', altKey: true, ctrlKey: false, metaKey: false, shiftKey: false }), 'go-artist');
  assert.equal(parseShortcutKeyAction({ key: 'p', code: 'KeyP', altKey: false, ctrlKey: false, metaKey: false, shiftKey: false }), 'add-playlist');
  assert.equal(parseShortcutKeyAction({ key: 'k', code: 'KeyK', altKey: false, ctrlKey: true, metaKey: false, shiftKey: false }), 'focus-search');
  assert.equal(parseShortcutKeyAction({ key: '/', code: 'Slash', altKey: false, ctrlKey: false, metaKey: false, shiftKey: false }), 'focus-search');
  assert.equal(parseShortcutKeyAction({ key: 'r', code: 'KeyR', altKey: false, ctrlKey: true, metaKey: false, shiftKey: false }), null, 'Ctrl+R must not be intercepted');

  const ctxMenuSrc = fs.readFileSync(path.join(ROOT, 'src/components/desktop/ContextMenu.tsx'), 'utf8');
  const desktopLayoutSrc = fs.readFileSync(path.join(ROOT, 'src/components/desktop/DesktopLayout.tsx'), 'utf8');
  const topNavSrc = fs.readFileSync(path.join(ROOT, 'src/components/desktop/DesktopTopNav.tsx'), 'utf8');
  const playlistViewSrc = fs.readFileSync(path.join(ROOT, 'src/components/desktop/DesktopPlaylistView.tsx'), 'utf8');
  const mobileSearchSrc = fs.readFileSync(path.join(ROOT, 'src/components/mobile/MobileSearchView.tsx'), 'utf8');

  assert.ok(ctxMenuSrc.includes("case 'add-playlist':") && ctxMenuSrc.includes("case 'go-artist':"), 'ContextMenu handles shortcut hints');
  assert.ok(desktopLayoutSrc.includes('onGlobalDesktopKeyDown') && desktopLayoutSrc.includes("focus-search"), 'DesktopLayout wires global shortcuts');
  assert.ok(playlistViewSrc.includes('setHoveredShortcutTrack'), 'DesktopPlaylistView tracks hovered row for shortcuts');
  assert.ok(topNavSrc.includes('data-desktop-search-input="true"') && topNavSrc.includes('data-testid="desktop-mic-search-btn"'), 'DesktopTopNav wires search input + mic button');
  assert.ok(mobileSearchSrc.includes('data-testid="mobile-mic-search-btn"'), 'MobileSearchView wires mic button');
  console.log('[PASS] 1. Desktop keyboard shortcuts parser & UI wiring');

  // 2. Query-by-Humming YIN Pitch Detector + DTW Contour Matching
  const humMod = await import('../src/utils/hummingMatcher.ts');
  const catMod = await import('../src/data/humMelodiesCatalog.ts');
  const {
    detectPitchYin,
    downsampleFloat32To16kHzInt16,
    extractSemitoneIntervalsFromInt16,
    matchHumIntervals,
    encodeInt16ToBase64,
  } = humMod;
  const { HUM_MELODIES_CATALOG } = catMod;

  // Verify YIN on pure harmonic signal at 329.63 Hz (E4) & 440 Hz (A4)
  for (const targetFreq of [220, 329.63, 440, 587.33]) {
    const win = new Float32Array(1024);
    for (let i = 0; i < win.length; i++) {
      const th = (2 * Math.PI * targetFreq * i) / 16000;
      win[i] = 0.7 * Math.sin(th) + 0.2 * Math.sin(2 * th);
    }
    const est = detectPitchYin(win, 16000);
    assert.ok(est, `YIN should detect ${targetFreq} Hz`);
    assert.ok(Math.abs(est.freqHz - targetFreq) / targetFreq < 0.012, `YIN error too large for ${targetFreq}: got ${est.freqHz}`);
  }

  // Test Seven Nation Army in E3, then transposed +5 semitones and 1.35x slower
  const sevenNation = HUM_MELODIES_CATALOG.find((m) => m.id === 'hum-seven-nation-army');
  assert.ok(sevenNation, 'Catalog has Seven Nation Army');

  const raw48k = synthesizeHummedMelody(52, sevenNation.intervals, [380, 260, 260, 280, 520], 48000);
  const pcm16k = downsampleFloat32To16kHzInt16(raw48k, 48000);
  const extracted = extractSemitoneIntervalsFromInt16(pcm16k, 16000);
  const matches = matchHumIntervals(extracted, HUM_MELODIES_CATALOG, 3);
  assert.ok(matches.length > 0 && matches[0].entry.id === 'hum-seven-nation-army', `Expected Seven Nation Army match, got ${matches[0]?.entry?.title} (${matches[0]?.score})`);

  const rawTransposed = synthesizeHummedMelody(57, sevenNation.intervals, [520, 350, 350, 390, 680], 48000);
  const pcmTransposed = downsampleFloat32To16kHzInt16(rawTransposed, 48000);
  const extractedTransposed = extractSemitoneIntervalsFromInt16(pcmTransposed, 16000);
  const matchesTransposed = matchHumIntervals(extractedTransposed, HUM_MELODIES_CATALOG, 3);
  assert.ok(
    matchesTransposed.length > 0 && matchesTransposed[0].entry.id === 'hum-seven-nation-army',
    `Expected transposed+tempo-shifted Seven Nation Army match, got ${matchesTransposed[0]?.entry?.title}`
  );

  // Test Quevedo BZRP 52 melody
  const bzrp = HUM_MELODIES_CATALOG.find((m) => m.id === 'hum-quevedo-bzrp-52');
  const rawBzrp = synthesizeHummedMelody(62, bzrp.intervals, [280], 48000);
  const bzrpMatches = matchHumIntervals(
    extractSemitoneIntervalsFromInt16(downsampleFloat32To16kHzInt16(rawBzrp, 48000), 16000),
    HUM_MELODIES_CATALOG,
    3
  );
  assert.ok(bzrpMatches.length > 0 && bzrpMatches[0].entry.id === 'hum-quevedo-bzrp-52', `Expected BZRP 52 match, got ${bzrpMatches[0]?.entry?.title}`);
  console.log('[PASS] 2. YIN Pitch Detector + Key/Tempo-Invariant DTW Humming Recognition');

  // 3. Live Lyric Recognition via POST /api/search?action=recognize & GET /api/search?q=...
  const recRes = createMockRes();
  await searchHandler(
    {
      method: 'POST',
      url: '/api/search?action=recognize',
      headers: { host: 'localhost:3000' },
      body: {
        transcript: 'quedate que las noches sin ti duelen',
        humCandidates: [],
      },
    },
    recRes
  );
  assert.equal(recRes.statusCode, 200);
  assert.equal(recRes.body?.ok, true, 'Lyric recognition POST should succeed');
  assert.ok(recRes.body?.tracks?.length > 0, 'Should return matched tracks for lyric fragment');
  const joinedNames = recRes.body.tracks.map((t) => `${t.name} ${t.artists?.[0]?.name || ''}`).join(' | ');
  assert.ok(/quevedo|bzrp|bizarrap/i.test(joinedNames), `Expected Quevedo/BZRP match for Quedate lyrics, got: ${joinedNames}`);

  const getLyricRes = createMockRes();
  await searchHandler(
    {
      method: 'GET',
      url: '/api/search?q=' + encodeURIComponent('quedate que las noches sin ti duelen') + '&limit=10',
      headers: { host: 'localhost:3000' },
    },
    getLyricRes
  );
  assert.equal(getLyricRes.statusCode, 200);
  assert.ok(
    (getLyricRes.body?.tracks?.items || []).some((t) => t.isLyricsMatch && /quevedo|bzrp|bizarrap/i.test(`${t.name} ${t.artists?.[0]?.name || ''}`)),
    'GET text search for lyric fragment should mark Quevedo/BZRP with isLyricsMatch'
  );
  console.log('[PASS] 3. Live Genius + LRCLIB lyric fragment recognition (POST recognize + GET search)');

  // 4. Live Real Audio (Deezer/iTunes 30s MP3/AAC preview -> Chromium WebAudio decode -> 16kHz PCM -> Shazam API)
  const exePath = findChromeOrEdge();
  assert.ok(exePath, 'Chrome or Edge required for real WebAudio decoding test');

  let previewUrl = '';
  try {
    const dzResp = await fetch('https://api.deezer.com/search?q=artist%3A%22The%20Weeknd%22%20track%3A%22Blinding%20Lights%22&limit=5');
    const dzData = await dzResp.json();
    previewUrl = (dzData?.data || []).find((x) => typeof x?.preview === 'string' && x.preview.startsWith('http'))?.preview || '';
  } catch {}
  if (!previewUrl) {
    try {
      const itunesResp = await fetch('https://itunes.apple.com/search?term=The+Weeknd+Blinding+Lights&media=music&entity=song&limit=5');
      const itunesData = await itunesResp.json();
      previewUrl = (itunesData?.results || []).find((x) => typeof x?.previewUrl === 'string' && x.previewUrl.startsWith('http'))?.previewUrl || '';
    } catch {}
  }
  assert.ok(previewUrl, 'Expected real audio preview URL from Deezer or iTunes for Blinding Lights');

  const audioResp = await fetch(previewUrl);
  const audioBuf = Buffer.from(await audioResp.arrayBuffer());
  assert.ok(audioBuf.byteLength > 50000, 'Downloaded real audio sample');
  const audioB64 = audioBuf.toString('base64');

  const browser = await puppeteer.launch({
    executablePath: exePath,
    headless: 'new',
    args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required'],
  });
  let pcm16kRealB64 = '';
  try {
    const page = await browser.newPage();
    await page.setContent('<html><body></body></html>');
    const pcmArray = await page.evaluate(async (b64) => {
      const bin = atob(b64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const ctx = new AudioContext();
      const decoded = await ctx.decodeAudioData(bytes.buffer);
      const offline = new OfflineAudioContext(1, Math.min(decoded.duration, 10) * 16000, 16000);
      const src = offline.createBufferSource();
      src.buffer = decoded;
      src.connect(offline.destination);
      src.start(0, 4); // Start 4 seconds in for strong chorus/beat fingerprint
      const rendered = await offline.startRendering();
      const ch = rendered.getChannelData(0);
      const out = new Int16Array(ch.length);
      for (let i = 0; i < ch.length; i++) {
        const clamped = Math.max(-1, Math.min(1, ch[i]));
        out[i] = clamped < 0 ? Math.round(clamped * 32768) : Math.round(clamped * 32767);
      }
      await ctx.close();
      return Array.from(out);
    }, audioB64);

    pcm16kRealB64 = encodeInt16ToBase64(Int16Array.from(pcmArray));
  } finally {
    await browser.close();
  }

  const shazamRes = createMockRes();
  await searchHandler(
    {
      method: 'POST',
      url: '/api/search?action=recognize',
      headers: { host: 'localhost:3000' },
      body: {
        pcm16kBase64: pcm16kRealB64,
        transcript: '',
        humCandidates: [],
      },
    },
    shazamRes
  );
  assert.equal(shazamRes.statusCode, 200);
  assert.equal(shazamRes.body?.ok, true, `Shazam recognition failed: ${JSON.stringify(shazamRes.body)}`);
  assert.equal(shazamRes.body?.method, 'shazam', `Expected shazam method, got ${shazamRes.body?.method}`);
  assert.ok(
    /blinding lights/i.test(shazamRes.body?.shazamMatch?.title || '') &&
      /the weeknd/i.test(shazamRes.body?.shazamMatch?.artist || ''),
    `Expected Blinding Lights - The Weeknd from Shazam, got ${JSON.stringify(shazamRes.body?.shazamMatch)}`
  );
  console.log('[PASS] 4. Live Shazam audio fingerprint recognition on real music:', shazamRes.body.shazamMatch.title, '-', shazamRes.body.shazamMatch.artist);

  // 5. Zero-Emoji Policy on new & modified v2.12 source files (allowing standard music glyph \u266a if pre-existing)
  const filesToCheck = [
    'src/components/common/MicListeningSurface.tsx',
    'src/utils/desktopShortcuts.ts',
    'src/utils/hummingMatcher.ts',
    'src/data/humMelodiesCatalog.ts',
    'src/services/micSearchService.ts',
    'api/_lib/recognizeHelpers.js',
    'api/search.js',
    'src/components/desktop/DesktopTopNav.tsx',
    'src/components/desktop/DesktopSearchView.tsx',
    'src/components/mobile/MobileSearchView.tsx',
  ];
  const emojiRegex = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{2669}\u{266B}-\u{27BF}]/u;
  for (const rel of filesToCheck) {
    const content = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.ok(!emojiRegex.test(content), `Zero-Emoji violation in ${rel}`);
  }
  console.log('[PASS] 5. Zero-Emoji check clean across all v2.12 files');

  console.log('ALL v212 TESTS PASSED');
  process.exit(0);
}

run().catch((err) => {
  console.error('v212 TEST FAILED:', err);
  process.exit(1);
});
