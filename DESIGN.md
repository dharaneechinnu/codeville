---
name: Codeville
description: An arcade city-builder at dusk, where your project is a town and your AI's work lands in it live.
colors:
  night-ground: "#0D1226"
  code-well: "#080B1A"
  inset-well: "#0F1530"
  panel: "#161D3A"
  panel-raised: "#1E2750"
  line: "#2C3870"
  line-hi: "#3A4A8F"
  text: "#EEF1FF"
  muted: "#A9B4DE"
  dim: "#8E9ACB"
  gold: "#FFC93C"
  gold-light: "#FFDD7A"
  gold-deep: "#B9851A"
  gold-ink: "#1B1405"
  sky: "#4D8DFF"
  go: "#3DDC84"
  warn: "#FFB020"
  bad: "#FF5A6A"
  layer-frontend: "#19C6E6"
  layer-backend: "#FF9F43"
  layer-database: "#8A5CFF"
  layer-tests: "#5BE37A"
  layer-door: "#FFD23F"
typography:
  display:
    fontFamily: "Rubik, system-ui, sans-serif"
    fontSize: "clamp(2.8rem, 5.2vw, 4.6rem)"
    fontWeight: 800
    lineHeight: 0.98
    letterSpacing: "-0.03em"
  headline:
    fontFamily: "Rubik, system-ui, sans-serif"
    fontSize: "clamp(2rem, 3.6vw, 3rem)"
    fontWeight: 800
    lineHeight: 1.06
    letterSpacing: "-0.025em"
  title:
    fontFamily: "Rubik, system-ui, sans-serif"
    fontSize: "1.3rem"
    fontWeight: 700
    lineHeight: 1.15
    letterSpacing: "-0.01em"
  body:
    fontFamily: "Rubik, system-ui, sans-serif"
    fontSize: "17px"
    fontWeight: 400
    lineHeight: 1.6
  label:
    fontFamily: "Rubik, system-ui, sans-serif"
    fontSize: "0.92rem"
    fontWeight: 600
    lineHeight: 1.2
  code:
    fontFamily: "Cascadia Mono, Consolas, monospace"
    fontSize: "0.86rem"
    fontWeight: 400
    lineHeight: 1.6
rounded:
  chip: "8px"
  button: "11px"
  button-lg: "13px"
  tile: "14px"
  panel: "18px"
  stage: "22px"
  pill: "999px"
spacing:
  xs: "6px"
  sm: "12px"
  md: "20px"
  lg: "32px"
  section: "112px"
components:
  button-primary:
    backgroundColor: "{colors.gold}"
    textColor: "{colors.gold-ink}"
    typography: "{typography.label}"
    rounded: "{rounded.button-lg}"
    padding: "17px 26px 16px"
  button-primary-small:
    backgroundColor: "{colors.gold}"
    textColor: "{colors.gold-ink}"
    rounded: "{rounded.button}"
    padding: "11px 16px 10px"
  button-secondary:
    backgroundColor: "{colors.panel-raised}"
    textColor: "{colors.text}"
    typography: "{typography.label}"
    rounded: "{rounded.button}"
    padding: "11px 15px 10px"
  tile:
    backgroundColor: "{colors.panel-raised}"
    textColor: "{colors.text}"
    rounded: "{rounded.tile}"
    padding: "14px"
  tile-selected:
    backgroundColor: "#24357A"
    textColor: "{colors.text}"
    rounded: "{rounded.tile}"
  card:
    backgroundColor: "{colors.panel-raised}"
    textColor: "{colors.text}"
    rounded: "{rounded.panel}"
    padding: "20px"
  chip:
    backgroundColor: "{colors.inset-well}"
    textColor: "#DCE3FF"
    rounded: "{rounded.chip}"
    padding: "5px 10px 4px"
  nav-link:
    backgroundColor: "transparent"
    textColor: "{colors.muted}"
    rounded: "10px"
    height: "36px"
    padding: "0 12px"
  nav-link-hover:
    backgroundColor: "{colors.panel}"
    textColor: "#FFFFFF"
  input:
    backgroundColor: "#0A0F24"
    textColor: "{colors.text}"
    rounded: "{rounded.chip}"
    padding: "8px 10px"
  code-block:
    backgroundColor: "{colors.code-well}"
    textColor: "#D6DDFB"
    typography: "{typography.code}"
    rounded: "12px"
    padding: "14px 16px"
---

# Design System: Codeville

## Overview

**Creative North Star: "The Title Screen at Dusk"**

Codeville looks like the menu of a city-builder game played at night. The ground is a deep night blue with a faint isometric diamond grid, as if the town were about to be built on it. Everything you can touch sits on that ground as a chunky, bevelled panel with a lit top edge and a solid drop beneath, so it reads as a physical piece you can press. Gold means build or do; blue means picked; small green, amber and red lamps say how things are. The real city render, the real app screens and real file names do the persuading; the chrome stays out of their way.

The same world runs at two densities. The launch site is roomy and theatrical: a full-bleed dusk render behind the title, 112px between sections, headlines in heavy Rubik pulled tight. The desktop app is dense and operational: 14px body, 8 to 14px corners, a resource HUD of counters and lamps. Both share one palette, one bevel, one gold button and one rule for when monospace appears.

Rejected outright by the build: grey IDE chrome with text chips everywhere, a split hero with a laptop mock, and rows of identical feature cards.

**Key Characteristics:**
- Night-blue ground with a faint 2:1 diamond grid (sky at 5 to 7% opacity).
- Bevelled panels: 1px white top highlight, a 3px straight-down solid drop, a soft ambient shadow.
- Gold 3D buttons that press down into their own drop.
- Selection in sky blue; state in round glowing lamps; counts in round badges.
- Rubik for every word of interface; Cascadia Mono only for real code, paths and commands.
- Every picture is the real app or the real city render.

## Colors

A night palette: deep desaturated blues for ground and panels, one warm gold for action, one clear blue for selection, three signal lamps, and the town's five layer colours.

### Primary
- **Arcade Gold** (`gold`): every build or do action. The download button, the selected tab in a tab strip, step coins, the FAQ chevrons, emphasis inside the hero headline. Rendered as a vertical gradient from #FFD969 through gold at 55% to #F4B92A.
- **Lit Gold** (`gold-light`): links and inline file names on dark panels, where full gold would be too heavy for text.
- **Gold Drop** (`gold-deep`): the solid 4px base under a gold button and the dark facet of the logo cube. Never a fill on its own.
- **Gold Ink** (`gold-ink`): text and icons sitting on gold. Gold never carries white text.

### Secondary
- **Pick Blue** (`sky`): what is selected or focused. The checked roster tile's border and inner ring, focus outlines (3px on the site, 2px in the app), field focus glow at 25% alpha, pressed segment buttons, the diamond grid's stroke.

### Tertiary
- **Lamp Green** (`go`): running, passed, connected. Status dots with a 3px halo, passed test steps, privacy checkmarks.
- **Lamp Amber** (`warn`): waiting or partial.
- **Lamp Red** (`bad`): failed or down. Failed test steps, the stop button, the dead-server lamp (the only lamp that blinks).
- **Town layers** (`layer-frontend`, `layer-backend`, `layer-database`, `layer-tests`, `layer-door`): the colours the 3D town paints files with. Wherever a town part is pinned or keyed, its colour means exactly that layer.

### Neutral
- **Night Ground** (`night-ground`): the page and window background, under the diamond grid. Also the ink on small coloured solids (badges, pins, icon wells).
- **Code Well** (`code-well`): terminals and command blocks, and the solid drop under every bevelled panel.
- **Inset Well** (`inset-well`): recessed surfaces inside panels: icon wells, chips, tab-strip trays, video frames.
- **Panel** / **Panel Raised** (`panel`, `panel-raised`): every panel is a vertical gradient from raised (top) to panel (bottom).
- **Panel Line** (`line`): 1px borders on everything, dashed dividers between levels.
- **Hover Line** (`line-hi`): borders on hover, scrollbar thumbs, popover edges in the app.
- **Moon White** (`text`): primary text.
- **Mist** (`muted`): secondary copy and inactive nav. The app's token is #A9B2DA; the site's value is normative.
- **Dusk** (`dim`): captions, definition-list terms, the quietest text that must still pass contrast on panels.

### Named Rules
**The Gold Means Do Rule.** Gold fills only things that start an action (download, build, send, run) or the currently active tab of a tab strip. Selection of an option is never gold.

**The Blue Means Picked Rule.** A chosen tile, a pressed segment, a focused field: sky blue border plus a 1px inner ring. If it is blue, the user picked it.

**The Lamps Not Labels Rule.** State is a round lamp with a soft glow of its own colour, or a counter, not a text chip. Every lamp-only control keeps a title and an aria-label.

**The Per-Item Ink Rule.** In a set of peers (roster classes, feature tabs, toasts), each item may carry its own accent through a local `--c`. The accent fills small solids (icon wells, badges, pins, a selected tile's icon) with night-ground ink, or tints an icon stroke. Body text is never set in it.

## Typography

**Display Font:** Rubik (variable 300 to 900, with system-ui)
**Body Font:** Rubik
**Mono Font:** Cascadia Mono (with Consolas)

**Character:** One rounded, sturdy grotesque at weights from 400 to 800 does every job, like the single typeface of a game's menus. Cascadia Mono is the voice of the machine and appears only where the text is literally code.

### Hierarchy
- **Display** (800, clamp(2.8rem, 5.2vw, 4.6rem), 0.98, -0.03em): the one hero headline, max 11ch, balanced, with a soft night text-shadow over the render.
- **Headline** (800, clamp(2rem, 3.6vw, 3rem), 1.06, -0.025em): section heads, balanced, followed by a 1.1rem muted lede at max 60ch.
- **Title** (700, 1.25 to 1.85rem, 1.12 to 1.15, -0.01em): card, pane and panel heads. In the app, full-window page titles are 800 19px.
- **Body** (400, 17px, 1.6): site copy at max 44 to 70ch; 16px under 520px. The app runs at 14px/1.45.
- **Label** (600 to 700, 0.8 to 0.95rem): buttons, nav links, chips, tab names, tile names (700, 1.08rem).
- **Code** (400, 0.78 to 0.86rem, 1.6): commands, paths, file names, terminal lines.

### Named Rules
**The Real Code Only Rule.** Cascadia Mono appears only for literal code, file paths and shell commands. Labels, counters and headings are always Rubik, however technical they sound.

**The Heavy And Tight Rule.** Headlines are 800 with negative tracking; nothing above body size is set light.

## Layout

The site centres on one wrap of `min(1240px, 100vw - 48px)` (32px gutters under 520px) with 112px between sections (84px under 860px). The title screen is a two-column grid, `1fr` beside a 380 to 440px card column, filling at least `max(720px, 100svh - 64px)` beneath a 64px sticky HUD bar; the headline sits top-left over the sky and the roster sits at the bottom. Content panels use asymmetric splits (4:8, 5:6, 1fr beside 360px) rather than equal columns; peer sets run as grids of 3, 4 or 5 equal cells.

Spacing steps by roughly 6, 12, 20, 32: 6px between chips, 12px between tiles, 20 to 28px inside panels, 32px column gaps.

Breakpoints: at 1100px the title screen stacks and HUD nav keeps icons only; at 860px the full-bleed render becomes an inline plate, the HUD nav hides, tiles go 2-up and every split stacks; at 520px the primary button goes full width and body drops to 16px.

The app fills the window: a top bar, a resource HUD, then resizable columns of widgets on the diamond ground with 10px padding and 12px gutters; full-window pages (AI Hub) centre at 1180px.

## Elevation & Depth

Depth is physical, like stacked game pieces. Every raised surface has three layers of shadow: a 1px white inner highlight on its top edge, a solid 3px drop straight down in code-well blue, and a soft ambient shadow. Pressing moves the element down into its drop. Recessed areas (inset wells, code wells, the HUD counter tray) go darker than the panel instead of carrying a shadow. Overlays on the render use 82 to 97% night-ground fills, with a 14px backdrop blur on the sticky HUD.

### Shadow Vocabulary
- **Bevel** (`inset 0 1px 0 rgba(255,255,255,.08), 0 3px 0 #080B1A, 0 16px 34px -16px rgba(0,0,0,.7)`): every panel, tile and framed image.
- **Card lift** (`inset 0 1px 0 rgba(255,255,255,.09), 0 3px 0 #080B1A, 0 30px 60px -24px rgba(0,0,0,.8)`): the one floating card over the render.
- **Gold press** (`inset 0 1px 0 rgba(255,255,255,.65), 0 4px 0 #B9851A, 0 12px 22px -10px rgba(0,0,0,.6)`): gold buttons at rest; 5px drop on hover, 1px on active with a 3px translate.
- **Lamp glow** (`0 0 8px <lamp colour>` or a 3px 16%-alpha halo): status dots only.

### Named Rules
**The Straight Drop Rule.** The solid drop is always straight down (0 x-offset, 2 to 5px), in code-well or gold-deep. Diagonal block shadows belong to the app's retired pixel layer, not this world.

## Shapes

Generously rounded, chunky rectangles. Radii grow with size: 8px for chips and inputs, 11 to 13px for buttons, 14px for tiles and widgets, 18px for panels and cards, 22px for the closing stage; the app uses 999px pills for counters, chat chips and badges. Every surface has a 1px border in the panel line. Circles are reserved for lamps, pins, count badges and step coins. The brand mark is an isometric gold cube with three lit faces.

## Components

### Buttons
Tactile and chunky; they visibly press.
- **Shape:** 13px corners (11px small, 9px in the app).
- **Primary (gold):** gold gradient, gold-ink 700 label with a leading line icon, 17px 26px 16px padding (19px 28px 18px in the hero). Gold press shadow.
- **Hover / Active:** brightness 1.06 and lift 1px; active drops 3px into a 1px base. 120ms on the house ease.
- **Secondary:** raised-panel gradient, 1px line border, 2 to 3px code-well drop, 600 label in text colour; hover brightens the border to line-hi (sky in the app).
- **Pressed toggle (app):** blue gradient #5C9BFF to #3B74E0 with white text.
- **Stop (app):** red gradient #FF7A87 to #E8394C, white text, #8E1C2A drop.

### Chips
- **Style:** inset-well fill, 1px line border, 8px corners, 600 0.86rem text in #DCE3FF; may lead with a 15px gold icon. App chips are pills with a translucent black fill and a coloured border for ok, warn, bad.

### Cards / Containers
- **Corner Style:** 18px (14px for app widgets).
- **Background:** raised-to-panel vertical gradient (94 to 97% opaque when over the render).
- **Shadow Strategy:** Bevel; Card lift for the single floating card.
- **Border:** 1px line.
- **Internal Padding:** 20 to 28px on the site; widget headers 7px 10px on a #232C5C to #1B2349 strip in the app.

### Inputs / Fields
- **Style:** #0A0F24 fill, 1px line border, 8px corners, 8px 10px padding; Rubik, or Cascadia Mono for paths and keys.
- **Focus:** border goes sky with a 3px sky glow at 25% alpha; no outline.

### Navigation
- **HUD bar (site):** 64px sticky bar, 82% night-ground with blur, 1px line bottom border; brand cube and 800 wordmark, icon-plus-label links (600 0.92rem, muted, 36px tall, 10px corners) that gain a panel fill and border on hover, a lamp, then the small gold Download.
- **Top bar (app):** a raised gradient bar with a 2px drop, brand, project button, then the resource HUD: a recessed tray of counter pills whose numbers bump in gold when they change, and lamp buttons with a corner dot.

### Roster tile (signature)
A radio group of peer tiles, 138px tall: a 46px inset icon well tinted with the item's accent, a 700 name, a muted one-line, a round count badge in the accent. Hover lifts 3px; checked lifts 6px, turns sky-bordered with a sky inner ring and a deeper blue fill (#24357A to #1B2860), and its icon well fills with the accent. The app's AI Hub tabs are the same piece, but their selected state is gold because they are a tab strip.

### Tab strip
An inset-well tray holding equal raised tabs with a 22px accent-tinted icon above a 600 label. The selected tab is a gold button. Panes swap with a 420ms slide from 14px right.

### Lamp and pin
Lamps are 8 to 10px circles with a glow in their own colour. Pins on the city render are 30px circles in a layer colour with a 3px white ring and a night halo; the active pin scales 1.22 and grows an outer ring, and the rest dim to 35%.

### Toast (app)
A 14px-cornered raised panel bordered in its signal colour with a matching outer glow, a 34px coloured icon well, springing in from 16px below.

### Motion
One house ease, `cubic-bezier(.16,1,.3,1)`. Presses 80 to 120ms, hovers 200ms, swaps 420ms, tiles rise 26px over 700ms staggered by 70ms once on load. The app adds counter bump, toast spring and the mini-town rise. Everything is off under reduced motion.

## Do's and Don'ts

### Do:
- **Do** put every action on a gold 3D button with gold-ink text and a gold-deep drop.
- **Do** show selection with sky blue: border plus a 1px inner ring, and lift the chosen piece.
- **Do** give every raised surface the bevel: 1px top highlight, straight 3px code-well drop, soft ambient shadow.
- **Do** lay the faint 2:1 diamond grid (sky, 5 to 7% opacity) under the ground.
- **Do** colour town parts with the exact layer colours: frontend #19C6E6, backend #FF9F43, database #8A5CFF, tests #5BE37A, door #FFD23F.
- **Do** use real renders, screenshots and clips of the app for every picture, and keep real file names visible on the parts they name.
- **Do** state status with lamps and counters, and keep a title and aria-label on every icon-only control.
- **Do** draw icons as 24px line SVGs on round caps, stroke 2 (2.6 on gold or for checks), in currentColor.

### Don't:
- **Don't** use grey IDE chrome or rows of text status chips.
- **Don't** set labels, counters or headings in monospace; Cascadia Mono is for real code only.
- **Don't** use gold to mark a selected option, or blue to mark an action.
- **Don't** put white text on gold.
- **Don't** cast diagonal block shadows; the drop is straight down.
- **Don't** place a small uppercase eyebrow or kicker above a headline.
- **Don't** build a split hero with a device mock, or a row of identical feature cards.
