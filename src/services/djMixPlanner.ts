import { mashupsEnabled } from '../utils/mashupSettings.ts';
/** Playlist ordering, pair analysis and shared playback / audition envelopes. */
import type { Track } from '../types/spotify';
import type { DJTransitionConfig, TransitionPreset, VolumeEnvelope, EQFilterMode, DJFXMode } from './djTransitionService.ts';
import {
  calculateHarmonicCompatibility,
  calculateOctaveDelta,
  cleanTrackId,
  getTrackAnalysis,
  resolveClientSideRealFeature,
  snapToBarGrid,
  type TrackAnalysisData,
} from '../utils/audioFeatures.ts';

export type MixIntensity = 'basic' | 'smooth' | 'wow';

export interface MixTrackInfo {
  id: string;
  name?: string;
  tempo: number;
  tempoReliable: boolean;
  camelot?: string;
  keyReliable: boolean;
  /** Key comes from our own audio measurement (less certain than catalog data) */
  keyMeasured?: boolean;
  energy?: number;
  analysis?: TrackAnalysisData | null;
  durationSec?: number;
}

export interface PlannedTransition extends DJTransitionConfig {
  fusionRejected?: string;
  intensity: MixIntensity;
  reason: string;
  mixInSec: number;
}

// ---------------------------------------------------------------------------
// Seeded randomness
// ---------------------------------------------------------------------------
export function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

// ---------------------------------------------------------------------------
// Session state (seed changes every time DJ mode is switched on)
// ---------------------------------------------------------------------------
const SEED_KEY = 'spotifree_dj_session_seed';
let memorySeed = Math.floor(Math.random() * 2 ** 31);
const recentPresets: Array<{ preset: TransitionPreset; intensity: MixIntensity }> = [];
// Audio prefetch is separate from inexpensive metadata lookups.
export function playlistPreloadDepth(position: number, duration: number, fusion: boolean) {
  if (!Number.isFinite(position) || !Number.isFinite(duration) || duration <= 0 || position <= 0) return 0;
  // Leave enough time for two slow requests even on short tracks.
  const at = Math.min(duration / 2, Math.max(duration * 0.15, duration - 45));
  return position >= at ? (fusion ? 2 : 1) : 0;
}

const planMemo = new Map<string, PlannedTransition>();

export function getDJSessionSeed(): number {
  try {
    if (typeof window !== 'undefined') {
      const v = Number(window.localStorage.getItem(SEED_KEY));
      if (Number.isFinite(v) && v > 0) return v;
    }
  } catch {}
  return memorySeed;
}

/** Starts a fresh DJ session: new order, new flavour, new transition choices. */
export function startNewDJSession(): number {
  const seed = 1 + Math.floor(Math.random() * (2 ** 31 - 2));
  memorySeed = seed;
  planMemo.clear();
  recentPresets.length = 0;
  try {
    if (typeof window !== 'undefined') window.localStorage.setItem(SEED_KEY, String(seed));
  } catch {}
  return seed;
}

export type SessionFlavour = 'fluida' | 'club' | 'radio';
export function getSessionFlavour(seed = getDJSessionSeed()): SessionFlavour {
  return (['fluida', 'club', 'radio'] as const)[seed % 3];
}

/** Called by the engine when a transition actually starts, to keep variety across the set. */
export function recordTransitionUsed(preset: TransitionPreset, intensity: MixIntensity) {
  recentPresets.push({ preset, intensity });
  if (recentPresets.length > 8) recentPresets.shift();
}

export function getRecentTransitions() {
  return [...recentPresets];
}

// ---------------------------------------------------------------------------
// Track info
// ---------------------------------------------------------------------------
export function getMixTrackInfo(track: Pick<Track, 'id' | 'name' | 'artists' | 'duration_ms'>): MixTrackInfo {
  const feat = resolveClientSideRealFeature(track.id, track.name, track.artists?.[0]?.name);
  const analysis = getTrackAnalysis(track.id);
  return {
    id: cleanTrackId(track.id),
    name: track.name,
    tempo: feat.source === 'analysis' && (analysis?.tempoConfidence ?? 0) < 0.2 ? 120 : feat.tempo,
    tempoReliable: feat.source === 'catalog' || feat.source === 'deezer' || (feat.source === 'analysis' && (analysis?.tempoConfidence ?? 0) >= 0.2),
    camelot: feat.camelot,
    keyReliable: Boolean(feat.camelot),
    keyMeasured: feat.source === 'analysis',
    energy: analysis?.energy,
    analysis,
    durationSec: track.duration_ms ? track.duration_ms / 1000 : analysis?.durationSec,
  };
}

// ---------------------------------------------------------------------------
// Relations
// ---------------------------------------------------------------------------
export type TempoRelation = 'same' | 'close' | 'moderate' | 'far';

export function tempoRelation(a: number, b: number): { relation: TempoRelation; delta: number; pct: number; octave: boolean } {
  const raw = Math.abs(a - b);
  const oct = calculateOctaveDelta(a, b);
  const octave = raw >= 18 && oct <= 4;
  const delta = octave ? oct : raw;
  const pct = (delta / Math.max(1, Math.min(a, b))) * 100;
  const relation: TempoRelation = pct <= 3 ? 'same' : pct <= 6 ? 'close' : pct <= 12 ? 'moderate' : 'far';
  return { relation, delta: Math.round(delta * 10) / 10, pct, octave };
}

export type KeyRelation = 'compatible' | 'boost' | 'clash' | 'unknown';

export function keyRelation(a: MixTrackInfo, b: MixTrackInfo): { relation: KeyRelation; label: string } {
  if (!a.keyReliable || !b.keyReliable || !a.camelot || !b.camelot) return { relation: 'unknown', label: 'tono sin medir' };
  const h = calculateHarmonicCompatibility(a.camelot, b.camelot);
  if (h.relation === 'exact' || h.relation === 'adjacent' || h.relation === 'relative') {
    return { relation: 'compatible', label: `${a.camelot} → ${b.camelot}, tonos compatibles` };
  }
  if (h.relation === 'energy_boost' || h.relation === 'diagonal') {
    return { relation: 'boost', label: `${a.camelot} → ${b.camelot}, subida de tono` };
  }
  return { relation: 'clash', label: `${a.camelot} → ${b.camelot}, tonos que chocan` };
}

// ---------------------------------------------------------------------------
// Candidate styles
// ---------------------------------------------------------------------------
interface Candidate {
  preset: TransitionPreset;
  compases: number;
  volumeEnvelope: VolumeEnvelope;
  eqMode: EQFilterMode;
  fxMode: DJFXMode;
  intensity: MixIntensity;
  title: string;
  what: string; // what it does, in plain words
  weight: number;
  enterAtDrop?: boolean; // B enters at its first full-energy section
}

const C = (
  preset: TransitionPreset,
  compases: number,
  volumeEnvelope: VolumeEnvelope,
  eqMode: EQFilterMode,
  fxMode: DJFXMode,
  intensity: MixIntensity,
  title: string,
  what: string,
  weight: number,
  enterAtDrop = false
): Candidate => ({ preset, compases, volumeEnvelope, eqMode, fxMode, intensity, title, what, weight, enterAtDrop });

/*
 * How the DJ mixes (redesigned). The songs play in YouTube players: only their volume can be
 * moved, and each one starts with an unpredictable delay, so two beats can never be locked
 * together. What sounds good under those limits (as in Mixxx's Auto DJ "full intro + outro"):
 *  - choose WHERE to mix: B's intro plays over A's ending, and B's first strong part lands when
 *    A's music ends; silent starts / ends are skipped;
 *  - keep the moment where both songs are loud short (no long flamming drums);
 *  - smooth volume curves in decibels (how the ear hears), and real cuts on A's bar line with B
 *    already running silently, so B enters exactly at its strong part.
 * No fake effects made with volume (echo, roll, vinyl, bass swap) and no synthesized hits: those
 * are what made the old transitions sound bad. Only one optional soft sweep before a "Subidón".
 * Four styles: Mezcla (blend), Fundido (fade), Corte en el 1 (cut), Subidón (build into the drop).
 */
function candidatesFor(t: TempoRelation, k: KeyRelation, energyUp: number): Candidate[] {
  const up = Math.max(0, energyUp);
  const list: Candidate[] = [];
  const blend = (bars: number, title: string, what: string, w: number) =>
    list.push(C('automatica', bars, 'superposicion', 'intercambio_graves_central', 'ninguno', 'smooth', title, what, w));
  const fade = (bars: number, what: string, w: number) =>
    list.push(C('fundido', bars, 'curva_s', 'sin_filtro', 'ninguno', 'basic', 'Fundido', what, w));
  const build = (bars: number, what: string, w: number) =>
    list.push(C('crescendo', bars, 'curva_s', 'intercambio_gradual', 'ninguno', 'wow', 'Subidón', what, w, true));

  if (t === 'same' || t === 'close') {
    const keysOk = k === 'compatible' || k === 'boost' || k === 'unknown';
    if (keysOk) {
      blend(8, 'Mezcla larga', 'la intro de B suena sobre el final de A y B toma el relevo justo cuando A termina', t === 'same' ? 3 : 1);
      blend(4, 'Mezcla', 'B entra desde lejos sobre el final de A y se queda con la pista en el último compás', 3);
    } else {
      // Keys that clash: overlap as little as possible with smooth fade
      blend(4, 'Mezcla corta', 'mezcla corta con disolución armónica', 2.0);
    }
    fade(2, 'fundido cruzado de dos compases con curva suave', 2.5);
    if (up >= 0.1) build(2, 'B tiene más energía: A sostiene con fundido y B entra en su parte fuerte', 1.5 + up * 4);
  } else if (t === 'moderate') {
    fade(2, 'fundido suave de dos compases sin choque de tempos', 3.5);
    blend(4, 'Mezcla adaptativa', 'mezcla adaptativa con atenuación armónica progresiva', 2.5);
    if (up >= 0.1) build(2, 'B tiene más energía: A sostiene con fundido y B entra con impacto', 1.2 + up * 4);
  } else {
    fade(2, 'fundido limpio y progresivo para cambio suave', 3.5);
    blend(4, 'Disolución', 'disolución suave sin solapar ritmos', 2.0);
    if (up >= 0.1) build(2, 'B tiene más energía: A sostiene con fundido y B entra con impacto', 1.0 + up * 4);
  }
  return list;
}

/** The four mixing styles (any saved / older preset maps onto one of them) */
export type MixStyle = 'blend' | 'fade' | 'linear' | 'cut' | 'build';
export function mixStyleOf(config: Pick<DJTransitionConfig, 'preset' | 'volumeEnvelope'>): MixStyle {
  const preset = config.preset;
  const env = config.volumeEnvelope;
  if (preset === 'crescendo') return 'build';
  if (preset === 'corte' || preset === 'beat_roll' || preset === 'freno_vinilo' || env === 'corte_directo') return 'cut';
  if (preset === 'fundido' || preset === 'eco_out') return env === 'lineal' ? 'linear' : 'fade';
  if (env === 'lineal') return 'linear';
  if (env === 'curva_s') return 'fade';
  return 'blend';
}

/** Name of the style as shown to the user */
export function mixStyleName(style: MixStyle): string {
  if (style === 'build') return 'Subidón';
  if (style === 'cut') return 'Corte en el 1';
  if (style === 'fade' || style === 'linear') return 'Fundido';
  return 'Mezcla';
}

/**
 * Where song B starts so the mix lands right: for blends, B's intro ends when the mix ends
 * (A's music ends there); for cuts / builds, B's strong part (or first downbeat) is exactly at
 * the swap. B plays silently until it is heard, so its start delay doesn't matter.
 */
export function alignEntry(b: MixTrackInfo, style: MixStyle, durationSec: number, swap = 0.5): number {
  const an = b.analysis;
  const start = Math.max(0, an?.audioStartSec || 0);
  let t = start;
  if (style === 'cut' || style === 'build') {
    let land = start;
    if (an && typeof an.introEndSec === 'number' && an.introEndSec > start && an.introEndSec <= 45) land = an.introEndSec;
    const snapped = an ? snapToBarGrid(an, land, 'round') : null;
    if (snapped !== null && land > 0) land = snapped;
    t = Math.max(0, land - swap * durationSec);
  } else if (style === 'blend') {
    // B's intro plays over A's ending (only when the intro is long enough to carry the mix)
    if (an && typeof an.introEndSec === 'number' && an.introEndSec - start >= durationSec * 0.6 && an.introEndSec <= 60) {
      t = Math.max(start, an.introEndSec - durationSec);
      const snapped = snapToBarGrid(an, t, 'round');
      if (snapped !== null && snapped >= start - 0.05) t = snapped;
    }
  }
  return Math.round(t * 100) / 100;
}

/** Bars for a style that fit in the transition limits (1.5–16 s) at this tempo */
export function fitBars(bars: number, tempo: number): number {
  const bar = 240 / (tempo > 40 && tempo < 240 ? tempo : 120);
  let b = bars;
  while (b > 1 && b * bar > 16) b /= 2;
  return b;
}

function intensityBias(flavour: SessionFlavour, intensity: MixIntensity) {
  if (flavour === 'fluida') return intensity === 'smooth' ? 1.35 : intensity === 'wow' ? 0.8 : 1;
  if (flavour === 'club') return intensity === 'wow' ? 1.4 : 1;
  return intensity === 'basic' ? 1.35 : intensity === 'wow' ? 0.75 : 1; // radio
}

/** Where B should start: skip silent intros; drop-in styles enter at B's first full section. */
export function chooseMixInSec(b: MixTrackInfo, enterAtDrop: boolean): number {
  const an = b.analysis;
  if (!an) return 0;
  let t = Math.max(0, an.audioStartSec || 0);
  if (enterAtDrop && typeof an.introEndSec === 'number' && an.introEndSec > t && an.introEndSec <= 30) {
    t = an.introEndSec;
  }
  // Snap to B's bar grid so the first thing you hear is a downbeat (only where the grid is reliable)
  if (t > 0) {
    const snapped = snapToBarGrid(an, t, 'round');
    if (snapped !== null) t = snapped;
  }
  return Math.round(t * 100) / 100;
}

/**
 * Plans the transition between two tracks. `nonce` lets the editor ask for "another idea".
 */
export function planTransition(
  a: MixTrackInfo,
  b: MixTrackInfo,
  opts: { seed?: number; recent?: Array<{ preset: TransitionPreset; intensity: MixIntensity }>; nonce?: number } = {}
): PlannedTransition {
  const seed = opts.seed ?? getDJSessionSeed();
  const recent = opts.recent ?? recentPresets;
  const tr = tempoRelation(a.tempo, b.tempo);
  const kr = keyRelation(a, b);
  const energyUp = typeof a.energy === 'number' && typeof b.energy === 'number' ? b.energy - a.energy : 0;
  const flavour = getSessionFlavour(seed);
  // Our own key detection is often a step or two off on real songs: a measured "clash" is not
  // trustworthy enough to rule out a blend, so it is treated as unknown.
  const keyForPlan: KeyRelation = kr.relation === 'clash' && (a.keyMeasured || b.keyMeasured) ? 'unknown' : kr.relation;

  const cands = candidatesFor(tr.relation, keyForPlan, energyUp);
  const last = recent[recent.length - 1];
  const last3 = recent.slice(-3).map((r) => r.preset);
  const wowRecently = recent.slice(-2).some((r) => r.intensity === 'wow');
  const wowStarved = recent.length >= 3 && !recent.slice(-4).some((r) => r.intensity === 'wow');

  const weighted = cands.map((c) => {
    let w = c.weight * intensityBias(flavour, c.intensity);
    if (last && last.preset === c.preset) w *= 0.12;
    else if (last3.includes(c.preset)) w *= 0.55;
    if (c.intensity === 'wow') w *= wowRecently ? 0.4 : wowStarved ? 2.2 : 1.15;
    // If the BPM is only estimated, long overlapping blends are risky: prefer short moves
    if (!a.tempoReliable || !b.tempoReliable) {
      if (c.compases >= 8) w *= 0.3;
      else if (c.compases >= 4 && c.preset !== 'crescendo') w *= 0.6;
    }
    // A long blend only makes sense if A really has an ending to blend over (or it's unknown)
    const outroA = a.analysis && typeof a.analysis.outroStartSec === 'number' && typeof a.analysis.musicEndSec === 'number'
      ? a.analysis.musicEndSec - a.analysis.outroStartSec
      : null;
    if (c.preset === 'automatica' && c.compases >= 8 && outroA !== null && outroA < (240 / Math.max(60, a.tempo)) * 6) w *= 0.25;
    return { c, w: Math.max(0.0001, w) };
  });

  const rng = mulberry32(seed ^ hashString(`${a.id}>${b.id}#${opts.nonce ?? 0}`));
  const total = weighted.reduce((s, x) => s + x.w, 0);
  let r = rng() * total;
  let pick = weighted[0].c;
  for (const x of weighted) {
    r -= x.w;
    if (r <= 0) {
      pick = x.c;
      break;
    }
  }

  const tempoTxt = tr.octave
    ? `${Math.round(a.tempo)} ↔ ${Math.round(b.tempo)} BPM (doble/mitad, encajan)`
    : tr.relation === 'same'
      ? `mismo pulso (${Math.round(a.tempo)} → ${Math.round(b.tempo)} BPM)`
      : `${Math.round(a.tempo)} → ${Math.round(b.tempo)} BPM (${tr.relation === 'close' ? 'casi igual' : tr.relation === 'moderate' ? 'tempo distinto' : 'salto grande de tempo'})`;
  const energyTxt = energyUp > 0.12 ? ', B tiene más energía' : energyUp < -0.12 ? ', B es más tranquila' : '';
  const estimated = !a.tempoReliable || !b.tempoReliable ? ' (BPM estimado)' : '';
  const keyTxt =
    kr.relation === 'unknown' ? '' : keyForPlan === kr.relation ? `, ${kr.label}` : `, ${a.camelot} → ${b.camelot} (tono medido, poco seguro)`;
  const reason = `${capitalize(tempoTxt)}${keyTxt}${energyTxt}${estimated}: ${pick.what}.`;

  const h = calculateHarmonicCompatibility(a.camelot || '', b.camelot || '');
  const compases = fitBars(pick.compases, a.tempo);
  const durationSec = compases * (240 / (a.tempo > 40 && a.tempo < 240 ? a.tempo : 120));
  const cfgForStyle = { preset: pick.preset, volumeEnvelope: pick.volumeEnvelope, eqMode: pick.eqMode, fxMode: pick.fxMode };
  const style = mixStyleOf(cfgForStyle);
  return {
    trackAId: a.id,
    trackBId: b.id,
    compases,
    preset: pick.preset,
    volumeEnvelope: pick.volumeEnvelope,
    eqMode: pick.eqMode,
    fxMode: pick.fxMode,
    tempoA: a.tempo,
    tempoB: b.tempo,
    camelotA: a.camelot,
    camelotB: b.camelot,
    title: pick.title,
    label: `✦ ${pick.title}`,
    detail: reason,
    explanation: reason,
    harmonicScore: h.score,
    bpmDelta: tr.delta,
    isOctaveSynced: tr.octave,
    intensity: pick.intensity,
    reason,
    mixInSec: alignEntry(b, style, durationSec, transitionSwapPoint(cfgForStyle)),
  };
}

function capitalize(s: string) {
  return s ? s[0].toUpperCase() + s.slice(1) : s;
}

type Edge = NonNullable<TrackAnalysisData['head']>;

// Compare the beats actually heard together. A local grid can run at half
// or double the transport tempo, so map each time independently.
function beatIndex(edge: Edge, time: number) {
  return Math.round((time - edge.downbeatSec!) * edge.bpm! / 60);
}

function phraseCost(tail: Edge, head: Edge, start: number, cue: number, bars: number, bar: number, barB: number) {
  const a = tail.beats;
  const b = head.beats;
  if (!a || !b) return 0;
  let tonal = 0, dissonant = 0, strong = 0, late = 0;
  let accentDifference = 0;
  for (let beat = 0; beat < bars * 4; beat++) {
    const i = beatIndex(tail, start + beat * bar / 4);
    const j = beatIndex(head, cue + beat * barB / 4);
    const x = a.notes[i], y = b.notes[j];
    if (x == null || y == null) continue;
    if (x && y) {
      tonal++;
      const neighbours = ((x << 1) | (x >> 1) | (x >> 11) | (x << 11)) & 4095;
      if (!(x & y) && (neighbours & y)) dissonant++;
    }
    accentDifference += Math.abs(a.accents[i] - b.accents[j]) / 100;
    if (a.accents[i] >= 75 && b.accents[j] >= 75) {
      strong++;
      if (Math.abs(a.driftMs[i] - b.driftMs[j] * bar / barB) > 65) late++;
    }
  }
  if (strong >= 4 && late > strong / 2) return Infinity;
  if (tonal >= 4 && dissonant > tonal / 2) return Infinity;
  return 0.18 * dissonant / Math.max(4, tonal) + 0.08 * accentDifference / (bars * 4);
}

function skipsLead(edge: Edge, entry: number, cue: number) {
  let sustained = 0;
  for (let t = entry; t < cue; t += 0.125) {
    sustained = edgeLevels(edge, t)?.voiced ? sustained + 1 : 0;
    if (sustained >= 3) return true;
  }
  return false;
}

export function edgeLevels(edge: Edge | undefined, sec: number) {
  const pos = edge ? Math.floor((sec - edge.startSec) * 8) * 3 : -1;
  if (!edge || pos < 0 || pos >= edge.bands.length) return null;
  const low = edge.bands[pos] / 255;
  const mid = edge.bands[pos + 1] / 255;
  const high = edge.bands[pos + 2] / 255;
  return { low, mid, high, voiced: (edge.voiced?.[pos / 3] ?? 0) >= 55, peak: Math.max(low, mid, high) };
}

// Score the actual overlap. Prefer sparse mids over two dense arrangements, and a
// handoff where the incoming bass grows as the outgoing bass recedes.
function overlapCost(tail: Edge, head: Edge, start: number, entry: number, duration: number, rate: number, swap: number) {
  let cost = 0;
  let clashes = 0;
  let previousPower: number | undefined;
  for (let step = 0; step < 32; step++) {
    const p = (step + 0.5) / 32;
    const a = edgeLevels(tail, start + p * duration);
    const b = edgeLevels(head, entry + p * duration * rate);
    if (!a || !b) return Infinity;
    const overlap = Math.max(0, 1 - Math.abs(p - swap) * 3);
    // Estimate power along the same equal-power envelope used by the decks.
    // Prefer a stable handover when two cues have similar spectral overlap.
    const phase = p < swap ? p / swap : 1 + (p - swap) / (1 - swap);
    const incoming = Math.sin(phase * Math.PI / 4) ** 2;
    const powerA = a.low ** 2 + a.mid ** 2 + a.high ** 2;
    const powerB = b.low ** 2 + b.mid ** 2 + b.high ** 2;
    const power = powerA * (1 - incoming) + powerB * incoming;
    if (previousPower !== undefined) {
      const change = Math.abs(power - previousPower) / (power + previousPower + 0.01);
      cost += overlap * change * 0.25;
    }
    previousPower = power;
    if (overlap > 0.15 && a.voiced && b.voiced) {
      clashes++;
      if (clashes >= 3) return Infinity;
      cost += 2;
    }
    const lead = p < swap ? a : b;
    cost += overlap * (Math.min(a.mid, b.mid) * 3 + Math.min(a.low, b.low));
    cost += Math.max(0, 0.16 - lead.peak) * 3;
    if (lead.peak < 0.01) cost += 2;
  }
  return cost / 32;
}

// Count a double-time grid in half time, or vice versa, without changing audio speed.
function edgeTempo(bpm: number, reference: number) {
  return [bpm, bpm / 2, bpm * 2].find(t => Math.abs(t / reference - 1) <= 0.02);
}

function planEnergyHandoff(base: PlannedTransition, tail: Edge, head: Edge, end: number, entry: number, variation: number) {
  // For incompatible rhythms, let one kick dominate. Look for an incoming accent
  // near a dip in A, with a penalty for cutting the first phrase of B.
  const bar = 240 / (base.tempoA || 120);
  let best = Infinity;
  let result = base;
  for (const bars of [1, 2]) {
    const duration = Math.max(1.5, bar * bars);
    const start = end - duration;
    if (start < 10) continue;
    const swaps = [0.3, 0.45, 0.6, 0.7];
    for (const swap of variation ? [swaps[(variation - 1) % swaps.length]] : swaps) {
      const a = edgeLevels(tail, start + duration * swap);
      if (!a) continue;
      for (let offset = 0; offset <= 0.75; offset += 0.125) {
        const cue = entry + offset;
        const b = edgeLevels(head, cue + duration * swap);
        if (!b) continue;
        const cost = overlapCost(tail, head, start, cue, duration, 1, swap)
          + offset * 0.25 + (bars - 1) * 0.08 + a.low * 0.4 - b.peak * 0.35;
        if (cost >= best) continue;
        best = cost;
        const exchange = b.low > 0.14 && a.low > 0.06;
        const title = exchange ? 'Relevo de graves' : swap < 0.5 ? 'Entrada anticipada' : 'Salida progresiva';
        const detail = 'Cambio al ' + Math.round(swap * 100) + ' % del solape según los niveles de A y B. ' +
          (exchange ? 'Los graves pasan a B en el relevo.' : 'La pista con más espacio deja entrar a la otra.');
        result = { ...base, title, label: title, detail, reason: detail, explanation: detail,
          compases: bars, mixStartSec: start, mixInSec: cue, swapPoint: swap,
          eqMode: exchange ? 'intercambio_graves_central' : 'sin_filtro',
          preset: exchange ? 'automatica' : 'fundido', volumeEnvelope: exchange ? 'superposicion' : 'curva_s' };
      }
    }
  }
  return result;
}

export function planShortMashup(a: MixTrackInfo, b: MixTrackInfo) {
  if (a.id === b.id || keyRelation(a,b).relation !== 'compatible' ||
      !a.analysis?.tail?.voiced?.length || !b.analysis?.head?.voiced?.length) return null;
  const plan = planPlaylistPair(a,b,0,0,true);
  return plan.syncRate && plan.compases >= 4 && Math.abs(plan.syncRate - 1) <= 0.035 ? plan : null;
}

export function planPlaylistPair(a: MixTrackInfo, b: MixTrackInfo, seed: number, nonce = 0, shortMashup = false): PlannedTransition {
  const base = { trackAId: a.id, trackBId: b.id, tempoB: b.tempo, camelotA: a.camelot, camelotB: b.camelot };
  const tail = a.analysis?.tail;
  const head = b.analysis?.head;
  const end = a.analysis?.musicEndSec;
  const entry = Math.min(20, b.analysis?.audioStartSec || 0);
  const known = a.tempoReliable && b.tempoReliable;
  const rng = mulberry32(seed ^ hashString(a.id + '>' + b.id + '#' + nonce));
  const harmony = keyRelation(a, b);
  const tempoA = a.tempoReliable ? a.tempo : 120;
  const near = known && Math.abs(a.tempo / b.tempo - 1) < 0.045;
  const reason = !known ? 'Pulso sin confirmar. Fundido breve para conservar la entrada.'
    : harmony.relation === 'clash' ? 'Tonalidades distantes. Solape breve.'
    : near ? 'Pulso similar. Fundido suave sin una referencia precisa de compás.'
    : 'Cambio de tempo. Relevo corto para separar los ritmos.';
  const fallback: PlannedTransition = {
    ...base, tempoA, preset: 'fundido', volumeEnvelope: 'curva_s', eqMode: 'sin_filtro',
    fxMode: 'ninguno', intensity: 'basic', compases: near && harmony.relation !== 'clash' ? 2 : 1,
    swapPoint: 0.35 + rng() * 0.3, mixInSec: entry, title: 'Fundido', label: 'Fundido',
    reason, detail: reason, explanation: reason,
  };
  // A partial download can still provide the beginning of B. Avoid projecting a
  // downbeat through the unmeasured part of A or using the middle of a preview.
  if (!tail && head && b.analysis?.audioSource === 'full') {
    const intro = (b.analysis.introEndSec ?? entry) - entry;
    const barSec = 240 / tempoA;
    const compatible = near && harmony.relation !== 'clash';
    const bars = compatible && intro >= barSec * 3 && Math.abs(tempoA / b.tempo - 1) < 0.009 ? 4
      : compatible || intro >= barSec * 2 ? 2 : 1;
    const seconds = Math.min(16, barSec * bars);
    const cue = Math.max(entry, Math.min(entry + 6, entry + intro - seconds));
    const first = edgeLevels(head, cue + 0.25);
    const sparse = first && first.mid < 0.16 && first.peak > 0.04;
    const title = sparse && compatible ? 'Entrada progresiva' : 'Fundido de entrada';
    const detail = 'Entrada de B en ' + cue.toFixed(1) + ' s según la intensidad de su inicio. Final de A sin medir.';
    return {
      ...fallback, fusionRejected: "missing-outro", title, label: title, reason: detail, explanation: detail, detail,
      compases: fitBars(bars, tempoA), mixInSec: cue, swapPoint: nonce ? 0.32 + rng() * 0.36 : sparse ? 0.38 : 0.62,
      ...(sparse && compatible ? { preset: 'automatica' as const, volumeEnvelope: 'superposicion' as const,
        eqMode: 'intercambio_graves_central' as const } : {}),
    };
  }
  if (a.analysis?.audioSource === 'preview' || b.analysis?.audioSource === 'preview') {
    return { ...fallback, fusionRejected: 'preview' };
  }
  if (!tail || !head || !end) return { ...fallback, fusionRejected: !head ? 'missing-intro' : 'missing-outro' };
  const handoff = planEnergyHandoff(fallback, tail, head, end, entry, nonce);
  if (!known || !tail.bpm || !head.bpm) return { ...handoff, fusionRejected: 'unmeasured-tempo' };
  if (tail.downbeatSec == null || head.downbeatSec == null) return { ...handoff, fusionRejected: 'missing-downbeat' };
  if (harmony.relation === 'clash') return { ...handoff, fusionRejected: 'key-clash' };
  if ([a.analysis, b.analysis].some(data => data?.tempoSource === 'analysis' &&
      data.head?.voiced && data.downbeatOffsetSec == null)) return { ...handoff, fusionRejected: 'uncertain-grid' };
  const bpmA = edgeTempo(tail.bpm, a.tempo);
  const measuredB = edgeTempo(head.bpm, b.tempo);
  const bpmB = bpmA && measuredB && [measuredB, measuredB * 2, measuredB / 2].find(t => Math.abs(bpmA / t - 1) <= 0.035);
  if (!bpmA || !bpmB) return { ...handoff, fusionRejected: 'tempo-mismatch' };
  if (nonce % 3 === 1) return { ...handoff, fusionRejected: 'editor-variation' };
  const rate = bpmA / bpmB;


  const bar = 240 / bpmA;
  const barB = 240 / bpmB;
  const last = tail.downbeatSec + Math.floor((end - tail.downbeatSec) / bar) * bar;
  const first = head.downbeatSec + Math.ceil((entry - 0.06 - head.downbeatSec) / barB) * barB;
  let best = Infinity;
  let result: PlannedTransition = { ...handoff, fusionRejected: 'no-aligned-phrase' };
  for (const bars of shortMashup ? [8, 4] : [2, 4, 8]) {
    const duration = bar * bars;
    const alignedStart = last - duration;
    if (duration > 16 || alignedStart < 11 || (bars === 8 && harmony.relation !== 'compatible')) continue;
    const detailed = !!tail.beats && !!head.beats;
    const limit = detailed && bars >= 4 ? 4 : 2;
    for (let skip = 0; skip <= limit; skip++) {
      let cue = Math.max(0, first + skip * barB);
      let start = alignedStart;
      if (cue > entry + (skip === 4 ? 12 : 6) || cue + duration * rate > (b.durationSec ?? 180) - 8) continue;
      // Compare the starts of four-bar groups anchored at the intro and
      // final complete bar. Avoid entering halfway through a long phrase.
      if (bars >= 4 && skip % 4 !== 0) continue;
      if (detailed && cue > entry && skipsLead(head, entry, cue)) {
        // Keep the pickup before B's first downbeat. Shift both decks by
        // the same musical interval so their first complete bars still align.
        const pickup = (cue - entry) / rate;
        if (skip || pickup > bar || end - last + pickup >= 4 || alignedStart - pickup < 11) {
          if (!skip && result.fusionRejected === 'no-aligned-phrase') result.fusionRejected = 'protected-intro';
          continue;
        }
        start -= pickup;
        cue = entry;
      }
      const intro = b.analysis?.introEndSec;
      const outro = a.analysis?.outroStartSec;
      // Do not straddle a measured section change on both decks. Leave
      // half a beat for the RMS window around the boundary.
      if (intro != null && outro != null) {
        const intoA = (outro - alignedStart) / bar;
        const intoB = (intro - Math.max(first, cue)) / barB;
        const inside = (position: number) => position > 0.125 && position < bars - 0.125;
        if (inside(intoA) && inside(intoB) && Math.abs(intoA - intoB) > 0.125) continue;
      }
      if (bars >= 4 && harmony.relation === 'unknown' && tail.voiced && head.voiced) continue;
      const phrase = phraseCost(tail, head, alignedStart, Math.max(first, cue), bars, bar, barB);
      if (!Number.isFinite(phrase)) {
        if (best === Infinity) result.fusionRejected = 'phrase-conflict';
        continue;
      }
      for (const swap of bars === 2 ? [0.5] : [0.25, 0.5, 0.75]) {
        if (best === Infinity) result.fusionRejected = 'unsafe-overlap';
        // A pickup shifts the start, but the bass exchange belongs on a
        // downbeat. Pick the nearest complete bar inside the renderer limits.
        const pickup = (alignedStart - start) / bar;
        const swapBar = Math.round(swap * bars - pickup);
        const crossover = (swapBar + pickup) / bars;
        if (crossover < 0.2 || crossover > 0.8) continue;
        const collision = overlapCost(tail, head, start, cue, duration, rate, crossover);
        // Automatic mixes must replay identically across sessions. Only an
        // explicit request for another idea can vary the ranking.
        const variation = nonce ? rng() * 0.065 : 0;
        const offCenter = Math.abs(crossover - 0.5) * 0.04;
        // For the short mashup one deck should supply a repeating bass bed
        // while the other carries the midrange. Reject competing leads.
        let contrast = 0;
        if (shortMashup) {
          let dualVoice = 0;
          for (let beat = 0; beat < bars * 4; beat++) {
            const offset = (beat + 0.5) * bar / 4;
            const x = edgeLevels(tail,start + offset);
            const y = edgeLevels(head,cue + offset * rate);
            if (!x || !y) continue;
            if (x.voiced && y.voiced) dualVoice++;
            contrast += Math.max(x.low * y.mid, y.low * x.mid);
          }
          contrast /= bars * 4;
          if (dualVoice > bars || contrast < 0.025) continue;
        }
        const score = collision - contrast * 0.25 + phrase + skip * 0.025 + offCenter + variation - Math.log2(bars) * 0.045;
        if (!Number.isFinite(score) || collision > 0.52 || score >= best) continue;
        best = score;
        const title = (shortMashup ? 'Mashup corto de ' : 'Fusión de ') + bars + ' compases';
        const detail = (shortMashup ? title + '. ' : '') + 'Salida de A en ' + start.toFixed(1) + ' s y entrada de B en ' + cue.toFixed(1) +
          ' s. Relevo en el compás ' + (1 + swapBar) + ' según la energía de graves y medios.';
        result = {
          ...fallback, tempoA: bpmA, tempoB: bpmB, compases: bars, mixStartSec: start,
          mixInSec: cue, swapPoint: crossover, syncRate: rate, preset: 'automatica',
          eqMode: 'intercambio_graves_central', volumeEnvelope: 'superposicion',
          intensity: 'smooth', title, label: title, reason: detail, explanation: detail, detail,
        };
      }
    }
  }
  return result;
}

// Keep the playing playlist eligible after navigation, without changing audio
// sources for search results, the personal DJ or other playback contexts.
const playlistContexts = new Set<string>();
export function registerDJPlaylist(id: string) {
  if (id) playlistContexts.add(id);
}
export function isDJPlaylist(id?: string | null) {
  return !!id && playlistContexts.has(id);
}

/** Memoised plan for a pair within the current session (the engine asks many times/second). */
export function selectedMashup(a: MixTrackInfo, b: MixTrackInfo, seed: number) {
  return a.id !== b.id && !!a.camelot && /^(?:[1-9]|1[0-2])[AB]$/i.test(a.camelot) &&
    a.camelot === b.camelot &&
    mulberry32(seed ^ hashString('mashup:' + JSON.stringify([a.id,b.id])))() < 0.1;
}

export function getSessionPlan(trackA: Track, trackB: Track, playlist = true): PlannedTransition {
  const seed = getDJSessionSeed();
  const a = getMixTrackInfo(trackA);
  const b = getMixTrackInfo(trackB);
  // Re-plan when better data arrives (estimated → measured)
  const allowMashups = playlist && mashupsEnabled();
  const pair = [playlist, allowMashups, seed, a.id, b.id].join(':');
  // A later background pass can refine BPM. Keep an already matched pair on
  // its advertised grid for this session unless the source actually changes.
  const sourceKey = [pair, a.analysis?.recording, b.analysis?.recording].join(':');
  const matched = planMemo.get(sourceKey);
  if (matched && !a.analysis?.tail?.voiced && !b.analysis?.head?.voiced) return matched;
  const key = [sourceKey, a.tempo, b.tempo, a.camelot, b.camelot, a.analysis?.analyzedAt, b.analysis?.analyzedAt, a.durationSec, b.durationSec].join(':');
  const memo = planMemo.get(key);
  if (memo) return memo;
  const plan = playlist ? planPlaylistPair(a, b, seed) : planTransition(a, b, { seed });
  if (allowMashups && selectedMashup(a,b,seed)) {
    const tags = [trackA,trackB].map(t => {
      const meta = t as Track & {genre?: string; genres?: string[]};
      return [t.name,meta.genre,meta.genres,...(t.artists || []).map(x =>
        (x as {genres?:string[]}).genres)].join(' ');
    }).join(' ');
    const bpm = (a.tempo+b.tempo)/2;
    const energy = a.energy ?? b.energy ?? 0.5;
    const style = /\b(lo[ -]?fi|ambient|chillhop|downtempo)\b/i.test(tags) ? 'suave'
      : /\b(rock|metal|punk|grunge|hardcore)\b/i.test(tags) ? 'marcado'
      : bpm < 98 || energy < 0.35 ? 'suave' : bpm >= 135 || energy > 0.75 ? 'marcado' : 'regular';
    if (plan.mixStartSec == null) plan.compases = style === 'marcado' ? 2 : style === 'suave' ? 8 : 4;
    plan.preset = 'mezcla_voces';
    plan.volumeEnvelope = 'superposicion';
    plan.fxMode = 'ninguno';
    plan.eqMode = style === 'suave' ? 'intercambio_gradual' : 'intercambio_graves_central';
    plan.swapPoint = style === 'marcado' ? 0.625 : style === 'suave' ? 0.375 : 0.5;
    plan.title = plan.label = 'Transición · ' + style;
    plan.reason = plan.explanation = plan.detail = 'Mismo tono ' + a.camelot + ' · ' + plan.compases + ' compases';
  }
  if (playlist && plan.syncRate) planMemo.set(sourceKey, plan);
  planMemo.set(key, plan);
  return plan;
}

// ---------------------------------------------------------------------------
// Unified transition renderer (live mix + preview)
// ---------------------------------------------------------------------------
export interface TransitionGains {
  outVol: number; // 0..1 (multiply by master volume)
  inVol: number;
  rateOut: number; // playback rate for the outgoing deck (vinyl brake)
}

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

type GainsConfig = Pick<DJTransitionConfig, 'swapPoint' | 'preset' | 'volumeEnvelope' | 'eqMode' | 'fxMode' | 'tempoA'>;

/**
 * Point of the transition (0..1) where song B "takes over" (the drop / the swap). The
 * volume shapes and the FX layers (impact, riser, roll) are all built around it, so the
 * moment is felt: tension before, impact on it.
 */
export function transitionSwapPoint(config: Pick<GainsConfig, 'preset' | 'volumeEnvelope' | 'swapPoint'>): number {
  if (Number.isFinite(config.swapPoint)) return Math.max(0.2, Math.min(0.8, config.swapPoint!));
  const style = mixStyleOf(config);
  return style === 'cut' || style === 'build' ? 0.92 : 0.5;
}

const dbToGain = (db: number) => (db <= -60 ? 0 : Math.pow(10, db / 20));
const smooth = (t: number) => {
  const x = clamp01(t);
  return x * x * (3 - 2 * x);
};

/**
 * Volume/rate of each deck at progress `p` (0..1) of a transition lasting `durationSec`.
 * Works with players that only expose volume and playback rate (YouTube decks).
 */
export function computeTransitionGains(
  config: GainsConfig,
  p: number,
  _durationSec: number
): TransitionGains {
  p = clamp01(p);
  const style = mixStyleOf(config);
  let out = 1;
  let inn = 0;

  if ((config as Partial<DJTransitionConfig>).title?.startsWith('Transición · ') &&
      !(config as Partial<DJTransitionConfig>).isCustom && config.preset === 'mezcla_voces' && config.swapPoint != null) {
    const ramp = config.swapPoint === 0.625 ? 0.16 : config.swapPoint === 0.375 ? 0.38 : 0.26;
    const ease = (x:number) => (1 - Math.cos(Math.PI * clamp01(x))) / 2;
    const lead = ease((p - config.swapPoint + 0.1) / 0.2);
    out = ease((1-p)/ramp) * (1 - 0.34*ease(p/ramp) - 0.20*lead);
    inn = ease(p/ramp) * (1 - 0.34*ease((1-p)/ramp) - 0.20*(1-lead));
  } else if (config.swapPoint !== undefined) {
    const swap = transitionSwapPoint(config);
    const phase = p < swap ? 0.5 * p / swap : 0.5 + 0.5 * (p - swap) / (1 - swap);
    const width = style === 'blend' ? 1 : style === 'cut' ? 0.42 : style === 'build' ? 0.6 : 0.8;
    const angle = Math.PI * 0.5 * (style === 'blend' ? phase : smooth((phase - 0.5) / width + 0.5));
    out = Math.cos(angle);
    inn = Math.sin(angle);
  } else if (style === 'blend') {
    // B comes in from far away (-36 dB) and is fully up at 65%; A holds, then leaves from 35%.
    // Both are loud only around the middle, for a moment (the beats are never locked).
    const bDb = -36 * (1 - smooth(p / 0.65));
    const aDb = -50 * smooth((p - 0.35) / 0.65);
    inn = dbToGain(bDb);
    out = p >= 1 ? 0 : dbToGain(aDb);
  } else if (style === 'fade') {
    // Constant power: the overall loudness stays the same through the fade
    out = Math.cos(p * 0.5 * Math.PI);
    inn = Math.sin(p * 0.5 * Math.PI);
  } else if (style === 'linear') {
    out = 1 - p;
    inn = p;
  } else if (style === 'cut') {
    // Smooth, progressive fade-out for Track A and fade-in for Track B — NEVER an abrupt 120ms chop
    out = Math.cos(p * 0.5 * Math.PI);
    inn = Math.sin(p * 0.5 * Math.PI);
  } else {
    // build / crescendo: Track A gracefully attenuates into silence, Track B enters with punch
    out = Math.cos(p * 0.5 * Math.PI);
    inn = Math.sin(p * 0.5 * Math.PI);
  }

  return { outVol: clamp01(out), inVol: clamp01(inn), rateOut: 1 };
}

// ---------------------------------------------------------------------------
// Synthesized FX over the songs: only one soft sweep that rises into a "Subidón". Everything
// else stays clean (synthesized hits / rolls / cymbals over arbitrary songs sounded fake).
// ---------------------------------------------------------------------------
export type TransitionFXKind = 'riser' | 'roll' | 'impact' | 'reverse' | 'downlifter' | 'brake';

export interface TransitionFXLayer {
  kind: TransitionFXKind;
  /** start, seconds from the beginning of the transition */
  at: number;
  /** length in seconds (impact: decay length) */
  dur: number;
  /** 0..1.4 relative level */
  level: number;
}

export function transitionFXLayers(
  config: GainsConfig & Pick<DJTransitionConfig, 'intensity'>,
  durationSec: number
): TransitionFXLayer[] {
  if (config.swapPoint !== undefined || mixStyleOf(config) !== 'build') return [];
  const tempo = config.tempoA && config.tempoA > 40 && config.tempoA < 240 ? config.tempoA : 120;
  const bar = 240 / tempo;
  const d = Math.max(1, durationSec);
  const swapAt = transitionSwapPoint(config) * d;
  // The rise covers the last two bars before the drop (or all the way, if shorter)
  const len = Math.min(swapAt, bar * 2);
  return [{ kind: 'riser', at: Math.max(0, swapAt - len), dur: len, level: 0.55 }];
}

/** User setting "Efectos de DJ": off / soft / normal / intense. */
export type DJFxLevel = 'off' | 'soft' | 'normal' | 'intense';
export const DJ_FX_LEVEL_KEY = 'spotifree_dj_fx_level';
export function getDJFxLevel(): DJFxLevel {
  try {
    const v = typeof window !== 'undefined' ? window.localStorage.getItem(DJ_FX_LEVEL_KEY) : null;
    if (v === 'off' || v === 'soft' || v === 'normal' || v === 'intense') return v;
  } catch {}
  return 'normal';
}
export function djFxLevelGain(level: DJFxLevel = getDJFxLevel()): number {
  return level === 'off' ? 0 : level === 'soft' ? 0.55 : level === 'intense' ? 1.45 : 1;
}

/** Synthesized layer that is allowed on top of the music (only musical, noise-based risers). */
export function auxFXForPreset(preset: TransitionPreset): 'repeticion_ritmo' | null {
  return preset === 'crescendo' || preset === 'beat_roll' ? 'repeticion_ritmo' : null;
}

// ---------------------------------------------------------------------------
// DJ set ordering (different every session)
// ---------------------------------------------------------------------------
export type SetStrategy = 'calentamiento' | 'olas' | 'viaje_armonico' | 'contrastes';

export const SET_STRATEGY_LABELS: Record<SetStrategy, string> = {
  calentamiento: 'De menos a más',
  olas: 'Subidas y bajadas',
  viaje_armonico: 'Viaje por tonos',
  contrastes: 'Contrastes',
};

export function buildDJSetOrder<T extends Pick<Track, 'id' | 'name' | 'artists' | 'duration_ms'>>(
  tracks: T[],
  seed = getDJSessionSeed(),
  infoOf: (t: T) => MixTrackInfo = (t) => getMixTrackInfo(t)
): { order: T[]; strategy: SetStrategy } {
  const strategies: SetStrategy[] = ['calentamiento', 'olas', 'viaje_armonico', 'contrastes'];
  const strategy = strategies[Math.floor(mulberry32(seed)() * strategies.length)];
  if (!tracks || tracks.length <= 2) return { order: [...(tracks || [])], strategy };

  const rng = mulberry32(seed ^ 0x9e3779b9);
  const infos = new Map(tracks.map((t) => [t, infoOf(t)]));
  // Energy proxy when not measured: tempo scaled into 0..1
  const energyOf = (i: MixTrackInfo) => (typeof i.energy === 'number' ? i.energy : Math.max(0, Math.min(1, (i.tempo - 80) / 70)));

  if (![...infos.values()].some(i => i.tempoReliable)) return { order: [...tracks], strategy };
  const remaining = [...tracks];
  const order: T[] = [];
  // Start: calm track for warm-ups, random otherwise
  let startIdx = Math.floor(rng() * remaining.length);
  if (strategy === 'calentamiento') {
    const sorted = remaining.map((t, i) => ({ i, e: energyOf(infos.get(t)!) })).sort((x, y) => x.e - y.e);
    startIdx = sorted[Math.floor(rng() * Math.min(3, sorted.length))].i;
  }
  order.push(remaining.splice(startIdx, 1)[0]);

  const n = tracks.length;
  while (remaining.length > 0) {
    const prev = infos.get(order[order.length - 1])!;
    const pos = order.length / Math.max(1, n - 1);
    const target =
      strategy === 'calentamiento'
        ? 0.25 + 0.7 * pos
        : strategy === 'olas'
          ? 0.5 + 0.35 * Math.sin(pos * Math.PI * 3)
          : strategy === 'contrastes'
            ? energyOf(prev) > 0.5
              ? 0.25
              : 0.8
            : energyOf(prev);
    const scored = remaining.map((t, i) => {
      const c = infos.get(t)!;
      const tr = tempoRelation(prev.tempo, c.tempo);
      let cost = (prev.tempoReliable && c.tempoReliable ? Math.min(30, tr.pct) : 14) * (strategy === 'contrastes' ? 0.4 : 1);
      const kr = keyRelation(prev, c);
      const keyW = strategy === 'viaje_armonico' ? 2.2 : 1;
      if (kr.relation === 'compatible') cost -= 6 * keyW;
      else if (kr.relation === 'boost') cost -= 3 * keyW;
      else if (kr.relation === 'clash') cost += 6 * keyW;
      cost += Math.abs(energyOf(c) - target) * 25;
      cost += rng() * 9; // controlled randomness so each session is different
      return { i, cost };
    });
    scored.sort((x, y) => x.cost - y.cost);
    // Pick among the best 2-3 so the order is never fully predictable
    const top = scored.slice(0, Math.min(3, scored.length));
    const chosen = top[Math.floor(Math.pow(rng(), 1.8) * top.length)];
    order.push(remaining.splice(chosen.i, 1)[0]);
  }
  return { order, strategy };
}

// Keep the playing prefix and group measured, compatible pairs ahead of unknown tracks.
export function orderMeasuredDJTracks<T extends Pick<Track,'id'|'name'|'artists'|'duration_ms'>>(
  tracks:T[], fixed:number, infoOf:(t:T)=>MixTrackInfo = getMixTrackInfo
): T[] {
  const prefix = tracks.slice(0,fixed);
  const items = tracks.slice(fixed).map(track => ({track,info:infoOf(track)}));
  const measured = items.filter(x=>x.info.tempoReliable);
  if (measured.length < 2) return tracks;
  const output = [...prefix];
  let prev = prefix.length ? infoOf(prefix[prefix.length-1]) : undefined;
  while (measured.length) {
    const anchor = prev;
    let best = 0, cost = Infinity;
    // The first upcoming track should have a suitable partner, even if the
    // currently playing track itself is not a good match.
    for (let i=0;i<Math.min(96,measured.length);i++) {
      const c = measured[i].info;
      const delta = anchor?.tempoReliable ? Math.abs(c.tempo/anchor.tempo-1) : 0;
      const relation = anchor ? keyRelation(anchor,c).relation : 'unknown';
      let score = delta * 100 + (relation === 'compatible' ? -9 : relation === 'clash' ? 12 : 0);
      if (anchor && anchor.camelot && anchor.camelot===c.camelot) {
        score -= 38;
      }
      if (output.length === fixed && c.keyReliable && measured.slice(0,96).some((other,j) =>
          i!==j && Math.abs(c.tempo/other.info.tempo-1)<=0.035 && keyRelation(c,other.info).relation==='compatible')) score -= 100;
      if (anchor?.tempoReliable && delta<=0.035 && relation==='compatible') score -= 30;
      if (score < cost) {cost=score;best=i;}
    }
    const selected = measured.splice(best,1)[0];
    output.push(selected.track);
    prev = selected.info;
  }
  return output.concat(items.filter(x=>!x.info.tempoReliable).map(x=>x.track));
}

export function alternateDJPair<T extends Pick<Track,'id'|'name'|'artists'|'duration_ms'>>(
  tracks:T[], fixed:number, infoOf:(t:T)=>MixTrackInfo = getMixTrackInfo
) {
  const candidates = tracks.slice(fixed,fixed+12).map(infoOf);
  let best = Infinity;
  let pair:number[] = [];
  for (let i=0;i<candidates.length;i++) {
    for (let j=i+1;j<candidates.length;j++) {
      if (i===0 && j===1) continue;
      const a=candidates[i], b=candidates[j];
      if (!a.tempoReliable || !b.tempoReliable || a.id===b.id) continue;
      const delta=Math.abs(a.tempo/b.tempo-1);
      const harmony=keyRelation(a,b).relation;
      if (delta>0.035 || harmony==='clash') continue;
      const score=delta*100+(harmony==='compatible'?0:5)+(i+j)*0.05;
      if (score<best) { best=score; pair=[fixed+i,fixed+j]; }
    }
  }
  if (!pair.length) return tracks;
  return [...tracks.slice(0,fixed), ...pair.map(i=>tracks[i]),
    ...tracks.slice(fixed).filter((_,i)=>!pair.includes(i+fixed))];
}
