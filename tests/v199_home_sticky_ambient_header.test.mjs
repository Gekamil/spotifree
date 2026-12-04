import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const FULL_EMOJI_REGEX = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;

test('Zero-Emoji Rule enforced in DesktopHomeView and v199 test', () => {
  for (const rel of [
    'src/components/desktop/DesktopHomeView.tsx',
    'tests/v199_home_sticky_ambient_header.test.mjs',
  ]) {
    const content = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.equal(FULL_EMOJI_REGEX.test(content), false, `Found disallowed emoji in ${rel}`);
  }
});

test('DesktopHomeView Todo/Musica sticky header fuses at top and transitions to opaque activeBg tint on scroll', () => {
  const code = fs.readFileSync(path.join(ROOT, 'src', 'components', 'desktop', 'DesktopHomeView.tsx'), 'utf8');

  assert.equal(code.includes('bg-[#121212]/95'), false, 'Must not cover ambient gradient at rest with flat dark bg-[#121212]/95');
  assert.equal(code.includes('border-b border-white/5'), false, 'Must not draw static hard seam below filter pills at rest');
  assert.ok(code.includes('gpu-accelerated'), 'Sticky bar must remain gpu-accelerated');
  assert.ok(code.includes('homeRootRef'), 'Must attach homeRootRef to locate scrollable ancestor');
  assert.ok(code.includes('homeScrollTop'), 'Must track scrollTop of parent scroll container');
  assert.ok(code.includes('stickyHeaderOpacity'), 'Must compute progressive opacity on scroll');
  assert.ok(code.includes('backgroundColor: activeBg'), 'Sticky scrolled bar must adopt active ambient color');
});
