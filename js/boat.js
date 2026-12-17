import * as THREE from 'three';
import { buildHullMesh, hullLines, HULL } from './boatphys.js';

// Visual model of the boat, driven by BoatPhysics. A small sloop: hull,
// cabin, mast, boom and two sails, plus a rudder that follows the helm.

function geometryFrom(verts, tris, off) {
  const pos = new Float32Array(verts.length * 3);
  verts.forEach((p, i) => { pos[i * 3] = p[0] - off[0]; pos[i * 3 + 1] = p[1] - off[1]; pos[i * 3 + 2] = p[2]; });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setIndex(tris.flat());
  return g;
}

function triNormal(verts, t) {
  const [a, b, c] = t.map((i) => new THREE.Vector3(...verts[i]));
  return b.sub(a).cross(c.sub(a)).normalize();
}

function sailGeometry(points, rows = 10, cols = 8) {
  // points: tack, head, clew; camber along the chord, deepest low down.
  const [tack, head, clew] = points.map((p) => new THREE.Vector3(...p));
  const pos = [], idx = [];
  for (let j = 0; j <= rows; j++) {
    const v = j / rows;
    const luff = tack.clone().lerp(head, v);
    const leech = clew.clone().lerp(head, v);
    for (let i = 0; i <= cols; i++) {
      const u = i / cols;
      const p = luff.clone().lerp(leech, u);
      const chord = luff.distanceTo(leech);
      p.z += Math.sin(Math.PI * Math.pow(u, 0.8)) * chord * 0.11 * (1 - 0.3 * v);
      pos.push(p.x, p.y, p.z);
    }
  }
  for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
    const a = j * (cols + 1) + i, b = a + 1, c = a + cols + 1, d = c + 1;
    idx.push(a, b, c, b, d, c);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

export class BoatView {
  constructor(phys) {
    this.phys = phys;
    this.group = new THREE.Group();
    const off = [phys.cbx, phys.comY, 0];
    const { verts, tris } = buildHullMesh(48, 12, 3);

    // Split the mesh: hull skin (smooth), deck, transom, keel.
    const skin = [], deck = [], transom = [], keel = [];
    const keelStart = verts.length - 8;
    for (const t of tris) {
      if (t.some((i) => i >= keelStart)) { keel.push(t); continue; }
      const n = triNormal(verts, t);
      const cy = (verts[t[0]][1] + verts[t[1]][1] + verts[t[2]][1]) / 3;
      if (n.y > 0.85 && cy > 0.4) deck.push(t);
      else if (n.x < -0.85) transom.push(t);
      else skin.push(t);
    }

    const skinGeo = geometryFrom(verts, skin, off);
    skinGeo.computeVertexNormals();
    const colors = new Float32Array(verts.length * 3);
    const navy = new THREE.Color(0x14304f), white = new THREE.Color(0xf2efe6), anti = new THREE.Color(0x7a2a22);
    verts.forEach((p, i) => {
      const c = p[1] < 0.02 ? anti : p[1] < 0.11 ? white : navy;
      colors[i * 3] = c.r; colors[i * 3 + 1] = c.g; colors[i * 3 + 2] = c.b;
    });
    skinGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    const paint = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.35, metalness: 0.0 });
    this.group.add(new THREE.Mesh(skinGeo, paint));

    const flat = (list, color, rough = 0.6) => {
      const g = geometryFrom(verts, list, off).toNonIndexed();
      g.computeVertexNormals();
      return new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color, roughness: rough }));
    };
    this.group.add(flat(deck, 0xb08a5a, 0.8));
    this.group.add(flat(transom, 0x14304f, 0.4));
    this.group.add(flat(keel, 0x2a2a2e, 0.5));

    const local = (x, y, z = 0) => new THREE.Vector3(x - off[0], y - off[1], z);
    const mat = (color, rough = 0.5, metal = 0) => new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal });

    // Cabin trunk and cockpit sole
    const ls = hullLines(0.55);
    const cabin = new THREE.Mesh(new THREE.BoxGeometry(2.3, 0.42, 1.6), mat(0xe9e4d8, 0.6));
    cabin.position.copy(local(0.55, ls.sheer + 0.18));
    this.group.add(cabin);
    const ports = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.12, 1.62), mat(0x1b2a33, 0.15));
    ports.position.copy(local(0.55, ls.sheer + 0.24));
    this.group.add(ports);
    const lc = hullLines(0.2);
    const cockpit = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.06, 1.5), mat(0x4a3a28, 0.9));
    cockpit.position.copy(local(-2.3, lc.sheer - 0.02));
    this.group.add(cockpit);

    // Mast, forestay and boom
    const mastX = 1.0, deckY = hullLines(0.62).sheer + 0.4, mastH = 10.5;
    const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.08, mastH, 10), mat(0xc9ccd1, 0.3, 0.8));
    mast.position.copy(local(mastX, deckY + mastH / 2));
    this.group.add(mast);
    const bow = hullLines(1);
    const stayFrom = local(bow.x - 0.05, bow.sheer), stayTo = local(mastX, deckY + mastH * 0.86);
    const stayLen = stayFrom.distanceTo(stayTo);
    const stay = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, stayLen, 4), mat(0x888888, 0.4, 0.6));
    stay.position.copy(stayFrom.clone().add(stayTo).multiplyScalar(0.5));
    stay.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), stayTo.clone().sub(stayFrom).normalize());
    this.group.add(stay);

    this.boomPivot = new THREE.Group();
    this.boomPivot.position.copy(local(mastX, deckY + 1.1));
    this.group.add(this.boomPivot);
    const boomLen = 3.9;
    const boom = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, boomLen, 8), mat(0xc9ccd1, 0.3, 0.8));
    boom.rotation.z = Math.PI / 2;
    boom.position.set(-boomLen / 2, 0, 0);
    this.boomPivot.add(boom);

    const cloth = new THREE.MeshStandardMaterial({ color: 0xf4f1ea, roughness: 0.85, side: THREE.DoubleSide });
    this.main = new THREE.Mesh(sailGeometry([[0, 0.05, 0], [0, mastH - 1.3, 0], [-boomLen + 0.1, 0.05, 0]]), cloth);
    this.boomPivot.add(this.main);

    // Jib, pivoting at the tack on the bow
    this.jibPivot = new THREE.Group();
    this.jibPivot.position.copy(stayFrom);
    this.group.add(this.jibPivot);
    const head = stayTo.clone().sub(stayFrom).multiplyScalar(0.96);
    const footDir = new THREE.Vector3(mastX - 0.3 - (bow.x - 0.05), 0.6, 0);
    this.jib = new THREE.Mesh(sailGeometry([[0, 0, 0], [head.x, head.y, 0], [footDir.x, footDir.y, 0]], 10, 6), cloth);
    this.jibPivot.add(this.jib);

    // Rudder and tiller
    this.rudderPivot = new THREE.Group();
    const lt = hullLines(0);
    this.rudderPivot.position.copy(local(lt.x - 0.08, 0));
    this.group.add(this.rudderPivot);
    const blade = new THREE.Mesh(new THREE.BoxGeometry(0.5, 1.25, 0.05), mat(0x2a2a2e, 0.5));
    blade.position.set(-0.22, -0.45, 0);
    this.rudderPivot.add(blade);
    const tiller = new THREE.Mesh(new THREE.BoxGeometry(1.3, 0.05, 0.05), mat(0x8a6a44, 0.7));
    tiller.position.set(0.65, lt.sheer + 0.1, 0);
    this.rudderPivot.add(tiller);

    this.group.traverse((o) => { if (o.isMesh) { o.castShadow = false; } });
  }

  update() {
    const p = this.phys;
    this.group.position.set(p.pos[0], p.pos[1], p.pos[2]);
    this.group.quaternion.set(p.q[1], p.q[2], p.q[3], p.q[0]);
    const boom = p.telemetry.boom;
    this.boomPivot.rotation.y = boom;
    this.jibPivot.rotation.y = boom * 0.55;
    // camber to leeward
    const s = boom >= 0 ? 1 : -1;
    this.main.scale.z = s; this.jib.scale.z = s;
    // sails luff (flatten) when dropped
    const pw = Math.max(p.sailPower, 0.02);
    this.main.scale.y = pw; this.jib.scale.y = 0.4 + 0.6 * pw;
    this.rudderPivot.rotation.y = p.rudder * 0.6;
  }
}

// Foam left by the hull: flat additive quads that ride the surface and fade.
export class WakeFoam {
  constructor(count = 420) {
    this.count = count;
    const geo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    const tex = (() => {
      const c = document.createElement('canvas'); c.width = c.height = 64;
      const g = c.getContext('2d');
      const grd = g.createRadialGradient(32, 32, 2, 32, 32, 31);
      grd.addColorStop(0, 'rgba(255,255,255,0.9)'); grd.addColorStop(0.5, 'rgba(255,255,255,0.35)'); grd.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = grd; g.fillRect(0, 0, 64, 64);
      return new THREE.CanvasTexture(c);
    })();
    const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, color: 0xffffff });
    this.mesh = new THREE.InstancedMesh(geo, mat, count);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.p = Array.from({ length: count }, () => ({ x: 0, z: 0, age: 1e9, life: 1, size: 1, vx: 0, vz: 0 }));
    this.next = 0;
    this.m = new THREE.Matrix4();
    this.col = new THREE.Color();
    this.acc = 0;
    for (let i = 0; i < count; i++) this.mesh.setColorAt(i, new THREE.Color(0, 0, 0));
  }

  emit(x, z, vx, vz, size, life) {
    const p = this.p[this.next];
    this.next = (this.next + 1) % this.count;
    Object.assign(p, { x, z, vx, vz, size, life, age: 0 });
  }

  update(dt, phys, ocean, brightness) {
    const t = phys.telemetry, R = phys.R, P = phys.pos;
    const speed = Math.abs(t.speed);
    this.acc += dt * Math.min(speed, 6) * 9;
    const body = (x, z) => [R[0] * x + R[2] * z + P[0], R[6] * x + R[8] * z + P[2]];
    while (this.acc > 1) {
      this.acc -= 1;
      const half = HULL.length / 2;
      const side = Math.random() < 0.5 ? -1 : 1;
      // bow wave peeling off each side, and the stern wash
      const [bx, bz] = body(half * 0.55 - phys.cbx, side * 0.9);
      this.emit(bx, bz, R[2] * side * 0.6, R[8] * side * 0.6, 0.8 + Math.random() * 0.6, 3 + Math.random() * 2);
      const [sx, sz] = body(-half - phys.cbx + 0.2, (Math.random() - 0.5) * 1.6);
      this.emit(sx, sz, 0, 0, 0.9 + Math.random() * 0.8, 4 + Math.random() * 3);
    }
    for (let i = 0; i < this.count; i++) {
      const p = this.p[i];
      p.age += dt;
      const a = p.age / p.life;
      if (a >= 1) { this.m.makeScale(0, 0, 0); this.mesh.setMatrixAt(i, this.m); continue; }
      p.x += p.vx * dt; p.z += p.vz * dt;
      p.vx *= 0.98; p.vz *= 0.98;
      const y = ocean.heightAt(p.x, p.z) + 0.03;
      const s = p.size * (1 + a * 2.5);
      this.m.makeScale(s, 1, s).setPosition(p.x, y, p.z);
      this.mesh.setMatrixAt(i, this.m);
      const f = (1 - a) * (1 - a) * 0.16 * brightness;
      this.mesh.setColorAt(i, this.col.setRGB(f, f, f));
    }
    this.mesh.instanceMatrix.needsUpdate = true;
    this.mesh.instanceColor.needsUpdate = true;
  }
}
