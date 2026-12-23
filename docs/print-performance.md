# Print performance

Open Print Layout to prepare the current design automatically. The preview shows
page frames from saved mosaic geometry before all pixels are loaded. Pictures
still need resident pixels or a provider installed by the published loader.
Cancel pauses the preview; Resume preview continues it. A failed attempt says
what happened and offers Try again. Automatic preparation does not save or edit
the project. Read-only projects can preview sheets without editing records.

Automatic main pages request a sharp image at their current device size, with
no rough first pass. Images decode before publication; the previous decoded
page stays mounted while its replacement is prepared. Zoom can request beyond
1,600 pixels, stopping at source resolution. Thumbnails request smaller pictures.
Visited pages request their own spot labels and share decoded crop assets when
source, tone, crop and enhancement match. Page progress appears only after 150 ms;
a band arrival updates only images that reference it. Export enhancement and
full-resolution images are prepared only when printing, exporting PDF or registration. These
operations wait for complete quality and retain progress and cancellation.

The planner caches interval geometry within each sample and reuses equivalent
cut searches. It keeps the same search order, comparisons and context rule.
Validation checks page items without drawing SVG that would be discarded.
Native print work takes a short snapshot sharing immutable pixels, then releases
the session lock. Wasm work runs in its worker; cancellation discards a late
planning reply, and image work yields between requests.

Encoded band images have a 64 MiB core cache, shared by preview and export.
Screen page data has an 8 MiB byte limit; revisits within that cache make no
screen-page engine call. Decoded pictures account for PNG and RGBA bytes against
a global 96 MiB cap, including a 32 MiB undo-history subset. A larger request
can fail with the old picture retained. These limits do not bound the full
process peak. Interval geometry retains at
most 32,768 entries per sample (about 5 MiB). The core retains two temporary
screen label replies; the UI keeps completed pages for revisits. These are cache
caps, not a cap on the loaded mosaics or an export's
working set. Full-quality SVG, fonts and PDF still require memory proportional
to the exported document. The current offline peak-RSS measurement increased;
the small-memory acceptance target has not passed.

An isolated idle planner retains one keyed plan capped at 8 MiB. Opening joins
the same run when available. The injected tile crop provider uses the same Rust
tone, orientation and mask sampler as resident crops, reads two tiles at a time
and caps each patch and crop at 4 Mi pixels. Published-loader integration and
visible-area background loading remain separate work. Whole-area histogram,
changed CLAHE, changed per-grain normalization and print enhancement can require
loading the original processed area. The exact joining contract is in the local
report below.

The requested subsecond cold opening and per-function latency targets are not
met. Dense labels can still take seconds, ordinary strip replay redraws all
sheet frames, and legacy/mode transitions lack a universal atomic picture
guarantee. Browser UI-thread work and GPU-free Windows behavior are unverified.

## Reproduce offline

`cargo run --release -p grainatlas-core --example print_perf -- target/print-perf/synthetic`
generates six invented samples, 2,200 grains and 340 spots. Generated files stay
under ignored target directories. `PRINT_PERF_ATLAS=1` also makes a bundle for
manual UI measurements. No lab data is needed.

`scripts/perf/print-profile.py CHECKOUT LABEL [--open]` instruments a build-only
copy under `target/print-perf/LABEL/source`. Use separate Cargo target directories
for different copied workspaces. Run its `print_measure` example with input and
output directories. Use `RAYON_NUM_THREADS=2` and `=1` for limited native runs.
Build the copied wasm crate and use wasm-bindgen with target web, then run
`node scripts/perf/print-measure.mjs PKG INPUT OUTPUT`. This wasm build has one
worker thread; changing RAYON_NUM_THREADS does not create a wasm thread pool.
`scripts/perf/print-compare.py BEFORE AFTER` checks full SVG, registration, plan
and decoded PDF page operators.

The normal test suite includes deterministic planner work counters and a generous
wall-clock guard (four times longer with CI set). Manual browser specs are
`ui/e2e/print-opening.spec.ts`, `ui/e2e/print-functions.spec.ts` and
`ui/e2e/perf-print-open.spec.ts`. The last
uses Chromium CPU throttles 1×, 4× and 6×, software graphics and an optional
PRINT_PROJECT_PATH. They require a separately started local server. They were
written but not run for this port-free task.

Measured tables, output comparisons and limits are in the local review artifact
`.refs/PRINTFUNCTIONS-REPORT.md` (this task) and `.refs/PRINTFIX-REPORT.md`
(earlier work). The real lab PC is
unmeasured. Multiplying this Mac's single-thread times by four to six is only a
stand-in, not a hardware measurement.
