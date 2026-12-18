const $ = id => document.getElementById(id);
const say = (t, p) => { $('sayText').textContent = t; $('sayBar').style.width = p == null ? '0' : Math.round(p * 100) + '%'; };
const esc = s => String(s).replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');

let E, R, S;                                            // engine, render, sample scenes
const st = { clips: [], song: null, reels: [], sample: true, run: null, busy: false, moments: [] };
const FONT = {
  elegant: { family: '"Gloock","Tiro Devanagari Hindi",Georgia,serif', weight: 400, sub: '"Rethink Sans","Tiro Devanagari Hindi",sans-serif' },
  bold: { family: '"Rethink Sans","Tiro Devanagari Hindi",sans-serif', weight: 800, sub: '"Rethink Sans","Tiro Devanagari Hindi",sans-serif' },
};
const KEEP = ['count', 'seconds', 'format', 'pace', 'look', 'order', 'letters', 'sub'];
const opt = () => ({ count: +$('count').value, seconds: +$('seconds').value, pace: $('pace').value, order: $('order').value });

const save = async (blob, name) => {
  let d = null; try { d = await window.claude?.use?.('downloads'); } catch {}
  if (d) return d.save({ filename: name, data: blob });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
};
const slug = s => (s || 'reel').normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').slice(0, 40) || 'reel';
const bad = (name, why) => { const p = document.createElement('p'); p.textContent = `${name}: ${why}`; $('bad').append(p); };

function paintInputs() {
  const n = st.clips.length;
  $('clipTitle').textContent = st.sample ? 'Add footage' : 'Add more footage';
  $('clipNote').textContent = st.sample ? 'Showing 12 illustrated sample clips. Yours replace them and stay on this device.' : `${n} ${n === 1 ? 'clip' : 'clips'} ready. Nothing is uploaded.`;
  $('clips').innerHTML = st.clips.map(c => `<figure>${c.thumb ? `<img alt="${esc(c.name)}" src="${c.thumb}">` : '<i></i>'}${st.sample ? '' : `<button data-x="${c.id}" aria-label="Remove ${esc(c.name)}">×</button>`}</figure>`).join('');
  if (st.song) {
    $('songTitle').textContent = st.song.name; $('songNote').textContent = `${Math.round(st.song.bpm)} beats a minute, ${Math.round(st.song.duration)} seconds. Tap to change.`;
    const w = $('wave').clientWidth || 320, P = st.song.peaks, bw = w / P.length;
    $('wave').setAttribute('viewBox', `0 0 ${w} 54`);
    $('wave').innerHTML = P.map((v, i) => `<rect x="${(i * bw).toFixed(1)}" y="${(22 - v * 21).toFixed(1)}" width="${Math.max(1, bw - 1).toFixed(1)}" height="${(v * 42 + 1).toFixed(1)}" fill="var(--pink)"/>`).join('')
      + st.reels.map((r, i) => `<rect x="${(r.window.start / st.song.duration * w).toFixed(1)}" y="${46 + i % 3 * 3}" width="${((r.window.end - r.window.start) / st.song.duration * w).toFixed(1)}" height="2" fill="var(--gold)"/>`).join('');
  }
}

function paintReels() {
  const ar = $('format').value.replace(':', '/');
  $('grid').innerHTML = st.reels.map((r, i) => `<article class="reel" data-i="${i}">
    <div class="shot" style="aspect-ratio:${ar}">${r.url ? `<video src="${r.url}#t=0.6" playsinline preload="auto" loop></video><button class="play" data-a="play" aria-label="Play reel ${i + 1}"><svg width="18" height="18" viewBox="0 0 18 18"><path d="M4 2l12 7-12 7z" fill="currentColor"/></svg></button>` : ''}</div>
    <div class="cuts" aria-label="${r.shots.length} shots">${r.shots.map(s => `<i style="flex:${(s.end - s.start).toFixed(2)}"></i>`).join('')}</div>
    <div class="row"><button class="line" data-a="edit" ${r.url ? '' : 'disabled'}>Edit</button><button class="go" data-a="save" ${r.url ? '' : 'disabled'}>Save</button></div></article>`).join('');
  $('all').disabled = !st.reels.length || st.reels.some(r => !r.url);
}

const textOf = r => ({ title: r.title ?? $('title').value.trim(), sub: $('sub').value.trim() });
const settings = r => ({ clips: st.clips, song: st.song, format: r.format, look: r.look, text: textOf(r), font: FONT[$('letters').value] });
async function fonts() { const f = FONT[$('letters').value]; await Promise.all([document.fonts.load(`${f.weight} 60px ${f.family}`, 'Aआ'), document.fonts.load(`600 30px ${f.sub}`, 'Aआ')]).catch(() => {}); }

async function draft(r, signal, onStep) {
  const out = await R.renderReel(r, { ...settings(r), scale: 1 / 3, fps: 24, signal, onStep });
  if (r.url) URL.revokeObjectURL(r.url); r.url = URL.createObjectURL(out.blob); r.hd = null;
}

// Only one job runs at a time; starting another stops the one before it.
async function job(fn) {
  st.run?.abort(); while (st.busy) await new Promise(r => setTimeout(r, 30));
  const c = st.run = new AbortController(); st.busy = true; document.body.ariaBusy = 'true';
  try { await fn(c.signal); return true; } catch (e) { if (e.name !== 'AbortError') { console.error(e); say(e.message || 'Something went wrong. Try again.'); } return false; }
  finally { st.busy = false; document.body.ariaBusy = 'false'; }
}

async function measure(signal) {
  const todo = st.clips.filter(c => !c.samples.length);
  for (const [i, c] of todo.entries()) {
    say(`Looking for the best moments: clip ${i + 1} of ${todo.length}`, i / todo.length);
    try { await R.analyzeClip(c, signal, p => say(`Looking for the best moments: clip ${i + 1} of ${todo.length}`, (i + p) / todo.length)); }
    catch (e) { c.samples = []; if (e.name === 'AbortError') throw e; bad(c.name, e.message); st.clips = st.clips.filter(x => x !== c); }
    paintInputs();
  }
}

async function make(signal, count) {
  if (!st.clips.length) throw new Error('Add some footage first.');
  if (!st.song) throw new Error('Add a song first.');
  await measure(signal); if (!st.clips.length) throw new Error('None of these clips could be opened. See the notes beside the song.');
  await fonts();
  st.reels.forEach(r => r.url && URL.revokeObjectURL(r.url));
  st.clips.sort((a, b) => a.time - b.time || a.name.localeCompare(b.name, undefined, { numeric: true }));
  st.moments = E.scoreMoments(st.clips); st.seed = (st.seed || 0) + 1;
  const o = opt(); if (count) o.count = count;
  st.reels = E.planReels({ ...o, song: st.song, moments: st.moments, clipCount: st.clips.length, seed: st.seed });
  for (const r of st.reels) { r.look = $('look').value; r.format = $('format').value; }
  $('head').textContent = st.sample ? 'One event, a pack of reels' : `${st.reels.length} reels from ${st.clips.length} ${st.clips.length === 1 ? 'clip' : 'clips'}`;
  paintReels(); paintInputs();
  for (const [i, r] of st.reels.entries()) { await draft(r, signal, p => say(`Cutting reel ${i + 1} of ${st.reels.length}`, (i + p) / st.reels.length)); paintReels(); }
  say(st.sample ? 'Sample reels, cut from illustrated clips. Add your own footage and song to make yours.' : 'Done. Play each one, swap any shot, then save.', 1);
}

async function hd(r, i, signal, label = 'Saving reel') {
  if (!r.hd) r.hd = (await R.renderReel(r, { ...settings(r), scale: 1, fps: 30, signal, onStep: p => say(`${label} ${i + 1} in full HD`, p) })).blob;
  try { await save(r.hd, `${slug(textOf(r).title || (st.sample ? 'sample' : 'reel'))}-${String(i + 1).padStart(2, '0')}.mp4`); say(`Reel ${i + 1} is ready in your downloads.`, 1); }
  catch (e) {
    const no = ['host_unavailable', 'unavailable', 'too_large'].includes(e?.code);
    say(no ? `Reel ${i + 1} is ready, but this app cannot save video files. Open the page in a browser on a computer to save it.` : `Reel ${i + 1} is ready but was not saved. Press Save to try again.`, 1); return false;
  }
  return true;
}

// ---------------------------------------------------------------- adding files
async function addClips(files) {
  if (!files.length) return; $('bad').textContent = '';
  if (!R) return;
  await job(async signal => {
    if (st.sample) { st.clips = []; st.sample = false; }
    for (const [i, f] of [...files].entries()) { say(`Opening ${f.name}`, i / files.length); try { st.clips.push(await R.openClip(f)); } catch (e) { bad(f.name, e.message); } if (signal.aborted) throw new DOMException('', 'AbortError'); }
    paintInputs(); await measure(signal);
    say(st.clips.length ? 'Footage is ready. Press Make reels.' : 'None of these files could be opened.', st.clips.length ? 1 : null);
  });
}
async function addSong(f) {
  if (!f || !R) return; $('bad').textContent = '';
  await job(async () => { say('Finding the beat…'); st.song = await R.openSong(await f.arrayBuffer(), f.name.replace(/\.[^.]+$/, ''), p => say('Finding the beat…', p)); st.reels.forEach(r => r.url && URL.revokeObjectURL(r.url)); st.reels = []; paintReels(); paintInputs(); say('Song is ready. Press Make reels.', 1); });
}
$('clipsIn').onchange = e => { addClips([...e.target.files]); e.target.value = ''; };
$('songIn').onchange = e => { addSong(e.target.files[0]); e.target.value = ''; };
for (const [id, fn] of [['dropClips', f => addClips(f)], ['dropSong', f => addSong(f[0])]]) {
  const d = $(id); d.ondragover = e => { e.preventDefault(); d.classList.add('over'); }; d.ondragleave = () => d.classList.remove('over');
  d.ondrop = e => { e.preventDefault(); d.classList.remove('over'); fn([...e.dataTransfer.files]); };
}
$('clips').onclick = e => { const b = e.target.closest('[data-x]'); if (b && !st.busy) { st.clips = st.clips.filter(c => c.id !== +b.dataset.x); paintInputs(); } };

$('make').onclick = () => { if (innerWidth <= 860) $('head').scrollIntoView({ block: 'start', behavior: 'smooth' }); job(s => make(s)); };
$('all').onclick = () => job(async s => { for (const [i, r] of st.reels.entries()) if (!await hd(r, i, s)) return; say(`All ${st.reels.length} reels are in your downloads.`, 1); });

$('grid').onclick = e => {
  const b = e.target.closest('[data-a]'), v = e.target.closest('.shot')?.querySelector('video'), i = +e.target.closest('.reel')?.dataset.i;
  if (b?.dataset.a === 'edit') return openEditor(i);
  if (b?.dataset.a === 'save') return job(s => hd(st.reels[i], i, s));
  if (v) { const go = v.paused; document.querySelectorAll('.grid video').forEach(x => { x.pause(); x.parentNode.querySelector('.play').hidden = false; }); if (go) { v.currentTime = 0; v.play().then(() => v.parentNode.querySelector('.play').hidden = true).catch(() => {}); } }
};

// ---------------------------------------------------------------- editor
let cur = -1;
async function strip() {
  const r = st.reels[cur], me = cur;
  $('strip').innerHTML = r.shots.map((s, i) => `<button data-s="${i}" aria-label="Swap shot ${i + 1}"><img alt="" ${s.thumb ? `src="${s.thumb}"` : 'hidden'}><span>${(s.end - s.start).toFixed(1)}s</span></button>`).join('');
  for (const [i, s] of r.shots.entries()) { if (s.thumb) continue; try { s.thumb = await R.frameOf(st.clips.find(c => c.id === s.clip), s.t + .1, 90, 120, s.focus); } catch { continue; } if (me !== cur) return; const im = $('strip').children[i]?.firstChild; if (im) { im.src = s.thumb; im.hidden = false; } }
}
function openEditor(i) {
  cur = i; const r = st.reels[i]; document.querySelectorAll('.grid video').forEach(v => v.pause());
  $('edHead').textContent = `Reel ${i + 1}`; $('edVid').src = r.url; $('edPace').value = r.pace; $('edLook').value = r.look; $('edTitle').value = textOf(r).title; $('edHint').textContent = 'Tap a shot to swap it for the next best one.';
  $('dlg').showModal(); strip();
}
async function redo(msg) {
  const r = st.reels[cur], i = cur; $('edHint').textContent = msg;
  r.look = $('edLook').value; const t = $('edTitle').value.trim(); if (t !== $('title').value.trim() || r.title != null) r.title = t;
  const ok = await job(async s => { await fonts(); await draft(r, s, p => { $('edHint').textContent = `${msg} ${Math.round(p * 100)}%`; }); });
  if (ok && cur === i) { $('edVid').src = r.url; $('edVid').play().catch(() => {}); $('edHint').textContent = 'Updated. Tap a shot to swap it again.'; } if (ok) { paintReels(); say('Preview updated.', 1); }
}
$('strip').onclick = e => {
  const b = e.target.closest('[data-s]'); if (!b) return; const r = st.reels[cur], i = +b.dataset.s, s = r.shots[i];
  (r.seen ||= {})[i] = [...(r.seen[i] || []), { clip: s.clip, t: s.t }];
  const used = r.shots.filter((_, k) => k !== i).map(x => ({ clip: x.clip, t: x.t })), left = st.moments.filter(m => !r.seen[i].some(u => u.clip === m.clip && (m.still || Math.abs(u.t - m.t) < 1.5)));
  if (!left.length) { r.seen[i] = []; $('edHint').textContent = 'That was the last alternative. Tap again to start over.'; return; }
  const m = E.pickMoment(left, s, { usage: [], prev: st.moments.find(x => x.clip === r.shots[i - 1]?.clip), random: () => 0, order: r.order, pos: r.shots.length > 1 ? i / (r.shots.length - 1) : .5, clipCount: st.clips.length, taken: [...used, ...r.seen[i], ...r.seen[i], ...r.seen[i]], openers: new Set(), first: i === 0 });
  Object.assign(s, { clip: m.clip, t: m.t, focus: E.focusFor(m, s), still: m.still, thumb: null }); strip(); redo('Swapping the shot…');
};
$('edShuffle').onclick = () => { const r = st.reels[cur]; r.seed += 7919; r.pace = $('edPace').value; r.seen = {}; r.shots = E.fillShots({ song: st.song, moments: st.moments, clipCount: st.clips.length, reel: r, usage: r.shots.map(s => ({ clip: s.clip, t: s.t })) }); strip(); redo('Choosing new shots…'); };
$('edApply').onclick = () => { const r = st.reels[cur]; if (r.pace !== $('edPace').value) { r.pace = $('edPace').value; r.seen = {}; r.shots = E.fillShots({ song: st.song, moments: st.moments, clipCount: st.clips.length, reel: r }); strip(); } redo('Updating…'); };
$('edSave').onclick = () => { const i = cur, r = st.reels[i]; job(async s => { $('edHint').textContent = 'Saving in full HD…'; const ok = await hd(r, i, s); $('edHint').textContent = ok ? 'Saved to your downloads.' : 'Not saved. Press Save to try again.'; }); };
$('edClose').onclick = () => $('dlg').close();
$('dlg').onclose = () => { $('edVid').pause(); cur = -1; };

// ---------------------------------------------------------------- start
(async () => {
  try { [E, R, S] = await Promise.all([import('./engine.js'), import('./render.js'), import('./scenes.js')]); }
  catch (e) { console.error(e); say('The video tools did not load. Check your connection and reload the page.'); $('make').disabled = true; return; }
  const looks = Object.entries(R.LOOKS).map(([k, v]) => `<option value="${k}">${v.name}</option>`).join(''); $('look').innerHTML = $('edLook').innerHTML = looks;
  Object.assign($('seconds'), { value: '15' }); $('pace').value = 'medium'; $('count').value = '5';
  let kept = {}; try { kept = JSON.parse(localStorage.reelpack || '{}'); } catch {}
  for (const k of KEEP) if (kept[k] != null) { $(k).value = kept[k]; if ($(k).value === '') $(k).selectedIndex = 0; }
  for (const k of KEEP) $(k).onchange = () => { try { localStorage.reelpack = JSON.stringify(Object.fromEntries(KEEP.map(k => [k, $(k).value]))); } catch {} };
  if (!await R.canMakeVideo()) { say('This browser cannot make MP4 video. Open the page in Chrome or Edge on a computer, or in an up-to-date phone browser.'); $('make').disabled = true; return; }
  new ResizeObserver(() => st.song && paintInputs()).observe($('wave'));
  await job(async s => { st.clips = S.scenes.map(R.sceneClip); st.song = await R.sampleToSong(S.sampleSong(), 'Sample track'); paintInputs(); await make(s, 3); });
})();
Object.assign(window, { reelpack: st });
