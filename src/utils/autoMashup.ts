import { analyzeAudio, chromagram, toAnalysisSignal } from './audioAnalysis.ts';

const sampleRate = 22050;

function describeTrack(samples: Float32Array, reject: (reason:string)=>null) {
  if (samples.some(value => !Number.isFinite(value))) return reject('El audio contiene muestras inválidas.');
  const analysis = analyzeAudio([samples], sampleRate, true);
  if (analysis.tempoConfidence < 0.35 || (!analysis.head.bpm && !analysis.tail.bpm)) return reject('No se pudo confirmar el pulso del inicio y el final.');
  const bpm = analysis.tempo;
  for (const local of [analysis.head.bpm, analysis.tail.bpm]) {
    if (!local) continue;
    if (![1, 2, 0.5].some(f => Math.abs(local * f / bpm - 1) < 0.035)) return reject('El tempo cambia demasiado entre secciones.');
  }
  const { signal, sr } = toAnalysisSignal([samples], sampleRate);
  const bar = 240 / bpm;
  const origin = analysis.downbeatOffsetSec;
  const phrases = [];
  for (let i = 0; origin + (i + 4) * bar <= Math.min(analysis.musicEndSec, samples.length / sampleRate); i += 4) {
    const start = origin + i * bar;
    const block = signal.subarray(Math.round(start * sr), Math.round((start + 4 * bar) * sr));
    // Compare each sixteenth with the same position in the previous bar.
    // Repeating material is a bed candidate, changing material a lead candidate.
    const bands = new Float64Array(64);
    let low = 0, bass = 0, mid = 0, total = 0, variation = 0;
    for (let j = 0; j < block.length; j++) {
      low += 0.084 * (block[j] - low);
      const body = (block[j] - low) ** 2;
      bass += low * low;
      mid += body;
      total += block[j] ** 2;
      bands[Math.floor(j * 64 / block.length)] += body;
    }
    const rms = Math.sqrt(total / block.length);
    if (rms < 0.013 || mid < 0.001) continue;
    for (let j = 16; j < bands.length; j++) variation += Math.abs(bands[j] - bands[j-16]);
    const changes = variation / mid;
    const weight = bass / (mid + bass);
    const notes = chromagram(block, sr);
    const norm = Math.hypot(...notes);
    if (!norm) continue;
    phrases.push({ start, rms, weight, changes, notes: notes.map(x => x / norm) });
  }
  if (analysis.keyConfidence < 0.3) return reject('No se pudo confirmar la tonalidad.');
  return { bpm, phrases, confidence: analysis.keyConfidence, tonic: (analysis.key + (analysis.mode === 0 ? 3 : 0)) % 12 };
}

type Phrase = NonNullable<ReturnType<typeof describeTrack>>['phrases'][number];

function combinations(beds: Phrase[], leads: Phrase[], minSimilarity: number) {
  const options = [];
  for (const bed of beds) {
    if (bed.weight < 0.32 || bed.changes > 0.65) continue;
    for (const lead of leads) {
      if (lead.changes < 0.24 || lead.changes < bed.changes + 0.08) continue;
      const similarity = bed.notes.reduce((sum, n, k) => sum + n * lead.notes[k], 0);
      if (similarity < minSimilarity) continue;
      const score = similarity + bed.weight - bed.changes + lead.changes - lead.weight;
      options.push({ bed, lead, score });
    }
  }
  return options.sort((a,b) => b.score - a.score);
}

export function composeMashup(first: Float32Array, second: Float32Array, report: (reason:string)=>void = () => {}) {
  const reject = (reason:string) => { report(reason); return null; };
  if (first.length < 45 * sampleRate || second.length < 45 * sampleRate) return reject('Se necesitan al menos 45 segundos por canción.');
  if (first.length === second.length && first.every((v,i) => v === second[i])) return reject('Las dos grabaciones son idénticas.');
  const a = describeTrack(first, reason=>reject('A · '+reason));
  if (!a) return null;
  const b = describeTrack(second, reason=>reject('B · '+reason));
  if (!b) return null;
  if (Math.abs(a.bpm / b.bpm - 1) > 0.035) return reject('Los tempos difieren más del 3,5 %.');
  const uncertain = Math.min(a.confidence,b.confidence) < 0.5;
  if (!uncertain && ![0,5,7].includes((12 + a.tonic - b.tonic) % 12)) return reject('Las tonalidades no encajan.');
  const tracks = [a,b];
  const audio = [first,second];
  const threshold = uncertain ? 0.90 : 0.78;
  const pools = [combinations(a.phrases,b.phrases,threshold), combinations(b.phrases,a.phrases,threshold)];
  if (pools.some(pool => !pool.length)) return reject('No hay frases complementarias para alternar ambas canciones.');
  const bpm = Math.sqrt(a.bpm * b.bpm);
  const phraseLength = Math.round(sampleRate * 960 / bpm);
  const sections: {deck: number; bed: Phrase; lead: Phrase}[] = [];
  const used = new Set<Phrase>();
  for (let section = 0; section < 16; section++) {
    const deck = Math.floor(section / 4) % 2;
    const previous = sections.at(-1);
    const next = previous && previous.deck === deck ? previous.lead.start + 960 / tracks[1-deck].bpm : -1;
    const ranked = pools[deck].map(option => ({
      ...option, rank: option.score + (Math.abs(option.lead.start - next) < 0.01 ? 2 : 0)
        - (used.has(option.lead) ? 1.6 : 0) - (previous?.lead === option.lead ? 3 : 0)
        - sections.filter(s => s.bed === option.bed).length * 0.22
        + (previous?.bed === option.bed && section % 2 === 1 ? 0.45 : 0),
    })).sort((x,y) => y.rank - x.rank);
    const choice = ranked[0];
    used.add(choice.lead);
    sections.push({ deck, bed: choice.bed, lead: choice.lead });
  }
  if (used.size < 6) return reject('La mezcla repetiría demasiados fragmentos.');
  const output = new Float32Array(phraseLength * sections.length);
  for (const [index, section] of sections.entries()) {
    for (const role of ['bed','lead'] as const) {
      const deck = role === 'bed' ? section.deck : 1 - section.deck;
      const phrase = section[role];
      const input = audio[deck];
      const speed = bpm / tracks[deck].bpm;
      const gain = Math.min(3, (role === 'bed' ? 0.15 : 0.19) / phrase.rms);
      let low = 0;
      for (let j = 0; j < phraseLength; j++) {
        const pos = phrase.start * sampleRate + j * speed;
        const k = Math.floor(pos);
        const x = input[k] + ((input[k+1] ?? input[k]) - input[k]) * (pos-k);
        low += 0.05 * (x-low);
        const value = role === 'lead' ? x - low * 0.94 : x;
        const fade = Math.min(1, j / 100, (phraseLength-j) / 210, (index * phraseLength + j) / 3500);
        output[index * phraseLength + j] += value * gain * fade;
      }
    }
  }
  for (let i = 0; i < output.length; i++) {
    output[i] = Math.tanh(output[i]) * Math.min(1, (output.length-i) / sampleRate);
  }
  return { output, bpm, sections: sections.map(s => [s.deck,s.bed.start,s.lead.start]) };
}

