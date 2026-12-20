import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const service = readFileSync('native/android/SpotifreeMediaService.java', 'utf8');
const plugin = readFileSync('native/android/SpotifreeMediaPlugin.java', 'utf8');

test('Android only treats new recordings as interruptions and ignores an idle SCO route', () => {
  const check = service.slice(service.indexOf('boolean isExternalAudioBlockingNow'), service.indexOf('void onSystemInterruptionUpdated'));
  assert.match(plugin, /playing && !SpotifreeMediaService.playing && service != null\) service.capturePlaybackBaseline/);
  assert.match(check, /recordings > baselineRecordings/);
  assert.doesNotMatch(check, /isBluetoothScoOn|bluetoothScoActive/);
  assert.match(check, /MODE_IN_CALL/);
  assert.match(service, /config.isClientSilenced\(\)/);
});

test('the 500ms interruption poll cannot endlessly reset the 600ms resume timer', () => {
  const poll = service.slice(service.indexOf('private final Runnable pollInterruptionEndTask'), service.indexOf('private final Runnable resumeAfterSettleTask'));
  assert.doesNotMatch(poll, /postDelayed/);
  const retry = service.slice(service.indexOf('boolean stillBusy ='), service.indexOf('private void syncExternalAudioWatchdog'));
  assert.match(retry, /removeCallbacks\(pollInterruptionEndTask\)[\s\S]*if \(stillBusy\) \{\s*main.postDelayed\(pollInterruptionEndTask, 500L\)/);
  assert.match(retry, /else \{[^}]*postDelayed\(resumeAfterSettleTask, 600L\)/);
});
