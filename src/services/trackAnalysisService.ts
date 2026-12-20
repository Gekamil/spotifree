/**
 * Real track analysis: uses a bounded sample of a song's audio (same-origin
 * /api/audio/chunk), decodes it in the browser and measures BPM, beat grid, key and
 * structure in a Web Worker. Results are cached per track (localStorage) and picked up
 * automatically by resolveClientSideRealFeature, the DJ planner, the badges and the editor.
 *
 * When audio is not reachable, the real BPM from Deezer (via /api/audio-features) is used.
 */
import { getLocalTrackUrl, isLocalTrackId } from '../utils/localFiles';
import { API_BASE } from '../config';
import type { Track } from '../types/spotify';
import { analyzeAudio, toAnalysisSignal, type AudioAnalysisResult } from '../utils/audioAnalysis';
import {
  cleanTrackId,
  resolveClientSideRealFeature,
  reusableAnalysis,
  getCamelotKey,
  getTrackAnalysis,
  setTrackAnalysis,
  type TrackAnalysisData,
} from '../utils/audioFeatures';

type AnalyzableTrack = Pick<Track, 'id' | 'name' | 'artists' | 'duration_ms'>;

// Temporary audio for the playlist DJ only. Never persist it in the downloads library.
const recentAudio = new Map<string, Blob>();
const pendingAudio = new Map<string, Promise<Blob | null>>();

// A mashup may use an existing recording. Never initiate a download here.
export function cachedDJRecording(id: string): Blob | undefined {
  const prefix = cleanTrackId(id) + ':';
  for (const [key, audio] of recentAudio) if (key.startsWith(prefix)) return audio;
}

export function readDJStream(track: AnalyzableTrack, videoId?: string | null): Promise<Blob | null> {
  const key = cleanTrackId(track.id) + ':' + (videoId || '');
  const cached = recentAudio.get(key);
  if (cached) return Promise.resolve(cached);
  const pending = pendingAudio.get(key);
  if (pending) return pending;
  const job = fetchDJStream(track, videoId).then(audio => {
    if (audio) {
      // Only retain the last pair, never the entire playlist.
      if (recentAudio.size >= 2) recentAudio.delete(recentAudio.keys().next().value!);
      recentAudio.set(key, audio);
    }
    return audio;
  }).finally(() => pendingAudio.delete(key));
  pendingAudio.set(key, job);
  return job;
}

// Keep the alternative out of the two-slot playlist cache.
export async function inspectBufferedBacking(track: AnalyzableTrack, originalUrl: string, sourceId: string, start: number, duration: number) {
  if (!originalUrl.startsWith('blob:') || typeof Worker === 'undefined') return null;
  const backing = recentAudio.get(cleanTrackId(track.id) + ':' + sourceId);
  if (!backing) return null;
  const original = await fetch(originalUrl).then(response => response.blob());
  if (original.size > 16 * 1024 * 1024 || original === backing) return null;
  const sr = 8000;
  const context = new OfflineAudioContext(1, 1, sr);
  const decode = async (blob: Blob) => {
    const audio = await context.decodeAudioData(await blob.arrayBuffer());
    const end = Math.ceil((start + duration + 0.4) * sr);
    return audio.getChannelData(0).slice(0, end);
  };
  const a = await decode(original);
  const b = await decode(backing);
  const job = new Worker(new URL('../workers/audioAnalysis.worker.ts', import.meta.url), { type: 'module' });
  try {
    return await new Promise<number | null>((resolve) => {
      const timer = setTimeout(() => resolve(null), 3000);
      job.onmessage = event => {
        clearTimeout(timer);
        resolve(Number.isFinite(event.data.shift) ? event.data.shift : null);
      };
      job.onerror = () => {
        clearTimeout(timer);
        resolve(null);
      };
      job.postMessage({ type: 'align', a, b, sr, start, duration }, [a.buffer, b.buffer]);
    });
  } finally {
    job.terminate();
  }
}

async function fetchDJStream(track: AnalyzableTrack, videoId?: string | null): Promise<Blob | null> {
  const title = track.name || '';
  const artist = track.artists?.[0]?.name || '';
  const params = new URLSearchParams({ title, artist, q: (title + ' ' + artist).trim(), trackId: cleanTrackId(track.id) });
  if (track.duration_ms > 35000) params.set('duration', String(Math.round(track.duration_ms / 1000)));
  if (videoId) params.set('videoId', videoId);
  const limit = 16 * 1024 * 1024;
  const parts: ArrayBuffer[] = [];
  let offset = 0;
  let total = 0;
  let type = '';
  const signal = AbortSignal.timeout?.(35000);
  for (let i = 0; i < 32; i++) {
    const end = Math.min(total || limit, offset + 2097152) - 1;
    const res = await fetch(API_BASE + '/api/audio/stream?' + params, {
      headers: { Range: 'bytes=' + offset + '-' + end }, signal,
    });
    if (!res.ok || res.headers.get('x-audio-source') === 'preview') return null;
    const range = res.headers.get('content-range')?.match(/^bytes (\d+)-(\d+)\/(\d+)$/i);
    if (res.status === 206 ? !range || Number(range[1]) !== offset : offset !== 0) return null;
    const length = Number(range?.[3] || res.headers.get('x-total-length') || res.headers.get('content-length'));
    if (!Number.isSafeInteger(length) || length < 60000 || length > limit || (total && total !== length)) return null;
    total = length;
    const source = res.headers.get('x-video-id');
    if (source && params.has('videoId') && params.get('videoId') !== source) return null;
    if (source) params.set('videoId', source);
    type ||= res.headers.get('content-type') || 'audio/mp4';
    const part = await res.arrayBuffer();
    if (!part.byteLength || (range && Number(range[2]) !== offset + part.byteLength - 1)) return null;
    offset += part.byteLength;
    if (offset > total) return null;
    parts.push(part);
    if (offset === total) return new Blob(parts, { type });
  }
  return null;
}

// Store only the last few compressed excerpts in memory. decodeAudioData
// detaches the input buffer, so each consumer gets its own Blob.arrayBuffer().
const snippets = new Map<string, Blob>();
const snippetJobs = new Map<string, Promise<Blob | null>>();
export function mashupClip(track: AnalyzableTrack): Promise<Blob | null> {
  const title = track.name || '', artist = track.artists?.[0]?.name || '';
  const params = new URLSearchParams({ q:(title+' '+artist).trim(), title, artist });
  const key = params.toString();
  const cached = snippets.get(key);
  if (cached) return Promise.resolve(cached);
  const pending = snippetJobs.get(key);
  if (pending) return pending;
  const job = fetch(API_BASE+'/api/audio/chunk?'+key,{signal:AbortSignal.timeout(14000)})
    .then(async res=>{
      if (!res.ok) return null;
      const clip = await res.blob();
      if (clip.size <= 60000 || clip.size > 3*1024*1024) return null;
      if (snippets.size >= 4) snippets.delete(snippets.keys().next().value!);
      snippets.set(key,clip);
      return clip;
    }).catch(()=>null).finally(()=>snippetJobs.delete(key));
  snippetJobs.set(key,job);
  return job;
}

const inflight = new Map<string, Promise<TrackAnalysisData | null>>();
const failedAt = new Map<string, number>();
const RETRY_AFTER_MS = 20 * 60 * 1000;
// Overlap network waits. Keep a single DSP worker and cap concurrent decodes.
const lanes = [Promise.resolve() as Promise<unknown>, Promise.resolve() as Promise<unknown>];
let lane = 0;

// --- Worker plumbing --------------------------------------------------------
let worker: Worker | null = null;
let workerBroken = false;
let reqCounter = 0;
const pending = new Map<number, { resolve: (r: AudioAnalysisResult) => void; reject: (e: unknown) => void }>();

function getWorker(): Worker | null {
  if (workerBroken || typeof Worker === 'undefined') return null;
  if (worker) return worker;
  try {
    worker = new Worker(new URL('../workers/audioAnalysis.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (e: MessageEvent<{ reqId: number; result?: AudioAnalysisResult; error?: string }>) => {
      const p = pending.get(e.data.reqId);
      if (!p) return;
      pending.delete(e.data.reqId);
      if (e.data.result) p.resolve(e.data.result);
      else p.reject(new Error(e.data.error || 'analysis failed'));
    };
    worker.onerror = () => {
      workerBroken = true;
      for (const p of pending.values()) p.reject(new Error('worker error'));
      pending.clear();
      worker = null;
    };
    return worker;
  } catch {
    workerBroken = true;
    return null;
  }
}

function runAnalysis(channels: Float32Array[], sampleRate: number, detailed: boolean): Promise<AudioAnalysisResult> {
  // Mono ~11 kHz first (cheap): ~8x less data to move, and we keep it for a main-thread fallback
  const { signal, sr } = toAnalysisSignal(channels, sampleRate);
  const w = getWorker();
  if (!w) return Promise.resolve(analyzeAudio([signal], sr));
  return (new Promise<AudioAnalysisResult>((resolve, reject) => {
    const reqId = ++reqCounter;
    pending.set(reqId, { resolve, reject });
    const copy = signal.slice();
    w.postMessage({ reqId, channels: [copy], sampleRate: sr, detailed }, [copy.buffer]);
    setTimeout(() => {
      if (pending.has(reqId)) {
        pending.delete(reqId);
        reject(new Error('worker timeout'));
      }
    }, 20000);
  })).catch(() => analyzeAudio([signal], sr));
}

// --- Public API -------------------------------------------------------------
export function hasMeasuredAudio(trackId: string): boolean {
  return getTrackAnalysis(trackId)?.tempoSource === 'analysis';
}

/**
 * Measures a track from its real audio. Bounded and cached.
 * Pass `videoId` when known to skip the search on the server.
 */
export function analyzeTrackAudio(track: AnalyzableTrack, opts: { videoId?: string | null; audioUrl?: string | null; measureEnd?: boolean } = {}): Promise<TrackAnalysisData | null> {
  const id = cleanTrackId(track?.id);
  if (!id) return Promise.resolve(null);
  const existing = getTrackAnalysis(id);
  const local = isLocalTrackId(id);
  const blob = opts.audioUrl?.startsWith('blob:') ? opts.audioUrl : null;
  const full = opts.measureEnd && !local && !blob && /^[a-zA-Z0-9]{22}$/.test(id);
  const recording = local ? id : blob || (full ? 'stream:' + (opts.videoId || id) : opts.videoId || 'lookup');
  const key = JSON.stringify([id, recording, !!opts.measureEnd]);
  if (existing && reusableAnalysis(existing, recording, opts.measureEnd)) return Promise.resolve(existing);
  const failed = failedAt.get(key);
  if (failed && Date.now() - failed < RETRY_AFTER_MS) return Promise.resolve(existing);
  const running = inflight.get(key);
  if (running) return running;
  const run = () => doAnalyze(track, id, recording, blob, opts.videoId, opts.measureEnd);
  const slot = lane++ % lanes.length;
  const job = lanes[slot].then(run, run);
  lanes[slot] = job;
  const p = job
    .catch((err) => {
      failedAt.set(key, Date.now());
      console.info('[TrackAnalysis] Real audio not available for', track?.name, '-', err?.message || err);
      return getTrackAnalysis(id);
    })
    .finally(() => inflight.delete(key));
  inflight.set(key, p);
  return p;
}

async function doAnalyze(track: AnalyzableTrack, id: string, recording: string, blob: string | null, videoId?: string | null, needEnd = false): Promise<TrackAnalysisData | null> {
  if (typeof window === 'undefined') return null;
  const already = getTrackAnalysis(id);
  if (already?.head?.voiced && reusableAnalysis(already, recording, needEnd)) return already;
  if (isLocalTrackId(id)) {
    blob = await getLocalTrackUrl(id);
    if (!blob) return null;
  }

  const q = `${track.name || ''} ${track.artists?.[0]?.name || ''}`.trim();
  const params = new URLSearchParams({ q, title: track.name || '', artist: track.artists?.[0]?.name || '' });
  if (!needEnd) params.set('sample','1');
  if (videoId && /^[\w-]{11}$/.test(videoId)) params.set('id', videoId);
  const url = blob || `${API_BASE}/api/audio/chunk?${params.toString()}`;

  // YouTube's media servers fail intermittently (403/5xx): retry once after a short pause.
  // The server falls back to the song's official 30 s preview when the full audio is blocked.
  let buf: ArrayBuffer | null = null;
  if (recording.startsWith('stream:')) {
    const entry = await readDJStream(track, videoId);
    if (entry) buf = await entry.arrayBuffer();
    if (!buf && (videoId || already?.head)) throw new Error('incomplete stream');
  }
  let isPreview = false;
  let lastErr = '';
  for (let attempt = 0; attempt < (blob ? 1 : 2) && !buf; attempt++) {
    if (attempt > 0) await new Promise((r) => setTimeout(r, 2500));
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout ? AbortSignal.timeout(30000) : undefined });
      if (!res.ok) {
        lastErr = `chunk ${res.status}`;
        if (res.status === 404) break;
        continue;
      }
      if (Number(res.headers.get('Content-Length')) > 64 * 1024 * 1024) return already;
      const b = await res.arrayBuffer();
      if (b.byteLength < 60000) {
        lastErr = 'chunk too small';
        continue;
      }
      isPreview = res.headers.get('X-Audio-Source') === 'preview';
      buf = b;
    } catch (e: any) {
      lastErr = e?.message || 'network';
    }
  }
  if (!buf) throw new Error(lastErr || 'chunk failed');

  const Ctx: typeof OfflineAudioContext | undefined = (window as any).OfflineAudioContext || (window as any).webkitOfflineAudioContext;
  if (!Ctx) throw new Error('no OfflineAudioContext');
  const ctx = new Ctx(1, 1, 22050);
  const audio = await ctx.decodeAudioData(buf);
  const channels: Float32Array[] = [];
  for (let c = 0; c < Math.min(2, audio.numberOfChannels); c++) channels.push(audio.getChannelData(c));

  const r = await runAnalysis(channels, audio.sampleRate, needEnd);
  const trackDur = track.duration_ms ? track.duration_ms / 1000 : 0;
  // The chunk may not reach the end of long songs: only keep outro info if it does
  const coversEnd = !isPreview && (blob !== null || (trackDur > 0 && Math.abs(r.durationSec - trackDur) <= 1.5));
  const prev = getTrackAnalysis(id);
  if (r.tempoConfidence < 0.2 && prev?.tempoSource === 'deezer') return prev;
  let tempo = r.tempo;
  let gridUnreliable = false;
  let tempoRelErr: number | undefined;
  // Fuse with Deezer's BPM when it exists: if our estimate is a metrical multiple of it
  // (x2, /2, 3:2, 2:3), take the multiple that agrees with Deezer.
  // A fresh decode can move from a triplet subdivision to the pulse or
  // vice versa. Keep the prior reference and withhold the disputed grid.
  if (prev?.tempoSource === 'analysis' && prev.tempo > 40 &&
      [1.5, 2 / 3].some(ratio => Math.abs(tempo / prev.tempo - ratio) < 0.012)) {
    tempo = prev.tempo;
    gridUnreliable = true;
  }
  if (prev?.tempoSource === 'deezer' && prev.tempo > 40) {
    let best = tempo;
    let bestRatio = 1;
    let bestErr = Math.abs(tempo - prev.tempo) / prev.tempo;
    for (const ratio of [2, 0.5, 2 / 3, 1.5, 4 / 3, 0.75]) {
      const cand = tempo * ratio;
      const err = Math.abs(cand - prev.tempo) / prev.tempo;
      if (err < bestErr) {
        bestErr = err;
        best = cand;
        bestRatio = ratio;
      }
    }
    if (bestErr <= 0.04) {
      tempo = Math.round(best * 10) / 10;
      tempoRelErr = bestErr;
      // A 3:2-type correction means our beat grid was on the wrong pulse: don't use it
      if (bestRatio !== 1 && bestRatio !== 2 && bestRatio !== 0.5) gridUnreliable = true;
      // Same pulse but >1.5% apart: Deezer measured the whole song, ours only a chunk. Use
      // Deezer's tempo, and drop our grid (it was built on the wrong tempo and would drift).
      if (bestErr > 0.015) {
        tempo = Math.round(prev.tempo * 10) / 10;
        gridUnreliable = true;
      }
    }
  }
  if (r.tempoConfidence < 0.2) gridUnreliable = true;
  // A 30 s preview is cut from the middle of the song: its times are not song times
  if (isPreview) gridUnreliable = true;

  const data: TrackAnalysisData = {
    recording,
    head: isPreview ? undefined : r.head,
    tail: coversEnd ? r.tail : undefined,
    tempo,
    tempoSource: 'analysis',
    tempoConfidence: r.tempoConfidence,
    energy: r.energy,
    beatOffsetSec: gridUnreliable ? undefined : r.beatOffsetSec,
    downbeatOffsetSec: gridUnreliable ? undefined : r.downbeatOffsetSec,
    audioStartSec: isPreview ? undefined : r.audioStartSec,
    introEndSec: isPreview ? undefined : r.introEndSec,
    audioSource: isPreview ? 'preview' : 'full',
    outroStartSec: coversEnd ? r.outroStartSec : undefined,
    musicEndSec: coversEnd ? r.musicEndSec : undefined,
    durationSec: r.durationSec,
    tempoRelErr,
    analyzedAt: Date.now(),
  };
  // Only trust the detected key when it is clear; otherwise the planner treats it as unknown
  // instead of inventing harmonic matches.
  if (r.keyConfidence >= 0.5) {
    data.key = r.key;
    data.mode = r.mode;
    data.camelot = getCamelotKey(r.key, r.mode);
    data.keySource = 'analysis';
    data.keyConfidence = r.keyConfidence;
  }
  if (recording === 'lookup' && prev?.tail?.voiced && !data.tail?.voiced) return prev;
  setTrackAnalysis(id, data);
  return data;
}


export async function prepareDJAnalyses(tracks: AnalyzableTrack[], signal: AbortSignal, busy: () => boolean = () => false, batch?: () => void) {
  // Only probe a small number of unknown remote tracks. The current and
  // next decks still analyse their recordings on demand as playback advances.
  const connection = typeof navigator === 'undefined' ? undefined :
    (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
  let remaining = connection?.saveData ? 0 : 6;
  const seen = new Set<string>();
  const missing = tracks.filter(t => {
    const id = cleanTrackId(t.id);
    if (!id || seen.has(id) || reusableAnalysis(getTrackAnalysis(id), 'lookup')) return false;
    seen.add(id);
    if (isLocalTrackId(id)) return true;
    if (!remaining || resolveClientSideRealFeature(id,t.name).camelot) return false;
    remaining--;
    return true;
  });
  for (let i=0; i<missing.length && !signal.aborted; i+=2) {
    while (!signal.aborted && busy()) await new Promise(resolve => setTimeout(resolve, 600));
    if (signal.aborted) return;
    await Promise.all(missing.slice(i,i+2).map(track => {
      if (!isLocalTrackId(track.id) && typeof navigator !== 'undefined' && !navigator.onLine) return;
      return analyzeTrackAudio(track);
    }));
    if (!signal.aborted && ((i+2)%6 === 0 || i+2 >= missing.length)) batch?.();
  }
  // Full outros are measured by the live decks and the transition editor on demand.
}
