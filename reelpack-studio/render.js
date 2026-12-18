// Reads clips, measures them, and renders reels to MP4. Everything happens on this device.
import * as MB from 'mediabunny';
import { SR, analyzeSong, findSubjects } from './engine.js';

export const LOOKS = {
  natural: { name: 'Natural', sat: 1.04, con: 1.03, warm: 0, lift: 0, vig: .12, grain: 0, mono: 0 },
  warm:    { name: 'Warm film', sat: .96, con: .98, warm: .07, lift: .035, vig: .3, grain: .045, mono: 0 },
  bright:  { name: 'Clean bright', sat: 1.1, con: 1.02, warm: .015, lift: .02, vig: 0, grain: 0, mono: 0, gain: 1.08 },
  moody:   { name: 'Moody', sat: .78, con: 1.14, warm: -.025, lift: .015, vig: .55, grain: .04, mono: 0, gain: .95 },
  mono:    { name: 'Black and white', sat: 1, con: 1.14, warm: .012, lift: .02, vig: .35, grain: .06, mono: 1 },
};
export const FORMATS = { '9:16': [1080, 1920], '4:5': [1080, 1350], '1:1': [1080, 1080], '16:9': [1920, 1080] };

const canvas = (w, h) => { if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h); const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
const tick = () => new Promise(r => setTimeout(r));
const stop = s => { if (s?.aborted) throw new DOMException('Stopped', 'AbortError'); };

const VS = `attribute vec2 p; varying vec2 v; void main(){ v=p*.5+.5; v.y=1.-v.y; gl_Position=vec4(p,0.,1.); }`;
const FS = `precision highp float; varying vec2 v; uniform sampler2D s,o; uniform vec4 crop; uniform float zoom,sat,con,warm,lift,vig,grain,mono,gain,seed,over,fade; uniform vec2 px;
float n(vec2 q){ return fract(sin(dot(q,vec2(12.9898,78.233))+seed)*43758.5453); }
void main(){ vec2 u=(v-.5)/zoom+.5; vec3 c=texture2D(s,crop.xy+u*crop.zw).rgb*gain;
 c.r+=warm*(.35+c.r*.65); c.g+=warm*.25*c.g; c.b-=warm*(.35+c.b*.65);
 float l=dot(c,vec3(.2126,.7152,.0722)); c=mix(vec3(l),c,mix(sat,0.,mono)); c=mix(c,vec3(l)*vec3(1.02,1.,.96),mono);
 c=(c-.5)*con+.5; c=c*(1.-lift)+lift;
 vec2 d=(v-.5)*vec2(min(1.,px.x/px.y)*1.25,min(1.,px.y/px.x)*1.25); c*=1.-vig*smoothstep(.22,.95,length(d)*1.25);
 c+=(n(floor(v*px/2.))-.5)*grain; c*=fade;
 vec4 t=texture2D(o,v); c=mix(c,t.rgb/max(t.a,.001),t.a*over); gl_FragColor=vec4(clamp(c,0.,1.),1.); }`;

class Stage {
  constructor(w, h) {
    this.w = w; this.h = h; this.el = canvas(w, h);
    const gl = this.gl = this.el.getContext('webgl', { preserveDrawingBuffer: true, antialias: false, alpha: false });
    if (!gl) throw new Error('This browser has graphics acceleration turned off, so reels cannot be drawn.');
    const sh = (t, src) => { const s = gl.createShader(t); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s; };
    const p = this.p = gl.createProgram(); gl.attachShader(p, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, FS)); gl.linkProgram(p); gl.useProgram(p);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const a = gl.getAttribLocation(p, 'p'); gl.enableVertexAttribArray(a); gl.vertexAttribPointer(a, 2, gl.FLOAT, false, 0, 0);
    this.tex = [0, 1].map(i => { const t = gl.createTexture(); gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, t); for (const [k, q] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, q); return t; });
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
    gl.uniform1i(this.u('s'), 0); gl.uniform1i(this.u('o'), 1); gl.uniform2f(this.u('px'), w, h); gl.viewport(0, 0, w, h);
  }
  u(n) { return (this.loc ||= {})[n] ??= this.gl.getUniformLocation(this.p, n); }
  look(k) { for (const f of ['sat', 'con', 'warm', 'lift', 'vig', 'grain', 'mono', 'gain']) this.gl.uniform1f(this.u(f), k[f] ?? 1); }
  overlay(src) { const gl = this.gl; gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.tex[1]); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false); }
  draw(src, { crop = [0, 0, 1, 1], zoom = 1, over = 0, fade = 1, seed = 0 } = {}) {
    const gl = this.gl;
    if (src) { gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.tex[0]); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src); }
    gl.uniform4f(this.u('crop'), ...crop); gl.uniform1f(this.u('zoom'), zoom); gl.uniform1f(this.u('over'), over); gl.uniform1f(this.u('fade'), fade); gl.uniform1f(this.u('seed'), seed);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
  free() { this.gl.getExtension('WEBGL_lose_context')?.loseContext(); }
}

const cropFor = (sw, sh, w, h, f = { x: .5, y: .5 }) => {          // largest w:h window in the source, centred on the focus
  const a = w / h, s = sw / sh, cw = s > a ? a / s : 1, ch = s > a ? 1 : s / a, c = (v, z) => Math.max(0, Math.min(1 - z, v - z / 2));
  return [c(f.x, cw), c(f.y, ch), cw, ch];
};

// ---------------------------------------------------------------- clips
let nextId = 1;
export async function openClip(file) {
  const clip = { id: nextId++, name: file.name || 'clip', time: file.lastModified || 0, samples: [] };
  if (file.type.startsWith('image/') || /\.(jpe?g|png|webp)$/i.test(clip.name)) {
    clip.kind = 'photo'; clip.still = true; clip.duration = 1e4;
    try { clip.bitmap = await createImageBitmap(file); } catch { throw new Error('This photo format cannot be opened here. Save it as JPG first.'); }
    clip.w = clip.bitmap.width; clip.h = clip.bitmap.height; return clip;
  }
  clip.kind = 'video';
  const input = new MB.Input({ formats: MB.ALL_FORMATS, source: new MB.BlobSource(file) });
  try { clip.track = await input.getPrimaryVideoTrack(); } catch { throw new Error('This file could not be read as a video.'); }
  if (!clip.track) throw new Error('There is no picture in this file.');
  if (!await clip.track.canDecode()) throw new Error(`This browser cannot play ${(await clip.track.getCodec() || 'this').toUpperCase()} video. Open the page in Chrome or Edge on a computer, or record in H.264.`);
  clip.input = input; clip.w = await clip.track.getDisplayWidth(); clip.h = await clip.track.getDisplayHeight();
  clip.first = await clip.track.getFirstTimestamp(); clip.duration = await clip.track.computeDuration() - clip.first;
  return clip;
}
export const sceneClip = ([name, draw], i) => ({ id: nextId++, kind: 'scene', name, draw, time: i, w: 1080, h: 1920, duration: 12, samples: [] });

const A = 64;
function measure(ctx, w, h, prev) {
  const d = ctx.getImageData(0, 0, w, h).data, g = new Float32Array(w * h), sig = new Float32Array(27);
  let lum = 0;
  for (let i = 0, j = 0; i < g.length; i++, j += 4) {
    g[i] = (.2126 * d[j] + .7152 * d[j + 1] + .0722 * d[j + 2]) / 255; lum += g[i];
    const c = (Math.min(2, (i / w | 0) * 3 / h | 0) * 3 + Math.min(2, (i % w) * 3 / w | 0)) * 3;
    sig[c] += d[j]; sig[c + 1] += d[j + 1]; sig[c + 2] += d[j + 2];
  }
  const per = g.length / 9 * 255; for (let i = 0; i < 27; i++) sig[i] /= per;
  let m = 0, v = 0, sx = 0, sy = 0, sw = 0, mot = 0;
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x, l = 4 * g[i] - g[i - 1] - g[i + 1] - g[i - w] - g[i + w]; m += l; v += l * l;
    const df = prev ? Math.abs(g[i] - prev[i]) : 0; mot += df;
    const r = d[i * 4], gr = d[i * 4 + 1], b = d[i * 4 + 2], skin = r > 95 && r > gr * 1.12 && gr > b * 1.02 && r - b > 25 && r - b < 130 ? .1 : 0;
    const e = (Math.abs(g[i] - g[i + 1]) + Math.abs(g[i] - g[i + w])) * .6 + df * 1.2 + skin, cx = (x / w - .5) * 1.6, cy = (y / h - .5) * 1.6, k = e * Math.exp(-(cx * cx + cy * cy));
    sx += k * x / w; sy += k * y / h; sw += k;
  }
  const n = (w - 2) * (h - 2);
  return { g, s: { sharp: v / n - (m / n) ** 2, lum: lum / g.length, motion: prev ? mot / n : 0, sig, focus: sw ? { x: sx / sw, y: sy / sw } : { x: .5, y: .5 } } };
}

export async function analyzeClip(clip, signal, onStep = () => {}) {
  const w = clip.w >= clip.h ? A : Math.max(24, Math.round(A * clip.w / clip.h)), h = clip.w >= clip.h ? Math.max(24, Math.round(A * clip.h / clip.w)) : A;
  const c = canvas(w, h), x = c.getContext('2d', { willReadFrequently: true });
  const thumb = async src => { const t = document.createElement('canvas'), k = cropFor(clip.w, clip.h, 3, 4, clip.samples[0]?.focus); t.width = 120; t.height = 160; t.getContext('2d').drawImage(src, k[0] * src.width, k[1] * src.height, k[2] * src.width, k[3] * src.height, 0, 0, 120, 160); return t.toDataURL('image/jpeg', .7); };
  if (clip.still) { x.drawImage(clip.bitmap, 0, 0, w, h); const m = measure(x, w, h, null).s; m.motion = .03; clip.samples = [{ t: 0, ...m }]; clip.thumb = await thumb(clip.bitmap); return; }
  const n = Math.max(4, Math.min(90, Math.round(clip.duration / .5))), step = clip.duration / n, ts = Array.from({ length: n }, (_, i) => i * step);
  const add = (t, a, b) => { x.drawImage(a, 0, 0, w, h); const p = measure(x, w, h, null); let s = p.s; if (b) { x.drawImage(b, 0, 0, w, h); const q = measure(x, w, h, p.g); s = { ...p.s, motion: q.s.motion, focus: q.s.focus }; } s.g = p.g; clip.samples.push({ t, ...s }); };
  if (clip.kind === 'scene') {
    const b = canvas(135, 240), y = b.getContext('2d');
    for (const t of ts.filter((_, i) => i % 2 === 0)) { clip.draw(y, 135, 240, t); x.drawImage(b, 0, 0, w, h); const p = measure(x, w, h, null); clip.draw(y, 135, 240, t + .2); x.drawImage(b, 0, 0, w, h); const q = measure(x, w, h, p.g); clip.samples.push({ t, ...p.s, motion: q.s.motion, focus: { x: .5, y: .5 } }); }
    const big = canvas(180, 320); clip.draw(big.getContext('2d'), 180, 320, 2); clip.thumb = await thumb(big); return;
  }
  // two frames 0.2 s apart at every step: one to judge the picture, the pair to judge the movement
  const sink = new MB.CanvasSink(clip.track, { width: clip.w >= clip.h ? 256 : Math.round(256 * clip.w / clip.h), poolSize: 3 });
  const pairs = ts.flatMap(t => [t, Math.min(t + .2, clip.duration - .01)]).map(t => t + clip.first);
  let i = 0, hold = canvas(w, h), hx = hold.getContext('2d'), ok = false, tw = null;
  for await (const f of sink.canvasesAtTimestamps(pairs)) {
    stop(signal);
    if (f) { if (i % 2 === 0) { hx.drawImage(f.canvas, 0, 0, w, h); ok = true; if (!tw || i === (n >> 1) * 2) tw = await thumb(f.canvas); } else if (ok) { add(ts[i >> 1], hold, f.canvas); ok = false; } }
    if (++i % 10 === 0) { onStep(i / pairs.length); await tick(); }
  }
  if (!clip.samples.length) throw new Error('No frames could be read from this clip.');
  findSubjects(clip.samples, w, h); clip.thumb = tw;
}

// ---------------------------------------------------------------- song
export async function openSong(buf, name, onStep) {
  let a; const ctx = new OfflineAudioContext(2, 1, 48000);
  try { a = await ctx.decodeAudioData(buf); } catch { throw new Error('This song could not be opened. Try an MP3, WAV or M4A.'); }
  return finishSong(a, name, onStep);
}
export async function sampleToSong({ left, right, rate }, name, onStep) {
  const a = new AudioBuffer({ length: left.length, numberOfChannels: 2, sampleRate: rate }); a.copyToChannel(left, 0); a.copyToChannel(right, 1);
  return finishSong(a, name, onStep);
}
async function finishSong(audio, name, onStep) {
  const o = new OfflineAudioContext(1, Math.ceil(audio.duration * SR), SR), s = o.createBufferSource(); s.buffer = audio; s.connect(o.destination); s.start();
  const mono = (await o.startRendering()).getChannelData(0), info = await analyzeSong(mono, onStep);
  if (info.beats.length < 8) throw new Error('This song is too short. Use at least 10 seconds of music.');
  const n = 160, peaks = Array.from({ length: n }, (_, i) => { let m = 0; for (let k = Math.floor(i / n * mono.length); k < (i + 1) / n * mono.length; k += 7) m = Math.max(m, Math.abs(mono[k])); return m; });
  return { ...info, audio, name, peaks };
}

// ---------------------------------------------------------------- text
function words(ctx, text, max) { const out = []; let l = ''; for (const w of text.split(/\s+/)) { const t = l ? l + ' ' + w : w; if (ctx.measureText(t).width > max && l) { out.push(l); l = w; } else l = t; } if (l) out.push(l); return out; }
function card(w, h, { title = '', sub = '', font }) {
  const c = canvas(w, h), x = c.getContext('2d'), u = Math.min(w, h); if (!title && !sub) return null;
  x.textAlign = 'center'; x.textBaseline = 'alphabetic'; x.fillStyle = '#fff'; x.shadowColor = 'rgba(0,0,0,.55)'; x.shadowBlur = u * .03;
  let size = u * .125; const set = () => x.font = `${font.weight} ${size}px ${font.family}`;
  set(); let l = words(x, title, w * .84);
  while (title && (l.length > 3 || l.some(t => x.measureText(t).width > w * .86)) && size > u * .05) { size *= .92; set(); l = words(x, title, w * .84); }
  const lh = size * 1.04, total = l.length * lh + (sub ? u * .075 : 0); let y = h * (h > w ? .7 : .66) - total / 2 + size * .8;
  for (const t of l) { x.fillText(t, w / 2, y); y += lh; }
  if (sub) { let s = u * .042; x.font = `600 ${s}px ${font.sub}`; while (x.measureText(sub).width > w * .86 && s > u * .02) { s *= .94; x.font = `600 ${s}px ${font.sub}`; } x.fillText(sub, w / 2, y - lh + u * .075 + (l.length ? 0 : lh)); }
  return c;
}

// ---------------------------------------------------------------- render
let aac;
async function audioCodec() {
  return aac ??= (async () => {
    if (await MB.canEncodeAudio('aac', { numberOfChannels: 2, sampleRate: 48000 }).catch(() => false)) return 'aac';
    try { (await import('@mediabunny/aac-encoder')).registerAacEncoder(); if (await MB.canEncodeAudio('aac', { numberOfChannels: 2, sampleRate: 48000 })) return 'aac'; } catch {}
    return await MB.canEncodeAudio('opus').catch(() => false) ? 'opus' : null;
  })();
}
export async function canMakeVideo() { return typeof VideoEncoder !== 'undefined' && !!await MB.getFirstEncodableVideoCodec(['avc'], { width: 720, height: 1280 }).catch(() => null); }

async function cutAudio(song, start, len) {
  const o = new OfflineAudioContext(2, Math.round(len * 48000), 48000), s = o.createBufferSource(), g = o.createGain(); s.buffer = song.audio; s.connect(g); g.connect(o.destination);
  g.gain.setValueAtTime(0, 0); g.gain.linearRampToValueAtTime(1, .03); g.gain.setValueAtTime(1, Math.max(.04, len - .7)); g.gain.linearRampToValueAtTime(0, len);
  s.start(0, start, len + .1); return o.startRendering();
}

const ease = t => 1 - Math.pow(1 - Math.max(0, Math.min(1, t)), 3);

export async function renderReel(reel, { clips, song, format = '9:16', scale = 1, fps = 30, look = 'natural', text = {}, font, punch = true, signal, onStep = () => {} }) {
  const even = v => Math.round(v / 2) * 2, [W, H] = FORMATS[format].map(v => even(v * scale)), len = reel.window.end - reel.window.start, frames = Math.round(len * fps);
  const stage = new Stage(W, H), byId = new Map(clips.map(c => [c.id, c])), target = new MB.BufferTarget();
  const out = new MB.Output({ format: new MB.Mp4OutputFormat({ fastStart: 'in-memory' }), target });
  const v = new MB.CanvasSource(stage.el, { codec: 'avc', bitrate: Math.round(W * H * fps * (scale < 1 ? .13 : .19)), keyFrameInterval: 1 });
  out.addVideoTrack(v, { frameRate: fps });
  const ac = await audioCodec(), a = ac && new MB.AudioBufferSource({ codec: ac, bitrate: 192000 }); if (a) out.addAudioTrack(a);
  try {
    await out.start(); stage.look(LOOKS[look]);
    if (a) { await a.add(await cutAudio(song, reel.window.start, len)); a.close(); }
    const tc = card(W, H, { ...text, font }); if (tc) stage.overlay(tc);
    const hold = Math.min(len * .45, Math.max(2.4, song.period * 4));
    let n = 0;
    for (const shot of reel.shots) {
      const clip = byId.get(shot.clip); if (!clip) continue;
      const z = shot === reel.shots.at(-1) ? frames : Math.min(frames, Math.round(shot.end * fps)), cnt = z - n; if (cnt <= 0) continue;
      const t0 = n, focus = shot.focus, crop = cropFor(clip.w, clip.h, W, H, focus);
      const put = async (src, k, c) => {
        const t = n / fps, q = (n - t0) / fps;
        const zoom = (clip.still ? 1.02 + .1 * k : 1.005 + .02 * k) * (punch ? 1 + .05 * Math.exp(-q * 9) : 1);
        stage.draw(src, { crop: c, zoom, seed: n % 97, over: tc ? ease((t - .15) / .5) * (1 - ease((t - hold) / .5)) : 0, fade: Math.min(1, (len - t) / .35) });
        await v.add(n / fps, 1 / fps); n++;
        if (n % 8 === 0) { stop(signal); onStep(n / frames); await tick(); }
      };
      if (clip.still) for (let i = 0; i < cnt; i++) await put(i ? null : clip.bitmap, i / cnt, crop);
      else if (clip.kind === 'scene') { const b = canvas(W, H), x = b.getContext('2d'); for (let i = 0; i < cnt; i++) { clip.draw(x, W, H, shot.t + i / fps); await put(b, i / cnt, [0, 0, 1, 1]); } }
      else {
        const px = { left: Math.round(crop[0] * clip.w), top: Math.round(crop[1] * clip.h), width: Math.round(crop[2] * clip.w), height: Math.round(crop[3] * clip.h) }, k = Math.min(1, px.width / W);
        const sink = new MB.CanvasSink(clip.track, { crop: px, width: even(W * k), height: even(H * k), fit: 'fill', poolSize: 3 });
        const start = Math.max(0, Math.min(shot.t, clip.duration - cnt / fps)), ts = Array.from({ length: cnt }, (_, i) => clip.first + Math.min(start + i / fps, Math.max(0, clip.duration - .001)));
        let i = 0, any = false;
        for await (const f of sink.canvasesAtTimestamps(ts)) { if (f) any = true; await put(f?.canvas ?? null, i++ / cnt, [0, 0, 1, 1]); }
        if (!any) throw new Error(`No frames could be read from ${clip.name}.`);
      }
    }
    v.close(); await out.finalize(); onStep(1);
    return { blob: new Blob([target.buffer], { type: 'video/mp4' }), codec: ac, width: W, height: H, frames: n };
  } catch (e) { await out.cancel().catch(() => {}); throw e; } finally { stage.free(); }
}

export async function frameOf(clip, t, w, h, focus) {                    // a still for the shot strip
  const c = document.createElement('canvas'); c.width = w; c.height = h; const x = c.getContext('2d'), k = cropFor(clip.w, clip.h, w, h, focus);
  if (clip.kind === 'scene') clip.draw(x, w, h, t);
  else if (clip.still) x.drawImage(clip.bitmap, k[0] * clip.w, k[1] * clip.h, k[2] * clip.w, k[3] * clip.h, 0, 0, w, h);
  else { const s = new MB.CanvasSink(clip.track, { crop: { left: Math.round(k[0] * clip.w), top: Math.round(k[1] * clip.h), width: Math.round(k[2] * clip.w), height: Math.round(k[3] * clip.h) }, width: w, height: h, fit: 'fill' }), f = await s.getCanvas(clip.first + t); if (f) x.drawImage(f.canvas, 0, 0); }
  return c.toDataURL('image/jpeg', .72);
}
