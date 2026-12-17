// Autopilot, like a yacht's: STBY (hand steering), AUTO (hold a compass
// heading) and WIND (hold an angle to the true wind). A small PD controller
// on the rudder plus a slow integral, which trims out weather helm.
// Compass degrees: 0 north, 90 east. No three.js here, so it can be tested
// headless.

export const wrap180 = (d) => ((((d + 180) % 360) + 360) % 360) - 180;
export const wrap360 = (d) => ((d % 360) + 360) % 360;

export class Autopilot {
  constructor() {
    this.mode = 'stby';
    this.heading = 0; // AUTO target, compass degrees
    this.twa = 45; // WIND target, signed true wind angle (+ wind on starboard)
    this._last = null;
    this.gain = 1 / 22; // full rudder at 22 degrees off
    this.damp = 0.09; // rudder per degree a second of turn
    this.ki = 0.006; // integral, per degree-second
    this._i = 0;
  }
  engage(mode, hdg, twa) {
    this.mode = mode;
    if (mode === 'auto') this.heading = Math.round(wrap360(hdg));
    if (mode === 'wind') this.twa = Math.round(twa);
    this._last = null;
    this._i = 0;
  }
  // Nudge the target: +1 turns to starboard (clockwise), as on a real keypad.
  adjust(step) {
    if (this.mode === 'auto') this.heading = wrap360(this.heading + step);
    // in WIND mode turning to starboard moves the wind to port
    if (this.mode === 'wind') this.twa = Math.max(-180, Math.min(180, this.twa - step));
  }
  // Target heading for the current mode, given where the wind blows from.
  target(windFrom) {
    return this.mode === 'wind' ? wrap360(windFrom - this.twa) : this.heading;
  }
  // Returns the rudder (-1 port .. +1 starboard), or null in STBY.
  steer(hdg, windFrom, dt) {
    if (this.mode === 'stby') { this._last = null; return null; }
    const err = wrap180(this.target(windFrom) - hdg);
    const rate = this._last === null || dt <= 0 ? 0 : wrap180(hdg - this._last) / dt;
    this._last = hdg;
    // integrate only near the target, so a big turn does not wind it up
    if (Math.abs(err) < 15) this._i = Math.max(-0.6, Math.min(0.6, this._i + err * this.ki * dt));
    return Math.max(-1, Math.min(1, err * this.gain - rate * this.damp + this._i));
  }
}
