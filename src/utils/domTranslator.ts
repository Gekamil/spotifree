/**
 * Live interface translation for English and French.
 *
 * Watches the rendered DOM and swaps every known Spanish UI text
 * (text nodes + placeholder/title/aria-label) for its English or French version.
 * It remembers the original text of every node, so going back to Spanish restores it,
 * and whatever React renders later is translated as it lands.
 *
 * Only exact UI phrases from the dictionary (and a few number patterns) are touched:
 * song titles, artists, lyrics and the user's own playlist names are left as they are.
 * Elements with translate="no" or class "notranslate" are skipped.
 */
import { EN_DICTIONARY } from './i18nDictionary';
import { EN_DICTIONARY_EXTRA } from './i18nDictionaryExtra';
import { FR_DICTIONARY } from './i18nDictionaryFr';
import { TRANSLATIONS, useLanguageStore, type Language } from './i18n';

type Pattern = { re: RegExp; to: string };

const exactEn = new Map<string, string>();
const patternsEn: Pattern[] = [];
const exactFr = new Map<string, string>();
const patternsFr: Pattern[] = [];
let built = false;

function escapeRe(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function addEntry(map: Map<string, string>, list: Pattern[], es: string, target: string) {
  const k = es.replace(/\s+/g, ' ').trim();
  if (!k || !target) return;
  if (/\{\d\}/.test(k)) {
    const re = new RegExp('^' + escapeRe(k).replace(/\\\{(\d)\\\}/g, '(.+?)') + '$');
    list.push({ re, to: target });
  } else if (!map.has(k)) {
    map.set(k, target);
  }
}

function build() {
  if (built) return;
  built = true;

  // English dictionary
  for (const [es, en] of Object.entries(EN_DICTIONARY)) addEntry(exactEn, patternsEn, es, en);
  for (const [es, en] of Object.entries(EN_DICTIONARY_EXTRA)) addEntry(exactEn, patternsEn, es, en);
  const esObj = TRANSLATIONS.es as Record<string, string>;
  const enObj = TRANSLATIONS.en as Record<string, string>;
  for (const k of Object.keys(esObj)) if (enObj[k]) addEntry(exactEn, patternsEn, esObj[k], enObj[k]);

  // French dictionary
  for (const [es, fr] of Object.entries(FR_DICTIONARY)) addEntry(exactFr, patternsFr, es, fr);
  const frObj = TRANSLATIONS.fr as Record<string, string>;
  for (const k of Object.keys(esObj)) if (frObj[k]) addEntry(exactFr, patternsFr, esObj[k], frObj[k]);

  // English number & time patterns
  patternsEn.push(
    { re: /^(\d+) de (\d+)$/, to: '{0} of {1}' }, // digits only: a free "{0} de {1}" rewrites half of any Spanish phrase
    { re: /^(\d+) persona$/, to: '{0} person' },
    { re: /^(\d+) personas$/, to: '{0} people' },
    { re: /^(\d[\d.,]*) canciones$/, to: '{0} songs' },
    { re: /^(\d[\d.,]*) canción$/, to: '{0} song' },
    { re: /^(\d[\d.,]*) canciones, (.+)$/, to: '{0} songs, {1}' },
    { re: /^(\d[\d.,]*) oyentes mensuales$/, to: '{0} monthly listeners' },
    { re: /^(\d[\d.,]*) seguidores$/, to: '{0} followers' },
    { re: /^(\d[\d.,]*) me gusta$/i, to: '{0} likes' },
    { re: /^(\d+) h (\d+) min$/, to: '{0} hr {1} min' },
    { re: /^(\d+) min (\d+) s$/, to: '{0} min {1} sec' },
    { re: /^aprox\. (.+)$/, to: 'about {0}' },
    { re: /^(.+) ocupados en «(.+)»$/, to: '{0} used in “{1}”' },
    { re: /^Hace (\d+) (minutos?|horas?|días?|semanas?|meses|mes)$/i, to: '{0} {1} ago' },
    { re: /^hace (\d+) (minutos?|horas?|días?|semanas?|meses|mes)$/i, to: '{0} {1} ago' },
    { re: /^(\d+) (minutos?|horas?|días?|semanas?) restantes?$/, to: '{0} {1} left' },
    { re: /^(\d[\d.,]*) listas públicas$/i, to: '{0} public playlists' },
    { re: /^(\d[\d.,]*) lista pública$/i, to: '{0} public playlist' },
    { re: /^(\d[\d.,]*) horas escuchadas$/i, to: '{0} hours listened' },
    { re: /^(\d[\d.,]*) hora escuchada$/i, to: '{0} hour listened' },
    { re: /^(\d[\d.,]*) min escuchados$/i, to: '{0} min listened' },
    { re: /^(\d[\d.,]*) min escuchado$/i, to: '{0} min listened' },
    { re: /^(\d[\d.,]*) participantes$/i, to: '{0} participants' },
    { re: /^(\d[\d.,]*) participante$/i, to: '{0} participant' },
    { re: /^y (\d[\d.,]*) canciones más$/i, to: 'and {0} more songs' },
    { re: /^y (\d[\d.,]*) canción más$/i, to: 'and {0} more song' },
    { re: /^(\d[\d.,]*) artistas$/i, to: '{0} artists' },
    { re: /^(\d[\d.,]*) artista$/i, to: '{0} artist' },
    { re: /^(\d[\d.,]*) álbumes$/i, to: '{0} albums' },
    { re: /^(\d[\d.,]*) álbum$/i, to: '{0} album' },
  );

  // French number & time patterns
  patternsFr.push(
    { re: /^(\d+) de (\d+)$/, to: '{0} sur {1}' },
    { re: /^(\d[\d.,]*) canciones$/, to: '{0} titres' },
    { re: /^(\d[\d.,]*) canción$/, to: '{0} titre' },
    { re: /^(\d[\d.,]*) canciones, (.+)$/, to: '{0} titres, {1}' },
    { re: /^(\d[\d.,]*) oyentes mensuales$/, to: '{0} auditeurs mensuels' },
    { re: /^(\d[\d.,]*) seguidores$/, to: '{0} abonnés' },
    { re: /^(\d[\d.,]*) me gusta$/i, to: '{0} j\'aime' },
    { re: /^(\d+) h (\d+) min$/, to: '{0} h {1} min' },
    { re: /^(\d+) min (\d+) s$/, to: '{0} min {1} s' },
    { re: /^aprox\. (.+)$/, to: 'environ {0}' },
    { re: /^(.+) ocupados en «(.+)»$/, to: '{0} occupés dans «{1}»' },
    { re: /^Hace (\d+) (minutos?|horas?|días?|semanas?|meses|mes)$/i, to: 'Il y a {0} {1}' },
    { re: /^hace (\d+) (minutos?|horas?|días?|semanas?|meses|mes)$/i, to: 'il y a {0} {1}' },
    { re: /^(\d+) (minutos?|horas?|días?|semanas?) restantes?$/, to: '{0} {1} restant(s)' },
    { re: /^(\d[\d.,]*) listas públicas$/i, to: '{0} playlists publiques' },
    { re: /^(\d[\d.,]*) lista pública$/i, to: '{0} playlist publique' },
    { re: /^(\d[\d.,]*) horas escuchadas$/i, to: '{0} heures écoutées' },
    { re: /^(\d[\d.,]*) hora escuchada$/i, to: '{0} heure écoutée' },
    { re: /^(\d[\d.,]*) min escuchados$/i, to: '{0} min écoutées' },
    { re: /^(\d[\d.,]*) min escuchado$/i, to: '{0} min écoutée' },
    { re: /^(\d[\d.,]*) participantes$/i, to: '{0} participants' },
    { re: /^(\d[\d.,]*) participante$/i, to: '{0} participant' },
    { re: /^y (\d[\d.,]*) canciones más$/i, to: 'et {0} titres de plus' },
    { re: /^y (\d[\d.,]*) canción más$/i, to: 'et {0} titre de plus' },
    { re: /^(\d[\d.,]*) artistas$/i, to: '{0} artistes' },
    { re: /^(\d[\d.,]*) artista$/i, to: '{0} artiste' },
    { re: /^(\d[\d.,]*) álbumes$/i, to: '{0} albums' },
    { re: /^(\d[\d.,]*) álbum$/i, to: '{0} album' },
  );
}

const UNIT_EN: Record<string, string> = {
  minuto: 'minute', minutos: 'minutes', hora: 'hour', horas: 'hours', día: 'day', días: 'days',
  semana: 'week', semanas: 'weeks', mes: 'month', meses: 'months',
};

const UNIT_FR: Record<string, string> = {
  minuto: 'minute', minutos: 'minutes', hora: 'heure', horas: 'heures', día: 'jour', días: 'jours',
  semana: 'semaine', semanas: 'semaines', mes: 'mois', meses: 'mois',
};

/** Translates a Spanish UI string to English or French, or returns null when not matched. */
export function translateText(text: string, targetLang: 'en' | 'fr'): string | null {
  build();
  const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(text);
  if (!m) return null;
  const core = m[2].replace(/\s+/g, ' ');
  if (!core || core.length > 400 || !/[A-Za-zÁÉÍÓÚáéíóúñÑ]/.test(core)) return null;

  const exactMap = targetLang === 'fr' ? exactFr : exactEn;
  const patternList = targetLang === 'fr' ? patternsFr : patternsEn;
  const unitMap = targetLang === 'fr' ? UNIT_FR : UNIT_EN;

  let out = exactMap.get(core);
  if (out === undefined) {
    for (const p of patternList) {
      const mm = p.re.exec(core);
      if (!mm) continue;
      out = p.to.replace(/\{(\d)\}/g, (_, i) => {
        const v = mm[Number(i) + 1] ?? '';
        const unit = unitMap[v.toLowerCase()];
        if (unit) return unit;
        return exactMap.get(v) ?? v;
      });
      break;
    }
  }

  if (out === undefined) {
    // Composite labels ("Playlist • 12 canciones", "Lista • Hecha para Ana")
    for (const sep of [' • ', ' · ', ' | ']) {
      if (!core.includes(sep)) continue;
      const parts = core.split(sep);
      let changed = false;
      const tr = parts.map((p) => {
        const t = translateText(p, targetLang);
        if (t !== null && t !== p) {
          changed = true;
          return t;
        }
        return p;
      });
      if (changed) {
        out = tr.join(sep);
        break;
      }
    }
  }

  if (out === undefined && core.endsWith('.')) {
    // The DJ's explanation is put together from known pieces: translate it whole or leave it alone
    const tr = core.split(/(, |: | (?=\(BPM estimado)|\.$)/).map((p, i) => {
      if (i % 2 || /^[\dAB →↔]*$/.test(p)) return p;
      const lower = p[0].toLowerCase() + p.slice(1);
      const t = translateText(p, targetLang) ?? translateText(lower, targetLang);
      return t && i === 0 ? t[0].toUpperCase() + t.slice(1) : t;
    });
    if (tr.length > 3 && !tr.includes(null)) out = tr.join('');
  }

  if (out === undefined) return null;
  return m[1] + out + m[3];
}

export function translateToEnglish(text: string): string | null {
  return translateText(text, 'en');
}

export function translateToFrench(text: string): string | null {
  return translateText(text, 'fr');
}

// ---------------------------------------------------------------------------
// DOM layer
// ---------------------------------------------------------------------------
const ATTRS = ['placeholder', 'title', 'aria-label'] as const;
const textOrig = new WeakMap<Text, string>();
const textSet = new WeakMap<Text, string>();
const attrOrig = new WeakMap<Element, Map<string, string>>();
const attrSet = new WeakMap<Element, Map<string, string>>();
let lang: Language = 'es';
let observer: MutationObserver | null = null;
let originalTitle: string | null = null;

function skipElement(el: Element | null): boolean {
  for (let e = el; e; e = e.parentElement) {
    const tag = e.tagName;
    if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'TEXTAREA' || tag === 'CODE' || tag === 'PRE') return true;
    if (e.getAttribute('translate') === 'no' || e.classList?.contains('notranslate')) return true;
    if ((e as HTMLElement).isContentEditable && e.getAttribute('contenteditable') === 'true') return true;
  }
  return false;
}

function processText(n: Text) {
  if (lang === 'es') return;
  const cur = n.data;
  if (textSet.get(n) === cur) return; // our own write
  textOrig.set(n, cur); // React reuses text nodes: whatever it writes is the new original
  textSet.delete(n);
  if (skipElement(n.parentElement)) return;
  const tr = translateText(cur, lang as 'en' | 'fr');
  if (tr !== null && tr !== cur) {
    textSet.set(n, tr);
    n.data = tr;
  }
}

function processAttrs(el: Element) {
  if (lang === 'es') return;
  for (const a of ATTRS) {
    const cur = el.getAttribute(a);
    if (cur === null) continue;
    const set = attrSet.get(el);
    if (set?.get(a) === cur) continue;
    let orig = attrOrig.get(el);
    if (!orig) attrOrig.set(el, (orig = new Map()));
    orig.set(a, cur);
    set?.delete(a);
    if (skipElement(el)) continue;
    const tr = translateText(cur, lang as 'en' | 'fr');
    if (tr !== null && tr !== cur) {
      let s = attrSet.get(el);
      if (!s) attrSet.set(el, (s = new Map()));
      s.set(a, tr);
      el.setAttribute(a, tr);
    }
  }
}

function walk(root: Node) {
  if (root.nodeType === Node.TEXT_NODE) {
    processText(root as Text);
    return;
  }
  if (root.nodeType !== Node.ELEMENT_NODE && root.nodeType !== Node.DOCUMENT_FRAGMENT_NODE) return;
  if (root.nodeType === Node.ELEMENT_NODE) processAttrs(root as Element);
  const tw = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  let n = tw.nextNode();
  while (n) {
    if (n.nodeType === Node.TEXT_NODE) processText(n as Text);
    else processAttrs(n as Element);
    n = tw.nextNode();
  }
}

function restoreAll() {
  const tw = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  let n = tw.nextNode();
  while (n) {
    if (n.nodeType === Node.TEXT_NODE) {
      const t = n as Text;
      const o = textOrig.get(t);
      if (o !== undefined && textSet.get(t) === t.data) {
        textSet.delete(t);
        t.data = o;
      }
    } else {
      const el = n as Element;
      const o = attrOrig.get(el);
      const s = attrSet.get(el);
      if (o && s) {
        for (const [a, v] of s) if (el.getAttribute(a) === v && o.has(a)) el.setAttribute(a, o.get(a)!);
        s.clear();
      }
    }
    n = tw.nextNode();
  }
}

function applyTitle() {
  if (originalTitle === null) originalTitle = document.title;
  if (lang === 'en' || lang === 'fr') {
    const tr = translateText(originalTitle, lang);
    if (tr) document.title = tr;
  } else if (originalTitle) {
    document.title = originalTitle;
  }
}

function setLanguage(next: Language) {
  if (next === lang) return;
  restoreAll();
  lang = next;
  document.documentElement.lang = next;
  if (next === 'en' || next === 'fr') {
    walk(document.body);
  }
  applyTitle();
}

/** Starts the live translator (idempotent). */
export function initDomTranslator() {
  if (typeof window === 'undefined' || typeof MutationObserver === 'undefined' || observer) return;
  build();
  observer = new MutationObserver((records) => {
    for (const r of records) {
      if (r.type === 'characterData') processText(r.target as Text);
      else if (r.type === 'attributes') processAttrs(r.target as Element);
      else r.addedNodes.forEach((n) => walk(n));
    }
  });
  const start = () => {
    observer!.observe(document.body, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
      attributeFilter: ATTRS as unknown as string[],
    });
    lang = 'es';
    setLanguage(useLanguageStore.getState().language);
  };
  if (document.body) start();
  else window.addEventListener('DOMContentLoaded', start, { once: true });
  useLanguageStore.subscribe((s) => setLanguage(s.language));
}
