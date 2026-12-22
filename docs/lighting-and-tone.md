# Lighting and tone

GrainAtlas separates raw stitching and lighting correction (in **Area →
Correction**) from non-destructive display tone (in **Area → Tone** and
**Canvas → Edit image**). Stored raw tiles are never edited.

## Lighting safeguard

When stitching an area from raw tiles, GrainAtlas solves tile gain, offset and
background correction, then checks the result against the original raw tiles on
every grain before accepting it.

- **Fallback to plain stitching.** A lighting correction is accepted only when
  it improves overlapping grain pixels without harming any individual grain. If
  tile gains exceed safe bounds (`0.67` to `1.5`), highlights would clip, too
  few overlapping grain pixels support the fit, a grain edge or seam becomes
  stronger than in plain stitching (before or after blending), or overlapping
  grains do not improve, GrainAtlas falls back to plain stitching automatically.
- **Verified beam-exposure bands.** When **remove beam-exposure steps** is on,
  GrainAtlas can still correct verified exposure bands on grains using paired
  grain pixels from overlapping tiles, even when the rest of the area uses plain
  stitching.
- **Whole grains from one tile.** During blending, each whole grain surrounded
  by epoxy is taken from the single tile that holds it farthest from the tile
  edges, along with a small border into the surrounding epoxy. Seam lines stay
  in the epoxy instead of cutting across a grain.

Under the mosaic in **Area**, the status line reports `Lighting correction
verified.` when the safeguarded correction passes, or `Plain stitching: …` with
the reason when it falls back. Older projects saved before the safeguard show
`Saved lighting settings.` until updated.

## Update lighting for older projects

When you open an older editable project that still has its raw package on disk,
a banner appears above the **Area** view on areas saved with the older lighting
pipeline:

> This image uses the older lighting correction, which can leave a line across
> grains.

Choose **Update lighting** to update the current image, **Update all N images**
to update every area that still uses the older correction, or **Dismiss** to
hide the banner for this project on this computer. After the update finishes,
the notice offers **Undo** (`Cmd/Ctrl+Z` also reverts it). You can cancel a
multi-area run partway through; images already completed stay updated and can be
undone together.

- **What it changes.** Turns on the grain-checked lighting safeguard and
  whole-grain tile ownership, then re-renders the mosaic from the raw tiles
  using the saved tile placement.
- **What it never changes.** Tile positions and stitching geometry, grain
  outlines, grain IDs, grain numbers, artifact flags, laser spots, spot names,
  spot-grain links, manual tile gain/offset overrides, blending mode, background
  switches, display tone and per-grain tone choices all stay untouched.

Published images opened from UPbDB without raw tiles cannot re-run lighting
correction or blending.

## Tone carry-over and Apply to all

Display tone adjusts **Black**, **White**, **Gamma**, **Exposure** (`−6` to
`+6 EV`), **Contrast** (`−100` to `+300`), **Invert**, **Auto**, and (under
**More**) **Tone zones** (**Highlights**, **Shadows**, **Whites**, **Blacks**).
It updates the screen view, exports and print sheets without changing stored
pixels or re-stitching. **Before / After** compares the adjusted view with
neutral, and **Reset tone** returns the current image to neutral.

The notice at the top of **Tone** (in **Area** and **Canvas → Edit image**)
shows whether the current image uses its own tone (`Tone set for this image.`),
a carried-over tone (`Tone carried over from the last image you adjusted.`), or
neutral (`No tone set for this image.`).

- **Tone carry-over.** Whenever you adjust display tone on an image, that curve
  becomes the project default for images that do not yet have their own tone.
  Opening an unset image applies and pins that carried-over display tone so
  earlier undo steps do not unexpectedly reset an image you already reviewed.
- **Outlier marker.** In the **Areas** list, any image whose display tone
  differs from the most common tone in the project shows a hollow marker (`◦`)
  beside its name.
- **Apply to all.** Click **Apply to all** and choose **All images in this
  sample** or **All images in this project** to copy the current image's display
  tone across that group. If any target images already have a different tone
  set, GrainAtlas asks for confirmation and reports how many images will change.
- **Clear project default.** Stops carrying the project default to unopened
  images while keeping tones already set or carried over on reviewed images.

Only display tone carries over or copies with **Apply to all**. Per-area base
processing (**Stretch**, **Local contrast**, **Per-grain tone**, lighting
correction and blending) stays per image so copying display tone never triggers
re-stitching elsewhere.

## Per-grain tone

In **Area → Per-grain tone**, check **equalize grains (median and spread)** to
bring dim and bright grains closer together inside the mosaic so internal zoning
is easier to read on screen, in exports and on print sheets. At least two
non-artifact grains with outlines are required; if fewer exist, click **Find
grains** first.

- **Strength** (`0 %` to `100 %`, default `80 %`): blends between the original
  grain tone and the equalised tone. `0 %` leaves the image unchanged.
- **Match to**: match every grain to **the area** (the area's typical grain,
  giving each usable grain one vote) or to a specific grain (`grain 1`,
  `grain 2`, …).
- **Soft edge µm** (default `4 µm`): feathers the adjustment inward from each
  grain outline so edges blend smoothly without hard steps.

Per-grain tone is conservative and leaves the following alone:

- Pixels outside grain outlines (epoxy background stays unchanged).
- Flagged artifacts (bubbles, halos, slivers, blocks, specks and manual
  non-grains).
- Faint detections with very weak contrast above the local background (below
  `2 %` of the area's strongest grain signal, fading in smoothly up to `8 %`).
- Dark holes, cracks and near-background glow inside a grain outline; these are
  excluded from the grain's statistics and kept at their original levels on a
  monotone curve so brightness order across zoning never inverts.
- Nearly flat grains (spread below `0.02`), which shift in level without
  amplifying sensor noise into false texture; contrast gain on real grains is
  also capped (`0.25` to `2.0`).
- Grain outlines, coordinates, spots and raw source tiles.

## Background levelling and Local contrast

Under **Area → Correction**, **background leveling** (and **remove
beam-exposure steps** below it) flattens uneven tile backgrounds across the
mosaic. When an area falls back to plain stitching, a conservative post-blend
levelling pass can still even out near-black epoxy between tiles while leaving
all grains and a 4 px margin around every grain and outline untouched.

Under **Area → Tone → More**, **Local contrast** (with **Tile px** and **Clip**)
adjusts contrast locally using tile histograms. Because local contrast mixes
background levels into grain contrast, automatic post-blend background levelling
is skipped whenever **Local contrast** is turned on. Turn **Local contrast** off
if you want epoxy background levelling to run on plain-stitched areas.
