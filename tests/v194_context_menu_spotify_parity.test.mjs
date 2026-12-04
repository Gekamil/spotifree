import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const contextMenuPath = path.join(ROOT, 'src', 'components', 'desktop', 'ContextMenu.tsx');
const rightSidebarPath = path.join(ROOT, 'src', 'components', 'desktop', 'DesktopRightSidebar.tsx');
const selfPath = path.join(ROOT, 'tests', 'v194_context_menu_spotify_parity.test.mjs');

const EMOJI_REGEX = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;

test('Zero-Emoji Rule enforced across ContextMenu, DesktopRightSidebar, and v194 test', () => {
  for (const fp of [contextMenuPath, rightSidebarPath, selfPath]) {
    const content = fs.readFileSync(fp, 'utf8');
    assert.equal(EMOJI_REGEX.test(content), false, `Found disallowed emoji in ${path.basename(fp)}`);
  }
});

test('ContextMenu track view matches Spotify desktop width, grouping, labels, and shortcuts without text wrapping', () => {
  const content = fs.readFileSync(contextMenuPath, 'utf8');

  assert.ok(content.includes('w-[286px]'), 'Context menu must use wider 286px container to avoid wrapped labels');
  assert.ok(content.includes('whitespace-nowrap'), 'Menu labels must use whitespace-nowrap');
  assert.ok(content.includes('from-[#450af5] to-[#c4efd9]'), 'Liked Songs gradient badge must be present');

  for (const label of [
    'Añadir a lista',
    'Añadir a Canciones que te gustan',
    'Quitar de Canciones que te gustan',
    'Añadir a la cola',
    'Excluir de tu perfil de gustos',
    'Ir a radio de la canción',
    'Ir al artista',
    'Ir al álbum',
    'Ver créditos',
    'Ocultar Canvas',
    'Mostrar Canvas',
    'Compartir',
    'Copiar enlace',
    'Compartir en stories',
    'Descargar',
    'Cambiar fuente de audio',
  ]) {
    assert.ok(content.includes(label), `Track context menu must include "${label}"`);
  }

  for (const shortcut of ['>P<', '>L<', '>Q<', '>R<', '>Alt A<', '>A<', '>S<']) {
    assert.ok(content.includes(shortcut), `Shortcut hint ${shortcut} must be present`);
  }
});

test('DesktopRightSidebar wires Canvas visibility preference event and 286px context menu alignment', () => {
  const sidebar = fs.readFileSync(rightSidebarPath, 'utf8');
  assert.ok(sidebar.includes('spotifree:canvas-visibility-changed'), 'Must react to canvas visibility toggle from ContextMenu');
  assert.ok(sidebar.includes('spotifree_hide_canvas'), 'Must read persisted spotifree_hide_canvas setting');
  assert.ok(sidebar.includes('r.right - 286'), 'NPV 3-dots trigger must align context menu to 286px width');
});
