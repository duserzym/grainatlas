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

## Incremental engine measurements

Print frames are ephemeral. Full render, registration and PDF APIs remain the
reference. A frame delta carries a complete plan and registration plus positional
page/item arrays; null entries retain that sheet from the previous accepted job.
The host merges both arrays atomically. `frame_base` identifies the predecessor.
A lost reply gets a complete replacement. Item-only changes invalidate that
predecessor. Unknown predecessors fail explicitly rather than showing stale pages.

Exact dependencies include source records, outlines, image edits, dimensions,
plan parameters, annotation context, band indices and continuation references.
The current job and last image render share immutable parsed grain geometry.
Replay snapshots share their immutable automatic baseline. None of these caches
are written to a saved project or draft.

The optional last `page` argument to `Core.printSheets` and
`Core.printPlanRender` requests frames for that page only. Other pages retain
size, identity and warnings. Grain-label mode falls back to eager frames because
its aggregate statistics require all pages. Existing callers remain eager until
they load the returned labelled page's band references before publishing it.
See `.refs/ENGINE-REPORT.md` for the exact integration change and limitations.

## Offline measurements

Use invented pixels only. Build with `CARGO_NET_OFFLINE=true CARGO_BUILD_JOBS=5`.
Do not share a Cargo target directory between a main source archive and the
working source: package artifacts can overwrite one another. Preserve each wasm
binding directory and confirm the expected exports before comparing it.

Generate the small schema fixture with the existing `print_edit_bundle` example,
then run `node scripts/perf/engine-mount.mjs target/engine/mount`. The generator
uses the supplied six area sizes, grain/artifact/spot counts and outline/size
quantiles. Unspecified middle-area pixel scales use 1.240 um/px. Spatial layout
is invented and must be checked separately against the supplied 33-page and
820/438 ms calibration. Matching counts alone does not certify that calibration.

Run each command alone on an idle machine, after every build and test has ended.
The Node flags disable V8 background compilation/GC workers as well as keeping
wasm execution serial:

```sh
node --single-threaded --no-concurrent-recompilation --test-concurrency=4 scripts/perf/engine-geometry.mjs "$PKG" target/engine/mount "$OUT"
ENGINE_DELTA=1 node --single-threaded --no-concurrent-recompilation --test-concurrency=4 scripts/perf/engine-geometry.mjs "$PKG" target/engine/mount "$OUT"
ENGINE_LAZY=1 node --single-threaded --no-concurrent-recompilation --test-concurrency=4 scripts/perf/engine-geometry.mjs "$PKG" target/engine/mount "$OUT"
node --single-threaded --no-concurrent-recompilation --test-concurrency=4 scripts/perf/engine-operations.mjs "$PKG" target/engine/mount "$OUT"
node --single-threaded --no-concurrent-recompilation --test-concurrency=4 scripts/perf/engine-export.mjs "$PKG" target/engine/mount "$OUT"
```

`engine-geometry` measures cold metadata opening, one labelled page, and edits.
`engine-operations` measures each operation serially, records every refusal, and
searches for a successful split outside the clock. `engine-export` starts a fresh
process, constructs procedural grayscale pixels, records stage heap/RSS and
writes full JSON and PDF for byte comparison. Compare an identical complete path
on both revisions before comparing progressive exports. Wasm memory is the
linear memory high-water mark; process max RSS includes Node and JSON/PDF copies.

`engine-contracts.mjs BEFORE AFTER OUT` compares the complete original APIs,
edited plans and raw PDF bytes against main for five templates and legacy mode.
`engine_perf` measures native progressive quality and PDF generation; run its
release binary alone with default Rayon threads, `RAYON_NUM_THREADS=4`, then
`RAYON_NUM_THREADS=1`. Use `engine-native.py` to record each fresh process peak.

Node timings do not measure UI paint, image decoding, browser sharpness, stalls
on an old Windows PC, or an end-to-end opening deadline. Report those as unverified
unless independently measured. Never count a refused edit as a successful timing.

`engine-memory.mjs PKG INPUT OUT` follows the progressive PDF/registration
summary API without an extra full-result JSON round trip. Run it separately on
each revision; its attached PDF digest can also be compared to native output.
`engine-native.py BINARY INPUT_JSON OUT_JSON` captures native child-process peak
RSS using getrusage; macOS `time -l` needs a sysctl forbidden in this sandbox.

`engine_perf INPUT_JSON OUTPUT_DIR` optionally writes full JSON and the attached
PDF for exact native revision comparisons. Leave OUTPUT_DIR out of timing/RSS
runs. The wasm and native result can differ in the sign of a zero statistic;
compare each platform against the same platform on main as well as decoding
values across platforms. Preserve that pre-existing formatting difference.
