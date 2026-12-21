import { Capacitor } from '@capacitor/core';
import { App as CapApp } from '@capacitor/app';
import type { Track } from '../types/spotify';
import { usePlayerStore, sanitizeTrack, hydrateTrackCoverSync } from '../store/usePlayerStore';
import { saveLastPlaybackToFirestore, slimPlaybackSnapshotForCloud } from './firebase';
import { getActiveUserId } from '../utils/userStorage';
import { saveNativePlaybackBackup, getNativePlaybackBackup, isNativeMediaAvailable } from './nativeMedia';

export interface SyncedDJState {
  isDJModeActive: boolean;
  currentSetTitle: string;
  activeSegmentId: string | null;
  djTracks: Track[];
}

export interface SyncedPlaybackSnapshot {
  version: 1;
  updatedAt: number;
  deviceId: string;
  uid?: string;
  wasPlaying: boolean;
  progressMs: number;
  durationMs: number;
  currentContextId: string | null;
  currentContextName: string | null;
  shuffleMode: 'off' | 'all' | 'smart';
  isShuffle: boolean;
  repeatMode: 'off' | 'all' | 'one';
  playedInShuffle: string[];
  preselectedNextTrackId: string | null;
  currentTrack: Track | null;
  queue: Track[];
  originalQueue: Track[];
  djState: SyncedDJState | null;
}

const LOCAL_PLAYBACK_PREFIX = 'spotifree_last_playback_';
const DURABLE_QUEUE_PREFIX = 'spotifree_durable_queue_v1_';
const DEVICE_ID_KEY = 'spotifree_device_id';
const BROADCAST_CHANNEL = 'spotifree_playback_sync';
const TAB_SESSION_ID = `tab-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

let cachedDeviceId = '';
let localControl = false;
let lastLocalInteractionAt = 0;
let lastAppliedRemoteAt = 0;
let lastCloudPushAt = 0;
let lastLocalSaveAt = 0;
let isApplyingRemote = false;
let initialized = false;
let flushTimer: ReturnType<typeof setTimeout> | null = null;
let broadcastCh: BroadcastChannel | null = null;
let cachedAccountSnapshot: { uid?: string } | null = null;

export function resetPlaybackSyncCoordinator(): void {
  if (flushTimer) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  cachedAccountSnapshot = null;
  localControl = false;
  lastLocalInteractionAt = 0;
  lastAppliedRemoteAt = 0;
  lastCloudPushAt = 0;
  lastLocalSaveAt = 0;
  isApplyingRemote = false;
}

export function getPlaybackDeviceId(): string {
  if (cachedDeviceId) return cachedDeviceId;
  if (typeof window !== 'undefined') {
    try {
      const existing = window.localStorage.getItem(DEVICE_ID_KEY);
      if (existing && existing.length >= 6) {
        cachedDeviceId = existing;
        return cachedDeviceId;
      }
      const created = `dev-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
      window.localStorage.setItem(DEVICE_ID_KEY, created);
      cachedDeviceId = created;
      return cachedDeviceId;
    } catch {}
  }
  cachedDeviceId = `dev-${Date.now().toString(36)}`;
  return cachedDeviceId;
}

function getActiveAccountIdentity(): { uid?: string; email?: string } | null {
  if (typeof window === 'undefined') return cachedAccountSnapshot;
  try {
    const rawCloud = window.localStorage.getItem('spotifree_current_cloud_account');
    if (rawCloud) {
      const parsed = JSON.parse(rawCloud);
      if (parsed && (parsed.uid || parsed.email)) return parsed;
    }
    const rawAcc = window.localStorage.getItem('spotifree_account');
    if (rawAcc) {
      const parsed = JSON.parse(rawAcc);
      if (parsed && (parsed.uid || parsed.email)) return parsed;
    }
    const activeUid = getActiveUserId();
    if (activeUid && activeUid !== 'guest') {
      return { uid: activeUid };
    }
  } catch {}
  return cachedAccountSnapshot;
}

function getLocalStorageKey(uid?: string): string {
  const activeUid = (uid || getActiveAccountIdentity()?.uid || '').trim();
  const scope = activeUid && activeUid !== 'guest' ? activeUid : 'guest';
  return `${LOCAL_PLAYBACK_PREFIX}${scope}`;
}

function getDurableQueueKey(uid?: string): string {
  const activeUid = (uid || getActiveAccountIdentity()?.uid || '').trim();
  const scope = activeUid && activeUid !== 'guest' ? activeUid : 'guest';
  return `${DURABLE_QUEUE_PREFIX}${scope}`;
}

function isValidSnapshot(parsed: any, expectedUid?: string): parsed is SyncedPlaybackSnapshot {
  if (!parsed || typeof parsed !== 'object') return false;
  const hasTrack = Boolean(parsed?.currentTrack?.id);
  const hasQueue = Array.isArray(parsed?.queue) && parsed.queue.length > 0;
  if (!hasTrack && !hasQueue) return false;
  if (expectedUid && parsed.uid && parsed.uid !== expectedUid) return false;
  return true;
}

function pickBestSnapshot(
  candidates: Array<SyncedPlaybackSnapshot | null | undefined>
): SyncedPlaybackSnapshot | null {
  let best: SyncedPlaybackSnapshot | null = null;
  for (const cand of candidates) {
    if (!cand) continue;
    if (!best) {
      best = cand;
      continue;
    }
    const candTs = Number(cand.updatedAt) || 0;
    const bestTs = Number(best.updatedAt) || 0;
    // Within a tight sync window (e.g. 15s), prefer the fuller untruncated local queue
    if (Math.abs(candTs - bestTs) <= 15000) {
      const candLen = Array.isArray(cand.queue) ? cand.queue.length : 0;
      const bestLen = Array.isArray(best.queue) ? best.queue.length : 0;
      if (candLen > bestLen || (candLen === bestLen && candTs > bestTs)) {
        best = cand;
      }
    } else if (candTs > bestTs) {
      best = cand;
    }
  }
  return best;
}

function readLocalPlaybackSnapshot(uid?: string): SyncedPlaybackSnapshot | null {
  if (typeof window === 'undefined') return null;
  const expectedUid = uid || getActiveAccountIdentity()?.uid;
  const keys = Array.from(
    new Set([
      getLocalStorageKey(uid),
      getDurableQueueKey(uid),
      ...(!expectedUid || expectedUid === 'guest'
        ? [`${LOCAL_PLAYBACK_PREFIX}guest`, `${DURABLE_QUEUE_PREFIX}guest`]
        : []),
    ])
  );
  const candidates: SyncedPlaybackSnapshot[] = [];
  for (const key of keys) {
    try {
      const raw = window.localStorage.getItem(key);
      if (!raw) continue;
      const parsed = JSON.parse(raw);
      if (isValidSnapshot(parsed, expectedUid)) {
        candidates.push(parsed);
      }
    } catch {}
  }
  return pickBestSnapshot(candidates);
}

function writeLocalPlaybackSnapshot(snapshot: SyncedPlaybackSnapshot, uid?: string): void {
  if (typeof window === 'undefined') return;
  try {
    const targetUid = uid || getActiveAccountIdentity()?.uid;
    const scopedSnapshot: SyncedPlaybackSnapshot = {
      ...snapshot,
      ...(targetUid ? { uid: targetUid } : {}),
    };
    const scope = targetUid && targetUid !== 'guest' ? targetUid : 'guest';
    const json = JSON.stringify(scopedSnapshot);
    window.localStorage.setItem(getLocalStorageKey(targetUid), json);
    window.localStorage.setItem(getDurableQueueKey(targetUid), json);
    if (scope === 'guest') {
      window.localStorage.setItem(`${LOCAL_PLAYBACK_PREFIX}guest`, json);
      window.localStorage.setItem(`${DURABLE_QUEUE_PREFIX}guest`, json);
    }
    const rawAcc = window.localStorage.getItem('spotifree_current_cloud_account');
    if (rawAcc) {
      const acc = JSON.parse(rawAcc);
      if (acc && (!targetUid || acc.uid === targetUid)) {
        acc.stats = { ...(acc.stats || {}), lastPlayback: slimPlaybackSnapshotForCloud(scopedSnapshot) || scopedSnapshot };
        window.localStorage.setItem('spotifree_current_cloud_account', JSON.stringify(acc));
      }
    }
    if (isNativeMediaAvailable()) {
      void saveNativePlaybackBackup(scope, json);
    }
  } catch {}
}

export function capturePlaybackSnapshot(overrides?: Partial<SyncedPlaybackSnapshot>): SyncedPlaybackSnapshot | null {
  const ps = usePlayerStore.getState();
  const hasCurrent = Boolean(ps.currentTrack?.id);
  const queueList = Array.isArray(ps.queue) ? ps.queue.filter((t) => t && t.id) : [];
  const origList = Array.isArray(ps.originalQueue) ? ps.originalQueue.filter((t) => t && t.id) : [];
  if (!hasCurrent && queueList.length === 0 && origList.length === 0) return null;

  let djState: SyncedDJState | null = null;
  if (typeof window !== 'undefined') {
    try {
      const dj = (window as any).__useAIDJStore?.getState?.();
      if (dj?.isDJModeActive) {
        djState = {
          isDJModeActive: true,
          currentSetTitle: String(dj.currentSetTitle || ''),
          activeSegmentId: dj.activeSegmentId || null,
          djTracks: Array.isArray(dj.djTracks) ? dj.djTracks.map(sanitizeTrack) : [],
        };
      }
    } catch {}
  }

  // A rendered WAV belongs to this tab. Restore playable catalog entries on another device.
  const sourceTracks=(t:Track)=> t.id.startsWith('local-dj-') ?
    (t as Track & {djSources?:Track[]}).djSources ?? [] : [t];
  const restored=ps.currentTrack?.id ? sourceTracks(ps.currentTrack)[0] : null;
  const safeCurrent=restored ? sanitizeTrack(restored) : null;
  const transient=ps.currentTrack?.id.startsWith('local-dj-');
  const raw: SyncedPlaybackSnapshot = {
    version: 1,
    updatedAt: overrides?.updatedAt ?? Date.now(),
    deviceId: overrides?.deviceId ?? getPlaybackDeviceId(),
    wasPlaying: overrides?.wasPlaying ?? Boolean(ps.isPlaying),
    progressMs: transient ? 0 : Math.max(0, Math.round(Number(ps.progressMs) || 0)),
    durationMs: transient ? safeCurrent?.duration_ms ?? 0 : Math.max(0, Math.round(Number(ps.durationMs) || safeCurrent?.duration_ms || 0)),
    currentContextId: ps.currentContextId ?? null,
    currentContextName: ps.currentContextName ?? null,
    shuffleMode: ps.shuffleMode === 'smart' || ps.shuffleMode === 'all' ? ps.shuffleMode : ps.isShuffle ? 'all' : 'off',
    isShuffle: (ps.shuffleMode === 'smart' || ps.shuffleMode === 'all' ? ps.shuffleMode : ps.isShuffle ? 'all' : 'off') !== 'off',
    repeatMode: ps.repeatMode || 'off',
    playedInShuffle: Array.isArray(ps.playedInShuffle) ? [...ps.playedInShuffle] : [],
    preselectedNextTrackId: ps.preselectedNextTrackId ?? null,
    currentTrack: safeCurrent,
    queue: queueList.flatMap(sourceTracks).map(sanitizeTrack),
    originalQueue: origList.flatMap(sourceTracks).map(sanitizeTrack),
    djState,
  };

  return raw;
}

export function flushLocalPlaybackSnapshotSync(): void {
  if (isApplyingRemote) return;
  const snapshot = capturePlaybackSnapshot();
  if (!snapshot) return;
  const acc = getActiveAccountIdentity();
  writeLocalPlaybackSnapshot(snapshot, acc?.uid);
  lastLocalSaveAt = Date.now();
}

export function shouldApplyRemotePlayback(params: {
  remote: SyncedPlaybackSnapshot | null | undefined;
  localDeviceId: string;
  isLocallyPlaying: boolean;
  hasLocalCurrentTrack: boolean;
  lastLocalInteractionAt: number;
  lastAppliedRemoteAt: number;
}): boolean {
  const {
    remote,
    localDeviceId,
    isLocallyPlaying,
    hasLocalCurrentTrack,
    lastLocalInteractionAt: localAt,
    lastAppliedRemoteAt: appliedAt,
  } = params;

  if (!remote || (!remote.currentTrack?.id && (!Array.isArray(remote.queue) || remote.queue.length === 0))) return false;
  const remoteUpdatedAt = Number(remote.updatedAt) || 0;
  if (remoteUpdatedAt <= 0) return false;
  if (remoteUpdatedAt <= appliedAt) return false;
  if (isLocallyPlaying) return false;

  // Same-device echo while this tab/app already has a track or queue loaded must not overwrite local session
  if (hasLocalCurrentTrack && remote.deviceId && remote.deviceId === localDeviceId) {
    return false;
  }

  // Only replace local state if remote timestamp is strictly newer than last local interaction
  if (hasLocalCurrentTrack && remoteUpdatedAt <= localAt) {
    return false;
  }

  return true;
}

export function applyRemotePlayback(remote?: SyncedPlaybackSnapshot | null, forceOnColdStart = false): boolean {
  const hasRemoteTrack = Boolean(remote?.currentTrack?.id);
  const hasRemoteQueue = Boolean(Array.isArray(remote?.queue) && remote!.queue.length > 0);
  if (!remote || (!hasRemoteTrack && !hasRemoteQueue)) return false;
  const activeUid = getActiveAccountIdentity()?.uid;
  if (remote.uid && activeUid && remote.uid !== activeUid) {
    return false;
  }
  const ps = usePlayerStore.getState();
  const localDeviceId = getPlaybackDeviceId();
  const hasLocalSession = Boolean(ps.currentTrack?.id) || (Array.isArray(ps.queue) && ps.queue.length > 0);

  if (!forceOnColdStart) {
    if (hasLocalSession && localControl) return false;
    if (lastLocalInteractionAt > 0 && Date.now() - lastLocalInteractionAt < 10_000) {
      return false;
    }
    if (typeof window !== 'undefined') {
      const eng = (window as any).__audioEngine;
      if (eng && (eng.isTransitionActive || eng.wasPlayingBeforeInterruption)) {
        return false;
      }
    }
  }

  const allowed = shouldApplyRemotePlayback({
    remote,
    localDeviceId,
    isLocallyPlaying: ps.isPlaying,
    hasLocalCurrentTrack: hasLocalSession && !forceOnColdStart,
    lastLocalInteractionAt,
    lastAppliedRemoteAt,
  });

  if (!allowed) return false;

  isApplyingRemote = true;
  try {
    lastAppliedRemoteAt = Math.max(lastAppliedRemoteAt, Number(remote.updatedAt) || Date.now());

    usePlayerStore.getState().hydratePlaybackSession({
      currentTrack: remote.currentTrack,
      progressMs: remote.progressMs,
      durationMs: remote.durationMs,
      queue: remote.queue,
      originalQueue: remote.originalQueue,
      shuffleMode: remote.shuffleMode,
      isShuffle: remote.isShuffle,
      repeatMode: remote.repeatMode,
      currentContextId: remote.currentContextId,
      currentContextName: remote.currentContextName,
      playedInShuffle: remote.playedInShuffle,
      preselectedNextTrackId: remote.preselectedNextTrackId,
    });

    if (typeof window !== 'undefined') {
      try {
        const aiDjStore = (window as any).__useAIDJStore;
        if (aiDjStore?.setState) {
          if (remote.djState?.isDJModeActive && Array.isArray(remote.djState.djTracks) && remote.djState.djTracks.length > 0) {
            aiDjStore.setState({
              isDJModeActive: true,
              djTracks: remote.djState.djTracks.map((t: Track) => hydrateTrackCoverSync(sanitizeTrack(t))),
              currentSetTitle: remote.djState.currentSetTitle || '',
              activeSegmentId: remote.djState.activeSegmentId || null,
            });
          } else if (aiDjStore.getState?.()?.isDJModeActive && remote.currentContextId !== 'dj-session') {
            aiDjStore.setState({ isDJModeActive: false });
          }
        }
      } catch {}
    }

    const uid = getActiveAccountIdentity()?.uid;
    writeLocalPlaybackSnapshot(remote, uid);
    return true;
  } finally {
    isApplyingRemote = false;
  }
}

export async function flushPlaybackSync(immediateCloud = true): Promise<void> {
  if (isApplyingRemote) return;
  if (flushTimer) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }

  const snapshot = capturePlaybackSnapshot();
  if (!snapshot) return;

  const acc = getActiveAccountIdentity();
  const uid = acc?.uid;
  writeLocalPlaybackSnapshot(snapshot, uid);
  lastLocalSaveAt = Date.now();

  try {
    broadcastCh?.postMessage({ type: 'playback_update', snapshot, senderTabId: TAB_SESSION_ID });
  } catch {}

  if (!uid) return;
  if (!immediateCloud && Date.now() - lastCloudPushAt < 12000) return;

  const cloudSnapshot = slimPlaybackSnapshotForCloud(snapshot);
  if (!cloudSnapshot) return;
  lastCloudPushAt = Date.now();
  // Record bumped cloud timestamp before the async write so any Firestore echo is filtered
  lastAppliedRemoteAt = Math.max(
    lastAppliedRemoteAt,
    Number(cloudSnapshot.updatedAt) || 0,
    Number(snapshot.updatedAt) || 0
  );
  const ok = await saveLastPlaybackToFirestore(uid, cloudSnapshot);
  if (ok) {
    lastAppliedRemoteAt = Math.max(
      lastAppliedRemoteAt,
      Number(cloudSnapshot.updatedAt) || 0,
      Number(snapshot.updatedAt) || 0
    );
  }
}

function schedulePlaybackFlush(delayMs: number, immediateCloud = true): void {
  if (isApplyingRemote) return;
  if (flushTimer) clearTimeout(flushTimer);
  flushTimer = setTimeout(() => {
    flushTimer = null;
    void flushPlaybackSync(immediateCloud);
  }, delayMs);
}

function buildQueueSignature(queue: Track[], currentTrackId?: string | null, originalQueueLength = 0): string {
  if (!Array.isArray(queue) || queue.length === 0) return `0|${originalQueueLength}`;
  let curIdx = -1;
  const parts: string[] = [];
  for (let i = 0; i < queue.length; i++) {
    const t = queue[i] as any;
    if (!t) continue;
    if (curIdx === -1 && currentTrackId && t.id === currentTrackId) curIdx = i;
    parts.push(`${t.id || i}:${t.isSmartRecommendation ? 1 : 0}`);
  }
  return `${queue.length}|${originalQueueLength}|${curIdx}|${parts.join(',')}`;
}

export function initPlaybackSync(): () => void {
  if (initialized) return () => {};
  initialized = true;

  if (typeof window !== 'undefined') {
    (window as any).__spotifreeFlushLocalQueue = flushLocalPlaybackSnapshotSync;
  }

  // 1. Cold start local restoration (before network responds)
  const acc = getActiveAccountIdentity();
  if (acc?.uid) cachedAccountSnapshot = { uid: acc.uid };
  const localSaved = readLocalPlaybackSnapshot(acc?.uid);
  const accLast = (acc as any)?.stats?.lastPlayback as SyncedPlaybackSnapshot | undefined;
  const validAccLast = isValidSnapshot(accLast, acc?.uid) ? accLast : null;
  const bestInitial = pickBestSnapshot([localSaved, validAccLast]);

  const initialPs = usePlayerStore.getState();
  if (bestInitial && !initialPs.currentTrack && initialPs.queue.length === 0) {
    applyRemotePlayback(bestInitial, true);
    lastLocalInteractionAt = Number(bestInitial.updatedAt) || 0;
  } else if (typeof window !== 'undefined' && isNativeMediaAvailable() && !initialPs.currentTrack && initialPs.queue.length === 0) {
    // Async APK fallback: if WebView storage was reset on an APK update, restore from native SharedPreferences
    const scope = acc?.uid && acc.uid !== 'guest' ? acc.uid : 'guest';
    void getNativePlaybackBackup(scope).then((raw) => {
      if (!raw) return;
      try {
        const parsed = JSON.parse(raw);
        if (!isValidSnapshot(parsed, acc?.uid)) return;
        const cur = usePlayerStore.getState();
        if (!cur.currentTrack && cur.queue.length === 0 && !cur.isPlaying) {
          applyRemotePlayback(parsed, true);
          lastLocalInteractionAt = Number(parsed.updatedAt) || 0;
        }
      } catch {}
    });
  }

  // 2. Instant cross-tab sync within the same browser
  if (typeof window !== 'undefined' && 'BroadcastChannel' in window) {
    try {
      broadcastCh = new BroadcastChannel(BROADCAST_CHANNEL);
      broadcastCh.onmessage = (ev) => {
        if (ev?.data?.senderTabId === TAB_SESSION_ID) return;
        if (ev?.data?.type === 'playback_update' && ev.data.snapshot) {
          const snap = ev.data.snapshot as SyncedPlaybackSnapshot;
          const currentUid = getActiveAccountIdentity()?.uid;
          if (snap.uid && currentUid && snap.uid !== currentUid) {
            return;
          }
          applyRemotePlayback(snap);
        }
      };
    } catch {}
  }

  const initPs = usePlayerStore.getState();
  let prevQueueSig = buildQueueSignature(initPs.queue, initPs.currentTrack?.id, initPs.originalQueue.length);

  // 3. Subscribe to meaningful player changes (paused/stopped, track change, seek, shuffle/repeat, smart & custom queue additions)
  const unsubPlayer = usePlayerStore.subscribe((state, prev) => {
    if (isApplyingRemote) {
      prevQueueSig = buildQueueSignature(state.queue, state.currentTrack?.id, state.originalQueue.length);
      return;
    }
    const hasActiveData = Boolean(state.currentTrack?.id) || state.queue.length > 0 || state.originalQueue.length > 0;
    if (!hasActiveData) return;

    const trackChanged = state.currentTrack?.id !== prev.currentTrack?.id;
    const playToggled = state.isPlaying !== prev.isPlaying;
    const pausedNow = prev.isPlaying && !state.isPlaying;
    const shuffleChanged = state.shuffleMode !== prev.shuffleMode || state.isShuffle !== prev.isShuffle;
    const repeatChanged = state.repeatMode !== prev.repeatMode;
    const contextChanged = state.currentContextId !== prev.currentContextId;
    const progressDelta = Math.abs((state.progressMs || 0) - (prev.progressMs || 0));
    const userSeek = progressDelta >= 3500 && !trackChanged;

    const nextQueueSig = buildQueueSignature(state.queue, state.currentTrack?.id, state.originalQueue.length);
    const queueChanged = nextQueueSig !== prevQueueSig;
    prevQueueSig = nextQueueSig;

    if (trackChanged || playToggled || shuffleChanged || repeatChanged || contextChanged || queueChanged || userSeek) {
      localControl = true;
      lastLocalInteractionAt = Date.now();
    }

    // Any structural queue change or track change persists synchronously in 0ms to localStorage + durable backup
    if (queueChanged || trackChanged || shuffleChanged || repeatChanged) {
      flushLocalPlaybackSnapshotSync();
    }

    if (pausedNow) {
      // Stopped/paused on desktop, mobile or car: persist immediately for instant pickup on another device
      schedulePlaybackFlush(250, true);
    } else if (trackChanged || shuffleChanged || repeatChanged || contextChanged || queueChanged || userSeek) {
      schedulePlaybackFlush(state.isPlaying ? 1200 : 400, true);
    } else if (state.isPlaying && Date.now() - lastLocalSaveAt >= 15000) {
      // Periodic 15s checkpoint while playing so sudden app close / battery death loses at most seconds
      void flushPlaybackSync(true);
    }
  });

  // 4. Lifecycle flush handlers (backgrounding, closing tab, locking screen, switching away in car/mobile, auto-update reloads)
  const onHiddenOrLeave = () => {
    const cur = usePlayerStore.getState();
    if (cur.currentTrack?.id || cur.queue.length > 0 || cur.originalQueue.length > 0) {
      // Hiding an idle TV is not a new playback event.
      if (!cur.isPlaying && !flushTimer) return;
      flushLocalPlaybackSnapshotSync();
      void flushPlaybackSync(true);
    }
  };

  const onVisibilityChange = () => {
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
      onHiddenOrLeave();
    }
  };

  if (typeof window !== 'undefined') {
    window.addEventListener('pagehide', onHiddenOrLeave);
    window.addEventListener('beforeunload', onHiddenOrLeave);
  }
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', onVisibilityChange);
  }

  let removeCapListener: (() => void) | null = null;
  try {
    if (Capacitor.isPluginAvailable('App')) {
      CapApp.addListener('appStateChange', ({ isActive }) => {
        if (!isActive) onHiddenOrLeave();
      })
        .then((handle) => {
          removeCapListener = () => handle.remove();
        })
        .catch(() => {});
    }
  } catch {}

  return () => {
    initialized = false;
    if (flushTimer) {
      clearTimeout(flushTimer);
      flushTimer = null;
    }
    unsubPlayer();
    removeCapListener?.();
    if (typeof window !== 'undefined') {
      window.removeEventListener('pagehide', onHiddenOrLeave);
      window.removeEventListener('beforeunload', onHiddenOrLeave);
    }
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', onVisibilityChange);
    }
    try {
      broadcastCh?.close();
    } catch {}
    broadcastCh = null;
  };
}
