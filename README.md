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

## Controls

- **Helm:** hold `A` / `D` (or the arrow buttons) to put the tiller over. It centres when released.
- **Sails:** `W` trims in for more power, `S` eases and spills wind. Sails trim themselves to the apparent wind; the boat can't point closer than about 30 degrees.
- **Camera:** drag to orbit, scroll or pinch to zoom.
- **Menu:** sea-state presets (Calm, Breezy, Fresh, Gale), wind, swell, choppiness, whitecaps, sun and cloud.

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
| Boat physics | `js/boatphys.js` | Jacques Kerner's model (Just Cause 3): the hull is a triangle mesh, each triangle is clipped at the surface, and each wet piece gets hydrostatic pressure plus pressure and skin-friction drag relative to the moving water. Sail lift and drag from the apparent wind, a rudder foil, ballast keel. Hull specs for each boat in `SPECS`. |
| Ships | `js/boat.js`, `assets/ships/` | Kenney's CC0 pirate ship (glTF), floated on a physics hull sized to it, with square sails braced to the wind; or the built-in procedural sloop |

The FFTs run on the CPU (about 5 ms a frame on a laptop). That is deliberate:
the physics reads the very same displacement arrays the GPU draws, so the boat
and the water can never disagree.

`js/ocean.js` and `js/boatphys.js` don't depend on three.js, so they can be
tested headless in Node. In the browser, `window.__swell.fastForward(seconds)`
advances the simulation without drawing, for testing on slow renderers.

## Credits

- Pirate ship: [Pirate Kit](https://kenney.nl/assets/pirate-kit) by Kenney, CC0 (`assets/ships/License-Kenney-Pirate-Kit.txt`)
- three.js 0.170 (MIT), vendored in `vendor/`

## References

- Jerry Tessendorf, *Simulating Ocean Water* (2001)
- Jacques Kerner, *Water interaction model for boats in video games* (2015)
- Huw Bowles et al., *Multi-resolution Ocean Rendering in Crest Ocean System* (SIGGRAPH 2019)
- Mark Finch, *Effective Water Simulation from Physical Models* (GPU Gems, 2004), for Gerstner waves
- Hasselmann et al., JONSWAP spectrum (1973)
