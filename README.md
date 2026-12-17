# Swell

A browser ocean with a sailing boat on it. The sea is simulated, not animated:
wind waves and swell are generated from an ocean-wave spectrum, whitecaps form
where crests fold over, and the boat floats on, rolls with and is pushed by the
same water you see.

Personal project.

## Run it

Any static file server in this folder, for example:

```
python -m http.server 8811
```

then open <http://localhost:8811>. There is no build step and nothing to install;
three.js is vendored in `vendor/` so it works offline.

## Playing

You captain a sailing ship. There is no engine: the wind pushes the sails and
you steer; the sails trim themselves. Point within about 30 degrees of the wind
and the ship stops, so to reach somewhere upwind you zig-zag (tack).

Setting sail starts the **Island Run**: six buoys around the island, in order,
timed, with your best time kept. The next buoy carries a gold light and a
marker on screen; the menu has Free sail for no buoys.

Two screens. **Simple** (the default) shows speed, a bar for how well the sails
are filling, a wind widget with the no-go zone, the map and where to go, with
short coaching tips the first time. **Instruments** is a facsimile of real
yacht kit (spec: `docs/HUD-SPEC.md`). `H` switches between them.

Ship speed is **Fast** by default: the sails get five times their forward drive
(applied at the centre of mass, so heel is unchanged), so a reach in 14 knots
of wind makes 10 to 13 knots. **Realistic** is the plain physics, 3 to 5 knots
for the heavy ship.

## Controls

| Action | Keyboard | Touch, Simple | Touch, Instruments |
|---|---|---|---|
| Steer | `A` / `D` (centres when released) | Hold the arrows in the bottom corners | The wheel: holds its angle, double-tap to centre |
| Sails | `W` raise, `S` lower | The Sails button: Full, Half, Down | The mainsheet lever |
| Autopilot | `P` Auto/Standby, `O` Wind, `[` `]` one degree, `Shift` for ten | | The keypad. Grabbing the wheel disengages it |
| Leave or take the wheel, climb aboard | `E` | The action button | The action button |
| Walk, run, jump | `W A S D`, `Shift`, `Space` | Drag on the left (to the edge to run), Jump | same |
| Map zoom, map, screens, menu | click the map, `M`, `H`, `Esc` | tap the map, top-right buttons | same |

The menu holds the Island Run, the ship, the island and the laker (Play), the
weather presets, wind and sky (Weather), fine wave control (Waves), settings
and How to play.

## How it works

| Piece | File | Method |
|---|---|---|
| Wave spectrum | `js/ocean.js` | JONSWAP wind sea (fetch-limited, cos-2s spreading) plus a narrow swell peak scaled to a chosen significant height |
| Wave surface | `js/ocean.js`, `js/fft.js` | Tessendorf's method: random spectrum amplitudes evolved with deep-water dispersion, summed by inverse FFT each frame. Three cascades (517 m at 128², 61 m at 64², 13.7 m at 64²) cover separate wavenumber bands, so no energy is counted twice, and each keeps its shortest wave at 8 or more texels so nothing aliases. About 9,000 wave components in all, from 0.4 m ripples to 500 m swell. |
| Rolling waves | `js/ocean.js`, `js/oceanglsl.js` | Six art-directed, long-crested Gerstner waves on top of the spectrum, the way stylised game oceans get their big hills. Steepness is shared out so crests sharpen without looping. Evaluated identically on the CPU (physics) and the GPU (drawing). |
| Choppy crests | `js/ocean.js` | Horizontal displacement sharpens crests and broadens troughs |
| Whitecaps | `js/oceanglsl.js`, `js/interact.js`, `js/water.js` | Jacobian of the combined horizontal displacement (all three cascades plus the rolling waves): where it drops below a threshold the surface is folding. Near the boat a GPU simulation keeps the foam and lets it fade over seconds into streaks; further out it is drawn instantaneously. |
| Wake | `js/interact.js` | A 256 m GPU grid that follows the boat runs a 2D wave equation. The hull pushes water aside as it moves, so the bow wave and the V of the wake come out of the simulation. Steep wake waves break into foam, and the stern wash lays a trail that lasts about 20 seconds and spreads as it ages. Same idea as Crest's dynamic waves. |
| Water shading | `js/water.js` | Fresnel reflection of the same sky function the dome uses, sun glint, light scattered through backlit crests, distance haze. The sea is masked inside the hull. |
| Transparency | `js/water.js`, `js/main.js` | Everything but the water is drawn first into a texture with depth. The water looks up what lies beneath, offset by the wave normal (refraction), and dims it by the water it passes through, red first, then green (Beer-Lambert absorption); the Clarity slider sets the absorption. |
| Sea floor | `js/bathy.js`, `js/seabed.js` | One depth function, written in JavaScript and GLSL, shapes the floor, the waves and the boat's grounding: a flat bed, or an island with dunes, a beach, a 60 m shelf and a drop-off. The floor is lit by sunlight refracted into the water and dimmed on the way down. |
| Caustics | `js/caustics.js` | Evan Wallace's method (WebGL Water): a 320² grid of the real surface sends sun rays through the waves by Snell's law to the floor; each little triangle's light grows by how much it shrank. That gives a 64 m light map around where the camera looks, with contrast falling with depth (the sun is a disc). Beyond the map, a drawn pattern stands in. |
| Shoaling and surf | `js/ocean.js`, `js/oceanglsl.js` | Over a floor, each rolling wave grows as it slows (linear shoaling) until the sea's significant height passes 0.6 times the depth; there it breaks: height capped by depth, crest sharpened and pitched forward until the surface folds, which the whitecap test turns to whitewater. A band of swash foam laps the waterline. The spectrum's waves fade over the last 4 m. |
| Boat physics | `js/boatphys.js` | Jacques Kerner's model (Just Cause 3): the hull is a triangle mesh, each triangle is clipped at the surface, and each wet piece gets hydrostatic pressure plus pressure and skin-friction drag relative to the moving water. Sail lift and drag from the apparent wind, a rudder foil, ballast keel. Hull specs for each boat in `SPECS`. Hull points below the sea floor meet a stiff, damped spring and sand friction, so the ship runs aground. |
| Ships | `js/boat.js`, `assets/ships/` | Kenney's CC0 pirate ship (glTF), floated on a physics hull sized to it, with square sails braced to the wind; or the built-in procedural sloop |
| Player | `js/player.js` | A character who takes the helm, walks the decks, jumps overboard, swims and wades ashore. On board, position is kept in the ship's frame so you ride the roll and pitch; decks, stairs and rails are found by casting rays at the drawn ship model, so no hand-made collider is needed. In the water you bob on the same waves the ship floats on. |
| Island dressing | `js/main.js`, `js/seabed.js`, `assets/island/` | One art style throughout: Kenney's CC0 low-poly palms and rocks, and a stylized beach in flat colour bands taken from the same palette (dry sand, wet sand, sea bed, grass caps) with crisp edges and no photo textures |
| Instruments | `js/ui.js`, `index.html` | Drawn on 2D canvases like marine electronics: a compass tape with wind, autopilot, island and AIS marks; an analogue wind dial with red and green close-hauled sectors, the apparent-wind needle and a true-wind mark; a course-up chartplotter with the island's coast and 5 m line, your track and AIS targets with their closest point of approach; a data bar (boat speed, depth under the keel, heading, true wind, heel, sea height). Alarms for shallow water, grounding, being in irons and AIS collision risk. Values are damped as real displays are. Night (sun below the horizon) turns every instrument red |
| Autopilot | `js/autopilot.js` | STBY, AUTO (hold a heading) and WIND (hold an angle to the true wind), a PD controller with a slow integral that trims out weather helm. No three.js, tested headless |
| Phone quality | `js/main.js`, `js/ocean.js`, `js/caustics.js` | On touch devices (or by choice in Settings): render scale capped at 1.5, no MSAA, the largest wave cascade at 64 instead of 128 (CPU ocean 6.3 ms to 2.5 ms a frame on a desktop), a lighter water grid and a 256 caustics map |
| Island Run | `js/course.js`, `js/main.js`, `js/ui.js` | Six low-poly buoys laid in clear water round the island (searched outward to 14 m depth, plus 70 m), going round whichever way puts buoy 1 ahead of the bow. Each rides the waves; the next has a gold light and a ring the size of its pass radius (35 m for the ship). The marker over it is projected each frame and pins to the screen edge, pointing the way to turn, when it is behind you |
| Laker | `js/laker.js` | An original Great Lakes bulk freighter built in code from faceted shapes (190 m, pilothouse forward, engine house and funnel aft, 19 hatches, self-unloading boom). She steams at about 11 knots on a lane across your view, 320 m off, and heaves, pitches and rolls from four samples of the same water the boat floats on. Logbook: World, Laker and Send her past. Shows on the chart as an AIS target |

The FFTs run on the CPU (about 5 ms a frame on a laptop). That is deliberate:
the physics reads the very same displacement arrays the GPU draws, so the boat
and the water can never disagree.

`js/ocean.js`, `js/bathy.js` and `js/boatphys.js` don't depend on three.js, so they can be
tested headless in Node. In the browser, `window.__swell.fastForward(seconds)`
advances the simulation without drawing, for testing on slow renderers.

## Credits

- Pirate ship, palms and rocks: [Pirate Kit](https://kenney.nl/assets/pirate-kit) by Kenney, CC0 (`assets/ships/` and `assets/island/`, licence beside each)
- Caustics technique: Evan Wallace, [WebGL Water](https://github.com/evanw/webgl-water) (MIT). Reimplemented here for an FFT ocean, no code copied.
- Character: RobotExpressive by Tomás Laulhé (Quaternius), CC0, from the three.js examples (`assets/characters/`)
- Type: [Fraunces](https://github.com/undercasetype/Fraunces) and [IBM Plex Sans Condensed](https://github.com/IBM/plex), SIL Open Font License (`assets/fonts/`, licences beside them)
- three.js 0.170 (MIT), vendored in `vendor/`

## References

- Jerry Tessendorf, *Simulating Ocean Water* (2001)
- Jacques Kerner, *Water interaction model for boats in video games* (2015)
- Huw Bowles et al., *Multi-resolution Ocean Rendering in Crest Ocean System* (SIGGRAPH 2019)
- Mark Finch, *Effective Water Simulation from Physical Models* (GPU Gems, 2004), for Gerstner waves
- Hasselmann et al., JONSWAP spectrum (1973)
- Evan Wallace, *Rendering Realtime Caustics in WebGL* (2016)
- Robert Dean and Robert Dalrymple, *Water Wave Mechanics for Engineers and Scientists*, for shoaling and depth-limited breaking
