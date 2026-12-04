import { usePlayerStore } from '../store/usePlayerStore';
import { showGlobalToast } from './globalToast';
import type { Track } from '../types/spotify';

interface SampleControllerState {
  activeCardKey: string | null;
  audio: HTMLAudioElement | null;
  timer: ReturnType<typeof setTimeout> | null;
  wasMainPlaying: boolean;
}

const sampleController: SampleControllerState = {
  activeCardKey: null,
  audio: null,
  timer: null,
  wasMainPlaying: false,
};
let sampleFadeTimer: ReturnType<typeof setInterval> | null = null;
const sampleListeners = new Set<() => void>();

function notifySampleListeners() {
  sampleListeners.forEach((fn) => {
    try {
      fn();
    } catch {}
  });
}

export function getActiveSampleKey(): string | null {
  return sampleController.activeCardKey;
}

export function subscribeSamplePreview(fn: () => void): () => void {
  sampleListeners.add(fn);
  return () => {
    sampleListeners.delete(fn);
  };
}

export function buildSampleCandidatesForTracks(tracks: Track[], startIdx = 0): string[] {
  const ordered =
    tracks.length > 0
      ? [...tracks.slice(startIdx), ...tracks.slice(0, startIdx)]
      : [];
  const urls: string[] = [];
  for (const t of ordered.slice(0, 4)) {
    const artist = t.artists?.[0]?.name || '';
    if (t.name) {
      urls.push(`/api/metadata?action=preview&title=${encodeURIComponent(t.name)}&artist=${encodeURIComponent(artist)}`);
    }
    if (t.preview_url && /^https?:\/\//i.test(t.preview_url)) {
      urls.push(t.preview_url);
    }
    if (t.name) {
      urls.push(`/api/audio?action=chunk&title=${encodeURIComponent(t.name)}&artist=${encodeURIComponent(artist)}`);
    }
  }
  return Array.from(new Set(urls));
}

export function stopActiveSamplePreview(restoreMainIfPaused = false) {
  if (sampleFadeTimer) {
    clearInterval(sampleFadeTimer);
    sampleFadeTimer = null;
  }
  if (sampleController.timer) {
    clearTimeout(sampleController.timer);
    sampleController.timer = null;
  }
  if (sampleController.audio) {
    try {
      sampleController.audio.pause();
      sampleController.audio.src = '';
    } catch {}
    sampleController.audio = null;
  }
  const shouldRestore = restoreMainIfPaused && sampleController.wasMainPlaying;
  sampleController.wasMainPlaying = false;
  sampleController.activeCardKey = null;
  notifySampleListeners();

  if (shouldRestore) {
    const player = usePlayerStore.getState();
    if (!player.isPlaying && player.currentTrack) {
      player.togglePlay();
    }
  }
}

export function startActiveSamplePreview(cardKey: string, candidates: string | string[]) {
  const urls = (Array.isArray(candidates) ? candidates : [candidates]).filter(Boolean);
  if (urls.length === 0) {
    showGlobalToast('No hay muestra disponible en esta lista');
    return;
  }

  stopActiveSamplePreview(false);

  const player = usePlayerStore.getState();
  const mainWasPlaying = player.isPlaying;
  if (mainWasPlaying) {
    player.togglePlay();
  }

  sampleController.activeCardKey = cardKey;
  sampleController.wasMainPlaying = mainWasPlaying;
  notifySampleListeners();

  const tryAt = (index: number) => {
    if (sampleController.activeCardKey !== cardKey) return;
    if (index >= urls.length) {
      stopActiveSamplePreview(mainWasPlaying);
      showGlobalToast('No hay muestra disponible para esta canción');
      return;
    }

    const url = urls[index];
    const audio = new Audio(url);
    audio.volume = 0.08;
    sampleController.audio = audio;

    let settled = false;
    const failNext = () => {
      if (settled || sampleController.activeCardKey !== cardKey) return;
      settled = true;
      try {
        audio.pause();
        audio.src = '';
      } catch {}
      tryAt(index + 1);
    };

    const startFadeIn = () => {
      if (sampleFadeTimer) clearInterval(sampleFadeTimer);
      sampleFadeTimer = setInterval(() => {
        if (!sampleController.audio || sampleController.audio !== audio) {
          if (sampleFadeTimer) clearInterval(sampleFadeTimer);
          return;
        }
        const nextVol = Math.min(0.85, audio.volume + 0.14);
        audio.volume = nextVol;
        if (nextVol >= 0.85 && sampleFadeTimer) {
          clearInterval(sampleFadeTimer);
          sampleFadeTimer = null;
        }
      }, 40);
    };

    audio.addEventListener(
      'playing',
      () => {
        settled = true;
        startFadeIn();
      },
      { once: true }
    );

    // For chunked full tracks (> 48s), start ~30s in so you hear the core of the song instead of intro silence
    audio.addEventListener(
      'loadedmetadata',
      () => {
        try {
          if (Number.isFinite(audio.duration) && audio.duration > 48 && url.includes('action=chunk')) {
            audio.currentTime = Math.min(30, audio.duration * 0.28);
          }
        } catch {}
      },
      { once: true }
    );

    audio.addEventListener('ended', () => {
      if (sampleController.activeCardKey === cardKey) stopActiveSamplePreview(true);
    });
    audio.addEventListener('error', failNext, { once: true });
    audio.addEventListener('timeupdate', () => {
      const cap = url.includes('action=chunk') && Number.isFinite(audio.duration) && audio.duration > 48 ? 60 : 30;
      if (audio.currentTime >= cap && sampleController.activeCardKey === cardKey) {
        stopActiveSamplePreview(true);
      }
    });

    if (sampleController.timer) clearTimeout(sampleController.timer);
    sampleController.timer = setTimeout(() => {
      if (sampleController.activeCardKey === cardKey) stopActiveSamplePreview(true);
    }, 30500);

    audio.play().catch(failNext);
  };

  tryAt(0);
}
