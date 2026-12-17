import * as THREE from 'three';
import { OrbitControls } from 'three/addons/OrbitControls.js';
import { Ocean } from './ocean.js';
import { makeSkyUniforms, makeSkyDome, sunFrom } from './sky.js';
import { makeWaterGeometry, makeWaterMaterial, OceanTextures } from './water.js';
import { BoatPhysics } from './boatphys.js';
import { BoatView, WakeFoam } from './boat.js';

const KN = 0.514444; // m/s per knot
const STORE = 'swell:settings';

// Compass convention: north is -z, east is +x. Directions are "from".
const DEFAULTS = {
  wind: 14, windFrom: 250, swell: 1.0, swellFrom: 220, swellPeriod: 10,
  chop: 1.0, foam: 0.6, sunElev: 18, sunAz: 235, clouds: 0.45,
};
const PRESETS = {
  calm:   { wind: 5,  swell: 0.4, swellPeriod: 12, chop: 0.7, foam: 0.4, clouds: 0.2 },
  breezy: { wind: 14, swell: 1.0, swellPeriod: 10, chop: 1.0, foam: 0.6, clouds: 0.45 },
  fresh:  { wind: 22, swell: 1.6, swellPeriod: 11, chop: 1.15, foam: 0.75, clouds: 0.6 },
  gale:   { wind: 34, swell: 2.6, swellPeriod: 13, chop: 1.3, foam: 0.9, clouds: 0.85 },
};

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
    foamThreshold: 0.79 + 0.1 * S.foam, foamLife: 1.2 + 2.4 * S.foam,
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
const waterMat = makeWaterMaterial(skyU, oceanTex);
const water = new THREE.Mesh(makeWaterGeometry(), waterMat);
water.frustumCulled = false;
scene.add(water);

const sunLight = new THREE.DirectionalLight(0xffffff, 2.0);
scene.add(sunLight);
const hemi = new THREE.HemisphereLight(0x9fc3e6, 0x0b2a3a, 0.8);
scene.add(hemi);

const phys = new BoatPhysics(ocean);
const boat = new BoatView(phys);
scene.add(boat.group);
const wake = new WakeFoam();
scene.add(wake.mesh);

// Start on a beam reach.
{
  const wt = towardAngle(S.windFrom);
  const h = wt + Math.PI / 2;
  phys.q = [Math.cos(-h / 2), 0, Math.sin(-h / 2), 0];
}

function applyEnvironment() {
  ocean.set(oceanParams());
  const wd = towardAngle(S.windFrom);
  phys.wind = [Math.cos(wd) * S.wind * KN, 0, Math.sin(wd) * S.wind * KN];
  sunFrom(S.sunElev, S.sunAz - 90, skyU.uSunDir.value, skyU.uSunColor.value);
  skyU.uCloud.value = S.clouds;
  skyU.uCloudWind.value.set(Math.cos(wd), Math.sin(wd)).multiplyScalar(0.0004 * (4 + S.wind * 0.3));
  waterMat.uniforms.uFoamAmount.value = 0.5 + 0.6 * S.foam;
  // short chop only breaks once the wind has some weight in it
  waterMat.uniforms.uFoamB.value = THREE.MathUtils.smoothstep(S.wind, 8, 25) * 0.7;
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
  ['chop', (v) => (+v).toFixed(2)],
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
  Object.assign(S, PRESETS[b.dataset.preset]);
  syncUI(); applyEnvironment(); save();
}));
$('panelToggle').addEventListener('click', () => document.body.classList.toggle('panel-open'));
$('helpToggle').addEventListener('click', () => document.body.classList.toggle('help-open'));
syncUI();
applyEnvironment();

// Helm: hold to put the rudder over; it centres again when released.
const keys = new Set();
addEventListener('keydown', (e) => { keys.add(e.key.toLowerCase()); });
addEventListener('keyup', (e) => { keys.delete(e.key.toLowerCase()); });
const touch = { left: false, right: false, ease: false, trim: false };
document.querySelectorAll('[data-hold]').forEach((b) => {
  const k = b.dataset.hold;
  const on = (e) => { e.preventDefault(); touch[k] = true; b.classList.add('on'); };
  const off = () => { touch[k] = false; b.classList.remove('on'); };
  b.addEventListener('pointerdown', on);
  b.addEventListener('pointerup', off);
  b.addEventListener('pointerleave', off);
  b.addEventListener('pointercancel', off);
});

function controlsStep(dt) {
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
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
addEventListener('resize', resize);
resize();

const hud = { speed: $('hSpeed'), hdg: $('hHdg'), heel: $('hHeel'), awa: $('hAwa'), hs: $('hHs'), sail: $('hSail'), helm: $('hHelm') };
let last = performance.now(), frame = 0, hsCache = 0;
const prevTarget = new THREE.Vector3(0, 1, 0);

function significantHeight() {
  let v = 0;
  for (const c of ocean.cascades) {
    let s = 0;
    const n = c.n * c.n;
    for (let i = 0; i < n; i++) { const h = c.disp[i * 4 + 1]; s += h * h; }
    v += s / n;
  }
  return 4 * Math.sqrt(v);
}

function tick(now) {
  const dt = Math.min((now - last) / 1000, 1 / 20);
  last = now;
  controlsStep(dt);
  ocean.update(dt);
  oceanTex.update();
  phys.update(dt);
  boat.update();
  const day = THREE.MathUtils.smoothstep(S.sunElev, -6, 10);
  wake.update(dt, phys, ocean, 0.25 + 0.75 * day);
  skyU.uTime.value += dt;

  // Water grid follows the camera in coarse steps.
  const snap = 8;
  water.position.set(Math.round(camera.position.x / snap) * snap, 0, Math.round(camera.position.z / snap) * snap);
  sky.position.copy(camera.position);

  // Camera follows the boat.
  const tgt = new THREE.Vector3(phys.pos[0], Math.max(phys.pos[1] + 1.4, 0.8), phys.pos[2]);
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
    const t = phys.telemetry;
    hud.speed.textContent = (Math.max(t.speed, 0) / KN).toFixed(1);
    const hdg = ((THREE.MathUtils.radToDeg(t.heading) + 90) % 360 + 360) % 360;
    hud.hdg.textContent = `${Math.round(hdg).toString().padStart(3, '0')}°`;
    hud.heel.textContent = `${Math.abs(THREE.MathUtils.radToDeg(t.heel)).toFixed(0)}°`;
    hud.awa.textContent = `${Math.round(THREE.MathUtils.radToDeg(t.awa))}° · ${(t.aws / KN).toFixed(0)} kn`;
    hud.hs.textContent = `${hsCache.toFixed(1)} m`;
    hud.sail.style.width = `${Math.round(phys.sailPower * 100)}%`;
    hud.helm.style.left = `${50 + phys.rudder * 45}%`;
  }
  frame++;
  renderer.render(scene, camera);
  requestAnimationFrame(tick);
}
requestAnimationFrame(tick);
window.__swell = { ocean, phys, camera, controls, S };
