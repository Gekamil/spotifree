// The transition editor and the DJ's explanation must have no Spanish left in English mode.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { build } from 'vite';

const load = async (file) => {
  const { output } = await build({ configFile: false, logLevel: 'error', build: { ssr: file.split('?')[0], write: false }, ssr: { noExternal: true } });
  return import('data:text/javascript;base64,' + Buffer.from(output[0].code).toString('base64') + (file.includes('?') ? '#live' : '')); // a fresh copy that sees the fake page
};
const { translateText } = await load('src/utils/domTranslator.ts');
const { planTransition } = await load('src/services/djMixPlanner.ts');

const reasons = new Set();
for (const tempo of [60, 121, 124, 135, 170]) for (const camelot of ['8A', '9A', '10A', '3B', '']) for (const energy of [0.2, 0.5, 0.9]) for (const tempoReliable of [true, false]) for (const keyMeasured of [true, false]) for (let nonce = 0; nonce < 12; nonce++) {
  const song = { id: 'a', tempo: 120, tempoReliable: true, camelot: '8A', keyReliable: true, energy: 0.5 };
  reasons.add(planTransition(song, { ...song, id: 'b', tempo, camelot, energy, tempoReliable, keyMeasured }, { seed: 1, recent: [], nonce }).reason);
}
assert.ok(reasons.size > 100);
for (const reason of reasons) {
  const english = translateText(reason, 'en');
  assert.ok(english, reason);
  assert.doesNotMatch(english, /[áéíóúñ]|\b(con|sin|el|la|de|tono|tonos|entra|pulso)\b/i, reason);
}
assert.equal(translateText('Noche de verano, parte 2: el final.', 'en'), null);

const source = fs.readFileSync('src/components/modals/TransitionEditorModal.tsx', 'utf8');
const shown = [...source.matchAll(/(?:title="|aria-label="|label: '|return '|tr\('|setToastMessage\('|>\s*)([A-ZÁÉÍÓÚ◆✦¿¡][^<>{}"'\n]{3,})/g)].map((m) => m[1].trim());
const styles = [...source.slice(source.indexOf('const STYLE_TEXT'), source.indexOf('/** Human label')).matchAll(/'([A-Z][^']{20,})'/g)].map((m) => m[1]);
assert.equal(styles.length, 5);
const same = /_|^(Beta|Tempo:|Camelot:|DECK . •)/;
assert.deepEqual([...shown, ...styles].filter((text) => !same.test(text) && !translateText(text, 'en')), [], 'texts without English');
// The app reuses text nodes: a new text must be translated, not replaced by the first one.
const node = { nodeType: 3, data: 'Mezcla', parentElement: null };
const body = { nodeType: 1, getAttribute: () => null };
let notify;
Object.assign(globalThis, {
  window: globalThis, Node: { TEXT_NODE: 3, ELEMENT_NODE: 1, DOCUMENT_FRAGMENT_NODE: 11 }, NodeFilter: { SHOW_TEXT: 4, SHOW_ELEMENT: 1 },
  localStorage: { getItem: (key) => ({ spotifree_language: 'en', spotifree_language_manual: 'true' })[key] ?? null, setItem() {} },
  document: { body, title: '', documentElement: {}, createTreeWalker: () => { const left = [node]; return { nextNode: () => left.shift() }; } },
  MutationObserver: class { constructor(callback) { notify = callback; } observe() {} },
});
const live = await load('src/utils/domTranslator.ts?live');
live.initDomTranslator();
assert.equal(node.data, 'Blend');
for (const [spanish, english] of [['Subidón', 'Build-up'], ['VOGUE', 'VOGUE'], ['Fundido', 'Fade']]) {
  node.data = spanish;
  notify([{ type: 'characterData', target: node }]);
  assert.equal(node.data, english);
}
console.log('transition_editor_english: OK');
