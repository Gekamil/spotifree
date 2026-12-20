import { analyzeAudio, chromagram, toAnalysisSignal } from './audioAnalysis.ts';

import { layer, master } from './mashupMix.ts';

function describeTrack(samples: Float32Array, sampleRate: number) {
  if (samples.some(value => !Number.isFinite(value))) return null;
  const analysis = analyzeAudio([samples], sampleRate, true);
  if (analysis.tempoConfidence < 0.4 || !analysis.head.bpm || !analysis.tail.bpm) return null;
  const bpm = analysis.tempo;
  for (const local of [analysis.head.bpm, analysis.tail.bpm]) {
    if (![1, 2, 0.5].some(f => Math.abs(local * f / bpm - 1) < 0.025)) return null;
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
  if (analysis.keyConfidence < 0.5) return null;
  return { bpm, phrases, tonic: (analysis.key + (analysis.mode === 0 ? 3 : 0)) % 12 };
}

type Phrase = NonNullable<ReturnType<typeof describeTrack>>['phrases'][number];

function combinations(beds: Phrase[], leads: Phrase[]) {
  const options = [];
  for (const bed of beds) {
    if (bed.weight < 0.32 || bed.changes > 0.65) continue;
    for (const lead of leads) {
      if (lead.changes < 0.24 || lead.changes < bed.changes + 0.08) continue;
      const similarity = bed.notes.reduce((sum, n, k) => sum + n * lead.notes[k], 0);
      if (similarity < 0.78) continue;
      const score = similarity + bed.weight - bed.changes + lead.changes - lead.weight;
      options.push({ bed, lead, score });
    }
  }
  return options.sort((a,b) => b.score - a.score);
}

export function composeMashup(first: Float32Array, second: Float32Array, sampleRate = 22050, sideA?: Float32Array, sideB?: Float32Array) {
  if (first.length < 45 * sampleRate || second.length < 45 * sampleRate) return null;
  if (first.length === second.length && first.every((v,i) => v === second[i])) return null;
  const a = describeTrack(first,sampleRate);
  const b = describeTrack(second,sampleRate);
  if (!a || !b || Math.abs(a.bpm / b.bpm - 1) > 0.035) return null;
  if (![0,5,7].includes((12 + a.tonic - b.tonic) % 12)) return null;
  const tracks = [a,b];
  const audio = [first,second];
  const pools = [combinations(a.phrases,b.phrases), combinations(b.phrases,a.phrases)];
  if (pools.some(pool => !pool.length)) return null;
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
  if (used.size < 6) return null;
  const output = new Float32Array(phraseLength * sections.length);
  const sides = [sideA,sideB];
  const right = sideA || sideB ? new Float32Array(output.length) : undefined;
  for (const [index, section] of sections.entries()) {
    const d = section.deck;
    const mixed = layer(audio[d],audio[1-d],Math.round(section.bed.start*sampleRate),
      Math.round(section.lead.start*sampleRate),bpm/tracks[d].bpm,bpm/tracks[1-d].bpm,
      phraseLength,sampleRate,bpm<100,sides[d],sides[1-d],right?.subarray(index*phraseLength,(index+1)*phraseLength));
    if (!mixed) return null;
    const edge = Math.round(sampleRate*.006);
    for(let i=0;i<phraseLength;i++){
      const fade = Math.min(1,i/edge,(phraseLength-1-i)/edge);
      output[index*phraseLength+i] = mixed[i]*fade;
      if (right) right[index*phraseLength+i] *= fade;
    }
  }
  if (!master(output,sampleRate,right)) return null;
  return { output, right, bpm, sections: sections.map(s => [s.deck,s.bed.start,s.lead.start]) };
}

