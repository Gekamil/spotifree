import assert from 'node:assert';
import fs from 'node:fs';

// Every visible text of the install page has its English version next to it
const html = fs.readFileSync(new URL('../public/instalar.html', import.meta.url), 'utf8');
const body = html.slice(html.indexOf('<body>'), html.indexOf('<script>')).replace(/<!--[\s\S]*?-->/g, '').replace(/<svg[\s\S]*?<\/svg>/g, '');
const spanish = body.replace(/<(\w+)[^>]* data-en='[^']*'[^>]*>[\s\S]*?<\/\1>/g, '').replace(/<[^>]+>/g, '\n').split('\n').map((s) => s.trim()).filter(Boolean);
assert.deepStrictEqual([...new Set(spanish)].sort(), ['Android', 'Android Auto', 'Spotifree', 'iPhone'], 'text without an English version');
for (const [, en] of body.matchAll(/data-en='([^']*)'/g)) assert.ok(!/[áéíóúñ¿¡]/i.test(en), 'Spanish left in: ' + en);
assert.ok(/data-en='[^']*id="apk-alt"/.test(body), 'the alternative link keeps its id in English');
console.log('OK install_page_english');
