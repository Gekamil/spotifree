// Time-domain overlap-add. Match each new grain to the existing waveform
// near its beat-grid position instead of transposing either recording.
export function stretch(input: Float32Array, start: number, speed: number, size: number, sr: number, side?: Float32Array, outSide?: Float32Array) {
  const out = new Float32Array(size);
  if (speed === 1) {
    if (side && outSide) outSide.set(side.subarray(start,start+size));
    out.set(input.subarray(start,start+size));
    return out;
  }
  const hop = Math.round(sr * .04);
  const overlap = Math.round(sr * .014);
  const radius = Math.round(sr * .009);
  for (let i = 0; i < size; i += hop) {
    const at = start + Math.round(i * speed);
    let pos = at;
    if (i && Math.abs(speed - 1) > .00001 && i + overlap < size) {
      let best = -Infinity;
      for (let k = Math.max(0, at-radius); k <= Math.min(input.length-overlap, at+radius); k += 2) {
        let dot = 0, power = 0;
        for (let j = 0; j < overlap; j += 8) {
          const s = input[k+j];
          dot += s * out[i+j];
          power += s*s;
        }
        const score = dot / Math.sqrt(power + 1e-10);
        if (score > best) { best = score; pos = k; }
      }
    }
    for (let j = 0; j < hop+overlap && i+j < size; j++) {
      const t = i ? Math.min(1, j/overlap) : 1;
      if (side && outSide) outSide[i+j] += t*((side[pos+j] ?? 0)-outSide[i+j]);
      out[i+j] += t * ((input[pos+j] ?? 0) - out[i+j]);
    }
  }
  return out;
}

// Share the low end with one track and leave vocal space on the other.
// Measure each part AFTER filtering. Don't turn a silent part into noise.
export function layer(a: Float32Array, b: Float32Array, startA: number, startB: number,
  speedA: number, speedB: number, size: number, sr: number, gentle = false,
  sideA?: Float32Array, sideB?: Float32Array, width?: Float32Array) {
  // Reuse the mid channel's grain positions and gains so stereo stays in phase.
  const sa = sideA && width ? new Float32Array(size) : undefined;
  const sb = sideB && width ? new Float32Array(size) : undefined;
  const bed = stretch(a,startA,speedA,size,sr,sideA,sa);
  const lead = stretch(b,startB,speedB,size,sr,sideB,sb);
  let bass = 0, low = 0, high = 0, ea = 0, eb = 0, dot = 0;
  const cut = 1-Math.exp(-2*Math.PI*115/sr);
  const body = 1-Math.exp(-2*Math.PI*330/sr);
  const air = 1-Math.exp(-2*Math.PI*3900/sr);
  for (let i=0; i<size; i++) {
    low += body*(bed[i]-low);
    high += air*(bed[i]-high);
    bass += cut*(lead[i]-bass);
    bed[i] -= (gentle ? .38 : .55)*(high-low);
    lead[i] -= .94*bass;
    ea += bed[i]**2;
    eb += lead[i]**2;
    dot += bed[i]*lead[i];
  }
  const ra = Math.sqrt(ea/size), rb = Math.sqrt(eb/size);
  if (!(ra>.003 && rb>.003) || Math.abs(dot) > .91*Math.sqrt(ea*eb)) return null;
  const ga = Math.min(5,(gentle ? .070 : .078)/ra);
  const gb = Math.min(5,.087/rb);
  if (Math.min(ga*ra,gb*rb) < .032) return null;
  if (width) {
    let lo = 0, hi = 0, sub = 0;
    for (let i=0; i<size; i++) {
      const u = sa?.[i] ?? 0, v = sb?.[i] ?? 0;
      lo += body*(u-lo);
      hi += air*(u-hi);
      sub += cut*(v-sub);
      width[i] = ga*(u-(gentle ? .38 : .55)*(hi-lo)) + gb*(v-.94*sub);
    }
  }
  let live = 0, windows = 0;
  const step = Math.round(sr*.5);
  for (let i=0; i<size; i+=step) {
    let x = 0, y = 0;
    const end = Math.min(size,i+step);
    for (let j=i; j<end; j++) {
      const u = bed[j]*ga, v = lead[j]*gb;
      x += u*u;
      y += v*v;
      bed[j] = u+v;
    }
    if (Math.min(x,y) > (end-i)*.0001 && Math.min(x,y)*32 > Math.max(x,y)) live++;
    windows++;
  }
  return live >= windows*.8 ? bed : null;
}

export function master(output: Float32Array, sr: number, right?: Float32Array) {
  let peak = 0;
  for (let i=0; i<output.length; i++) {
    const fade = Math.min(1,i/(.06*sr),(output.length-1-i)/(.35*sr));
    const mid = output[i], side = right?.[i] ?? 0;
    output[i] = (mid+side)*fade;
    if (right) right[i] = (mid-side)*fade;
    peak = Math.max(peak, Math.abs(output[i]), Math.abs(right?.[i] ?? 0));
  }
  if (!Number.isFinite(peak) || peak < .01) return null;
  const gain = Math.min(1,.86/peak);
  for (let i=0; i<output.length; i++) { output[i] *= gain; if (right) right[i] *= gain; }
  return output;
}

// Locate a strong attack after any leading silence, within the first active bar.
function anchor(input: Float32Array, bar: number, sr: number) {
  const step = Math.round(sr*.01);
  let previous = 0, best = 0, start = 0, limit = input.length;
  for (let i=0; i+step<limit; i+=step) {
    let power = 0;
    for (let j=0; j<step; j++) power += input[i+j]**2;
    if (power > step*.0004) limit = Math.min(limit,i+bar);
    if (power-previous > best) { best = power-previous; start = i; }
    previous = power;
  }
  return start;
}

export function blendClips(a: Float32Array,b: Float32Array,x: number,y: number,sr: number,tags: string, sideA?: Float32Array, sideB?: Float32Array) {
  if (!(x>=45 && y>=45 && x<=240 && y<=240)) return;
  if (x/y>1.8) y*=2;
  else if (y/x>1.8) x*=2;
  if (Math.max(x/y,y/x)>1.045) return;
  const tempo = Math.sqrt(x*y);
  const bar = sr*240/tempo;
  const gentle = /lo[ -]?fi|ambient/i.test(tags) || tempo<100;
  const sa = anchor(a,sr*240/x,sr), sb = anchor(b,sr*240/y,sr);
  const bars = Math.min(64,Math.floor(Math.min((a.length-sa)*x,(b.length-sb)*y)/(sr*240)));
  if (bars<3) return;
  const size = Math.floor(bars*bar);
  const right = sideA || sideB ? new Float32Array(size) : undefined;
  const mix = layer(a,b,sa,sb,tempo/x,tempo/y,size,sr,gentle,sideA,sideB,right)
    ?? layer(b,a,sb,sa,tempo/y,tempo/x,size,sr,gentle,sideB,sideA,right);
  const output = mix && master(mix,sr,right);
  if (output) return { output, right };
}
