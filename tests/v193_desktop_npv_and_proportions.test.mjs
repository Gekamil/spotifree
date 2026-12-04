import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const rightSidebarPath = path.join(ROOT, 'src', 'components', 'desktop', 'DesktopRightSidebar.tsx');
const homeViewPath = path.join(ROOT, 'src', 'components', 'desktop', 'DesktopHomeView.tsx');
const carouselPath = path.join(ROOT, 'src', 'components', 'desktop', 'DesktopShelfCarousel.tsx');
const leftSidebarPath = path.join(ROOT, 'src', 'components', 'desktop', 'DesktopSidebar.tsx');

const EMOJI_REGEX = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;

test('Zero-Emoji Rule enforced across updated desktop UI files and test', () => {
  for (const filePath of [rightSidebarPath, homeViewPath, carouselPath, leftSidebarPath, path.join(ROOT, 'tests', 'v193_desktop_npv_and_proportions.test.mjs')]) {
    const content = fs.readFileSync(filePath, 'utf8');
    assert.equal(EMOJI_REGEX.test(content), false, `Found disallowed emoji in ${path.basename(filePath)}`);
  }
});

test('DesktopRightSidebar Now Playing renders full-bleed edge-to-edge hero with hover illumination and controls', () => {
  const content = fs.readFileSync(rightSidebarPath, 'utf8');
  const npvStart = content.indexOf('{/* 1. NOW PLAYING VIEW (NPV) MODE */}');
  const queueStart = content.indexOf('{/* 2. QUEUE MODE');
  assert.ok(npvStart !== -1 && queueStart > npvStart, 'NPV block must exist before Queue block');

  const npvBlock = content.slice(npvStart, queueStart);

  // Full-bleed edge-to-edge hero without a separate boxed top header bar
  assert.equal(npvBlock.includes('border-b border-white/5 bg-[#121212]'), false, 'Boxed header bar must be removed from NPV');
  assert.ok(npvBlock.includes('group/npv'), 'Must define group/npv hover container');
  assert.ok(npvBlock.includes('group-hover/npv:brightness-110'), 'Must illuminate media subtly on hover');
  assert.ok(npvBlock.includes('bg-gradient-to-t from-[#121212]'), 'Must apply smooth bottom gradient bleed');

  // Floating overlay header controls sliding/fading on hover & pinned black bar on scroll
  assert.ok(npvBlock.includes('Ocultar la vista Sonando'), 'Collapse sidebar button must be present');
  assert.ok(npvBlock.includes('group-hover/npv:opacity-100'), 'Top actions must animate in on hover');
  assert.ok(npvBlock.includes('headerBackdropOpacity'), 'Pinned header must dissolve from transparent vignette to solid dark bar on scroll');
  assert.ok(npvBlock.includes('isNpvHeaderPinned'), 'Pinned header must expose controls when scrolled past artwork');
  assert.ok(npvBlock.includes('Pantalla completa'), 'Fullscreen expand button must be present on hover');

  // Bottom overlay actions: video toggle, copy link on hover, and white "Mostrar mas" pill
  assert.ok(npvBlock.includes('Cambiar a vídeo'), 'Canvas/video switch pill label must match Spotify ES copy');
  assert.ok(npvBlock.includes('Copiar enlace de la canción'), 'Hover copy link button must be present');
  assert.ok(npvBlock.includes('Enlace copiado al portapapeles'), 'Copying link must display toast feedback');
  assert.ok(npvBlock.includes('bg-white text-black'), 'Lyrics Mostrar mas button must use white pill styling');
});

test('Desktop Home, Shelf Carousel, and Left Sidebar use tightened Spotify Desktop proportions', () => {
  const home = fs.readFileSync(homeViewPath, 'utf8');
  assert.ok(home.includes('h-[48px] flex items-center'), 'Home shortcuts must use compact 48px rows');
  assert.ok(home.includes('w-[48px] h-[48px]'), 'Home shortcut artwork must be 48x48');
  assert.ok(home.includes('min-h-[116px] md:min-h-[124px]'), 'DJ banner must preserve feature while tightening height');

  const carousel = fs.readFileSync(carouselPath, 'utf8');
  assert.ok(carousel.includes('w-[168px] shrink-0'), 'Carousel cards must use tighter 168px width');
  assert.ok(carousel.includes('rounded-[6px]'), 'Carousel card covers must use 6px rounding');

  const leftSidebar = fs.readFileSync(leftSidebarPath, 'utf8');
  assert.ok(leftSidebar.includes("'w-[300px]'"), 'Left library sidebar default width must be 300px');
});
