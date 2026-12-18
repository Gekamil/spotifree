import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
register(new URL('./test_loader.js', import.meta.url));

let A; // audioAnalysis
let P; // djMixPlanner
let F; // audioFeatures

before(async () => {
  A = await import('../src/utils/audioAnalysis.ts');
  P = await import('../src/services/djMixPlanner.ts');
  F = await import('../src/utils/audioFeatures.ts');
});

// --- Synthetic music: kick on every beat, high-passed hats, chord pad + bass ----------------
function synth({ bpm, sr = 44100, sec = 45, chord, startSilence = 0 }) {
  const n = Math.floor(sr * sec);
  const x = new Float32Array(n);
  const beat = 60 / bpm;
  const midiF = (m) => 440 * Math.pow(2, (m - 69) / 12);
  let lastR = 0;
  let seed = 12345;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff) * 2 - 1;
  for (let i = Math.floor(startSilence * sr); i < n; i++) {
    const t = i / sr - startSilence;
    let v = 0;
    for (const m of chord) {
      const f = midiF(m);
      v += 0.08 * Math.sin(2 * Math.PI * f * t) + 0.03 * Math.sin(4 * Math.PI * f * t);
    }
    v += 0.12 * Math.sin(2 * Math.PI * midiF(chord[0] - 12) * t);
    const bi = Math.floor(t / beat);
    const tb = t - bi * beat;
    v += (bi % 4 === 0 ? 1 : 0.6) * 0.9 * Math.exp(-tb * 30) * Math.sin(2 * Math.PI * (55 + 80 * Math.exp(-tb * 40)) * tb);
    const th = tb - beat / 2;
    if (th > 0) {
      const r = rnd();
      v += 0.15 * Math.exp(-th * 80) * (r - lastR);
      lastR = r;
    }
    x[i] = v;
  }
  return x;
}

const bar = (bpm) => 240 / bpm;
const nearGrid = (t, origin, period) => {
  const d = (((t - origin) % period) + period) % period;
  return Math.min(d, period - d);
};

describe('Real audio analysis (tempo, beat grid, key, structure)', () => {
  const cases = [
    { bpm: 124, chord: [57, 60, 64], key: 9, mode: 0, label: 'A minor' },
    { bpm: 95, chord: [60, 64, 67], key: 0, mode: 1, label: 'C major' },
    { bpm: 140, chord: [54, 57, 61], key: 6, mode: 0, label: 'F# minor' },
  ];
  for (const c of cases) {
    it(`A.${c.bpm}: detects ${c.bpm} BPM, ${c.label} and the bar grid`, () => {
      const r = A.analyzeAudio([synth(c)], 44100);
      assert.ok(Math.abs(r.tempo - c.bpm) <= 1, `tempo ${r.tempo} vs ${c.bpm}`);
      assert.equal(r.key, c.key, `key ${r.key}`);
      assert.equal(r.mode, c.mode, `mode ${r.mode}`);
      assert.ok(nearGrid(r.downbeatOffsetSec, 0, bar(c.bpm)) < 0.06, `downbeat ${r.downbeatOffsetSec}`);
    });
  }

  it('A.silence: finds the first audible second and keeps the grid aligned after it', () => {
    const r = A.analyzeAudio([synth({ bpm: 105, chord: [55, 59, 62], startSilence: 3 })], 44100);
    assert.ok(Math.abs(r.audioStartSec - 3) <= 0.5, `audioStart ${r.audioStartSec}`);
    assert.ok(Math.abs(r.tempo - 105) <= 1);
    assert.ok(nearGrid(r.downbeatOffsetSec, 3, bar(105)) < 0.06, `downbeat ${r.downbeatOffsetSec}`);
  });

  it('A.fft: magnitude spectrum peaks at the right bin', () => {
    const N = 1024;
    const f = new Float32Array(N);
    for (let i = 0; i < N; i++) f[i] = Math.sin((2 * Math.PI * 64 * i) / N);
    const m = A.magnitudeSpectrum(f);
    let best = 0;
    for (let i = 1; i < m.length; i++) if (m[i] > m[best]) best = i;
    assert.equal(best, 64);
  });
});

describe('Measured data overrides estimates', () => {
  it('M.1: resolveClientSideRealFeature uses measured BPM/key and reports the source', () => {
    const before = F.resolveClientSideRealFeature('measure_1', 'Some Unknown Song', 'Unknown Artist');
    assert.equal(before.source, 'estimated');
    F.setTrackAnalysis('measure_1', { tempo: 122.6, tempoSource: 'analysis', key: 9, mode: 0, keySource: 'analysis', analyzedAt: 1 });
    const after = F.resolveClientSideRealFeature('measure_1', 'Some Unknown Song', 'Unknown Artist');
    assert.equal(after.tempo, 122.6);
    assert.equal(after.camelot, '8A');
    assert.equal(after.source, 'analysis');
  });

  it('M.2: a Deezer BPM never downgrades a real audio analysis', () => {
    F.setTrackAnalysis('measure_1', { tempo: 99, tempoSource: 'deezer', analyzedAt: 2 });
    assert.equal(F.getTrackAnalysis('measure_1').tempoSource, 'analysis');
  });
});

describe('Transition planner', () => {
  const info = (id, tempo, camelot, energy, reliable = true) => ({
    id,
    tempo,
    tempoReliable: reliable,
    camelot,
    keyReliable: reliable,
    energy,
  });

  it('P.1: tempo relations (same / close / moderate / far, octave aware)', () => {
    assert.equal(P.tempoRelation(124, 125).relation, 'same');
    assert.equal(P.tempoRelation(120, 126).relation, 'close');
    assert.equal(P.tempoRelation(100, 110).relation, 'moderate');
    assert.equal(P.tempoRelation(96, 128).relation, 'far');
    const oct = P.tempoRelation(70, 140);
    assert.equal(oct.octave, true);
    assert.equal(oct.relation, 'same');
  });

  it('P.2: same seed + same pair = same plan; different sessions vary', () => {
    const a = info('a', 124, '8A', 0.6);
    const b = info('b', 125, '9A', 0.6);
    const p1 = P.planTransition(a, b, { seed: 42, recent: [] });
    const p2 = P.planTransition(a, b, { seed: 42, recent: [] });
    assert.equal(p1.preset, p2.preset);
    assert.equal(p1.compases, p2.compases);
    const seen = new Set();
    for (let s = 1; s <= 40; s++) {
      const p = P.planTransition(a, b, { seed: s, recent: [] });
      seen.add(`${p.preset}:${p.compases}`);
    }
    assert.ok(seen.size >= 3, `only ${[...seen].join(',')}`);
  });

  it('P.3: big tempo gaps use smooth progressive fades or builds without prolonged rhythm overlap', () => {
    for (let s = 1; s <= 60; s++) {
      const p = P.planTransition(info('a', 96, '8A', 0.5), info('b', 128, '8A', 0.7), { seed: s, recent: [] });
      assert.ok(['fundido', 'automatica', 'crescendo'].includes(p.preset), p.preset);
      assert.ok(p.compases <= 4, `excessive bars ${p.compases}`);
    }
  });

  it('P.4: compatible keys at the same pulse allow long musical blends', () => {
    const presets = new Set();
    for (let s = 1; s <= 60; s++) {
      const p = P.planTransition(info('a', 124, '8A', 0.6), info('b', 124, '9A', 0.6), { seed: s, recent: [] });
      presets.add(`${p.preset}:${p.compases}`);
    }
    assert.ok(presets.has('automatica:8'), [...presets].join(','));
  });

  it('P.5: a simulated set never repeats the same effect twice in a row and spaces out "wow" moves', () => {
    const tempos = [120, 122, 121, 128, 96, 124, 125, 140, 70, 118, 119, 132, 100, 101, 126, 127];
    const keys = ['8A', '9A', '8B', '3A', '9A', '10A', '10B', '1A', '1A', '6B', '7B', '12A', '5A', '5A', '8A', '9A'];
    for (const seed of [7, 99, 2024, 31337]) {
      const recent = [];
      let wowCount = 0;
      for (let i = 0; i < tempos.length - 1; i++) {
        const p = P.planTransition(info(`t${i}`, tempos[i], keys[i], 0.3 + (i % 5) * 0.12), info(`t${i + 1}`, tempos[i + 1], keys[i + 1], 0.3 + ((i + 1) % 5) * 0.12), { seed, recent });
        recent.push({ preset: p.preset, intensity: p.intensity });
        if (p.intensity === 'wow') wowCount++;
      }
      let sameInARow = 0;
      for (let i = 1; i < recent.length; i++) if (recent[i].preset === recent[i - 1].preset) sameInARow++;
      assert.ok(sameInARow <= 2, `seed ${seed}: ${sameInARow} repeats`);
      assert.ok(wowCount >= 1, `seed ${seed}: no wow transition at all`);
      assert.ok(wowCount <= Math.ceil(recent.length / 2), `seed ${seed}: too many wow (${wowCount})`);
    }
  });

  it('P.6: every plan explains itself in plain words', () => {
    const p = P.planTransition(info('a', 124, '8A', 0.4), info('b', 126, '9A', 0.8), { seed: 5, recent: [] });
    assert.ok(typeof p.reason === 'string' && p.reason.length > 20);
    assert.ok(/BPM/.test(p.reason));
  });

  it('P.7: song B skips its silent intro and enters on its own bar grid', () => {
    const b = {
      ...info('b', 120, '8A', 0.6),
      analysis: { tempo: 120, tempoSource: 'analysis', downbeatOffsetSec: 0.5, audioStartSec: 3.1, introEndSec: 16.4, analyzedAt: 1 },
    };
    const plain = P.chooseMixInSec(b, false);
    assert.ok(Math.abs(plain - 2.5) < 0.01 || Math.abs(plain - 4.5) < 0.01, `entry ${plain}`);
    const drop = P.chooseMixInSec(b, true);
    assert.ok(Math.abs(((drop - 0.5) / 2) - Math.round((drop - 0.5) / 2)) < 0.01, `drop entry on bar: ${drop}`);
    assert.ok(drop > 14 && drop < 18);
  });

  it('P.8: the bar grid is used inside the analysed audio and dropped when it would drift', () => {
    const an = { tempo: 120, tempoSource: 'analysis', tempoConfidence: 0.6, downbeatOffsetSec: 0.5, durationSec: 150, analyzedAt: 1 };
    // Inside the analysed chunk: snapped to a bar line (bars every 2 s from 0.5)
    const inside = F.snapToBarGrid(an, 101.3);
    assert.equal(inside, 100.5);
    // Slightly past the chunk: drift still tiny, keep aligning
    assert.notEqual(F.snapToBarGrid(an, 170), null);
    // Far past it (minute 5 of a long song): extrapolated grid would be off by ~a beat
    assert.equal(F.snapToBarGrid(an, 300), null);
    // Low tempo confidence or Deezer disagreement: never trust the grid that far
    assert.equal(F.snapToBarGrid({ ...an, tempoConfidence: 0.1 }, 50), null);
    assert.equal(F.snapToBarGrid({ ...an, tempoRelErr: 0.01 }, 190), null);
    // Not measured from audio: no grid at all
    assert.equal(F.snapToBarGrid({ ...an, tempoSource: 'deezer' }, 50), null);
  });

  it('P.9: same pulse with unknown key still gets blends (not only cuts)', () => {
    const a = { ...info('a', 124, undefined, 0.5), keyReliable: false };
    const b = { ...info('b', 125, undefined, 0.55), keyReliable: false };
    const presets = new Set();
    const plans = new Set();
    for (let seed = 1; seed <= 60; seed++) {
      const p = P.planTransition(a, b, { seed, recent: [] });
      presets.add(p.preset);
      plans.add(`${p.preset}:${p.compases}`);
    }
    assert.ok(presets.has('automatica') || presets.has('filtro'), `presets: ${[...presets]}`);
    assert.ok(plans.size >= 3, `variety: ${[...plans]}`);
  });

  it('P.10: a "clash" from our own key measurement is not trusted as a clash', () => {
    const a = { ...info('a', 124, '2B', 0.5), keyMeasured: true };
    const b = { ...info('b', 124, '6B', 0.5), keyMeasured: true };
    const p = P.planTransition(a, b, { seed: 3, recent: [] });
    assert.ok(/poco seguro/.test(p.reason), p.reason);
    assert.ok(!/tonos que chocan/.test(p.reason));
  });
});

describe('Unified transition renderer (live mix == preview)', () => {
  const envelopes = ['superposicion', 'corte_directo', 'lineal', 'curva_s'];
  const presets = ['automatica', 'corte', 'filtro', 'eco_out', 'freno_vinilo', 'beat_roll', 'crescendo', 'fundido', 'mezcla_voces'];
  it('R.1: volumes stay in [0,1] and every transition starts on A and ends on B', () => {
    for (const preset of presets) {
      for (const volumeEnvelope of envelopes) {
        const cfg = { preset, volumeEnvelope, eqMode: 'intercambio_graves_central', fxMode: 'ninguno', tempoA: 124 };
        for (let i = 0; i <= 100; i++) {
          const g = P.computeTransitionGains(cfg, i / 100, 8);
          assert.ok(g.outVol >= 0 && g.outVol <= 1 && g.inVol >= 0 && g.inVol <= 1, `${preset}/${volumeEnvelope}`);
        }
        const start = P.computeTransitionGains(cfg, 0, 8);
        const end = P.computeTransitionGains(cfg, 1, 8);
        assert.ok(start.outVol >= 0.7, `${preset}/${volumeEnvelope} start out ${start.outVol}`);
        assert.ok(start.inVol <= 0.15, `${preset}/${volumeEnvelope} start in ${start.inVol}`);
        assert.ok(end.inVol >= 0.95, `${preset}/${volumeEnvelope} end in ${end.inVol}`);
        assert.ok(end.outVol <= 0.05, `${preset}/${volumeEnvelope} end out ${end.outVol}`);
      }
    }
  });

  it('R.2: "corte" fades A out and B in progressively with smooth equal-power curves', () => {
    const cfg = { preset: 'corte', volumeEnvelope: 'corte_directo', eqMode: 'intercambio_graves_central', fxMode: 'ninguno', tempoA: 128 };
    const early = P.computeTransitionGains(cfg, 0.1, 2);
    const mid = P.computeTransitionGains(cfg, 0.5, 2);
    const late = P.computeTransitionGains(cfg, 0.95, 2);
    assert.ok(early.outVol > 0.95 && early.inVol < 0.25, `early: ${JSON.stringify(early)}`);
    assert.ok(mid.outVol > 0.65 && mid.inVol > 0.65, `mid: ${JSON.stringify(mid)}`);
    assert.ok(late.inVol > 0.98 && late.outVol < 0.1, `late: ${JSON.stringify(late)}`);
  });

  it('R.3: no fake effects: the playback speed of the songs is never touched', () => {
    for (const preset of presets) {
      for (const volumeEnvelope of envelopes) {
        const cfg = { preset, volumeEnvelope, eqMode: 'intercambio_graves_central', fxMode: preset === 'freno_vinilo' ? 'freno_vinilo' : 'ninguno', tempoA: 120 };
        for (let i = 0; i <= 100; i++) assert.equal(P.computeTransitionGains(cfg, i / 100, 4).rateOut, 1, `${preset}/${volumeEnvelope}`);
      }
    }
  });

  it('R.4: only a "Subidón" gets a synthesized sweep (ending on the drop); every other style stays clean', () => {
    const base = { volumeEnvelope: 'curva_s', eqMode: 'intercambio_graves_central', fxMode: 'ninguno', tempoA: 124, intensity: 'smooth' };
    for (const preset of ['automatica', 'fundido', 'corte', 'filtro', 'mezcla_voces', 'eco_out', 'beat_roll', 'freno_vinilo']) {
      assert.deepEqual(P.transitionFXLayers({ ...base, preset }, 8), [], preset);
    }
    const cres = { ...base, preset: 'crescendo', intensity: 'wow' };
    const layers = P.transitionFXLayers(cres, 8);
    assert.equal(layers.length, 1);
    assert.equal(layers[0].kind, 'riser');
    assert.ok(Math.abs(layers[0].at + layers[0].dur - P.transitionSwapPoint(cres) * 8) < 1e-9, 'the sweep ends exactly on the drop');
    assert.ok(layers[0].level <= 0.6, 'soft');
  });

  it('R.5: "Subidón": A attenuates smoothly into silence while B rises progressively without abrupt chop', () => {
    const cfg = { preset: 'crescendo', volumeEnvelope: 'curva_s', eqMode: 'intercambio_gradual', fxMode: 'ninguno', tempoA: 120 };
    const dur = 8;
    let prevOut = 1.1;
    let prevIn = -0.1;
    for (let i = 0; i <= 100; i += 10) {
      const g = P.computeTransitionGains(cfg, i / 100, dur);
      assert.ok(g.outVol <= prevOut + 1e-9 && g.inVol >= prevIn - 1e-9, `${i}% ${JSON.stringify(g)}`);
      prevOut = g.outVol;
      prevIn = g.inVol;
    }
    const end = P.computeTransitionGains(cfg, 1, dur);
    assert.ok(end.inVol > 0.99 && end.outVol < 0.01, JSON.stringify(end));
  });

  it('R.6: "Mezcla": both songs are loud only for a short moment around the middle', () => {
    const cfg = { preset: 'automatica', volumeEnvelope: 'superposicion', eqMode: 'intercambio_graves_central', fxMode: 'ninguno', tempoA: 124 };
    let both = 0;
    for (let i = 0; i <= 100; i++) {
      const g = P.computeTransitionGains(cfg, i / 100, 8);
      if (g.outVol > 0.5 && g.inVol > 0.5) both++;
    }
    assert.ok(both <= 20, `both loud during ${both}% of the mix`);
    // B rises steadily and never drops back; A only goes down
    let prevIn = -1;
    let prevOut = 2;
    for (let i = 0; i <= 100; i++) {
      const g = P.computeTransitionGains(cfg, i / 100, 8);
      assert.ok(g.inVol >= prevIn - 1e-9 && g.outVol <= prevOut + 1e-9, `step ${i}`);
      prevIn = g.inVol;
      prevOut = g.outVol;
    }
  });

  it('R.7: "Fundido" keeps the total loudness constant (constant power)', () => {
    const cfg = { preset: 'fundido', volumeEnvelope: 'curva_s', eqMode: 'sin_filtro', fxMode: 'ninguno', tempoA: 124 };
    for (let i = 0; i <= 100; i++) {
      const g = P.computeTransitionGains(cfg, i / 100, 6);
      assert.ok(Math.abs(g.outVol ** 2 + g.inVol ** 2 - 1) < 1e-9, `step ${i}`);
    }
  });

  it('R.8: where B enters: its intro ends when the blend ends; on a cut its strong part lands on the swap', () => {
    const b = {
      id: 'b',
      tempo: 120,
      tempoReliable: true,
      keyReliable: false,
      analysis: { tempo: 120, tempoSource: 'analysis', tempoConfidence: 0.6, downbeatOffsetSec: 0, audioStartSec: 1, introEndSec: 18, durationSec: 200, analyzedAt: 1 },
    };
    const dur = 8; // 4 bars at 120 BPM
    const blendIn = P.alignEntry(b, 'blend', dur);
    assert.ok(Math.abs(blendIn + dur - 18) < 0.01, `blend entry ${blendIn}`);
    const swap = 0.92;
    const cutIn = P.alignEntry(b, 'cut', 2, swap);
    assert.ok(Math.abs(cutIn + swap * 2 - 18) < 0.01, `cut entry ${cutIn}`);
    // Unknown structure: B just skips its silent start
    assert.equal(P.alignEntry({ ...b, analysis: { ...b.analysis, introEndSec: undefined } }, 'blend', dur), 1);
  });
});

describe('Playlist Automix', () => {
  it('prepares one incoming track at halfway, two for a fusion, including seeks', () => {
    assert.equal(P.playlistPreloadDepth(89.9, 180, false), 0);
    assert.equal(P.playlistPreloadDepth(90, 180, false), 1);
    assert.equal(P.playlistPreloadDepth(90, 180, true), 2);
    assert.equal(P.playlistPreloadDepth(170, 180, true), 2);
    assert.equal(P.playlistPreloadDepth(10, 40, false), 1);
    assert.equal(P.playlistPreloadDepth(0, 40, true), 0);
    assert.equal(P.playlistPreloadDepth(1, Infinity, true), 0);
    assert.equal(P.playlistPreloadDepth(NaN, 180, true), 0);
  });
  it('keeps the matched grid through background updates but drops it for another recording', () => {
    const a = { id: 'grid-a', name: 'A', artists: [], duration_ms: 32000 };
    const b = { id: 'grid-b', name: 'B', artists: [], duration_ms: 32000 };
    const edge = { startSec: 0, bands: Array(768).fill(46), bpm: 120, downbeatSec: 0 };
    const base = { tempo: 120, tempoSource: 'analysis', tempoConfidence: 1, recording: 'lookup', analyzedAt: 1 };
    F.setTrackAnalysis(a.id, { ...base, tail: edge, musicEndSec: 32 });
    F.setTrackAnalysis(b.id, { ...base, head: edge });
    const first = P.getSessionPlan(a, b);
    assert.equal(first.syncRate, 1);
    F.setTrackAnalysis(b.id, { ...base, analyzedAt: 2, head: edge, tempo: 120.1 });
    assert.equal(P.getSessionPlan(a, b), first);
    F.setTrackAnalysis(b.id, { ...base, recording: 'different', analyzedAt: 3, tempo: 90, head: { ...edge, bpm: 90 } });
    assert.equal(P.getSessionPlan(a, b).syncRate, undefined);
  });

  it('avoids simultaneous pitched leads and reserves long phrases for compatible keys', () => {
    const edge = { startSec: 0, bands: Array(768).fill(46), bpm: 120, downbeatSec: 0, voiced: Array(256).fill(85) };
    const a = { id: 'out', tempo: 120, tempoReliable: true, analysis: { musicEndSec: 32, tail: edge } };
    const b = { id: 'in', tempo: 120, tempoReliable: true, analysis: { head: edge } };
    assert.equal(P.planPlaylistPair(a, b, 27).syncRate, undefined);
    b.analysis.head = { ...edge, voiced: Array(256).fill(0) };
    const mix = P.planPlaylistPair(a, b, 27);
    assert.equal(mix.syncRate, 1);
    assert.equal(mix.compases, 2);
    b.analysis.tempoSource = 'analysis';
    assert.equal(P.planPlaylistPair(a, b, 27).syncRate, undefined);
  });

  it('only registers playlist playback contexts, leaving unrelated contexts alone', () => {
    P.registerDJPlaylist('playlist-a');
    assert.equal(P.isDJPlaylist('playlist-a'), true);
    for (const id of [null, undefined, '', 'search', 'playlist-b']) assert.equal(P.isDJPlaylist(id), false);
  });

  it('keeps the kick at 122 BPM when the hats suggest a 3:2 pulse', () => {
    const sr = 22050;
    const pcm = Float32Array.from({ length: 36 * sr }, (_, i) => {
      const t = i / sr;
      const beat = t * 122 / 60;
      const f = beat % 1;
      const b = Math.floor(beat);
      const note = [329.63, 392, 523.25, 261.63][b % 4];
      return Math.sin(2 * Math.PI * 62 * t) * Math.exp(-12 * f) * (b % 4 === 0 ? 0.52 : 0.32)
        + Math.sin(2 * Math.PI * note * t) * Math.exp(-3 * f) * 0.14
        + Math.sin(2 * Math.PI * 3700 * t) * Math.exp(-22 * (beat * 2 % 1)) * 0.07;
    });
    const data = A.analyzeAudio([pcm], sr);
    for (const bpm of [data.tempo, data.head.bpm, data.tail.bpm]) assert.ok(Math.abs(bpm - 122) < 0.3);
  });

  it('uses the measured edges, rejects previews and respects the editable crossover', () => {
    const edge = { startSec: 0, bands: Array(768).fill(46), bpm: 120, downbeatSec: 0 };
    const a = { id: 'a', tempo: 120, tempoReliable: true, analysis: { musicEndSec: 32, tail: edge } };
    const b = { id: 'b', tempo: 122, tempoReliable: true, analysis: { head: { ...edge, bpm: 122 } } };
    const mix = P.planPlaylistPair(a, b, 27);
    assert.equal(mix.syncRate, 120 / 122);
    for (const seed of [1, 4, 17, 72, 1000]) {
      assert.deepEqual(P.planPlaylistPair(a, b, seed), mix);
    }
    const invalid = { ...edge, bands: Array(768).fill(NaN) };
    const broken = { ...b, analysis: { head: invalid } };
    assert.equal(P.planPlaylistPair(a, broken, 27).syncRate, undefined);
    assert.equal(mix.fusionRejected, undefined);
    assert.equal(P.planPlaylistPair(a, broken, 27).fusionRejected, 'unsafe-overlap');
    assert.equal(P.planPlaylistPair(a, { ...b, analysis: {} }, 27).fusionRejected, 'missing-intro');
    assert.equal(P.planPlaylistPair(a, { ...b, analysis: { ...b.analysis, audioSource: 'preview' } }, 27).fusionRejected, 'preview');
    assert.equal(mix.mixStartSec + mix.compases * 2, 32);
    assert.deepEqual(P.transitionFXLayers(mix, 8), []);
    for (const swapPoint of [0.2, 0.5, 0.8]) {
      const g = P.computeTransitionGains({ ...mix, swapPoint }, swapPoint, 8);
      assert.ok(Math.abs(g.inVol - Math.SQRT1_2) < 1e-6);
      assert.ok(Math.abs(g.inVol - g.outVol) < 1e-6);
    }
    const doubleTime = { ...a, analysis: { ...a.analysis, tail: { ...edge, bpm: 160 } }, tempo: 80 };
    const halfTime = { ...b, tempo: 80, analysis: { head: { ...edge, bpm: 80 } } };
    assert.equal(P.planPlaylistPair(doubleTime, halfTime, 27).syncRate, 1);
    assert.equal(P.planPlaylistPair({ ...doubleTime, tempo: 160 }, halfTime, 27).syncRate, 1);
    assert.equal(P.planPlaylistPair(a, halfTime, 27).syncRate, undefined);
    assert.equal(P.planPlaylistPair({ ...a, analysis: {} }, b, 27).syncRate, undefined);
    assert.equal(P.planPlaylistPair(a, b, 27, 1).syncRate, undefined);
    b.analysis.audioSource = 'preview';
    assert.equal(P.planPlaylistPair(a, b, 27).preset, 'fundido');
    assert.equal(P.planPlaylistPair(a, { ...b, tempoReliable: false }, 27).compases, 1);
  });
});

describe('DJ set ordering', () => {
  const tracks = Array.from({ length: 12 }, (_, i) => ({ id: `s${i}`, name: `Song ${i}`, artists: [{ name: 'X' }], duration_ms: 200000 }));
  const infoOf = (t) => {
    const i = Number(t.id.slice(1));
    return { id: t.id, tempo: 90 + i * 4, tempoReliable: true, camelot: `${(i % 12) + 1}A`, keyReliable: true, energy: (i % 6) / 6 };
  };

  it('O.1: returns every track exactly once', () => {
    const { order } = P.buildDJSetOrder(tracks, 77, infoOf);
    assert.equal(order.length, tracks.length);
    assert.deepEqual(new Set(order.map((t) => t.id)), new Set(tracks.map((t) => t.id)));
  });

  it('O.2: deterministic for a session, different between sessions', () => {
    const a = P.buildDJSetOrder(tracks, 77, infoOf).order.map((t) => t.id).join(',');
    const b = P.buildDJSetOrder(tracks, 77, infoOf).order.map((t) => t.id).join(',');
    assert.equal(a, b);
    const variants = new Set();
    for (let s = 1; s <= 20; s++) variants.add(P.buildDJSetOrder(tracks, s, infoOf).order.map((t) => t.id).join(','));
    assert.ok(variants.size >= 10, `only ${variants.size} distinct orders`);
  });

  it('O.3: uses several ordering strategies across sessions', () => {
    const strategies = new Set();
    for (let s = 1; s <= 40; s++) strategies.add(P.buildDJSetOrder(tracks, s, infoOf).strategy);
    assert.ok(strategies.size >= 3, [...strategies].join(','));
  });
});

describe('Playlist recording identity', () => {
  it('rejects a different stream or an unresolved search for the same track', () => {
    const src = '/api/audio/stream?trackId=same&videoId=recording-A';
    assert.equal(F.matchesPlaylistRecording('stream:recording-A', src), true);
    assert.equal(F.matchesPlaylistRecording('stream:recording-B', src), false);
    assert.equal(F.matchesPlaylistRecording('stream:same', '/api/audio/stream?trackId=same'), false);
    assert.equal(F.matchesPlaylistRecording('stream:recording-A', '/api/audio/chunk?videoId=recording-A'), false);
  });
  it('distinguishes downloaded blobs and local tracks', () => {
    assert.equal(F.matchesPlaylistRecording('blob:a', 'blob:a'), true);
    assert.equal(F.matchesPlaylistRecording('blob:a', 'blob:b'), false);
    assert.equal(F.matchesPlaylistRecording('local:A', 'blob:b', 'local:A'), true);
    assert.equal(F.matchesPlaylistRecording('local:B', 'blob:b', 'local:A'), false);
  });
  it('requires the ending when upgrading an intro analysis', () => {
    const intro = { recording: 'stream:A', tempoSource: 'analysis', head: { voiced: [0] } };
    assert.equal(F.reusableAnalysis(intro, 'stream:A'), true);
    assert.equal(F.reusableAnalysis(intro, 'stream:A', true), false);
    const full = { ...intro, tail: { voiced: [0] }, audioSource: 'full' };
    assert.equal(F.reusableAnalysis(full, 'stream:A', true), true);
    assert.equal(F.reusableAnalysis(full, 'stream:B', true), false);
    assert.equal(F.reusableAnalysis({ ...full, audioSource: 'preview' }, 'stream:A', true), false);
  });
});

describe('Playlist phrase selection', () => {
  function pair(note, drift = 0) {
    const edge = (pitch, offset) => ({
      startSec: 0, bpm: 120, downbeatSec: 0, bands: Array(768).fill(46), voiced: Array(256).fill(0),
      beats: { notes: Array(64).fill(pitch), driftMs: Array(64).fill(offset), accents: Array(64).fill(95) }
    });
    const common = { tempo: 120, tempoReliable: true, camelot: '8A', keyReliable: true };
    return [
      { ...common, id: 'a', analysis: { musicEndSec: 32, tail: edge(1, 0) } },
      { ...common, id: 'b', analysis: { head: edge(note, drift) } }
    ];
  }
  it('measures aligned beats only on detailed analysis', () => {
    const signal = synth({ bpm: 120, chord: [57, 60, 64], sec: 35 });
    const r = A.analyzeAudio([signal], 44100, true);
    for (const edge of [r.head, r.tail]) {
      assert.ok(edge.beats.notes.length > 50);
      assert.ok(edge.beats.notes.some(mask => mask > 0));
      assert.equal(edge.beats.notes.length, edge.beats.driftMs.length);
      assert.ok(edge.beats.driftMs.every(Number.isFinite));
    }
    assert.equal(A.analyzeAudio([signal], 44100).head.beats, undefined);
  });
  it('rejects repeated semitone clashes and persistent offset despite matching global BPM and key', () => {
    assert.equal(P.planPlaylistPair(...pair(1), 2).syncRate, 1);
    assert.equal(P.planPlaylistPair(...pair(2), 2).fusionRejected, 'phrase-conflict');
    assert.equal(P.planPlaylistPair(...pair(1, 90), 2).fusionRejected, 'phrase-conflict');
    assert.equal(P.planPlaylistPair(...pair(2048), 2).syncRate, undefined);
  });
  it('can enter after four instrumental bars but protects a sustained lead', () => {
    const [a, b] = pair(1);
    b.analysis.head.beats.notes.fill(2, 0, 16);
    b.analysis.head.beats.notes.fill(2, 16, 20);
    const mix = P.planPlaylistPair(a, b, 5);
    assert.equal(mix.mixInSec, 8);
    assert.equal(P.planPlaylistPair(a, { ...b, keyReliable: false }, 5).syncRate, undefined);
    b.analysis.head.voiced.fill(90, 0, 6);
    assert.equal(P.planPlaylistPair(a, b, 5).syncRate, undefined);
    b.analysis.head.downbeatSec = 1.28;
    assert.equal(P.planPlaylistPair(a, b, 5).fusionRejected, 'phrase-conflict');
  });
  it('keeps the pickup and aligns the following downbeat', () => {
    const [a, b] = pair(1);
    b.analysis.head.downbeatSec = 1.28;
    b.analysis.head.voiced.fill(90, 0, 7);
    b.analysis.introEndSec = 1;
    a.analysis.outroStartSec = 29;
    const plan = P.planPlaylistPair(a, b, 5);
    assert.equal(plan.mixInSec, 0);
    assert.equal(plan.syncRate, 1);
    assert.ok(Math.abs(plan.mixStartSec + 1.28 + plan.compases * 2 - 32) < 1e-6);
    const swapSec = plan.swapPoint * plan.compases * 2;
    assert.ok(Math.abs((swapSec - 1.28) / 2 - Math.round((swapSec - 1.28) / 2)) < 1e-6);
    assert.ok(Math.abs(Math.sin(Math.PI * (plan.mixStartSec + swapSec) / 2)) < 1e-6);
  });
  it('requires local evidence before accepting a 4:3 tempo reference', () => {
    const full = new Float32Array(3200);
    const low = new Float32Array(3200);
    const env = { full, low, fps: 96, latencySec: 0 };
    for (let i = 0; i < full.length; i += 48) full[i] = 1;
    assert.equal(A.detectTempo(env, 90).tempo, 120);
    for (let i = 0; i < low.length; i += 64) {
      low[i] = 1;
      full[i] += 0.6;
    }
    assert.equal(A.detectTempo(env).tempo, 120);
    assert.equal(A.detectTempo(env, 90).tempo, 90);
  });
});

describe('Instrumental alignment', () => {
  const sr = 8000;
  let seed = 12;
  const noise = () => ((seed = Math.imul(seed, 1664525) + 1013904223 >>> 0) / 4294967296 - 0.5);
  const base = Float32Array.from({ length: sr * 8 }, noise);
  const original = base.map((v, i) => v + 0.12 * Math.sin(i * 0.15));
  it('recovers the signed offset despite a separate melodic layer', () => {
    const delayed = new Float32Array(base.length + 640);
    delayed.set(base, 640);
    assert.equal(A.alignInstrumental(original, delayed, sr, 0, 6), 0.08);
    assert.equal(A.alignInstrumental(delayed, original, sr, 1, 6), -0.08);
  });
  it('rejects silence, unrelated recordings, repeating loops and changing delay', () => {
    const loop = base.map((_, i) => base[i % 800]);
    const shifted = base.slice();
    shifted.set(base.subarray(4 * sr, 7 * sr), 4 * sr + 100);
    for (const other of [new Float32Array(base.length), base.map(noise), shifted]) {
      assert.equal(A.alignInstrumental(original, other, sr, 0, 6), null);
    }
    assert.equal(A.alignInstrumental(loop, loop, sr, 0, 6), null);
  });
});

it('short mashups require compatible measured edges and leave the default plan intact', () => {
  const edge = { startSec:0, bands:Array(768).fill(60), bpm:120, downbeatSec:0, voiced:Array(256).fill(0) };
  const shared = {tempo:120, tempoReliable:true, keyReliable:true, camelot:'9A'};
  const a = {...shared,id:'a',analysis:{musicEndSec:32,tail:edge,downbeatOffsetSec:0}};
  const b = {...shared,id:'b',analysis:{head:edge,downbeatOffsetSec:0}};
  const normal = P.planPlaylistPair(a,b,1);
  const plan = P.planShortMashup(a,b);
  assert.ok(plan && plan.compases >= 4 && plan.syncRate === 1);
  assert.match(plan.reason,/Mashup corto/);
  assert.equal(P.planShortMashup(a,{...b,keyReliable:false}),null);
  assert.equal(P.planShortMashup(a,{...b,analysis:{}}),null);
  assert.deepEqual(P.planPlaylistPair(a,b,1),normal);
});

it('puts compatible measured tracks after the opener and keeps the playing prefix', () => {
  const songs = [
    {id:'playing',tempo:103,camelot:'3B'}, {id:'unknown'}, {id:'other',tempo:103,camelot:'3B'},
    {id:'a',tempo:128,camelot:'9A'}, {id:'b',tempo:130,camelot:'10A'}
  ];
  const info = t=>({...t,tempoReliable:!!t.tempo,keyReliable:!!t.camelot});
  const sorted = P.orderMeasuredDJTracks(songs,1,info);
  assert.equal(sorted[0],songs[0]);
  assert.deepEqual(new Set(sorted.slice(1,3).map(t=>t.id)),new Set(['a','b']));
  assert.equal(sorted.at(-1).id,'unknown');
  assert.deepEqual(P.orderMeasuredDJTracks(songs,3,info).slice(0,3),songs.slice(0,3));
  assert.deepEqual(P.orderMeasuredDJTracks(sorted,1,info),sorted);
});

it('tries a distinct compatible pair after rejection, preserving all tracks',()=>{
  const tracks=[124,128,128,143,142,101].map((tempo,i)=>({id:String(i),tempo,tempoReliable:true,camelot:'9A',keyReliable:true}));
  const order=P.alternateDJPair(tracks,1,t=>t);
  assert.deepEqual(order.map(t=>t.id),['0','3','4','1','2','5']);
  assert.deepEqual(P.alternateDJPair(tracks.slice(0,3),1,t=>t),tracks.slice(0,3));
});

it('reports distinct mashup failures instead of blaming all sources on compatibility',async()=>{
  const {composeMashup}=await import('../src/utils/autoMashup.ts');
  const reasons=[];
  const silent=new Float32Array(22050*46);
  const report=r=>reasons.push(r);
  assert.equal(composeMashup(silent.subarray(0,40),silent,report),null);
  assert.equal(composeMashup(silent,silent,report),null);
  const invalid=silent.slice();invalid[0]=NaN;
  assert.equal(composeMashup(invalid,silent,report),null);
  assert.match(reasons[0],/45/);
  assert.match(reasons[1],/idénticas/);
  assert.match(reasons[2],/^A · .*inválidas/);
});

it('accepts small extra padding on full tracks but rejects short reads and longer edits',async()=>{
  const {matchesMashupDuration:ok}=await import('../src/utils/mashupDuration.ts');
  assert.ok(ok(197.9,196000));
  assert.ok(ok(213.3,210000));
  assert.ok(!ok(208,210000));
  assert.ok(!ok(215,210000));
  assert.ok(!ok(63,60000));
  assert.ok(!ok(601,0));
  assert.ok(!ok(NaN,0));
});

it('ranks alternate recordings by duration and score and excludes rejected IDs and clips',async()=>{
  const {rankMashupSources}=await import('../src/utils/mashupDuration.ts');
  const source=(videoId,durationSec,score=1)=>({videoId,durationSec,score,kind:'audio',match:true});
  const list=[source('failed',210),source('padding',213),source('near',211),source('best',211,3),
    {...source('clip',210),kind:'video'}, {...source('wrong',210),match:false}, source('short',207)];
  assert.deepEqual(rankMashupSources(list,210000,'failed').map(x=>x.videoId),['best','near','padding']);
});

it('allows bounded full editions while keeping short clips out',async()=>{
  const {plausibleFullEdition:ok}=await import('../src/utils/mashupDuration.ts');
  assert.ok(ok(193.8,202000) && ok(279.5,264000) && ok(262.8,269000));
  assert.ok(!ok(30,202000) && !ok(170,202000) && !ok(300,264000));
});

it('fetches BPM beyond 60 tracks, ignores placeholder keys and stops when cancelled',async()=>{
  const original=globalThis.fetch;
  const controller=new AbortController();
  let requests=0;
  try {
    globalThis.fetch=async(_,opts)=>{
      const {tracks}=JSON.parse(opts.body);
      requests++;
      if(requests===12) controller.abort();
      return Response.json({audio_features:tracks.map(t=>({id:t.id,tempo:123,tempo_source:'deezer',key:5,mode:1}))});
    };
    const tracks=Array.from({length:61},(_,i)=>({id:'dj-page-'+i,name:'unknown'+i}));
    const data=await F.fetchAudioFeaturesBatch(tracks);
    assert.equal(requests,11);
    assert.equal(data['dj-page-60'].tempo,123);
    assert.equal(data['dj-page-60'].camelot,'');
    await F.fetchAudioFeaturesBatch(tracks.map(t=>({...t,id:'cancel-'+t.id})),controller.signal);
    assert.equal(requests,12);
  } finally {globalThis.fetch=original;}
});

it('never returns to a rejected pair in either direction and stops when exhausted',()=>{
  const tracks=['playing','a','b','c','d'].map(id=>({id,tempo:128,tempoReliable:true,camelot:'9A',keyReliable:true}));
  const rejected=new Set();
  let order=tracks;
  for(let n=0;n<6;n++){
    const id=P.mashupPairId(order[2].id,order[1].id);
    assert.ok(!rejected.has(id));
    rejected.add(id);
    order=P.alternateDJPair(order,1,t=>t,rejected);
    assert.equal(order[0],tracks[0]);
    assert.deepEqual(new Set(order),new Set(tracks));
  }
  assert.equal(P.alternateDJPair(order,1,t=>t,rejected),order);
});
