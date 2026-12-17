# Swell: HUD, controls and UX spec

Written 2026-12-17. The approach is borrowed from AeroSim: there, the screen is a facsimile of the real drone kit (the DJI-style OSD: mode, GPS, battery, pitch ladder, data bar, radar) and the touch controls mirror the real transmitter. Swell does the same for a sailing yacht. Everything on screen is something a real skipper has at the helm, drawn the way marine electronics draw it, and every control works the way the real one does.

## 0. Simple screen first (after the first playtest)

The first playtest on a phone said the interface made little sense and the ship was too slow, and asked the right questions: do these controls change the waves or the boat, is it sailing or powered, what is this world, what should I expect? A facsimile of yacht kit only helps someone who already sails. So the default is now a **Simple** screen, and the yacht kit below became the **Instruments** screen, one press of H (or Settings) away.

- **Say what the game is.** The title states it in three lines: the wind is your engine, race the Island Run, change the weather from the menu.
- **One goal.** The Island Run: six buoys, a gold light on the next, a marker on screen (pinned to the edge with an arrow when it is behind), a timer and a best time.
- **One rule taught.** You can't sail into the wind. The wind widget shows the ship from above, the wind as a big blue arrow and a red NO GO wedge ahead of the bow. A bar under the speed shows how well the sails are filling, in colour and plain words ("Into the wind · turn away", "Wind on the side · good").
- **Fewer controls.** The sails trim themselves; on touch you hold an arrow in each bottom corner to turn (the rudder centres when you let go), and a Sails button steps Full, Half, Down. The wheel and lever stay on the Instruments screen.
- **Coach, not manual.** The first time: how to steer and that there is no engine, then follow the gold light. Later, only when needed: in irons for a few seconds, or a buoy that lies upwind (zig-zag). Each tip at most once every 40 s.
- **The menu splits the world from the ship.** Play (the run, ship, island, laker), Weather (with a line saying it does not steer the ship), Waves, Settings, How to play.
- **Speed.** Fast by default: five times the sails' forward drive, applied at the centre of mass so it adds no heel. 10 to 13 knots on a reach.

## 1. Translation: AeroSim to a sailing yacht

| AeroSim (drone) | What it tells the pilot | Swell (yacht) | Real-world model |
|---|---|---|---|
| Flight mode chip (N, S, M, A) | who is flying | **Helm mode chip**: STBY (hand steering), AUTO (autopilot holds a heading), WIND (holds an angle to the wind) | Autopilot control head (Raymarine p70, B&G Triton) |
| Mode button cycles modes | | **Autopilot keypad**: STBY, AUTO, WIND, -10, -1, +1, +10 | Same keypad, same steps |
| Sticks (throttle, yaw, pitch, roll) | | **Wheel** (holds where you leave it) and **mainsheet** (trim in, ease out) | A yacht wheel and a mainsheet on a winch |
| Pitch ladder, horizon | attitude | **Heel and pitch inclinometer** | Bulkhead clinometer |
| Data bar along the bottom (H.S, V.S, altitude, distance) | numbers at a glance | **Data bar**: BSP (boat speed), DEPTH, HDG, TWS (true wind speed), HEEL, SEA (significant wave height) | Instrument row on the mast or the binnacle |
| Battery and link warnings, STALL | danger | **SHALLOW** depth alarm, **AGROUND**, **IN IRONS** (pointing too close to the wind), **AIS CPA** (collision risk) | Depth sounder alarm, AIS alarm |
| Compass radar | where things are | **Chartplotter**: course-up chart with the island, depth shading, own ship, AIS targets and their closest point of approach | MFD chartplotter with AIS overlay |
| Camera gimbal scale | where the camera points | **Compass tape** across the top with the wind, the island and AIS targets marked on it | Heading tape on a modern MFD |
| Home point | way back | **Island bearing and range** on the tape and the chart | Waypoint |

The one signature instrument is the **wind dial**, because wind is to sailing what attitude is to flight. It is drawn like a real analogue wind instrument: the boat at the centre, the apparent-wind needle, a true-wind marker, the red (port) and green (starboard) close-hauled sectors, the no-go zone, apparent wind speed in the middle and the point of sail written under it (in irons, close-hauled, close reach, beam reach, broad reach, running).

## 2. Look

- **Marine electronics, not a dashboard.** Instrument faces are near-black glass with crisp white numerals, the red and green sector colours sailors already know, and amber for alarms. Night (sun below the horizon) switches every instrument to red-on-black, as real night modes do, so the screen does not dazzle.
- **Type:** IBM Plex Sans Condensed for every number and label (tabular figures, readable at a glance), Fraunces for the title and the logbook headings. Both are open source (OFL), stored in `assets/fonts/`.
- **The sea is the hero.** At rest the HUD covers well under a fifth of the screen. On foot the instruments step back to a ghost; at the helm they come forward. **H** hides everything for screenshots.
- **Motion:** quick fades (150 to 250 ms). Alarms pulse; nothing bounces.

## 3. Screens

- **Title:** the live ocean behind, the camera slowly circling the ship, the wordmark, a loading line while assets arrive, then **Set sail**. Setting sail on a phone also asks for full screen and keeps the screen awake.
- **Sailing (at the helm):** compass tape top centre; helm-mode chip and alarms top left; Chart, Hide HUD and Logbook buttons top right; wind dial bottom left; chartplotter bottom right; data bar bottom centre; wheel, mainsheet and autopilot within thumb reach on touch.
- **On foot:** tape and alarms only, instruments dimmed; a context prompt with its key (E) or a button on touch.
- **Logbook (menu):** a side sheet on desktop, a bottom sheet on a phone, tabbed: Sea, Wind and sky, World (ship, island, laker), Settings (quality, units, haptics), Help (controls and credits). Esc, or Back on Android, closes it. The world keeps running.

## 4. Controls

| Action | Keyboard | Touch |
|---|---|---|
| Steer | A / D (springs back to midships when released) | The wheel, bottom left: drag around it. It holds its angle like a real wheel; double-tap to centre |
| Trim / ease the mainsheet | W / S | The sheet lever, bottom right: drag up to trim, down to ease. It holds |
| Autopilot | P toggles STBY/AUTO, O selects WIND, [ and ] for -1/+1, Shift with them for -10/+10 | The keypad above the wheel |
| Let go / take the helm / climb aboard | E | The action button |
| Walk, run, jump | WASD, Shift, Space | Floating stick on the left (push to the edge to run), Jump on the right |
| Camera | drag, scroll | drag anywhere else, pinch |
| Chart, Hide HUD, Logbook | M, H, Esc | Top-right buttons |

Touching the wheel or the keys while the autopilot is engaged drops it to STBY, as a real autopilot disengages when you grab the wheel.

## 5. Phone rules (carried from the earlier mobile work, which holds up)

- Touch targets 48 px or more, primary controls 64 px; 8 px gaps.
- Frequent controls live in the bottom 40 percent (portrait) or the bottom corners (landscape). The top is read-only or rarely used.
- `viewport-fit=cover` and `env(safe-area-inset-*)` on every fixed element; size with `dvh`.
- No orientation lock; both orientations have a layout.
- Wake lock while sailing; short haptic ticks on alarms and on taking the helm.
- **Phone quality** (automatic on touch devices, switchable in Settings): render scale capped at 1.5, the biggest wave cascade at 64 instead of 128 (measured on a desktop CPU: the ocean drops from 6.3 ms to 2.5 ms a frame, so about 60 percent less on a phone too), a lighter water grid and a smaller caustics map.

## 6. Files

- `index.html`: markup and the stylesheet.
- `js/ui.js`: everything on screen: title, tape, wind dial, chartplotter, data bar, alarms, touch controls, logbook, toasts.
- `js/autopilot.js`: heading and wind-angle hold (a small PD controller on the rudder), testable headless.
- `js/main.js`: wires the UI to the world.
