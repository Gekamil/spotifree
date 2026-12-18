import realFeaturesData from '../data/realAudioFeatures.json';

export interface AudioFeature {
  id: string;
  tempo: number; // BPM, including fractional measurements
  key: number; // 0-11
  mode: number; // 0 = Minor, 1 = Major
  camelot: string; // e.g. "9A", "11A", "7B"
  color: string; // Background color for badge chip
  textColor: string; // Foreground text color
  time_signature?: number;
  /** Only audio and Deezer are measurements. Legacy estimates are display-ineligible. */
  source?: 'analysis' | 'deezer' | 'catalog' | 'artist' | 'estimated';
}

// Major (mode=1) -> B
const MAJOR_CAMELOT: Record<number, string> = {
  0: '8B',
  1: '3B',
  2: '10B',
  3: '5B',
  4: '12B',
  5: '7B',
  6: '2B',
  7: '9B',
  8: '4B',
  9: '11B',
  10: '6B',
  11: '1B',
};

// Minor (mode=0) -> A
const MINOR_CAMELOT: Record<number, string> = {
  0: '5A',
  1: '12A',
  2: '7A',
  3: '2A',
  4: '9A',
  5: '4A',
  6: '11A',
  7: '6A',
  8: '1A',
  9: '8A',
  10: '3A',
  11: '10A',
};

// Authentic Camelot color wheel matching Spotify DJ mode
const CAMELOT_COLORS: Record<string, { bg: string; text: string }> = {
  '1A': { bg: '#00cba9', text: '#000000' },
  '1B': { bg: '#00cba9', text: '#000000' },
  '2A': { bg: '#00bca4', text: '#000000' },
  '2B': { bg: '#00bca4', text: '#000000' },
  '3A': { bg: '#00b4d8', text: '#000000' },
  '3B': { bg: '#00b4d8', text: '#000000' },
  '4A': { bg: '#cfa23e', text: '#000000' },
  '4B': { bg: '#cfa23e', text: '#000000' },
  '5A': { bg: '#5e60ce', text: '#ffffff' },
  '5B': { bg: '#5e60ce', text: '#ffffff' },
  '6A': { bg: '#7b2cbf', text: '#ffffff' },
  '6B': { bg: '#7b2cbf', text: '#ffffff' },
  '7A': { bg: '#ee5283', text: '#ffffff' },
  '7B': { bg: '#ee5283', text: '#ffffff' }, // Magenta / Rose (Prince Royce "7B")
  '8A': { bg: '#f94144', text: '#ffffff' },
  '8B': { bg: '#f94144', text: '#ffffff' },
  '9A': { bg: '#9d78db', text: '#ffffff' }, // Lavender / Plum (Prince Royce "9A")
  '9B': { bg: '#9d78db', text: '#ffffff' },
  '10A': { bg: '#f3722c', text: '#000000' },
  '10B': { bg: '#f3722c', text: '#000000' },
  '11A': { bg: '#54d2e8', text: '#000000' }, // Vibrant Teal / Cyan (Xtreme "11A")
  '11B': { bg: '#54d2e8', text: '#000000' },
  '12A': { bg: '#10b981', text: '#000000' },
  '12B': { bg: '#10b981', text: '#000000' },
};

export function getCamelotKey(key: number, mode: number): string {
  const safeKey = ((key % 12) + 12) % 12;
  if (mode === 1) {
    return MAJOR_CAMELOT[safeKey] || '8B';
  }
  return MINOR_CAMELOT[safeKey] || '9A';
}

export function getCamelotVisuals(camelot: string): { bg: string; text: string } {
  return CAMELOT_COLORS[camelot] || { bg: '#9d78db', text: '#ffffff' };
}

function normalizeTitle(str = '') {
  return str
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s*-\s*(bachata|remix|version|radio|edit).*/i, '')
    .replace(/\(.*\)/g, '')
    .replace(/\[.*\]/g, '')
    .replace(/\b(ft|feat|featuring)\b.*/i, '')
    .replace(/[^\w\s]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

// In-memory local cache
const FEATURE_CACHE = new Map<string, AudioFeature>();

const VERIFIED_CLIENT_DB = realFeaturesData as Record<string, { tempo: number; key: number; mode: number; camelot?: string }>;

// ============================================================================
// Real measured data (audio analysis / Deezer BPM), persisted per track
// ============================================================================

export interface TrackAnalysisData {
  head?: import('./audioAnalysis').MixEdge;
  tail?: import('./audioAnalysis').MixEdge;
  recording?: string;
  tempo: number;
  tempoSource: 'analysis' | 'deezer';
  tempoConfidence?: number;
  key?: number;
  mode?: number;
  camelot?: string;
  keySource?: 'analysis';
  keyConfidence?: number;
  energy?: number;
  beatOffsetSec?: number;
  downbeatOffsetSec?: number;
  audioStartSec?: number;
  introEndSec?: number;
  outroStartSec?: number;
  musicEndSec?: number;
  durationSec?: number;
  /** Relative difference between our measured tempo and Deezer's (when both exist) */
  tempoRelErr?: number;
  /** 'full' = the song's own audio; 'preview' = official 30 s clip (BPM/key only, no positions) */
  audioSource?: 'full' | 'preview';
  analyzedAt: number;
}

/**
 * Snaps `atSec` to the measured bar grid, or returns null when the grid can't be trusted there.
 *
 * The grid (downbeat + tempo) is fitted jointly over the analysed chunk (first ~3 MB of audio),
 * so inside that chunk it lines up with the real beats. Past the chunk it is extrapolated and
 * a tiny tempo error keeps growing (0.4% over 2 minutes ≈ 0.5 s, a whole beat). A misplaced
 * "bar line" sounds worse than not aligning at all, so we only snap where the expected drift
 * stays under a quarter of a beat.
 */
export function snapToBarGrid(an: TrackAnalysisData | null | undefined, atSec: number, mode: 'floor' | 'round' = 'floor'): number | null {
  if (!an || an.tempoSource !== 'analysis' || typeof an.downbeatOffsetSec !== 'number' || !(an.tempo > 40)) return null;
  if (typeof an.tempoConfidence === 'number' && an.tempoConfidence < 0.2) return null;
  const beat = 60 / an.tempo;
  const bar = beat * 4;
  const analysedUntil = an.durationSec || 150;
  const beyond = Math.max(0, atSec - analysedUntil);
  // Residual tempo error of the fitted grid; Deezer agreement (when known) bounds it
  const relErr = typeof an.tempoRelErr === 'number' ? Math.min(0.01, Math.max(0.002, an.tempoRelErr)) : 0.004;
  if (beyond * relErr > beat * 0.25) return null;
  const k = mode === 'round' ? Math.round((atSec - an.downbeatOffsetSec) / bar) : Math.floor((atSec - an.downbeatOffsetSec) / bar);
  return Math.max(0, an.downbeatOffsetSec + k * bar);
}

export const TRACK_ANALYSIS_EVENT = 'spotifree_track_analysis_updated';
const ANALYSIS_STORAGE_PREFIX = 'spotifree_track_analysis_v2_';
const analysisMemory = new Map<string, TrackAnalysisData | null>();

export function playlistSourceVideo(src?: string): string | undefined {
  if (!src || src.startsWith('blob:')) return;
  try {
    const url = new URL(src, 'https://localhost');
    if (!url.pathname.endsWith('/api/audio/stream')) return;
    return url.searchParams.get('videoId') || undefined;
  } catch {
    return;
  }
}

export function matchesPlaylistRecording(recording: string | undefined, src: string | undefined, localId?: string) {
  if (!recording || !src) return false;
  if (src.startsWith('blob:')) return recording === src || recording === localId;
  const video = playlistSourceVideo(src);
  return !!video && recording === 'stream:' + video;
}

export function reusableAnalysis(data: TrackAnalysisData | null | undefined, recording: string, needEnd = false) {
  return data?.tempoSource === 'analysis' && !!data.recording &&
    (recording === 'lookup' || data.recording === recording) &&
    (!needEnd || (!!data.tail?.voiced && data.audioSource !== 'preview'));
}

export function cleanTrackId(id?: string | null): string {
  return (id || '').replace(/^spotify:track:/i, '').split('?')[0].trim();
}

// Keep large beat grids outside the small synchronous storage quota.
let database: Promise<IDBDatabase | null> | undefined;
function analysisDB() {
  return database ??= new Promise<IDBDatabase | null>(resolve => {
    if (typeof indexedDB === 'undefined') return resolve(null);
    const open = indexedDB.open('spotifree-dj-analysis', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('tracks');
    open.onsuccess = () => resolve(open.result);
    open.onerror = open.onblocked = () => resolve(null);
  }).catch(() => null);
}

export async function restoreDJAnalyses(tracks: {id:string}[]) {
  const db = await analysisDB();
  if (!db) return;
  const store = db.transaction('tracks').objectStore('tracks');
  await Promise.all(tracks.map(({id}) => new Promise<void>(resolve => {
    id = cleanTrackId(id);
    const request = store.get(ANALYSIS_STORAGE_PREFIX + id);
    request.onerror = () => resolve();
    request.onsuccess = () => {
      const data = request.result as TrackAnalysisData | undefined;
      const previous = getTrackAnalysis(id);
      if (data && (!previous || previous.analyzedAt < data.analyzedAt)) {
        analysisMemory.set(id,data);
        FEATURE_CACHE.delete(id);
      }
      resolve();
    };
  })));
}

/** Real measured data for a track, if it has been analysed (memory → localStorage). */
export function getTrackAnalysis(trackId?: string | null): TrackAnalysisData | null {
  const id = cleanTrackId(trackId);
  if (!id) return null;
  if (analysisMemory.has(id)) return analysisMemory.get(id) || null;
  let data: TrackAnalysisData | null = null;
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const raw = window.localStorage.getItem(ANALYSIS_STORAGE_PREFIX + id);
      if (raw) data = JSON.parse(raw);
    }
  } catch {}
  analysisMemory.set(id, data);
  return data;
}

export function setTrackAnalysis(trackId: string, data: TrackAnalysisData): void {
  const id = cleanTrackId(trackId);
  if (!id) return;
  // Never downgrade measured audio analysis to a Deezer-only BPM
  const prev = getTrackAnalysis(id);
  if (prev && prev.tempoSource === 'analysis' && data.tempoSource !== 'analysis') return;
  analysisMemory.set(id, data);
  void analysisDB().then(db => {
    if (!db) return;
    const write = db.transaction('tracks','readwrite').objectStore('tracks');
    write.put(data, ANALYSIS_STORAGE_PREFIX + id);
  }).catch(() => {});
  FEATURE_CACHE.delete(id);
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(ANALYSIS_STORAGE_PREFIX + id, JSON.stringify(data));
    }
  } catch {}
  try {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent(TRACK_ANALYSIS_EVENT, { detail: { id } }));
    }
  } catch {}
}

/** Do not display the neutral editing clock as a measurement. */
export function bpmLabel(feature: AudioFeature): string {
  const data = getTrackAnalysis(feature.id);
  if (feature.source === 'deezer') return String(feature.tempo);
  if (feature.source === 'catalog') return '≈' + feature.tempo;
  if (feature.source !== 'analysis' || (data?.tempoConfidence ?? 0) < 0.2) return '—';
  return String(feature.tempo);
}

export function resolveClientSideRealFeature(trackId: string, trackName?: string, _artistName?: string): AudioFeature {
  const base = resolveBaseFeature(trackId, trackName);
  const measured = getTrackAnalysis(trackId);
  if (!measured) return base;

  let { key, mode } = base;
  let camelot = '';
  let source: AudioFeature['source'] = measured.tempoSource;
  if (measured.keySource === 'analysis' && typeof measured.key === 'number' && typeof measured.mode === 'number') {
    key = measured.key;
    mode = measured.mode;
    camelot = measured.camelot || getCamelotKey(measured.key, measured.mode);
    source = 'analysis';
  }
  const visuals = getCamelotVisuals(camelot);
  return {
    ...base,
    tempo: measured.tempo,
    key,
    mode,
    camelot,
    color: visuals.bg,
    textColor: visuals.text,
    source,
  };
}

// Titles alone cannot distinguish recordings. Treat catalogue matches as references only.
function resolveBaseFeature(trackId: string, trackName?: string): AudioFeature {
  const title = normalizeTitle(trackName);
  const item = Object.hasOwn(VERIFIED_CLIENT_DB, title) ? VERIFIED_CLIENT_DB[title] : undefined;
  const camelot = item ? item.camelot || getCamelotKey(item.key, item.mode) : '';
  const visuals = getCamelotVisuals(camelot);
  return {
    id: trackId,
    tempo: item?.tempo ?? 120,
    key: item?.key ?? -1,
    mode: item?.mode ?? 0,
    camelot,
    color: visuals.bg,
    textColor: visuals.text,
    time_signature: 4,
    source: item ? 'catalog' : 'estimated',
  };
}

export async function fetchAudioFeaturesBatch(
  tracks: Array<{ id: string; name?: string; artists?: Array<{ name: string }> }>, signal?: AbortSignal, onPage?: () => void
): Promise<Record<string, AudioFeature>> {
  const result: Record<string, AudioFeature> = {};
  if (!tracks || tracks.length === 0) return result;

  const toFetch: Array<{ id: string; name: string; artist: string }> = [];

  for (const t of tracks) {
    const cleanId = (t.id || '').replace(/^spotify:track:/i, '').split('?')[0].trim();
    if (!cleanId) continue;
    if (cleanId.startsWith('local-')) {
      result[cleanId] = resolveClientSideRealFeature(cleanId, t.name, t.artists?.[0]?.name);
      continue;
    }

    if (FEATURE_CACHE.has(cleanId)) {
      result[cleanId] = FEATURE_CACHE.get(cleanId)!;
    } else if (getTrackAnalysis(cleanId)) {
      // Already measured (real audio analysis or Deezer BPM): no need to ask the server
      const resolved = resolveClientSideRealFeature(cleanId, t.name, t.artists?.[0]?.name);
      FEATURE_CACHE.set(cleanId, resolved);
      result[cleanId] = resolved;
    } else {
      toFetch.push({
        id: cleanId,
        name: t.name || '',
        artist: t.artists?.[0]?.name || '',
      });
    }
  }

  if (toFetch.length === 0) {
    return result;
  }

  try {
    const headers = { 'Content-Type': 'application/json' };
    // Each server worker pool handles six lookups. Publish each page immediately.
    const distinct = [...new Map(toFetch.map(t => [t.id,t])).values()];
    for (let i=0; i<distinct.length && !signal?.aborted; i+=6) {
      const page = distinct.slice(i,i+6).filter(t => !getTrackAnalysis(t.id));
      if (!page.length) continue;
      try {
        const res = await fetch('/api/audio-features', {
          method: 'POST', headers, body: JSON.stringify({tracks:page}), signal: signal && AbortSignal.any ? AbortSignal.any([signal, AbortSignal.timeout(10000)]) : AbortSignal.timeout(10000),
        });
        if (!res.ok) continue;
        const data = await res.json();
        if (!Array.isArray(data?.audio_features)) continue;
        for (const feat of data.audio_features) {
          const tempo = Number(feat?.tempo);
          if (feat?.tempo_source === 'deezer' && tempo > 40 && tempo < 250 &&
              page.some(t=>t.id===feat.id)) {
            setTrackAnalysis(feat.id, {tempo, tempoSource:'deezer', analyzedAt:Date.now()});
          }
        }
        if (!signal?.aborted) onPage?.();
      } catch { /* A slow page must not hide the rest of the playlist. */ }
    }
  } catch (err) {
    console.warn('[AudioFeatures] API call failed, using client database:', err);
  }

  if (signal?.aborted) return result;
  // Fallback for any tracks still missing
  for (const t of tracks) {
    const cleanId = (t.id || '').replace(/^spotify:track:/i, '').split('?')[0].trim();
    if (!cleanId) continue;

    if (!result[cleanId]) {
      const resolved = resolveClientSideRealFeature(cleanId, t.name, t.artists?.[0]?.name);
      FEATURE_CACHE.set(cleanId, resolved);
      result[cleanId] = resolved;
    }
  }

  return result;
}

// ============================================================================
// Camelot & Harmonic Matching Utilities
// ============================================================================

export interface CamelotParsed {
  num: number;
  letter: 'A' | 'B';
}

export type HarmonicRelation =
  | 'exact'
  | 'relative'
  | 'adjacent'
  | 'diagonal'
  | 'energy_boost'
  | 'clash';

export interface HarmonicCompatibilityResult {
  score: number; // 0 to 100
  relation: HarmonicRelation;
  isHarmonicMatch: boolean;
  isRelativeMajorMinor: boolean;
  numDiff: number;
  sameLetter: boolean;
  description: string;
}

/**
 * Parses Camelot key string (e.g. "8A", "11B") into normalized numerical and letter components.
 */
export function parseCamelot(camelot?: string): CamelotParsed {
  const match = (camelot || '9A').match(/^(\d+)([AB])$/i);
  if (!match) return { num: 9, letter: 'A' };
  const rawNum = parseInt(match[1], 10);
  const num = (((rawNum - 1) % 12) + 12) % 12 + 1; // Normalize 1-12
  const letter = (match[2].toUpperCase() === 'B' ? 'B' : 'A') as 'A' | 'B';
  return { num, letter };
}

/**
 * Calculates modular distance along the 12-hour Camelot wheel.
 */
export function calculateCamelotDistance(camelotA?: string, camelotB?: string): {
  numDiff: number;
  sameLetter: boolean;
  cA: CamelotParsed;
  cB: CamelotParsed;
} {
  const cA = parseCamelot(camelotA);
  const cB = parseCamelot(camelotB);
  const numDiff = Math.min((cA.num - cB.num + 12) % 12, (cB.num - cA.num + 12) % 12);
  const sameLetter = cA.letter === cB.letter;
  return { numDiff, sameLetter, cA, cB };
}

/**
 * Calculates harmonic score (10-100) between two Camelot keys.
 * Delegates directly to calculateHarmonicCompatibility as Single Source of Truth.
 */
export function calculateHarmonicScore(camelotA?: string, camelotB?: string): number {
  return calculateHarmonicCompatibility(camelotA, camelotB).score;
}

/**
 * Full harmonic compatibility analysis with descriptive feedback.
 */
export function calculateHarmonicCompatibility(camelotA?: string, camelotB?: string): HarmonicCompatibilityResult {
  const { numDiff, sameLetter, cA, cB } = calculateCamelotDistance(camelotA, camelotB);
  const isHarmonicMatch = (numDiff === 0 || numDiff === 1) && sameLetter;
  const isRelativeMajorMinor = numDiff === 0 && !sameLetter;
  const forwardStep = (cB.num - cA.num + 12) % 12;

  if (numDiff === 0 && sameLetter) {
    return {
      score: 100,
      relation: 'exact',
      isHarmonicMatch,
      isRelativeMajorMinor: false,
      numDiff,
      sameLetter,
      description: 'Clave idéntica (consonancia tonal perfecta)',
    };
  }

  if (isRelativeMajorMinor) {
    return {
      score: 85,
      relation: 'relative',
      isHarmonicMatch: false,
      isRelativeMajorMinor,
      numDiff,
      sameLetter,
      description: 'Relativa mayor/menor (mismas notas de escala)',
    };
  }

  if (numDiff === 1 && sameLetter) {
    return {
      score: 90,
      relation: 'adjacent',
      isHarmonicMatch,
      isRelativeMajorMinor: false,
      numDiff,
      sameLetter,
      description: 'Quinta adyacente (modulación armónica natural)',
    };
  }

  if (numDiff === 1 && !sameLetter) {
    return {
      score: 75,
      relation: 'diagonal',
      isHarmonicMatch: false,
      isRelativeMajorMinor: false,
      numDiff,
      sameLetter,
      description: 'Modulación diagonal de modo',
    };
  }

  if (sameLetter && (forwardStep === 7 || forwardStep === 2)) {
    return {
      score: 60,
      relation: 'energy_boost',
      isHarmonicMatch: false,
      isRelativeMajorMinor: false,
      numDiff,
      sameLetter,
      description: forwardStep === 7 ? 'Salto de energía (+1 semitono)' : 'Salto de energía (+2 semitonos)',
    };
  }

  const score = Math.max(10, 60 - numDiff * 10);
  return {
    score,
    relation: 'clash',
    isHarmonicMatch: false,
    isRelativeMajorMinor: false,
    numDiff,
    sameLetter,
    description: 'Incompatible tonalmente (transición por filtro o corte)',
  };
}

/**
 * Calculates effective BPM difference taking 1:2 and 2:1 octave ratios (half-time/double-time) into account.
 */
export function calculateOctaveDelta(bpmA: number, bpmB: number): number {
  const safeA = typeof bpmA === 'number' && Number.isFinite(bpmA) && bpmA > 40 && bpmA < 240 ? bpmA : 128;
  const safeB = typeof bpmB === 'number' && Number.isFinite(bpmB) && bpmB > 40 && bpmB < 240 ? bpmB : 128;
  return Math.min(
    Math.abs(safeA - safeB),
    Math.abs(safeA - 2 * safeB),
    Math.abs(2 * safeA - safeB)
  );
}

export const calculateOctaveBpmDelta = calculateOctaveDelta;
