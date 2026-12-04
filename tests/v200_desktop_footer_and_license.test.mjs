import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const FULL_EMOJI_REGEX = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;

test('Zero-Emoji Rule enforced across DesktopFooter, DesktopLicenseView, and wired files', () => {
  for (const rel of [
    'src/components/desktop/DesktopFooter.tsx',
    'src/components/desktop/DesktopLicenseView.tsx',
    'src/components/desktop/DesktopHomeView.tsx',
    'src/components/desktop/DesktopLayout.tsx',
    'src/store/useUIStore.ts',
    'tests/v200_desktop_footer_and_license.test.mjs',
  ]) {
    const content = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.equal(FULL_EMOJI_REGEX.test(content), false, `Found disallowed emoji in ${rel}`);
  }
});

test('DesktopFooter mirrors Spotify layout with authentic Spotifree GitHub, Downloads, and License links (no fake plans)', () => {
  const footer = fs.readFileSync(path.join(ROOT, 'src', 'components', 'desktop', 'DesktopFooter.tsx'), 'utf8');

  assert.equal(/Premium Individual|Premium Duo|Inversores|For the Record/i.test(footer), false, 'Must not contain Spotify paid plans or corporate fluff');
  assert.ok(footer.includes('https://github.com/Gekamil/spotifree'), 'Footer must include circular/text GitHub repository link');
  assert.ok(footer.includes('/instalar.html#android') && footer.includes('/instalar.html#pc'), 'Footer must link to Android & PC download pages');
  assert.ok(footer.includes('https://github.com/Gekamil/spotifree/blob/main/LICENSE'), 'Footer must link to official LICENSE');
  assert.ok(footer.includes("openInternalPage('license')"), 'Footer must open internal License & Privacy view');
  assert.ok(footer.includes("openInternalPage('guide')"), 'Footer must link to internal sp_dc guide');
});

test('DesktopHomeView, DesktopLayout, useUIStore, and DesktopLicenseView wire footer and license page cleanly', () => {
  const home = fs.readFileSync(path.join(ROOT, 'src', 'components', 'desktop', 'DesktopHomeView.tsx'), 'utf8');
  assert.ok(home.includes('<DesktopFooter />'), 'DesktopHomeView must render DesktopFooter at the bottom');

  const layout = fs.readFileSync(path.join(ROOT, 'src', 'components', 'desktop', 'DesktopLayout.tsx'), 'utf8');
  assert.ok(layout.includes("activeMainTab === 'license'") && layout.includes('<DesktopLicenseView />'), 'DesktopLayout must render DesktopLicenseView on license tab');
  assert.ok(layout.includes('mainScrollRef.current.scrollTop = 0'), 'DesktopLayout must scroll main panel to top when switching tabs');

  const ui = fs.readFileSync(path.join(ROOT, 'src', 'store', 'useUIStore.ts'), 'utf8');
  assert.ok(ui.includes("'license'"), 'useUIStore must allow license activeMainTab');

  const licenseView = fs.readFileSync(path.join(ROOT, 'src', 'components', 'desktop', 'DesktopLicenseView.tsx'), 'utf8');
  assert.ok(licenseView.includes('AGPL-3.0-only') && licenseView.includes('GNU Affero General Public License v3.0'), 'DesktopLicenseView must describe official AGPL-3.0 license');
});
