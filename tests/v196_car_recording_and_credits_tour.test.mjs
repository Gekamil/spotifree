import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const mediaServicePath = path.join(ROOT, 'native', 'android', 'SpotifreeMediaService.java');
const audioEnginePath = path.join(ROOT, 'src', 'services', 'audioEngine.ts');
const metadataApiPath = path.join(ROOT, 'api', 'metadata.js');
const rightSidebarPath = path.join(ROOT, 'src', 'components', 'desktop', 'DesktopRightSidebar.tsx');
const selfPath = path.join(ROOT, 'tests', 'v196_car_recording_and_credits_tour.test.mjs');

const FULL_EMOJI_REGEX = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
const PICT_EMOJI_REGEX = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}]/u;

test('Zero-Emoji Rule enforced across v196 modified files', () => {
  for (const fp of [mediaServicePath, metadataApiPath, rightSidebarPath, selfPath]) {
    const content = fs.readFileSync(fp, 'utf8');
    assert.equal(FULL_EMOJI_REGEX.test(content), false, `Found disallowed emoji in ${path.basename(fp)}`);
  }
  const engineSrc = fs.readFileSync(audioEnginePath, 'utf8');
  assert.equal(PICT_EMOJI_REGEX.test(engineSrc), false, 'Found disallowed pictorial emoji in audioEngine.ts');
});

test('Android SpotifreeMediaService detects voice note recording, SCO connecting, and secondary media playback', () => {
  const java = fs.readFileSync(mediaServicePath, 'utf8');

  assert.ok(java.includes('AudioRecordingCallback'), 'Must register AudioRecordingCallback to detect WhatsApp voice recording');
  assert.ok(java.includes('getActiveRecordingConfigurations'), 'Must check active microphone recording configurations');
  assert.ok(java.includes('bluetoothScoActive'), 'Must track SCO connecting/connected broadcast state');
  assert.ok(java.includes('activePlaybackWatchdog'), 'Must run watchdog while playing to catch car/BT external audio');
  assert.ok(java.includes('mediaCount >= 2'), 'Must detect secondary external USAGE_MEDIA stream during playback');

  const engine = fs.readFileSync(audioEnginePath, 'utf8');
  assert.ok(engine.includes('delayedExternalActive'), 'YouTube unexpected pause must verify delayed external audio check before resuming');
  assert.ok(engine.includes('setTimeout(r, 350)'), 'Must wait 350ms before reclaiming focus after unexpected pause');
});

test('DesktopRightSidebar replaces fake label credits with real track-insights Credits & On Tour cards', () => {
  const sidebar = fs.readFileSync(rightSidebarPath, 'utf8');
  assert.equal(sidebar.includes('Sony / Universal Music'), false, 'Must remove fake hardcoded label credits');
  assert.ok(sidebar.includes('action: \'track-insights\''), 'Must query /api/metadata?action=track-insights');
  assert.ok(sidebar.includes('Artista Principal'), 'Credits card must display Artista Principal');
  assert.ok(sidebar.includes('Mostrar todos'), 'Credits & On Tour cards must support Mostrar todos modal');
  assert.ok(sidebar.includes('De gira'), 'Sidebar must mount De gira concerts card');
  assert.ok(sidebar.includes('ev.monthShort'), 'On Tour card must render calendar date badge');
});

test('api/metadata track-insights handler handles empty query cleanly and exposes credits/concerts shape', async () => {
  const { default: handler } = await import('../api/metadata.js');
  let statusCode = 0;
  let body = null;
  const mockReq = {
    method: 'GET',
    url: '/api/metadata?action=track-insights',
    headers: { host: 'localhost' },
    query: { action: 'track-insights' },
  };
  const mockRes = {
    setHeader() {},
    status(c) {
      statusCode = c;
      return this;
    },
    json(data) {
      body = data;
      return this;
    },
    end() {
      return this;
    },
  };
  await handler(mockReq, mockRes);
  assert.equal(statusCode, 200);
  assert.deepEqual(body, { credits: [], concerts: [] });
});
