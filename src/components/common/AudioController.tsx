import React, { useEffect, useRef } from 'react';
import { App as CapApp } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import { usePlayerStore, registerMediaSessionHandlers } from '../../store/usePlayerStore';
import { audioEngine } from '../../services/audioEngine';
import { isExternalAudioActiveNative, isNativeMediaAvailable } from '../../services/nativeMedia';

/**
 * Universal Headless Audio Coordinator
 * Coordinates play, pause, queue progression, next/prev tracks, volume, and mobile MediaSession.
 */
export const AudioController: React.FC = () => {
  const currentTrack = usePlayerStore((s) => s.currentTrack);
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const volume = usePlayerStore((s) => s.volume);
  const isMuted = usePlayerStore((s) => s.isMuted);
  const queue = usePlayerStore((s) => s.queue);

  const lastTrackIdRef = useRef<string | null>(null);

  // 1. Ensure window.__audioEngine and window.__usePlayerStore are available globally
  useEffect(() => {
    if (typeof window !== 'undefined') {
      (window as any).__audioEngine = audioEngine;
      (window as any).__usePlayerStore = usePlayerStore;
    }
  }, []);

  // 2. Play track when currentTrack changes (Desktop + Mobile parity)
  useEffect(() => {
    if (!currentTrack) {
      lastTrackIdRef.current = null;
      return;
    }
    const cleanCurrent = (currentTrack.id || '').replace(/^spotify:track:/i, '').split('?')[0].trim();
    if (lastTrackIdRef.current === cleanCurrent) return;
    lastTrackIdRef.current = cleanCurrent;

    // Restored or hydrated paused session (e.g. from another device or reload): keep paused at saved progressMs
    if (!isPlaying) return;

    const artistName = currentTrack.artists?.[0]?.name || '';
    const query = `${currentTrack.name} ${artistName}`.trim();
    const cleanEngine = (audioEngine.getCurrentTrackId() || '').replace(/^spotify:track:/i, '').split('?')[0].trim();

    if (cleanEngine !== cleanCurrent) {
      audioEngine.playTrack(currentTrack.id, query, 0);
    }

    // Preload next track in queue for instant zero-latency transitions
    if (queue && queue.length > 0) {
      const currentIndex = queue.findIndex((t) => t.id === currentTrack.id);
      if (currentIndex !== -1 && currentIndex < queue.length - 1) {
        const next = queue[currentIndex + 1];
        if (next) {
          const nextArtist = next.artists?.[0]?.name || '';
          audioEngine.preloadTrack(next.id, `${next.name} ${nextArtist}`.trim());
        }
      }
    }
  }, [currentTrack, queue, isPlaying]);

  // 2b. When the queue order changes (shuffle toggled, smart shuffle inserts, reorder), make sure the
  // song preloaded for the next crossfade is the real next one (fixes crossfade in shuffle mode)
  const shuffleVersion = usePlayerStore((s) => s.shuffleVersion);
  const repeatMode = usePlayerStore((s) => s.repeatMode);
  useEffect(() => {
    const t = window.setTimeout(() => {
      try {
        audioEngine.refreshPreloadForQueueChange();
      } catch {}
    }, 300);
    return () => window.clearTimeout(t);
  }, [queue, shuffleVersion, repeatMode]);

  // 3. Keep volume and mute synchronized
  useEffect(() => {
    audioEngine.setVolume(isMuted ? 0 : volume);
    audioEngine.setMuted(isMuted);
  }, [volume, isMuted]);

  // 4. Ensure MediaSession handlers are registered without destructive cleanup
  useEffect(() => {
    registerMediaSessionHandlers();
  }, []);

  // 5. Automatic recovery from external audio interruptions (WhatsApp voice notes, calls, car comms)
  useEffect(() => {
    let removeCapAppListener: (() => void) | null = null;
    let cancelled = false;

    const handleResumeFromInterruption = async () => {
      if (cancelled || !audioEngine.wasPlayingBeforeInterruption) return;
      if (isNativeMediaAvailable()) {
        const stillBusy = await isExternalAudioActiveNative().catch(() => false);
        if (stillBusy || cancelled || !audioEngine.wasPlayingBeforeInterruption) return;
      }
      setTimeout(async () => {
        if (cancelled || !audioEngine.wasPlayingBeforeInterruption) return;
        if (isNativeMediaAvailable()) {
          const stillBusy = await isExternalAudioActiveNative().catch(() => false);
          if (stillBusy) return;
        }
        audioEngine.recoverFromSystemInterruption();
      }, 350);
    };

    const handleVisibilityChange = () => {
      if (!document.hidden) {
        void handleResumeFromInterruption();
      }
    };

    if (typeof window !== 'undefined') {
      window.addEventListener('focus', handleResumeFromInterruption);
      window.addEventListener('pageshow', handleResumeFromInterruption);
      document.addEventListener('visibilitychange', handleVisibilityChange);
    }

    try {
      if (Capacitor.isPluginAvailable('App')) {
        CapApp.addListener('appStateChange', ({ isActive }) => {
          if (isActive) {
            void handleResumeFromInterruption();
          }
          // When !isActive (app minimized/backgrounded), do NOT pause audio.
          // Native background playback and carrier continue playing like Spotify.
        }).then((h) => {
          removeCapAppListener = () => h.remove();
        }).catch(() => {});
      }
    } catch {}

    // Native fallback check: ONLY recover once Android confirms external audio has finished
    // (never interrupt a long WhatsApp voice note or phone call with a blind 2.5s resume)
    const interval = setInterval(() => {
      if (!audioEngine.wasPlayingBeforeInterruption) return;
      const timeSince = Date.now() - audioEngine.interruptionTimestamp;
      if (isNativeMediaAvailable()) {
        if (timeSince > 1500) {
          void handleResumeFromInterruption();
        }
      } else if (!document.hidden && timeSince > 2500) {
        audioEngine.recoverFromSystemInterruption();
      }
    }, 1500);

    return () => {
      cancelled = true;
      clearInterval(interval);
      removeCapAppListener?.();
      if (typeof window !== 'undefined') {
        window.removeEventListener('focus', handleResumeFromInterruption);
        window.removeEventListener('pageshow', handleResumeFromInterruption);
        document.removeEventListener('visibilitychange', handleVisibilityChange);
      }
    };
  }, []);

  return null;
};
