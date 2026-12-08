import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { registerHooks } from 'node:module';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

registerHooks({
  resolve(specifier, context, nextResolve) {
    const parent = context.parentURL || '';
    const isProjectFile = !parent.includes('/node_modules/') && !parent.includes('\\node_modules\\');
    if (isProjectFile && (specifier.startsWith('./') || specifier.startsWith('../')) && !/\.[a-z0-9]+$/i.test(specifier) && parent) {
      for (const ext of ['.ts', '.tsx', '.js']) {
        const candidate = new URL(`${specifier}${ext}`, parent);
        if (fs.existsSync(fileURLToPath(candidate))) {
          return nextResolve(candidate.href, context);
        }
      }
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if ((url.endsWith('.tsx') || url.endsWith('.ts')) && !url.includes('/node_modules/')) {
      const source = fs.readFileSync(fileURLToPath(url), 'utf8').replace(/\bimport\.meta\.env\b/g, '({})');
      const transpiled = ts.transpileModule(source, {
        compilerOptions: {
          module: ts.ModuleKind.ESNext,
          target: ts.ScriptTarget.ES2022,
          jsx: ts.JsxEmit.React,
        },
        fileName: fileURLToPath(url),
      });
      return { format: 'module', source: transpiled.outputText, shortCircuit: true };
    }
    return nextLoad(url, context);
  },
});

const read = (rel) => fs.readFileSync(path.join(process.cwd(), rel), 'utf8');
const hasEmoji = (txt) => /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(txt);

test('v215: TV viewports route to Desktop layout while phones remain untouched', async () => {
  const { isTvViewport, shouldUseMobileLayout } = await import('../src/utils/useIsMobile.ts');

  // Android TV / Smart TV user agents always get Desktop layout even at scaled WebView CSS widths
  assert.equal(shouldUseMobileLayout(720, 480, 'Mozilla/5.0 (Linux; Android 11; MiBox Android TV)', false), false);
  assert.equal(isTvViewport(960, 540, 'Mozilla/5.0 (Linux; Android TV; AFTMM)', false), true);
  assert.equal(shouldUseMobileLayout(1920, 1080, 'SMART-TV Tizen', false), false);

  // Scaled 960x540 non-touch TV WebView gets Desktop layout
  assert.equal(shouldUseMobileLayout(960, 540, 'Mozilla/5.0 Chrome/120', false), false);
  assert.equal(shouldUseMobileLayout(720, 480, 'Mozilla/5.0 Chrome/120', false), false);

  // 1080p / 4K large non-touch displays activate TV presentation mode
  assert.equal(isTvViewport(1920, 1080, 'Mozilla/5.0 Chrome/120', false), true);
  assert.equal(isTvViewport(3840, 2160, 'Mozilla/5.0 Chrome/120', false), true);

  // Standard Phone portrait (Android/iOS APK) still uses Mobile layout & NOT TV mode
  assert.equal(shouldUseMobileLayout(390, 844, 'Mozilla/5.0 (Linux; Android 14; Mobile)', true), true);
  assert.equal(isTvViewport(390, 844, 'Mozilla/5.0 (Linux; Android 14; Mobile)', true), false);
});

test('v215: Hybrid Android APK TV Leanback manifest, D-pad spatial navigation & responsive TV styles are wired', () => {
  const appSrc = read('src/App.tsx');
  const layout = read('src/components/desktop/DesktopLayout.tsx');
  const leftSidebar = read('src/components/desktop/DesktopSidebar.tsx');
  const rightSidebar = read('src/components/desktop/DesktopRightSidebar.tsx');
  const css = read('src/index.css');
  const androidSetup = read('scripts/setup-android-native.mjs');

  assert.ok(appSrc.includes('useIsTv'));
  assert.ok(appSrc.includes("'sf-tv'"));
  assert.ok(layout.includes('sf-tv-shell'));
  assert.ok(layout.includes('ArrowUp'));
  assert.ok(layout.includes('sf-dpad-active'));
  assert.ok(leftSidebar.includes('w-[clamp(210px,22vw,300px)]'));
  assert.ok(rightSidebar.includes('30vw'));
  assert.ok(css.includes('html.sf-tv'));
  assert.ok(css.includes('html.sf-dpad-active'));
  assert.ok(androidSetup.includes('android.software.leanback'));
  assert.ok(androidSetup.includes('LEANBACK_LAUNCHER'));
  assert.ok(androidSetup.includes('android:required="false"'));
});

test('v215: Stats Canvas crossfades smoothly from cover photo & separates Total Listening from #1 Top Track', () => {
  const exp = read('src/components/common/ListeningStatsExperience.tsx');

  // SeamlessCanvasVideo keeps cover photo underneath + transparent poster + fade on decode
  assert.ok(exp.includes('const SeamlessCanvasVideo'));
  assert.ok(exp.includes('TRANSPARENT_VIDEO_POSTER'));
  assert.ok(exp.includes('onPlaying={() => setVideoReady(true)}'));
  assert.ok(exp.includes('transition-opacity duration-700 ease-out'));
  assert.ok(exp.includes('inspectedLeadTrack?.image || inspectedArtist.image'));
  assert.ok(!exp.includes('{artistCanvasUrl ? (\n                      <video'));

  // Hero hierarchy: Total listening precedes and is visually separated from #1 Top Track
  const totalIdx = exp.indexOf('Tu actividad total');
  const topTrackIdx = exp.indexOf('Tu tema más escuchado');
  assert.ok(totalIdx > 0 && topTrackIdx > totalIdx, 'Total listening summary must appear before #1 top track spotlight');
  assert.ok(exp.includes('lg:border-l lg:border-white/[0.08]'));

  // Zero-Emoji check on all edited files in v215
  for (const rel of [
    'src/utils/useIsMobile.ts',
    'src/App.tsx',
    'src/components/desktop/DesktopLayout.tsx',
    'src/components/desktop/DesktopSidebar.tsx',
    'src/components/common/ListeningStatsExperience.tsx',
    'src/index.css',
    'scripts/setup-android-native.mjs',
    'tests/v215_tv_resolution_canvas_crossfade_and_stats_hierarchy.test.mjs',
  ]) {
    assert.equal(hasEmoji(read(rel)), false, `Emoji found in ${rel}`);
  }
});
