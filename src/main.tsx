import React from 'react';
import ReactDOM from 'react-dom/client';
import './index.css';
import App from './App.tsx';
import './utils/adaptiveLogo';
import { initDomTranslator } from './utils/domTranslator';
import { initNativeMedia } from './services/nativeMedia';
import { initNativeAudioFx } from './services/nativeAudioFx';
import { startSettingsSync, SETTINGS_SYNCED_EVENT } from './services/settingsSync';
import { useLanguageStore, initAutoLanguageDetection } from './utils/i18n';
import { EQ_CHANGED_EVENT } from './utils/eqSettings';
import { audioEngine } from './services/audioEngine';

// Ensure audioEngine is immediately available for native media / routine playback
if (typeof window !== 'undefined') {
  (window as any).__audioEngine = audioEngine;
}

// Whole-interface English/Spanish switch (Settings → Language)
initDomTranslator();
initAutoLanguageDetection();
// APK: Android Auto, playback notification, lock screen and car/Bluetooth controls
initNativeMedia();
// APK: real equalizer / DJ filters on the phone's audio output
initNativeAudioFx();
// Settings follow the Spotifree account (web <-> APK <-> other devices)
startSettingsSync();
window.addEventListener(SETTINGS_SYNCED_EVENT, (e) => {
  const v = ((e as CustomEvent).detail || {}) as Record<string, string | null>;
  const lang = v.spotifree_language;
  if (lang === 'en' || lang === 'es' || lang === 'fr') useLanguageStore.getState().setLanguage(lang);
  window.dispatchEvent(new Event(EQ_CHANGED_EVENT));
});

// APK launch animation (index.html): fades out once the first screen has painted
requestAnimationFrame(() =>
  requestAnimationFrame(() => {
    const wait = Math.max(0, 1100 - (Date.now() - ((window as any).__sfSplashStart || Date.now())));
    setTimeout(() => (window as any).__sfHideSplash?.(), wait);
  })
);
console.log('Spotifree: main.tsx mounting root...');
const rootElement = document.getElementById('root');
if (rootElement) {
  ReactDOM.createRoot(rootElement).render(
    <React.StrictMode>
      <App />
    </React.StrictMode>
  );
}

// ─── PWA Install Prompt Capture ───────────────────────────────────────────────
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  (window as any).__pwaInstallPrompt = e;
  window.dispatchEvent(new Event('spotifree-can-install'));
});

// ─── Service Worker & Background Audio ───────────────────────────────────────
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js', { scope: '/' })
      .then((reg) => {
        console.log('[SW] Registered, scope:', reg.scope);
        // Actively check for Service Worker updates so visitors never get stuck on stale bundles
        reg.update().catch(() => {});

        const cacheActiveShellAssets = () => {
          try {
            const ctrl = navigator.serviceWorker.controller || reg.active;
            if (!ctrl) return;
            const urls = new Set<string>(['/', '/offline.html', '/manifest.webmanifest', '/favicon.svg', '/icon-192.png']);
            document.querySelectorAll('script[src], link[rel="stylesheet"][href], link[rel="modulepreload"][href]').forEach((el) => {
              const raw = el.getAttribute('src') || el.getAttribute('href') || '';
              try {
                const u = new URL(raw, window.location.origin);
                if (u.origin === window.location.origin) urls.add(u.pathname + u.search);
              } catch {}
            });
            ctrl.postMessage({ type: 'CACHE_URLS', urls: Array.from(urls) });
          } catch {}
        };
        cacheActiveShellAssets();
        setTimeout(cacheActiveShellAssets, 3000);

        // Periodically ping SW to keep it alive while audio is playing
        setInterval(() => {
          if (navigator.serviceWorker.controller) {
            navigator.serviceWorker.controller.postMessage({ type: 'KEEP_ALIVE' });
          }
        }, 20000);
      })
      .catch((err) => {
        console.warn('[SW] Registration failed:', err);
      });

    // Flush custom playback queue immediately if an updated Service Worker takes control
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      try {
        (window as any).__spotifreeFlushLocalQueue?.();
      } catch {}
    });

    // Listen for messages from the Service Worker
    navigator.serviceWorker.addEventListener('message', (event) => {
      if (!event.data) return;

      if (event.data.type === 'AUDIO_KEEPALIVE_TICK') {
        // SW is telling us to check & resume audio if it was suspended in background
        try {
          const engine = (window as any).__audioEngine;
          if (!engine) return;

          // Import player store state to check if we should be playing
          import('./store/usePlayerStore').then(({ usePlayerStore }) => {
            const { isPlaying } = usePlayerStore.getState();
            if (!isPlaying) return;

            if (engine.activeEngine === 'html5' && engine.audio && engine.audio.paused && !engine.isExplicitlyPaused) {
              engine.audio.play().catch(() => {});
              if ('mediaSession' in navigator) {
                navigator.mediaSession.playbackState = 'playing';
              }
              return;
            }

            if (engine.ytPlayer) {
              try {
                const ytState = typeof engine.ytPlayer.getPlayerState === 'function'
                  ? engine.ytPlayer.getPlayerState() : -1;
                // If YT player got paused by browser (state 2) or unstarted (-1), resume it
                if (ytState === 2 || ytState === -1) {
                  console.log('[SW Tick] Resuming audio that was suspended in background');
                  engine.ytPlayer.playVideo();
                }
                // Ensure not muted
                if (typeof engine.ytPlayer.unMute === 'function') {
                  engine.ytPlayer.unMute();
                  const { volume, isMuted } = usePlayerStore.getState();
                  if (typeof engine.applyCurrentVolume === 'function') {
                    engine.applyCurrentVolume();
                  } else if (!isMuted) {
                    engine.ytPlayer.setVolume(Math.round(volume * 100));
                  }
                }
                // Re-signal MediaSession
                if ('mediaSession' in navigator) {
                  navigator.mediaSession.playbackState = 'playing';
                }
              } catch {}
            }
          }).catch(() => {});
        } catch {}
      }
    });
  });
}

// ─── Notify Service Worker of audio playback state ───────────────────────────
// Hook into audioEngine events after it's created (module loads asynchronously)
function notifySwAudioState(playing: boolean) {
  if (!('serviceWorker' in navigator) || !navigator.serviceWorker.controller) return;
  try {
    navigator.serviceWorker.controller.postMessage({
      type: playing ? 'AUDIO_PLAYING' : 'AUDIO_PAUSED',
    });
  } catch {}
}

// Attach to the audioEngine singleton once it's available
function attachSwNotifier() {
  const engine = (window as any).__audioEngine;
  if (!engine) {
    setTimeout(attachSwNotifier, 500);
    return;
  }

  // Patch togglePlay / pause / resume / playTrack to notify SW
  const origToggle = engine.togglePlay.bind(engine);
  engine.togglePlay = function () {
    origToggle();
    // State changes asynchronously, check after brief delay
    setTimeout(() => {
      import('./store/usePlayerStore').then(({ usePlayerStore }) => {
        notifySwAudioState(usePlayerStore.getState().isPlaying);
      }).catch(() => {});
    }, 200);
  };

  const origPlayTrack = engine.playTrack.bind(engine);
  engine.playTrack = async function (...args: any[]) {
    await origPlayTrack(...args);
    notifySwAudioState(true);
  };

  const origPause = engine.pause.bind(engine);
  engine.pause = function () {
    origPause();
    notifySwAudioState(false);
  };

  const origResume = engine.resume.bind(engine);
  engine.resume = function () {
    origResume();
    notifySwAudioState(true);
  };
}

// Start attaching once page is loaded
if (typeof window !== 'undefined') {
  window.addEventListener('load', () => {
    setTimeout(attachSwNotifier, 1000);
  });
}
