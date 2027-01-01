'use strict';
/* ============================================================
 *  R U B I X
 *  Arcade cyberpunk Rubik's cube solver.
 *  HTML5 canvas + vanilla JS. No external libraries.
 *  Colors: Resurrect 64 palette ONLY.
 *
 *  Responsive graphics:
 *   - canvas fills the whole viewport in any orientation
 *   - device detection: touch / coarse-pointer phones get their
 *     own portrait & landscape layouts with touch-sized controls
 *   - devicePixelRatio-aware backing store for crisp graphics
 *   - safe-area (notch / home-bar) aware placement
 * ============================================================ */

/* ---------------- Resurrect 64 palette (strict) ---------------- */
const BG       = '#2e222f';
const PANEL    = '#3e3546';
const PANEL_HI = '#625565';
const DIM      = '#9babb2';
const WHITE    = '#ffffff';
const RED      = '#e83b3b';
const PINK     = '#ed8099';
const ORANGE   = '#fb6b1d';
const GOLD     = '#f9c22b';
const TEAL     = '#0b8a8f';
const GRN      = '#1ebc73';
const LIME     = '#91db69';
const BLUE     = '#4d65b4';
const NEON     = '#4d9be6';
const ICE      = '#8fd3ff';

/* Canonical cube face colors */
const FACE_COLORS = {
  '+x': RED,    // right
  '-x': ORANGE, // left
  '+y': WHITE,  // top
  '-y': GOLD,   // bottom
  '+z': NEON,   // front
  '-z': GRN     // back
};

/* Directional 3D shading ramps strictly from Resurrect 64 */
const FACE_RAMPS = {
  [RED]:    { dark: '#b33831', base: '#e83b3b', bevel: '#f68181' },
  [ORANGE]: { dark: '#cd683d', base: '#fb6b1d', bevel: '#fbb954' },
  [WHITE]:  { dark: '#c7dcd0', base: '#ffffff', bevel: '#ffffff' },
  [GOLD]:   { dark: '#f9c22b', base: '#fbff86', bevel: '#ffffff' },
  [NEON]:   { dark: '#4d65b4', base: '#4d9be6', bevel: '#8fd3ff' },
  [GRN]:    { dark: '#239063', base: '#1ebc73', bevel: '#91db69' }
};

/* ---------------- constants ---------------- */
const CAM_D = 9;

/* ---------------- device detection ---------------- */
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const isCoarse = !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches);
const isTouch = ('ontouchstart' in window) || (navigator.maxTouchPoints > 0);
/* glow (shadowBlur) is expensive on mobile GPUs — dial it down there */
const GLOW = isCoarse ? 0.5 : 1;

/* ---------------- canvas / scaling ---------------- */
const MAX_DPR = 2;
const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d', { alpha: false });
let VW = 0, VH = 0, DPR = 1;          // viewport in CSS px + backing scale
let portrait = false;
let insets = { l: 0, r: 0, t: 0, b: 0 }; // safe-area insets (notch etc.)
let lastOrientation = null;
let canvasRect = { left: 0, top: 0, width: 1, height: 1 };
let lastCursor = '';

function setCursor(val) {
  if (val !== lastCursor) {
    lastCursor = val;
    canvas.style.cursor = val;
  }
}

function updateCanvasRect() {
  const r = canvas.getBoundingClientRect();
  canvasRect = { left: r.left, top: r.top, width: r.width || VW || 1, height: r.height || VH || 1 };
}

/* read CSS env(safe-area-inset-*) values via batched hidden probe elements (1 layout pass) */
function readInsets() {
  try {
    const sides = [
      ['l', 'left', true],
      ['r', 'right', true],
      ['t', 'top', false],
      ['b', 'bottom', false]
    ];
    const probes = sides.map(([, side, horiz]) => {
      const d = document.createElement('div');
      d.style.cssText = 'position:fixed;visibility:hidden;pointer-events:none;margin:0;padding:0;';
      d.style[horiz ? 'width' : 'height'] = 'env(safe-area-inset-' + side + ')';
      document.body.appendChild(d);
      return d;
    });
    for (let i = 0; i < sides.length; i++) {
      const [key, , horiz] = sides[i];
      const v = horiz ? probes[i].offsetWidth : probes[i].offsetHeight;
      insets[key] = clamp(v || 0, 0, 80);
    }
    for (let i = 0; i < probes.length; i++) {
      document.body.removeChild(probes[i]);
    }
  } catch (e) { insets = { l: 0, r: 0, t: 0, b: 0 }; }
}

function invalidateCaches() {
  bgSig = '';
  knobSig = '';
  playChromeSig = '';
  titleStaticSig = '';
  endStaticSig = '';
  cubeCacheSig = '';
}

function resize() {
  const vv = window.visualViewport;
  const w = vv ? vv.width : window.innerWidth;
  const h = vv ? vv.height : window.innerHeight;
  const vw = Math.max(200, Math.round(w));
  const vh = Math.max(200, Math.round(h));
  const dpr = Math.min(window.devicePixelRatio || 1, MAX_DPR);
  const o = vh > vw ? 'portrait' : 'landscape';
  if (vw === VW && vh === VH && dpr === DPR && o === lastOrientation) {
    updateCanvasRect();
    return;
  }
  clearDrags();
  VW = vw;
  VH = vh;
  DPR = dpr;
  canvas.style.width = VW + 'px';
  canvas.style.height = VH + 'px';
  canvas.width = Math.round(VW * DPR);
  canvas.height = Math.round(VH * DPR);
  if (o !== lastOrientation) { readInsets(); lastOrientation = o; }
  computeLayout();
  updateCanvasRect();
  invalidateCaches();
}
window.addEventListener('resize', resize);
window.addEventListener('orientationchange', () => setTimeout(resize, 80));
if (window.visualViewport) window.visualViewport.addEventListener('resize', resize);
try {
  const mq = window.matchMedia('(orientation: portrait)');
  const onOr = () => setTimeout(resize, 80);
  if (mq.addEventListener) mq.addEventListener('change', onOr);
  else if (mq.addListener) mq.addListener(onOr);
} catch (e) { /* ignore */ }

/* ---------------- quaternion math ---------------- */
const Q = {
  mul(a, b) { // a * b
    return [
      a[0] * b[0] - a[1] * b[1] - a[2] * b[2] - a[3] * b[3],
      a[0] * b[1] + a[1] * b[0] + a[2] * b[3] - a[3] * b[2],
      a[0] * b[2] - a[1] * b[3] + a[2] * b[0] + a[3] * b[1],
      a[0] * b[3] + a[1] * b[2] - a[2] * b[1] + a[3] * b[0]
    ];
  },
  inv(q) { return [q[0], -q[1], -q[2], -q[3]]; },
  norm(q) {
    const l = Math.hypot(q[0], q[1], q[2], q[3]) || 1;
    return [q[0] / l, q[1] / l, q[2] / l, q[3] / l];
  },
  axisAngle(ax, ay, az, a) {
    const s = Math.sin(a / 2), c = Math.cos(a / 2);
    return [c, ax * s, ay * s, az * s];
  },
  rot(q, v) { // rotate vector v by unit quaternion q
    const [w, x, y, z] = q;
    const [px, py, pz] = v;
    const tx = 2 * (y * pz - z * py);
    const ty = 2 * (z * px - x * pz);
    const tz = 2 * (x * py - y * px);
    return [px + w * tx + (y * tz - z * ty),
            py + w * ty + (z * tx - x * tz),
            pz + w * tz + (x * ty - y * tx)];
  }
};
const norm = (v) => {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
};

/* ---------------- cube state ---------------- */
const cubies = []; // {x,y,z,q,colors,extFaces,worldFaces}
let cubeVersion = 0;

function updateCubieWorldFaces(c) {
  const wf = c.worldFaces || (c.worldFaces = {});
  for (let i = 0; i < FACE_DEFS.length; i++) {
    const f = FACE_DEFS[i];
    const n = Q.rot(c.q, f.n);
    wf[axisKey(n)] = f;
  }
}

function resetCube() {
  cubies.length = 0;
  for (let x = -1; x <= 1; x++)
    for (let y = -1; y <= 1; y++)
      for (let z = -1; z <= 1; z++) {
        const colors = {};
        if (x === 1) colors['+x'] = FACE_COLORS['+x'];
        if (x === -1) colors['-x'] = FACE_COLORS['-x'];
        if (y === 1) colors['+y'] = FACE_COLORS['+y'];
        if (y === -1) colors['-y'] = FACE_COLORS['-y'];
        if (z === 1) colors['+z'] = FACE_COLORS['+z'];
        if (z === -1) colors['-z'] = FACE_COLORS['-z'];
        const extFaces = FACE_DEFS.filter((f) => !!colors[f.c]);
        const c = { x, y, z, q: [1, 0, 0, 0], colors, extFaces, worldFaces: {} };
        updateCubieWorldFaces(c);
        cubies.push(c);
      }
  cubeVersion++;
}

/* 90° slice moves around axes X, Y, and Z.
 * dir = -1 (clockwise, default for legacy buttons) or +1 (counter-clockwise). */
function moveQuat(axis, dir = -1) {
  const a = dir * (Math.PI / 2);
  if (axis === 'x') return Q.axisAngle(1, 0, 0, a);
  if (axis === 'y') return Q.axisAngle(0, 1, 0, a);
  return Q.axisAngle(0, 0, 1, a);
}

function applyMove(axis, layer, dir = -1) { // commit instantly
  const qa = moveQuat(axis, dir);
  for (const c of cubies) {
    if (c[axis] !== layer) continue;
    c.q = Q.norm(Q.mul(qa, c.q));
    const p = Q.rot(qa, [c.x, c.y, c.z]);
    c.x = Math.round(p[0]); c.y = Math.round(p[1]); c.z = Math.round(p[2]);
    updateCubieWorldFaces(c);
  }
  cubeVersion++;
}

function axisKey(v) { // dominant axis -> '+x' style key
  let ax = 0, m = Math.abs(v[0]);
  if (Math.abs(v[1]) > m) { m = Math.abs(v[1]); ax = 1; }
  if (Math.abs(v[2]) > m) { ax = 2; }
  return (v[ax] > 0 ? '+' : '-') + 'xyz'[ax];
}

function isSolved() {
  const dirs = [['x', 1], ['x', -1], ['y', 1], ['y', -1], ['z', 1], ['z', -1]];
  for (const [ax, s] of dirs) {
    let col = null;
    for (const c of cubies) {
      if (c[ax] !== s) continue;
      const d = [0, 0, 0]; d['xyz'.indexOf(ax)] = s;
      const key = axisKey(Q.rot(Q.inv(c.q), d));
      const col2 = c.colors[key];
      if (!col2) return false;
      if (col === null) col = col2;
      else if (col !== col2) return false;
    }
  }
  return true;
}

/* ---------------- Web Audio SFX engine ---------------- */
const SFX = (() => {
  let audioCtx = null;
  let master = null;
  let comp = null;
  let noiseBuf = null;
  let muted = false;
  let eventCount = 0;
  let lastEvent = null;
  let lastSliderTickAt = 0;
  const _log = [];

  try {
    muted = localStorage.getItem('rubix_muted') === '1';
  } catch (e) { muted = false; }

  function record(name) {
    eventCount++;
    lastEvent = name;
    if (typeof window !== 'undefined' && window.__RUBIX_TEST__) {
      _log.push({ name, t: performance.now() });
      if (_log.length > 200) _log.shift();
    }
  }

  function ensureCtx() {
    if (audioCtx) return audioCtx;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    try {
      audioCtx = new AC();
      comp = audioCtx.createDynamicsCompressor();
      comp.threshold.value = -14;
      comp.knee.value = 18;
      comp.ratio.value = 6;
      comp.attack.value = 0.003;
      comp.release.value = 0.12;
      master = audioCtx.createGain();
      master.gain.value = muted ? 0 : 0.6;
      master.connect(comp);
      comp.connect(audioCtx.destination);
      const len = Math.floor(audioCtx.sampleRate * 0.5);
      noiseBuf = audioCtx.createBuffer(1, len, audioCtx.sampleRate);
      const data = noiseBuf.getChannelData(0);
      for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    } catch (e) {
      audioCtx = null;
    }
    return audioCtx;
  }

  function unlock() {
    const ac = ensureCtx();
    if (!ac) return;
    if (ac.state === 'suspended') {
      try { ac.resume(); } catch (e) { /* ignore */ }
    }
  }

  function ready() {
    if (muted) return null;
    const ac = ensureCtx();
    if (!ac || ac.state !== 'running') return null;
    return ac;
  }

  function tone(freq0, freq1, dur, type, gainVal, delay = 0) {
    const ac = ready();
    if (!ac) return;
    const t0 = ac.currentTime + delay;
    const osc = ac.createOscillator();
    const g = ac.createGain();
    osc.type = type || 'triangle';
    osc.frequency.setValueAtTime(Math.max(20, freq0), t0);
    if (freq1 !== null && freq1 !== freq0) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, freq1), t0 + dur);
    }
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(gainVal, t0 + Math.min(0.008, dur * 0.2));
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(g);
    g.connect(master);
    osc.onended = () => { osc.disconnect(); g.disconnect(); };
    osc.start(t0);
    osc.stop(t0 + dur + 0.01);
  }

  function noise(dur, filterFreq, q, gainVal, delay = 0) {
    const ac = ready();
    if (!ac || !noiseBuf) return;
    const t0 = ac.currentTime + delay;
    const src = ac.createBufferSource();
    src.buffer = noiseBuf;
    const flt = ac.createBiquadFilter();
    flt.type = 'bandpass';
    flt.frequency.setValueAtTime(filterFreq, t0);
    flt.Q.setValueAtTime(q, t0);
    const g = ac.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(gainVal, t0 + Math.min(0.006, dur * 0.2));
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    src.connect(flt);
    flt.connect(g);
    g.connect(master);
    src.onended = () => { src.disconnect(); flt.disconnect(); g.disconnect(); };
    src.start(t0);
    src.stop(t0 + dur + 0.02);
  }

  function setMuted(m) {
    muted = !!m;
    if (master && audioCtx) {
      master.gain.setTargetAtTime(muted ? 0 : 0.6, audioCtx.currentTime, 0.015);
    }
    try { localStorage.setItem('rubix_muted', muted ? '1' : '0'); } catch (e) { /* ignore */ }
  }

  function toggleMute() {
    record('toggleMute');
    setMuted(!muted);
    if (!muted) {
      unlock();
      tone(520, 740, 0.07, 'sine', 0.14);
    }
    return muted;
  }

  function uiClick() {
    record('uiClick');
    tone(660, 440, 0.045, 'square', 0.07);
  }

  function start() {
    record('start');
    tone(330, 330, 0.08, 'triangle', 0.16, 0.00);
    tone(440, 440, 0.08, 'triangle', 0.16, 0.06);
    tone(660, 880, 0.14, 'triangle', 0.18, 0.12);
  }

  function twistStart(axis, layer) {
    record('twistStart');
    const base = axis === 'x' ? 190 : axis === 'y' ? 230 : 270;
    const shift = layer * 22;
    noise(0.065, 1100 + shift * 8, 2.2, 0.18);
    tone(base + shift, base + shift + 85, 0.075, 'triangle', 0.12);
  }

  function twistSnap(axis, layer) {
    record('twistSnap');
    const base = axis === 'x' ? 320 : axis === 'y' ? 370 : 420;
    const shift = layer * 25;
    noise(0.035, 2200 + shift * 10, 4.0, 0.16);
    tone(base + shift, (base + shift) * 0.65, 0.055, 'sine', 0.14);
  }

  function solve(isRecord) {
    record('solve');
    const notes = isRecord
      ? [523.25, 659.25, 783.99, 1046.5, 1318.5]
      : [440, 554.37, 659.25, 880];
    notes.forEach((f, i) => {
      tone(f, f * 1.005, 0.24, 'triangle', 0.17, i * 0.075);
    });
    if (isRecord) {
      tone(1567.98, 2093, 0.35, 'sine', 0.12, notes.length * 0.075);
    }
  }

  function shuffle() {
    record('shuffle');
    for (let i = 0; i < 7; i++) {
      const f = 900 + i * 190 + (i % 2) * 120;
      noise(0.028, f, 3.5, 0.12, i * 0.04);
      tone(220 + i * 38, 170 + i * 28, 0.035, 'triangle', 0.08, i * 0.04);
    }
  }

  function resetView() {
    record('resetView');
    tone(520, 390, 0.09, 'sine', 0.13, 0);
    tone(390, 620, 0.11, 'triangle', 0.11, 0.055);
  }

  function quit() {
    record('quit');
    tone(420, 220, 0.14, 'sawtooth', 0.09);
  }

  function sliderTick() {
    const now = performance.now();
    if (now - lastSliderTickAt < 55) return;
    lastSliderTickAt = now;
    record('sliderTick');
    tone(980, 740, 0.028, 'square', 0.06);
  }

  return {
    unlock,
    toggleMute,
    uiClick,
    start,
    twistStart,
    twistSnap,
    solve,
    shuffle,
    resetView,
    quit,
    sliderTick,
    get state() { return audioCtx ? audioCtx.state : 'none'; },
    get muted() { return muted; },
    get eventCount() { return eventCount; },
    get lastEvent() { return lastEvent; },
    _log
  };
})();

/* ---------------- game state ---------------- */
let screen = 'title';          // 'title' | 'play' | 'end'
const DEFAULT_VIEW_DEG = 35;
const DEFAULT_VIEW_RAD = DEFAULT_VIEW_DEG * Math.PI / 180;
let yaw = DEFAULT_VIEW_RAD, pitch = DEFAULT_VIEW_RAD; // view rotation (radians)
let moves = 0;
let startTime = 0, timerOn = false, elapsed = 0;
let anim = null;               // {axis, layer, start, dur}
let pending = null;            // queued move (arcade chaining)
let endReadyAt = 0;
let endRecT = false, endRecM = false;

let best = { time: null, moves: null };
try {
  const tRaw = localStorage.getItem('rubix_best_time');
  const mRaw = localStorage.getItem('rubix_best_moves');
  const t = tRaw !== null ? Number(tRaw) : NaN;
  const m = mRaw !== null ? Number(mRaw) : NaN;
  if (Number.isFinite(t) && t > 0) best.time = t;
  if (Number.isFinite(m) && Number.isInteger(m) && m > 0) best.moves = m;
} catch (e) { /* storage unavailable */ }
function saveBest() {
  try {
    if (best.time !== null && Number.isFinite(best.time) && best.time > 0) {
      localStorage.setItem('rubix_best_time', String(best.time));
    }
    if (best.moves !== null && Number.isFinite(best.moves) && Number.isInteger(best.moves) && best.moves > 0) {
      localStorage.setItem('rubix_best_moves', String(best.moves));
    }
  } catch (e) { /* ignore */ }
}

function reshuffle() {
  const all = [];
  for (const ax of ['x', 'y', 'z']) {
    for (const l of [-1, 0, 1]) {
      for (const d of [-1, 1]) {
        all.push([ax, l, d]);
      }
    }
  }
  do {
    resetCube();
    let prevAx = null, prevL = null;
    for (let i = 0; i < 28; i++) {
      let j, mv;
      do {
        j = Math.floor(Math.random() * all.length);
        mv = all[j];
      } while (mv[0] === prevAx && mv[1] === prevL);
      prevAx = mv[0];
      prevL = mv[1];
      applyMove(mv[0], mv[1], mv[2]);
    }
  } while (isSolved());
  moves = 0;
  timerOn = false;
  startTime = 0;
  elapsed = 0;
  yaw = DEFAULT_VIEW_RAD;
  pitch = DEFAULT_VIEW_RAD;
  anim = null;
  pending = null;
}

function startGame() {
  reshuffle();
  yaw = DEFAULT_VIEW_RAD;
  pitch = DEFAULT_VIEW_RAD;
  screen = 'play';
  clearDrags();
  setCursor('default');
  SFX.start();
}

function doMove(axis, layer, dir = -1) {
  if (anim) { pending = { axis, layer, dir }; return; }
  if (!timerOn) { timerOn = true; startTime = performance.now(); }
  moves++;
  anim = { axis, layer, dir, start: performance.now(), dur: 170 };
  SFX.twistStart(axis, layer);
}

function commitAnim(now) {
  if (!anim) return;
  const done = anim;
  applyMove(done.axis, done.layer, done.dir);
  anim = null;
  if (screen === 'play' && isSolved()) {
    timerOn = false;
    elapsed = performance.now() - startTime;
    endRecT = (best.time === null || elapsed < best.time);
    endRecM = (best.moves === null || moves < best.moves);
    if (endRecT) best.time = elapsed;
    if (endRecM) best.moves = moves;
    if (endRecT || endRecM) saveBest();
    pending = null;
    clearDrags();
    setCursor('pointer');
    endReadyAt = performance.now() + 600;
    screen = 'end';
    SFX.solve(endRecT || endRecM);
  } else {
    SFX.twistSnap(done.axis, done.layer);
    if (pending) {
      const p = pending; pending = null;
      doMove(p.axis, p.layer, p.dir);
    }
  }
}

/* ---------------- layout / controls ----------------
 * Control types / actions are fixed; their rects are recomputed by
 * computeLayout() for the current viewport, orientation & device class. */
const C = {
  vslide:  { rect: { x: 0, y: 0, w: 0, h: 0 }, type: 'vslide' },
  hslide:  { rect: { x: 0, y: 0, w: 0, h: 0 }, type: 'hslide' },
  reset:   { rect: { x: 0, y: 0, w: 0, h: 0 }, type: 'reset',   label: 'RESET VIEW' },
  shuffle: { rect: { x: 0, y: 0, w: 0, h: 0 }, type: 'shuffle', label: 'SHUFFLE' },
  quit:    { rect: { x: 0, y: 0, w: 0, h: 0 }, type: 'quit',    label: 'QUIT' },
  mute:    { rect: { x: 0, y: 0, w: 0, h: 0 }, type: 'mute' }
};
const controlKeys = ['vslide', 'hslide', 'reset', 'shuffle', 'quit', 'mute'];
const actionKeys = ['reset', 'shuffle', 'quit'];

const ccx = (c) => c.rect.x + c.rect.w / 2;
const ccy = (c) => c.rect.y + c.rect.h / 2;
const isSlideKey = (k) => k === 'vslide' || k === 'hslide';

/* computed layout, refreshed on every resize / orientation change */
const L = {
  u: 1,                 // global UI size multiplier
  hudTop: 12,
  hudH: 60,
  touchPad: 12,         // hit-test padding around controls
  knob: 13,             // slider knob radius
  cube: { cx: 0, cy: 0, scale: 50 },
  fonts: {},
  labels: {}
};

function setRect(c, x, y, w, h) {
  c.rect.x = x; c.rect.y = y; c.rect.w = Math.max(20, w); c.rect.h = Math.max(20, h);
}

function computeLayout() {
  portrait = VH > VW;
  const m = Math.min(VW, VH);
  L.u = clamp(m / 800, 0.74, 1.6);
  L.touchPad = isCoarse ? 16 : 10;
  L.knob = Math.round(clamp(13 * L.u, isCoarse ? 11 : 9, 17));
  const r = Math.round;
  L.fonts = {
    hudLogo:  r(clamp(26 * L.u, 18, 42)),
    hudLabel: r(clamp(12.5 * L.u, 9, 18)),
    hudVal:   r(clamp(24 * L.u, 15, 34)),
    hudValSm: r(clamp(15 * L.u, 11, 20)),
    hudSmall: r(clamp(13 * L.u, 9, 16)),
    action:   r(clamp(16 * L.u, 11, 22)),
    slider:   r(clamp(14 * L.u, 10, 18)),
    section:  r(clamp(12.5 * L.u, 9, 16))
  };
  if (portrait) layoutPortrait();
  else layoutLandscape();
  const mw = Math.round(clamp(30 * L.u, 26, 38));
  setRect(C.mute, VW - insets.r - 16 - mw, L.hudTop + L.hudH + 10, mw, mw);
}

/* --- portrait phones/tablets: HUD top, cube + vertical slider middle, horizontal slider + actions bottom --- */
function layoutPortrait() {
  const framePad = 12;
  const padBase = Math.max(14, VW * 0.035);
  const cx0 = insets.l + padBase;                 // content left
  const cx1 = VW - insets.r - padBase;            // content right
  const cw = Math.max(160, cx1 - cx0);

  L.hudTop = insets.t + framePad;
  L.hudH = clamp(VH * 0.088, 56, 86);
  const hudBottom = L.hudTop + L.hudH;

  /* bottom stack: horizontal view slider + action buttons (RESET VIEW, SHUFFLE, QUIT) */
  const bottomPad = insets.b + Math.max(14, VH * 0.018);
  const rowH = clamp(VH * 0.068, 40, 66);
  const midGap = clamp(VH * 0.036, 22, 34);
  const labelLead = clamp(VH * 0.024, 16, 26);

  const btnY = VH - bottomPad - rowH;
  const btnGap = Math.max(8, cw * 0.025);
  const bw = (cw - 2 * btnGap) / 3;
  setRect(C.reset,   cx0,               btnY, bw, rowH);
  setRect(C.shuffle, cx0 + bw + btnGap, btnY, bw, rowH);
  setRect(C.quit,    cx0 + 2 * (bw + btnGap), btnY, bw, rowH);

  const hSlideY = btnY - midGap - rowH;
  setRect(C.hslide, cx0, hSlideY, cw, rowH);
  const controlsTop = hSlideY - labelLead;

  /* middle play zone: vertical slider on left, cube centered in remaining space */
  const areaTop = hudBottom + Math.max(10, VH * 0.015);
  const areaBottom = controlsTop - Math.max(10, VH * 0.015);
  const areaH = Math.max(120, areaBottom - areaTop);

  const sw = clamp(VW * 0.095, 34, 54);
  const vLabelPad = clamp(VH * 0.025, 16, 24);
  const sh = Math.min(clamp(areaH * 0.72, 100, 380), Math.max(70, areaH - 2 * vLabelPad));
  const vSlideY = areaTop + (areaH - sh) / 2;
  setRect(C.vslide, cx0, vSlideY, sw, sh);

  const cubeLeftMin = cx0 + sw + Math.max(10, VW * 0.02);
  const cubeAvailW = Math.max(90, cx1 - cubeLeftMin);
  /* 2.72*scale is the worst-case projected half-extent of the 3x3x3 cube */
  const scale = clamp(Math.min(cubeAvailW / 5.55, areaH / 5.55), 22, 125);
  const cubeCx = clamp(cubeLeftMin + cubeAvailW / 2, cubeLeftMin + scale * 2.75, cx1 - scale * 2.75);
  const cubeCy = areaTop + areaH / 2;
  L.cube = { cx: cubeCx, cy: cubeCy, scale };

  L.labels = {
    vView:    { x: cx0, y: vSlideY - 12, align: 'left' },
    vViewVal: { x: ccx(C.vslide), y: vSlideY + sh + 12, align: 'center' },
    hView:    { x: cx0 + cw / 2, y: hSlideY - Math.max(11, labelLead * 0.5) },
    hViewVal: { x: cx0 + cw / 2, y: hSlideY + rowH + midGap * 0.45 }
  };
}

/* --- landscape phones/tablets/desktops: HUD top, vertical slider left, cube center, actions + horizontal slider bottom --- */
function layoutLandscape() {
  const framePad = 12;
  const padX = Math.max(14, VW * 0.018);
  const left = insets.l + padX;
  const right = VW - insets.r - padX;
  const availW = Math.max(240, right - left);

  L.hudTop = insets.t + framePad;
  L.hudH = clamp(VH * 0.125, 44, 82);
  const hudBottom = L.hudTop + L.hudH;

  /* bottom row: action buttons on the left, horizontal view slider on the right */
  const bottomPad = insets.b + Math.max(12, VH * 0.02);
  const bottomH = clamp(VH * 0.13, 38, 62);
  const bottomY = VH - bottomPad - bottomH;

  const abGap = clamp(VW * 0.009, 6, 14);
  const maxBtnGroup = availW * 0.54;
  const abW = clamp(Math.min(availW * 0.115, (maxBtnGroup - 2 * abGap) / 3), 72, 155);
  setRect(C.reset,   left,                  bottomY, abW, bottomH);
  setRect(C.shuffle, left + abW + abGap,    bottomY, abW, bottomH);
  setRect(C.quit,    left + 2 * (abW + abGap), bottomY, abW, bottomH);

  const btnEnd = left + 3 * abW + 2 * abGap;
  const midGap = clamp(VW * 0.025, 14, 36);
  const maxHsW = Math.max(100, right - (btnEnd + midGap));
  const hsW = clamp(availW * 0.40, 110, Math.min(maxHsW, 480));
  const hsX = right - hsW;
  setRect(C.hslide, hsX, bottomY, hsW, bottomH);

  const hLabelTop = bottomY - clamp(VH * 0.07, 26, 36);

  /* middle play zone: vertical slider left, cube centered */
  const areaTop = hudBottom + Math.max(8, VH * 0.015);
  const areaBottom = hLabelTop - Math.max(6, VH * 0.012);
  const areaH = Math.max(96, areaBottom - areaTop);

  const vsW = clamp(VH * 0.105, 34, 54);
  const vLabelPad = clamp(VH * 0.04, 15, 22);
  const vsH = Math.min(clamp(areaH * 0.72, 80, 380), Math.max(64, areaH - 2 * vLabelPad));
  const vsY = areaTop + (areaH - vsH) / 2;
  setRect(C.vslide, left, vsY, vsW, vsH);

  const cubeLeftMin = left + vsW + Math.max(12, VW * 0.02);
  const cubeAvailW = Math.max(90, right - cubeLeftMin);
  const scale = clamp(Math.min(areaH / 5.55, cubeAvailW / 5.55), 22, 150);
  const cubeCx = clamp(VW / 2, cubeLeftMin + scale * 2.75, right - scale * 2.75);
  const cubeCy = areaTop + areaH / 2;
  L.cube = { cx: cubeCx, cy: cubeCy, scale };

  L.labels = {
    vView:    { x: left, y: vsY - 12, align: 'left' },
    vViewVal: { x: ccx(C.vslide), y: vsY + vsH + 12, align: 'center' },
    hView:    { x: hsX + hsW / 2, y: bottomY - 22 },
    hViewVal: { x: hsX + hsW / 2, y: bottomY - 9 }
  };
}

function setSliderDeg(key, deg) {
  deg = ((deg % 360) + 360) % 360;
  if (key === 'hslide') yaw = deg * Math.PI / 180;
  else pitch = deg * Math.PI / 180;
}
const sliderDeg = (key) => ((key === 'hslide' ? yaw : pitch) * 180 / Math.PI + 360) % 360;

function activate(key) {
  if (key === 'reset') {
    yaw = DEFAULT_VIEW_RAD; pitch = DEFAULT_VIEW_RAD;
    SFX.resetView();
  } else if (key === 'shuffle') {
    reshuffle();
    SFX.shuffle();
  } else if (key === 'quit') {
    anim = null;
    pending = null;
    timerOn = false;
    clearDrags();
    resetCube();
    screen = 'title';
    setCursor('pointer');
    SFX.quit();
  } else if (key === 'mute') {
    SFX.toggleMute();
  }
}

/* ---------------- 3D cube rendering ---------------- */
const FACE_DEFS = [
  { n: [ 1, 0, 0], c: '+x', v: [[ .5,-.5,-.5], [ .5,-.5, .5], [ .5, .5, .5], [ .5, .5,-.5]] },
  { n: [-1, 0, 0], c: '-x', v: [[-.5,-.5,-.5], [-.5, .5,-.5], [-.5, .5, .5], [-.5,-.5, .5]] },
  { n: [ 0, 1, 0], c: '+y', v: [[-.5, .5,-.5], [-.5, .5, .5], [ .5, .5, .5], [ .5, .5,-.5]] },
  { n: [ 0,-1, 0], c: '-y', v: [[-.5,-.5,-.5], [ .5,-.5,-.5], [ .5,-.5, .5], [-.5,-.5, .5]] },
  { n: [ 0, 0, 1], c: '+z', v: [[-.5,-.5, .5], [ .5,-.5, .5], [ .5, .5, .5], [-.5, .5, .5]] },
  { n: [ 0, 0,-1], c: '-z', v: [[-.5,-.5,-.5], [-.5, .5,-.5], [ .5, .5,-.5], [ .5,-.5,-.5]] }
];
const ease = (t) => t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;

function getViewQuat(y = yaw, p = pitch) {
  return Q.mul(Q.axisAngle(1, 0, 0, p), Q.axisAngle(0, 1, 0, y));
}

function projectPoint(p, cx, cy, scale, qView) {
  const pv = Q.rot(qView, p);
  const s = CAM_D / (CAM_D - pv[2]);
  return [cx + pv[0] * s * scale, cy - pv[1] * s * scale];
}

const LIGHT_DIR = norm([-0.38, 0.55, 0.74]);
const LIGHT_X = LIGHT_DIR[0], LIGHT_Y = LIGHT_DIR[1], LIGHT_Z = LIGHT_DIR[2];

/* Pre-allocated pool for zero-allocation 3D cube rendering */
const FACE_POOL = [];
for (let i = 0; i < 90; i++) {
  FACE_POOL.push({ z: 0, x0: 0, y0: 0, x1: 0, y1: 0, x2: 0, y2: 0, x3: 0, y3: 0, ndotl: 0, sticker: null });
}
const visibleFaces = new Array(90);

/* ---------------- offscreen layer & sprite caches ---------------- */
function makeCacheCanvas(w, h, dpr) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w * dpr));
  c.height = Math.max(1, Math.round(h * dpr));
  return c;
}

let bgCache = null, bgSig = '';
let knobSprite = null, knobSig = '', knobPad = 0;
let playChromeCache = null, playChromeSig = '';
let titleStaticCache = null, titleStaticSig = '';
let endStaticCache = null, endStaticSig = '';
let cubeCache = null, cubeCacheCtx = null, cubeCacheSig = '';
let cubeCacheBx = 0, cubeCacheBy = 0, cubeCacheBw = 0, cubeCacheBh = 0;

function getBgSig() {
  return `${VW}|${VH}|${DPR}|${insets.l}|${insets.r}|${insets.t}|${insets.b}`;
}

function ensureBgCache() {
  const sig = getBgSig();
  if (bgCache && bgSig === sig) return bgCache;
  bgCache = makeCacheCanvas(VW, VH, DPR);
  const bctx = bgCache.getContext('2d', { alpha: false });
  bctx.setTransform(DPR, 0, 0, DPR, 0, 0);
  drawBackgroundTo(bctx);
  bgSig = sig;
  return bgCache;
}

function ensureKnobSprite() {
  const sig = `${DPR}|${L.knob}|${GLOW}`;
  if (knobSprite && knobSig === sig) return knobSprite;
  knobPad = Math.ceil(12 * GLOW) + 6;
  const size = 2 * (L.knob + knobPad);
  knobSprite = makeCacheCanvas(size, size, DPR);
  const kctx = knobSprite.getContext('2d');
  kctx.setTransform(DPR, 0, 0, DPR, 0, 0);
  const center = L.knob + knobPad;
  kctx.shadowColor = NEON;
  kctx.shadowBlur = 8 * GLOW;
  kctx.beginPath();
  kctx.arc(center, center, L.knob, 0, Math.PI * 2);
  kctx.fillStyle = NEON;
  kctx.fill();
  kctx.shadowBlur = 0;
  kctx.strokeStyle = ICE;
  kctx.lineWidth = 2;
  kctx.stroke();
  knobSig = sig;
  return knobSprite;
}

function drawCube(cx, cy, scale, viewYaw, viewPitch, now, targetCtx = ctx) {
  const qView = getViewQuat(viewYaw, viewPitch);
  const vw = qView[0], vx = qView[1], vy = qView[2], vz = qView[3];
  const vxx = vx * vx, vyy = vy * vy, vzz = vz * vz;
  const vxy = vx * vy, vxz = vx * vz, vyz = vy * vz;
  const vwx = vw * vx, vwy = vw * vy, vwz = vw * vz;
  const v00 = 1 - 2 * (vyy + vzz), v01 = 2 * (vxy - vwz), v02 = 2 * (vxz + vwy);
  const v10 = 2 * (vxy + vwz), v11 = 1 - 2 * (vxx + vzz), v12 = 2 * (vyz - vwx);
  const v20 = 2 * (vxz - vwy), v21 = 2 * (vyz + vwx), v22 = 1 - 2 * (vxx + vyy);

  let animAxis = null, animLayer = 0, animPosKey = null, animNegKey = null;
  let aw = 1, ax = 0, ay = 0, az = 0;
  if (anim) {
    animAxis = anim.axis;
    animLayer = anim.layer;
    animPosKey = '+' + animAxis;
    animNegKey = '-' + animAxis;
    const elapsedAnim = Math.max(0, now - anim.start);
    const k = elapsedAnim >= anim.dur ? 1 : elapsedAnim / anim.dur;
    const dir = anim.dir !== undefined ? anim.dir : -1;
    const a = dir * ease(k) * Math.PI / 2;
    const half = a * 0.5;
    const s = Math.sin(half);
    aw = Math.cos(half);
    if (animAxis === 'x') ax = s;
    else if (animAxis === 'y') ay = s;
    else az = s;
  }

  let count = 0;
  const projectFace = (f, c, cxv, cyv, czv, m00, m01, m02, m10, m11, m12, m20, m21, m22) => {
    const fn = f.n;
    const fnx = fn[0], fny = fn[1], fnz = fn[2];
    const nvx = m00 * fnx + m01 * fny + m02 * fnz;
    const nvy = m10 * fnx + m11 * fny + m12 * fnz;
    const nvz = m20 * fnx + m21 * fny + m22 * fnz;
    const fcx = cxv + nvx * 0.5;
    const fcy = cyv + nvy * 0.5;
    const fcz = czv + nvz * 0.5;
    const dz = CAM_D - fcz;
    if (nvx * (-fcx) + nvy * (-fcy) + nvz * dz <= 0.001) return;

    const it = FACE_POOL[count];
    it.z = -(fcx * fcx + fcy * fcy + dz * dz);
    it.ndotl = nvx * LIGHT_X + nvy * LIGHT_Y + nvz * LIGHT_Z;
    it.sticker = c.colors[f.c] || null;

    const fv = f.v;
    let lv, lx, ly, lz, pvx, pvy, pvz, s;
    lv = fv[0]; lx = lv[0]; ly = lv[1]; lz = lv[2];
    pvx = cxv + m00 * lx + m01 * ly + m02 * lz;
    pvy = cyv + m10 * lx + m11 * ly + m12 * lz;
    pvz = czv + m20 * lx + m21 * ly + m22 * lz;
    s = (CAM_D / (CAM_D - pvz)) * scale;
    it.x0 = cx + pvx * s; it.y0 = cy - pvy * s;

    lv = fv[1]; lx = lv[0]; ly = lv[1]; lz = lv[2];
    pvx = cxv + m00 * lx + m01 * ly + m02 * lz;
    pvy = cyv + m10 * lx + m11 * ly + m12 * lz;
    pvz = czv + m20 * lx + m21 * ly + m22 * lz;
    s = (CAM_D / (CAM_D - pvz)) * scale;
    it.x1 = cx + pvx * s; it.y1 = cy - pvy * s;

    lv = fv[2]; lx = lv[0]; ly = lv[1]; lz = lv[2];
    pvx = cxv + m00 * lx + m01 * ly + m02 * lz;
    pvy = cyv + m10 * lx + m11 * ly + m12 * lz;
    pvz = czv + m20 * lx + m21 * ly + m22 * lz;
    s = (CAM_D / (CAM_D - pvz)) * scale;
    it.x2 = cx + pvx * s; it.y2 = cy - pvy * s;

    lv = fv[3]; lx = lv[0]; ly = lv[1]; lz = lv[2];
    pvx = cxv + m00 * lx + m01 * ly + m02 * lz;
    pvy = cyv + m10 * lx + m11 * ly + m12 * lz;
    pvz = czv + m20 * lx + m21 * ly + m22 * lz;
    s = (CAM_D / (CAM_D - pvz)) * scale;
    it.x3 = cx + pvx * s; it.y3 = cy - pvy * s;

    visibleFaces[count++] = it;
  };

  for (let ci = 0; ci < cubies.length; ci++) {
    const c = cubies[ci];
    const ext = c.extFaces;
    let cutA = null, cutB = null;
    if (animAxis !== null) {
      const cv = c[animAxis];
      if (cv === animLayer) {
        if (animLayer < 1) cutA = c.worldFaces[animPosKey];
        if (animLayer > -1) cutB = c.worldFaces[animNegKey];
      } else if (cv === animLayer + 1) {
        cutA = c.worldFaces[animNegKey];
      } else if (cv === animLayer - 1) {
        cutA = c.worldFaces[animPosKey];
      }
    }
    if (ext.length === 0 && !cutA && !cutB) continue;

    let px = c.x, py = c.y, pz = c.z;
    let qw = c.q[0], qx = c.q[1], qy = c.q[2], qz = c.q[3];
    if (animAxis !== null && c[animAxis] === animLayer) {
      // Rotate cubie position by qa
      const tx = 2 * (ay * pz - az * py);
      const ty = 2 * (az * px - ax * pz);
      const tz = 2 * (ax * py - ay * px);
      px = px + aw * tx + (ay * tz - az * ty);
      py = py + aw * ty + (az * tx - ax * tz);
      pz = pz + aw * tz + (ax * ty - ay * tx);
      // q = qa * c.q
      const nqw = aw * qw - ax * qx - ay * qy - az * qz;
      const nqx = aw * qx + ax * qw + ay * qz - az * qy;
      const nqy = aw * qy - ax * qz + ay * qw + az * qx;
      const nqz = aw * qz + ax * qy - ay * qx + az * qw;
      qw = nqw; qx = nqx; qy = nqy; qz = nqz;
    }

    const cxv = v00 * px + v01 * py + v02 * pz;
    const cyv = v10 * px + v11 * py + v12 * pz;
    const czv = v20 * px + v21 * py + v22 * pz;

    // Combined quaternion qTotal = qView * q
    const tw = vw * qw - vx * qx - vy * qy - vz * qz;
    const tqx = vw * qx + vx * qw + vy * qz - vz * qy;
    const tqy = vw * qy - vx * qz + vy * qw + vz * qx;
    const tqz = vw * qz + vx * qy - vy * qx + vz * qw;
    const xx = tqx * tqx, yy = tqy * tqy, zz = tqz * tqz;
    const xy = tqx * tqy, xz = tqx * tqz, yz = tqy * tqz;
    const wx = tw * tqx, wy = tw * tqy, wz = tw * tqz;
    const m00 = 1 - 2 * (yy + zz), m01 = 2 * (xy - wz), m02 = 2 * (xz + wy);
    const m10 = 2 * (xy + wz), m11 = 1 - 2 * (xx + zz), m12 = 2 * (yz - wx);
    const m20 = 2 * (xz - wy), m21 = 2 * (yz + wx), m22 = 1 - 2 * (xx + yy);

    for (let fi = 0; fi < ext.length; fi++) {
      projectFace(ext[fi], c, cxv, cyv, czv, m00, m01, m02, m10, m11, m12, m20, m21, m22);
    }
    if (cutA) projectFace(cutA, c, cxv, cyv, czv, m00, m01, m02, m10, m11, m12, m20, m21, m22);
    if (cutB) projectFace(cutB, c, cxv, cyv, czv, m00, m01, m02, m10, m11, m12, m20, m21, m22);
  }

  // In-place insertion sort far -> near (camera at +z)
  for (let i = 1; i < count; i++) {
    const cur = visibleFaces[i];
    const cz = cur.z;
    let j = i - 1;
    while (j >= 0 && visibleFaces[j].z > cz) {
      visibleFaces[j + 1] = visibleFaces[j];
      j--;
    }
    visibleFaces[j + 1] = cur;
  }

  targetCtx.strokeStyle = BG;
  targetCtx.lineWidth = 1;
  targetCtx.lineJoin = 'round';
  const glintW = Math.max(1, scale * 0.025);

  for (let i = 0; i < count; i++) {
    const it = visibleFaces[i];
    targetCtx.beginPath();
    targetCtx.moveTo(it.x0, it.y0);
    targetCtx.lineTo(it.x1, it.y1);
    targetCtx.lineTo(it.x2, it.y2);
    targetCtx.lineTo(it.x3, it.y3);
    targetCtx.closePath();
    targetCtx.fillStyle = it.ndotl >= 0.25 ? PANEL : BG;
    targetCtx.fill();
    targetCtx.stroke();

    if (it.sticker) {
      const ramp = FACE_RAMPS[it.sticker] || { dark: it.sticker, base: it.sticker, bevel: WHITE };
      const c0x = (it.x0 + it.x1 + it.x2 + it.x3) * 0.25;
      const c0y = (it.y0 + it.y1 + it.y2 + it.y3) * 0.25;
      const ox0 = c0x + (it.x0 - c0x) * 0.84, oy0 = c0y + (it.y0 - c0y) * 0.84;
      const ox1 = c0x + (it.x1 - c0x) * 0.84, oy1 = c0y + (it.y1 - c0y) * 0.84;
      const ox2 = c0x + (it.x2 - c0x) * 0.84, oy2 = c0y + (it.y2 - c0y) * 0.84;
      const ox3 = c0x + (it.x3 - c0x) * 0.84, oy3 = c0y + (it.y3 - c0y) * 0.84;
      const isLit = it.ndotl >= 0.35;

      targetCtx.beginPath();
      targetCtx.moveTo(ox0, oy0);
      targetCtx.lineTo(ox1, oy1);
      targetCtx.lineTo(ox2, oy2);
      targetCtx.lineTo(ox3, oy3);
      targetCtx.closePath();
      targetCtx.fillStyle = isLit ? ramp.bevel : ramp.dark;
      targetCtx.fill();

      if (isLit) {
        if (ramp.base !== ramp.bevel) {
          targetCtx.beginPath();
          targetCtx.moveTo(c0x + (it.x0 - c0x) * 0.72, c0y + (it.y0 - c0y) * 0.72);
          targetCtx.lineTo(c0x + (it.x1 - c0x) * 0.72, c0y + (it.y1 - c0y) * 0.72);
          targetCtx.lineTo(c0x + (it.x2 - c0x) * 0.72, c0y + (it.y2 - c0y) * 0.72);
          targetCtx.lineTo(c0x + (it.x3 - c0x) * 0.72, c0y + (it.y3 - c0y) * 0.72);
          targetCtx.closePath();
          targetCtx.fillStyle = ramp.base;
          targetCtx.fill();
        }
        targetCtx.strokeStyle = ramp.bevel;
        targetCtx.lineWidth = glintW;
        targetCtx.beginPath();
        targetCtx.moveTo(ox0, oy0);
        targetCtx.lineTo(ox1, oy1);
        targetCtx.stroke();
        targetCtx.strokeStyle = BG;
        targetCtx.lineWidth = 1;
      }
    }
  }
}

function poly(pts, fill) {
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
}

function pointInPoly(pt, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i][0], yi = poly[i][1];
    const xj = poly[j][0], yj = poly[j][1];
    const intersect = ((yi > pt[1]) !== (yj > pt[1])) &&
      (pt[0] < (xj - xi) * (pt[1] - yi) / (yj - yi) + xi);
    if (intersect) inside = !inside;
  }
  return inside;
}

function hitTestCube(pt) {
  const qView = getViewQuat();
  const cx = L.cube.cx, cy = L.cube.cy, scale = L.cube.scale;
  const items = [];

  for (const c of cubies) {
    let px = c.x, py = c.y, pz = c.z, q = c.q;
    for (const f of FACE_DEFS) {
      if (!c.colors[f.c]) continue;
      const n = Q.rot(q, f.n);
      const nv = Q.rot(qView, n);
      const fc = Q.rot(qView, [px + n[0] * 0.5, py + n[1] * 0.5, pz + n[2] * 0.5]);
      if (nv[0] * (-fc[0]) + nv[1] * (-fc[1]) + nv[2] * (CAM_D - fc[2]) <= 0.001) continue;
      const dz = CAM_D - fc[2];
      const distSq = fc[0] * fc[0] + fc[1] * fc[1] + dz * dz;
      const verts = f.v.map((v) => {
        const l = Q.rot(q, v);
        return projectPoint([px + l[0], py + l[1], pz + l[2]], cx, cy, scale, qView);
      });
      items.push({
        cubie: c,
        f,
        normal: [Math.round(n[0]), Math.round(n[1]), Math.round(n[2])],
        verts,
        z: -distSq
      });
    }
  }

  items.sort((a, b) => a.z - b.z);

  for (let i = items.length - 1; i >= 0; i--) {
    if (pointInPoly(pt, items[i].verts)) {
      return items[i];
    }
  }
  return null;
}

function getFaceTangents(cubie, normal) {
  const qView = getViewQuat();
  const cx = L.cube.cx, cy = L.cube.cy, scale = L.cube.scale;

  const p0 = [
    cubie.x + normal[0] * 0.5,
    cubie.y + normal[1] * 0.5,
    cubie.z + normal[2] * 0.5
  ];
  const s0 = projectPoint(p0, cx, cy, scale, qView);

  let axes = [];
  if (normal[0] !== 0) axes = ['y', 'z'];
  else if (normal[1] !== 0) axes = ['x', 'z'];
  else axes = ['x', 'y'];

  const tangents = [];
  for (const ax of axes) {
    const vec3D = [ax === 'x' ? 1 : 0, ax === 'y' ? 1 : 0, ax === 'z' ? 1 : 0];
    const p1 = [p0[0] + vec3D[0], p0[1] + vec3D[1], p0[2] + vec3D[2]];
    const s1 = projectPoint(p1, cx, cy, scale, qView);
    const screenVec = [s1[0] - s0[0], s1[1] - s0[1]];
    const len = Math.hypot(screenVec[0], screenVec[1]) || 1;
    const unitScreen = [screenVec[0] / len, screenVec[1] / len];
    tangents.push({
      axis: ax,
      vec3D,
      unitScreen,
      screenLen: len
    });
  }

  return { p0, s0, tangents };
}

/* ---------------- UI widgets ---------------- */
function roundRect(targetCtx, x, y, w, h, r) {
  targetCtx.beginPath();
  targetCtx.moveTo(x + r, y);
  targetCtx.arcTo(x + w, y, x + w, y + h, r);
  targetCtx.arcTo(x + w, y + h, x, y + h, r);
  targetCtx.arcTo(x, y + h, x, y, r);
  targetCtx.arcTo(x, y, x + w, y, r);
  targetCtx.closePath();
}

function fitFont(text, w, h, max) {
  const f = Math.min(max, w / (0.62 * text.length), h * 0.5);
  return Math.max(9, Math.round(f));
}

function drawMuteButtonTo(targetCtx) {
  const { x, y, w, h } = C.mute.rect;
  const muted = SFX.muted;
  targetCtx.save();
  targetCtx.shadowColor = muted ? RED : NEON;
  targetCtx.shadowBlur = 5 * GLOW;
  roundRect(targetCtx, x, y, w, h, Math.min(7, h * 0.22));
  targetCtx.fillStyle = PANEL;
  targetCtx.fill();
  targetCtx.shadowBlur = 0;
  targetCtx.strokeStyle = muted ? RED : BLUE;
  targetCtx.lineWidth = 2;
  targetCtx.stroke();

  const cx = x + w * 0.5;
  const cy = y + h * 0.5;
  const s = Math.min(w, h) * 0.24;
  // Speaker cone
  targetCtx.fillStyle = muted ? DIM : ICE;
  targetCtx.beginPath();
  targetCtx.moveTo(cx - s * 1.1, cy - s * 0.45);
  targetCtx.lineTo(cx - s * 0.45, cy - s * 0.45);
  targetCtx.lineTo(cx + s * 0.2, cy - s * 0.95);
  targetCtx.lineTo(cx + s * 0.2, cy + s * 0.95);
  targetCtx.lineTo(cx - s * 0.45, cy + s * 0.45);
  targetCtx.lineTo(cx - s * 1.1, cy + s * 0.45);
  targetCtx.closePath();
  targetCtx.fill();

  targetCtx.lineWidth = 2;
  targetCtx.lineCap = 'round';
  if (muted) {
    targetCtx.strokeStyle = PINK;
    targetCtx.beginPath();
    targetCtx.moveTo(cx + s * 0.5, cy - s * 0.45);
    targetCtx.lineTo(cx + s * 1.15, cy + s * 0.45);
    targetCtx.moveTo(cx + s * 1.15, cy - s * 0.45);
    targetCtx.lineTo(cx + s * 0.5, cy + s * 0.45);
    targetCtx.stroke();
  } else {
    targetCtx.strokeStyle = NEON;
    targetCtx.beginPath();
    targetCtx.arc(cx + s * 0.25, cy, s * 0.55, -0.7, 0.7);
    targetCtx.stroke();
    targetCtx.beginPath();
    targetCtx.arc(cx + s * 0.25, cy, s * 0.95, -0.65, 0.65);
    targetCtx.stroke();
  }
  targetCtx.restore();
}

function drawActionButtonTo(targetCtx, c, danger) {
  const { x, y, w, h } = c.rect;
  targetCtx.save();
  if (danger) { targetCtx.shadowColor = RED; targetCtx.shadowBlur = 8 * GLOW; }
  else { targetCtx.shadowColor = NEON; targetCtx.shadowBlur = 6 * GLOW; }
  roundRect(targetCtx, x, y, w, h, Math.min(9, h * 0.18));
  targetCtx.fillStyle = PANEL;
  targetCtx.fill();
  targetCtx.shadowBlur = 0;
  targetCtx.strokeStyle = danger ? RED : BLUE;
  targetCtx.lineWidth = 2;
  targetCtx.stroke();
  targetCtx.fillStyle = danger ? PINK : ICE;
  targetCtx.font = 'bold ' + fitFont(c.label, w - 14, h, L.fonts.action) + 'px monospace';
  targetCtx.textAlign = 'center';
  targetCtx.textBaseline = 'middle';
  targetCtx.fillText(c.label, x + w / 2, y + h / 2 + 1);
  targetCtx.restore();
}

function drawSliderTrackTo(targetCtx, key) {
  const r = C[key].rect;
  const vertical = key === 'vslide';
  const pad = L.knob;
  const cx = ccx(C[key]), cy = ccy(C[key]);
  const tick = 12 * clamp(L.u, 0.8, 1.4);
  targetCtx.save();
  if (vertical) {
    targetCtx.strokeStyle = BLUE;
    targetCtx.lineWidth = Math.max(3, 5 * L.u);
    targetCtx.beginPath();
    targetCtx.moveTo(cx, r.y + pad);
    targetCtx.lineTo(cx, r.y + r.h - pad);
    targetCtx.stroke();
    targetCtx.strokeStyle = TEAL;
    targetCtx.lineWidth = 2;
    for (let d = 0; d < 360; d += 90) {
      const ty = r.y + pad + (d / 360) * (r.h - 2 * pad);
      targetCtx.beginPath();
      targetCtx.moveTo(cx - tick, ty);
      targetCtx.lineTo(cx + tick, ty);
      targetCtx.stroke();
    }
  } else {
    targetCtx.strokeStyle = BLUE;
    targetCtx.lineWidth = Math.max(3, 5 * L.u);
    targetCtx.beginPath();
    targetCtx.moveTo(r.x + pad, cy);
    targetCtx.lineTo(r.x + r.w - pad, cy);
    targetCtx.stroke();
    targetCtx.strokeStyle = TEAL;
    targetCtx.lineWidth = 2;
    for (let d = 0; d < 360; d += 90) {
      const tx = r.x + pad + (d / 360) * (r.w - 2 * pad);
      targetCtx.beginPath();
      targetCtx.moveTo(tx, cy - tick);
      targetCtx.lineTo(tx, cy + tick);
      targetCtx.stroke();
    }
  }
  targetCtx.restore();
}

function drawSliderDynamic(key) {
  const r = C[key].rect;
  const deg = sliderDeg(key);
  const vertical = key === 'vslide';
  const t = deg / 360;
  const pad = L.knob;
  const cx = ccx(C[key]), cy = ccy(C[key]);
  const sprite = ensureKnobSprite();
  const spriteSize = 2 * (L.knob + knobPad);
  const kx = vertical ? cx : r.x + pad + t * (r.w - 2 * pad);
  const ky = vertical ? r.y + pad + t * (r.h - 2 * pad) : cy;
  ctx.drawImage(sprite, kx - (L.knob + knobPad), ky - (L.knob + knobPad), spriteSize, spriteSize);

  const vp = key === 'vslide' ? L.labels.vViewVal : L.labels.hViewVal;
  if (vp) {
    ctx.fillStyle = ICE;
    ctx.font = 'bold ' + L.fonts.slider + 'px monospace';
    ctx.textAlign = vp.align === 'left' ? 'left' : 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(Math.round(deg) + '°', vp.x, vp.y);
  }
}

/* ---------------- background / chrome ---------------- */
function drawBackgroundTo(targetCtx) {
  targetCtx.fillStyle = BG;
  targetCtx.fillRect(0, 0, VW, VH);
  // faint tech grid
  const step = 40 * clamp(L.u, 0.85, 1.5);
  targetCtx.strokeStyle = PANEL;
  targetCtx.lineWidth = 1;
  targetCtx.beginPath();
  for (let i = step; i < VW; i += step) { targetCtx.moveTo(i, 0); targetCtx.lineTo(i, VH); }
  for (let j = step; j < VH; j += step) { targetCtx.moveTo(0, j); targetCtx.lineTo(VW, j); }
  targetCtx.stroke();
  // frame (kept inside the safe area)
  const o = 6;
  const fx = insets.l + o, fy = insets.t + o;
  const fw = VW - insets.l - insets.r - 2 * o;
  const fh = VH - insets.t - insets.b - 2 * o;
  targetCtx.strokeStyle = BLUE;
  targetCtx.lineWidth = 3;
  targetCtx.strokeRect(fx, fy, fw, fh);
  targetCtx.strokeStyle = NEON;
  targetCtx.lineWidth = 1;
  targetCtx.strokeRect(fx + 6, fy + 6, fw - 12, fh - 12);
  // Crisp corner brackets
  const cLen = Math.round(clamp(Math.min(fw, fh) * 0.04, 14, 28));
  targetCtx.strokeStyle = ICE;
  targetCtx.lineWidth = 2;
  targetCtx.beginPath();
  targetCtx.moveTo(fx, fy + cLen); targetCtx.lineTo(fx, fy); targetCtx.lineTo(fx + cLen, fy);
  targetCtx.moveTo(fx + fw - cLen, fy); targetCtx.lineTo(fx + fw, fy); targetCtx.lineTo(fx + fw, fy + cLen);
  targetCtx.moveTo(fx, fy + fh - cLen); targetCtx.lineTo(fx, fy + fh); targetCtx.lineTo(fx + cLen, fy + fh);
  targetCtx.moveTo(fx + fw - cLen, fy + fh); targetCtx.lineTo(fx + fw, fy + fh); targetCtx.lineTo(fx + fw, fy + fh - cLen);
  targetCtx.stroke();
}

function bestStr() {
  return (best.time === null ? '--:--.--' : fmtTime(best.time)) + ' / ' +
         (best.moves === null ? '---' : best.moves) + ' mv';
}

function ensurePlayChromeCache() {
  const sig = `${getBgSig()}|${best.time}|${best.moves}|${SFX.muted}`;
  if (playChromeCache && playChromeSig === sig) return playChromeCache;
  const bg = ensureBgCache();
  playChromeCache = makeCacheCanvas(VW, VH, DPR);
  const cctx = playChromeCache.getContext('2d', { alpha: false });
  cctx.setTransform(1, 0, 0, 1, 0, 0);
  cctx.drawImage(bg, 0, 0);
  cctx.setTransform(DPR, 0, 0, DPR, 0, 0);

  // Static HUD chrome
  const top = L.hudTop;
  const padL = insets.l + Math.max(16, VW * 0.018);
  const padR = VW - insets.r - Math.max(16, VW * 0.018);
  cctx.save();
  cctx.textBaseline = 'middle';
  cctx.shadowColor = NEON;
  cctx.shadowBlur = 10 * GLOW;
  cctx.fillStyle = GOLD;
  cctx.font = 'bold ' + L.fonts.hudLogo + 'px monospace';
  cctx.textAlign = 'left';
  cctx.fillText('RUBIX', padL, top + L.hudH * (portrait ? 0.32 : 0.5));
  cctx.shadowBlur = 0;

  const statX = portrait ? [VW * 0.64, VW * 0.87] : [VW * 0.38, VW * 0.57];
  cctx.textAlign = 'center';
  cctx.fillStyle = DIM;
  cctx.font = 'bold ' + L.fonts.hudLabel + 'px monospace';
  cctx.fillText('TIME', statX[0], top + L.hudH * 0.30);
  cctx.fillText('MOVES', statX[1], top + L.hudH * 0.30);

  if (portrait) {
    const by = top + L.hudH * 0.74;
    cctx.textAlign = 'left';
    cctx.font = 'bold ' + L.fonts.hudSmall + 'px monospace';
    const timeLeft = statX[0] - L.fonts.hudVal * 2.6;
    const bestLabel = 'BEST ';
    const bestLabelW = cctx.measureText(bestLabel).width;
    const maxValW = Math.max(50, timeLeft - padL - bestLabelW - 8);
    cctx.fillStyle = DIM;
    cctx.fillText(bestLabel, padL, by);
    cctx.fillStyle = ICE;
    cctx.fillText(bestStr(), padL + bestLabelW, by, maxValW);
  } else {
    cctx.textAlign = 'right';
    cctx.fillStyle = DIM;
    cctx.font = 'bold ' + L.fonts.hudSmall + 'px monospace';
    cctx.fillText('BEST', padR, top + L.hudH * 0.30);
    cctx.fillStyle = ICE;
    cctx.font = 'bold ' + L.fonts.hudValSm + 'px monospace';
    cctx.fillText(bestStr(), padR, top + L.hudH * 0.66);
  }

  cctx.strokeStyle = BLUE;
  cctx.lineWidth = 2;
  cctx.beginPath();
  cctx.moveTo(insets.l + 12, top + L.hudH + 1);
  cctx.lineTo(VW - insets.r - 12, top + L.hudH + 1);
  cctx.stroke();

  // Section labels
  cctx.textAlign = 'center';
  cctx.fillStyle = DIM;
  cctx.font = 'bold ' + L.fonts.section + 'px monospace';
  const lb = L.labels;
  if (lb.vView) {
    cctx.textAlign = lb.vView.align === 'left' ? 'left' : 'center';
    cctx.fillText('VERTICAL VIEW', lb.vView.x, lb.vView.y);
  }
  if (lb.hView) {
    cctx.textAlign = lb.hView.align === 'left' ? 'left' : 'center';
    cctx.fillText('HORIZONTAL VIEW', lb.hView.x, lb.hView.y);
  }
  cctx.restore();

  // Static action buttons, slider tracks, and mute button
  for (const k of actionKeys) drawActionButtonTo(cctx, C[k], k === 'quit');
  drawSliderTrackTo(cctx, 'vslide');
  drawSliderTrackTo(cctx, 'hslide');
  drawMuteButtonTo(cctx);

  playChromeSig = sig;
  return playChromeCache;
}

function drawHUDDynamic(now) {
  const t = timerOn ? Math.max(0, now - startTime) : elapsed;
  const statX = portrait ? [VW * 0.64, VW * 0.87] : [VW * 0.38, VW * 0.57];
  const vy = L.hudTop + L.hudH * 0.70;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = 'bold ' + L.fonts.hudVal + 'px monospace';
  ctx.fillStyle = WHITE;
  ctx.fillText(fmtTime(t), statX[0], vy);
  ctx.fillStyle = LIME;
  ctx.fillText(String(moves).padStart(3, '0'), statX[1], vy);
}

function fmtTime(ms) {
  const t = Math.max(0, ms);
  const m = Math.floor(t / 60000);
  const s = Math.floor((t % 60000) / 1000);
  const c = Math.floor((t % 1000) / 10);
  return String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0') + '.' + String(c).padStart(2, '0');
}

function blinkOn(now, ms = 500) {
  return Math.floor(now / ms) % 2 === 0;
}

/* ---------------- screens ---------------- */
function ensureTitleStaticCache() {
  const sig = `${getBgSig()}|${best.time}|${best.moves}|${SFX.muted}`;
  if (titleStaticCache && titleStaticSig === sig) return titleStaticCache;
  const bg = ensureBgCache();
  titleStaticCache = makeCacheCanvas(VW, VH, DPR);
  const tctx = titleStaticCache.getContext('2d', { alpha: false });
  tctx.setTransform(1, 0, 0, 1, 0, 0);
  tctx.drawImage(bg, 0, 0);
  tctx.setTransform(DPR, 0, 0, DPR, 0, 0);

  const cx = VW / 2;
  const m = Math.min(VW, VH);
  const maxTextW = Math.max(160, VW - insets.l - insets.r - 44);
  tctx.save();
  tctx.textAlign = 'center';
  tctx.textBaseline = 'middle';
  tctx.shadowColor = NEON;
  tctx.shadowBlur = 26 * GLOW;
  tctx.fillStyle = WHITE;
  tctx.font = 'bold ' + Math.round(clamp(m * 0.145, 34, 92)) + 'px monospace';
  tctx.fillText('RUBIX', cx, VH * 0.635, maxTextW);
  tctx.shadowBlur = 12 * GLOW;
  tctx.fillStyle = NEON;
  tctx.fillText('RUBIX', cx, VH * 0.635, maxTextW);
  tctx.shadowBlur = 0;
  tctx.fillStyle = ICE;
  tctx.font = 'bold ' + Math.round(clamp(m * 0.022, 10, 18)) + 'px monospace';
  tctx.fillText('A R C A D I C   C U B E   S O L V E R', cx, VH * 0.725, maxTextW);
  if (best.time !== null && best.moves !== null) {
    tctx.fillStyle = LIME;
    tctx.font = 'bold ' + Math.round(clamp(m * 0.02, 10, 16)) + 'px monospace';
    tctx.fillText('RECORD  ' + fmtTime(best.time) + '  ·  ' + best.moves + ' MOVES', cx, VH * 0.785, maxTextW);
  }
  tctx.fillStyle = DIM;
  tctx.font = 'bold ' + Math.round(clamp(m * 0.017, 9, 14)) + 'px monospace';
  tctx.fillText('DRAG A CUBE FACE TO ROTATE ITS SLICE', cx, VH * 0.875, maxTextW);
  tctx.fillText('USE SLIDERS OR DRAG BACKGROUND TO ROTATE VIEW', cx, VH * 0.92, maxTextW);
  tctx.restore();
  drawMuteButtonTo(tctx);

  titleStaticSig = sig;
  return titleStaticCache;
}

function drawTitle(now) {
  const staticBg = ensureTitleStaticCache();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.drawImage(staticBg, 0, 0);
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0);

  const cx = VW / 2;
  const m = Math.min(VW, VH);
  const maxTextW = Math.max(160, VW - insets.l - insets.r - 44);
  // decorative spinning cube
  const sc = clamp(Math.min(VW * 0.15, VH * 0.085), 22, 80);
  drawCube(cx, VH * 0.25, sc, now * 0.00045, 0.5, now, ctx);

  if (blinkOn(now)) {
    ctx.fillStyle = GOLD;
    ctx.font = 'bold ' + Math.round(clamp(m * 0.03, 13, 22)) + 'px monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(isCoarse ? 'TAP TO START' : 'CLICK OR TAP TO START', cx, VH * 0.53, maxTextW);
  }
}

function ensureCubeCache() {
  const sig = `${VW}|${VH}|${DPR}|${cubeVersion}|${yaw}|${pitch}`;
  if (cubeCache && cubeCacheSig === sig) return cubeCache;
  const R = Math.ceil(L.cube.scale * 2.85 + 8);
  const bx = Math.max(0, Math.floor(L.cube.cx - R));
  const by = Math.max(0, Math.floor(L.cube.cy - R));
  const bw = Math.min(VW - bx, Math.ceil(L.cube.cx + R) - bx);
  const bh = Math.min(VH - by, Math.ceil(L.cube.cy + R) - by);
  if (!cubeCache || cubeCacheBw !== bw || cubeCacheBh !== bh) {
    cubeCache = makeCacheCanvas(bw, bh, DPR);
    cubeCacheCtx = cubeCache.getContext('2d');
    cubeCacheBw = bw;
    cubeCacheBh = bh;
  }
  cubeCacheBx = bx;
  cubeCacheBy = by;
  cubeCacheCtx.setTransform(1, 0, 0, 1, 0, 0);
  cubeCacheCtx.clearRect(0, 0, cubeCache.width, cubeCache.height);
  cubeCacheCtx.setTransform(DPR, 0, 0, DPR, 0, 0);
  drawCube(L.cube.cx - bx, L.cube.cy - by, L.cube.scale, yaw, pitch, 0, cubeCacheCtx);
  cubeCacheSig = sig;
  return cubeCache;
}

function drawPlay(now) {
  const chrome = ensurePlayChromeCache();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.drawImage(chrome, 0, 0);
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0);

  drawHUDDynamic(now);

  // Cube: blit cached layer when stationary, draw directly during animation/orbit
  if (!anim && !viewDrag && !dragKey) {
    const cc = ensureCubeCache();
    ctx.drawImage(cc, cubeCacheBx, cubeCacheBy, cubeCacheBw, cubeCacheBh);
  } else {
    drawCube(L.cube.cx, L.cube.cy, L.cube.scale, yaw, pitch, now, ctx);
  }

  // Highlight actively dragged cubie face (2-pass crisp glow, zero shadowBlur)
  if (cubeDrag && !cubeDrag.triggered && cubeDrag.verts) {
    const v = cubeDrag.verts;
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(v[0][0], v[0][1]);
    for (let i = 1; i < v.length; i++) ctx.lineTo(v[i][0], v[i][1]);
    ctx.closePath();
    ctx.lineJoin = 'round';
    ctx.strokeStyle = GOLD;
    ctx.globalAlpha = 0.35;
    ctx.lineWidth = Math.max(5, 7 * L.u);
    ctx.stroke();
    ctx.globalAlpha = 1;
    ctx.lineWidth = Math.max(2, 3 * L.u);
    ctx.stroke();
    ctx.restore();
  }

  drawSliderDynamic('vslide');
  drawSliderDynamic('hslide');
}

function ensureEndStaticCache(now) {
  const sig = `${getBgSig()}|${elapsed}|${moves}|${endRecT}|${endRecM}|${best.time}|${best.moves}|${SFX.muted}`;
  if (endStaticCache && endStaticSig === sig) return endStaticCache;
  const bg = ensureBgCache();
  endStaticCache = makeCacheCanvas(VW, VH, DPR);
  const ectx = endStaticCache.getContext('2d', { alpha: false });
  ectx.setTransform(1, 0, 0, 1, 0, 0);
  ectx.drawImage(bg, 0, 0);
  ectx.setTransform(DPR, 0, 0, DPR, 0, 0);

  const cx = VW / 2;
  const m = Math.min(VW, VH);
  const maxTextW = Math.max(160, VW - insets.l - insets.r - 44);
  const sc = clamp(Math.min(VW * 0.14, VH * 0.072), 20, 60);
  drawCube(cx, Math.max(insets.t + 16 + sc * 2.72, VH * 0.24), sc, -Math.PI / 4, -0.35, now, ectx);
  ectx.save();
  ectx.textAlign = 'center';
  ectx.textBaseline = 'middle';
  ectx.shadowColor = LIME;
  ectx.shadowBlur = 18 * GLOW;
  ectx.fillStyle = LIME;
  ectx.font = 'bold ' + Math.round(clamp(m * 0.065, 20, 46)) + 'px monospace';
  ectx.fillText('CUBE SOLVED', cx, VH * 0.47, maxTextW);
  ectx.shadowBlur = 0;
  const sx = Math.max(VW * 0.16, 80);
  ectx.fillStyle = DIM;
  ectx.font = 'bold ' + Math.round(clamp(m * 0.02, 11, 16)) + 'px monospace';
  ectx.fillText('TIME', cx - sx, VH * 0.56);
  ectx.fillText('MOVES', cx + sx, VH * 0.56);
  ectx.fillStyle = WHITE;
  ectx.font = 'bold ' + Math.round(clamp(m * 0.045, 16, 34)) + 'px monospace';
  ectx.fillText(fmtTime(elapsed), cx - sx, VH * 0.625);
  ectx.fillStyle = LIME;
  ectx.fillText(String(moves), cx + sx, VH * 0.625);
  if (endRecT || endRecM) {
    ectx.shadowColor = GOLD;
    ectx.shadowBlur = 14 * GLOW;
    ectx.fillStyle = GOLD;
    ectx.font = 'bold ' + Math.round(clamp(m * 0.035, 14, 24)) + 'px monospace';
    if (endRecT && endRecM) ectx.fillText('★ DOUBLE NEW RECORD ★', cx, VH * 0.70, maxTextW);
    else if (endRecT) ectx.fillText('★ NEW RECORD — TIME ★', cx, VH * 0.70, maxTextW);
    else ectx.fillText('★ NEW RECORD — MOVES ★', cx, VH * 0.70, maxTextW);
    ectx.shadowBlur = 0;
  }
  if (best.time !== null && best.moves !== null) {
    ectx.fillStyle = DIM;
    ectx.font = 'bold ' + Math.round(clamp(m * 0.018, 10, 14)) + 'px monospace';
    ectx.fillText('BEST  ' + fmtTime(best.time) + '  ·  ' + best.moves + ' MOVES', cx, VH * 0.925, maxTextW);
  }
  ectx.restore();
  drawMuteButtonTo(ectx);

  endStaticSig = sig;
  return endStaticCache;
}

function drawEnd(now) {
  const staticEnd = ensureEndStaticCache(now);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.drawImage(staticEnd, 0, 0);
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0);

  if (blinkOn(now)) {
    const m = Math.min(VW, VH);
    const maxTextW = Math.max(160, VW - insets.l - insets.r - 44);
    ctx.fillStyle = ICE;
    ctx.font = 'bold ' + Math.round(clamp(m * 0.028, 13, 20)) + 'px monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(isCoarse ? 'TAP TO PLAY AGAIN' : 'CLICK OR TAP TO PLAY AGAIN', VW / 2, VH * 0.845, maxTextW);
  }
}

/* ---------------- input ---------------- */
function toLogical(e) {
  return [
    (e.clientX - canvasRect.left) / canvasRect.width * VW,
    (e.clientY - canvasRect.top) / canvasRect.height * VH
  ];
}
function inRect(p, r, pad = L.touchPad) {
  return p[0] >= r.x - pad && p[0] <= r.x + r.w + pad &&
         p[1] >= r.y - pad && p[1] <= r.y + r.h + pad;
}
function rectDist(p, r) {
  const dx = Math.max(r.x - p[0], 0, p[0] - (r.x + r.w));
  const dy = Math.max(r.y - p[1], 0, p[1] - (r.y + r.h));
  return Math.hypot(dx, dy);
}
function hitControl(p, keys) {
  // Pass 1: exact visible bounds (pad = 0)
  for (const k of keys) {
    if (inRect(p, C[k].rect, 0)) return k;
  }
  // Pass 2: nearest control within L.touchPad
  let bestKey = null;
  let bestDist = L.touchPad;
  for (const k of keys) {
    const d = rectDist(p, C[k].rect);
    if (d <= bestDist) {
      bestDist = d;
      bestKey = k;
    }
  }
  return bestKey;
}
function applySliderAt(key, p) {
  const prevDeg = sliderDeg(key);
  const r = C[key].rect;
  const pad = L.knob;
  let t;
  if (key === 'hslide') t = (p[0] - (r.x + pad)) / (r.w - 2 * pad);
  else t = (p[1] - (r.y + pad)) / (r.h - 2 * pad);
  t = Math.max(0, Math.min(1, t));
  const nextDeg = t * 359.999;
  setSliderDeg(key, nextDeg);
  const prevBin = Math.floor(prevDeg / 90);
  const nextBin = Math.floor(((nextDeg % 360) + 360) % 360 / 90);
  if (prevBin !== nextBin) SFX.sliderTick();
}

let activePointerId = null;
let dragKey = null;
let cubeDrag = null;
let viewDrag = null;

function clearDrags() {
  dragKey = null;
  cubeDrag = null;
  viewDrag = null;
  activePointerId = null;
}

canvas.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  if (e.pointerType === 'mouse' && e.button !== 0) return;
  SFX.unlock();
  updateCanvasRect();
  const now = performance.now();
  const p = toLogical(e);

  if (screen === 'title' || screen === 'end') {
    if (hitControl(p, ['mute']) === 'mute') {
      SFX.toggleMute();
      return;
    }
    if (screen === 'title') { startGame(); return; }
    if (now >= endReadyAt) startGame();
    return;
  }

  // Ignore secondary pointers while a drag is active
  if (activePointerId !== null && e.pointerId !== activePointerId) return;

  // 1. Two-pass control hit test (mute, sliders, action buttons) BEFORE committing anim
  const ctrl = hitControl(p, ['mute', 'vslide', 'hslide', 'reset', 'shuffle', 'quit']);
  if (ctrl === 'mute') {
    SFX.toggleMute();
    return;
  }
  if (ctrl === 'vslide' || ctrl === 'hslide') {
    activePointerId = e.pointerId;
    applySliderAt(ctrl, p);
    dragKey = ctrl;
    if (canvas.setPointerCapture) {
      try { canvas.setPointerCapture(e.pointerId); } catch (err) {}
    }
    return;
  }
  if (ctrl) {
    activate(ctrl);
    return;
  }

  // 2. Drain any active/queued animations safely before cube hit-test
  while (anim) {
    commitAnim(now);
    if (screen !== 'play') return;
  }

  // 3. 3D Cube Hit-Test (Direct Slice Drag)
  const hit = hitTestCube(p);
  if (hit) {
    const { s0, tangents } = getFaceTangents(hit.cubie, hit.normal);
    activePointerId = e.pointerId;
    cubeDrag = {
      pointerId: e.pointerId,
      start: p,
      cubie: hit.cubie,
      normal: hit.normal,
      tangents,
      verts: hit.verts,
      triggered: false
    };
    if (canvas.setPointerCapture) {
      try { canvas.setPointerCapture(e.pointerId); } catch (err) {}
    }
    return;
  }

  // 4. Background Drag (Camera View Orbit)
  activePointerId = e.pointerId;
  viewDrag = {
    pointerId: e.pointerId,
    start: p,
    startYaw: yaw,
    startPitch: pitch
  };
  if (canvas.setPointerCapture) {
    try { canvas.setPointerCapture(e.pointerId); } catch (err) {}
  }
});

canvas.addEventListener('pointermove', (e) => {
  if (screen !== 'play') { clearDrags(); setCursor('pointer'); return; }
  if (activePointerId !== null && e.pointerId !== activePointerId) return;
  const p = toLogical(e);

  // Dynamic cursor style when hovering on play screen (skip on touch)
  if (!dragKey && !cubeDrag && !viewDrag) {
    if (e.pointerType === 'touch') return;
    if (hitControl(p, controlKeys)) {
      setCursor('pointer');
    } else if (hitTestCube(p)) {
      setCursor('grab');
    } else {
      setCursor('default');
    }
    return;
  }

  if (dragKey) {
    applySliderAt(dragKey, p);
    return;
  }

  if (cubeDrag && !cubeDrag.triggered) {
    setCursor('grabbing');
    const dx = p[0] - cubeDrag.start[0];
    const dy = p[1] - cubeDrag.start[1];
    const delta = [dx, dy];

    const t0 = cubeDrag.tangents[0];
    const t1 = cubeDrag.tangents[1];

    const proj0 = delta[0] * t0.unitScreen[0] + delta[1] * t0.unitScreen[1];
    const proj1 = delta[0] * t1.unitScreen[0] + delta[1] * t1.unitScreen[1];

    const deadZone = Math.max(12, 14 * L.u);
    if (Math.max(Math.abs(proj0), Math.abs(proj1)) >= deadZone) {
      cubeDrag.triggered = true;

      let chosenT, projVal;
      if (Math.abs(proj0) >= Math.abs(proj1)) {
        chosenT = t0;
        projVal = proj0;
      } else {
        chosenT = t1;
        projVal = proj1;
      }

      const sign = projVal > 0 ? 1 : -1;
      const T_3D = [
        sign * chosenT.vec3D[0],
        sign * chosenT.vec3D[1],
        sign * chosenT.vec3D[2]
      ];

      // Cross product R = Normal x T_3D
      const N = cubeDrag.normal;
      const rx = Math.round(N[1] * T_3D[2] - N[2] * T_3D[1]);
      const ry = Math.round(N[2] * T_3D[0] - N[0] * T_3D[2]);
      const rz = Math.round(N[0] * T_3D[1] - N[1] * T_3D[0]);

      let rotAxis, rotDir;
      if (rx !== 0) { rotAxis = 'x'; rotDir = rx; }
      else if (ry !== 0) { rotAxis = 'y'; rotDir = ry; }
      else { rotAxis = 'z'; rotDir = rz; }

      const layer = cubeDrag.cubie[rotAxis];
      doMove(rotAxis, layer, rotDir);
    }
    return;
  }

  if (viewDrag) {
    const dx = p[0] - viewDrag.start[0];
    const dy = p[1] - viewDrag.start[1];
    const sensX = (Math.PI * 2) / Math.max(VW, 400);
    const sensY = (Math.PI * 2) / Math.max(VH, 400);

    yaw = ((viewDrag.startYaw + dx * sensX) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2);
    pitch = ((viewDrag.startPitch + dy * sensY) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2);
    return;
  }
});

function endPointerDrag(e) {
  if (activePointerId !== null && e && e.pointerId != null && e.pointerId !== activePointerId) return;
  if (canvas.releasePointerCapture && e && e.pointerId != null) {
    try { canvas.releasePointerCapture(e.pointerId); } catch (err) {}
  }
  clearDrags();
  setCursor(screen === 'play' ? 'default' : 'pointer');
}
canvas.addEventListener('pointerup', endPointerDrag);
canvas.addEventListener('pointercancel', endPointerDrag);
window.addEventListener('blur', clearDrags);
window.addEventListener('keydown', (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey || e.repeat) return;
  const k = e.key;
  if (k === 'm' || k === 'M') {
    SFX.unlock();
    SFX.toggleMute();
  } else if (k === 'Enter' || k === ' ') {
    if (screen === 'title') {
      e.preventDefault();
      SFX.unlock();
      startGame();
    } else if (screen === 'end' && performance.now() >= endReadyAt) {
      e.preventDefault();
      SFX.unlock();
      startGame();
    }
  } else if ((k === 'r' || k === 'R') && screen === 'play') {
    SFX.unlock();
    activate('reset');
  } else if (k === 'Escape' && screen === 'play') {
    SFX.unlock();
    activate('quit');
  }
});
canvas.addEventListener('contextmenu', (e) => e.preventDefault());
/* block browser zoom gestures so play feels native */
document.addEventListener('dblclick', (e) => e.preventDefault());
document.addEventListener('gesturestart', (e) => e.preventDefault());

/* ---------------- main loop ---------------- */
function render(now) {
  if (anim && now - anim.start >= anim.dur) commitAnim(now);
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
  if (screen === 'title') drawTitle(now);
  else if (screen === 'play') drawPlay(now);
  else drawEnd(now);
}
function frame(now) {
  render(now);
  requestAnimationFrame(frame);
}
resetCube();
resize();
frame(performance.now());            // draws immediately, then chains rAF

/* test hook (harmless in normal browser use) */
if (typeof window !== 'undefined' && window.__RUBIX_TEST__) {
  window.__rubix = {
    state: () => ({
      VW, VH, portrait, insets, L, C, controlKeys, screen, anim, pending,
      moves, timerOn, elapsed, endReadyAt, endRecT, endRecM, best,
      yaw, pitch, cubeDrag, viewDrag, activePointerId,
      sfx: {
        state: SFX.state,
        muted: SFX.muted,
        eventCount: SFX.eventCount,
        lastEvent: SFX.lastEvent,
        _log: SFX._log
      }
    }),
    setScreen: (s) => { screen = s; },
    startGame,
    activate,
    setSliderDeg,
    sliderDeg,
    DEFAULT_VIEW_DEG,
    DEFAULT_VIEW_RAD,
    draw: () => render(performance.now()),
    cubies,
    resetCube,
    reshuffle,
    doMove,
    commitAnim: () => commitAnim(performance.now()),
    applyMove,
    isSolved,
    hitTestCube,
    getFaceTangents,
    projectPoint,
    getViewQuat,
    pointInPoly,
    hitControl,
    SFX
  };
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    Q, cubies, resetCube, moveQuat, applyMove, isSolved, doMove,
    hitTestCube, getFaceTangents, projectPoint, getViewQuat, pointInPoly,
    FACE_DEFS, L, C, controlKeys, actionKeys, DEFAULT_VIEW_DEG, DEFAULT_VIEW_RAD
  };
}
