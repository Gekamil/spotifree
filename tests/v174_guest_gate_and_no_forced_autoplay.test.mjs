import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

describe('v174: Guest Placement, Unauthenticated Gating, and No Forced Autoplay Across Devices', () => {
  const desktopHomeViewSource = fs.readFileSync(path.resolve('src/components/desktop/DesktopHomeView.tsx'), 'utf8');
  const loginModalSource = fs.readFileSync(path.resolve('src/components/desktop/LoginModal.tsx'), 'utf8');
  const desktopLayoutSource = fs.readFileSync(path.resolve('src/components/desktop/DesktopLayout.tsx'), 'utf8');
  const desktopTopNavSource = fs.readFileSync(path.resolve('src/components/desktop/DesktopTopNav.tsx'), 'utf8');
  const desktopPlayerSource = fs.readFileSync(path.resolve('src/components/desktop/DesktopPlayer.tsx'), 'utf8');
  const mobileHeaderSource = fs.readFileSync(path.resolve('src/components/mobile/MobileHeader.tsx'), 'utf8');
  const mobileLayoutSource = fs.readFileSync(path.resolve('src/components/mobile/MobileLayout.tsx'), 'utf8');
  const audioControllerSource = fs.readFileSync(path.resolve('src/components/common/AudioController.tsx'), 'utf8');
  const audioEngineSource = fs.readFileSync(path.resolve('src/services/audioEngine.ts'), 'utf8');

  it('1. Strict Zero-Emoji Rule: No emojis anywhere in modified code, tests or comments', () => {
    const emojiRegex = /[\u{1F300}-\u{1F9FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{1F1E6}-\u{1F1FF}]/u;
    assert.strictEqual(emojiRegex.test(desktopHomeViewSource), false, 'DesktopHomeView must not contain emojis');
    assert.strictEqual(emojiRegex.test(loginModalSource), false, 'LoginModal must not contain emojis');
    assert.strictEqual(emojiRegex.test(desktopLayoutSource), false, 'DesktopLayout must not contain emojis');
    assert.strictEqual(emojiRegex.test(desktopTopNavSource), false, 'DesktopTopNav must not contain emojis');
    assert.strictEqual(emojiRegex.test(desktopPlayerSource), false, 'DesktopPlayer must not contain emojis');
    assert.strictEqual(emojiRegex.test(mobileHeaderSource), false, 'MobileHeader must not contain emojis');
    assert.strictEqual(emojiRegex.test(mobileLayoutSource), false, 'MobileLayout must not contain emojis');
    assert.strictEqual(emojiRegex.test(audioControllerSource), false, 'AudioController must not contain emojis');
    assert.strictEqual(emojiRegex.test(audioEngineSource), false, 'audioEngine must not contain emojis');
  });

  it('2. Button Placement: White Entrar como invitado button located right below green button', () => {
    assert.ok(
      desktopHomeViewSource.includes('Iniciar sesión o registrarse'),
      'DesktopHomeView must have Iniciar sesion o registrarse green button'
    );
    assert.ok(
      desktopHomeViewSource.includes('Entrar como invitado'),
      'DesktopHomeView must have Entrar como invitado button'
    );
    assert.ok(
      desktopHomeViewSource.includes('bg-white') && desktopHomeViewSource.includes('loginAsGuest()'),
      'DesktopHomeView Entrar como invitado button must be white pill calling loginAsGuest()'
    );

    // Verify order: Iniciar sesion o registrarse comes first, then Entrar como invitado
    const greenIdx = desktopHomeViewSource.indexOf('Iniciar sesión o registrarse');
    const guestIdx = desktopHomeViewSource.indexOf('Entrar como invitado');
    assert.ok(greenIdx !== -1 && guestIdx !== -1 && greenIdx < guestIdx, 'Green button must appear above white guest button');
  });

  it('3. Exclusive Placement: Guest button is NOT in LoginModal (only on hero landing screen)', () => {
    assert.strictEqual(
      loginModalSource.includes('Continuar como invitado') || loginModalSource.includes('Entrar como invitado'),
      false,
      'LoginModal must not contain guest button'
    );
    assert.strictEqual(
      loginModalSource.includes('loginAsGuest'),
      false,
      'LoginModal must not import or call loginAsGuest'
    );
  });

  it('4. Strict Unauthenticated Gating: Clicks on app elements redirect/prompt login', () => {
    // Desktop layout tab bounce
    assert.ok(
      desktopLayoutSource.includes("setActiveMainTab('home');") &&
      desktopLayoutSource.includes("useUIStore.getState().openLoginModal();"),
      'DesktopLayout must reset tab to home and open login modal if unauthenticated'
    );

    // Desktop top nav gating
    assert.ok(
      desktopTopNavSource.includes('if (!isAuthenticated)') &&
      desktopTopNavSource.includes('setIsNotificationsOpen(true);'),
      'Notifications button must be gated behind isAuthenticated'
    );
    assert.ok(
      desktopTopNavSource.includes('if (!isAuthenticated)') &&
      desktopTopNavSource.includes("toggleRightSidebar('friends')"),
      'Friends button must be gated behind isAuthenticated'
    );

    // Desktop player gating
    assert.ok(
      desktopPlayerSource.includes('handleTogglePlay') &&
      desktopPlayerSource.includes('openLoginModal()'),
      'DesktopPlayer play button must be gated behind isAuthenticated'
    );

    // Mobile header avatar gating
    assert.ok(
      mobileHeaderSource.includes('handleAvatarClick') &&
      mobileHeaderSource.includes('openLoginModal()'),
      'MobileHeader avatar button must be gated behind isAuthenticated'
    );
  });

  it('5. No Forced Autoplay: System interruptions and device switches do not force resume playback', () => {
    // AudioController does not have auto-resumption on focus/visibility/timer
    assert.strictEqual(
      audioControllerSource.includes('handleResumeFromInterruption'),
      false,
      'AudioController must not auto-resume from interruption on window focus or visibility'
    );
    assert.strictEqual(
      audioControllerSource.includes('recoverFromSystemInterruption()'),
      false,
      'AudioController must not call recoverFromSystemInterruption on interval or focus'
    );

    // Audio engine leaves playback paused
    assert.ok(
      audioEngineSource.includes('public recoverFromSystemInterruption()'),
      'audioEngine must implement recoverFromSystemInterruption'
    );
    assert.ok(
      audioEngineSource.includes('public markInterruptedBySystem()'),
      'audioEngine must implement markInterruptedBySystem'
    );
    assert.strictEqual(
      audioEngineSource.includes('this.wasPlayingBeforeInterruption = false;\n    this.interruptionTimestamp = 0;\n    this.resume();'),
      false,
      'recoverFromSystemInterruption must not force this.resume()'
    );
  });
});
