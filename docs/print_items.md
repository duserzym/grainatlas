# Print page items (version 1)

Page items are presentation data. They do not rename samples or grains, move
registered coordinates, change spots, or change the ownership of a grain.
All positions and text sizes use paper millimetres, with the origin at the
upper left and y increasing downwards. Sheets in the item API are numbered
from 1; the strip planner retains its existing zero-based sheet indices.

## Editing on the page

Choose **Slim strip** (the default), **Tightened header**, **Side panel**,
**Corner block** or **Details at the bottom**. Choose **Edit layout** to select,
move and style page items. Double-click text to edit it. Add Text, Line or Box
for print notes. **All sheets** shares edits; **This sheet** keeps them local.
A typed sheet-dependent field always uses This sheet. Use live value restores
an overridden field. Print edits do not change registered data.

**Spots: As placed** prints registered spots at true position and diameter.
**None** hides them. **Grain numbers** starts off. Both switches save with the
project's print recipe. Spot names can move and change style, but their text is
generated. Circles cannot move or resize here. **Move spots in Canvas** and
**Open spot in Canvas** provide the path to coordinate edits. A notice lists
spots outside printed bands by count and name. The separate Grains with spots
print keeps its existing behaviour.

Switching designs keeps text and styles and restores each design's positions.
Every edit is undoable. Old saved plans keep their output. Their notice offers
one-click conversion through any quick layout; hand edits stay and Undo returns
to the old design. The saved print recipe and the page-item overrides travel
with the project, local copy and project download.

New text, lines and boxes use the largest fitting white area on the current
page, near the visible centre within that area. If a band fills the available
space, the new item uses white ink. The text toolbar stays above or below its
item with a 10 px gap. While editing, the layout gallery collapses to a single
row and the controls scroll inside the side panel.

In grain mode, presses on grains select or move grains even beneath spot
circles. Select a circle in Bands mode or hold Alt; spot names remain selectable.
Crop and section handles remain above the page-item overlay.

## Planning and compatibility

New Session and CLI `sheets --params` requests use planner 3 and the `strip` template by default. Traditional CLI flag-only commands keep their legacy renderer and opt-in `--spots` behaviour.
`SheetParams.template` accepts `strip`, `header`, `side`, `corner`, or `bottom`.
Legacy header aliases are still accepted for saved recipes;
`none` uses `strip` with acquisition, map and key items hidden. An explicit
`template` takes precedence. The template saved in `print_items` is used when
a request does not specify one.

A saved `SheetPlan` without `template` retains its original renderer. This is
also why the low-level `SheetParams::default()` leaves `template` absent:
library code replaying an existing plan must not silently opt into a new
renderer. To create new page-item plans in library code, set
`template: Some(TemplateId::Strip)`. Planner 0 and 2 and existing hand-edited
plans retain their old SVG output. Golden hashes cover the three historical
header modes and all three planner versions.

The five templates share the minimax planner. Its balance pass admits scales
within 1.2 percent of the best scale. A corner page queries the usable width
at each band's vertical position: bands beside its detail block are narrower,
and lower bands regain the full width. Writing gaps remain 9 mm by default
and grow to at most 20 mm. The planner records `item_scale_um_per_mm` when
larger physical spot circles require more key space. Preserve that derived
parameter when saving a plan.

Text uses real advances from the bundled font faces. Long text wraps and, when
its box is full, ends with an ellipsis. `resolved` retains the full live value;
`lines` contains exactly the strings and baselines drawn. Defaults never use
text below 2.2 mm. A deliberate style override may choose a smaller size.
Empty sample details produce no detail item. On a wide strip the planner also reclaims the unused 5 mm row; `item_details_empty` records that derived choice so edits and replay use the same body. Preserve this hint with the plan.

## Project storage

`project.print_items` is an optional JSON value, beside `print_sheets` and
`print_settings`. Its version 1 shape is:

```json
{
  "version": 1,
  "template": "strip",
  "all": {
    "title": {
      "style": {"font": "plex-serif", "bold": true},
      "positions": {"strip": {"x": 12, "y": 8}}
    }
  },
  "sheets": {},
  "added": [],
  "fit_grains_around_items": false
}
```

The project model, folder save, atlas bundle and Tauri's generic project save
preserve it. Explicit JSON null and unknown versions remain unchanged. Unknown
versions are reported in the item page's `warnings` and are not interpreted.
The standard pages remain visible with a kept-unchanged notice; layout and
page-item edits are disabled. Simply generating defaults does not create a
`print_sheets` recipe. Resetting hand edits removes that recipe unless it still
holds an explicit nondefault spot or grain-number display choice.
Publishing preserves the original JSON value, including coordinate precision.
The UI saves and restores `print_items` alongside `print_sheets` across saves,
undo, local copies and publishing.

`all` maps stable item ids to overrides. `sheets` maps stable sheet keys to
those same maps. Text, style, visibility, grouping and z order follow an item
id between templates. Geometry belongs in `positions[template]`. Direct
`x`, `y`, `w`, `h` and `rotation` are accepted for migration and apply only to
the template named by the enclosing `PrintItems.template`.

A newly planned sheet key is its first area's UUID plus its part number,
separated by a colon. An inserted page has a saved `page:N` id. `sheet_keys`
travels with page insertions and reordering; `next_sheet_id` prevents reuse
when an inserted page is deleted. Preserve both in saved plans.

`added` entries have a unique `id`, `kind` (`text`, `line`, `rect`, or `group`),
`scope` (`all` or a sheet key), and override properties. Groups translate
children, share explicitly edited style properties, and propagate visibility.
A group’s z value is a relative offset for its children. Cycles are rejected. Text boxes rotate around their upper-left corner. Z
order is ascending, with ids breaking ties deterministically.

`zone.positions[template].rect_mm` stores a user-adjusted body rectangle as
`[left, top, right, bottom]`. Explicit reflow changes automatic, unlocked
pages only. Fit around items finds a shared unobstructed rectangular body from
the edited item boxes; using a common body keeps scales coherent. It may spend
more paper than a custom polygonal body would. The corner template's own
excluded block still uses row-dependent widths.

## Live fields and protected references

Runs are either `{"text":"literal"}` or `{"field":"sheet"}`. The fields
are `title`, `sheet`, `sheets`, `sample`, `grains`, `area`, `scale`,
`magnification`, `median`, `imaged`, `printed`, `details`, `instrument`,
`detector`, `beam`, `scan`, `tiles`, `tone`, `package`, `total`,
`registration`, and `source`.

Replacing a field that varies by sheet with plain text in an `all` override
is rejected. The error identifies the item and says to use **This sheet**.
Sheet-local typed values show **Typed, no longer updates** and **Use live value**.
Reinsert the field run to restore the live value.

Spot-key circles, spot dots and scale bars use the band's actual physical
scale. Changing a box's width or height never scales the circle or bar.
Scale-bar `bar_um` values snap to positive, whole 1–2–5 values. Their labels
are generated from that length and do not accept text runs. Corner marks may
be hidden or restyled but cannot be moved, resized, rotated or moved by a
group. User overlaps are allowed and appear in `overlaps`; printing does not
ask for confirmation. Rotated text uses its rotated envelope for overlap
reporting.

## Rendering and cheap editing calls

The result adds `items: ItemPage[]`, `templates: TemplateInfo[]` and
`fonts: FontInfo[]`. Each item page has `sheet`, `key`, `items`, `svg`, and
`warnings`. The drawing code consumes these measured items for preview and
PDF. Each SVG embeds only font faces used by visible text, including fallback
glyph faces; item-only redraws update that subset. The Windows print route
consumes the same exported PDF. Item layers
contain no band image data.

Session, wasm and Tauri expose:

- `print_page_items(plan_json, print_items_json, sheet)`: redraw one sheet's
  item overlay without planning or encoding images. With an empty plan string,
  update the current preview job in place. Its PDF is invalidated and export
  refreshes the remaining item layers without touching band PNGs. With a plan
  string, return an independent overlay without changing the current job.
- `print_reflow_items(plan_json, print_items_json, grains_json, tone_json)`:
  explicitly fit around items or apply a changed zone and render the result.
  Locked and edited pages retain their contents and geometry.
- `print_fonts()`: return font descriptors and `bytes_base64` for editor
  `@font-face` rules. These are the PDF renderer's exact bytes.

Native library callers can use `items::page`, `items::reflow`, and
`render_plan_checked`. The checked render entry point rejects invalid
scientific overrides before image rendering. The historical infallible render
entry point rejects invalid overrides by retaining default items and reporting
the reason in the item page warnings.

## Fonts

Public font ids are `plex-sans`, `plex-condensed`, `plex-serif`, `plex-mono`,
and `dejavu`. The four modified IBM families are named GrainAtlas Sans,
GrainAtlas Condensed, GrainAtlas Serif and GrainAtlas Mono, because the licence
reserves the name Plex. Each has true Regular, Bold, Italic and BoldItalic
faces. Band item ids include the source area, stable grain hash and split counter.
This keeps each reference attached to its own transformed band.

Missing glyphs use the existing DejaVu Sans font. A character missing
from both faces uses the replacement glyph.

Run `python3 scripts/subset-print-fonts.py` with fontTools 4.62.1 and the original
OpenType font files from the upstream font distribution. It converts cubic outlines to TrueType quadratics,
subsets Latin, Latin Extended-A, Greek, punctuation, arrows and mathematical
signs, renames the modified families, and fixes timestamps for reproducible
output. The 16 new font faces total 1,137,436 bytes. Their OFL licence is kept
beside them in `crates/grainatlas-core/assets/fonts/page-items/`.

## Placed Canvas spots

Fresh Session and CLI `sheets --params` template requests default to `grain_labels: false` and
`spots: "placed"` and `spot_names: "full"`. `spots: "none"` suppresses the
placed-spot layer. `spot_names: "short"` uses the final hyphen-separated suffix
following the sample prefix (for example, `SAMPLE-A row 3-28` → `28`) only when
that sample appears in a visible, untruncated sheet heading. Without a hyphen,
the remaining suffix is used. Duplicate short forms on the same sheet keep their
full names, including collisions with an already short registered name. This is
a print-only choice in `print_sheets.params`, saved, reopened and undone with the
other display switches. It never changes registered names. The low-level
Rust `SheetParams::default()` retains the historical grain-label setting for
legacy callers; new Rust template callers should set `grain_labels: false`.
Saved plans preserve their recorded setting. Spot presence never affects the
planner's scale or band geometry.

The Session reads registered records from `project.grainatlas_ui.spots`. An
explicit saved plan's `print_spots` remains a snapshot. The interactive editor
refreshes that snapshot from the current registered spots when replaying edits. The CLI reads the same
project records. Existing legacy spot-printing calls retain their renderer.

Each printed spot appears in its owning band once. Crop/visibility, invalid-size
and off-band omissions are counted in `stats.placed_spots_left_off`; stable ids
are in `plan.item_context.spots_left_off` and the page warning. No records change.
The plan caches `item_context.spot_pages` after a template-only placement pass
using the existing polygon, marker, annotation and leader collision checks and
measured font advances. It first chooses the shortest clear connector to a name box
outside every grain outline. A half-mm radial sweep plus exact polygon vertices,
edge projections and decoration edges finds nearby slots. Reach is 12 mm, extended
to the nearest owning-grain edge plus 6 mm when needed, capped at 40 mm from the
circle. Only when this search has no clear outside slot may a name lie on a grain.
Dense groups retain the existing collision repair fallback. Legacy **Grains with
spots** keeps its original placement and drawing. These fields are opaque display
data: preserve them when saving a plan.
An item-only redraw reads the cache and does not rerun the solver.

`spotname.<uuid>` is a generated text item. Its position, font, style, visibility
and order are editable; its text is the registered name and a `runs` override is
rejected. `spotnames` supplies a shared style. Names default to white with a
0.55 mm dark halo so fallback text remains readable on a white grain. Leaders
have a 0.20 mm white centre inside a 0.42 mm dark outline, start at the circle
edge and stop 0.30 mm before the text (less for very short connectors). A moved
name gets a connector to its unchanged registered anchor.
`spotmarker.<uuid>` is a protected physical item: moving, resizing, rotating,
grouping or changing its diameter is rejected with a Canvas-specific reason.
Its saved shape includes the actual paper-space circle, line or raster geometry.

An empty-string Session params request retains the historical renderer. An explicit template, planner-3 request, or fresh JSON `{}` selects the new defaults. Nonempty unversioned legacy recipes retain planner 0, as recorded by the old API. This preserves existing empty-request callers and their hand-spotting output; saved plans remain governed by their recorded params.

## Geometry tests

The core page-item suite uses Poppler’s `pdftoppm` to measure exported spot
centres and diameters independently of the SVG renderer. Install Poppler before
running `cargo test`. This check is required and does not silently skip.

### Bright-grain spot-name regression

Invented 25 µm spots on 60 bright grains exercise Full and Short names, exact
circle geometry, grain avoidance, annotation clearance and white-centred leaders.
The release test enforces less than 50 ms for placing 60 spots on one sheet,
including collecting the page annotations; raster rendering is excluded.
A concave-outline test compares placement with an independent quarter-mm search.
A separate white-grain page checks the dark-halo fallback. Generate the SVG,
PDF and PNG review files under ignored `target/bright-spot-names/` with:

```bash
CARGO_NET_OFFLINE=true cargo test -p grainatlas-core --release --test page_items bright_grain -- --nocapture
CARGO_NET_OFFLINE=true cargo test -p grainatlas-core --test page_items unreachable_background -- --nocapture
```

Rendering these tests requires local Poppler (`pdftoppm`). No browser, port,
network or source image is used.
