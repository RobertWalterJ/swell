// Everything on screen: the title, the HUD, alarms, touch controls, the
// coach and the menu. Two screens: Simple (default: speed, a sail bar, a
// wind widget, where to go) and Instruments, which copies real marine
// electronics (compass tape, wind dial, chartplotter, data bar, autopilot;
// see docs/HUD-SPEC.md).
// No three.js here: main.js hands over plain numbers each frame.

const $ = (id) => document.getElementById(id);
const TAU = Math.PI * 2, D2R = Math.PI / 180;
const NM = 1852;
const wrap180 = (d) => ((((d + 180) % 360) + 360) % 360) - 180;
const wrap360 = (d) => ((d % 360) + 360) % 360;

function fitCanvas(cv) {
  const r = cv.getBoundingClientRect(), dpr = Math.min(devicePixelRatio || 1, 2);
  const w = Math.max(1, Math.round(r.width * dpr)), h = Math.max(1, Math.round(r.height * dpr));
  if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
  const g = cv.getContext('2d');
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { g, w: r.width, h: r.height };
}
const font = (px, w = 600) => `${w} ${px}px Plex, "IBM Plex Sans Condensed", "Arial Narrow", sans-serif`;

export function pointOfSail(twa) {
  const a = Math.abs(twa);
  if (a < 30) return 'In irons';
  if (a < 55) return 'Close-hauled';
  if (a < 75) return 'Close reach';
  if (a < 110) return 'Beam reach';
  if (a < 150) return 'Broad reach';
  return 'Running';
}

// How well the sails are drawing at a true wind angle, 0..1, and what to
// tell the player. Plain words: no sailing jargon on the Simple screen.
export function sailTrim(twa) {
  const a = Math.abs(twa);
  if (a < 30) return [0, 'Into the wind · turn away', 'bad'];
  if (a < 45) return [(a - 30) / 15 * 0.6, 'Too close to the wind · turn away a little', 'warn'];
  if (a < 75) return [0.9, 'Close to the wind · good', ''];
  if (a < 120) return [1, 'Wind on the side · good', ''];
  if (a < 155) return [0.85, 'Wind behind · good', ''];
  return [0.7, 'Wind right behind', ''];
}
const fmtT = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
const fmtD = (m) => (m < 1000 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(1)} km`);

export class UI {
  constructor({ S, save, touch }) {
    this.S = S; this.save = save; this.touch = touch;
    document.body.classList.toggle('touch', touch);
    this.input = { wheel: 0, wheelHeld: false, grabbed: false, sheet: null, steer: 0, move: { x: 0, y: 0 }, run: false, jump: false };
    this.cb = { action() {}, ap() {}, start() {}, sails() {}, speed() {}, run() {}, free() {} };
    this.coachState = { step: this.S.coached ? 9 : 0, steerT: 0, t: 0, last: {}, irons: 0, shownFor: -1 };
    this.hudMode = this.S.hud === 'pro' ? 'pro' : 'simple';
    document.body.classList.toggle('simple', this.hudMode === 'simple');
    this.range = 0.25; // chart range, nm
    this.track = [];
    this.chartData = { coast: null, shoal: null };
    this.frame = 0;
    this.col = {};
    this._toastT = 0;
    this._alarmKey = '';
    this._hintT = 0;
    this._readColours();
    this._wireTop();
    this._wireAP();
    this._wireLog();
    if (touch) this._wireTouch();
    addEventListener('resize', () => { this._dirty = true; });
  }

  on(name, fn) { this.cb[name] = fn; }

  // --- title -------------------------------------------------------------
  progress(f, text) {
    document.querySelector('#load .bar i').style.width = `${Math.round(f * 100)}%`;
    if (text) $('loadT').textContent = text;
  }
  ready() {
    this.progress(1, 'Ready');
    const go = $('go');
    go.disabled = false;
    go.focus({ preventScroll: true });
    const start = () => {
      if (!document.body.classList.contains('title')) return;
      document.body.classList.remove('title');
      removeEventListener('keydown', key);
      if (this.touch) {
        const el = document.documentElement;
        if (el.requestFullscreen && !document.fullscreenElement) el.requestFullscreen({ navigationUI: 'hide' }).catch(() => {});
      }
      this._wake();
      this._showHints();
      this.cb.start();
    };
    const key = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); start(); } };
    go.addEventListener('click', start);
    addEventListener('keydown', key);
  }
  get playing() { return !document.body.classList.contains('title'); }
  async _wake() {
    if (!('wakeLock' in navigator)) return;
    const get = async () => { try { this._lock = await navigator.wakeLock.request('screen'); } catch (e) { /* not allowed */ } };
    await get();
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') get(); });
  }

  // --- feedback ----------------------------------------------------------
  buzz(ms = 12) { if (this.S.haptics !== false && navigator.vibrate) navigator.vibrate(ms); }
  toast(msg) {
    const t = $('toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(this._toastT);
    this._toastT = setTimeout(() => t.classList.remove('show'), 2200);
  }
  _showHints() {
    const h = $('hints');
    if (this.touch || this.S.hints === false) { h.innerHTML = ''; return; }
    h.classList.remove('fade');
    clearTimeout(this._hintT);
    this._hintT = setTimeout(() => h.classList.add('fade'), 9000);
  }

  // --- top bar, chart, HUD toggle ----------------------------------------
  _wireTop() {
    const chart = () => { document.body.classList.toggle('chart-off'); this.S.chartOff = document.body.classList.contains('chart-off'); this.save(); };
    // H and the button cycle: Simple, Instruments, hidden
    const hud = () => {
      const b = document.body;
      if (b.classList.contains('hud-off')) { b.classList.remove('hud-off'); this.setHud('simple'); this.toast('Simple screen'); }
      else if (this.hudMode === 'simple') { this.setHud('pro'); this.toast('Instruments screen'); }
      else { b.classList.add('hud-off'); }
    };
    document.body.classList.toggle('chart-off', !!this.S.chartOff);
    $('chartBtn').addEventListener('click', chart);
    $('hudBtn').addEventListener('click', hud);
    $('logBtn').addEventListener('click', () => this.openLog(true));
    $('chart').addEventListener('click', () => { this.cycleRange(); });
    $('chart').style.pointerEvents = 'auto';
    addEventListener('keydown', (e) => {
      if (!this.playing || e.target.tagName === 'INPUT') return;
      const k = e.key.toLowerCase();
      if (k === 'escape') this.openLog(!document.body.classList.contains('log-open'));
      if (document.body.classList.contains('log-open')) return;
      if (k === 'm' && !e.repeat) chart();
      if (k === 'h' && !e.repeat) hud();
    });
    // a tap anywhere brings a hidden HUD back on touch
    $('view').addEventListener('dblclick', () => document.body.classList.remove('hud-off'));
  }
  setHud(mode) {
    this.hudMode = mode;
    document.body.classList.toggle('simple', mode === 'simple');
    this.S.hud = mode; this.save();
    document.querySelectorAll('[data-hud]').forEach((x) => x.classList.toggle('on', x.dataset.hud === mode));
    this._dirty = true;
  }
  cycleRange() {
    const r = [0.1, 0.25, 0.5, 1, 2];
    this.range = r[(r.indexOf(this.range) + 1) % r.length];
    this._dirty = true;
    this.buzz(8);
  }

  _wireAP() {
    document.querySelectorAll('[data-ap]').forEach((b) => b.addEventListener('click', () => { this.cb.ap(b.dataset.ap); this.buzz(10); }));
    addEventListener('keydown', (e) => {
      if (!this.playing || document.body.classList.contains('log-open') || e.repeat) return;
      const k = e.key;
      if (k === 'p' || k === 'P') this.cb.ap('toggle');
      if (k === 'o' || k === 'O') this.cb.ap('wind');
      if (k === '[' || k === '{') this.cb.ap(e.shiftKey || k === '{' ? '-10' : '-1');
      if (k === ']' || k === '}') this.cb.ap(e.shiftKey || k === '}' ? '10' : '1');
    });
  }

  // --- logbook -----------------------------------------------------------
  _wireLog() {
    $('logClose').addEventListener('click', () => this.openLog(false));
    $('scrim').addEventListener('click', () => this.openLog(false));
    document.querySelectorAll('#tabs button').forEach((b) => b.addEventListener('click', () => {
      document.querySelectorAll('#tabs button').forEach((x) => x.classList.toggle('on', x === b));
      document.querySelectorAll('.page').forEach((p) => p.classList.toggle('on', p.dataset.page === b.dataset.tab));
      $('pages').scrollTop = 0;
    }));
    addEventListener('popstate', () => { if (document.body.classList.contains('log-open')) this.openLog(false, true); });
    document.querySelectorAll('input[type=range]').forEach((r) => r.addEventListener('input', () => this.paintRange(r)));
    // settings
    const q = this.S.quality || 'auto';
    document.querySelectorAll('[data-q]').forEach((b) => {
      b.classList.toggle('on', b.dataset.q === q);
      b.addEventListener('click', () => {
        if (b.dataset.q === (this.S.quality || 'auto')) return;
        this.S.quality = b.dataset.q; this.save(); location.reload();
      });
    });
    const flag = (id, key) => {
      const b = $(id), set = () => b.classList.toggle('on', this.S[key] !== false);
      set();
      b.addEventListener('click', () => { this.S[key] = this.S[key] === false; this.save(); set(); if (key === 'hints') this._showHints(); });
    };
    document.querySelectorAll('[data-hud]').forEach((b) => {
      b.classList.toggle('on', b.dataset.hud === this.hudMode);
      b.addEventListener('click', () => this.setHud(b.dataset.hud));
    });
    const spd = () => document.querySelectorAll('[data-spd]').forEach((x) => x.classList.toggle('on', x.dataset.spd === (this.S.speed || 'arcade')));
    spd();
    document.querySelectorAll('[data-spd]').forEach((b) => b.addEventListener('click', () => { this.S.speed = b.dataset.spd; this.save(); spd(); this.cb.speed(); }));
    $('runBtn').addEventListener('click', () => { this.openLog(false); this.cb.run(); });
    $('freeBtn').addEventListener('click', () => { this.openLog(false); this.cb.free(); });
    $('resAgain').addEventListener('click', () => { $('result').classList.remove('show'); this.cb.run(); });
    $('resFree').addEventListener('click', () => { $('result').classList.remove('show'); this.cb.free(); });
    flag('hapBtn', 'haptics');
    flag('hintBtn', 'hints');
  }
  openLog(open, fromPop = false) {
    const was = document.body.classList.contains('log-open');
    if (open === was) return;
    document.body.classList.toggle('log-open', open);
    if (open) { this.paintRanges(); history.pushState({ log: 1 }, ''); } else if (!fromPop && history.state && history.state.log) history.back();
  }
  paintRange(r) {
    const p = ((+r.value - +r.min) / (+r.max - +r.min)) * 100;
    r.style.setProperty('--p', `${p}%`);
  }
  paintRanges() { document.querySelectorAll('input[type=range]').forEach((r) => this.paintRange(r)); }

  // --- touch controls ----------------------------------------------------
  _wireTouch() {
    // Wheel: turn it by dragging around its hub. It holds its angle.
    const wheel = $('wheel'), LOCK = 270; // degrees of wheel for full rudder
    let last = null, lastTap = 0;
    const ang = (e) => { const r = wheel.getBoundingClientRect(); return Math.atan2(e.clientY - (r.top + r.height / 2), e.clientX - (r.left + r.width / 2)) / D2R; };
    wheel.addEventListener('pointerdown', (e) => {
      wheel.setPointerCapture(e.pointerId);
      last = ang(e);
      this.input.wheelHeld = true; this.input.grabbed = true;
      const now = performance.now();
      if (now - lastTap < 300) { this.input.wheel = 0; this.buzz(15); }
      lastTap = now;
    });
    wheel.addEventListener('pointermove', (e) => {
      if (last === null) return;
      const a = ang(e), d = wrap180(a - last);
      last = a;
      const before = this.input.wheel;
      this.input.wheel = Math.max(-1, Math.min(1, this.input.wheel + d / LOCK));
      if (Math.sign(before) !== Math.sign(this.input.wheel) && before !== 0) this.buzz(6);
    });
    const up = () => { last = null; this.input.wheelHeld = false; };
    wheel.addEventListener('pointerup', up);
    wheel.addEventListener('pointercancel', up);

    // Mainsheet lever: drag up to trim in, down to ease. It holds.
    const lever = $('lever');
    let lv = false;
    const setLv = (e) => {
      const tr = lever.querySelector('.track').getBoundingClientRect();
      this.input.sheet = Math.max(0, Math.min(1, 1 - (e.clientY - tr.top) / tr.height));
    };
    lever.addEventListener('pointerdown', (e) => { lever.setPointerCapture(e.pointerId); lv = true; setLv(e); this.buzz(6); });
    lever.addEventListener('pointermove', (e) => { if (lv) setLv(e); });
    const lup = () => { lv = false; };
    lever.addEventListener('pointerup', lup);
    lever.addEventListener('pointercancel', lup);

    // Floating stick for walking: appears under the thumb.
    const zone = $('stickZone'), stick = $('stick'), knob = stick.querySelector('i');
    let o = null;
    zone.addEventListener('pointerdown', (e) => {
      zone.setPointerCapture(e.pointerId);
      const r = zone.getBoundingClientRect();
      o = { x: e.clientX, y: e.clientY };
      stick.style.left = `${e.clientX - r.left}px`; stick.style.top = `${e.clientY - r.top}px`;
      stick.classList.add('on');
      $('stickHint').style.opacity = 0;
    });
    zone.addEventListener('pointermove', (e) => {
      if (!o) return;
      let dx = e.clientX - o.x, dy = e.clientY - o.y;
      const l = Math.hypot(dx, dy), R = 52;
      if (l > R) { dx *= R / l; dy *= R / l; }
      knob.style.transform = `translate(${dx}px, ${dy}px)`;
      this.input.move.x = dx / R; this.input.move.y = -dy / R;
      this.input.run = l > R * 1.25;
    });
    const sup = () => { o = null; stick.classList.remove('on'); knob.style.transform = ''; this.input.move.x = this.input.move.y = 0; this.input.run = false; };
    zone.addEventListener('pointerup', sup);
    zone.addEventListener('pointercancel', sup);

    const jump = $('jumpT');
    jump.addEventListener('pointerdown', (e) => { e.preventDefault(); this.input.jump = true; jump.classList.add('on'); });
    const jup = () => { this.input.jump = false; jump.classList.remove('on'); };
    jump.addEventListener('pointerup', jup);
    jump.addEventListener('pointercancel', jup);
    jump.addEventListener('pointerleave', jup);
    $('actT').addEventListener('click', () => { this.cb.action(); this.buzz(15); });

    // Simple screen: hold an arrow to turn; let go and the rudder centres.
    const held = new Map();
    const steerBtn = (id, dir) => {
      const b = $(id);
      b.addEventListener('pointerdown', (e) => { e.preventDefault(); b.setPointerCapture(e.pointerId); held.set(id, dir); b.classList.add('on'); this.input.grabbed = true; this.buzz(6); sync(); });
      const off = () => { held.delete(id); b.classList.remove('on'); sync(); };
      b.addEventListener('pointerup', off); b.addEventListener('pointercancel', off); b.addEventListener('lostpointercapture', off);
    };
    const sync = () => { let v = 0; for (const d of held.values()) v += d; this.input.steer = Math.max(-1, Math.min(1, v)); };
    steerBtn('steerL', -1); steerBtn('steerR', 1);
    $('sailT').addEventListener('click', () => { this.cb.sails(); this.buzz(10); });
  }

  // --- chart data --------------------------------------------------------
  setIsland(coast, shoal) { this.chartData.coast = coast; this.chartData.shoal = shoal; }

  // --- course feedback ---------------------------------------------------
  finished(t, best, isBest) {
    $('resT').textContent = fmtT(t);
    $('resB').textContent = isBest ? 'New best time' : `Best ${fmtT(best)}`;
    $('result').classList.add('show');
    this.buzz([20, 40, 20, 40, 60]);
  }
  hideResult() { $('result').classList.remove('show'); }

  // Coach: one short tip at a time, until the player has done the thing.
  _coach(d) {
    const c = this.coachState, el = $('coach');
    const dt = 1 / 10; // called every 6 frames
    c.t += dt;
    let msg = '';
    const steerTxt = this.touch ? 'Hold the <b>arrows</b> in the bottom corners to steer.' : 'Steer with <b>A</b> and <b>D</b>.';
    const atHelm = d.mode === 'helm' && !document.body.classList.contains('log-open');
    if (atHelm && c.step === 0) {
      msg = `${steerTxt} There's no engine: the wind fills the sails for you.`;
      if (d.steering) c.steerT += dt;
      if (c.steerT > 1.2) { c.step = 1; c.t = 0; }
    } else if (atHelm && c.step === 1) {
      msg = d.course && d.course.state === 'running' ? `Follow the <b>gold light</b> to buoy ${d.course.index + 1}. Watch the bar under your speed: keep it full.` : 'Watch the bar under your speed: keep it full by keeping the wind off the bow.';
      if (c.t > 9) { c.step = 9; this.S.coached = true; this.save(); }
    } else if (atHelm) {
      // tips when they are needed, not more than once every 40 s each
      const can = (k) => !(c.last[k] > c.t - 40);
      if (Math.abs(d.twa) < 35 && d.bsp < 3 && d.tws > 3) c.irons += dt; else c.irons = 0;
      if (c.irons > 2.5 && can('irons')) { c.last.irons = c.t; c.cur = 'irons'; c.until = c.t + 7; }
      const cr = d.course;
      if (cr && cr.state === 'running' && cr.upwind && cr.index !== c.shownFor && can('tack')) {
        c.shownFor = cr.index; c.last.tack = c.t; c.cur = 'tack'; c.until = c.t + 9;
      }
      if (c.cur && c.t < c.until) {
        msg = c.cur === 'irons'
          ? "You're pointing into the wind, so the sails can't fill. <b>Turn away</b> until the bar fills."
          : 'This buoy is <b>upwind</b>. You can\'t sail straight at it: zig-zag, about 50° off the wind each way.';
      } else c.cur = null;
    }
    if (el._m !== msg) { if (msg) el.innerHTML = msg; el._m = msg; el.classList.toggle('show', !!msg); }
  }

  // The marker over the next buoy, every frame so it stays glued to it.
  _waypoint(d) {
    const el = $('wp'), w = d.wp;
    const on = !!w && d.course && d.course.state === 'running' && !document.body.classList.contains('hud-off');
    el.classList.toggle('off', !on);
    if (!on) return;
    const W = innerWidth, H = innerHeight, pad = 46;
    let x = w.sx, y = w.sy, edge = false;
    if (w.behind || x < pad || x > W - pad) {
      // off screen: pin it to the side to turn toward, arrow pointing there
      const right = w.behind ? x < W / 2 : x > W / 2;
      x = right ? W - pad - 10 : pad + 10;
      y = w.behind ? H * 0.45 : Math.max(H * 0.25, Math.min(H * 0.62, y));
      edge = true;
      el.querySelector('.ar').style.transform = right ? 'none' : 'rotate(180deg)';
    } else y = Math.max(pad + 70, Math.min(H - pad, y));
    el.classList.toggle('edge', edge);
    el.style.left = `${x}px`; el.style.top = `${y}px`;
    const txt = `${d.course.index + 1} · ${fmtD(d.course.dist)}`;
    const tag = el.querySelector('.tag');
    if (tag._t !== txt) { tag.textContent = txt; tag._t = txt; }
  }

  _readColours() {
    const cs = getComputedStyle(document.body);
    for (const k of ['ink', 'dim', 'faint', 'line', 'line-hi', 'port', 'stbd', 'amber', 'tw', 'ap']) this.col[k] = cs.getPropertyValue(`--${k}`).trim();
  }

  // --- per frame ---------------------------------------------------------
  // d: { mode, status, action, ap: {mode, target, twa}, hdg, bsp, depth, tws,
  //      twa, awa, aws, heel, sea, sail, rudder, aground, night, pos: {x,z},
  //      targets: [{name, x, z, cog, sog, len, cpa, tcpa, bearing, range}],
  //      island: {x, z, bearing, range} | null }
  update(d) {
    this.frame++;
    // instrument damping, as real displays do: no flicker with every wave
    const sm = this.sm || (this.sm = { ...d });
    const k = 0.12, ka = (a, b) => a + wrap180(b - a) * k;
    sm.bsp += (d.bsp - sm.bsp) * k; sm.aws += (d.aws - sm.aws) * k; sm.heel += (d.heel - sm.heel) * k;
    sm.awa = wrap180(ka(sm.awa, d.awa)); sm.twa = wrap180(ka(sm.twa, d.twa)); sm.hdg = wrap360(ka(sm.hdg, d.hdg));
    d = { ...d, bsp: sm.bsp, aws: sm.aws, heel: sm.heel, awa: sm.awa, twa: sm.twa, hdg: sm.hdg };
    const b = document.body;
    if (b.classList.contains('night') !== d.night) { b.classList.toggle('night', d.night); this._readColours(); }
    b.classList.toggle('foot', d.mode !== 'helm');
    b.classList.toggle('ap-on', d.ap.mode !== 'stby');
    // track breadcrumbs every ~2 s
    if (this.frame % 120 === 0) {
      const t = this.track, l = t[t.length - 1];
      if (!l || Math.hypot(l.x - d.pos.x, l.z - d.pos.z) > 4) { t.push({ x: d.pos.x, z: d.pos.z }); if (t.length > 240) t.shift(); }
    }
    if (this.frame % 2 === 0) { this._tape(d); this._dial(d); }
    if (this.frame % 3 === 0) this._chart(d);
    if (this.touch && this.hudMode === 'pro' && this.frame % 2 === 0) this._wheel(d);
    if (this.frame % 6 === 0) { this._text(d); this._coach(d); }
    this._waypoint(d);
  }

  _text(d) {
    // mode chip
    const chip = $('mode');
    let txt;
    if (d.mode === 'helm') {
      if (d.ap.mode === 'auto') txt = `Autopilot <b>${String(Math.round(d.ap.target)).padStart(3, '0')}°</b>`;
      else if (d.ap.mode === 'wind') txt = `Wind vane <b>${Math.abs(Math.round(d.ap.twa))}° ${d.ap.twa >= 0 ? 'S' : 'P'}</b>`;
      else txt = this.hudMode === 'simple' ? 'At the wheel' : 'Hand steering';
    } else txt = d.status;
    if (chip._t !== txt) { chip.querySelector('span').innerHTML = txt; chip._t = txt; }
    chip.classList.toggle('ap', d.mode === 'helm' && d.ap.mode !== 'stby');
    document.querySelectorAll('[data-ap]').forEach((k) => k.classList.toggle('on', k.dataset.ap === d.ap.mode));

    // data bar
    const set = (id, html) => { const e = $(id); if (e._h !== html) { e.innerHTML = html; e._h = html; } };
    set('dBsp', `${d.bsp.toFixed(1)}<small>kn</small>`);
    const shallow = d.depth !== null && d.depth < 2;
    set('dDepth', d.depth === null ? '<span style="color:var(--faint)">---</span>' : `${d.depth < 10 ? d.depth.toFixed(1) : Math.round(d.depth)}<small>m</small>`);
    $('dDepthC').classList.toggle('warn', shallow);
    set('dHdg', `${String(Math.round(d.hdg) % 360).padStart(3, '0')}°`);
    set('dTws', `${Math.round(d.tws)}<small>kn</small>`);
    set('dHeel', `${Math.round(Math.abs(d.heel))}°`);
    set('dSea', `${d.sea.toFixed(1)}<small>m</small>`);
    const rm = $('rudM');
    if (rm) rm.style.left = `${50 + d.rudder * 46}%`;
    const sm = $('sheetM');
    if (sm) sm.style.setProperty('--p', `${Math.round(d.sail * 100)}%`);
    if (this.touch) {
      const lv = $('lever');
      const v = this.input.sheet !== null ? this.input.sheet : d.sail;
      lv.querySelector('.fill').style.height = `${v * 100}%`;
      lv.querySelector('.knob').style.top = `${34 + (1 - v) * (lv.clientHeight - 60)}px`;
      lv.querySelector('.lv').textContent = `${Math.round(v * 100)}%`;
    }

    // point of sail
    const pos = $('pos'), ps = pointOfSail(d.twa);
    const [eff, words, lvl] = sailTrim(d.twa);
    if (this.hudMode === 'simple') {
      pos.textContent = 'Wind';
      pos.style.color = this.col.dim;
    } else {
      pos.textContent = ps;
      pos.style.color = ps === 'In irons' ? this.col.amber : this.col.dim;
    }

    // Simple screen: speed, how well the sails draw, in words
    set('smSpd', d.bsp.toFixed(1));
    const fill = $('smFill'), sails = d.sail;
    const shown = sails < 0.05 ? 0 : eff * Math.max(sails, 0.15);
    fill.style.width = `${Math.round(shown * 100)}%`;
    fill.style.background = sails < 0.05 ? this.col.dim : lvl === 'bad' ? this.col.port : lvl === 'warn' ? this.col.amber : this.col.stbd;
    set('smTxt', sails < 0.05 ? (this.touch ? 'Sails down · tap Sails to raise' : 'Sails down · press W to raise') : sails < 0.6 && lvl === '' ? `Half sail · ${words.split(' · ')[0].toLowerCase()}` : words);
    if (this.touch) {
      const tgt = this.input.sheet !== null ? this.input.sheet : sails;
      const sb = $('sailT').querySelector('b'), lab = tgt < 0.05 ? 'Down' : tgt < 0.75 ? 'Half' : 'Full';
      if (sb.textContent !== lab) sb.textContent = lab;
    }

    set('chRange', this.hudMode === 'simple' ? `Map · ${Math.round(this.range * NM / 10) * 10} m` : `${this.range} nm`);
    set('chMode', this.hudMode === 'simple' ? (this.touch ? '' : 'Tap to zoom') : 'Course up');

    // the objective
    const ob = $('obj'), cr = d.course;
    let oh = '';
    if (cr && cr.state === 'running') oh = `<span>Island Run</span><span class="sep"></span><span>Buoy <b>${cr.index + 1}</b> of ${cr.n}</span><span class="sep"></span><span class="num">${fmtD(cr.dist)}</span><span class="sep"></span><span class="num">${fmtT(cr.t)}</span>`;
    else if (cr && cr.state === 'done') oh = `<span>Island Run</span><span class="sep"></span><span>Finished <b class="num">${fmtT(cr.t)}</b></span>`;
    if (ob._h !== oh) { ob.innerHTML = oh; ob._h = oh; }
    ob.classList.toggle('off', !oh);

    // prompt and action button
    const pr = $('prompt');
    const showPrompt = !!d.action && d.mode !== 'helm';
    if (showPrompt) pr.querySelector('span').textContent = d.action;
    pr.classList.toggle('show', showPrompt && !this.touch);
    const act = $('actT');
    if (act) {
      act.textContent = d.mode === 'helm' ? 'Let go' : d.action === 'Climb aboard' ? 'Climb' : d.action ? 'Helm' : '·';
      act.disabled = !d.action;
    }

    // key hints at the helm
    const h = $('hints');
    if (!this.touch && this.S.hints !== false) {
      const want = d.mode !== 'helm'
        ? '<span><kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd>walk</span><span><kbd>Shift</kbd>run</span><span><kbd>Space</kbd>jump</span><span><kbd>Esc</kbd>menu</span>'
        : this.hudMode === 'simple'
          ? '<span><kbd>A</kbd><kbd>D</kbd>steer</span><span><kbd>W</kbd><kbd>S</kbd>sails up, down</span><span><kbd>E</kbd>leave the wheel</span><span><kbd>H</kbd>instruments</span><span><kbd>Esc</kbd>menu</span>'
          : '<span><kbd>A</kbd><kbd>D</kbd>steer</span><span><kbd>W</kbd><kbd>S</kbd>sheet</span><span><kbd>P</kbd>autopilot</span><span><kbd>[</kbd><kbd>]</kbd>adjust</span><span><kbd>E</kbd>leave helm</span><span><kbd>M</kbd>chart</span><span><kbd>Esc</kbd>menu</span>';
      if (h._h !== want) { h.innerHTML = want; h._h = want; this._showHints(); }
    }

    // alarms
    const al = [];
    const simple = this.hudMode === 'simple';
    if (d.aground) al.push(['red', simple ? 'Run aground · steer for deep water' : 'Aground']);
    else if (shallow) al.push(['', simple ? 'Shallow water' : `Shallow ${d.depth.toFixed(1)} m`]);
    if (!simple && d.mode === 'helm' && Math.abs(d.twa) < 28 && d.tws > 3) al.push(['', 'In irons · bear away']);
    if (simple) for (const t of d.targets) {
      if (t.cpa < 0.12 * NM && t.tcpa > 0 && t.tcpa < 240) al.push(['red', 'Ship on a collision course']);
    }
    else for (const t of d.targets) {
      if (t.cpa < 0.15 * NM && t.tcpa > 0 && t.tcpa < 600) al.push(['red', `AIS ${t.name} · CPA ${(t.cpa / NM).toFixed(2)} nm in ${Math.max(1, Math.round(t.tcpa / 60))} min`]);
    }
    const key = al.map((a) => a[1].replace(/[\d.]+/g, '')).join('|');
    const box = $('alarms');
    if (key !== this._alarmKey) {
      if (al.length > (this._alarmN || 0)) this.buzz([30, 60, 30]);
      this._alarmKey = key; this._alarmN = al.length;
    }
    const html = al.map(([c, t]) => `<div class="chip alarm ${c}"><i></i><span>${t}</span></div>`).join('');
    if (box._h !== html) { box.innerHTML = html; box._h = html; }
    $('edge').classList.toggle('on', !!d.aground || (shallow && d.depth < 1));
  }

  // compass tape: heading in the middle, wind, autopilot bug, island, AIS
  _tape(d) {
    const { g, w, h } = fitCanvas($('tape').querySelector('canvas'));
    const C = this.col, span = w > 420 ? 110 : 90, ppd = w / span, cx = w / 2;
    g.clearRect(0, 0, w, h);
    const x = (brg) => cx + wrap180(brg - d.hdg) * ppd;
    g.lineWidth = 1;
    for (let a = Math.floor((d.hdg - span / 2) / 5) * 5; a <= d.hdg + span / 2; a += 5) {
      const px = x(a), A = wrap360(a), major = A % 30 === 0, mid = A % 10 === 0;
      g.strokeStyle = major ? C.ink : C.dim;
      g.globalAlpha = major ? 0.9 : mid ? 0.55 : 0.3;
      g.beginPath(); g.moveTo(px, h); g.lineTo(px, h - (major ? 12 : mid ? 8 : 5)); g.stroke();
      if (major && px > 14 && px < w - 14) {
        const card = { 0: 'N', 90: 'E', 180: 'S', 270: 'W' }[A];
        g.globalAlpha = card ? 1 : 0.75;
        g.fillStyle = card ? C.ink : C.dim;
        g.font = font(card ? 15 : 12, card ? 700 : 600);
        g.textAlign = 'center';
        g.fillText(card || String(A).padStart(3, '0'), px, h - 17);
      }
    }
    g.globalAlpha = 1;
    // markers along the top edge
    const mark = (brg, color, label, shape) => {
      const px = x(brg);
      if (px < 8 || px > w - 8) {
        // off the tape: an arrow at the edge
        const side = wrap180(brg - d.hdg) < 0 ? 8 : w - 8;
        g.fillStyle = color; g.beginPath();
        const s = side < cx ? -1 : 1;
        g.moveTo(side + s * 4, 9); g.lineTo(side - s * 3, 4); g.lineTo(side - s * 3, 14); g.fill();
        return;
      }
      g.fillStyle = color; g.strokeStyle = color;
      g.beginPath();
      if (shape === 'down') { g.moveTo(px - 6, 2); g.lineTo(px + 6, 2); g.lineTo(px, 11); g.fill(); }
      else if (shape === 'bug') { g.rect(px - 7, 1, 14, 5); g.moveTo(px - 4, 6); g.lineTo(px + 4, 6); g.lineTo(px, 11); g.fill(); }
      else if (shape === 'ais') { g.lineWidth = 1.6; g.moveTo(px, 2); g.lineTo(px + 5, 12); g.lineTo(px - 5, 12); g.closePath(); g.stroke(); }
      else { g.arc(px, 7, 4, 0, TAU); g.fill(); }
      if (label) { g.font = font(9, 700); g.textAlign = 'left'; g.fillText(label, px + 8, 10); }
    };
    if (d.island && this.hudMode !== 'simple') mark(d.island.bearing, '#d9c38a', `${(d.island.range / NM).toFixed(2)}`, 'dot');
    if (d.course && d.course.state === 'running') mark(d.course.bearing, '#ffd25a', String(d.course.index + 1), 'dot');
    for (const t of d.targets) mark(t.bearing, C.stbd, '', 'ais');
    mark(d.twd, C.tw, 'TW', 'down');
    if (d.mode === 'helm' && d.ap.mode !== 'stby') mark(d.ap.target, C.ap, '', 'bug');
    // lubber box
    const bw = 54, bh = 21;
    g.fillStyle = 'rgba(0,0,0,0.6)';
    g.strokeStyle = C.ink; g.lineWidth = 1.2;
    g.beginPath(); g.roundRect(cx - bw / 2, 2, bw, bh, 5); g.fill(); g.stroke();
    g.fillStyle = C.ink; g.font = font(15, 700); g.textAlign = 'center';
    g.fillText(`${String(Math.round(wrap360(d.hdg)) % 360).padStart(3, '0')}°`, cx, 18);
    g.beginPath(); g.moveTo(cx, h); g.lineTo(cx - 5, h - 8); g.lineTo(cx + 5, h - 8); g.fill();
  }

  // Simple wind widget: the ship from above, the wind as a big arrow, and
  // the no-go zone in red ahead of the bow.
  _windSimple(d) {
    const { g, w } = fitCanvas($('dial').querySelector('canvas'));
    const C = this.col, c = w / 2, R = w / 2 - 2;
    g.clearRect(0, 0, w, w);
    g.fillStyle = 'rgba(4,10,13,0.88)'; g.beginPath(); g.arc(c, c, R, 0, TAU); g.fill();
    g.strokeStyle = C.line; g.lineWidth = 1; g.stroke();
    const P = (deg, r) => [c + Math.sin(deg * D2R) * r, c - Math.cos(deg * D2R) * r];
    // no-go zone: within 30 degrees either side of the bow
    const bad = Math.abs(d.twa) < 35;
    g.fillStyle = bad ? 'rgba(229,72,77,0.45)' : 'rgba(229,72,77,0.18)';
    g.beginPath(); g.moveTo(c, c); g.arc(c, c, R * 0.94, (-30 - 90) * D2R, (30 - 90) * D2R); g.closePath(); g.fill();
    g.fillStyle = bad ? '#ffb3b5' : 'rgba(255,179,181,0.7)'; g.font = font(Math.max(8, R * 0.12), 700); g.textAlign = 'center'; g.textBaseline = 'middle';
    { const [lx, ly] = P(0, R * 0.72); g.fillText('NO GO', lx, ly); }
    // the ship
    const s = R * 0.34;
    g.fillStyle = C.ink; g.globalAlpha = 0.9;
    g.beginPath(); g.moveTo(c, c - s); g.bezierCurveTo(c + s * 0.5, c - s * 0.4, c + s * 0.42, c + s * 0.6, c + s * 0.3, c + s * 0.9);
    g.lineTo(c - s * 0.3, c + s * 0.9); g.bezierCurveTo(c - s * 0.42, c + s * 0.6, c - s * 0.5, c - s * 0.4, c, c - s); g.fill();
    g.globalAlpha = 1;
    // wind arrow: comes in from the rim, pointing at the ship
    const a = d.twa;
    const [x0, y0] = P(a, R * 0.95), [x1, y1] = P(a, R * 0.5);
    g.strokeStyle = C.tw; g.fillStyle = C.tw; g.lineWidth = Math.max(3, R * 0.07); g.lineCap = 'round';
    g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke();
    const [ha, hb] = [P(a + 13, R * 0.62), P(a - 13, R * 0.62)];
    const [hx, hy] = P(a, R * 0.42);
    g.beginPath(); g.moveTo(hx, hy); g.lineTo(ha[0], ha[1]); g.lineTo(hb[0], hb[1]); g.closePath(); g.fill();
    g.lineCap = 'butt';
    // next buoy on the rim
    if (d.course && d.course.state === 'running') {
      const rb = wrap180(d.course.bearing - d.hdg);
      const [bx, by] = P(rb, R * 0.86);
      g.fillStyle = '#ffd25a'; g.beginPath(); g.arc(bx, by, Math.max(4, R * 0.07), 0, TAU); g.fill();
      g.fillStyle = '#0a1418'; g.font = font(Math.max(7, R * 0.09), 700); g.fillText(String(d.course.index + 1), bx, by + 0.5);
    }
  }

  // analogue wind instrument
  _dial(d) {
    if (this.hudMode === 'simple') return this._windSimple(d);
    const { g, w } = fitCanvas($('dial').querySelector('canvas'));
    const C = this.col, c = w / 2, R = w / 2 - 2;
    g.clearRect(0, 0, w, w);
    const face = g.createRadialGradient(c, c * 0.8, R * 0.1, c, c, R);
    face.addColorStop(0, 'rgba(22,34,40,0.95)'); face.addColorStop(1, 'rgba(4,8,10,0.95)');
    g.fillStyle = face; g.beginPath(); g.arc(c, c, R, 0, TAU); g.fill();
    g.strokeStyle = C['line-hi']; g.lineWidth = 1; g.stroke();
    const P = (deg, r) => [c + Math.sin(deg * D2R) * r, c - Math.cos(deg * D2R) * r];
    // close-hauled sectors and the no-go zone
    const band = (a0, a1, color, r0, r1) => {
      g.fillStyle = color; g.beginPath();
      g.arc(c, c, r1, (a0 - 90) * D2R, (a1 - 90) * D2R);
      g.arc(c, c, r0, (a1 - 90) * D2R, (a0 - 90) * D2R, true);
      g.fill();
    };
    band(-30, 30, 'rgba(255,255,255,0.05)', R * 0.3, R * 0.86);
    band(-60, -20, C.port, R * 0.8, R * 0.88);
    band(20, 60, C.stbd, R * 0.8, R * 0.88);
    band(-160, -110, 'rgba(229,72,77,0.25)', R * 0.84, R * 0.88);
    band(110, 160, 'rgba(61,214,140,0.25)', R * 0.84, R * 0.88);
    // ticks and labels, 0 to 180 each side
    g.strokeStyle = C.ink; g.fillStyle = C.dim; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.font = font(Math.max(8, R * 0.11), 600);
    for (let a = -170; a <= 180; a += 10) {
      const major = a % 30 === 0;
      const [x0, y0] = P(a, R * (major ? 0.9 : 0.93)), [x1, y1] = P(a, R * 0.98);
      g.globalAlpha = major ? 0.9 : 0.45; g.lineWidth = major ? 1.6 : 1;
      g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke();
      if (major && a !== 0 && Math.abs(a) !== 180 && R > 70) { g.globalAlpha = 0.8; const [lx, ly] = P(a, R * 0.71); g.fillText(String(Math.abs(a)), lx, ly); }
    }
    g.globalAlpha = 1;
    // the boat, from above
    g.strokeStyle = C.dim; g.lineWidth = 1.2; g.globalAlpha = 0.55;
    const s = R * 0.3;
    g.beginPath(); g.moveTo(c, c - s); g.bezierCurveTo(c + s * 0.5, c - s * 0.4, c + s * 0.42, c + s * 0.6, c + s * 0.3, c + s * 0.9);
    g.lineTo(c - s * 0.3, c + s * 0.9); g.bezierCurveTo(c - s * 0.42, c + s * 0.6, c - s * 0.5, c - s * 0.4, c, c - s); g.stroke();
    g.globalAlpha = 1;
    // true wind marker on the rim
    const tw = d.twa;
    { const [x, y] = P(tw, R * 0.99), [xa, ya] = P(tw - 6, R * 0.82), [xb, yb] = P(tw + 6, R * 0.82);
      g.fillStyle = C.tw; g.beginPath(); g.moveTo(x, y); g.lineTo(xa, ya); g.lineTo(xb, yb); g.fill(); }
    // apparent wind needle
    const a = d.awa;
    const [tx, ty] = P(a, R * 0.84), [bx1, by1] = P(a + 90, R * 0.035), [bx2, by2] = P(a - 90, R * 0.035), [tlx, tly] = P(a + 180, R * 0.22);
    g.fillStyle = C.ink; g.shadowColor = 'rgba(0,0,0,0.6)'; g.shadowBlur = 4;
    g.beginPath(); g.moveTo(tx, ty); g.lineTo(bx1, by1); g.lineTo(tlx, tly); g.lineTo(bx2, by2); g.closePath(); g.fill();
    g.shadowBlur = 0;
    // apparent wind speed in the middle
    g.fillStyle = 'rgba(4,8,10,0.85)'; g.beginPath(); g.arc(c, c, R * 0.2, 0, TAU); g.fill();
    g.fillStyle = C.ink; g.font = font(R * 0.2, 700); g.fillText(d.aws.toFixed(d.aws < 10 ? 1 : 0), c, c - R * 0.02);
    g.fillStyle = C.dim; g.font = font(Math.max(7, R * 0.075), 600); g.fillText('AWS KN', c, c + R * 0.12);
  }

  // course-up chartplotter with AIS
  _chart(d) {
    const { g, w } = fitCanvas($('chart').querySelector('canvas'));
    const C = this.col, c = w / 2, night = document.body.classList.contains('night');
    const scale = (w / 2) / (this.range * NM); // px per metre
    const h = d.heading; // radians, world atan2(z, x)
    const fx = Math.cos(h), fz = Math.sin(h);
    const S = (x, z) => { const dx = x - d.pos.x, dz = z - d.pos.z; return [c + (dx * -fz + dz * fx) * scale, c - (dx * fx + dz * fz) * scale]; };
    g.fillStyle = night ? '#080303' : '#0b2230';
    g.fillRect(0, 0, w, w);
    const poly = (pts, fill, stroke) => {
      if (!pts) return;
      g.beginPath();
      pts.forEach((p, i) => { const [x, y] = S(p[0], p[1]); i ? g.lineTo(x, y) : g.moveTo(x, y); });
      g.closePath();
      if (fill) { g.fillStyle = fill; g.fill(); }
      if (stroke) { g.strokeStyle = stroke; g.lineWidth = 1; g.stroke(); }
    };
    if (d.island) {
      poly(this.chartData.shoal, night ? '#1d0806' : '#1f5770', night ? '#40140f' : '#3f86a3');
      poly(this.chartData.coast, night ? '#3a120d' : '#c9b47e', night ? '#6a231d' : '#8f7a48');
    }
    // course buoys: the next one large and gold
    if (d.course && d.course.state === 'running') {
      d.course.marks.forEach((m, i) => {
        if (i < d.course.index) return;
        const [x, y] = S(m.x, m.z), cur = i === d.course.index;
        g.fillStyle = cur ? '#ffd25a' : 'rgba(255,210,90,0.45)';
        g.beginPath(); g.arc(x, y, cur ? 6 : 3.5, 0, TAU); g.fill();
        if (cur) { g.fillStyle = '#0a1418'; g.font = font(9, 700); g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(String(i + 1), x, y + 0.5); g.textBaseline = 'alphabetic'; }
      });
    }
    // range ring
    g.strokeStyle = C.line; g.lineWidth = 1; g.setLineDash([3, 4]);
    g.beginPath(); g.arc(c, c, w / 4, 0, TAU); g.stroke(); g.setLineDash([]);
    g.fillStyle = C.faint; g.font = font(9, 600); g.textAlign = 'left'; g.fillText(this.hudMode === 'simple' ? `${Math.round(this.range * NM / 20) * 10}` : `${this.range / 2}`, c + w / 4 + 2, c - 3);
    // track
    if (this.track.length > 1) {
      g.strokeStyle = night ? 'rgba(255,90,74,0.5)' : 'rgba(255,255,255,0.45)'; g.lineWidth = 1.2; g.setLineDash([2, 3]);
      g.beginPath();
      this.track.forEach((p, i) => { const [x, y] = S(p.x, p.z); i ? g.lineTo(x, y) : g.moveTo(x, y); });
      const [ox, oy] = S(d.pos.x, d.pos.z); g.lineTo(ox, oy);
      g.stroke(); g.setLineDash([]);
    }
    // AIS targets: a triangle along its course, a 6-minute vector, the CPA
    for (const t of d.targets) {
      const [x, y] = S(t.x, t.z);
      const ang = t.cogRad - h; // course relative to ours: 0 is straight up the screen
      const danger = t.cpa < 0.15 * NM && t.tcpa > 0 && t.tcpa < 600;
      const col = danger ? C.port : C.stbd;
      const len = Math.max(7, t.len * scale);
      g.save(); g.translate(x, y); g.rotate(ang);
      g.strokeStyle = col; g.lineWidth = 1.6;
      g.beginPath(); g.moveTo(0, -len / 2); g.lineTo(len * 0.18 + 3, len / 2); g.lineTo(-len * 0.18 - 3, len / 2); g.closePath(); g.stroke();
      g.setLineDash([3, 3]); g.beginPath(); g.moveTo(0, -len / 2); g.lineTo(0, -len / 2 - t.sog * 360 * scale); g.stroke(); g.setLineDash([]);
      g.restore();
      if (danger) {
        const px = t.x + t.vx * t.tcpa, pz = t.z + t.vz * t.tcpa;
        const [cx2, cy2] = S(px, pz);
        g.strokeStyle = C.port; g.beginPath(); g.arc(cx2, cy2, 4, 0, TAU); g.stroke();
      }
      if (x > -20 && x < w + 20 && y > -20 && y < w + 20) {
        g.fillStyle = col; g.font = font(9, 700); g.textAlign = 'left';
        g.fillText(t.short, Math.min(x + 8, w - 50), Math.max(y - 6, 10));
      }
    }
    // own ship
    g.fillStyle = C.ink;
    g.beginPath(); g.moveTo(c, c - 8); g.lineTo(c + 5, c + 6); g.lineTo(c, c + 3); g.lineTo(c - 5, c + 6); g.closePath(); g.fill();
    g.strokeStyle = C.ink; g.globalAlpha = 0.6; g.lineWidth = 1;
    g.beginPath(); g.moveTo(c, c - 8); g.lineTo(c, 0); g.stroke(); g.globalAlpha = 1;
    // north arrow (north is world -z)
    const nx = w - 14, ny = 14;
    g.save(); g.translate(nx, ny); g.rotate(Math.atan2(-fx, -fz));
    g.fillStyle = C.ink; g.beginPath(); g.moveTo(0, -8); g.lineTo(4, 5); g.lineTo(0, 2); g.lineTo(-4, 5); g.closePath(); g.fill();
    g.restore();
    g.fillStyle = C.dim; g.font = font(8, 700); g.textAlign = 'center'; g.fillText('N', nx, ny + 15);
  }

  // the wheel on touch screens
  _wheel(d) {
    const { g, w } = fitCanvas($('wheel').querySelector('canvas'));
    const c = w / 2, R = w / 2 - 6, C = this.col;
    g.clearRect(0, 0, w, w);
    const ang = (this.input.wheelHeld || d.ap.mode === 'stby' ? this.input.wheel : d.rudder) * 270 * D2R;
    if (!this.input.wheelHeld && d.ap.mode !== 'stby') this.input.wheel = d.rudder;
    g.save(); g.translate(c, c); g.rotate(ang);
    g.strokeStyle = 'rgba(5,11,15,0.55)'; g.lineWidth = 16; g.beginPath(); g.arc(0, 0, R - 8, 0, TAU); g.stroke();
    g.strokeStyle = C.ink; g.globalAlpha = 0.85; g.lineWidth = 9; g.beginPath(); g.arc(0, 0, R - 8, 0, TAU); g.stroke();
    g.lineWidth = 4; g.globalAlpha = 0.7;
    for (let i = 0; i < 6; i++) { const a = (i / 6) * TAU; g.beginPath(); g.moveTo(Math.cos(a) * 14, Math.sin(a) * 14); g.lineTo(Math.cos(a) * (R - 8), Math.sin(a) * (R - 8)); g.stroke(); }
    g.globalAlpha = 1;
    // king spoke: shows midships
    g.strokeStyle = C.amber; g.lineWidth = 6; g.beginPath(); g.arc(0, 0, R - 8, -Math.PI / 2 - 0.12, -Math.PI / 2 + 0.12); g.stroke();
    g.fillStyle = 'rgba(5,11,15,0.9)'; g.beginPath(); g.arc(0, 0, 16, 0, TAU); g.fill();
    g.strokeStyle = C.ink; g.lineWidth = 2; g.stroke();
    g.restore();
    g.fillStyle = C.dim; g.font = font(10, 700); g.textAlign = 'center'; g.textBaseline = 'middle';
    const rd = Math.round(d.rudder * 35);
    g.fillText(rd === 0 ? 'MID' : `${Math.abs(rd)}°${rd > 0 ? 'S' : 'P'}`, c, c);
  }
}
