---
version: "4.0"
name: PYRASENSE
description: "PYRASENSE is a wildfire early-warning prototype for one 6.4 km stretch of the Nilgiris. It has two faces. The first page opens on a real Earth in black space, flies down to the study area, reads it square by square, and lands on a hillside that was really burning on 7 March 2021; then every section has a colour of its own, with maps, graphs and one scene to play with. The command centre is charcoal and smoked glass over the real satellite photo, in 2D and 3D. Orange is kept for fire. Anything simulated says so."
# Format follows VoltAgent/awesome-design-md (YAML tokens, then prose sections).
# This file is about the launch page, the languages and the logo. The command centre and the animals page have a design of
# their own: docs/DESIGN_COMMAND_CENTRE.md. frontend/src/dress.ts loads the style sheet of whichever is on screen.
# Tokens below are the source of truth in frontend/src/story/base.css (@theme) and frontend/src/story/theme.ts.

# Tokens of the first page live in frontend/src/story/day.css (`.day` and `.night` swap the same variable names).
first-page:
  space: "#000000"
  night: "#0b0c0e"
  sheet: "#ffffff"
  ink: "#1d1d1f"
  mute: "#3d3d41"
  dim: "#5c5c62"
  # one hue per section: page tint, accent, headline, glow
  hues:
    ember: ["#ffe8d9", "#b83b06", "#5a1d05", "#ffb37a"]   # The real fire
    sky: ["#dcedfb", "#0b5cad", "#0a2f5c", "#8cc8ff"]     # Signs
    mint: ["#d9f2e3", "#0c6b41", "#073b25", "#8fe3b4"]    # System
    gold: ["#fdeebd", "#7d5200", "#4a2f00", "#ffd04a"]    # Wildlife
    moss: ["#e6f3c9", "#3d6a10", "#223d06", "#c0e26c"]    # Terrain
    rose: ["#ffe0da", "#b0261c", "#5c0f0a", "#ffa898"]    # Prediction
    azure: ["#dbe7ff", "#2453c9", "#10275f", "#9dbbff"]   # Response
    lilac: ["#e8e1ff", "#5a38c4", "#2a1763", "#c3aeff"]   # Workflow
    aqua: ["#d2f2f0", "#07676c", "#04383b", "#86dfdb"]    # Command centre preview
    clay: ["#f4e7dc", "#8a4a1f", "#46240d", "#eebc90"]    # What it is made of
  solid-cards: ["#0b4f96", "#0b5f63", "#4a2fa8", "#0f5a38", "#ffd45e"]
  dots-scene: "#04140d to #0d3b28"
  amber-on-dark: "#ffc24d"
  tag-real: "#0b5a34"
  tag-simulated: "#744300"
  tag-modelled: "#42550f"
  tag-planned: "#4a4a50"
  graph-fire: "#e8500f"
  graph-other: "#1f5fbf"
  display: "Inter (optical size axis) 600, -0.028em to -0.036em, line height 1.02 to 1.07"
  hero: "clamp(42px, 7.1vw, 104px)"
  section: "clamp(36px, 5.3vw, 80px)"
  body: "17px / 1.5"
  card-radius: 28px
  ease: "cubic-bezier(.28, .11, .32, 1)"

# Tokens of the launch page's dark parts
colors:
  bg: "#0a0a0a"
  s1: "#131211"
  s2: "#1c1a18"
  s3: "#272421"
  line: "#2b2825"
  line2: "#3e3a36"
  ink: "#fafafa"
  mute: "#e5e5e5"
  dim: "#a8a29e"
  accent: "#ff6b1a"
  accent-strong: "#ff3d2e"
  accent-ink: "#1a0800"
  ember: "#ff6b1a"
  flame: "#ff3d2e"
  amber: "#ffb020"
  teal: "#2dd4bf"
  veg: "#4ade80"
  forest: "#2f855a"
  mist: "#7dd3fc"
  lichen: "#c5d99a"
  blue: "#60a5fa"
  asset: "#e7e5e4"
  risk-low: "#8c8279"
  risk-moderate: "#ffb020"
  risk-high: "#ff6b1a"
  risk-critical: "#ff3d2e"
  fire-gradient: "linear-gradient(135deg, #ff9142, #ff6b1a 38%, #ff3d2e)"
  float-surface: "linear-gradient(180deg, rgba(30,27,24,.8), rgba(17,16,15,.78))"

typography:
  display-hero:
    fontFamily: Space Grotesk
    fontSize: "clamp(46px, 8.4vw, 128px)"
    fontWeight: 700
    lineHeight: 0.94
    letterSpacing: -0.045em
  display-section:
    fontFamily: Space Grotesk
    fontSize: "clamp(42px, 6.6vw, 104px)"
    fontWeight: 700
    lineHeight: 0.94
    letterSpacing: -0.045em
  heading-sub:
    fontFamily: Space Grotesk
    fontSize: "clamp(30px, 3.4vw, 52px)"
    fontWeight: 700
    lineHeight: 0.94
    letterSpacing: -0.045em
  step-title:
    fontFamily: Space Grotesk
    fontSize: "28px to 36px"
    fontWeight: 700
    lineHeight: 1.08
    letterSpacing: -0.03em
  lede:
    fontFamily: Inter
    fontSize: "clamp(17px, 1.35vw, 20px)"
    fontWeight: 400
    lineHeight: 1.6
  panel-title:
    fontFamily: Space Grotesk
    fontSize: 15px
    fontWeight: 700
    lineHeight: 1.3
    letterSpacing: -0.015em
  body:
    fontFamily: Inter
    fontSize: 14px
    fontWeight: 400
    lineHeight: 1.5
  body-sm:
    fontFamily: Inter
    fontSize: 12.5px
    fontWeight: 400
    lineHeight: 1.45
  kpi-value:
    fontFamily: Space Grotesk
    fontSize: 24px
    fontWeight: 700
    lineHeight: 1
    fontFeature: tnum
  tag:
    fontFamily: Inter
    fontSize: 11.5px
    fontWeight: 600
    lineHeight: 1
  data-mono:
    fontFamily: IBM Plex Mono
    fontSize: 12px
    fontWeight: 400
    lineHeight: 1.4

rounded:
  swatch: 2px
  row: 12px
  kpi: 18px
  panel-card: 18px
  panel: 20px
  bento: 28px
  pill: 999px

spacing:
  unit: 4px
  panel-gap: 10px
  panel-card-padding: 14px
  section-y: "96px to 160px"
  page-gutter: 48px
  page-gutter-sm: 24px
  container: 1320px

components:
  button-primary:
    background: "{colors.fire-gradient}"
    textColor: "{colors.accent-ink}"
    rounded: "{rounded.pill}"
    height: 36px
    hover: "soft ember glow (0 0 28px -6px ember), fine pointers only"
  button-secondary:
    backgroundColor: "{colors.s2}"
    textColor: "{colors.ink}"
    border: "1px solid {colors.line2}"
    rounded: "{rounded.pill}"
  segmented-selected:
    background: "{colors.fire-gradient}"
    textColor: "{colors.accent-ink}"
  float-card:
    background: "{colors.float-surface}"
    border: "1px solid rgba(255,255,255,.07)"
    backdropFilter: "blur(18px) saturate(140%)"
    rounded: "{rounded.panel}"
  glass:
    background: "smoked charcoal at about 70%"
    border: "1px masked gradient edge, ember at the top corner fading out"
    backdropFilter: "blur(18px) saturate(140%)"
    hover: "pointer spotlight (.glass-spot) and an ember outer glow"
  kpi-card:
    accentBar: "2px gradient of --kc along the top edge"
    icon: "34px rounded square tinted with --kc"
    value: "{typography.kpi-value}, counts up when it first appears and when it changes"
  status-pill:
    color: "--sc (Available teal, Assigned amber, Unavailable flame)"
    background: "--sc at 15% over near-black"
    dot: "6px, glowing"
  panel-card:
    background: "white at 1.5 to 3.5%"
    border: "1px solid rgba(255,255,255,.07)"
    rounded: "{rounded.panel-card}"
  fire-scale:
    background: "linear-gradient(90deg, #8c8279, #ffb020 38%, #ff6b1a 70%, #ff3d2e)"
    height: 8px
---

## Overview

PYRASENSE is a working prototype, not a marketing page. It has two faces that share one landscape.

- **The first page** tells the story. It opens on the real Earth, flies down to the Nilgiris, reads the study area square by square and explains the system in sections of strong, separate colour. The flight takes its manners from Google Earth and the globe in Apple Maps. The interactive parts take theirs from two sites in the Awwwards web-interactive collection, humanisedigital.com and thebrain.aquest.it: points that gather into a shape, and things that answer the pointer.
- **The command centre** is the tool, with a design of its own (see below). It is a map viewer: real ground fills the window and every control floats above it on smoked glass, with the fire palette of version 2.

Version 4 (22 December 2026) keeps the flight of version 3 and adds colour, graphs and livelier maps, because the calm version read as plain. The first page of version 2 is kept in `archive/first-page-fire/`.

Three rules shape every screen:

1. **Colour is meaning.** On the first page a section's hue only says where you are. Orange and red mean fire, a hint of fire, or something that comes too late for one; amber means the study area, risk and simulated things. In the command centre fire colours mean fire, heat or risk, teal means safe or available, mist blue means cameras and investigation.
2. **Say where data comes from.** Real pictures and records are credited, simulated values say Simulated, predictions say predicted. "Real landscape, simulated events" stays visible on the flight and in the command centre's top bar. Only the operator can confirm a fire.
3. **Pictures first.** Chrome near a picture is neutral, never tinted, so the ground keeps its own colour.

## The first page

### The flight

One WebGL scene (`frontend/src/story/earth/`) from 5,300 km up to 2 km from the fire. Scrolling moves the camera; "Fly to the Nilgiris" does it for you in sixteen seconds.

| Beat | Camera | Words |
|---|---|---|
| Space | Earth fills the lower half, India at its middle, the Nilgiris pinned | The headline, one sentence, two buttons |
| South India | Looking almost straight down | 7 March 2021. A clear morning over South India. |
| The hills | From the north-west toward the plateau, horizon in view; a line of light runs round the study area | The Nilgiri Hills. PYRASENSE watches one square of them. (dark type on open sky) |
| The survey | A slow turn over the square | 4,096 squares, read one by one. |
| The smoke | Low over the forest, from the side, so that the trail rises and drifts across the picture | Look closer. That is smoke. |
| Infrared | A line sweeps along the satellite's track. Behind it the smoke is gone, the forest is blue-grey and the flames leap up | In infrared, the flames show. |

- **The survey** shows what the system reads: a line of light crosses the square and lifts out the squares with a higher modelled risk, cameras stand as beams, a herd leaves a trail, the real wind of that morning blows. A panel names the square under the pointer, or goes round the six riskiest by itself. It has a Pause button and comes to rest after 40 seconds without a touch or a scroll.
- **The fire close up** (`earth/fire.ts`). Magnified, the photo's 10 m pixels are only blur, so from here on things are drawn, each where the satellite measured it: trees where the photo is dark green, smoke along the trail that shows in its blue light, flames on the 29 pixels that were hot, taller where they read hotter. The bottom line and the note under the comparison say so. Smoke is a small cloud with its own light and shade, never a grey patch; flames are tongues of different heights, never blobs.
- The globe, the clouds and the photos are from 7 March 2021, except the Blue Marble base, which has no date. The photos are cleared of haze and lit as by a low morning sun, worked out from the real heights (`scripts/earth/common.py`). Stars, mist and cloud shadows are drawn. The bottom line, the note under the fire and the footer say so.
- The bottom line is a map viewer's status bar: what is real, where the pictures come from, a scale bar, the camera's height and coordinates. All of it is computed from the camera.
- The page ends back in orbit, on the night side, with the same Earth.

### Colour

- **One hue per section** (tokens above). The page, the menu bar and the scroll bar take the hue of the section in the middle of the screen and fade over 0.9 s. Two soft glows of the same hue sit at the sides and fade out before the section ends.
- **Headlines** use the hue's darkest step, step numbers and buttons its accent. Text stays near-black.
- **Three dark moments** break up the light: the points of light, the simulation (black with an ember glow) and the night side of the Earth.
- **Solid cards** (blue, teal, violet, green, yellow) carry the five signs. The parts list tints its cards by layer.

| Text | Lowest contrast on any hue |
|---|---|
| ink `#1d1d1f` | 13:1 |
| mute `#3d3d41` | 8.6:1 |
| dim `#5c5c62` | 5.3:1 |
| accents | 4.9:1 on their page, 5.7:1 on white |

### Graphs

- Every step of the long sections has a graph or a counted fact next to it, computed from the data the page runs on. A step without something to show is a step to cut.
- One form per question: bars for "how much", a histogram for "how spread", a stack of five maps for "what is known about one square", a rose for the wind. Values are written at the marks; a graph draws itself once, when it is first seen.
- Orange `#e8500f` against blue `#1f5fbf` is the pair for "points to a fire" or "too late" against everything else. Never orange against green: colour-blind readers cannot tell them apart.
- Each graph carries a tag: real data, modelled or simulated.

### The points of light

`story/squares.ts`: 65,536 points, sixteen to a hectare (four on phones). Scrolling takes them through five scenes: the Earth, the real hills (25 m heights, the photo's colours), the 4,096 hectares sorted by what grows there, then by fire risk, and the hills again, where the spread model burns them for six hours under a clock that follows the scroll bar. The pointer lifts the ground and names the hectare under it, dragging turns the hills, a click sends a wave. Every number is counted from the data, and the fire says that it is simulated.

### Sharp pictures

The satellite's pixels are 10 m wide, so close up its photo is a blur. `scripts/earth/hd.py` paints what stands in them: a tree where a pixel is dark green, a roof where there is a bright speck, a path where there is a bright line, with sun, shade and shadow from the height of each. Colours and places are the photo's; anything finer than 10 m is drawn. The comparison says so and has a switch to the satellite's own pixels, and it must keep it: a sharp picture without that sentence would pass a drawing off as a photo.

### Maps

- The study area as a block cut out of the ground (`story/topo.ts`): heights every 25 m, drawn 2.2 times taller, the photo on top, layers of soil on its sides, a faint grid under it. The hills rise when it is first seen, cloud shadows drift over it, it can be turned by dragging, and it names the square under the pointer.
- Data layers use full ramps (moisture sand to blue, height teal to cream, vegetation pale to deep green). Low risk is clear, so only what matters is coloured.
- Labels on flat maps are solid dark pills, kept whole at the edges of the map.

### Motion on the first page

- The flight follows the scroll and never takes it over. Words follow the picture, not the scroll bar.
- Things move once: headlines fade up, numbers count, the photo slider makes one slow sweep. Trails and pulses on the maps play for seven seconds after a change and then rest; the points of light settle after fourteen.
- With reduced motion there is no flight: five still frames tell it, the points are already the hills, and graphs are complete from the start.
- Without WebGL the globe is a picture, the maps are flat, the points are a drawing, and the command centre says that the map needs WebGL 2 while everything else keeps working.
- On a slow computer the flight draws fewer pixels while it moves and all of them when it stops.

## The command centre

It came from the team's 3D version on 23 December 2026 and keeps the design it had there: the Nilgiris in 3D across the whole
screen, floating panels of dark glass, IBM Plex Sans, a sky-blue accent. See [docs/DESIGN_COMMAND_CENTRE.md](docs/DESIGN_COMMAND_CENTRE.md).
The two designs use the same class names for different looks (`.btn`, `.chip`, `.label`). They never meet, because only one
style sheet is in the page at a time: `story/sheet.css` or `command/sheet.css`. The logo, the settings window and the
languages are shared.

## Languages

One layout serves 12 languages, so nothing may depend on English word lengths.

- Text may wrap; it is never cut. Panel titles, buttons and notes grow by a line. Only the timeline's figures and the bottom bar hold one line, and there long words borrow room from short ones.
- Other scripts keep their own spacing: no negative tracking, taller lines (1.3 to 1.42), and the largest headlines one step smaller. The sizes are in `frontend/src/i18n/lang.css`.
- Urdu: every text runs from right to left. On the first page headings stand at the right edge with their paragraph lined up under them, and side columns change places. Maps, charts, the timeline and the command centre's layout stay where they are.
- Each language is shown in its own name first, English second. No flags: a language is not a country.
- Digits stay 0 to 9 and India time stays the reference in every language.

## Logo

Two ridges with a flame on the summit (`frontend/src/components/Brand.tsx`, files for slides in `brand/`): the hills it watches, and what it looks for. The team chose it from four sketches on 22 December 2026.

- The ridges take the colour of the text beside them, near-black on light and white on dark; the far ridge is at 62%. The flame always keeps its gradient. For print in one colour there is `pyrasense-mark-one-colour.svg`.
- The name is Inter 700, tracking -0.02em, in capitals. The mark stands about 1.7 times as tall as the text size. Keep at least half its width free on every side.
- Smallest size: 20px for the mark alone. Don't put it on a busy picture without a dark or light panel, don't recolour the flame, don't tilt or outline it.

## Colors

### Brand & Accent

- **The fire gradient** `#ff9142 → #ff6b1a → #ff3d2e` fills primary buttons, selected segments and mode pills.
- **ember `#ff6b1a`** is the solid accent: focus, selection, links. **flame `#ff3d2e`** is reserved for the hottest states: critical risk, verified incidents, burning cells. **amber `#ffb020`** marks simulated data, moderate risk and wildlife activity.
- Text on the gradient is near-black (`#1a0800`): 8.7:1 at its light end, 6.8:1 on ember and 5.5:1 on flame. White on ember fails (2.85:1), so it is never used.

### Surface

Warm charcoal, lighter as it rises.

| Token | Hex | Use |
|---|---|---|
| bg | `#0a0a0a` | Page ground |
| s1 | `#131211` | Cards |
| s2 | `#1c1a18` | Buttons, hovered rows |
| s3 | `#272421` | Button hover |
| line | `#2b2825` | Dividers |
| line2 | `#3e3a36` | Control borders |

### Text

| Token | Hex | Contrast on bg |
|---|---|---|
| ink | `#fafafa` | 19.0:1 |
| mute (body) | `#e5e5e5` | 15.7:1 |
| dim (captions) | `#a8a29e` | 7.9:1 (6.9:1 on s2) |

### Semantic

| Token | Hex | Means |
|---|---|---|
| teal | `#2dd4bf` | Safe or available only: available units, online cameras, built parts, the optimised plan |
| mist | `#7dd3fc` | Cameras looking closer, investigations |
| lichen | `#c5d99a` | Modelled output |
| amber | `#ffb020` | Simulated data, unusual activity, assigned units |
| ember | `#ff6b1a` | Fire, high risk, potential fire |
| flame | `#ff3d2e` | Critical risk, verified incident, unavailable unit, coverage gap |
| blue | `#60a5fa` | Water and moisture |
| veg / forest | `#4ade80` / `#2f855a` | Vegetation |

Risk ramp (the fire gradient, ash to flame): low `#8c8279`, moderate `#ffb020`, high `#ff6b1a`, critical `#ff3d2e`. Risk fill is never the only cue: confidence is shown with hatching and a separate chip.

## Typography

### Font Families

- **Space Grotesk** (variable, Latin, self-hosted) for headings, panel titles and big numbers.
- **Inter** (variable, Latin, self-hosted) for every other word.
- **IBM Plex Mono** (400, 500) only for coordinates, clock times, IDs and code identifiers.

### Hierarchy

| Role | Size | Weight | Tracking |
|---|---|---|---|
| KPI value | 24px | 700 | -0.02em |
| Panel title | 15px | 700 | -0.015em |
| Body | 14px | 400 | 0 |
| Small | 12 to 12.5px | 400 | 0 |
| Tag | 11.5px | 600 | 0 |

No text is smaller than 11px.

### Principles

- Sentence case everywhere. No uppercase or letter-spaced labels; the wordmark is the only tracked text.
- No gradient text.
- Numbers use tabular figures so columns and counters do not jitter.

## Layout

### Grid & Container

- **Command centre:** full-bleed map. Top bar: search, 2D/3D, Layers, the "Real landscape, simulated events" pill and the clock. Left: mode rail. Under the top bar, six KPI cards run across the full width (map and panel). Right: side panel (360 to 392px) whose sections are separate glass cards. Bottom: timeline dock and status line.
- **First page:** `.wrap` container, 1320px at most, 48px gutters (20px on phones). Long sections pair a sticky map with scrolling steps. Cards use a three-column grid from 900px.

### Whitespace Philosophy

Dense where the operator works, generous where the story explains.

## Elevation & Depth

- Glass cards: smoked charcoal with backdrop blur, a masked 1px gradient edge (ember at one corner fading to nothing), and on hover a pointer-following spotlight plus a soft ember outer glow.
- KPI cards: a 2px accent bar in the card's colour along the top and a faint corner wash of the same colour.
- Glows are allowed for fire and focus only: buttons on hover, the fire on the map, status-pill dots, legend scales.

## Shapes

| Token | Value | Use |
|---|---|---|
| swatch | 2px | Legend swatches |
| row | 12px | Hovered rows |
| kpi / panel-card | 18px | KPI cards, panel section cards, architecture cards |
| panel | 20px | Floating cards |
| card | 28px | Cards, graphs and maps on the first page |
| pill | 999px | Buttons, tags, segments, search, map buttons |

## Components

### Buttons

Pill-shaped, 36px tall (48px on the first page: white or black glass over the flight, the section's accent elsewhere). Primary uses the fire gradient with near-black text and gains a soft ember glow on hover (fine pointers only). There are no light-blue buttons.

## Motion

- One curve for UI: `cubic-bezier(.23, 1, .32, 1)`. UI transitions take 120 to 250ms; exits are faster than entrances.
- Smooth scrolling on the first page only (Lenis, driven by GSAP's ticker so scroll-linked animations stay in step). In-page links glide and move focus; app routes are left alone. The command centre keeps native scrolling.
- Scroll reveals (GSAP) run only when JavaScript has loaded, so content is never hidden at rest.
- Fire effects (glow, rings) are throttled or GPU-drawn and pause when off screen.
- The page colour drifts from section to section on one sheet that stands still behind the light sections (`.tint`), so nothing else is repainted. The colour itself (`--page`) changes in one step: animating a value that every element inherits restyles the whole page on every frame.
- 3D scenes are built in steps of a few milliseconds, while the page stands still if possible. Pictures go to the graphics card in strips, shaders are prepared in the background, and new parts are drawn once unseen before they are needed, so scrolling does not wait for them.
- With reduced motion: no smooth scrolling, no ripples or pulses, no count-ups (final numbers show at once). Short colour and opacity fades remain.

## Do's and Don'ts

### Do

- Label every simulated value as Simulated and every prediction as predicted, in words.
- Keep teal for safe and available states only.
- Put dark text on the fire gradient.
- Pair every number with its unit, scope and source.
- Check contrast numerically (4.5:1 for text, 3:1 for large text and focus rings).

### Don't

- Don't use navy or blue-grey surfaces, or light-blue buttons, on the launch page.
- Don't use gradient text.
- Don't use orange in a graph or on a map of the first page for anything that isn't fire, a hint of it, or help that comes too late.
- Don't leave a step without a map, a graph or a counted fact.
- Don't put two hues in one section; the hue is the place, not decoration.
- Don't tint, glow or blur the area around a real picture.
- Don't put glows on things that are not fire, focus or a live state.
- Don't import a style sheet from a component: it would stay in the page when the other design is on screen. Add it to `story/sheet.css` or `command/sheet.css`.
- Don't read sizes from the page (`offsetWidth`, `getBoundingClientRect`, `scrollY` after a change) inside a drawing loop; measure once and keep it. Don't write a style or a text that has not changed either.
- Don't put blurred glass (`backdrop-filter`) over anything that moves on the first page: maps, the Earth, scrolling pictures. A panel at 86 to 92 % does the same job. The top bar and the button on the globe are the exceptions.
- Don't repaint a large canvas that a 3D scene uses in order to fade something; mix it in the shader.
- Don't show a success state the system did not reach, or a metric it did not measure.
- Don't show a fire, ring or count as observed when it was simulated or predicted.

## Responsive Behavior

| Name | Width | Change |
|---|---|---|
| Phone | under 768px | The flight stands further back and loads smaller pictures (3.8 MB instead of 10.7), and the survey's panel sits at the bottom. In the command centre the map comes first and the menu moves to the bottom. The panel opens as a sheet over the map |
| Tablet and desktop | 768px and up | Sticky maps stand beside their steps |

Interactive targets are at least 24px (WCAG 2.2 AA). The page never scrolls sideways.

## Iteration Guide

1. Change the launch page's tokens in `frontend/src/story/base.css` (`@theme`) and mirror them in `frontend/src/story/theme.ts`, then update this file. The command centre's are in `frontend/src/command/base.css` and `frontend/src/theme.ts`.
2. Before adding a colour, name what it means. If it means nothing new, reuse a token.
3. The first page shows photographs of the command centre (`frontend/public/command/`). After changing how a page looks, take them again: `node scripts/preview/shoot.mjs`.
4. Run the type check, the build and the simulation, database, grid and wind tests, then check every mode at 1440x900 and at phone width, once with reduced motion and once without WebGL.
