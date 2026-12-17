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
import { Laker, LAKER } from './laker.js';
import { UI } from './ui.js';
import { Course } from './course.js';
import { Autopilot, wrap180, wrap360 } from './autopilot.js';
import { SPECS } from './boatphys.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const KN = 0.514444; // m/s per knot
const STORE = 'swell:settings';

// Compass convention: north is -z, east is +x. Directions are "from".
const DEFAULTS = {
  wind: 14, windFrom: 250, swell: 0.6, swellFrom: 220, swellPeriod: 10,
  rollHeight: 1.6, rollLength: 90, rollFrom: 235, rollSharp: 0.55,
  floor: 0, clarity: 0.6, island: true, laker: true,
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

// --- quality and the interface --------------------------------------------
// Phones get a lighter sea: lower render scale, a 64-cell largest cascade,
// a lighter water grid and caustics map. Auto picks by the pointer type.
const touch = matchMedia('(pointer: coarse)').matches || navigator.maxTouchPoints > 1 && !matchMedia('(pointer: fine)').matches;
const quality = S.quality === 'high' || S.quality === 'phone' ? S.quality : touch ? 'phone' : 'high';
const lite = quality === 'phone';
const ui = new UI({ S, save, touch });
ui.progress(0.05, 'Raising the sea');

// --- renderer and scene ---------------------------------------------------
const canvas = document.getElementById('view');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: !lite, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, lite ? 1.5 : 2));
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

const ocean = new Ocean(oceanParams(), { big: lite ? 64 : 128 });
const oceanTex = new OceanTextures(renderer, ocean);
const skyU = makeSkyUniforms();
const sky = makeSkyDome(skyU);
scene.add(sky);
const oceanU = makeOceanUniforms(oceanTex);
const sim = new Interaction(renderer, oceanU);
const waterMat = makeWaterMaterial(skyU, oceanU, sim);
const foamThr = () => 0.6 + 0.16 * S.foam;
const foamLife = () => 1.2 + 2.4 * S.foam;
const water = new THREE.Mesh(makeWaterGeometry(lite ? 200 : 320), waterMat);
water.frustumCulled = false;
scene.add(water);
const bathy = new Bathymetry();
ocean.bathy = bathy;
const caustics = new Caustics(renderer, oceanU, skyU.uSunDir.value, lite);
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
ui.progress(0.2, 'Rigging the ship');
const model = S.boat === 'galleon' ? await loadShip() : null;
const spec = model ? SPECS.galleon : SPECS.sloop;
const phys = new BoatPhysics(ocean, spec);
// Fast (default) gives the sails five times the forward drive: a reach in
// 14 kn of wind makes 10 to 13 kn instead of 4. Realistic is plain physics.
const applySpeed = () => { phys.drive = S.speed === 'real' ? 1 : 5; };
applySpeed();
ui.on('speed', () => { applySpeed(); ui.toast(S.speed === 'real' ? 'Realistic speed' : 'Fast sailing'); });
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
  for (let i = 0, palms = 0; i < 400 && palms < 18; i++) {
    const a = rnd() * Math.PI * 2, r = rnd() * (bathy.R + 10);
    const x = bathy.cx + Math.cos(a) * r, z = bathy.cz + Math.sin(a) * r;
    const h = -bathy.depth(x, z);
    if (h < 0.7) continue;
    if (islandProps.children.some((o) => Math.hypot(o.position.x - x, o.position.z - z) < 4)) continue;
    put(rnd() < 0.6 ? 'palm-detailed-bend' : 'palm-detailed-straight', x, z, 2 + rnd() * 0.6, 0.1);
    palms++;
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
  islandChart();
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
  ui.paintRanges();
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
// A Great Lakes freighter steaming past on a lane across your view.
const laker = new Laker(scene, ocean);
function lakerRoute(lead) {
  const v = camera.getWorldDirection(new THREE.Vector3());
  laker.route(phys.pos[0], phys.pos[2], v.x, v.z, 320, lead);
}
function applyLaker() {
  if (S.laker && !laker.group.visible) lakerRoute(500);
  laker.group.visible = S.laker;
  $('lakerBtn').classList.toggle('on', S.laker);
}
$('lakerBtn').addEventListener('click', () => { S.laker = !S.laker; applyLaker(); save(); });
$('lakerHere').addEventListener('click', () => { S.laker = true; laker.group.visible = false; applyLaker(); save(); });
$('islandHere').addEventListener('click', () => {
  S.island = true;
  placeIsland();
  applyEnvironment(); save();
});
// The Island Run: six buoys around the island.
const course = new Course(scene, ocean);
const fmtT = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
function startRun() {
  if (!S.island) { S.island = true; placeIsland(); applyEnvironment(); save(); }
  course.layout(bathy, phys.pos[0], phys.pos[2], phys.telemetry.heading);
  course.start(model ? 35 : 22);
  ui.hideResult();
  ui.toast('Island Run · sail to buoy 1');
}
course.onPass = (i, t) => { ui.toast(`Buoy ${i} done · ${fmtT(t)}`); ui.buzz([15, 40, 15]); };
course.onFinish = (t) => {
  const best = S.bestRun || Infinity, isBest = t < best;
  if (isBest) { S.bestRun = t; save(); }
  ui.finished(t, Math.min(t, best), isBest);
  paintBest();
};
const paintBest = () => { $('bestT').textContent = S.bestRun ? `Your best: ${fmtT(S.bestRun)}.` : ''; };
paintBest();
ui.on('run', startRun);
ui.on('free', () => { course.stop(); ui.hideResult(); ui.toast('Free sailing'); });
ui.on('sails', () => {
  const v = phys.sailPower > 0.75 ? 0.5 : phys.sailPower > 0.05 ? 0 : 1;
  ui.input.sheet = v;
  ui.toast(v === 1 ? 'Sails up' : v === 0 ? 'Sails down' : 'Half sail');
});
document.querySelectorAll('[data-boat]').forEach((b) => {
  b.classList.toggle('on', b.dataset.boat === (model ? 'galleon' : 'sloop'));
  b.addEventListener('click', () => { S.boat = b.dataset.boat; save(); location.reload(); });
});
ui.progress(0.45, 'Planting palms');
await loadProps();
boat.update();
ui.progress(0.7, 'Mustering the crew');
player = new Player({ scene, boat, phys, ocean, bathy, model: await loadCharacter() });
applyLaker();
bathy.set({ base: OPEN_OCEAN });
placeIsland();
syncUI();
applyEnvironment();

// Input: keyboard, and the touch wheel, mainsheet lever and stick from ui.js.
const keys = new Set();
addEventListener('keydown', (e) => { if (e.target.tagName !== 'INPUT') keys.add(e.key.toLowerCase()); });
addEventListener('keyup', (e) => { keys.delete(e.key.toLowerCase()); });
addEventListener('blur', () => keys.clear());
const live = () => ui.playing && !document.body.classList.contains('log-open');

// Walking input: keys, or the floating stick on touch.
function walkInput() {
  if (!live()) return { fwd: 0, right: 0, run: false, jump: false };
  const k = (...n) => n.some((x) => keys.has(x));
  const m = ui.input.move;
  return {
    fwd: THREE.MathUtils.clamp((k('w', 'arrowup') ? 1 : 0) - (k('s', 'arrowdown') ? 1 : 0) + m.y, -1, 1),
    right: THREE.MathUtils.clamp((k('d', 'arrowright') ? 1 : 0) - (k('a', 'arrowleft') ? 1 : 0) + m.x, -1, 1),
    run: keys.has('shift') || ui.input.run,
    jump: keys.has(' ') || ui.input.jump,
  };
}
addEventListener('keydown', (e) => {
  if (!live()) return;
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
    ui.toast(player.mode === 'helm' ? 'You have the helm' : was === 'helm' ? (autopilot.mode !== 'stby' ? 'Helm left on autopilot' : 'Left the helm') : 'Climbed aboard');
    ui.buzz(18);
    if (player.mode === 'helm') ui.input.wheel = phys.rudder;
  }
}
ui.on('action', doAction);

// Autopilot: steers even when you walk away from the wheel.
const autopilot = new Autopilot();
const compassHdg = () => wrap360(THREE.MathUtils.radToDeg(phys.telemetry.heading) + 90);
const trueWindAngle = () => wrap180(S.windFrom - compassHdg());
ui.on('ap', (cmd) => {
  const was = autopilot.mode;
  if (cmd === 'toggle') cmd = autopilot.mode === 'stby' ? 'auto' : 'stby';
  if (cmd === 'stby' || cmd === 'auto' || cmd === 'wind') {
    autopilot.engage(cmd, compassHdg(), trueWindAngle());
    if (cmd === 'stby' && was !== 'stby') ui.toast('Autopilot off · hand steering');
    if (cmd === 'auto') ui.toast(`Autopilot holding ${String(autopilot.heading).padStart(3, '0')}°`);
    if (cmd === 'wind') ui.toast(`Wind vane holding ${Math.abs(autopilot.twa)}° to the wind`);
  } else if (autopilot.mode !== 'stby') autopilot.adjust(+cmd);
});

let steering = false;
function controlsStep(dt) {
  const k = (...n) => live() && n.some((x) => keys.has(x));
  const atHelm = player && player.mode === 'helm';
  const steerKey = atHelm && (k('a', 'arrowleft') || k('d', 'arrowright'));
  const simpleTouch = touch && ui.hudMode === 'simple';
  steering = atHelm && (steerKey || (simpleTouch && ui.input.steer !== 0) || ui.input.wheelHeld);
  // grabbing the wheel disengages the autopilot, as on a real yacht
  if (autopilot.mode !== 'stby' && atHelm && (steerKey || ui.input.grabbed)) {
    autopilot.engage('stby');
    ui.toast('Autopilot off · hand steering');
  }
  ui.input.grabbed = false;
  let target;
  const ap = autopilot.steer(compassHdg(), S.windFrom, dt);
  if (ap !== null) target = ap;
  else if (!atHelm) target = 0; // nobody at the wheel: the rudder comes back amidships
  else if (steerKey) {
    target = (k('d', 'arrowright') ? 1 : 0) - (k('a', 'arrowleft') ? 1 : 0);
    ui.input.wheel = phys.rudder;
  } else if (simpleTouch) target = ui.input.steer; // hold to turn, let go to centre
  else target = touch ? ui.input.wheel : 0;
  phys.rudder += THREE.MathUtils.clamp(target - phys.rudder, -dt * 1.6, dt * 1.6);
  if (!atHelm) return;
  const up = k('w', 'arrowup'), down = k('s', 'arrowdown');
  if (up || down) ui.input.sheet = null;
  if (up) phys.sailPower = Math.min(1, phys.sailPower + dt * 0.5);
  if (down) phys.sailPower = Math.max(0, phys.sailPower - dt * 0.5);
  if (ui.input.sheet !== null) phys.sailPower += THREE.MathUtils.clamp(ui.input.sheet - phys.sailPower, -dt * 0.8, dt * 0.8);
}

// The island on the chart: the coastline and the 5 m line, traced by rays.
function islandChart() {
  if (!S.island) return ui.setIsland(null, null);
  const was = bathy.island;
  bathy.island = true;
  const trace = (level) => {
    const pts = [];
    for (let i = 0; i < 96; i++) {
      const a = (i / 96) * Math.PI * 2, c = Math.cos(a), s = Math.sin(a);
      let r = 0;
      while (r < bathy.R + 300 && bathy.depth(bathy.cx + c * r, bathy.cz + s * r) < level) r += 1.5;
      pts.push([bathy.cx + c * r, bathy.cz + s * r]);
    }
    return pts;
  };
  ui.setIsland(trace(0), trace(5));
  bathy.island = was;
}

// --- loop -----------------------------------------------------------------
function resize() {
  const w = innerWidth, h = innerHeight;
  renderer.setSize(w, h, false);
  const db = renderer.getDrawingBufferSize(new THREE.Vector2());
  waterMat.uniforms.uResolution.value.copy(db);
  // the opaque pass can be a little lower resolution: it is seen through water
  sceneRT.setSize(Math.ceil(db.x * (lite ? 0.6 : 0.75)), Math.ceil(db.y * (lite ? 0.6 : 0.75)));
  camera.aspect = w / h;
  camera.fov = w < h ? 72 : 55; // portrait phones see more sea around the ship
  camera.updateProjectionMatrix();
}
addEventListener('resize', resize);
resize();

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

const wpTmp = new THREE.Vector3();
// Everything the instruments show, as plain numbers.
function hudState() {
  const t = phys.telemetry, h = t.heading;
  const hdg = compassHdg();
  const fx = Math.cos(h), fz = Math.sin(h);
  // apparent wind: the true wind minus the boat's own motion
  const awx = phys.wind[0] - phys.vel[0], awz = phys.wind[2] - phys.vel[2];
  const fromX = -awx, fromZ = -awz;
  const awa = THREE.MathUtils.radToDeg(Math.atan2(fromX * -fz + fromZ * fx, fromX * fx + fromZ * fz));
  const px = phys.pos[0], pz = phys.pos[2];
  const bearing = (x, z) => wrap360(THREE.MathUtils.radToDeg(Math.atan2(x - px, -(z - pz))));
  const raw = bathy.depth(px, pz);
  const depth = raw > 120 ? null : Math.max(0, raw - spec.depth);
  const targets = [];
  if (laker.group.visible) {
    const lp = laker.group.position, d = laker.dir, v = LAKER.speed;
    const vx = d.x * v, vz = d.y * v;
    const rx = lp.x - px, rz = lp.z - pz, rvx = vx - phys.vel[0], rvz = vz - phys.vel[2];
    const rv2 = rvx * rvx + rvz * rvz;
    const tcpa = rv2 > 1e-6 ? -(rx * rvx + rz * rvz) / rv2 : 0;
    const cpa = Math.hypot(rx + rvx * Math.max(tcpa, 0), rz + rvz * Math.max(tcpa, 0));
    targets.push({ name: 'Huronic Star', short: 'HURONIC STAR', x: lp.x, z: lp.z, vx, vz, cogRad: Math.atan2(d.y, d.x), sog: v, len: LAKER.L, cpa, tcpa, bearing: bearing(lp.x, lp.z), range: Math.hypot(rx, rz) });
  }
  let island = null;
  if (S.island) {
    const r = Math.max(0, Math.hypot(bathy.cx - px, bathy.cz - pz) - bathy.R);
    island = { bearing: bearing(bathy.cx, bathy.cz), range: r };
  }
  // the course, and where its next buoy is on screen
  let cr = null, wp = null;
  if (course.state !== 'idle') {
    const m = course.next;
    cr = { state: course.state, index: course.index, n: course.marks.length, t: course.t, marks: course.marks };
    if (m) {
      cr.dist = Math.max(0, Math.hypot(m.x - px, m.z - pz) - course.radius * 0.5);
      cr.bearing = bearing(m.x, m.z);
      cr.upwind = Math.abs(wrap180(cr.bearing - S.windFrom)) < 40;
      const v = wpTmp.set(m.x, ocean.heightAt(m.x, m.z) + 10, m.z).project(camera);
      wp = { sx: (v.x + 1) / 2 * innerWidth, sy: (1 - v.y) / 2 * innerHeight, behind: v.z > 1 };
    }
  }
  return {
    course: cr, wp, steering,
    mode: player.mode, action: player.action(),
    status: player.mode === 'deck' ? 'On deck' : player.swimming ? 'Swimming' : 'Ashore',
    ap: { mode: autopilot.mode, target: autopilot.target(S.windFrom), twa: autopilot.twa },
    hdg, heading: h, bsp: Math.max(t.speed, 0) / KN, depth, tws: S.wind, twd: S.windFrom, twa: trueWindAngle(),
    awa, aws: Math.hypot(awx, awz) / KN, heel: THREE.MathUtils.radToDeg(t.heel), sea: hsCache,
    sail: phys.sailPower, rudder: phys.rudder, aground: !!t.aground, night: S.sunElev < -1,
    pos: { x: px, z: pz }, targets, island,
  };
}

// Title: the camera circles the ship slowly until you set sail.
let titleT = 0;
function titleCamera(dt) {
  titleT += dt;
  const a = titleT * 0.06 + 2.2, r = helmDist * 3.2;
  const cx = phys.pos[0], cz = phys.pos[2];
  camera.position.set(cx + Math.cos(a) * r, Math.max(phys.pos[1], 0) + helmDist * 0.75, cz + Math.sin(a) * r);
  controls.target.set(cx, phys.pos[1] + helmDist * 0.25, cz);
  camera.lookAt(controls.target);
  prevTarget.copy(controls.target);
}
ui.on('start', () => {
  // settle in behind the ship, a little off the quarter
  const h = phys.telemetry.heading, d = helmDist * (innerWidth < innerHeight ? 3.1 : 2.4);
  camera.position.set(phys.pos[0] - Math.cos(h - 0.5) * d, phys.pos[1] + helmDist * 0.6, phys.pos[2] - Math.sin(h - 0.5) * d);
  prevTarget.set(phys.pos[0], Math.max(phys.pos[1] + 1.4, 0.8), phys.pos[2]);
  controls.target.copy(prevTarget);
  controls.update();
  if (S.autoRun !== false) startRun();
});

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
  laker.update(dt, camera.position, camera.getWorldDirection(new THREE.Vector3()));
  course.update(ui.playing ? dt : 0, phys.pos[0], phys.pos[2], skyU.uTime.value);
  if (!ui.playing && !window.__camHold) titleCamera(dt);
  else if (!window.__camHold) { // tests can park the camera
    controls.target.copy(smooth);
    camera.position.add(delta);
    controls.update();
  }
  // keep the camera above the water
  const wy = ocean.heightAt(camera.position.x, camera.position.z) + 0.8;
  if (camera.position.y < wy) camera.position.y = wy;

  if (frame % 30 === 0) {
    hsCache = significantHeight();
    waterMat.uniforms.uHs.value = Math.max(hsCache, 0.2);
  }
  ui.update(hudState());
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
ui.ready();
requestAnimationFrame(tick);
// Test hook: advance the world without drawing (for slow software renderers).
const fastForward = (sec) => { for (let t = 0; t < sec; t += 1 / 60) { stepWorld(1 / 60); if ((t * 60 | 0) % 10 === 0) oceanTex.update(); } oceanTex.update(); prevTarget.set(phys.pos[0], phys.pos[1] + 1.4, phys.pos[2]); };
window.__swell = { ocean, phys, camera, controls, S, sim, fastForward, bathy, caustics, placeIsland, islandProps, boat, THREE, player, laker, ui, autopilot, course, startRun };
