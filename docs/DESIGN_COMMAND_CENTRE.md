---
version: "1.0"
name: PYRASENSE
description: "PYRASENSE is a wildfire early-warning prototype for one 6.4 km stretch of the Nilgiris. It has three faces: a scrolling story that explains the system, a full-screen command centre where a duty operator reads risk, wildlife movement, cameras and crews over a real terrain map, and the whole Nilgiris in 3D with its wild animals. The interface is a dark map viewer first. Panels float over the landscape, colour is reserved for meaning, and anything simulated says so."
# Format follows VoltAgent/awesome-design-md (YAML tokens, then prose sections).
# Tokens below are the source of truth in frontend/src/command/base.css (@theme) and frontend/src/theme.ts.

colors:
  bg: "#090f14"
  s1: "#11181e"
  s2: "#1a2128"
  s3: "#252e35"
  line: "#2a3138"
  line2: "#3d464e"
  ink: "#eef2f6"
  mute: "#b9c2cb"
  dim: "#96a0a9"
  accent: "#8fc1ff"
  accent-strong: "#5492ec"
  accent-ink: "#0d1b2d"
  mist: "#87c6da"
  lichen: "#b9cd98"
  amber: "#fac547"
  orange: "#fc7f41"
  red: "#f75265"
  blue: "#67aaed"
  veg: "#62d286"
  forest: "#3f8254"
  risk-low: "#62c37a"
  risk-moderate: "#f0c543"
  risk-high: "#f77e35"
  risk-critical: "#f44657"
  float-surface: "rgba(17,24,30,0.86)"

typography:
  display-hero:
    fontFamily: IBM Plex Sans
    fontSize: "clamp(48px, min(7.4vw, 11svh), 96px)"
    fontWeight: 600
    lineHeight: 1.02
    letterSpacing: -0.03em
  display-section:
    fontFamily: IBM Plex Sans
    fontSize: "clamp(40px, 5vw, 80px)"
    fontWeight: 600
    lineHeight: 1.02
    letterSpacing: -0.03em
  heading-sub:
    fontFamily: IBM Plex Sans
    fontSize: "clamp(30px, 3.2vw, 48px)"
    fontWeight: 600
    lineHeight: 1.05
    letterSpacing: -0.03em
  lede:
    fontFamily: IBM Plex Sans
    fontSize: "clamp(17px, 1.35vw, 20px)"
    fontWeight: 400
    lineHeight: 1.6
  panel-title:
    fontFamily: IBM Plex Sans
    fontSize: 16px
    fontWeight: 600
    lineHeight: 1.25
    letterSpacing: -0.01em
  section-title:
    fontFamily: IBM Plex Sans
    fontSize: 14px
    fontWeight: 600
    lineHeight: 1.3
  body:
    fontFamily: IBM Plex Sans
    fontSize: 14px
    fontWeight: 400
    lineHeight: 1.5
  body-sm:
    fontFamily: IBM Plex Sans
    fontSize: 12.5px
    fontWeight: 400
    lineHeight: 1.45
  kpi-value:
    fontFamily: IBM Plex Sans
    fontSize: 18px
    fontWeight: 600
    lineHeight: 1.2
    fontFeature: tnum
  tag:
    fontFamily: IBM Plex Sans
    fontSize: 11.5px
    fontWeight: 500
    lineHeight: 1
  data-mono:
    fontFamily: IBM Plex Mono
    fontSize: 12px
    fontWeight: 400
    lineHeight: 1.4

rounded:
  swatch: 2px
  row: 8px
  box: 10px
  label: 14px
  panel: 20px
  pill: 999px

spacing:
  unit: 4px
  panel-gap: 10px
  panel-padding: 16px
  row-padding-y: 10px
  section-y: "clamp(96px, 14vh, 160px)"
  page-gutter: 48px
  page-gutter-sm: 24px
  container: 1320px

components:
  float-card:
    backgroundColor: "{colors.float-surface}"
    border: "1px solid rgba(238,242,246,0.08)"
    rounded: "{rounded.panel}"
    shadow: "0 1px 2px rgba(3,6,9,.45), 0 16px 40px rgba(3,6,9,.4)"
    backdropFilter: "blur(18px)"
  search-bar:
    backgroundColor: "{colors.float-surface}"
    rounded: "{rounded.pill}"
    height: 48px
  button-primary:
    backgroundColor: "{colors.accent}"
    textColor: "{colors.accent-ink}"
    typography: "{typography.body-sm}"
    rounded: "{rounded.pill}"
    height: 36px
    padding: "0 16px"
  button-secondary:
    backgroundColor: "{colors.s2}"
    textColor: "{colors.ink}"
    border: "1px solid {colors.line2}"
    rounded: "{rounded.pill}"
    height: 36px
  button-fire:
    backgroundColor: "{colors.orange}"
    textColor: "#1f0c03"
    rounded: "{rounded.pill}"
    height: 36px
  map-button:
    backgroundColor: "rgba(17,24,30,0.9)"
    textColor: "{colors.ink}"
    rounded: "{rounded.pill}"
    size: 42px
  segmented:
    trackColor: "{colors.bg}"
    selectedColor: "{colors.accent}"
    selectedText: "{colors.accent-ink}"
    rounded: "{rounded.pill}"
    height: 34px
  rail-item:
    textColor: "{colors.mute}"
    selectedPill: "{colors.accent}"
    size: "64x58px"
  tag:
    typography: "{typography.tag}"
    rounded: "{rounded.pill}"
    height: 22px
    border: "1px solid currentColor at 38%"
    backgroundColor: "currentColor at 8%"
  queue-row:
    padding: "10px 16px"
    leadIcon: 16px
    urgentBackground: "#2a1a12"
---

> **Scope.** This is the design of the command centre and the animals page, as they came in on 23 December 2026. Where it
> speaks of the story site it means the older launch page of that version; ours is described in [DESIGN.md](../DESIGN.md).
> Changed here: the logo is the team's two ridges with a flame, the top bars have a settings button (12 languages), and other
> scripts fall back to the system's fonts.

## Overview

PYRASENSE is a working prototype, not a marketing page. The command centre is a map viewer in the spirit of an Earth browser: the landscape fills the window and every control floats above it on dark, slightly translucent cards. The story site explains the same system in order, from the problem to the operator's screen, using the same tokens, type and map renderer. The animals page lets anyone meet the wildlife behind the signal, with the same floating cards over a realistic landscape.

The world it borrows from is the Nilgiri hills at night: blue haze over dark forest, a monsoon-sky accent, ember for fire. Its one signature move is the terrain itself. Real elevation and land cover are drawn as the ground under every view, and nothing decorative competes with them.

Three rules shape every screen:

1. **Colour is meaning.** A colour on screen always says what kind of thing it is (camera, model output, simulated data, fire, risk). Nothing is coloured for decoration.
2. **Say where data comes from.** Every simulated value is labelled Simulated. Real public data (DEM, land cover, ERA5 weather) is named as such. Only the operator can confirm a fire.
3. **The map stays readable.** Panels are opaque enough to read over any layer, and the map keeps its full width.

## Colors

### Brand & Accent

- **accent `#8fc1ff`**, a monsoon-sky blue. Used for the selected mode, selected segment, keyboard focus and the one primary action per view. It covers well under 5% of any screen.
- **accent-ink `#0d1b2d`** is the text colour on accent (9.3:1).
- The logo keeps its own cream contour lines and a single ember dot.

### Surface

The ground is a blue-grey at OKLCH hue 245 with chroma no higher than 0.02. Surfaces get lighter as they rise; on a dark UI, depth comes from lightness, not from coloured shadows.

| Token | Hex | Use |
|---|---|---|
| bg | `#090f14` | Page ground, sunken tracks |
| s1 | `#11181e` | Floating cards (at 86% with blur) |
| s2 | `#1a2128` | Buttons, hovered rows |
| s3 | `#252e35` | Button hover, avatars |
| line | `#2a3138` | Dividers |
| line2 | `#3d464e` | Control borders |

### Text

| Token | Hex | Contrast on bg |
|---|---|---|
| ink | `#eef2f6` | 17.1:1 |
| mute | `#b9c2cb` | 10.7:1 |
| dim | `#96a0a9` | 7.3:1 (6.1:1 on s2) |

Inactive story steps drop to dim, never to an opacity, so they stay above 4.5:1.

### Semantic

| Token | Hex | Means |
|---|---|---|
| mist | `#87c6da` | Cameras, observed data, investigating |
| lichen | `#b9cd98` | Modelled output |
| amber | `#fac547` | Simulated data, unusual activity |
| orange | `#fc7f41` | Fire, high risk, potential fire |
| red | `#f75265` | Critical only: verified incident, coverage gap |
| blue | `#67aaed` | Water and moisture |
| veg / forest | `#62d286` / `#3f8254` | Vegetation, available crews |

Risk ramp: low `#62c37a`, moderate `#f0c543`, high `#f77e35`, critical `#f44657`. Risk fill is never the only cue: confidence is shown with hatching and a separate chip.

## Typography

### Font Families

- **IBM Plex Sans** (400, 500, 600, 700; Latin subset, self-hosted) for every word.
- **IBM Plex Mono** (400, 500) only for coordinates, clock times, IDs and code identifiers such as table names.

Two families in total.

### Hierarchy

| Role | Size | Weight | Tracking |
|---|---|---|---|
| Hero headline | 48 to 96px | 600 | -0.03em |
| Section headline | 40 to 80px | 600 | -0.03em |
| Sub headline | 30 to 48px | 600 | -0.03em |
| Lede | 17 to 20px | 400 | 0 |
| Panel title (h2) | 16px | 600 | -0.01em |
| Section title (h3) | 14px | 600 | 0 |
| Body | 14px | 400 | 0 |
| Small | 12 to 12.5px | 400 | 0 |
| Tag | 11.5px | 500 | 0 |

Display type is capped at 96px. No text is smaller than 11px.

### Principles

- Sentence case everywhere. No uppercase or letter-spaced labels; the wordmark is the only tracked text.
- Headlines are one colour and one weight. No gradient text and no accented word.
- No eyebrow or kicker above a heading, and no "01 / 02" section numbers. Order is carried by the list itself or by plain words ("Part 3 of 7").
- Numbers use tabular figures so columns and counters do not jitter.
- Separators are commas and full stops, not middle dots.

## Layout

### Spacing System

A 4px unit. Floating cards sit 10px apart and 10px from the window edge. Panel content is padded 16px; list rows are 10px tall in padding.

### Grid & Container

- **Command centre:** full-bleed map. Top: search pill on the left, status pill on the right. Left: mode rail (76px). Right: side panel (360 to 392px). Bottom: timeline dock and a status line with coordinates, heading, scale and sources. The free map area between the cards is measured, and the map and 3D camera are offset so the study area centres in it.
- **Maps:** 2D and 3D have the same frame and the same controls in the same place. A row of short buttons (overview, top, fire, animals, labels) sits at the top right of the free area, with clock, compass and wind under it, and the caption with sources at the bottom. Where the free area is under 760px wide, the buttons are icons only.
- **Animals page:** species list on the left (316px), species card on the right (336px), map buttons beside it, clock and speed in the middle at the bottom. The camera looks at the middle of what the cards leave free.
- **Story site:** `.wrap` container, 1320px wide at most, with 48px gutters (24px on phones). Long sections pair a sticky map stage with scrolling steps.

### Whitespace Philosophy

Dense where the operator works, generous where the story explains. The command centre packs information into panels; the story gives each idea its own screen.

## Elevation & Depth

- Floating cards: a 1px hairline (ink at 8%) plus a soft, neutral two-layer shadow. Shadows are near-black, never coloured.
- The blur behind floating cards is functional: it keeps text legible over a busy map.
- No glows, halos or coloured light. Focus rings are a solid 2px accent outline that appears instantly.

## Shapes

### Border Radius Scale

| Token | Value | Use |
|---|---|---|
| swatch | 2px | Legend swatches |
| row | 8px | Hovered rows, small buttons |
| box | 10px | Boxes inside panels |
| label | 14px | Toasts, HUD boxes, KPI cells |
| panel | 20px | Floating cards, story stages |
| pill | 999px | Buttons, tags, segments, search, map buttons |

## Components

### Navigation

- **Mode rail:** seven modes with an icon and a short name. The current mode sits in an accent pill. Number keys 1 to 7 switch modes.
- **Search pill:** logo, wordmark, then search (zone, unit, device or row,col).
- **Story nav:** wordmark and section links (at least 32px tall), turning solid after the hero.

### Buttons

Pill-shaped and 36px tall (46px for the story's large call to action). Primary is accent on accent-ink. The fire variant is used only for fire-related actions. Pressing scales to 0.97 over 160ms. Hover styles apply only on devices with a fine pointer.

### Tags

Sentence-case labels, 22px tall, tinted with their own colour at 8% behind a 38% border. Used for provenance (Observed, Modelled, Simulated, Historical) and state (Detected, Investigating, Potential fire, Verified).

### Attention queue

One row per item. A 16px icon in the item's state colour leads (flame for potential fire, truck for a coverage gap, camera-off for a silent camera), then the title, kind, reason and age. Urgent rows get a dark ember background. No side stripes.

### Situation numbers

Six cells in a strip: a one-colour icon, a label, a value and its scope. The value takes a state colour only when it needs the operator.

### Map controls

Round 42px buttons at the bottom right: compass (turns with the map; click to face north), tilt, zoom and fit. The 2D/3D switch and Layers sit in the top bar. Layers opens picture previews of each map style.

Over every map, 2D or 3D: Overview, Top, Fire, Animals and Labels. Fire and Animals go to the next one with each press and name it in a short note, or say why there is none. The two maps share one camera, so a switch keeps the place. A map keeps its place in the free area while panels open and close, until somebody moves it by hand.

### Ground

Every map stands on the same landscape: the 3D view, the 2D map (the landscape from straight above) and the story's relief. The land cover's own colours, one flat square per 100 m cell, are never shown as if they were a picture. Map styles and risk colours are tinted into the ground, so that trees and slopes stay visible under them. The caption says where the picture comes from and does not call it a photograph.

### Labels on maps

A label stands beside its badge, else below or above it; a zone's name stands at one of its corners or beside it. No label lies under a button, the legend or a panel. What needs the operator (a potential fire, an alert, a zone without cover) and the selection are always readable: where no place is free, less important badges under them shrink to a dot. Others wait. 2D and 3D use the same words for a state; in 3D an animal's name also says its species. The legend starts folded where it would lie over the study area.

### Realistic 3D

The land, plants, animals, vehicles and flames look like themselves: photographed materials, true scale, real sun and sky. Nothing in the picture glows, floats or is outlined. Everything that carries meaning is drawn over it as a flat layer in the interface's own style: round pins with a ring in the state colour, dark label pills, and lines of constant width for zones, routes and tracks. Pins that would cover each other shrink to dots, and labels wait until there is room. Pictures of animals appear only where they stand for a species: list, card and pins.

### Clock and time of day

A play button, the time, a slider (`.day-range`) whose track shows night, dawn, day and dusk, and three speeds. The slider's colours are the sky's, not state colours.

### Empty, loading and error states

Panels that need a selection show an empty state with a one-line next step. Loading uses skeletons, or a radar sweep while the simulation computes. If the database cannot be reached, the app says so and falls back to labelled demo data.

## Motion

- One curve for UI: `cubic-bezier(.23, 1, .32, 1)`, a strong ease-out. UI transitions take 120 to 250ms; exits are faster than entrances.
- Transitions name their properties; nothing uses `transition: all` or animates width, height, top or left.
- Nothing animates on keyboard actions. Data does not re-animate on mount; numbers move only when a user action changes them.
- The story's scroll reveals run only when JavaScript has loaded, so content is never hidden at rest.
- With reduced motion: movement, loops and scaling stop. Short colour and opacity fades remain because they explain what changed.

## Do's and Don'ts

### Do

- Label every simulated value as Simulated, in words.
- Keep the map full-width and centre the study area in the free space.
- Put the same control in the same place on every map.
- Use a state colour only when the thing is in that state.
- Pair every number with its unit, scope and source.
- Check contrast numerically (4.5:1 for text, 3:1 for large text and focus rings).

### Don't

- Don't use purple, neon cyan or gradient text.
- Don't add glows, coloured shadows or radial colour washes.
- Don't add side stripes to cards or rows.
- Don't use uppercase tracked labels, eyebrows or numbered section labels.
- Don't nest cards inside cards.
- Don't show a success state the system did not reach, or a metric it did not measure.

## Responsive Behavior

### Breakpoints

| Name | Width | Change |
|---|---|---|
| Phone | under 768px | Map first; the rail moves to the bottom; the panel opens from a button; 3D buttons show icons only; rail labels are 10px up to 400px |
| Tablet | 768 to 1279px | Rail on the left; narrower panel; the top bar keeps only the mark, and long status texts are shortened; the search box appears from 880px |
| Laptop | 1280 to 1535px | Full layout; on short screens the trend charts start hidden |
| Desktop | 1536px and up | Status strip shows each number's scope |

### Touch Targets

Interactive targets are at least 24px (WCAG 2.2 AA). Primary controls are 36 to 42px.

### Collapsing Strategy

The dock (playback bar, trends) goes by its own width, not the window's, because open side panels leave it little room even in a wide window. The top bar wraps instead of overflowing. Status pills drop their longer wording first. Tables scroll inside their box. The page never scrolls sideways (`overflow-x: clip` on html and body).

## Iteration Guide

1. Change tokens in `frontend/src/command/base.css` (`@theme`) and mirror them in `frontend/src/theme.ts`, then update this file.
2. Before adding a colour, name what it means. If it means nothing new, reuse a token.
3. Run the type check, the build and the simulation tests, then check every mode at 1440x900 and at phone width.
4. Re-run the contrast and rule checks used for this audit (fonts, text under 11px, tracked caps, gradient text, glows, side stripes, heading order, target size, overflow).
