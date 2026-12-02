# Satellite Tracker: design + build plan

## Context
The user wants a big, complex, niche project to get more experience building with AI. They've already made websites and a daily-life dashboard. Constraints they set:
- **Completely free to run**: no paid AI APIs, no paid hosting. There's no AI inside the app; the AI experience is building it with Claude.
- **Product quality**: "sell later, maybe", but not a business now.
- **Niche and technically hard**, not a basic CRUD app.

They chose a **satellite tracker web app** focused on a **live 3D globe** and **pass predictions** ("the ISS is visible from your house tonight at 19:42, look NW").
The working folder (`c:\Users\12604123\Documents\New Project december`) is empty and is not a git repo yet.

## Goals / non-goals / anti-goals
- **Goals:** a smooth real-time 3D globe with thousands of satellites; click a satellite for details and its orbit; accurate *visible* pass predictions for the user's location; alerts; installable on phone and PC; free hosting.
- **Non-goals (v1):** user accounts, any backend server, AI features, native mobile apps, AR sky view, ham-radio tools (both are possible later "pro" features).
- **Anti-goals:** a laggy globe, and predictions that turn out wrong. Accuracy is what makes the app credible.

## Approach (chosen)
Considered: Three.js + satellite.js; CesiumJS (a ready-made globe, less learning, heavy); Three.js + a self-written SGP4 (weeks of extra math).
**Picked: Three.js + satellite.js.** The user builds the 3D side themselves. The library handles SGP4. The pass-prediction engine is our own code, because no library provides it.

## Stack (Claude's calls)
Vite + TypeScript, Three.js, satellite.js (OMM/JSON input via `json2satrec`), Vitest for tests, a Web Worker for propagation, and a PWA (installable, works offline). Deployed to GitHub Pages with GitHub Actions. Data comes from CelesTrak's GP API in JSON form, by group: stations, visual, starlink, gps-ops, weather, active. It's cached in IndexedDB with a timestamp and refreshed at most every ~2h, following CelesTrak's rate guidance.

## Project layout
```
src/
  data/       celestrak.ts (fetch+cache), catalog.ts (groups, search)
  orbit/      propagate.ts, propagate.worker.ts, frames.ts (ECI→ECEF→geodetic, look angles)
  astro/      sun.ts (sun position, own implementation), shadow.ts (Earth-shadow test)
  passes/     predictor.ts (rise/culmination/set search), visibility.ts
  globe/      scene.ts, earth.ts (day/night shader, atmosphere), satellites.ts (instanced points), orbitPath.ts, picking.ts
  ui/         timeControls, infoPanel, searchFilter, passList, skyChart (polar plot), location
  app.ts, main.ts
tests/        unit tests per module + reference pass fixtures
```

## Milestones
1. **Setup:** `git init`, Vite+TS scaffold, lint/test, and a GitHub Pages deploy workflow. Save this design to `docs/superpowers/specs/2026-12-02-satellite-tracker-design.md`.
2. **Data layer:** fetch, parse and cache CelesTrak groups; handle offline use and stale data; tests with fixture JSON.
3. **Globe:** Earth with a NASA Blue Marble texture (public domain), a day/night terminator driven by the real sun position, atmosphere glow, starfield, orbit camera controls.
4. **Satellites live:** propagate all objects in a worker on a set interval and interpolate per frame; draw them as one InstancedMesh/Points buffer, coloured by group. Time controls: live, speed-up, scrub. **Target: 60 fps with ~10k objects on a mid-range laptop.**
5. **Interaction:** pick a satellite with a raycast; info panel (name, NORAD id, altitude, speed, period, inclination); orbit path over one period plus ground track; search and group filters.
6. **Pass engine (TDD, pure TS):** observer from geolocation or manual entry. A coarse time-step scan for elevation crossing 0°, bisection to refine rise/set, golden-section search for culmination, azimuth/elevation along the path. Visibility = the satellite is sunlit (cylindrical shadow model, upgradeable to a cone model) **and** the sun is below −6° at the observer. Validate against reference passes for fixed TLEs and times (from Heavens-Above/N2YO); the target is within ±1 min of their times and a few degrees of their angles.
7. **Passes UI:** list of upcoming visible passes, a polar sky chart for each pass with compass directions, and "show on globe" (jumps time to the pass).
8. **Alerts + PWA:** browser notifications X minutes before a pass while the app is open or installed; offline caching. Real background push needs a server, so it's out of scope.

Later "paid" ideas (not v1): AR sky view, ham-radio Doppler/antenna pointing, close-approach checks, multiple saved locations.

## Left to the builder
Exact visual style, UI layout details, colour palette, and the app's name.

## Verification
- `npm test`: unit tests for frames/sun/shadow math, plus pass-predictor tests against the reference fixtures.
- `npm run dev`, then use Playwright to open the page, take screenshots of the globe, selection and pass list, and check the console for errors.
- Measure fps in the browser with the full "active" catalog loaded.
- Do a manual cross-check: compare the next ISS passes for the user's city with Heavens-Above.
- `npm run build`, then confirm the GitHub Pages deploy loads.
