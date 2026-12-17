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
| Wave surface | `js/ocean.js`, `js/fft.js` | Tessendorf's method: random spectrum amplitudes evolved with deep-water dispersion, summed by inverse FFT each frame. Two cascades (517 m at 128², 63 m at 64²) cover separate wavenumber bands so no energy is counted twice. |
| Choppy crests | `js/ocean.js` | Horizontal displacement sharpens crests and broadens troughs |
| Whitecaps | `js/ocean.js`, `js/water.js` | Jacobian of the displacement: where it falls below a threshold the surface is folding. Foam builds up there and decays over a few seconds, then is broken up with noise in the shader. |
| Water shading | `js/water.js` | Fresnel reflection of the same sky function the dome uses, sun glint, light scattered through backlit crests, distance haze |
| Boat physics | `js/boatphys.js` | Jacques Kerner's model (Just Cause 3): the hull is a triangle mesh, each triangle is clipped at the surface, and each wet piece gets hydrostatic pressure plus pressure and skin-friction drag relative to the moving water. Sail lift and drag from the apparent wind, a rudder foil, ballast keel. |
| Boat and wake | `js/boat.js` | Lofted hull, rig, sails that swing to leeward, foam trail riding the surface |

The FFTs run on the CPU (about 5 ms a frame on a laptop). That is deliberate:
the physics reads the very same displacement arrays the GPU draws, so the boat
and the water can never disagree.

`js/ocean.js` and `js/boatphys.js` don't depend on three.js, so they can be
tested headless in Node.

## References

- Jerry Tessendorf, *Simulating Ocean Water* (2001)
- Jacques Kerner, *Water interaction model for boats in video games* (2015)
- Hasselmann et al., JONSWAP spectrum (1973)
