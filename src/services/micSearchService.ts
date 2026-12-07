import { HUM_MELODIES_CATALOG } from '../data/humMelodiesCatalog';
import {
  computeRms,
  downsampleFloat32To16kHzInt16,
  encodeInt16ToBase64,
  extractSemitoneIntervalsFromInt16,
  loadLearnedHumContours,
  matchHumIntervals,
} from '../utils/hummingMatcher';

export type MicRecognitionPhase = 'idle' | 'listening' | 'analyzing' | 'matched' | 'error';

export interface MicSearchStatus {
  phase: MicRecognitionPhase;
  level: number;
  elapsedMs: number;
  liveTranscript?: string;
  message?: string;
}

export interface MicRecognitionResult {
  ok: boolean;
  method: 'shazam' | 'lyrics' | 'humming' | 'none';
  query: string;
  transcript: string;
  tracks: any[];
  message?: string;
}

export const MIC_RECOGNITION_EVENT = 'spotifree:mic-recognition-result';

export function mergeFloat32Chunks(chunks: Float32Array[]): Float32Array {
  let total = 0;
  for (const c of chunks) total += c.length;
  const merged = new Float32Array(total);
  let offset = 0;
  for (const c of chunks) {
    merged.set(c, offset);
    offset += c.length;
  }
  return merged;
}

export function runLocalHumMatchFromInt16(samples16k: Int16Array) {
  const intervals = extractSemitoneIntervalsFromInt16(samples16k, 16000);
  if (intervals.length < 4) return [];
  const learned = loadLearnedHumContours();
  const combinedCatalog = [...learned, ...HUM_MELODIES_CATALOG];
  return matchHumIntervals(intervals, combinedCatalog, 5).map((m) => ({
    title: m.entry.title,
    artist: m.entry.artist,
    searchQuery: m.entry.searchQuery,
    score: Number(m.score.toFixed(3)),
  }));
}

export class MicSearchSession {
  private stream: MediaStream | null = null;
  private audioCtx: AudioContext | null = null;
  private processor: ScriptProcessorNode | null = null;
  private sourceNode: MediaStreamAudioSourceNode | null = null;
  private recognition: any = null;
  private chunks: Float32Array[] = [];
  private sampleRate = 48000;
  private transcript = '';
  private stopped = false;
  private cancelled = false;
  private startedAt = 0;
  private tickTimer: ReturnType<typeof setInterval> | null = null;
  private finishResolver: ((result: MicRecognitionResult) => void) | null = null;
  private onStatus?: (status: MicSearchStatus) => void;

  constructor(onStatus?: (status: MicSearchStatus) => void) {
    this.onStatus = onStatus;
  }

  public start(maxDurationMs = 6800): Promise<MicRecognitionResult> {
    return new Promise(async (resolve) => {
      this.finishResolver = resolve;

      if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
        this.emitStatus({
          phase: 'error',
          level: 0,
          elapsedMs: 0,
          message: 'El navegador no permite acceder al micrófono.',
        });
        resolve({ ok: false, method: 'none', query: '', transcript: '', tracks: [] });
        return;
      }

      try {
        // Disable VoIP voice processing so speaker audio & hummed pitch stay clean
        this.stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: false,
            noiseSuppression: false,
            autoGainControl: true,
          },
        });
      } catch {
        this.emitStatus({
          phase: 'error',
          level: 0,
          elapsedMs: 0,
          message: 'Permiso de micrófono denegado.',
        });
        resolve({ ok: false, method: 'none', query: '', transcript: '', tracks: [] });
        return;
      }

      if (this.cancelled) {
        this.cleanupHardware();
        resolve({ ok: false, method: 'none', query: '', transcript: '', tracks: [] });
        return;
      }

      try {
        const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
        this.audioCtx = new AudioCtx();
        if (this.audioCtx.state === 'suspended') {
          await this.audioCtx.resume().catch(() => {});
        }
        this.sampleRate = this.audioCtx.sampleRate || 48000;
        this.sourceNode = this.audioCtx.createMediaStreamSource(this.stream);
        this.processor = this.audioCtx.createScriptProcessor(4096, 1, 1);

        let latestRms = 0;
        this.processor.onaudioprocess = (ev) => {
          if (this.stopped || this.cancelled) return;
          const input = ev.inputBuffer.getChannelData(0);
          const copy = new Float32Array(input.length);
          copy.set(input);
          this.chunks.push(copy);
          latestRms = computeRms(copy);
        };

        // Route through muted GainNode to avoid speaker feedback while keeping ScriptProcessor active
        const silentGain = this.audioCtx.createGain();
        silentGain.gain.value = 0;
        this.sourceNode.connect(this.processor);
        this.processor.connect(silentGain);
        silentGain.connect(this.audioCtx.destination);

        this.startSpeechRecognition();

        this.startedAt = Date.now();
        this.emitStatus({
          phase: 'listening',
          level: 0.1,
          elapsedMs: 0,
          liveTranscript: '',
          message: 'Escuchando canción, letra o tarareo...',
        });

        this.tickTimer = setInterval(() => {
          if (this.stopped || this.cancelled) return;
          const elapsedMs = Date.now() - this.startedAt;
          const normalizedLevel = Math.min(1, latestRms * 7.5);
          this.emitStatus({
            phase: 'listening',
            level: normalizedLevel,
            elapsedMs,
            liveTranscript: this.transcript,
            message: this.transcript
              ? `"${this.transcript}"`
              : 'Escuchando música, letra o tarareo...',
          });

          if (elapsedMs >= maxDurationMs) {
            void this.stopAndRecognize();
          }
        }, 120);
      } catch {
        this.cleanupHardware();
        this.emitStatus({
          phase: 'error',
          level: 0,
          elapsedMs: 0,
          message: 'No se pudo iniciar la captura de audio.',
        });
        resolve({ ok: false, method: 'none', query: '', transcript: '', tracks: [] });
      }
    });
  }

  public cancel(): void {
    this.cancelled = true;
    this.stopped = true;
    this.cleanupHardware();
    this.emitStatus({ phase: 'idle', level: 0, elapsedMs: 0 });
    this.finishResolver?.({ ok: false, method: 'none', query: '', transcript: '', tracks: [] });
    this.finishResolver = null;
  }

  public async stopAndRecognize(): Promise<void> {
    if (this.stopped) return;
    this.stopped = true;
    const elapsedMs = Date.now() - this.startedAt;
    this.cleanupHardware();

    if (this.cancelled) return;

    this.emitStatus({
      phase: 'analyzing',
      level: 0,
      elapsedMs,
      liveTranscript: this.transcript,
      message: 'Identificando audio, letra o melodía...',
    });

    const rawFloat = mergeFloat32Chunks(this.chunks);
    const pcm16k = downsampleFloat32To16kHzInt16(rawFloat, this.sampleRate);
    const rms = computeRms(rawFloat);
    const cleanTranscript = this.transcript.trim();
    const humCandidates = rms >= 0.008 ? runLocalHumMatchFromInt16(pcm16k) : [];

    if (rms < 0.004 && !cleanTranscript && humCandidates.length === 0) {
      const emptyResult: MicRecognitionResult = {
        ok: false,
        method: 'none',
        query: '',
        transcript: '',
        tracks: [],
        message: 'No se detectó sonido claro. Acércate al audio o tararea más fuerte.',
      };
      this.emitStatus({ phase: 'error', level: 0, elapsedMs, message: emptyResult.message });
      this.finishResolver?.(emptyResult);
      this.finishResolver = null;
      return;
    }

    try {
      const pcm16kBase64 = pcm16k.length >= 16000 ? encodeInt16ToBase64(pcm16k) : '';
      const res = await fetch('/api/search?action=recognize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pcm16kBase64,
          transcript: cleanTranscript,
          humCandidates,
        }),
      });

      const data = await res.json();
      const tracks = Array.isArray(data?.tracks) ? data.tracks : [];
      const result: MicRecognitionResult = {
        ok: Boolean(data?.ok || tracks.length > 0 || data?.query),
        method: data?.method || (cleanTranscript ? 'lyrics' : humCandidates.length ? 'humming' : 'none'),
        query: data?.query || cleanTranscript || humCandidates[0]?.searchQuery || '',
        transcript: data?.transcript || cleanTranscript,
        tracks,
      };

      if (result.ok) {
        this.emitStatus({
          phase: 'matched',
          level: 0,
          elapsedMs,
          liveTranscript: result.transcript,
          message: result.tracks[0]
            ? `Encontrada: ${result.tracks[0].name}`
            : `Buscando "${result.query}"`,
        });
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent(MIC_RECOGNITION_EVENT, { detail: result }));
        }
      } else {
        this.emitStatus({
          phase: 'error',
          level: 0,
          elapsedMs,
          message: 'No se encontró coincidencia exacta. Prueba cantando más letra o acercando la música.',
        });
      }

      this.finishResolver?.(result);
      this.finishResolver = null;
    } catch {
      // Fallback gracefully to local hum match or speech transcript
      const fallbackQuery = cleanTranscript || humCandidates[0]?.searchQuery || '';
      const fallbackResult: MicRecognitionResult = {
        ok: Boolean(fallbackQuery),
        method: cleanTranscript ? 'lyrics' : humCandidates.length ? 'humming' : 'none',
        query: fallbackQuery,
        transcript: cleanTranscript,
        tracks: [],
      };
      this.emitStatus({
        phase: fallbackResult.ok ? 'matched' : 'error',
        level: 0,
        elapsedMs,
        message: fallbackResult.ok
          ? `Buscando "${fallbackQuery}"`
          : 'Error de conexión al analizar el audio.',
      });
      if (fallbackResult.ok && typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent(MIC_RECOGNITION_EVENT, { detail: fallbackResult }));
      }
      this.finishResolver?.(fallbackResult);
      this.finishResolver = null;
    }
  }

  private startSpeechRecognition(): void {
    try {
      const SR = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
      if (!SR) return;
      const rec = new SR();
      rec.continuous = true;
      rec.interimResults = true;
      rec.lang = typeof navigator !== 'undefined' && navigator.language ? navigator.language : 'es-ES';
      rec.onresult = (event: any) => {
        let combined = '';
        for (let i = 0; i < event.results.length; i++) {
          combined += ' ' + (event.results[i]?.[0]?.transcript || '');
        }
        this.transcript = combined.trim();
      };
      rec.onerror = () => {};
      rec.start();
      this.recognition = rec;
    } catch {
      this.recognition = null;
    }
  }

  private cleanupHardware(): void {
    if (this.tickTimer) {
      clearInterval(this.tickTimer);
      this.tickTimer = null;
    }
    try {
      this.recognition?.stop();
    } catch {}
    this.recognition = null;

    try {
      this.processor?.disconnect();
      this.sourceNode?.disconnect();
    } catch {}
    this.processor = null;
    this.sourceNode = null;

    try {
      this.audioCtx?.close();
    } catch {}
    this.audioCtx = null;

    if (this.stream) {
      for (const track of this.stream.getTracks()) {
        try {
          track.stop();
        } catch {}
      }
      this.stream = null;
    }
  }

  private emitStatus(status: MicSearchStatus): void {
    this.onStatus?.(status);
  }
}
