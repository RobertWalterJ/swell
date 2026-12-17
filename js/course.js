// The Island Run: a ring of racing buoys around the island. Sail through
// each in turn; the next one carries a tall gold light so it can be seen
// from anywhere. Low-poly buoys built in code, to match the Kenney kit.

import * as THREE from 'three';

const flat = (c, e = 0) => new THREE.MeshStandardMaterial({ color: c, flatShading: true, roughness: 0.7, emissive: e ? c : 0, emissiveIntensity: e });

function makeBuoy() {
  const g = new THREE.Group();
  const body = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 1.4, 1.8, 8), flat(0xf2a52b));
  body.position.y = 0.4;
  const band = new THREE.Mesh(new THREE.CylinderGeometry(1.13, 1.13, 0.45, 8), flat(0xf4f1e8));
  band.position.y = 0.8;
  const cone = new THREE.Mesh(new THREE.ConeGeometry(1.1, 1.6, 8), flat(0xf2a52b));
  cone.position.y = 2.1;
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 3.2, 5), flat(0x2b2f33));
  pole.position.y = 4.2;
  const flag = new THREE.Mesh(new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(0, 5.7, 0), new THREE.Vector3(0, 4.6, 0), new THREE.Vector3(1.6, 5.15, 0),
  ]), new THREE.MeshBasicMaterial({ color: 0xffd25a, side: THREE.DoubleSide }));
  flag.name = 'flag';
  g.add(body, band, cone, pole, flag);
  g.userData.body = body;
  return g;
}

export class Course {
  constructor(scene, ocean) {
    this.ocean = ocean;
    this.group = new THREE.Group();
    scene.add(this.group);
    this.marks = []; // { x, z, obj }
    this.state = 'idle'; // idle | running | done
    this.index = 0;
    this.t = 0;
    this.splits = [];
    this.radius = 35;
    this.onPass = () => {}; this.onFinish = () => {};
    // the gold light over the next buoy
    const beamMat = new THREE.MeshBasicMaterial({ color: 0xffc94a, transparent: true, opacity: 0.32, blending: THREE.AdditiveBlending, depthWrite: false });
    this.beam = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 1.6, 90, 10, 1, true), beamMat);
    this.beam.position.y = 45;
    this.beam.renderOrder = 2;
    this.ring = new THREE.Mesh(new THREE.TorusGeometry(1, 0.06, 4, 48), new THREE.MeshBasicMaterial({ color: 0xffd25a, transparent: true, opacity: 0.55, depthWrite: false }));
    this.ring.rotation.x = Math.PI / 2;
    this.light = new THREE.Group();
    this.light.add(this.beam, this.ring);
    this.group.add(this.light);
    this.group.visible = false;
  }

  // Lay six marks around the island, in clear water, starting from the side
  // the ship is on and going round so the last one ends near the start.
  // Goes round whichever way puts the first buoy ahead of the bow.
  layout(bathy, shipX, shipZ, heading = 0, n = 6) {
    for (const m of this.marks) this.group.remove(m.obj);
    this.marks = [];
    const was = bathy.island;
    bathy.island = true;
    const a0 = Math.atan2(shipZ - bathy.cz, shipX - bathy.cx);
    const R1 = bathy.R + 180;
    const ahead = (dir) => {
      const a = a0 + dir * ((1 / n) * Math.PI * 2 - 0.35);
      const x = bathy.cx + Math.cos(a) * R1 - shipX, z = bathy.cz + Math.sin(a) * R1 - shipZ;
      return (x * Math.cos(heading) + z * Math.sin(heading)) / (Math.hypot(x, z) || 1);
    };
    const dir = ahead(1) >= ahead(-1) ? 1 : -1;
    for (let k = 1; k <= n; k++) {
      const a = a0 + dir * ((k / n) * Math.PI * 2 - 0.35);
      const c = Math.cos(a), s = Math.sin(a);
      let r = bathy.R;
      while (r < bathy.R + 600 && bathy.depth(bathy.cx + c * r, bathy.cz + s * r) < 14) r += 4;
      r += 70;
      const x = bathy.cx + c * r, z = bathy.cz + s * r;
      const obj = makeBuoy();
      obj.position.set(x, 0, z);
      this.group.add(obj);
      this.marks.push({ x, z, obj });
    }
    bathy.island = was;
  }

  start(passRadius) {
    this.radius = passRadius;
    this.state = 'running';
    this.index = 0;
    this.t = 0;
    this.splits = [];
    this.group.visible = true;
    this._paint();
  }
  stop() { this.state = 'idle'; this.group.visible = false; }

  get next() { return this.state === 'running' ? this.marks[this.index] : null; }

  _paint() {
    this.marks.forEach((m, i) => {
      const done = this.state === 'done' || i < this.index;
      m.obj.visible = !done;
      const cur = i === this.index && this.state === 'running';
      m.obj.userData.body.material.emissive.setHex(cur ? 0x6a3c00 : 0x000000);
      m.obj.scale.setScalar(cur ? 1.25 : 1);
    });
    const m = this.next;
    this.light.visible = !!m;
    if (m) { this.light.position.set(m.x, 0, m.z); this.ring.scale.setScalar(this.radius); }
  }

  update(dt, shipX, shipZ, time) {
    if (!this.group.visible) return;
    // buoys ride the waves
    for (const m of this.marks) {
      if (!m.obj.visible) continue;
      const o = this.ocean, x = m.x, z = m.z;
      const h = o.heightAt(x, z), hx = o.heightAt(x + 1.5, z), hz = o.heightAt(x, z + 1.5);
      m.obj.position.y = h - 0.3;
      m.obj.rotation.set((hz - h) / 1.5 * 0.8, 0, -(hx - h) / 1.5 * 0.8);
    }
    this.ring.position.y = (this.next ? this.ocean.heightAt(this.next.x, this.next.z) : 0) + 0.4;
    this.beam.material.opacity = 0.24 + 0.08 * Math.sin(time * 2.4);
    if (this.state !== 'running') return;
    this.t += dt;
    const m = this.next;
    if (Math.hypot(m.x - shipX, m.z - shipZ) < this.radius) {
      this.splits.push(this.t);
      this.index++;
      if (this.index >= this.marks.length) {
        this.state = 'done';
        this._paint();
        this.onFinish(this.t);
      } else {
        this._paint();
        this.onPass(this.index, this.t);
      }
    }
  }
}
