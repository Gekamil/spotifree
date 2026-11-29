import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

describe('v175: Full Multilingual Support (es, en, fr) and Clean Language Selector', () => {
  const i18nSource = fs.readFileSync(path.resolve('src/utils/i18n.ts'), 'utf8');
  const domTranslatorSource = fs.readFileSync(path.resolve('src/utils/domTranslator.ts'), 'utf8');
  const frDictionarySource = fs.readFileSync(path.resolve('src/utils/i18nDictionaryFr.ts'), 'utf8');
  const enDictionaryExtraSource = fs.readFileSync(path.resolve('src/utils/i18nDictionaryExtra.ts'), 'utf8');
  const desktopSettingsSource = fs.readFileSync(path.resolve('src/components/desktop/DesktopSettingsView.tsx'), 'utf8');
  const mobileSettingsSource = fs.readFileSync(path.resolve('src/components/mobile/MobileSettingsView.tsx'), 'utf8');
  const apiLocaleSource = fs.readFileSync(path.resolve('api/locale.js'), 'utf8');

  it('1. Strict Zero-Emoji Rule: No emojis anywhere in modified code, tests or comments', () => {
    const emojiRegex = /[\u{1F300}-\u{1F9FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{1F1E6}-\u{1F1FF}]/u;
    assert.strictEqual(emojiRegex.test(i18nSource), false, 'i18n.ts must not contain emojis');
    assert.strictEqual(emojiRegex.test(domTranslatorSource), false, 'domTranslator.ts must not contain emojis');
    assert.strictEqual(emojiRegex.test(frDictionarySource), false, 'i18nDictionaryFr.ts must not contain emojis');
    assert.strictEqual(emojiRegex.test(enDictionaryExtraSource), false, 'i18nDictionaryExtra.ts must not contain emojis');
    assert.strictEqual(emojiRegex.test(desktopSettingsSource), false, 'DesktopSettingsView must not contain emojis');
    assert.strictEqual(emojiRegex.test(mobileSettingsSource), false, 'MobileSettingsView must not contain emojis');
    assert.strictEqual(emojiRegex.test(apiLocaleSource), false, 'api/locale.js must not contain emojis');
  });

  it('2. Supported Languages: Only es, en, and fr are permitted in types and selectors', () => {
    assert.ok(i18nSource.includes("export type Language = 'es' | 'en' | 'fr';"), 'Language type must include es, en, and fr');

    // Desktop options
    assert.ok(desktopSettingsSource.includes("{ value: 'es', label: 'Español' }"), 'Desktop must have Español');
    assert.ok(desktopSettingsSource.includes("{ value: 'en', label: 'English' }"), 'Desktop must have English');
    assert.ok(desktopSettingsSource.includes("{ value: 'fr', label: 'Français' }"), 'Desktop must have Français');
    assert.strictEqual(desktopSettingsSource.includes('de-DE'), false, 'Non-working German must be removed');
    assert.strictEqual(desktopSettingsSource.includes('es-419'), false, 'Duplicate Latin America must be removed');
    assert.strictEqual(desktopSettingsSource.includes('ja-JP'), false, 'Non-working Japanese must be removed');

    // Mobile options
    assert.ok(mobileSettingsSource.includes("setLanguage('es')"), 'Mobile must support Español');
    assert.ok(mobileSettingsSource.includes("setLanguage('en')"), 'Mobile must support English');
    assert.ok(mobileSettingsSource.includes("setLanguage('fr')"), 'Mobile must support Français');
  });

  it('3. Automatic Detection: Detects Spanish, French, and defaults to English for international users', () => {
    assert.ok(i18nSource.includes('export function isFrenchLocale('), 'Must export isFrenchLocale');
    assert.ok(i18nSource.includes('export function isFrenchTimeZone('), 'Must export isFrenchTimeZone');
    assert.ok(i18nSource.includes('export const FRENCH_TIMEZONES = ['), 'Must export FRENCH_TIMEZONES');

    // Check backend endpoint
    assert.ok(apiLocaleSource.includes("'FR'"), 'api/locale must include FR in frenchCountries');
    assert.ok(apiLocaleSource.includes("'ES'"), 'api/locale must include ES in spanishCountries');
    assert.ok(apiLocaleSource.includes("detected = 'fr';"), 'api/locale must detect French');
    assert.ok(apiLocaleSource.includes("detected = 'es';"), 'api/locale must detect Spanish');
  });

  it('4. Full Page and System Shelf Translation: English translations include playlists and hero', () => {
    assert.ok(enDictionaryExtraSource.includes("'Novedades Viernes': 'New Music Friday'"), 'Must translate Novedades Viernes');
    assert.ok(enDictionaryExtraSource.includes("'Éxitos España': 'Top Hits'"), 'Must translate Exitos Espana');
    assert.ok(enDictionaryExtraSource.includes("'Escucha sin límites': 'Listen without limits'"), 'Must translate Escucha sin limites');
    assert.ok(enDictionaryExtraSource.includes("'Entrar como invitado': 'Continue as guest'"), 'Must translate Entrar como invitado');
    assert.ok(enDictionaryExtraSource.includes("'el nuevo urbano': 'New Urban Hits'"), 'Must translate el nuevo urbano');
    assert.ok(enDictionaryExtraSource.includes("'míticas': 'All-Time Classics'"), 'Must translate miticas');
  });

  it('5. Full Page and System Shelf Translation: French translations include playlists and hero', () => {
    assert.ok(frDictionarySource.includes("'Novedades Viernes': 'Nouveautés du vendredi'"), 'Must translate Novedades Viernes to French');
    assert.ok(frDictionarySource.includes("'Éxitos España': 'Top Hits'"), 'Must translate Exitos Espana to French');
    assert.ok(frDictionarySource.includes("'Escucha sin límites': 'Écoutez sans limites'"), 'Must translate Escucha sin limites to French');
    assert.ok(frDictionarySource.includes("'Entrar como invitado': 'Continuer comme invité'"), 'Must translate Entrar como invitado to French');
    assert.ok(frDictionarySource.includes("'el nuevo urbano': 'Nouveau son urbain'"), 'Must translate el nuevo urbano to French');
    assert.ok(frDictionarySource.includes("'míticas': 'Titres mythiques'"), 'Must translate miticas to French');
  });

  it('6. Live DOM Translator: Supports translating to English and French', () => {
    assert.ok(domTranslatorSource.includes('export function translateToEnglish('), 'domTranslator must export translateToEnglish');
    assert.ok(domTranslatorSource.includes('export function translateToFrench('), 'domTranslator must export translateToFrench');
    assert.ok(domTranslatorSource.includes("next === 'en' || next === 'fr'"), 'domTranslator must walk DOM on en or fr');
  });
});
