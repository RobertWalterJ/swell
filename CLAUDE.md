# Swell

Notes for Claude sessions working in this repo.

- Plain static site, no build step. three.js 0.170 is vendored in `vendor/` (from npm) and loaded through an import map in `index.html`.
- `js/ocean.js`, `js/fft.js`, `js/bathy.js` and `js/boatphys.js` must stay free of three.js so they can be tested headless in Node. Test physics changes there before touching the browser.
- Browser storage uses the `swell:` prefix.
- `js/oceanglsl.js` must evaluate the waves exactly as `js/ocean.js` does (same Gerstner formula, same cascade sampling, same shoaling and breaking), or the boat will float on different water from the one drawn. Likewise `BATHY_GLSL` must match `Bathymetry.depth()` in `js/bathy.js`.
- Models are CC0 glTF stored as JSON with the buffer embedded (`assets/ships/`, `assets/island/`, `assets/characters/`), each with its licence beside it. Keep any new asset's licence file next to it.
- One art style: flat-shaded low-poly (Kenney kits, Quaternius, or shapes built in code like `js/laker.js`). No photo-scanned models or photo textures next to them; the owner found the mix jarring.
- Two HUD screens: Simple (default, plain words, for people who don't sail) and Instruments. Keep sailing jargon off the Simple screen. Fast speed is `phys.drive = 5` (forward sail drive only, at the centre of mass); Realistic is 1.
- The Instruments HUD is a facsimile of real yacht kit (`docs/HUD-SPEC.md`): add instruments the way marine electronics draw them, and keep touch targets 48 px or more, frequent controls in the bottom thumb zone, and `env(safe-area-inset-*)` on fixed elements. `js/autopilot.js` stays free of three.js.
- No em dashes in user-facing copy or docs.

## PWA identity rules (shared origin)

This app shares `https://robertwalterj.github.io/` with all of Robert's other apps, so browser storage and Chrome install records are shared. Full rules: `PWA-IDENTITY-RULES.md` in `GPA Work - Claude Cowork\PWA Repos\`.

- Manifest `id` is unique and never the origin root: use `/<repo>/`. `scope` and `start_url` stay in this app's own folder, with no `#fragment`.
- Every cache, localStorage key and IndexedDB name carries this app's prefix.
- The service worker `activate` step deletes only caches with this app's prefix (beware overlapping prefixes). Never call global `caches.match()`; use `caches.open(OWN).then(c => c.match(req))`.
- Never serve `manifest.webmanifest` cache-first. Bump the cache name when the shell changes.
- Never edit a generated `docs/` by hand: fix the source and rebuild.
- Changing the id or scope makes Chrome treat this as a new app: tell Robert to uninstall and reinstall.
- If Chrome says "already installed" when it is not, add an in-page Install button (`beforeinstallprompt`) before anything drastic. Never suggest clearing site data for the whole origin without warning, because it resets every app's saved progress.

## GitHub Actions minutes (standing rule, all of Robert's apps)

Use as few Actions minutes as the work requires. Minutes are shared across
Robert's whole GitHub account; private repositories pay for them (Windows
runners at a higher rate), public ones get standard runners free. On
2026-12-12 repeated releases and CI trial runs used up the allowance and
GitHub stopped starting jobs, which blocked releases in every repo.

- Batch changes into one push. Never push again just to re-run CI; test
  locally first.
- Workflows run only when needed: main or manual dispatch, not every
  branch; skip documentation-only changes (`paths-ignore`); run expensive
  jobs (Windows builds) only when they will publish.
- No trial-and-error on CI in a private repository. If a workflow change
  must be tried, run it once, deliberately, and say what it costs.
- Scheduled jobs: the longest interval that still does the job.
