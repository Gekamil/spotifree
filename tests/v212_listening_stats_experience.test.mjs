import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const read = (rel) => fs.readFileSync(path.join(process.cwd(), rel), 'utf8');
const hasEmoji = (txt) => /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(txt);

test('v212: ListeningStatsExperience includes dynamic user-reactive stats, Canvas videos, animated typography & zero Resumen clutter', () => {
  const exp = read('src/components/common/ListeningStatsExperience.tsx');
  const css = read('src/index.css');

  // Required sections & period toggles
  assert.ok(exp.includes('7 días'));
  assert.ok(exp.includes('30 días'));
  assert.ok(exp.includes('Siempre'));
  assert.ok(exp.includes('Esta semana'));
  assert.ok(exp.includes('Tus artistas más escuchados'));
  assert.ok(exp.includes('Canciones más escuchadas'));
  assert.ok(exp.includes('Últimos 7 días'));
  assert.ok(exp.includes('Cuándo escuchas'));
  assert.ok(exp.includes('Tu personalidad de escucha'));
  assert.ok(exp.includes('Portadas en bucle'));

  // Resumen / Replay modal removed per user feedback
  assert.ok(!exp.includes('Modo Replay'));
  assert.ok(!exp.includes('Spotifree Resumen'));
  assert.ok(!exp.includes('replayOpen'));

  // Dynamic per-user / per-period aura, deduped tracks, Canvas full-bleed masks, vinyl clearance, native pills
  assert.ok(exp.includes('dynamicAura'));
  assert.ok(exp.includes('secondAccent'));
  assert.ok(exp.includes('lastPlayedAt'));
  assert.ok(exp.includes('dedupeTracks'));
  assert.ok(exp.includes('bg-[#232323]'));
  assert.ok(exp.includes('sm:w-[180px]'));
  assert.ok(exp.includes('spf-stats-sleeve'));
  assert.ok(exp.includes('spf-stats-disc'));
  assert.ok(exp.includes('rounded-t-md'));
  assert.ok(exp.includes('spf-hour-dock'));
  assert.ok(exp.includes('spf-spotlight-row'));
  assert.ok(exp.includes('fetchTrackCanvas'));
  assert.ok(exp.includes('spf-artist-drawer'));
  assert.ok(exp.includes('de tu escucha'));
  assert.ok(exp.includes('Sus temas más escuchados por ti'));
  assert.ok(exp.includes('spf-text-reveal'));
  assert.ok(exp.includes('spf-text-shimmer'));
  assert.ok(exp.includes('spf-canvas-motion'));
  assert.ok(exp.includes('WebkitMaskImage'));
  assert.ok(!exp.includes('handleSelectTrack'));
  assert.ok(!exp.includes('eq1'));
  assert.ok(!exp.includes('animate-ping'));

  // Keyframes & reduced-motion support in index.css
  assert.ok(css.includes('.spf-stats-spin'));
  assert.ok(css.includes('.spf-stats-sleeve'));
  assert.ok(css.includes('.spf-stats-disc'));
  assert.ok(css.includes('.spf-hour-dock .spf-dp-card'));
  assert.ok(css.includes('.spf-spotlight-row'));
  assert.ok(css.includes('.spf-artist-drawer'));
  assert.ok(css.includes('.spf-text-reveal'));
  assert.ok(css.includes('.spf-text-shimmer'));
  assert.ok(css.includes('.spf-canvas-motion'));

  // Strict Zero-Emoji across all stats files
  assert.equal(hasEmoji(exp), false, 'ListeningStatsExperience.tsx must contain zero emojis');
  assert.equal(hasEmoji(css), false, 'src/index.css must contain zero emojis');
});

test('v212: DesktopProfileView and MobileStatsView both render ListeningStatsExperience live', () => {
  const desktop = read('src/components/desktop/DesktopProfileView.tsx');
  const mobile = read('src/components/mobile/MobileStatsView.tsx');

  assert.ok(desktop.includes("import { ListeningStatsExperience } from '../common/ListeningStatsExperience'"));
  assert.ok(desktop.includes('<ListeningStatsExperience'));
  assert.ok(mobile.includes("import { ListeningStatsExperience } from '../common/ListeningStatsExperience'"));
  assert.ok(mobile.includes('<ListeningStatsExperience'));
  assert.ok(mobile.includes('var(--sat)'));

  assert.equal(hasEmoji(desktop), false, 'DesktopProfileView.tsx must contain zero emojis');
  assert.equal(hasEmoji(mobile), false, 'MobileStatsView.tsx must contain zero emojis');
});
