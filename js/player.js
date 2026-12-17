import * as THREE from 'three';

// The player: a character who stands at the helm to sail, lets go to walk
// the decks, jumps over the side, swims, wades ashore and climbs back aboard.
//
// Three modes:
//  helm   standing at the wheel; the keys steer and trim (main.js).
//  deck   walking on the ship. Position is kept in the ship's own frame,
//         so the character rides along as the ship rolls and pitches. The
//         decks, stairs and rails are found by casting rays at the drawn
//         ship model, so any model works without a hand-made collider.
//  world  off the ship: walking on the island, wading, or swimming at the
//         surface (bobbing on the same waves the ship floats on).

const HEIGHT = 1.75;
const WALK = 1.8, RUN = 4.2, SWIM = 1.2, JUMP = 4.4, GRAV = 9.81;
const STEP = 0.55;        // tallest step you can walk up
const SWIM_DEPTH = 1.25;  // feet this far under the surface when swimming

const _v = new THREE.Vector3(), _w = new THREE.Vector3(), _q = new THREE.Quaternion();
const DOWN = new THREE.Vector3(0, -1, 0), UP = new THREE.Vector3(0, 1, 0);
const SLIDES = [[0, 1], [0.7, 0.7], [-0.7, 0.7], [1.4, 0.4], [-1.4, 0.4]];
const _s = new THREE.Vector3();

export class Player {
  constructor({ scene, boat, phys, ocean, bathy, model }) {
    this.boat = boat; this.phys = phys; this.ocean = ocean; this.bathy = bathy;
    this.mode = 'helm';
    this.local = new THREE.Vector3();      // feet, ship frame (helm, deck)
    this.face = new THREE.Vector3(1, 0, 0); // facing, ship frame (deck) or world (world)
    this.pos = new THREE.Vector3();        // feet, world
    this.vy = 0;                           // vertical speed
    this.airborne = false;
    this.swimming = false;
    this.speed = 0;
    this.ray = new THREE.Raycaster();
    const h = phys.spec.helm || [-phys.spec.length * 0.4, 0];
    this.helmLocal = new THREE.Vector3(h[0], 0, h[1]);

    this.root = new THREE.Group();
    scene.add(this.root);
    this.mixer = null;
    this.actions = {};
    this.current = null;
    if (model) {
      const m = model.scene;
      const box = new THREE.Box3().setFromObject(m);
      const s = HEIGHT / Math.max(box.max.y - box.min.y, 1e-3);
      m.scale.setScalar(s);
      m.position.y = -box.min.y * s;
      this.body = new THREE.Group();
      this.body.add(m);
      this.root.add(this.body);
      this.mixer = new THREE.AnimationMixer(m);
      for (const clip of model.animations) this.actions[clip.name] = this.mixer.clipAction(clip);
      for (const n of ['Jump', 'WalkJump']) {
        const a = this.actions[n];
        if (a) { a.setLoop(THREE.LoopOnce, 1); a.clampWhenFinished = true; }
      }
      this.play('Idle');
    }
    this.toHelm();
  }

  play(name, fade = 0.2, timeScale = 1) {
    const a = this.actions[name];
    if (!a) return;
    a.timeScale = timeScale;
    if (this.current === a) return;
    a.reset().fadeIn(fade).play();
    if (this.current) this.current.fadeOut(fade);
    this.current = a;
  }

  // --- ship frame helpers --------------------------------------------------
  shipMatrix() { this.boat.group.updateMatrixWorld(true); return this.boat.group.matrixWorld; }
  toWorld(local, out) { return out.copy(local).applyMatrix4(this.shipMatrix()); }
  toLocal(world, out) { return out.copy(world).applyMatrix4(_m.copy(this.shipMatrix()).invert()); }

  // Highest ship surface under a world point, no higher than `from`.
  // Only surfaces flat enough to stand on count: the hull's sloping sides
  // do not, so you slide off them into the sea.
  deckBelow(worldX, worldZ, fromY, maxDrop = 6) {
    this.ray.set(_w.set(worldX, fromY, worldZ), DOWN);
    this.ray.far = maxDrop;
    for (const hit of this.ray.intersectObject(this.boat.group, true)) {
      if (!hit.face) continue;
      const n = _n.copy(hit.face.normal).transformDirection(hit.object.matrixWorld);
      if (Math.abs(n.y) > 0.6) return hit.point.y;
      return null;
    }
    return null;
  }

  // Is the way from `from` toward `dir` (world, horizontal) blocked by the ship?
  blocked(from, dir, dist) {
    for (const hgt of [0.35, 0.9]) {
      this.ray.set(_w.set(from.x, from.y + hgt, from.z), dir);
      this.ray.far = dist + 0.25;
      const hit = this.ray.intersectObject(this.boat.group, true)[0];
      if (hit) return true;
    }
    return false;
  }

  // --- mode changes --------------------------------------------------------
  toHelm() {
    this.mode = 'helm';
    this.local.copy(this.helmLocal);
    this.face.set(1, 0, 0);
    this.airborne = false; this.vy = 0;
    this.snapToDeck(true);
  }

  leaveHelm() {
    this.mode = 'deck';
    this.local.x += 0.6; // step back from the wheel
  }

  // Put the feet on the deck under the current local position.
  snapToDeck(force) {
    this.toWorld(this.local, this.pos);
    const top = this.toWorld(_v.copy(this.local).setY(this.local.y + 8), _v.clone());
    const y = this.deckBelow(top.x, top.z, top.y, 14);
    if (y !== null) {
      this.pos.y = y;
      this.toLocal(this.pos, this.local);
    } else if (force) {
      this.local.y = 3;
    }
  }

  // Near enough to the ship to climb aboard?
  nearShip() {
    const l = this.toLocal(this.pos, _v);
    const s = this.phys.spec;
    const hx = s.length / 2 + 2.5, hz = s.beam / 2 + 2.5;
    return (l.x * l.x) / (hx * hx) + (l.z * l.z) / (hz * hz) < 1;
  }

  climbAboard() {
    const l = this.toLocal(this.pos, _v.clone());
    const s = this.phys.spec;
    l.x = THREE.MathUtils.clamp(l.x, -s.length * 0.35, s.length * 0.3);
    l.z = THREE.MathUtils.clamp(l.z * 0.4, -s.beam * 0.25, s.beam * 0.25);
    this.local.set(l.x, 6, l.z);
    this.mode = 'deck';
    this.airborne = false; this.vy = 0;
    this.face.set(Math.sign(-l.z) || 1, 0, 0);
    this.snapToDeck(true);
  }

  nearHelm() {
    return this.mode === 'deck' && !this.airborne &&
      Math.hypot(this.local.x - this.helmLocal.x, this.local.z - this.helmLocal.z) < 1.6;
  }

  // What the action key does here, for the on-screen prompt.
  action() {
    if (this.mode === 'helm') return 'Leave the helm';
    if (this.nearHelm()) return 'Take the helm';
    if (this.mode === 'world' && this.nearShip()) return 'Climb aboard';
    return null;
  }

  doAction() {
    const a = this.action();
    if (a === 'Leave the helm') this.leaveHelm();
    else if (a === 'Take the helm') this.toHelm();
    else if (a === 'Climb aboard') this.climbAboard();
  }

  // --- per frame -----------------------------------------------------------
  // input: { fwd, right, run, jump } with fwd/right in -1..1;
  // camFwd: camera's forward direction in the world (horizontal part used).
  update(dt, input, camFwd) {
    const f = _f.set(camFwd.x, 0, camFwd.z);
    if (f.lengthSq() < 1e-6) f.set(0, 0, -1);
    f.normalize();
    const r = _r.set(-f.z, 0, f.x);
    const want = _d.set(0, 0, 0).addScaledVector(f, input.fwd).addScaledVector(r, input.right);
    const moving = want.lengthSq() > 0.01;
    if (moving) want.normalize();

    // small steps, so jumps and stairs behave the same at any frame rate
    const n = Math.max(1, Math.ceil(dt / (1 / 60)));
    for (let i = 0; i < n; i++) {
      const inp = i === 0 ? input : { ...input, jump: false };
      if (this.mode === 'helm') this.updateHelm();
      else if (this.mode === 'deck') this.updateDeck(dt / n, inp, want, moving);
      else this.updateWorld(dt / n, inp, want, moving);
    }

    this.root.position.copy(this.pos);
    // face the way we're going, in the world
    const fw = this.mode === 'world' ? _v.copy(this.face) : this.faceWorld(_v);
    this.root.rotation.set(0, Math.atan2(fw.x, fw.z), 0);
    if (this.body) {
      // swimmers lie forward in the water
      const lie = this.swimming && !this.airborne ? (moving ? 1.25 : 0.35) : 0;
      this.body.rotation.x += (lie - this.body.rotation.x) * Math.min(1, dt * 5);
      this.body.position.y = this.swimming ? 0.9 * Math.sin(this.body.rotation.x) * 0.6 : 0;
    }
    this.animate(moving, input.run);
    if (this.mixer) this.mixer.update(dt);
  }

  faceWorld(out) {
    _q.setFromRotationMatrix(this.shipMatrix());
    out.copy(this.face).applyQuaternion(_q);
    out.y = 0;
    return out.lengthSq() > 1e-6 ? out.normalize() : out.set(1, 0, 0);
  }

  updateHelm() {
    this.local.x = this.helmLocal.x; this.local.z = this.helmLocal.z;
    this.face.set(1, 0, 0);
    this.toWorld(this.local, this.pos);
    this.speed = 0;
  }

  updateDeck(dt, input, want, moving) {
    this.swimming = false;
    const speed = input.run ? RUN : WALK;
    // jump
    if (input.jump && !this.airborne) { this.vy = JUMP; this.airborne = true; }
    // horizontal: move in the world, then express in the ship frame
    this.toWorld(this.local, this.pos);
    if (moving) {
      const step = speed * dt;
      // straight on if clear, else slide along whatever is in the way
      for (const [ang, k] of SLIDES) {
        const dir = _s.copy(want).applyAxisAngle(UP, ang);
        if (this.blocked(this.pos, dir, step * k)) continue;
        _w.copy(this.pos).addScaledVector(dir, step * k);
        const nl = this.toLocal(_w, _v);
        this.local.x = nl.x; this.local.z = nl.z;
        break;
      }
      // remember facing in the ship frame
      _q.setFromRotationMatrix(this.shipMatrix()).invert();
      const lf = _v.copy(want).applyQuaternion(_q);
      lf.y = 0;
      if (lf.lengthSq() > 1e-6) this.face.lerp(lf.normalize(), Math.min(1, dt * 10)).normalize();
    }
    this.speed = moving ? speed : 0;
    // vertical, in the ship frame (we carry the ship's motion with us)
    this.toWorld(this.local, this.pos);
    const deck = this.deckBelow(this.pos.x, this.pos.z, this.pos.y + STEP + Math.max(this.vy * dt, 0), 30);
    if (this.airborne) {
      this.vy -= GRAV * dt;
      this.local.y += this.vy * dt;
      this.toWorld(this.local, this.pos);
      if (deck !== null && this.vy <= 0 && this.pos.y <= deck) {
        this.pos.y = deck; this.toLocal(this.pos, this.local);
        this.airborne = false; this.vy = 0;
      }
    } else if (deck === null || deck < this.pos.y - STEP) {
      this.airborne = true; this.vy = 0; // walked off an edge
    } else {
      this.pos.y = deck; this.toLocal(this.pos, this.local);
    }
    // overboard: below the rail and nothing under us
    if (this.airborne && deck === null) {
      const water = this.ocean.heightAt(this.pos.x, this.pos.z);
      if (this.pos.y < water + 0.5) this.goOverboard();
    }
  }

  goOverboard() {
    this.mode = 'world';
    this.faceWorld(_v); this.face.copy(_v);
    // keep the ship's sideways speed for a moment, then the water takes it
    this.airborne = true;
  }

  updateWorld(dt, input, want, moving) {
    const bt = this.bathy;
    const p = this.pos;
    const ground = -bt.depth(p.x, p.z);
    const water = this.ocean.heightAt(p.x, p.z);
    const deepWater = ground < water - SWIM_DEPTH - 0.1;
    this.swimming = deepWater;
    const wade = THREE.MathUtils.clamp((water - ground) / 1.2, 0, 1);
    const speed = deepWater ? SWIM : (input.run ? RUN : WALK) * (1 - 0.55 * wade);
    if (moving) {
      const step = speed * dt;
      _w.copy(p).addScaledVector(want, step);
      // keep out of the hull
      const l = this.toLocal(_w, _v);
      const s = this.phys.spec;
      const e = (l.x * l.x) / ((s.length / 2) ** 2) + (l.z * l.z) / ((s.beam / 2) ** 2);
      if (e > 1 || l.y > 0.5) { p.x = _w.x; p.z = _w.z; }
      this.face.lerp(want, Math.min(1, dt * 8)).normalize();
    }
    this.speed = moving ? speed : 0;
    if (input.jump && !this.airborne && !deepWater) { this.vy = JUMP; this.airborne = true; }
    const rest = deepWater ? water - SWIM_DEPTH : ground;
    if (this.airborne) {
      this.vy -= GRAV * dt;
      p.y += this.vy * dt;
      if (p.y <= rest) {
        // splash down or land
        p.y = rest; this.vy = 0; this.airborne = false;
      }
    } else {
      // follow the swell when swimming; the ground when walking
      p.y += (rest - p.y) * Math.min(1, dt * (deepWater ? 6 : 20));
    }
  }

  animate(moving, run) {
    if (!this.mixer) return;
    if (this.mode === 'helm') return this.play('Idle');
    if (this.airborne && !this.swimming) return this.play(this.actions.Jump ? 'Jump' : 'Idle', 0.1);
    if (this.swimming) return this.play(moving ? 'Walking' : 'Idle', 0.3, moving ? 0.7 : 0.6);
    if (!moving) return this.play('Idle');
    this.play(run ? 'Running' : 'Walking', 0.2, 1);
  }

  // Camera focus: the character's head.
  head(out) { return out.copy(this.pos).add(_w.set(0, this.swimming ? 0.6 : 1.5, 0)); }
}

const _m = new THREE.Matrix4(), _n = new THREE.Vector3();
const _f = new THREE.Vector3(), _r = new THREE.Vector3(), _d = new THREE.Vector3();
