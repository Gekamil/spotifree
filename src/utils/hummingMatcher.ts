export interface HumMelodyEntry {
  id: string;
  title: string;
  artist: string;
  /** Chromatic semitone step intervals between consecutive melodic notes (e.g. [-1, -2, +3]). */
  intervals: number[];
  searchQuery: string;
  image?: string;
}

export interface HumMatchResult {
  entry: HumMelodyEntry;
  score: number;
  distance: number;
}

export const HUM_CONTOURS_STORAGE_KEY = 'spotifree_hum_contours_v1';

/**
 * Anti-aliased downsample of Float32 mono PCM audio to 16 kHz Int16.
 * Works cleanly in both WebAudio browser threads and Node test runners without ffmpeg.
 */
export function downsampleFloat32To16kHzInt16(
  samples: Float32Array,
  sourceSampleRate: number
): Int16Array {
  const targetRate = 16000;
  if (!samples || samples.length === 0) return new Int16Array(0);

  if (sourceSampleRate === targetRate) {
    const out = new Int16Array(samples.length);
    for (let i = 0; i < samples.length; i++) {
      const clamped = Math.max(-1, Math.min(1, samples[i]));
      out[i] = clamped < 0 ? Math.round(clamped * 32768) : Math.round(clamped * 32767);
    }
    return out;
  }

  const ratio = sourceSampleRate / targetRate;
  const newLength = Math.max(1, Math.floor(samples.length / ratio));
  const out = new Int16Array(newLength);

  let offsetBuffer = 0;
  for (let i = 0; i < newLength; i++) {
    const nextOffsetBuffer = Math.min(samples.length, Math.round((i + 1) * ratio));
    let accum = 0;
    let count = 0;
    for (let j = offsetBuffer; j < nextOffsetBuffer; j++) {
      accum += samples[j];
      count++;
    }
    const avg = count > 0 ? accum / count : samples[Math.min(samples.length - 1, offsetBuffer)];
    const clamped = Math.max(-1, Math.min(1, avg));
    out[i] = clamped < 0 ? Math.round(clamped * 32768) : Math.round(clamped * 32767);
    offsetBuffer = nextOffsetBuffer;
  }

  return out;
}

export function encodeInt16ToBase64(samples: Int16Array): string {
  const bytes = new Uint8Array(samples.buffer, samples.byteOffset, samples.byteLength);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

export function pcm16ToWavUint8Array(samples: Int16Array, sampleRate = 16000): Uint8Array {
  const dataBytes = samples.byteLength;
  const buffer = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buffer);

  const writeAscii = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeAscii(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  writeAscii(8, 'WAVE');
  writeAscii(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // AudioFormat = PCM
  view.setUint16(22, 1, true); // NumChannels = 1
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // ByteRate = sampleRate * 1 * 16/8
  view.setUint16(32, 2, true); // BlockAlign
  view.setUint16(34, 16, true); // BitsPerSample
  writeAscii(36, 'data');
  view.setUint32(40, dataBytes, true);

  const outBytes = new Uint8Array(buffer);
  outBytes.set(new Uint8Array(samples.buffer, samples.byteOffset, samples.byteLength), 44);
  return outBytes;
}

export function computeRms(samples: ArrayLike<number>): number {
  if (!samples || samples.length === 0) return 0;
  let sumSq = 0;
  for (let i = 0; i < samples.length; i++) {
    const v = samples[i];
    sumSq += v * v;
  }
  return Math.sqrt(sumSq / samples.length);
}

/**
 * YIN fundamental frequency estimator (de Cheveigne & Kawahara, 2002).
 * Accepts Float32 normalized [-1..1] audio window and returns { freqHz, confidence } or null.
 */
export function detectPitchYin(
  frame: Float32Array,
  sampleRate = 16000,
  minFreq = 75,
  maxFreq = 920,
  threshold = 0.16
): { freqHz: number; confidence: number } | null {
  const halfLen = Math.floor(frame.length / 2);
  if (halfLen < 64) return null;

  const rms = computeRms(frame);
  if (rms < 0.009) return null;

  const minTau = Math.max(2, Math.floor(sampleRate / maxFreq));
  const maxTau = Math.min(halfLen - 2, Math.floor(sampleRate / minFreq));
  if (maxTau <= minTau) return null;

  const cmndf = new Float32Array(maxTau + 1);
  cmndf[0] = 1;
  let runningSum = 0;

  for (let tau = 1; tau <= maxTau; tau++) {
    let diffSum = 0;
    for (let j = 0; j < halfLen; j++) {
      const delta = frame[j] - frame[j + tau];
      diffSum += delta * delta;
    }
    runningSum += diffSum;
    cmndf[tau] = runningSum > 0 ? (diffSum * tau) / runningSum : 1;
  }

  let tauEstimate = -1;
  for (let tau = minTau; tau <= maxTau; tau++) {
    if (cmndf[tau] < threshold) {
      while (tau + 1 <= maxTau && cmndf[tau + 1] < cmndf[tau]) {
        tau++;
      }
      tauEstimate = tau;
      break;
    }
  }

  // Soft fallback to global minimum if clearly harmonic
  if (tauEstimate === -1) {
    let bestTau = minTau;
    let bestVal = cmndf[minTau];
    for (let tau = minTau + 1; tau <= maxTau; tau++) {
      if (cmndf[tau] < bestVal) {
        bestVal = cmndf[tau];
        bestTau = tau;
      }
    }
    if (bestVal > 0.24) return null;
    tauEstimate = bestTau;
  }

  // Parabolic interpolation for sub-sample frequency accuracy
  let betterTau = tauEstimate;
  if (tauEstimate > minTau && tauEstimate < maxTau) {
    const s0 = cmndf[tauEstimate - 1];
    const s1 = cmndf[tauEstimate];
    const s2 = cmndf[tauEstimate + 1];
    const denom = 2 * s1 - s2 - s0;
    if (Math.abs(denom) > 1e-6) {
      betterTau += (s2 - s0) / (2 * denom);
    }
  }

  const freqHz = sampleRate / betterTau;
  if (!Number.isFinite(freqHz) || freqHz < minFreq || freqHz > maxFreq) {
    return null;
  }

  return {
    freqHz,
    confidence: Math.max(0, Math.min(1, 1 - cmndf[tauEstimate])),
  };
}

export function hzToMidi(freqHz: number): number {
  return 69 + 12 * Math.log2(freqHz / 440);
}

function medianOf(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 !== 0 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * Extracts a key-invariant melodic interval sequence (semitone steps) from normalized Float32 PCM audio.
 */
export function extractSemitoneIntervalsFromSamples(
  samples: Float32Array,
  sampleRate = 16000
): number[] {
  const windowSize = Math.max(512, Math.min(2048, Math.round(sampleRate * 0.064)));
  const hopSize = Math.max(128, Math.round(windowSize / 4));
  if (samples.length < windowSize) return [];

  const frameMidis: Array<number | null> = [];
  for (let start = 0; start + windowSize <= samples.length; start += hopSize) {
    const slice = samples.subarray(start, start + windowSize);
    const pitch = detectPitchYin(slice, sampleRate);
    frameMidis.push(pitch ? hzToMidi(pitch.freqHz) : null);
  }

  // 5-frame median filter over nearby voiced frames to eliminate octave jumps
  const smoothed: Array<number | null> = frameMidis.map((val, idx) => {
    if (val === null) return null;
    const neighbors: number[] = [];
    for (let k = Math.max(0, idx - 2); k <= Math.min(frameMidis.length - 1, idx + 2); k++) {
      const nv = frameMidis[k];
      if (nv !== null) neighbors.push(nv);
    }
    return neighbors.length > 0 ? medianOf(neighbors) : val;
  });

  // Segment consecutive stable pitch runs into quantized notes
  const notes: number[] = [];
  let currentCluster: number[] = [];

  const flushCluster = () => {
    if (currentCluster.length >= 3) {
      const noteMidi = Math.round(medianOf(currentCluster));
      if (notes.length === 0 || notes[notes.length - 1] !== noteMidi) {
        notes.push(noteMidi);
      }
    }
    currentCluster = [];
  };

  for (const midi of smoothed) {
    if (midi === null) {
      flushCluster();
      continue;
    }
    if (currentCluster.length === 0) {
      currentCluster.push(midi);
      continue;
    }
    const anchor = medianOf(currentCluster);
    if (Math.abs(midi - anchor) <= 0.72) {
      currentCluster.push(midi);
    } else {
      flushCluster();
      currentCluster.push(midi);
    }
  }
  flushCluster();

  if (notes.length < 2) return [];

  const intervals: number[] = [];
  for (let i = 1; i < notes.length; i++) {
    const delta = notes[i] - notes[i - 1];
    if (delta === 0) continue;
    // Ignore obvious +/-12 octave tracking slips when bigger than 14 semitones
    if (Math.abs(delta) > 14) continue;
    intervals.push(delta);
  }
  return intervals;
}

export function extractSemitoneIntervalsFromInt16(
  samples: Int16Array,
  sampleRate = 16000
): number[] {
  const floatSamples = new Float32Array(samples.length);
  for (let i = 0; i < samples.length; i++) {
    floatSamples[i] = samples[i] / 32768;
  }
  return extractSemitoneIntervalsFromSamples(floatSamples, sampleRate);
}

/**
 * Sliding Subsequence Dynamic Time Warping distance between query intervals and reference intervals.
 * Tempo-flexible and position-independent (can match chorus, verse, or intro inside full reference).
 */
export function subsequenceDtwDistance(query: number[], reference: number[]): number {
  const m = query.length;
  const n = reference.length;
  if (m === 0 || n === 0) return Number.POSITIVE_INFINITY;

  let prev = new Float64Array(n + 1);
  // Free start column in reference sequence
  prev.fill(0);

  for (let i = 1; i <= m; i++) {
    const curr = new Float64Array(n + 1);
    curr[0] = Number.POSITIVE_INFINITY;
    const qVal = query[i - 1];

    for (let j = 1; j <= n; j++) {
      const localCost = Math.min(4.5, Math.abs(qVal - reference[j - 1]));
      const minPrev = Math.min(prev[j - 1], prev[j], curr[j - 1]);
      curr[j] = localCost + minPrev;
    }
    prev = curr;
  }

  let bestEndCost = Number.POSITIVE_INFINITY;
  for (let j = 1; j <= n; j++) {
    if (prev[j] < bestEndCost) {
      bestEndCost = prev[j];
    }
  }

  return bestEndCost / m;
}

export function matchHumIntervals(
  queryIntervals: number[],
  catalog: HumMelodyEntry[],
  limit = 5
): HumMatchResult[] {
  if (!queryIntervals || queryIntervals.length < 4 || !catalog || catalog.length === 0) {
    return [];
  }

  const results: HumMatchResult[] = [];
  for (const entry of catalog) {
    if (!entry.intervals || entry.intervals.length < 4) continue;

    // Also allow matching reference as subsequence of query if user hummed multiple phrases
    const dForward = subsequenceDtwDistance(queryIntervals, entry.intervals);
    const dReverse =
      queryIntervals.length > entry.intervals.length
        ? subsequenceDtwDistance(entry.intervals, queryIntervals)
        : Number.POSITIVE_INFINITY;
    const bestDistance = Math.min(dForward, dReverse);
    const score = Math.max(0, 1 - bestDistance / 2.35);

    if (score >= 0.42) {
      results.push({ entry, score, distance: bestDistance });
    }
  }

  results.sort((a, b) => b.score - a.score || a.distance - b.distance);
  return results.slice(0, limit);
}

export function loadLearnedHumContours(): HumMelodyEntry[] {
  if (typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(HUM_CONTOURS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveLearnedHumContour(entry: HumMelodyEntry): void {
  if (typeof localStorage === 'undefined' || !entry?.id || entry.intervals.length < 5) return;
  try {
    const existing = loadLearnedHumContours().filter((e) => e.id !== entry.id);
    const next = [entry, ...existing].slice(0, 150);
    localStorage.setItem(HUM_CONTOURS_STORAGE_KEY, JSON.stringify(next));
  } catch {}
}
