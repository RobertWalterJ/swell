import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { Ocean } from './ocean.js';
import { makeSkyUniforms, makeSkyDome, sunFrom } from './sky.js';
import { makeWaterGeometry, makeWaterMaterial, OceanTextures } from './water.js';
import { makeOceanUniforms, syncOceanUniforms } from './oceanglsl.js';
import { Interaction } from './interact.js';
import { makeSeabed } from './seabed.js';
import { Caustics } from './caustics.js';
import { Bathymetry, OPEN_OCEAN } from './bathy.js';
import { BoatPhysics } from './boatphys.js';
import { BoatView } from './boat.js';
import { Player } from './player.js';
import { SPECS } from './boatphys.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const KN = 0.514444; // m/s per knot
const STORE = 'swell:settings';

// Compass convention: north is -z, east is +x. Directions are "from".
const DEFAULTS = {
  wind: 14, windFrom: 250, swell: 0.6, swellFrom: 220, swellPeriod: 10,
  rollHeight: 1.6, rollLength: 90, rollFrom: 235, rollSharp: 0.55,
  floor: 0, clarity: 0.6, island: false,
  chop: 1.0, foam: 0.6, sunElev: 18, sunAz: 235, clouds: 0.45, boat: 'galleon',
};
const PRESETS = {
  calm:   { wind: 5,  swell: 0.3, swellPeriod: 12, chop: 0.7, foam: 0.4, clouds: 0.2, rollHeight: 0.8, rollLength: 110, rollSharp: 0.35 },
  breezy: { wind: 14, swell: 0.6, swellPeriod: 10, chop: 1.0, foam: 0.6, clouds: 0.45, rollHeight: 1.6, rollLength: 90, rollSharp: 0.55 },
  fresh:  { wind: 22, swell: 1.0, swellPeriod: 11, chop: 1.15, foam: 0.75, clouds: 0.6, rollHeight: 2.8, rollLength: 110, rollSharp: 0.7 },
  gale:   { wind: 34, swell: 1.6, swellPeriod: 13, chop: 1.3, foam: 0.9, clouds: 0.85, rollHeight: 5.0, rollLength: 150, rollSharp: 0.7 },
  storm:  { wind: 42, swell: 2.0, swellPeriod: 14, chop: 1.35, foam: 0.95, clouds: 0.95, rollHeight: 10, rollLength: 200, rollSharp: 0.8, floor: 0, sunElev: 6 },
  island: { wind: 12, swell: 0.5, swellPeriod: 11, chop: 0.9, foam: 0.6, clouds: 0.3, rollHeight: 1.6, rollLength: 90, rollSharp: 0.55, floor: 0, clarity: 0.9, sunElev: 40, island: true },
  shallows: { wind: 8, swell: 0.3, swellPeriod: 11, chop: 0.8, foam: 0.4, clouds: 0.25, rollHeight: 0.7, rollLength: 70, rollSharp: 0.4, floor: 7, clarity: 0.95, sunElev: 55 },
};
// Presets that don't mention the sea floor go back to open ocean.
for (const k of ['calm', 'breezy', 'fresh', 'gale']) PRESETS[k].floor = 0;

let S = { ...DEFAULTS };
try { Object.assign(S, JSON.parse(localStorage.getItem(STORE) || '{}')); } catch (e) { /* ignore */ }
const save = () => { try { localStorage.setItem(STORE, JSON.stringify(S)); } catch (e) { /* ignore */ } };

// "from" bearing -> world direction the wind or waves travel toward (atan2(z, x))
const towardAngle = (fromDeg) => {
  const t = THREE.MathUtils.degToRad(fromDeg + 180);
  return Math.atan2(-Math.cos(t), Math.sin(t));
};

function oceanParams() {
  return {
    windSpeed: S.wind * KN, windDir: towardAngle(S.windFrom), fetch: 150000, windSpread: 6,
    swellHeight: S.swell, swellDir: towardAngle(S.swellFrom), swellPeriod: S.swellPeriod, swellSpread: 24,
    chop: S.chop,
  };
}

// --- renderer and scene ---------------------------------------------------
const canvas = document.getElementById('view');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.9;
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(55, 1, 0.3, 20000);
camera.position.set(-22, 7, 14);

const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true;
controls.dampingFactor = 0.08;
controls.minDistance = 6;
controls.maxDistance = 220;
controls.maxPolarAngle = Math.PI * 0.495;
controls.target.set(0, 1, 0);

const ocean = new Ocean(oceanParams());
const oceanTex = new OceanTextures(renderer, ocean);
const skyU = makeSkyUniforms();
const sky = makeSkyDome(skyU);
scene.add(sky);
const oceanU = makeOceanUniforms(oceanTex);
const sim = new Interaction(renderer, oceanU);
const waterMat = makeWaterMaterial(skyU, oceanU, sim);
const foamThr = () => 0.6 + 0.16 * S.foam;
const foamLife = () => 1.2 + 2.4 * S.foam;
const water = new THREE.Mesh(makeWaterGeometry(), waterMat);
water.frustumCulled = false;
scene.add(water);
const bathy = new Bathymetry();
ocean.bathy = bathy;
const caustics = new Caustics(renderer, oceanU, skyU.uSunDir.value);
const seabed = makeSeabed(skyU, oceanU, caustics);
scene.add(seabed);

// Opaque pass for transparency: everything but the water, with depth.
const sceneRT = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: true });
sceneRT.depthTexture = new THREE.DepthTexture(1, 1);
sceneRT.depthTexture.type = THREE.UnsignedIntType;
waterMat.uniforms.uSceneColor.value = sceneRT.texture;
waterMat.uniforms.uSceneDepth.value = sceneRT.depthTexture;
waterMat.uniforms.uNear.value = camera.near;
waterMat.uniforms.uFar.value = camera.far;

const sunLight = new THREE.DirectionalLight(0xffffff, 2.0);
scene.add(sunLight);
const hemi = new THREE.HemisphereLight(0x9fc3e6, 0x0b2a3a, 0.8);
scene.add(hemi);

// The ship: Kenney's CC0 pirate ship model, or the built-in sloop.
// The model is stored as glTF JSON with its geometry embedded (base64), a
// form every static host will serve. Rebuild the binary .glb in memory so
// the loader never has to fetch a data: URL.
function gltfJsonToGlb(json) {
  const buf = json.buffers[0];
  const bin = Uint8Array.from(atob(buf.uri.split(',')[1]), (c) => c.charCodeAt(0));
  delete buf.uri;
  const enc = new TextEncoder();
  let text = enc.encode(JSON.stringify(json));
  const jsonLen = Math.ceil(text.length / 4) * 4, binLen = Math.ceil(bin.length / 4) * 4;
  const out = new Uint8Array(12 + 8 + jsonLen + 8 + binLen);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, 0x46546c67, true); dv.setUint32(4, 2, true); dv.setUint32(8, out.length, true);
  dv.setUint32(12, jsonLen, true); dv.setUint32(16, 0x4e4f534a, true);
  out.fill(0x20, 20, 20 + jsonLen); out.set(text, 20);
  const b0 = 20 + jsonLen;
  dv.setUint32(b0, binLen, true); dv.setUint32(b0 + 4, 0x004e4942, true);
  out.set(bin, b0 + 8);
  return out.buffer;
}

async function loadShip() {
  try {
    const dir = './assets/ships/';
    const json = await (await fetch(dir + 'ship-pirate-large.gltf.json')).json();
    const gltf = await new GLTFLoader().parseAsync(gltfJsonToGlb(json), dir);
    return { scene: gltf.scene, scale: 1.5, waterline: 1.2, sails: ['sail-a', 'sail-b'] };
  } catch (e) {
    console.warn('Ship model failed to load; using the sloop', e);
    return null;
  }
}
const model = S.boat === 'galleon' ? await loadShip() : null;
const spec = model ? SPECS.galleon : SPECS.sloop;
const phys = new BoatPhysics(ocean, spec);
const boat = new BoatView(phys, model);
scene.add(boat.group);
if (model) { controls.minDistance = 14; camera.position.set(-40, 13, 26); }

// The player character: Quaternius' CC0 robot, with walk, run, jump and idle.
async function loadCharacter() {
  try {
    const dir = './assets/characters/';
    const json = await (await fetch(dir + 'robot-expressive.gltf.json')).json();
    const gltf = await new GLTFLoader().parseAsync(gltfJsonToGlb(json), dir);
    return { scene: gltf.scene, animations: gltf.animations };
  } catch (e) {
    console.warn('Character failed to load', e);
    return null;
  }
}
const helmDist = model ? 14 : 6;
let player = null;

// Start on a beam reach.
{
  const wt = towardAngle(S.windFrom);
  const h = wt + Math.PI / 2;
  phys.q = [Math.cos(-h / 2), 0, Math.sin(-h / 2), 0];
}

// The island: shape from bathy.js, dressed with Kenney's CC0 palms and rocks.
const islandProps = new THREE.Group();
scene.add(islandProps);
const propModels = {};
// Poly Haven CC0 sand textures for the beach and the sea floor.
function loadSand() {
  const tl = new THREE.TextureLoader();
  const dir = './assets/island/sand/';
  const aniso = renderer.capabilities.getMaxAnisotropy();
  const get = (f, srgb) => new Promise((res) => tl.load(dir + f, (t) => {
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = aniso;
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    res(t);
  }, undefined, () => res(null)));
  return Promise.all([
    get('coast_sand_01_diff_1k.jpg', true), get('coast_sand_01_nor_gl_1k.jpg', false),
    get('damp_beach_sand_diff_1k.jpg', true), get('damp_beach_sand_nor_gl_1k.jpg', false),
  ]).then(([d, dn, w, wn]) => {
    if (!d || !dn || !w || !wn) return;
    const u = seabed.material.uniforms;
    u.uSandDry.value = d; u.uSandDryN.value = dn; u.uSandWet.value = w; u.uSandWetN.value = wn;
    u.uTexOn.value = 1;
  });
}

// Poly Haven's CC0 Island Tree 02 (photo-scanned), simplified for the web.
async function loadTree() {
  try {
    const dir = './assets/island/tree/';
    const json = await (await fetch(dir + 'island_tree_02.gltf.json')).json();
    const scene = (await new GLTFLoader().parseAsync(gltfJsonToGlb(json), dir)).scene;
    scene.traverse((o) => {
      // leaves are cut-out cards: alpha test, not blending (no sorting trouble)
      if (o.isMesh && o.material.transparent) { o.material.transparent = false; o.material.alphaTest = 0.5; }
    });
    propModels.tree = scene;
  } catch (e) { console.warn('Tree failed to load', e); }
}

async function loadProps() {
  const dir = './assets/island/';
  const names = ['palm-detailed-bend', 'palm-detailed-straight', 'rocks-a', 'rocks-c'];
  await Promise.all(names.map(async (n) => {
    try {
      const json = await (await fetch(`${dir}${n}.gltf.json`)).json();
      propModels[n] = (await new GLTFLoader().parseAsync(gltfJsonToGlb(json), dir)).scene;
    } catch (e) { console.warn('Island model failed to load', n, e); }
  }));
}
function dressIsland() {
  islandProps.clear();
  const was = bathy.island;
  bathy.island = true; // measure the island even while it is switched off
  let seed = 7;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const put = (name, x, z, scale, sink = 0) => {
    const m = propModels[name];
    if (!m) return;
    const o = m.clone();
    o.scale.setScalar(scale);
    o.position.set(x, -bathy.depth(x, z) - sink, z);
    o.rotation.y = rnd() * Math.PI * 2;
    islandProps.add(o);
  };
  for (let i = 0, palms = 0; i < 400 && palms < 11; i++) {
    const a = rnd() * Math.PI * 2, r = rnd() * (bathy.R + 10);
    const x = bathy.cx + Math.cos(a) * r, z = bathy.cz + Math.sin(a) * r;
    const h = -bathy.depth(x, z);
    if (h < 0.7 || h > 3) continue;
    put(rnd() < 0.6 ? 'palm-detailed-bend' : 'palm-detailed-straight', x, z, 2 + rnd() * 0.6, 0.1);
    palms++;
  }
  for (let i = 0, trees = 0; i < 400 && trees < 5; i++) {
    const a = rnd() * Math.PI * 2, r = rnd() * (bathy.R - 5);
    const x = bathy.cx + Math.cos(a) * r, z = bathy.cz + Math.sin(a) * r;
    const h = -bathy.depth(x, z);
    if (h < 1.6) continue;
    if (islandProps.children.some((o) => Math.hypot(o.position.x - x, o.position.z - z) < 9)) continue;
    put('tree', x, z, 2.4 + rnd() * 0.8, 0.15);
    trees++;
  }
  for (let i = 0, rocks = 0; i < 400 && rocks < 9; i++) {
    const a = rnd() * Math.PI * 2, r = bathy.R - 10 + rnd() * 70;
    const x = bathy.cx + Math.cos(a) * r, z = bathy.cz + Math.sin(a) * r;
    const d = bathy.depth(x, z);
    if (d < -0.5 || d > 2.5) continue;
    put(rnd() < 0.5 ? 'rocks-a' : 'rocks-c', x, z, 1.2 + rnd() * 1.2, 0.4);
    rocks++;
  }
  bathy.island = was;
}
// Put the island in view, beyond the ship: shoreline about 190 m away.
function placeIsland() {
  const dx = phys.pos[0] - camera.position.x, dz = phys.pos[2] - camera.position.z;
  const l = Math.hypot(dx, dz) || 1;
  const dist = bathy.R + 190;
  bathy.set({ cx: phys.pos[0] + (dx / l) * dist, cz: phys.pos[2] + (dz / l) * dist });
  dressIsland();
}

function applyEnvironment() {
  ocean.set(oceanParams());
  ocean.setRolling({ height: S.rollHeight, length: S.rollLength, dir: towardAngle(S.rollFrom), sharp: S.rollSharp });
  waterMat.uniforms.uFoamThr.value = foamThr();
  const wd = towardAngle(S.windFrom);
  phys.wind = [Math.cos(wd) * S.wind * KN, 0, Math.sin(wd) * S.wind * KN];
  sunFrom(S.sunElev, S.sunAz - 90, skyU.uSunDir.value, skyU.uSunColor.value);
  skyU.uCloud.value = S.clouds;
  skyU.uCloudWind.value.set(Math.cos(wd), Math.sin(wd)).multiplyScalar(0.0004 * (4 + S.wind * 0.3));
  waterMat.uniforms.uFoamAmount.value = 0.7 + 0.5 * S.foam;
  // Clarity sets how far you can see down: absorption per metre per colour,
  // shaped like clear ocean water (red goes first, blue lasts longest).
  const vis = THREE.MathUtils.lerp(4, 60, S.clarity);
  const absorb = new THREE.Vector3(0.42, 0.075, 0.045).multiplyScalar(12 / vis);
  waterMat.uniforms.uAbsorb.value.copy(absorb);
  seabed.material.uniforms.uAbsorb.value.copy(absorb);
  // Floor: the slider's flat bed (never shallower than 3 m, to keep it
  // below the keel), deep water around an island, or open ocean.
  const base = S.floor > 0 ? Math.max(S.floor, 3) : S.island ? 80 : OPEN_OCEAN;
  bathy.set({ base, island: S.island });
  seabed.visible = S.floor > 0 || S.island;
  islandProps.visible = S.island;
  $('islandBtn').classList.toggle('on', S.island);
  syncOceanUniforms(oceanU, ocean);
  const day = THREE.MathUtils.smoothstep(S.sunElev, -6, 12);
  sunLight.color.copy(skyU.uSunColor.value).multiplyScalar(0.8);
  sunLight.position.copy(skyU.uSunDir.value).multiplyScalar(100);
  hemi.intensity = 0.15 + 0.8 * day;
  waterMat.uniforms.uFog.value = 0.00025 + 0.00025 * S.clouds;
}

// --- UI -------------------------------------------------------------------
const $ = (id) => document.getElementById(id);
const sliders = [
  ['wind', (v) => `${v} kn · ${Math.round(v * 1.852)} km/h`],
  ['windFrom', (v) => `${v}° ${compass(v)}`],
  ['swell', (v) => `${(+v).toFixed(1)} m`],
  ['swellFrom', (v) => `${v}° ${compass(v)}`],
  ['swellPeriod', (v) => `${v} s`],
  ['rollHeight', (v) => `${(+v).toFixed(1)} m`],
  ['rollLength', (v) => `${v} m`],
  ['rollFrom', (v) => `${v}° ${compass(v)}`],
  ['rollSharp', (v) => (+v).toFixed(2)],
  ['chop', (v) => (+v).toFixed(2)],
  ['clarity', (v) => `${Math.round(THREE.MathUtils.lerp(4, 60, v))} m visibility`],
  ['floor', (v) => (+v > 0 ? `${v} m` : 'Open ocean')],
  ['foam', (v) => (+v).toFixed(2)],
  ['sunElev', (v) => `${v}°`],
  ['sunAz', (v) => `${v}° ${compass(v)}`],
  ['clouds', (v) => `${Math.round(v * 100)}%`],
];
function compass(d) {
  return ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round(((+d % 360) + 360) % 360 / 45) % 8];
}
let envTimer = 0;
function syncUI() {
  for (const [k, fmt] of sliders) { $(k).value = S[k]; $(k + 'V').textContent = fmt(S[k]); }
}
for (const [k, fmt] of sliders) {
  $(k).addEventListener('input', (e) => {
    S[k] = +e.target.value;
    $(k + 'V').textContent = fmt(S[k]);
    clearTimeout(envTimer);
    envTimer = setTimeout(() => { applyEnvironment(); save(); }, 60);
  });
}
document.querySelectorAll('[data-preset]').forEach((b) => b.addEventListener('click', () => {
  const had = S.island;
  Object.assign(S, PRESETS[b.dataset.preset]);
  if (S.island && !had) placeIsland();
  syncUI(); applyEnvironment(); save();
}));
$('islandBtn').addEventListener('click', () => {
  S.island = !S.island;
  if (S.island) placeIsland();
  applyEnvironment(); save();
});
$('islandHere').addEventListener('click', () => {
  S.island = true;
  placeIsland();
  applyEnvironment(); save();
});
$('panelToggle').addEventListener('click', () => document.body.classList.toggle('panel-open'));
$('helpToggle').addEventListener('click', () => document.body.classList.toggle('help-open'));
document.querySelectorAll('[data-boat]').forEach((b) => {
  b.classList.toggle('on', b.dataset.boat === (model ? 'galleon' : 'sloop'));
  b.addEventListener('click', () => { S.boat = b.dataset.boat; save(); location.reload(); });
});
await Promise.all([loadProps(), loadTree(), loadSand()]);
boat.update();
player = new Player({ scene, boat, phys, ocean, bathy, model: await loadCharacter() });
bathy.set({ base: OPEN_OCEAN });
placeIsland();
syncUI();
applyEnvironment();

// Helm: hold to put the rudder over; it centres again when released.
const keys = new Set();
addEventListener('keydown', (e) => { keys.add(e.key.toLowerCase()); });
addEventListener('keyup', (e) => { keys.delete(e.key.toLowerCase()); });
const touch = { left: false, right: false, ease: false, trim: false, jump: false };
document.querySelectorAll('[data-hold]').forEach((b) => {
  const k = b.dataset.hold;
  const on = (e) => { e.preventDefault(); touch[k] = true; b.classList.add('on'); };
  const off = () => { touch[k] = false; b.classList.remove('on'); };
  b.addEventListener('pointerdown', on);
  b.addEventListener('pointerup', off);
  b.addEventListener('pointerleave', off);
  b.addEventListener('pointercancel', off);
});

// Walking input: keys, or the helm buttons when away from the wheel.
function walkInput() {
  const k = (...n) => n.some((x) => keys.has(x));
  return {
    fwd: (k('w', 'arrowup') || touch.trim ? 1 : 0) - (k('s', 'arrowdown') || touch.ease ? 1 : 0),
    right: (k('d', 'arrowright') || touch.right ? 1 : 0) - (k('a', 'arrowleft') || touch.left ? 1 : 0),
    run: keys.has('shift'),
    jump: keys.has(' ') || touch.jump,
  };
}
addEventListener('keydown', (e) => {
  if (e.key === ' ') e.preventDefault();
  if (e.key.toLowerCase() === 'e' && !e.repeat) doAction();
});
function doAction() {
  const was = player.mode;
  player.doAction();
  if (player.mode !== was) {
    // zoom the camera in to the character on foot, out to the ship at the helm
    const onFoot = player.mode !== 'helm';
    controls.minDistance = onFoot ? 3 : helmDist;
    const want = onFoot ? 9 : helmDist * 2.4;
    const off = camera.position.clone().sub(controls.target);
    camera.position.copy(controls.target).add(off.setLength(want));
  }
}
$('actBtn').addEventListener('click', doAction);

function controlsStep(dt) {
  if (player && player.mode !== 'helm') {
    // nobody at the wheel: the rudder comes back amidships
    phys.rudder += THREE.MathUtils.clamp(-phys.rudder, -dt * 1.6, dt * 1.6);
    return;
  }
  const left = keys.has('a') || keys.has('arrowleft') || touch.left;
  const right = keys.has('d') || keys.has('arrowright') || touch.right;
  const target = (right ? 1 : 0) - (left ? 1 : 0);
  phys.rudder += THREE.MathUtils.clamp(target - phys.rudder, -dt * 1.6, dt * 1.6);
  const up = keys.has('w') || keys.has('arrowup') || touch.trim;
  const down = keys.has('s') || keys.has('arrowdown') || touch.ease;
  if (up) phys.sailPower = Math.min(1, phys.sailPower + dt * 0.5);
  if (down) phys.sailPower = Math.max(0, phys.sailPower - dt * 0.5);
}

// --- loop -----------------------------------------------------------------
function resize() {
  const w = innerWidth, h = innerHeight;
  renderer.setSize(w, h, false);
  const db = renderer.getDrawingBufferSize(new THREE.Vector2());
  waterMat.uniforms.uResolution.value.copy(db);
  // the opaque pass can be a little lower resolution: it is seen through water
  sceneRT.setSize(Math.ceil(db.x * 0.75), Math.ceil(db.y * 0.75));
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
addEventListener('resize', resize);
resize();

const hud = { speed: $('hSpeed'), hdg: $('hHdg'), heel: $('hHeel'), awa: $('hAwa'), hs: $('hHs'), sail: $('hSail'), helm: $('hHelm') };
let last = performance.now(), frame = 0, hsCache = 0;
const restTmp = [0, 0];
const prevTarget = new THREE.Vector3(0, 1, 0);

function significantHeight() {
  let v = 0;
  for (const c of ocean.cascades) {
    let s = 0;
    const n = c.n * c.n;
    for (let i = 0; i < n; i++) { const h = c.disp[i * 4 + 1]; s += h * h; }
    v += s / n;
  }
  for (const g of ocean.gerstner) v += (g.A * g.A) / 2;
  return 4 * Math.sqrt(v);
}

function stepWorld(dt) {
  controlsStep(dt);
  ocean.update(dt);
  phys.update(dt);
  syncOceanUniforms(oceanU, ocean);
  {
    const t = phys.telemetry;
    const rp = ocean.restPoint(phys.pos[0], phys.pos[2], restTmp);
    sim.update(dt, { x: rp[0], z: rp[1] }, {
      x: rp[0], z: rp[1], fx: Math.cos(t.heading), fz: Math.sin(t.heading),
      vx: phys.vel[0], vz: phys.vel[2], draft: spec.depth * 1.3, heave: phys.vel[1],
      halfL: spec.length / 2, halfB: spec.beam / 2,
    }, foamThr(), foamLife());
    waterMat.uniforms.uSim.value = sim.texture;
    const wu = waterMat.uniforms;
    wu.uHullPos.value.set(phys.pos[0], phys.pos[2]);
    wu.uHullFwd.value.set(Math.cos(t.heading), Math.sin(t.heading));
    wu.uHullHalf.value.set(spec.length / 2, spec.beam / 2);
    wu.uHullDeck.value = phys.pos[1] - spec.comY + spec.sheer * 0.9;
  }
  skyU.uTime.value += dt;
}

function tick(now) {
  const dt = Math.min((now - last) / 1000, 1 / 20);
  last = now;
  stepWorld(dt);
  oceanTex.update();
  boat.update();

  // Water grid follows the camera in coarse steps.
  const snap = 8;
  water.position.set(Math.round(camera.position.x / snap) * snap, 0, Math.round(camera.position.z / snap) * snap);
  sky.position.copy(camera.position);

  // The character, then the camera: it follows the ship from the helm, the
  // character on foot.
  player.update(dt, player.mode === 'helm' ? { fwd: 0, right: 0 } : walkInput(), camera.getWorldDirection(new THREE.Vector3()));
  const tgt = player.mode === 'helm'
    ? new THREE.Vector3(phys.pos[0], Math.max(phys.pos[1] + 1.4, 0.8), phys.pos[2])
    : player.head(new THREE.Vector3());
  const smooth = prevTarget.clone().lerp(tgt, 1 - Math.exp(-dt * 4));
  const delta = smooth.clone().sub(prevTarget);
  prevTarget.copy(smooth);
  controls.target.copy(smooth);
  camera.position.add(delta);
  controls.update();
  // keep the camera above the water
  const wy = ocean.heightAt(camera.position.x, camera.position.z) + 0.8;
  if (camera.position.y < wy) camera.position.y = wy;

  if (frame % 30 === 0) {
    hsCache = significantHeight();
    waterMat.uniforms.uHs.value = Math.max(hsCache, 0.2);
  }
  if (frame % 6 === 0) {
    const act = player.action();
    $('prompt').textContent = act ? `E: ${act}` : '';
    $('prompt').classList.toggle('show', !!act && player.mode !== 'helm');
    $('actBtn').textContent = player.mode === 'helm' ? 'Let go' : act === 'Climb aboard' ? 'Climb' : 'Helm';
    $('actBtn').disabled = !act;
    const t = phys.telemetry;
    hud.speed.textContent = (Math.max(t.speed, 0) / KN).toFixed(1);
    hud.speed.style.color = t.aground ? '#f0b44c' : '';
    hud.speed.title = t.aground ? 'Aground' : '';
    const hdg = ((THREE.MathUtils.radToDeg(t.heading) + 90) % 360 + 360) % 360;
    hud.hdg.textContent = `${Math.round(hdg).toString().padStart(3, '0')}°`;
    hud.heel.textContent = `${Math.abs(THREE.MathUtils.radToDeg(t.heel)).toFixed(0)}°`;
    hud.awa.textContent = `${Math.round(THREE.MathUtils.radToDeg(t.awa))}° · ${(t.aws / KN).toFixed(0)} kn`;
    hud.hs.textContent = `${hsCache.toFixed(1)} m`;
    hud.sail.style.width = `${Math.round(phys.sailPower * 100)}%`;
    hud.helm.style.left = `${50 + phys.rudder * 45}%`;
  }
  frame++;
  seabed.position.set(water.position.x, 0, water.position.z);
  if (seabed.visible) {
    // Trace caustics for the patch of floor the camera is looking at.
    const dir = controls.target.clone().sub(camera.position);
    let fx = controls.target.x, fz = controls.target.z;
    if (dir.y < -0.02) {
      const t = -camera.position.y / dir.y;
      fx = camera.position.x + dir.x * t; fz = camera.position.z + dir.z * t;
    }
    const ox = fx - camera.position.x, oz = fz - camera.position.z, ol = Math.hypot(ox, oz);
    if (ol > 45) { fx = camera.position.x + (ox / ol) * 45; fz = camera.position.z + (oz / ol) * 45; }
    caustics.update(fx, fz, Math.max(bathy.depth(fx, fz), 0));
  }
  // 1: what is under the water (floor, hull), with depth; 2: the full scene
  water.visible = false;
  renderer.setRenderTarget(sceneRT);
  renderer.render(scene, camera);
  renderer.setRenderTarget(null);
  water.visible = true;
  renderer.render(scene, camera);
  requestAnimationFrame(tick);
}
requestAnimationFrame(tick);
// Test hook: advance the world without drawing (for slow software renderers).
const fastForward = (sec) => { for (let t = 0; t < sec; t += 1 / 60) { stepWorld(1 / 60); if ((t * 60 | 0) % 10 === 0) oceanTex.update(); } oceanTex.update(); prevTarget.set(phys.pos[0], phys.pos[1] + 1.4, phys.pos[2]); };
window.__swell = { ocean, phys, camera, controls, S, sim, fastForward, bathy, caustics, placeIsland, islandProps, boat, THREE, player };
