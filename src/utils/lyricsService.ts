const LYRICS_CACHE = new Map<string, { syncedLyrics: string | null; plainLyrics: string | null; communityOffsetMs?: number | null }>();
const LYRICS_STORAGE_KEY = 'spotifree_lyrics_cache_v3';

if (typeof window !== 'undefined') {
  try {
    const saved = window.localStorage.getItem(LYRICS_STORAGE_KEY);
    if (saved) {
      const parsed = JSON.parse(saved);
      Object.entries(parsed).forEach(([k, v]) => {
        if (v && typeof v === 'object') LYRICS_CACHE.set(k, v as any);
      });
    }
  } catch {}
}

function persistLyrics(
  key: string,
  data: { syncedLyrics: string | null; plainLyrics: string | null; communityOffsetMs?: number | null }
) {
  LYRICS_CACHE.set(key, data);
  if (typeof window !== 'undefined') {
    try {
      const obj: Record<string, any> = {};
      let count = 0;
      for (const [k, v] of LYRICS_CACHE.entries()) {
        obj[k] = v;
        if (++count > 250) break;
      }
      window.localStorage.setItem(LYRICS_STORAGE_KEY, JSON.stringify(obj));
    } catch {}
  }
}

export const LYRIC_SYNC_OFFSET_KEY = 'spotifree_lyric_sync_offset';
export const TRACK_LYRIC_OFFSETS_KEY = 'spotifree_track_lyric_offsets';
export const COMMUNITY_LYRIC_OFFSETS_KEY = 'spotifree_community_lyric_offsets';
export const LYRIC_OFFSET_CHANGED_EVENT = 'spotifree:lyric-offset-changed';
export const DEFAULT_LYRIC_SYNC_OFFSET_MS = 850;
const MIN_LYRIC_OFFSET_MS = -60000;
const MAX_LYRIC_OFFSET_MS = 60000;

export interface LyricSyncTrackRef {
  id?: string | null;
  name?: string | null;
  title?: string | null;
  artist?: string | null;
  artists?: Array<{ name?: string | null }> | null;
}

export interface LyricSyncTrackContext {
  track?: LyricSyncTrackRef | null;
  isKaraoke?: boolean;
}

let memoryLyricSyncOffset: number | null = null;
const memoryTrackOffsets = new Map<string, number>();
const memoryCommunityOffsets = new Map<string, number>();

/**
 * Returns the active lyric sync offset in milliseconds (default 850ms).
 * Reads from localStorage ('spotifree_lyric_sync_offset') when available in browser or test environments.
 */
export function getLyricSyncOffsetMs(): number {
  if (typeof window !== 'undefined' || typeof localStorage !== 'undefined') {
    try {
      const storage = typeof localStorage !== 'undefined' ? localStorage : window.localStorage;
      if (storage) {
        const saved = storage.getItem(LYRIC_SYNC_OFFSET_KEY);
        if (saved !== null) {
          if (saved.trim() === '') return DEFAULT_LYRIC_SYNC_OFFSET_MS;
          const val = parseInt(saved, 10);
          return !isNaN(val) ? val : DEFAULT_LYRIC_SYNC_OFFSET_MS;
        }
        return DEFAULT_LYRIC_SYNC_OFFSET_MS;
      }
    } catch {}
  }
  if (memoryLyricSyncOffset !== null) return memoryLyricSyncOffset;
  return DEFAULT_LYRIC_SYNC_OFFSET_MS;
}

/**
 * Sets the active lyric sync offset in milliseconds and persists it to localStorage.
 */
export function setLyricSyncOffsetMs(offsetMs: number): void {
  const safeVal = isNaN(Number(offsetMs)) ? DEFAULT_LYRIC_SYNC_OFFSET_MS : Math.round(Number(offsetMs));
  memoryLyricSyncOffset = safeVal;
  if (typeof window !== 'undefined' || typeof localStorage !== 'undefined') {
    try {
      const storage = typeof localStorage !== 'undefined' ? localStorage : window.localStorage;
      if (storage) {
        storage.setItem(LYRIC_SYNC_OFFSET_KEY, String(safeVal));
      }
    } catch {}
  }
}

/**
 * Calculates the synchronized lyric progress in milliseconds compensating for
 * audio stream lead delay (~850ms) or per-track user/community offset.
 * Clamps between 0 and optional maxDurationMs.
 */
function clampLyricOffsetMs(offsetMs: number): number {
  const num = Number(offsetMs);
  if (!Number.isFinite(num)) return DEFAULT_LYRIC_SYNC_OFFSET_MS;
  return Math.max(MIN_LYRIC_OFFSET_MS, Math.min(MAX_LYRIC_OFFSET_MS, Math.round(num)));
}

function getStorageSafe(): Storage | null {
  if (typeof localStorage !== 'undefined') return localStorage;
  if (typeof window !== 'undefined' && window.localStorage) return window.localStorage;
  return null;
}

function readOffsetMapFromStorage(storageKey: string): Record<string, number> {
  try {
    const storage = getStorageSafe();
    if (!storage) return {};
    const raw = storage.getItem(storageKey);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeOffsetMapToStorage(storageKey: string, map: Map<string, number>): void {
  try {
    const storage = getStorageSafe();
    if (!storage) return;
    const obj: Record<string, number> = {};
    let count = 0;
    for (const [k, v] of map.entries()) {
      obj[k] = v;
      if (++count >= 300) break;
    }
    storage.setItem(storageKey, JSON.stringify(obj));
  } catch {}
}

function hydrateOffsetMap(storageKey: string, target: Map<string, number>): void {
  const existing = readOffsetMapFromStorage(storageKey);
  for (const [k, v] of Object.entries(existing)) {
    if (typeof v === 'number' && Number.isFinite(v) && !target.has(k)) {
      target.set(k, clampLyricOffsetMs(v));
    }
  }
}

function normalizeTrackKeyPart(val: string): string {
  return (val || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\w\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function getTrackOffsetLookupKeys(
  track?: LyricSyncTrackRef | null,
  isKaraoke = false
): string[] {
  if (!track) return [];
  const rawTitle = (track.name || track.title || '').trim();
  const rawArtist = (track.artists?.[0]?.name || track.artist || '').trim();
  const cleanId = String(track.id || '')
    .replace(/^spotify:track:/i, '')
    .split('?')[0]
    .toLowerCase()
    .trim();

  const baseKeys: string[] = [];
  if (cleanId) baseKeys.push(`id:${cleanId}`);
  const nt = normalizeTrackKeyPart(cleanTrackTitle(rawTitle));
  const na = normalizeTrackKeyPart(cleanArtistName(rawArtist));
  if (nt) baseKeys.push(`ta:${nt}|${na}`);

  if (isKaraoke) {
    return [
      ...baseKeys.map((k) => `k:${k}`),
      ...baseKeys.map((k) => `s:${k}`),
    ];
  }
  return baseKeys.map((k) => `s:${k}`);
}

function getTrackPrimaryKeys(track?: LyricSyncTrackRef | null, isKaraoke = false): string[] {
  if (!track) return [];
  const prefix = isKaraoke ? 'k' : 's';
  const rawTitle = (track.name || track.title || '').trim();
  const rawArtist = (track.artists?.[0]?.name || track.artist || '').trim();
  const cleanId = String(track.id || '')
    .replace(/^spotify:track:/i, '')
    .split('?')[0]
    .toLowerCase()
    .trim();
  const keys: string[] = [];
  if (cleanId) keys.push(`${prefix}:id:${cleanId}`);
  const nt = normalizeTrackKeyPart(cleanTrackTitle(rawTitle));
  const na = normalizeTrackKeyPart(cleanArtistName(rawArtist));
  if (nt) keys.push(`${prefix}:ta:${nt}|${na}`);
  return keys;
}

function emitLyricOffsetChanged(): void {
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    try {
      window.dispatchEvent(new CustomEvent(LYRIC_OFFSET_CHANGED_EVENT));
    } catch {}
  }
}

export function cacheCommunityLyricOffset(
  offsetMs: number,
  track?: LyricSyncTrackRef | null,
  isKaraoke = false
): void {
  if (typeof offsetMs !== 'number' || !Number.isFinite(offsetMs) || !track) return;
  hydrateOffsetMap(COMMUNITY_LYRIC_OFFSETS_KEY, memoryCommunityOffsets);
  const clamped = clampLyricOffsetMs(offsetMs);
  const keys = getTrackPrimaryKeys(track, isKaraoke);
  for (const k of keys) {
    memoryCommunityOffsets.set(k, clamped);
  }
  writeOffsetMapToStorage(COMMUNITY_LYRIC_OFFSETS_KEY, memoryCommunityOffsets);
}

export function getTrackLyricOffsetSource(
  track?: LyricSyncTrackRef | null,
  isKaraoke = false
): 'user' | 'community' | 'default' {
  if (!track) return 'default';
  hydrateOffsetMap(TRACK_LYRIC_OFFSETS_KEY, memoryTrackOffsets);
  const keys = getTrackOffsetLookupKeys(track, isKaraoke);
  for (const k of keys) {
    if (memoryTrackOffsets.has(k)) return 'user';
  }
  hydrateOffsetMap(COMMUNITY_LYRIC_OFFSETS_KEY, memoryCommunityOffsets);
  for (const k of keys) {
    if (memoryCommunityOffsets.has(k)) return 'community';
  }
  return 'default';
}

export function hasCustomTrackLyricOffset(
  track?: LyricSyncTrackRef | null,
  isKaraoke = false
): boolean {
  return getTrackLyricOffsetSource(track, isKaraoke) === 'user';
}

export function getTrackLyricOffsetMs(
  track?: LyricSyncTrackRef | null,
  isKaraoke = false
): number {
  if (!track) return getLyricSyncOffsetMs();
  hydrateOffsetMap(TRACK_LYRIC_OFFSETS_KEY, memoryTrackOffsets);
  const keys = getTrackOffsetLookupKeys(track, isKaraoke);
  for (const k of keys) {
    if (memoryTrackOffsets.has(k)) {
      return memoryTrackOffsets.get(k)!;
    }
  }
  hydrateOffsetMap(COMMUNITY_LYRIC_OFFSETS_KEY, memoryCommunityOffsets);
  for (const k of keys) {
    if (memoryCommunityOffsets.has(k)) {
      return memoryCommunityOffsets.get(k)!;
    }
  }
  return getLyricSyncOffsetMs();
}

export function setTrackLyricOffsetMs(
  offsetMs: number,
  track?: LyricSyncTrackRef | null,
  isKaraoke = false,
  options?: { syncCommunity?: boolean }
): number {
  const clamped = clampLyricOffsetMs(offsetMs);
  if (!track) {
    setLyricSyncOffsetMs(clamped);
    emitLyricOffsetChanged();
    return clamped;
  }

  hydrateOffsetMap(TRACK_LYRIC_OFFSETS_KEY, memoryTrackOffsets);
  const keys = getTrackPrimaryKeys(track, isKaraoke);
  for (const k of keys) {
    memoryTrackOffsets.set(k, clamped);
  }
  writeOffsetMapToStorage(TRACK_LYRIC_OFFSETS_KEY, memoryTrackOffsets);
  emitLyricOffsetChanged();

  const shouldSync = options?.syncCommunity !== false;
  if (shouldSync && typeof fetch !== 'undefined' && typeof window !== 'undefined') {
    const rawTitle = (track.name || track.title || '').trim();
    const rawArtist = (track.artists?.[0]?.name || track.artist || '').trim();
    try {
      void fetch('/api/lyrics', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'set-offset',
          trackId: track.id || '',
          title: cleanTrackTitle(rawTitle),
          artist: cleanArtistName(rawArtist),
          isKaraoke: Boolean(isKaraoke),
          offsetMs: clamped,
        }),
      }).catch(() => {});
    } catch {}
  }

  return clamped;
}

export function clearTrackLyricOffsetMs(
  track?: LyricSyncTrackRef | null,
  isKaraoke = false
): void {
  if (!track) return;
  hydrateOffsetMap(TRACK_LYRIC_OFFSETS_KEY, memoryTrackOffsets);
  const keys = isKaraoke
    ? getTrackPrimaryKeys(track, true)
    : getTrackPrimaryKeys(track, false);
  for (const k of keys) {
    memoryTrackOffsets.delete(k);
  }
  writeOffsetMapToStorage(TRACK_LYRIC_OFFSETS_KEY, memoryTrackOffsets);
  emitLyricOffsetChanged();
}

export function syncLineToPlaybackMs(
  lineTimeMs: number,
  progressMs: number,
  track?: LyricSyncTrackRef | null,
  isKaraoke = false
): number {
  const rawProgress = typeof progressMs === 'number' && !isNaN(progressMs) ? progressMs : 0;
  const rawLine = typeof lineTimeMs === 'number' && !isNaN(lineTimeMs) ? lineTimeMs : 0;
  // +150ms slight lead ensures the tapped line stays active cleanly at the current instant
  const desiredOffset = Math.round(rawLine - rawProgress + 150);
  return setTrackLyricOffsetMs(desiredOffset, track, isKaraoke);
}

export function getSynchronizedLyricProgress(
  progressMs: number,
  maxDurationMs?: number,
  ctx?: LyricSyncTrackContext | null
): number {
  const raw = typeof progressMs === 'number' && !isNaN(progressMs) ? progressMs : 0;
  const offset = ctx?.track
    ? getTrackLyricOffsetMs(ctx.track, Boolean(ctx.isKaraoke))
    : getLyricSyncOffsetMs();
  const synced = Math.max(0, Math.round(raw + offset));
  if (typeof maxDurationMs === 'number' && maxDurationMs > 0 && !isNaN(maxDurationMs)) {
    return Math.min(maxDurationMs, synced);
  }
  return synced;
}

export function cleanTrackTitle(title: string): string {
  return (title || '')
    .replace(/\s*-\s*Remastered(\s*\d+)?/gi, '')
    .replace(/\s*\(Remastered(\s*\d+)?\)/gi, '')
    .replace(/\s*\[Explicit\]/gi, '')
    .replace(/\s*\(Explicit\)/gi, '')
    .replace(/\s*\(feat\..*?\)/gi, '')
    .replace(/\s*\[feat\..*?\]/gi, '')
    .replace(/\s*\(ft\..*?\)/gi, '')
    .replace(/\s*\[ft\..*?\]/gi, '')
    .replace(/\s*\(with\s+.*?\)/gi, '')
    .replace(/\s*\[with\s+.*?\]/gi, '')
    .replace(/\s*\(con\s+.*?\)/gi, '')
    .replace(/\s*\[con\s+.*?\]/gi, '')
    .replace(/\s*\(Official.*?\)/gi, '')
    .replace(/\s*\[Official.*?\]/gi, '')
    .replace(/\s*\(Video.*?\)/gi, '')
    .replace(/\s*-\s*Radio Edit/gi, '')
    .replace(/\s*-\s*Album Version/gi, '')
    .trim();
}

export function cleanArtistName(artist: string): string {
  return (artist || '')
    .split(/[,&]/)[0]
    .replace(/\s*feat\..*$/i, '')
    .replace(/\s*ft\..*$/i, '')
    .trim();
}

const VARIANT_EDITION_REGEX = /\b(remix|sped\s*up|slowed|reverb|acoustic|live|instrumental|karaoke)\b/i;

export interface SyncedLyricsQuality {
  isValid: boolean;
  isHealthy: boolean;
  severeCorruption: boolean;
  lineCount: number;
  maxTsSec: number;
  coverage: number;
  tinyRatio: number;
  insaneCpsRatio: number;
  scoreDelta: number;
}

export function extractPlainFromLrc(lrcText: string): string {
  if (!lrcText || typeof lrcText !== 'string') return '';
  return lrcText
    .split('\n')
    .map((line) =>
      line
        .replace(/^\[offset:\s*[+-]?\d+\]\s*/i, '')
        .replace(/\[\d{1,2}:\d{2}(?:[.:]\d{1,3})?\]/g, '')
        .replace(/<\d{1,2}:\d{2}(?:[.:]\d{1,3})?>/g, '')
        .trim()
    )
    .filter(Boolean)
    .join('\n');
}

export function evaluateSyncedLyricsQuality(
  lrcText: string | null | undefined,
  targetDurSec = 0,
  candDurSec = 0
): SyncedLyricsQuality {
  if (!lrcText || typeof lrcText !== 'string') {
    return {
      isValid: false,
      isHealthy: false,
      severeCorruption: false,
      lineCount: 0,
      maxTsSec: 0,
      coverage: 0,
      tinyRatio: 0,
      insaneCpsRatio: 0,
      scoreDelta: -2000,
    };
  }

  const items: Array<{ timeMs: number; text: string }> = [];
  let globalOffsetMs = 0;

  for (const raw of lrcText.split('\n')) {
    const trimmed = raw.trim();
    if (!trimmed) continue;

    const offsetMatch = trimmed.match(/^\[offset:\s*([+-]?\d+)\]/i);
    if (offsetMatch) {
      globalOffsetMs = parseInt(offsetMatch[1], 10) || 0;
      continue;
    }

    const tsRegex = /\[(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?\]/g;
    const stamps: number[] = [];
    let match: RegExpExecArray | null;
    let lastIndex = 0;
    while ((match = tsRegex.exec(trimmed)) !== null) {
      const min = parseInt(match[1], 10);
      const sec = parseInt(match[2], 10);
      const frac = match[3] || '';
      let fracMs = 0;
      if (frac.length === 1) fracMs = parseInt(frac, 10) * 100;
      else if (frac.length === 2) fracMs = parseInt(frac, 10) * 10;
      else if (frac.length >= 3) fracMs = parseInt(frac.slice(0, 3), 10);
      stamps.push((min * 60 + sec) * 1000 + fracMs);
      lastIndex = tsRegex.lastIndex;
    }

    if (stamps.length > 0) {
      const cleanText = trimmed
        .slice(lastIndex)
        .replace(/<\d{1,2}:\d{2}(?:[.:]\d{1,3})?>/g, '')
        .trim();
      if (cleanText) {
        for (const ts of stamps) {
          items.push({ timeMs: Math.max(0, ts + globalOffsetMs), text: cleanText });
        }
      }
    }
  }

  if (items.length === 0) {
    return {
      isValid: false,
      isHealthy: false,
      severeCorruption: false,
      lineCount: 0,
      maxTsSec: 0,
      coverage: 0,
      tinyRatio: 0,
      insaneCpsRatio: 0,
      scoreDelta: -2000,
    };
  }

  items.sort((a, b) => a.timeMs - b.timeMs);
  const n = items.length;
  const maxTsSec = items[n - 1].timeMs / 1000;
  const refDur = targetDurSec > 0 ? targetDurSec : candDurSec > 0 ? candDurSec : 0;
  const coverage = refDur > 20 ? maxTsSec / refDur : 1;

  let tiny = 0;
  let insane = 0;
  let zeroGap = 0;
  for (let i = 0; i < n - 1; i++) {
    const dtMs = items[i + 1].timeMs - items[i].timeMs;
    const len = items[i].text.length;
    if (dtMs < 600) tiny++;
    if (dtMs <= 20 && len >= 10) zeroGap++;
    const cps = len / Math.max(0.05, dtMs / 1000);
    if (len >= 16 && (dtMs < 550 || cps > 55)) {
      insane++;
    }
  }

  const transitions = Math.max(1, n - 1);
  const tinyRatio = tiny / transitions;
  const insaneCpsRatio = insane / transitions;
  const zeroGapRatio = zeroGap / transitions;

  const cadenceCorrupt =
    n >= 8 && (tinyRatio >= 0.35 || insaneCpsRatio >= 0.22 || zeroGapRatio >= 0.35);
  const shortTruncated = refDur >= 45 && n >= 8 && coverage < 0.45;
  const severeCorruption =
    cadenceCorrupt || (shortTruncated && (tinyRatio >= 0.2 || coverage < 0.38));

  if (cadenceCorrupt) {
    return {
      isValid: true,
      isHealthy: false,
      severeCorruption: true,
      lineCount: n,
      maxTsSec,
      coverage,
      tinyRatio,
      insaneCpsRatio,
      scoreDelta: -2200,
    };
  }

  if (shortTruncated) {
    return {
      isValid: true,
      isHealthy: false,
      severeCorruption,
      lineCount: n,
      maxTsSec,
      coverage,
      tinyRatio,
      insaneCpsRatio,
      scoreDelta: -1600,
    };
  }

  let scoreDelta = 250;
  if (n >= 12 && coverage >= 0.72 && coverage <= 1.05) {
    scoreDelta += 80;
  } else if (coverage < 0.6 && refDur >= 60) {
    scoreDelta -= 450;
  }

  if (targetDurSec > 20 && maxTsSec > targetDurSec + 12) {
    scoreDelta -= Math.min(400, Math.round((maxTsSec - targetDurSec) * 15));
  }

  return {
    isValid: true,
    isHealthy: true,
    severeCorruption: false,
    lineCount: n,
    maxTsSec,
    coverage,
    tinyRatio,
    insaneCpsRatio,
    scoreDelta,
  };
}

function sanitizeLyricsPayload<T extends { syncedLyrics?: string | null; plainLyrics?: string | null; duration?: number }>(
  data: T,
  durSec: number
): T {
  if (!data || !data.syncedLyrics) return data;
  const q = evaluateSyncedLyricsQuality(
    data.syncedLyrics,
    durSec,
    typeof data.duration === 'number' ? data.duration : 0
  );
  if (!q.severeCorruption) return data;
  return {
    ...data,
    syncedLyrics: null,
    plainLyrics:
      (data.plainLyrics && String(data.plainLyrics).trim()) ||
      extractPlainFromLrc(data.syncedLyrics) ||
      null,
  };
}

function scoreDirectLrcCandidate(candidate: any, cleanTitle: string, cleanArtist: string, durSec: number): number {
  if (!candidate) return -Infinity;
  let score = candidate.syncedLyrics ? 1000 : candidate.plainLyrics ? 100 : -Infinity;
  if (score === -Infinity) return -Infinity;
  const rawCandTitle = candidate.trackName || candidate.name || '';
  const nt = normalizeTrackKeyPart(cleanTitle);
  const na = normalizeTrackKeyPart(cleanArtist);
  const ct = normalizeTrackKeyPart(cleanTrackTitle(rawCandTitle));
  const ca = normalizeTrackKeyPart(candidate.artistName || '');
  if (nt && ct === nt) score += 250;
  else if (nt && (ct.includes(nt) || nt.includes(ct))) score += 120;
  if (VARIANT_EDITION_REGEX.test(rawCandTitle) && !VARIANT_EDITION_REGEX.test(cleanTitle)) {
    score -= 350;
  }
  if (na && ca === na) score += 200;
  else if (na && (ca.includes(na) || na.includes(ca))) score += 100;
  const candDur = typeof candidate.duration === 'number' ? candidate.duration : 0;
  if (durSec > 0 && candDur > 0) {
    const diff = Math.abs(candDur - durSec);
    if (diff <= 2) score += 500;
    else if (diff <= 5) score += 350 - diff * 20;
    else if (diff <= 10) score += 150 - diff * 10;
    else score -= Math.min(400, diff * 12);
  }
  if (candidate.syncedLyrics) {
    score += evaluateSyncedLyricsQuality(candidate.syncedLyrics, durSec, candDur).scoreDelta;
  }
  return score;
}

export async function fetchLyricsUnified(
  title: string,
  artist: string,
  durationSec?: number,
  options?: { trackId?: string | null; isKaraoke?: boolean; forceRefresh?: boolean }
): Promise<{ syncedLyrics: string | null; plainLyrics: string | null; communityOffsetMs?: number | null; matchedDurationSec?: number | null }> {
  const rawTitle = (title || '').trim();
  const rawArtist = (artist || '').trim();
  if (!rawTitle) return { syncedLyrics: null, plainLyrics: null };

  const cleanTitle = cleanTrackTitle(rawTitle);
  const cleanArtist = cleanArtistName(rawArtist);
  const durSec = durationSec && durationSec > 0 ? Math.round(durationSec) : 0;
  const trackId = options?.trackId ? String(options.trackId) : '';
  const isKaraoke = Boolean(options?.isKaraoke);
  const cacheKey = `${cleanTitle.toLowerCase()}___${cleanArtist.toLowerCase()}${durSec ? `_${durSec}` : ''}`;

  const applyCommunityOffset = (data: any) => {
    if (data && typeof data.communityOffsetMs === 'number' && Number.isFinite(data.communityOffsetMs)) {
      cacheCommunityLyricOffset(
        data.communityOffsetMs,
        { id: trackId, name: rawTitle, artist: rawArtist },
        isKaraoke
      );
      emitLyricOffsetChanged();
    }
  };

  if (!options?.forceRefresh && LYRICS_CACHE.has(cacheKey)) {
    const cached = LYRICS_CACHE.get(cacheKey)!;
    const cachedQuality = cached.syncedLyrics
      ? evaluateSyncedLyricsQuality(cached.syncedLyrics, durSec, (cached as any).matchedDurationSec || 0)
      : null;
    if (!cachedQuality || !cachedQuality.severeCorruption) {
      applyCommunityOffset(cached);
      return cached;
    }
    LYRICS_CACHE.delete(cacheKey);
  }

  // 1. Query internal API endpoint
  try {
    const params = new URLSearchParams({
      title: cleanTitle,
      artist: cleanArtist,
    });
    if (durSec > 0) params.set('duration', String(durSec));
    if (trackId) params.set('trackId', trackId);
    if (isKaraoke) params.set('karaoke', '1');

    const res = await fetch(`/api/lyrics?${params.toString()}`, {
      signal: AbortSignal.timeout(4500),
    });
    if (res.ok) {
      const rawData = await res.json();
      const data = sanitizeLyricsPayload(rawData, durSec);
      applyCommunityOffset(data);
      if (data && (data.syncedLyrics || data.plainLyrics)) {
        const apiQ = data.syncedLyrics
          ? evaluateSyncedLyricsQuality(data.syncedLyrics, durSec, data.matchedDurationSec || data.duration || 0)
          : null;
        if (!apiQ || apiQ.isHealthy) {
          persistLyrics(cacheKey, data);
          return data;
        }
      }
    }
  } catch {}

  let best: any = null;
  let bestScore = -Infinity;
  let bestQuality: SyncedLyricsQuality | null = null;

  const considerDirectCandidates = (items: any[]) => {
    for (const s of items) {
      const sc = scoreDirectLrcCandidate(s, cleanTitle, cleanArtist, durSec);
      if (sc > bestScore) {
        bestScore = sc;
        best = s;
        bestQuality = s?.syncedLyrics
          ? evaluateSyncedLyricsQuality(s.syncedLyrics, durSec, typeof s.duration === 'number' ? s.duration : 0)
          : null;
      }
    }
  };

  const hasStrongDirectWinner = () => {
    if (!best || !best.syncedLyrics || !bestQuality || !bestQuality.isHealthy) return false;
    if (durSec > 0 && typeof best.duration === 'number' && best.duration > 0) {
      return Math.abs(best.duration - durSec) <= 5;
    }
    return bestQuality.coverage >= 0.65;
  };

  // 2. Client-side direct LRCLIB exact match with duration
  try {
    let lrcUrl = `https://lrclib.net/api/get?track_name=${encodeURIComponent(cleanTitle)}&artist_name=${encodeURIComponent(cleanArtist)}`;
    if (durSec > 0) lrcUrl += `&duration=${durSec}`;
    const lrcRes = await fetch(lrcUrl, {
      headers: { 'User-Agent': 'Spotifree/1.0' },
      signal: AbortSignal.timeout(3500),
    });
    if (lrcRes.ok) {
      const lrcData = await lrcRes.json();
      if (lrcData && (lrcData.syncedLyrics || lrcData.plainLyrics)) {
        considerDirectCandidates([lrcData]);
        if (hasStrongDirectWinner() && bestQuality!.coverage >= 0.65) {
          const cleanOut = sanitizeLyricsPayload(best, durSec);
          persistLyrics(cacheKey, cleanOut);
          return cleanOut;
        }
      }
    }
  } catch {}

  // 3. Client-side LRCLIB search query sorted by duration + synced quality match
  try {
    const searchUrl = cleanArtist
      ? `https://lrclib.net/api/search?track_name=${encodeURIComponent(cleanTitle)}&artist_name=${encodeURIComponent(cleanArtist)}`
      : `https://lrclib.net/api/search?q=${encodeURIComponent(cleanTitle)}`;
    const searchRes = await fetch(searchUrl, {
      headers: { 'User-Agent': 'Spotifree/1.0' },
      signal: AbortSignal.timeout(3500),
    });
    if (searchRes.ok) {
      const searchData = await searchRes.json();
      if (Array.isArray(searchData) && searchData.length > 0) {
        considerDirectCandidates(searchData);
        if (hasStrongDirectWinner()) {
          const cleanOut = sanitizeLyricsPayload(best, durSec);
          persistLyrics(cacheKey, cleanOut);
          return cleanOut;
        }
      }
    }
  } catch {}

  // 4. Broad LRCLIB query fallback so featuring-tagged releases are not crowded out
  if (cleanArtist) {
    try {
      const broadUrl = `https://lrclib.net/api/search?q=${encodeURIComponent(`${cleanTitle} ${cleanArtist}`.trim())}`;
      const broadRes = await fetch(broadUrl, {
        headers: { 'User-Agent': 'Spotifree/1.0' },
        signal: AbortSignal.timeout(3500),
      });
      if (broadRes.ok) {
        const broadData = await broadRes.json();
        if (Array.isArray(broadData) && broadData.length > 0) {
          considerDirectCandidates(broadData);
        }
      }
    } catch {}
  }

  if (best && (best.syncedLyrics || best.plainLyrics)) {
    const cleanOut = sanitizeLyricsPayload(best, durSec);
    persistLyrics(cacheKey, cleanOut);
    return cleanOut;
  }

  // 5. Lyrics.ovh fallback (plain lyrics)
  try {
    const ovhRes = await fetch(
      `https://api.lyrics.ovh/v1/${encodeURIComponent(cleanArtist)}/${encodeURIComponent(cleanTitle)}`,
      { signal: AbortSignal.timeout(3000) }
    );
    if (ovhRes.ok) {
      const ovhData = await ovhRes.json();
      if (ovhData?.lyrics) {
        const result = { syncedLyrics: null, plainLyrics: ovhData.lyrics };
        persistLyrics(cacheKey, result);
        return result;
      }
    }
  } catch {}

  return { syncedLyrics: null, plainLyrics: null };
}

export interface LyricWord {
  timeMs: number;
  text: string;
}

export interface SyncedLine {
  timeMs: number;
  endTimeMs: number;
  text: string;
  words: LyricWord[];
}

export function parseEnhancedLyrics(lrcText: string): SyncedLine[] {
  if (!lrcText) return [];
  const rawLines = lrcText.split('\n');
  const tempLines: Array<{ timeMs: number; text: string; rawContent: string }> = [];
  let globalOffsetMs = 0;

  for (const raw of rawLines) {
    const trimmed = raw.trim();
    if (!trimmed) continue;

    // Check [offset:+/-xxx] header
    const offsetMatch = trimmed.match(/^\[offset:\s*([+-]?\d+)\]/i);
    if (offsetMatch) {
      globalOffsetMs = parseInt(offsetMatch[1], 10) || 0;
      continue;
    }

    // Match all timestamps on the line, e.g. [01:23.45] or [00:15.20][01:30.40] or [1:23.4]
    const timestampRegex = /\[(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?\]/g;
    const timestamps: number[] = [];
    let match: RegExpExecArray | null;
    let lastIndex = 0;

    while ((match = timestampRegex.exec(trimmed)) !== null) {
      const min = parseInt(match[1], 10);
      const sec = parseInt(match[2], 10);
      let fracMs = 0;
      if (match[3]) {
        if (match[3].length === 1) fracMs = parseInt(match[3], 10) * 100;
        else if (match[3].length === 2) fracMs = parseInt(match[3], 10) * 10;
        else fracMs = parseInt(match[3].slice(0, 3), 10);
      }
      timestamps.push((min * 60 + sec) * 1000 + fracMs);
      lastIndex = timestampRegex.lastIndex;
    }

    if (timestamps.length > 0) {
      const content = trimmed.slice(lastIndex).trim();
      const cleanText = content.replace(/<\d{1,2}:\d{2}(?:[.:]\d{1,3})?>/g, '').trim();
      if (cleanText) {
        for (const ts of timestamps) {
          tempLines.push({
            timeMs: Math.max(0, ts + globalOffsetMs),
            text: cleanText,
            rawContent: content,
          });
        }
      }
    }
  }

  tempLines.sort((a, b) => a.timeMs - b.timeMs);

  const parsedLines: SyncedLine[] = [];
  const wordTokenRegex = /<(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?>([^<]*)/g;

  for (let i = 0; i < tempLines.length; i++) {
    const item = tempLines[i];
    const nextItem = tempLines[i + 1];
    const endTimeMs = nextItem ? nextItem.timeMs : item.timeMs + 4500;
    const words: LyricWord[] = [];

    wordTokenRegex.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = wordTokenRegex.exec(item.rawContent)) !== null) {
      const wMin = parseInt(match[1], 10);
      const wSec = parseInt(match[2], 10);
      let wFrac = 0;
      if (match[3]) {
        if (match[3].length === 1) wFrac = parseInt(match[3], 10) * 100;
        else if (match[3].length === 2) wFrac = parseInt(match[3], 10) * 10;
        else wFrac = parseInt(match[3].slice(0, 3), 10);
      }
      const wTimeMs = Math.max(0, (wMin * 60 + wSec) * 1000 + wFrac + globalOffsetMs);
      const wText = match[4];
      if (wText) {
        words.push({ timeMs: wTimeMs, text: wText });
      }
    }

    if (words.length === 0) {
      const tokens = item.text.split(/(\s+)/).filter(Boolean);
      const totalChars = tokens.reduce((acc, t) => acc + (t.trim().length > 0 ? t.length : 0), 0);
      const rawGap = Math.max(800, endTimeMs - item.timeMs);
      const lineDuration = Math.max(600, Math.min(rawGap * 0.78, 4800));
      let elapsedMs = 0;

      for (let j = 0; j < tokens.length; j++) {
        const token = tokens[j];
        const isSpace = token.trim().length === 0;
        const charWeight = isSpace ? 0.2 : token.length;
        const fraction = totalChars > 0 ? charWeight / (totalChars + 0.2 * tokens.length) : 1 / tokens.length;
        const wTimeMs = item.timeMs + Math.round(elapsedMs);
        words.push({ timeMs: wTimeMs, text: token });
        elapsedMs += fraction * lineDuration;
      }
    }

    parsedLines.push({
      timeMs: item.timeMs,
      endTimeMs,
      text: item.text,
      words,
    });
  }

  return parsedLines;
}
