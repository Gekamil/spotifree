import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

test('ListeningStatsExperience small vinyl sleeve uses song cover image, not Canvas video', () => {
  const src = read('src/components/common/ListeningStatsExperience.tsx');
  const sleeveStart = src.indexOf('spf-stats-sleeve');
  assert.ok(sleeveStart > -1, 'Expected spf-stats-sleeve element');
  const sleeveChunk = src.slice(sleeveStart, sleeveStart + 420);
  assert.match(sleeveChunk, /<img[\s\S]*coverOrFallback\(heroTrack\?\.image\)/, 'Sleeve must render cover image');
  assert.doesNotMatch(sleeveChunk, /SeamlessCanvasVideo|heroTrackCanvas/, 'Sleeve must not duplicate Canvas video');
  assert.match(src, /<SeamlessCanvasVideo[\s\S]*videoUrl=\{heroTrackCanvas\}/, 'Hero backdrop still plays Canvas video');
});

test('Android widget layouts & drawables avoid RemoteViews crash patterns', () => {
  const layouts = [
    'native/android/res/layout/spotifree_widget.xml',
    'native/android/res/layout/spotifree_widget_small.xml',
    'native/android/res/layout/spotifree_widget_large.xml',
    'native/android/res/layout/spotifree_widget_turntable.xml',
    'native/android/res/layout/spotifree_widget_stats.xml',
  ];
  for (const rel of layouts) {
    const xml = read(rel);
    assert.doesNotMatch(xml, /@mipmap\/ic_launcher_app_default/, `${rel} must use drawable PNG, not adaptive-icon mipmap`);
    assert.doesNotMatch(xml, /focusableInTouchMode|marqueeRepeatLimit|indeterminateTintMode|linear_interpolator|spotifree_vinyl_spin/, `${rel} contains RemoteViews-unsafe attr`);
  }

  const drawables = [
    'native/android/res/drawable/spotifree_widget_btn_bg.xml',
    'native/android/res/drawable/spotifree_widget_play_bg.xml',
    'native/android/res/drawable/spotifree_widget_pill_bg.xml',
    'native/android/res/drawable/spotifree_stats_card_bg.xml',
    'native/android/res/drawable/spotifree_stats_accent_pill.xml',
  ];
  for (const rel of drawables) {
    const xml = read(rel);
    assert.doesNotMatch(xml, /<ripple/, `${rel} must not use <ripple> inside RemoteViews`);
  }
});

test('All @string references in widget XMLs exist in spotifree_strings.xml', () => {
  const stringsXml = read('native/android/res/values/spotifree_strings.xml');
  const xmlFiles = [
    'native/android/res/layout/spotifree_widget.xml',
    'native/android/res/layout/spotifree_widget_small.xml',
    'native/android/res/layout/spotifree_widget_large.xml',
    'native/android/res/layout/spotifree_widget_turntable.xml',
    'native/android/res/layout/spotifree_widget_stats.xml',
    'native/android/res/xml/spotifree_widget_info.xml',
    'native/android/res/xml/spotifree_turntable_info.xml',
    'native/android/res/xml/spotifree_stats_widget_info.xml',
  ];
  for (const rel of xmlFiles) {
    const txt = read(rel);
    for (const m of txt.matchAll(/@string\/([a-zA-Z0-9_]+)/g)) {
      const key = m[1];
      assert.ok(stringsXml.includes(`name="${key}"`), `Missing @string/${key} referenced in ${rel}`);
    }
  }
});

test('Java widget providers remove illegal setSelected and support MiniPlayer & Stats widgets', () => {
  const widgetJava = read('native/android/SpotifreeWidget.java');
  const turntableJava = read('native/android/SpotifreeTurntableWidget.java');
  const statsJava = read('native/android/SpotifreeStatsWidget.java');
  const serviceJava = read('native/android/SpotifreeMediaService.java');
  const pluginJava = read('native/android/SpotifreeMediaPlugin.java');
  const setupJs = read('scripts/setup-android-native.mjs');

  for (const [name, code] of [
    ['SpotifreeWidget.java', widgetJava],
    ['SpotifreeTurntableWidget.java', turntableJava],
    ['SpotifreeStatsWidget.java', statsJava],
  ]) {
    assert.doesNotMatch(code, /"setSelected"/, `${name} must not call setBoolean(..., "setSelected", ...)`);
    assert.match(code, /applyFallback\(/, `${name} must have non-throwing RemoteViews fallback`);
  }

  assert.match(widgetJava, /ACTION_SHUFFLE/);
  assert.match(widgetJava, /ACTION_LIKE/);
  assert.match(widgetJava, /ACTION_REPEAT/);
  assert.match(turntableJava, /buildVinylBitmap/);
  assert.match(statsJava, /spotifree:\/\/stats/);
  assert.match(statsJava, /build7DayChartBitmap/);
  assert.match(serviceJava, /ACTION_SHUFFLE/);
  assert.match(serviceJava, /ACTION_LIKE/);
  assert.match(serviceJava, /ACTION_REPEAT/);
  assert.match(pluginJava, /public void setListeningStats/);
  assert.match(setupJs, /\.SpotifreeStatsWidget/);
  assert.match(setupJs, /spotifree_stats_widget_info/);
});

test('Web layer syncs listening stats to Android and routes spotifree://stats deep link', () => {
  const nativeMedia = read('src/services/nativeMedia.ts');
  const deepLink = read('src/utils/deepLinkHandler.ts');
  const mobileLayout = read('src/components/mobile/MobileLayout.tsx');
  assert.match(nativeMedia, /setListeningStats/);
  assert.match(nativeMedia, /pushListeningStatsToAndroid/);
  assert.match(deepLink, /stats/);
  assert.match(deepLink, /spotifree:open_stats/);
  assert.match(mobileLayout, /spotifree:open_stats/);
});

test('Changed widget and stats files obey Zero-Emoji rule', () => {
  const emojiRegex = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;
  const targets = [
    'native/android/SpotifreeWidget.java',
    'native/android/SpotifreeTurntableWidget.java',
    'native/android/SpotifreeStatsWidget.java',
    'native/android/res/values/spotifree_strings.xml',
    'native/android/res/layout/spotifree_widget.xml',
    'native/android/res/layout/spotifree_widget_small.xml',
    'native/android/res/layout/spotifree_widget_large.xml',
    'native/android/res/layout/spotifree_widget_turntable.xml',
    'native/android/res/layout/spotifree_widget_stats.xml',
    'src/services/nativeMedia.ts',
    'src/components/common/ListeningStatsExperience.tsx',
  ];
  for (const rel of targets) {
    assert.equal(emojiRegex.test(read(rel)), false, `${rel} must not contain emojis or BMP symbol dingbats`);
  }
});
