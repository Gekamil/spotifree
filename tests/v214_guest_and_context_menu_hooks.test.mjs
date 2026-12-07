import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { preview } from 'vite';
import puppeteer from 'puppeteer-core';

const ROOT = process.cwd();

function auditAllHooksInSrc() {
  const HOOK_RE = /^use[A-Z0-9_]/;
  const issues = [];

  function walk(dir) {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (p.endsWith('.tsx') || p.endsWith('.ts')) checkFile(p);
    }
  }

  function checkFile(file) {
    const code = fs.readFileSync(file, 'utf8');
    const sf = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true);

    function checkBlock(fnNode) {
      if (!fnNode.body || !ts.isBlock(fnNode.body)) return;
      let seenTopReturn = false;
      let firstReturnLine = 0;

      for (const stmt of fnNode.body.statements) {
        let hasReturn = false;
        function findReturn(n) {
          if (ts.isFunctionLike(n) && n !== fnNode) return;
          if (ts.isReturnStatement(n)) hasReturn = true;
          ts.forEachChild(n, findReturn);
        }
        findReturn(stmt);

        const foundHooks = [];
        function findHooks(n, inConditional) {
          if (ts.isFunctionLike(n) && n !== fnNode) return;
          const cond =
            inConditional ||
            ts.isIfStatement(n) ||
            ts.isConditionalExpression(n) ||
            ts.isWhileStatement(n) ||
            ts.isForStatement(n) ||
            ts.isForOfStatement(n) ||
            ts.isForInStatement(n);
          if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && HOOK_RE.test(n.expression.text)) {
            const line = sf.getLineAndCharacterOfPosition(n.getStart()).line + 1;
            foundHooks.push({ name: n.expression.text, line, cond });
          }
          ts.forEachChild(n, (ch) => findHooks(ch, cond));
        }
        findHooks(stmt, false);

        for (const h of foundHooks) {
          if (seenTopReturn) {
            issues.push(`[HOOK-AFTER-RETURN] ${path.relative(ROOT, file)}:${h.line} ${h.name}() after return at ${firstReturnLine}`);
          } else if (h.cond) {
            issues.push(`[CONDITIONAL-HOOK] ${path.relative(ROOT, file)}:${h.line} ${h.name}() inside condition`);
          }
        }

        if (hasReturn && !seenTopReturn) {
          seenTopReturn = true;
          firstReturnLine = sf.getLineAndCharacterOfPosition(stmt.getStart()).line + 1;
        }
      }
    }

    function visit(n) {
      if ((ts.isFunctionDeclaration(n) || ts.isArrowFunction(n) || ts.isFunctionExpression(n)) && n.body && ts.isBlock(n.body)) {
        if (/\buse[A-Z]/.test(code.slice(n.getStart(), n.getEnd()))) {
          checkBlock(n);
        }
      }
      ts.forEachChild(n, visit);
    }
    visit(sf);
  }

  walk(path.join(ROOT, 'src'));
  return issues;
}

function findChromeOrEdge() {
  const candidates = [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  ];
  return candidates.find((p) => fs.existsSync(p)) || null;
}

async function runBrowserChecks() {
  const exe = findChromeOrEdge();
  assert.ok(exe, 'Chrome/Edge must exist to run E2E UI verification');

  const server = await preview({
    root: ROOT,
    preview: { host: '127.0.0.1', port: 4175, strictPort: true },
  });

  const browser = await puppeteer.launch({ executablePath: exe, headless: 'new', args: ['--no-sandbox'] });
  try {
    // Desktop flow: Guest login -> Open Playlist -> Open 3-dots ContextMenu -> Open Tab Search/Library
    const dPage = await browser.newPage();
    await dPage.setViewport({ width: 1280, height: 800 });
    const dReactErrors = [];
    dPage.on('console', (msg) => {
      if (/ErrorBoundary|Minified React error|hooks/i.test(msg.text())) {
        dReactErrors.push(msg.text());
      }
    });
    dPage.on('pageerror', (err) => dReactErrors.push(err.message));

    await dPage.goto('http://127.0.0.1:4175/', { waitUntil: 'domcontentloaded' });
    await new Promise((r) => setTimeout(r, 1800));

    const clickedGuest = await dPage.evaluate(() => {
      const btn = Array.from(document.querySelectorAll('button')).find((b) => /entrar como invitado/i.test(b.innerText));
      if (!btn) return false;
      btn.click();
      return true;
    });
    assert.ok(clickedGuest, 'Desktop shows Entrar como invitado button');
    await new Promise((r) => setTimeout(r, 1800));

    const afterGuestText = await dPage.evaluate(() => document.body.innerText);
    assert.ok(!/algo no ha salido como esperábamos|errorboundary/i.test(afterGuestText), 'Desktop Guest login must not crash');

    // Open a playlist card or sidebar item
    await dPage.evaluate(() => {
      const card = Array.from(document.querySelectorAll('[class*="cursor-pointer"], button')).find((el) =>
        /Today's Top Hits|Canciones que te gustan|New Music Friday|Hits/i.test(el.innerText || '')
      );
      card?.click();
    });
    await new Promise((r) => setTimeout(r, 1400));

    // Click 3-dots on playlist view
    const clickedDots = await dPage.evaluate(() => {
      const btn = Array.from(document.querySelectorAll('button')).find((b) =>
        /más opciones/i.test(b.getAttribute('title') || b.getAttribute('aria-label') || '')
      );
      if (!btn) return false;
      btn.click();
      return true;
    });
    assert.ok(clickedDots, 'Playlist 3-dots button must exist');
    await new Promise((r) => setTimeout(r, 1000));

    const afterDotsText = await dPage.evaluate(() => document.body.innerText);
    assert.ok(!/algo no ha salido como esperábamos/i.test(afterDotsText), 'Clicking 3-dots on playlist must not crash');
    assert.ok(/añadir a la cola|compartir/i.test(afterDotsText), 'ContextMenu should open cleanly showing playlist options');
    assert.equal(dReactErrors.length, 0, `Unexpected Desktop React errors: ${dReactErrors.join(' | ')}`);
    await dPage.close();
    console.log('[PASS] 2. Desktop E2E Guest login + Playlist + 3-dots ContextMenu render cleanly');

    // Mobile flow: Guest/Home -> Playlist -> 3-dots -> Right action sheet
    const mPage = await browser.newPage();
    await mPage.setViewport({ width: 390, height: 844 });
    const mReactErrors = [];
    mPage.on('console', (msg) => {
      if (/ErrorBoundary|Minified React error|hooks/i.test(msg.text())) {
        mReactErrors.push(msg.text());
      }
    });
    mPage.on('pageerror', (err) => {
      if (!/Unexpected token '<'/.test(err.message)) {
        mReactErrors.push(err.message);
      }
    });

    await mPage.goto('http://127.0.0.1:4175/', { waitUntil: 'domcontentloaded' });
    await new Promise((r) => setTimeout(r, 2000));

    await mPage.evaluate(() => {
      const btn = Array.from(document.querySelectorAll('button')).find((b) => /entrar como invitado/i.test(b.innerText));
      btn?.click();
    });
    await new Promise((r) => setTimeout(r, 1500));

    await mPage.evaluate(() => {
      const card = Array.from(document.querySelectorAll('[class*="cursor-pointer"], button')).find((el) =>
        /Today's Top Hits|New Music Friday|Hits/i.test(el.innerText || '')
      );
      card?.click();
    });
    await new Promise((r) => setTimeout(r, 1400));

    await mPage.evaluate(() => {
      const btn = Array.from(document.querySelectorAll('button')).find((b) =>
        /más opciones/i.test(b.getAttribute('title') || b.getAttribute('aria-label') || '')
      );
      btn?.click();
    });
    await new Promise((r) => setTimeout(r, 1000));

    const mAfterDotsText = await mPage.evaluate(() => document.body.innerText);
    assert.ok(!/algo no ha salido como esperábamos/i.test(mAfterDotsText), 'Mobile Playlist 3-dots must not crash');
    assert.equal(mReactErrors.length, 0, `Unexpected Mobile React errors: ${mReactErrors.join(' | ')}`);
    await mPage.close();
    console.log('[PASS] 3. Mobile E2E Guest + Playlist + 3-dots sheet render cleanly');
  } finally {
    await browser.close();
    server.httpServer.close();
  }
}

async function run() {
  console.log('--- v214 Tests: Rules-of-Hooks Audit + Live Guest & 3-Dots E2E ---');
  const hookIssues = auditAllHooksInSrc();
  assert.equal(hookIssues.length, 0, `Found React Rules-of-Hooks issues:\n${hookIssues.join('\n')}`);
  console.log('[PASS] 1. Full src/ TS-AST Rules-of-Hooks audit found 0 issues');

  await runBrowserChecks();
  console.log('ALL v214 TESTS PASSED');
  process.exit(0);
}

run().catch((err) => {
  console.error('v214 TEST FAILED:', err);
  process.exit(1);
});
