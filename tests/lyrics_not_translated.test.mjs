// Lyrics must stay in their own language, and UI labels must never come out half translated.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { build } from 'vite';

const { output } = await build({ configFile: false, logLevel: 'error', build: { ssr: 'src/utils/domTranslator.ts', write: false }, ssr: { noExternal: true } });
const { translateText } = await import('data:text/javascript;base64,' + Buffer.from(output[0].code).toString('base64'));

for (const lang of ['en', 'fr']) assert.equal(translateText('Noche de verano en Madrid', lang), null);
assert.equal(translateText('2 de 10', 'en'), '2 of 10');
assert.equal(translateText('2 de 10', 'fr'), '2 sur 10');
assert.equal(translateText('En directo · 3 personas', 'en'), 'Live · 3 people');

const labels = ['Estadísticas de escucha', 'Seleccionar dispositivo de audio', 'Editar', 'Ordenar', 'Fundido', 'Mezcla', 'En directo · 1 persona', 'En directo · 3 personas', 'Eventos en directo', 'Urbano latino', 'Buscando...', 'Buscando…', 'Remixes y Leaks', 'Remixes y Leaks (17)', 'Remixes, Slowed e Inéditas', 'Sincronizar', 'Convertir fotos a banners', 'Negro', 'Clásico', '20 aniversario', 'Configuración y privacidad', 'Escuchar con', 'amigos', 'Actividad', 'Compartiendo', 'Novedad', 'Salir del modo invitado', 'Abrir perfil y configuración', 'Actualizar recomendaciones', 'Crear cuenta o Iniciar sesión', 'Sincroniza tus listas y canciones', 'Escuchar muestra de la lista', 'El DJ está hablando', 'Cambiar rollo', 'No me interesa', 'Ir al álbum'];
assert.equal(translateText('«RapCaviar»: 50 de 50 canciones encontradas', 'en'), '“RapCaviar”: 50 of 50 songs found');
const untranslated = labels.filter((label) => !translateText(label, 'en'));
assert.deepEqual(untranslated, [], 'labels without English');

// Every place that prints a lyric line or word is marked translate="no".
for (const [file, lyric] of [
  ['mobile/LyricsFullscreen', 'data-fl-line={idx}'],
  ['desktop/PlayerExtras', 'data-pip-line={i}'],
]) {
  const source = fs.readFileSync(`src/components/${file}.tsx`, 'utf8');
  const at = source.indexOf(lyric);
  assert.ok(at > 0 && source.slice(at - 120, at + 120).includes('translate="no"'), `${file}: ${lyric}`);
}
for (const file of ['mobile/MobileNowPlayingModal', 'desktop/DesktopRightSidebar']) {
  const source = fs.readFileSync(`src/components/${file}.tsx`, 'utf8');
  assert.ok(!source.includes('<span>{line.text}</span>'), file);
  assert.match(source, /key=\{`m?w-\$\{idx\}-\$\{wIdx\}`\}\s+translate="no"/, `${file}: karaoke words`);
}
console.log('lyrics_not_translated: OK');
