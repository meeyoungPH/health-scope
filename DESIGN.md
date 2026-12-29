# HealthScope dashboard design

Scope: the local HealthScope desktop dashboard, approved December 8, 2026. Mode: Operate. This document records the user's refined mock-up and implementation approval, not a new brand direction.

## Structure

Preserve the map, logo, Layers / Events / Details tabs, bottom location search, and GeoJSON import. Organize layers by Events, Advisories & forecasts, Observations & activity, Infrastructure, and Reference geography. Topics are an independent filter. Retain individual toggles and source-specific details.

## Interface tokens

| Role              | Value   |
| ----------------- | ------- |
| Canvas            | #0C131B |
| Surface           | #15212D |
| Text              | #F2F5F7 |
| Secondary text    | #B8C9D6 |
| Interface accent  | #66CCEE |
| Accent foreground | #101820 |

The off-black canvas, coordinated secondary text, and single interface accent apply scroll-craft's color-role guidance to this operational dashboard. No marketing animation or cinematic page structure is implied.

## Topic symbols and color

Use one authored SVG family with distinct silhouettes. Share definitions across lists, markers, tooltips, details, and the key. Colors are categorical topic information, never cross-hazard severity.

| Topic family              | Color   | Examples                      |
| ------------------------- | ------- | ----------------------------- |
| Geological hazards        | #EECC66 | Earthquake, tsunami, volcano  |
| Weather and climate       | #4477AA | Drought, flood, cyclone       |
| Infection and infestation | #AA3377 | Zoonotic infection, screwworm |
| Transportation            | #66CCEE | Flights, vessels, roads, rail |

Values derive from Paul Tol Bright and Medium-contrast schemes: https://sronpersonalpages.nl/~pault/ . Use neutral labeled fallbacks for unmapped topics, not fabricated hazard classifications. White glyphs/casing and dark marker backing protect legibility; verify actual text and graphical contrast before acceptance. Topic color alone never carries meaning.

Existing governed exceptions remain: CDC levels 1–4 (#228833, #CCBB44, #EE6677, #AA3377), FRA lines/yards (#EECC66 / #AA3377), and State Department line ranks, patterns, and labels. Reference-area outlines retain explicit source/geography meaning.

## Clusters and geography

Cluster only eligible currently filtered source points. Same-topic clusters have a topic icon and record count; mixed clusters use a neutral count. Expansion exposes topic breakdown and individual records. Records preserve stable source keys and provenance. A record count is not a unique incident count.

Do not convert jurisdiction-only records into points. Keep unknown-location records accessible in the list. CDC flags retain destination grouping with separate advice level and notice count. Flights and vessels retain tracking behavior and do not enter event clusters.

## Interaction and acceptance

Selection opens the left Details pane; Focus map uses source-supported geometry. Clusters can open their records in Events. Filters update list, map, counts, and cluster contents consistently. Loading never hides the globe. Desktop keyboard navigation, focus, contrast, color-vision simulation, overlap, and representative camera/filter performance require validation; no conformance claim is made from palette choice alone.

## Declutter pass, December 20, 2026

Approved for the local dashboard. The dashboard is the default on the local development server; `?healthscope=0` opens the original globe interface.

- Events opens with search, the result count, and its uncertainty and list-only warnings. Filters sit behind one button, and each filter in force is named beside the results with its own remove control.
- Sources are switched only in Layers. Events names the active sources and links there.
- Layers lists public-health events, hazards, advisories, and reference boundaries first. The rest sit behind Show more in their group, stay searchable, and are always listed while on.
- Data Library health and hazard layers sit in the same groups, with a Health care & vulnerability group for facilities, shelters, SVI and emPOWER. HeatRisk, air quality, river gauges and open shelters are listed first; the rest are behind Show more.
- The map key explains only the symbols on the map now.
- About these results holds source coverage, methods, and terms. Do not move uncertainty or list-only warnings into it.
- Text sizes: 0.75, 0.875, 1, and 1.25rem. Buttons are filled without borders; fields keep one. Layer switches show state by knob position as well as color.

## First-use pass, December 24, 2026

- Layer groups fold. A group with a layer on starts open; every heading counts its layers and how many are on, so the whole list can be scanned without scrolling through it. A search or filter covers every group.
- Each panel or sheet has one scroller. Do not nest another inside it on a desktop screen.
- The choice of whose events to show belongs to Events. Layers and Details state it in one line with a link.
- Say each uncertainty once, in Events, beside the count it qualifies.
- On a phone, the panel leaves the map's own buttons uncovered where the screen is tall enough.

## Four views, December 24, 2026

Chosen by the user from pictures. This supersedes the Structure section above: the dashboard opens on a view, not on its layers.

- (Changed December 28, 2026: see Left panel.) Four views sat in one bar: All threats, My conditions, One place, Outside the US.
- Rank by a source's own published level only: CDC notice Level 3 or 4, GDACS Red, National Weather Service Extreme come first. A source without levels is listed newest first. Never invent a score, compare sources, or suggest that CDC is responding.
- An opened threat or place shows its surroundings in the same five parts, in the same order: events, environment, people, infrastructure, resources. State facts; do not say that one helps or harms without a cited source.
- Say "none listed" (the source answered), "no connected source" and "could not be read just now" apart. A part with no data stays, and says so.
- Infrastructure opens inside any view, by FEMA's eight community lifelines, and leaves that view's threats on the map. Where something is and whether it works are different facts: every lifeline states what status it has, or "Status not available". Never show a default that looks normal. A status keeps its source's limits in the same line: a recovery center in operation may be closed today, a bridge closed to boats may carry traffic, a reactor at low power is not an emergency.
- The layers, Events and Details panel is one step behind, under All map layers. Its filters act on the map only while it is open.
- One label per area on the map, on its largest piece.
- Choosing a symbol on the map turns the map until that symbol is in the middle of the part the dashboard leaves open, at the same zoom, tilt and heading. With the whole globe in view it comes to the middle of the globe, or as near as the dashboard leaves open. A long line or wide area turns to the point clicked. The threat opens in the area that symbol is in.

## Left panel, December 28, 2026

Chosen by the user from three pictures: "one answer at a time". This supersedes the four views' bar and the Details tab as the place a map click leads to.

- Two views, named by what they show: Threats by place and My conditions, at the foot on a phone. The browser remembers the last view, place, filter and followed conditions.
- Threats by place is one view at every level. It opens on the world, with a filter for everywhere, the US only, or outside the US. Going to a place narrows it to a country, state, province or county; the trail above the title (World, United States, Florida) goes back up.
- Whatever is pressed, on the map or in a list, fills the panel with that one item: a travel notice, a storm, an airport, a hospital. Its title says what and where, its source's own level or status follows, then what the source says. One step back returns to the list as it was left.
- A symbol for several threats lists them, and nothing else.
- One primary action for each threat or symbol: open its source, with how current it is beside it.
- CDC's key points and advice are CDC's own sentences, read from the notice by plain code. Do not reword or summarize them.
- What no source reports for an area is said once, at the end, by reason: no connected source, whole states only, or by county only.
- One search field, in the panel, laid over a gap the open sheet leaves for it. Answers have none.

## Symbols, December 29, 2026

Redrawn after the user found the map's icons grainy. This supersedes the marker backing and casing described above.

- One symbol everywhere: a disc filled with the topic's color, its glyph in one stroke weight, a white ring, and a dark edge that holds on light ground. The map, the lists and the key share it (`iconArt.js`).
- A group is a dark pill with the topic's disc and a count; a mixed group has the count alone. A CDC flag keeps its color and level, and a dark ×3 badge counts its notices.
- A dashed ring means a past event, and nothing else. Every open WAHIS event is unconfirmed, so a ring that said so was on nearly every marker and told no two apart; the details and the key say it in words.
- The map draws at the screen's own pixels, up to twice the CSS size, and symbols at twice that. The photo-sharpening filter stays off: it breaks up small symbols and names.
