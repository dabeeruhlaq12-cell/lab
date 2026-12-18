// Beat finding, shot scoring and reel planning. No DOM: runs in the page and in node tests.
export const SR = 22050, HOP = 512, N = 2048, FPS = SR / HOP;

function fftMag(re, im) {                       // in-place radix-2
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let b = n >> 1;
    for (; j & b; b >>= 1) j ^= b;
    j ^= b;
    if (i < j) { const t = re[i]; re[i] = re[j]; re[j] = t; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const a = -2 * Math.PI / len, h = len >> 1;
    const c = new Float32Array(h), s = new Float32Array(h);
    for (let k = 0; k < h; k++) { c[k] = Math.cos(a * k); s[k] = Math.sin(a * k); }
    for (let i = 0; i < n; i += len) for (let k = 0; k < h; k++) {
      const p = i + k, q = p + h;
      const xr = re[q] * c[k] - im[q] * s[k], xi = re[q] * s[k] + im[q] * c[k];
      re[q] = re[p] - xr; im[q] = im[p] - xi; re[p] += xr; im[p] += xi;
    }
  }
}

const median = a => { const b = [...a].sort((x, y) => x - y); return b.length ? b[b.length >> 1] : 0; };
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

export async function analyzeSong(y, onStep = () => {}) {
  const dur = y.length / SR, frames = 1 + Math.max(0, Math.floor((y.length - N) / HOP));
  const BANDS = 40, edges = Array.from({ length: BANDS + 1 }, (_, i) => 40 * Math.pow(11000 / 40, i / BANDS));
  const bin = edges.map(f => clamp(Math.round(f * N / SR), 1, N / 2));
  const win = Float32Array.from({ length: N }, (_, i) => .5 - .5 * Math.cos(2 * Math.PI * i / N));
  const flux = new Float32Array(frames), low = new Float32Array(frames), rms = new Float32Array(frames);
  let prev = new Float32Array(BANDS), cur = new Float32Array(BANDS);
  const re = new Float32Array(N), im = new Float32Array(N);
  for (let f = 0; f < frames; f++) {
    let e = 0;
    for (let i = 0; i < N; i++) { const v = y[f * HOP + i]; e += v * v; re[i] = v * win[i]; im[i] = 0; }
    rms[f] = Math.sqrt(e / N);
    fftMag(re, im);
    let fx = 0, lo = 0;
    for (let b = 0; b < BANDS; b++) {
      const a = bin[b], z = Math.max(a + 1, bin[b + 1]); let s = 0;
      for (let k = a; k < z; k++) s += Math.hypot(re[k], im[k]);
      cur[b] = Math.log1p(100 * s / (z - a));
      const d = cur[b] - prev[b];
      if (d > 0 && f) { fx += d; if (b < 10) lo += d; }
    }
    flux[f] = fx; low[f] = lo;
    [prev, cur] = [cur, prev];
    if (f % 400 === 0) { onStep(f / frames); await new Promise(r => setTimeout(r)); }
  }
  const env = normalise(flux), lowEnv = normalise(low);
  const bpm0 = tempo(env);
  const beats = track(env, bpm0, dur);
  const mid = beats.slice(1).map((b, i) => b - beats[i]), md = median(mid) || 60 / bpm0;
  const steady = mid.filter(d => Math.abs(d / md - 1) < .12);          // average, not the frame-sized median
  const period = steady.length ? steady.reduce((a, b) => a + b, 0) / steady.length : md;
  // the "one": beat position with the strongest low hits over the song
  const at = t => clamp(Math.round((t * SR - N / 2) / HOP), 0, frames - 1);
  const acc = beats.map(t => { const f = at(t); let m = 0; for (let k = -1; k <= 1; k++) m = Math.max(m, (env[f + k] || 0) + (lowEnv[f + k] || 0)); return m; });
  let phase = 0, best = -1;
  for (let p = 0; p < 4; p++) { let s = 0, n = 0; for (let i = p; i < acc.length; i += 4) { s += acc[i]; n++; } if (s / n > best) { best = s / n; phase = p; } }
  const energy = beats.map((t, i) => {
    const a = at(t), z = Math.max(a + 1, at(beats[i + 1] ?? t + period)); let s = 0;
    for (let k = a; k < z; k++) s += rms[k];
    return s / (z - a);
  });
  const ref = [...energy].sort((a, b) => a - b)[Math.floor(energy.length * .95)] || 1;
  return { duration: dur, bpm: 60 / period, period, beats, phase, energy: energy.map(e => clamp(e / ref, 0, 1)) };
}

function normalise(x) {
  const k = Math.round(FPS / 2), out = new Float32Array(x.length), c = new Float64Array(x.length + 1);
  for (let i = 0; i < x.length; i++) c[i + 1] = c[i] + x[i];
  let s = 0;
  for (let i = 0; i < x.length; i++) {
    const a = Math.max(0, i - k), z = Math.min(x.length, i + k);
    out[i] = Math.max(0, x[i] - (c[z] - c[a]) / (z - a)); s += out[i] * out[i];
  }
  const sd = Math.sqrt(s / x.length) || 1;
  return out.map(v => v / sd);
}

function tempo(env) {
  const lo = 60, hi = 185, n = env.length, maxLag = Math.ceil(4 * 60 * FPS / lo) + 2;
  const ac = new Float64Array(maxLag + 1);
  for (let l = 1; l <= maxLag; l++) { let s = 0; for (let i = l; i < n; i++) s += env[i] * env[i - l]; ac[l] = s / Math.max(1, n - l); }
  const val = x => { const i = Math.floor(x), f = x - i; return i + 1 <= maxLag ? ac[i] * (1 - f) + ac[i + 1] * f : 0; };
  let best = -1, bpm = 110;
  for (let b = lo; b <= hi; b += .25) {          // sum over 1, 2 and 4 beats keeps the grid steady
    const l = 60 * FPS / b, pr = Math.exp(-.5 * (Math.log2(b / 112) / .8) ** 2);
    const s = (val(l) + .7 * val(2 * l) + .7 * val(4 * l)) * pr;
    if (s > best) { best = s; bpm = b; }
  }
  return bpm;
}

function track(env, bpm, dur) {
  const P = 60 * FPS / bpm, n = env.length, score = Float64Array.from(env), back = new Int32Array(n).fill(-1);
  const lo = Math.round(P / 2), hi = Math.round(P * 2), pen = [];
  for (let o = lo; o <= hi; o++) pen.push(-120 * Math.log(o / P) ** 2);
  for (let t = lo; t < n; t++) {
    let b = -Infinity, j = -1;
    for (let o = lo; o <= hi && t - o >= 0; o++) { const c = score[t - o] + pen[o - lo]; if (c > b) { b = c; j = t - o; } }
    if (b > 0) { score[t] += b; back[t] = j; }
  }
  let t = n - 1;
  for (let i = Math.max(0, Math.floor(n - P)); i < n; i++) if (score[i] > score[t]) t = i;
  const fr = [];
  while (t >= 0) { fr.push(t); t = back[t]; }
  fr.reverse();
  const out = fr.map(f => (f * HOP + N / 2) / SR + .023), p = P / FPS;   // the flux peak leads the hit by about one hop
  while (out[0] - p > 0) out.unshift(out[0] - p);
  while (out[out.length - 1] + p < dur) out.push(out[out.length - 1] + p);
  return out.filter(b => b >= 0 && b < dur);
}

// Places in the song worth starting a reel: loud stretches and lifts, always on the one.
export function songWindows(song, seconds, count) {
  const { beats, phase, energy, duration } = song, nb = Math.max(4, Math.round(seconds / song.period / 4) * 4), c = [];
  for (let i = phase; i < beats.length; i += 4) {
    const end = beats[i + nb] ?? (i + nb === beats.length ? duration : null);
    if (end == null) break;
    const mean = (a, z) => { const s = energy.slice(Math.max(0, a), Math.max(0, z)); return s.length ? s.reduce((p, q) => p + q, 0) / s.length : 0; };
    c.push({ beat: i, beats: nb, start: beats[i], end, score: mean(i, i + nb) + .6 * Math.max(0, mean(i, i + 4) - mean(i - 8, i)) });
  }
  if (!c.length) return Array.from({ length: count }, () => ({ beat: 0, beats: Math.max(1, beats.length - 1), start: beats[0] ?? 0, end: beats.at(-1) ?? duration, score: 0 }));
  const out = [], used = new Map();
  while (out.length < count) {
    let b = null, bs = -Infinity;
    for (const w of c) {
      let s = w.score - 3 * (used.get(w.beat) || 0);
      for (const o of out) s -= .5 * Math.max(0, 1 - Math.abs(o.beat - w.beat) / nb);
      if (s > bs) { bs = s; b = w; }
    }
    used.set(b.beat, (used.get(b.beat) || 0) + 1); out.push(b);
  }
  return out;
}

// clips: [{id, duration, samples:[{t, sharp, lum, motion, sig, focus}]}]  -> moments with a 0..1 quality score
export function scoreMoments(clips) {
  const all = clips.flatMap(c => c.samples.map(s => s.sharp)).sort((a, b) => a - b);
  const rank = v => { let a = 0, z = all.length; while (a < z) { const m = (a + z) >> 1; all[m] < v ? a = m + 1 : z = m; } return all.length ? a / all.length : 0; };
  return clips.flatMap((c, ci) => {
    const local = [...c.samples].map(s => s.sharp).sort((a, b) => a - b), top = local[Math.floor(local.length * .9)] || 1;
    const run = [];
    c.samples.forEach((s, i) => {
      const light = 1 - clamp(Math.abs(s.lum - .48) - .16, 0, .34) / .34;
      const sharp = .55 * rank(s.sharp) + .45 * clamp(s.sharp / top, 0, 1);      // good overall, and the crisp part of its own clip
      const move = s.motion > .3 ? 0 : s.motion < .012 ? .35 : 1 - Math.abs(s.motion - .08) * 2.5;
      run.push({ clip: c.id, ci, run, i, t: s.t, dur: c.duration, still: !!c.still, motion: s.motion, sig: s.sig, focus: s.focus, q: clamp(.45 * sharp + .3 * light + .25 * move, 0, 1) * (s.lum < .06 ? .3 : 1) * (.4 + .6 * (s.here ?? 1)) });
    });
    return run;
  });
}

// A shot is only as good as its whole length: people walk out of frame, cameras swing away.
function span(m, len) {
  let n = 0, q = 0, low = 1, x = 0, y = 0;
  for (let k = m.i; k < m.run.length && (k === m.i || m.run[k].t < m.t + len); k++) { const r = m.run[k]; n++; q += r.q; low = Math.min(low, r.q); x += r.focus.x; y += r.focus.y; }
  return { q: .5 * q / n + .5 * low, focus: { x: x / n, y: y / n } };
}

// Compare every sampled frame with the clip's own empty background. On a steady camera this finds the
// people and where they stand; on a moving camera everything differs and the result is ignored.
export function findSubjects(samples, w, h) {
  const n = samples.length, N2 = w * h, med = new Float32Array(N2), col = new Float32Array(n);
  if (n < 6) { samples.forEach(s => { s.here = 1; delete s.g; }); return; }
  for (let i = 0; i < N2; i++) { for (let k = 0; k < n; k++) col[k] = samples[k].g[i]; col.sort(); med[i] = col[n >> 1]; }
  const res = samples.map(s => { let c = 0, x = 0, y = 0; const d = []; for (let i = 0; i < N2; i += 5) d.push(s.g[i] - med[i]); const ex = median(d);   // the camera's exposure drifting is not a person
    for (let i = 0; i < N2; i++) if (Math.abs(s.g[i] - med[i] - ex) > .09) { c++; x += i % w; y += i / w | 0; } return { c: c / N2, x: c ? x / c / w : .5, y: c ? y / c / h : .5 }; });
  const sorted = res.map(r => r.c).sort((a, b) => a - b), top = sorted[Math.floor(n * .8)], steady = sorted[n >> 1] < .3 && top > .015;
  samples.forEach((s, k) => { s.here = steady ? clamp(res[k].c / top, 0, 1) : 1; if (steady && res[k].c > .01) s.focus = { x: .25 * s.focus.x + .75 * res[k].x, y: .25 * s.focus.y + .75 * res[k].y }; delete s.g; });
}

export function rng(seed) { let a = seed >>> 0; return () => { a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }

const PACE = { calm: [8, 4, 4], medium: [4, 4, 2], fast: [4, 2, 1] };   // beats per shot when the song is quiet / middling / loud

export function cutPoints(song, w, pace = 'medium') {
  const [q, m, l] = PACE[pace], cuts = [];
  let k = 0;
  while (k < w.beats) {
    const e = song.energy.slice(w.beat + k, w.beat + k + 4), v = e.reduce((a, b) => a + b, 0) / (e.length || 1);
    let n = v > .78 ? l : v > .45 ? m : q;
    const bar = 4 - k % 4;
    if (n < 4) n = Math.min(n, bar);                     // short shots never straddle a bar line
    if (w.beats - k <= 4) n = w.beats - k;               // let the last shot breathe
    n = Math.min(n, w.beats - k);
    cuts.push({ beat: w.beat + k, n }); k += n;
  }
  return cuts.map((c, i) => {
    const start = song.beats[c.beat], nx = cuts[i + 1], end = nx ? song.beats[nx.beat] : w.end;
    const e = song.energy.slice(c.beat, c.beat + c.n);
    return { start: start - w.start, end: end - w.start, energy: e.reduce((a, b) => a + b, 0) / (e.length || 1) };
  });
}

const dist = (a, b) => { if (!a || !b) return 1; let s = 0; for (let i = 0; i < a.length; i++) s += Math.abs(a[i] - b[i]); return s / a.length; };

export const focusFor = (m, shot) => span(m, shot.end - shot.start).focus;

export function pickMoment(moments, shot, ctx) {
  const { usage, prev, random, order, pos, clipCount, taken, openers, first } = ctx, len = shot.end - shot.start;
  let best = null, bs = -Infinity;
  for (const m of moments) {
    const q = span(m, len).q; let s = 1.3 * q;
    if (!m.still && m.t + len > m.dur) s -= m.dur < len ? .8 : 5;         // would run off the end of the clip
    for (const u of usage) if (u.clip === m.clip) { const d = m.still ? 0 : Math.abs(u.t - m.t); if (d < 4) s -= .35 * (1 - d / 4); }
    for (const u of taken) if (u.clip === m.clip) s -= (m.still || Math.abs(u.t - m.t) < len + 1) ? 3 : .22;
    if (prev) { if (prev.clip === m.clip && clipCount > 1) s -= 1.2; s -= .5 * Math.max(0, .12 - dist(prev.sig, m.sig)) / .12; }
    if (first && openers.has(m.clip)) s -= .8;
    if (first) s += .5 * q;
    s += .18 * (shot.energy - .5) * Math.min(1, m.motion / .1);           // busier pictures on louder music
    if (order === 'story' && clipCount > 2) s -= 1.6 * Math.max(0, Math.abs(m.ci / (clipCount - 1) - pos) - .12);
    s += .16 * random();
    if (s > bs) { bs = s; best = m; }
  }
  return best;
}

// One event's clips + one song -> `count` different reels
export function planReels({ song, moments, clipCount, count = 10, seconds = 15, pace = 'medium', order = 'story', seed = 1 }) {
  const usage = [], openers = new Set(), wins = songWindows(song, seconds, count);
  return wins.map((w, r) => {
    const reel = { id: r, window: w, seed: seed * 1000 + r, pace, order, shots: [] };
    reel.shots = fillShots({ song, moments, clipCount, reel, usage, openers });
    usage.push(...reel.shots.map(s => ({ clip: s.clip, t: s.t })));
    openers.add(reel.shots[0]?.clip); if (openers.size >= clipCount) openers.clear();
    return reel;
  });
}

export function fillShots({ song, moments, clipCount, reel, usage = [], openers = new Set() }) {
  const random = rng(reel.seed), cuts = cutPoints(song, reel.window, reel.pace), taken = [];
  let prev = null;
  return cuts.map((c, i) => {
    const m = pickMoment(moments, c, { usage, prev, random, order: reel.order, pos: cuts.length > 1 ? i / (cuts.length - 1) : .5, clipCount, taken, openers, first: i === 0 });
    prev = m; taken.push(m);
    return { ...c, clip: m.clip, t: m.t, focus: span(m, c.end - c.start).focus, still: m.still };
  });
}
