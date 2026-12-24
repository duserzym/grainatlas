# Developing GrainAtlas

## Quick start

```bash
make setup        # Rust stable + wasm target, wasm-bindgen-cli, UI dependencies
make full         # Rust unit tests, svelte-check and the desktop crate
make ui-build     # static page in ui/dist (serve it from any static server)
make ui-dev       # dev server on http://localhost:5174
make desktop-dev  # desktop app (Tauri 2) on this machine
```

Sample data and the image-based test suite stay outside the public repository.
`make full` runs the Rust unit tests, type checks and a desktop compile.

One Rust core runs in a Web Worker through wasm in the static browser build,
and natively with multiple threads in the Tauri 2 desktop app. Both use the
same Svelte interface.

Development desktop builds use the separate `dev` browser storage profile by default.
Test bundles must be launched with `GRAINATLAS_PROFILE=test` or `--profile test`; named profiles keep localStorage separate and show their name in the window title (on macOS, separate stores require macOS 14 or later).
Release launches without a profile keep the normal app's existing storage.

CI runs on `v*` tags and by hand. The `release` workflow runs when a push
to `main` changes `release-notes/`, or by manual dispatch. Ordinary branch
pushes and pull requests do not run workflows. Both build workflows check
out public `duserzym/upblab` alongside this repository and build its bridge;
no checkout token secret is needed. Pages remains manual-only.

## What it does, in detail

Status: roadmap phases 1–11 of [ARCHITECTURE_PLAN.md](../ARCHITECTURE_PLAN.md) are implemented (readers
and stitching, photometric correction, web UI, segmentation and scale, spots,
print layout, desktop, the UPbDB link, atlas bundles, results overlay and
laser registration), except a reader for a second instrument (phase 8, waiting
for example files) and an adapter for the lab's laser software (phase 11,
waiting for its name and an example file).

1. Opens a Hitachi TM4000 Zigzag package (`.zag`, UTF-16LE `.ini` and per-tile
   `.txt`, unknown keys kept), one TM4000 area folder on its own (scale and
   stage positions from its sidecars), any folder of images with
   `positions.csv` (`file,x_um,y_um,pixel_size_nm`), or loose images with a
   scale typed once (each image an area, or one grid); see [ADR-0006](decisions/ADR-0006-opening-kinds.md).
2. Stitches by stage prior, phase correlation with a Lucas-Kanade refinement
   and a global least-squares solve; corrects per-tile gain and offset, beam
   exposure steps and background in one joint solve over all tiles (overlaps agree,
   background flat; `stitch_notes.md`); blends with seams and multiband
   (photocraft-algo). The 4 x 8 example area (32 tiles, 28 Mpx) takes 0.6 s
   natively and 8 s in the browser; see `stitch_notes.md`. Tone is one
   click (Auto: leveling, stretch, CLAHE from the histogram, with Before /
   After and Reset) or manual; every control re-renders the mosaic live, and
   after segmentation each grain's tone can be matched to the area or to one
   grain.
3. Finds and numbers grains (reading order, stable across re-runs), with
   GrabCut refinement and manual add, split, merge and renumber; hand editing
   with an edge-snapping lasso and a brush, kept across re-runs; scale bars
   per grain; grain table CSV. The artifact rules follow the image signal
   (CL or BSE, read from the TM4000 metadata, overridable in the Grains tab;
   `print_sheets.md`). The Grains tab says when an area has never been
   segmented and finds grains in every area without grains in one click;
   `grainatlas segment <project> --missing` does the same from the command line.
   Find missed grains adds uncovered detections while keeping existing outlines,
   numbers and spot links. New outlines are dashed until accepted; one undo
   restores the whole action. The CLI equivalent is
   `grainatlas segment <project> --add-missing [--area ID]... [--signal auto|cl|bse] [--dry-run]`.
   It requires an existing grain list and cannot be combined with `--missing`.
4. Places laser spots, lines and rasters on an infinite canvas with the mouse
   or trackpad alone (click to place, drag to move,
   double-click to rename), named from a pattern, `{sample}_{n}` by default (n continues across
   samples within a session, or per sample when chosen), with UUIDv7 ids;
   batch edits of the selection; exports CSV and GeoJSON.
   Spot size comes only from the size input in the side panel, for new and
   selected spots; placed spots are never resized by dragging.
5. Packs grains or areas onto Letter, Tabloid, A4 or A3 pages with labels,
   scale bars, spots and cut marks; exports PDF and SVG.
6. Registers reference images (photos of annotated printouts, post-laser
   frames) to the mosaic by point pairs, to recover spots of legacy sessions
   (`legacy_workflow.md`).
7. Writes atlas bundles (`upblab/docs/WORKFLOW.md` section 3.1) and
   publishes them to UPbDB; opens published ones from a server; shows
   UPbDB's results on the spots; registers the laser stage and writes the
   spot list (see "UPbDB and the laser" below).

## Re-render saved areas

`grainatlas rerender <project.grainatlas>` re-runs photometric correction,
blend and tone from each area's saved placement and parameters. It requires
the original package at the saved path. Repeat `--area ID` to select areas.
`--background keep` (the default) uses the saved settings; `on` enables joint
background correction and `off` disables background correction. `--dry-run`
computes the JSON report without writing files. Without `--area`, areas with
no saved placement are skipped with a note on stderr and in the report. An
explicitly selected area without a placement is an error.

Save and close the project in the app before running rerender. The command
refuses to install results if project.json's modification time or size has
changed since it started. The app writes no on-disk open-project lock or
marker, so rerender cannot detect an open project that has not been saved.
The app's next save of a project that was open during a rerender would write
old photometric metadata. Reopen the project after rerender finishes.

The command keeps geometry, grains, spots and annotations unchanged. It
replaces the selected mosaic pyramids and photometric results, and saves
the originals as `project.before-rerender.YYYY-MM-DD_HHMM.json` and
`mosaic.before-rerender.YYYY-MM-DD_HHMM/<area>/` (UTC). An existing backup
for that minute is never overwritten. The JSON report includes elapsed
seconds, overlap RMS before and after correction, and grain and spot counts.

After a crash mid-install, keep the app closed and use backups with the same
stamp to recover by hand. Copy `project.before-rerender.STAMP.json` over
`project.json`. For every area folder present in
`mosaic.before-rerender.STAMP/`, move any replacement `mosaic/<area>/` aside,
then move the backed-up folder back to `mosaic/<area>/`. Leave areas absent
from that backup alone; they were not moved. Keep the backups until the
restored project opens correctly.

## Dependencies: `@lab/bridge`

grainatlas runs on its own and as the Images tab of UPb Lab. It talks to
the shell through `@lab/bridge`, which is not on npm yet: `ui/package.json`
depends on a sibling checkout, `"@lab/bridge": "file:../../upblab/bridge"`
(paths from `ui/`), so clone `upblab` next to `grainatlas`. `make setup`
builds `../upblab/bridge/dist` if it is missing (`make bridge`), before
`pnpm install`. CI checks out both repositories side by side
(`duserzym/upblab` is public; no token secret is needed).

Without an `upblab` checkout, take the bridge tarball from someone who has
one (`pnpm --filter @lab/bridge pack` in `upbstudio` writes
`lab-bridge-<version>.tgz`) and point the dependency at it, locally only:

```bash
cd ui && pnpm add ./lab-bridge-0.1.0.tgz
```

## Inside UPb Lab

- Hosted (the bridge's `isHosted()`), grainatlas uses the wasm core and the
  web file paths (`<input type=file webkitdirectory>`, drag-drop), even though
  Tauri's globals are present in the shell's webview.
- `index.html?project=<id>&spot=<id>` (the shell's mapping of
  `grainatlas://project/<id>/spot/<id>`) opens that project, selects the spot
  and centers the canvas on it. The browser keeps projects without pixels, so
  the package folder is opened again.
- A spot's panel has "Open in UPbDB" (`upbdb://acquisition/<id>` when
  the spot has an acquisition id, else `upbdb://search?label=<name>`);
  selecting a spot sends `lab.spot.selected` with `{project, spot, name,
  grain, area, via}`. `grain` is `<area_id>/<grain_number>` or null; `via` is
  `shell` for a command's selection until the user selects something else,
  otherwise `user`.
- Bridge v3 commands arrive through `onCommand`: `focus-spot {project, spot,
  flash?, via?, server?}` and `focus-grain {project, grain, spot?, flash?,
  via?, server?}`. They activate an open project tab, or open a published atlas
  read-only from the HTTP(S) server (the command's, else the page's server or
  Settings); otherwise they wait for the SEM package on Open. A grain may be
  its id, `<area_id>/<number>`, or an unambiguous number (qualified by the
  spot's area when supplied). Focus centres the canvas and highlights for
  about 1.5 s, unless `flash: false`; reduced motion uses a static highlight.
- A project folder offered by the shell keeps its `project.json` pending and
  names the SEM package to open. The next matching package loads that project
  automatically; an already open matching package loads it immediately, asking
  before replacing a different dirty project. `grainatlas.files.opened`
  reports `waiting: package <name>` and then `opened: project <name>`.
- "Send spots to UPbDB" on the Spots tab posts the spots with the shell's
  `token()` when a server and a mount are set, else downloads the JSON body of
  UPbDB's `POST /v1/mounts/{mount_id}/spots`.
- Storage keys all start with `grainatlas.` (the desktop shell shares one
  origin between its pages).

See `decisions/ADR-0005-hosted-module.md`.

In UPb Lab Review's read-only viewer, the mount inset shows every area,
the current area, the visible image region and selected spots. When UPb Lab
sends sample `groups` in `review-spots` (bridge v5.2), it shows a padded
region in each sample's colour around its spots in each area, with small
dots and sample names where labels fit. The header counts samples. A later
command without groups for this project restores the selected-spot view;
the editor never shows sample regions.

## UPbDB and the laser

All of this is optional; without a server grainatlas works as before.

- **Account button / Settings → UPbDB**: the account button stays
  at the right end of the project tab row, after the version/update control.
  The pair stays mounted across tab switches and leaves tabs their own overflow.
  Its menus can extend beyond the row. Both controls remain visible without
  an open project; viewer and hosted visibility follow the existing rules.
  It shows Sign in, the display name while connected, or the remembered name
  with a hollow amber ring while offline. Checking keeps the remembered name;
  expired sign-ins show Sign in again. When Canvas hides the tab strip, the
  pair moves to its collapsed header: full name (up to 170 px, then ellipsis)
  above 1280 px, initials or the person outline at narrower widths. One click
  opens Server, Account, the connection state and Sign in… / Sign out, with no lab or publishing controls. The button and
  Settings share the same controls; Settings keeps its existing routes.
  Hosted in UPb Lab, the shell owns the account button.
- **Server and sign-in**: the server (`https://upbdb.example.org`) and, in the
  standalone desktop app, **Sign in…**: it opens the server's sign-in page
  in the browser (password, ORCID, Google or GitHub, whatever the server
  offers), the person confirms, and the browser hands a one-time code back to
  the app on `127.0.0.1` (RFC 8252 loopback; UPbDB's `#/connect` page). A
  pasted token still works; the static browser build uses token entry.
  The desktop account dialog keeps token entry and its remember option in
  Settings. The web dialog includes them and explains how to obtain a token.
  Token edits are checked when committed, rather than for each typed character.
  Token storage keys, remember-token behaviour and sign-out handling stay the
  same. A background identity check shares the mount browser's accounts/me
  request at startup. Opening the dialog rechecks identity, as does a new
  sign-in; sign-out with no token makes no request. The browser's offline event
  marks the account offline; its online event and a minute timer retry only
  offline accounts. Window focus makes no identity request. These checks fetch
  no labs or mount lists, ignore older credentials,
  and leave tokens to the existing sign-in code on 401. A cached display name
  comes only from this credential's existing mirror binding and is used for
  checking/offline display.
  Inside UPb Lab the shell's sign-in is used. Settings also holds
  the atlas tile quality (lossless WebP, or near-lossless at 97 or 92) and the
  folder where SEM packages live on the lab storage. A `?server=` in the page
  address wins for that page load; served by UPbDB under `/atlas/`,
  grainatlas uses its own origin.
- **Atlas bundle** (Canvas → UPbDB tab): `<project_id>.atlas/` with
  `atlas.json` (format `grainatlas-atlas` v1, ids, mount, scale, areas and
  levels, the raw package's content hash and storage path, sha256 and size of
  every file), `pyramid/<area>/<z>/<x>_<y>.webp` (256 px tiles, z = 0 full
  resolution), `grains.geojson`, `spots.json`, `scalebars.json` and
  `project.json`. Save it as a folder (desktop, or Chromium) or a zip, or
  **Publish** it: a multipart `POST /v1/mounts/{mount}/atlas` (field
  `bundle`); each publish is recorded in `project.json`
  (`upbdb.published`). The mount comes from `GET /v1/mounts` when the
  server answers, else it is typed. `grainatlas atlas <package> --out <dir or
  .zip>` writes the same bundle from the command line, and native and browser
  builds write identical bytes.
  In the mount picker or Register project dialog, **New mount…** lets a
  signed-in user create and select their own mount.
- **Open from server**: `index.html?server=<base>&project=<id>[&spot=<id>]`
  (`&mount=<id>&access=<token>` in UPbDB's own viewer links, enough for
  the files and the mount's results without signing in),
  or Settings → "Open a published project", reads
  `<base>/atlas/projects/<id>/` and shows the bundle read-only (tiles straight
  from the server, nothing stitched). **Edit a copy** makes it a local
  project with the same id. Opening Area or Layout starts loading the
  full-resolution images in the background, with the current area first.
  Area shows the published pyramid immediately, and area switching and Canvas
  editing stay available. The status line offers Stop and Retry. Tone and print
  sheets become editable after every area finishes; sync never publishes a
  partially loaded image bundle. Entering Edit alone does not start this load.
  Downloaded image files are checked against atlas.json's SHA-256 hashes and
  cached by content in the separate IndexedDB database `grainatlas-image-cache`
  in this browser or desktop webview profile. The cache persists between
  sessions, has a 1 GB cap, and evicts the least recently used files down to
  800 MB when full. Settings → Appearance and layout shows its size and offers
  **Clear image cache**. Clearing it leaves project and draft storage intact.
  If storage is unavailable, files still load from the network. Versioned file
  URLs also allow the browser's normal HTTP cache to reuse unchanged files.
  The tone can then be adjusted on top of the published image and print sheets
  made again from the current grains.
  Stitching and shading correction still need the raw package; opening it
  later picks the project up. A tone change is saved as
  `grainatlas_ui.bundle_tone` and published as a new atlas version; the raw
  package's own tone in the project is left as it was.
- **Results**: with a server and a linked mount, `GET /v1/mounts/{id}/results`
  fills the spot panel (preferred date ± 2σ, ratios, concentrations, flags,
  "Open acquisition") and a coloured results layer with a legend. Results are
  never saved in the project.
- **Laser** (Canvas → Laser tab): three or more fiducial spots with the stage
  coordinates read off the laser give an affine map (least squares, residuals
  in µm, a warning above 5 µm); "Export spot list" writes the generic CSV in
  the laser's units. Adding the lab's laser software: `laser-adapters.md`.

## Updates

The version chip stays in the bottom-right corner, including on the Canvas.
It shows when an update is available or ready; click it to open Settings >
Updates. Use **Check now** to check explicitly, choose Stable or Beta
(pre-releases), and turn automatic downloads on or off. A downloaded update
waits for **Restart to update**. UPb Lab updates hosted copies with its shell.

One-time owner setup (generates the signing key, writes the public key, and
sets `TAURI_SIGNING_PRIVATE_KEY` with `gh` when signed in):

```bash
make updater-setup
make check-version
```

Keep a backup of the updater signing key. See
[In-app updates](in-app-updates.md) for key setup and channels.

### Automatic releases

If `release` is disabled in GitHub Actions, enable it once in the Actions UI
or with `gh workflow enable release.yml` before pushing release notes.

Bump the version in `Cargo.toml`, the four workspace packages in `Cargo.lock`,
`tauri/src-tauri/tauri.conf.json`, `ui/package.json`, and the download filename
in `site/install.html`. Add `release-notes/<version>.md`: nonempty, at most
600 characters, no headings and at most five `- ` bullets. Run `make full`
and `make check-version`, then push the changes to `main`.

The `release` workflow freezes the commit SHA, runs `make full`, and builds
macOS arm64, native Windows x64 and the web archive. It verifies updater
signatures and checksums before creating a draft with ten assets, then
publishes it as latest and checks the live `latest.json`. The release body
adds known contributor GitHub logins since the previous version tag,
excluding the owner and bots. An existing tag or published release skips a
push run; a leftover draft can be replaced on retry.

Configure these three repository Actions secrets:

- `APPLE_CERTIFICATE`: base64 of the lab's code-signing certificate and
  private key exported as a p12, with identity `UPb Lab Code Signing`.
- `APPLE_CERTIFICATE_PASSWORD`: password for that p12.
- `TAURI_SIGNING_PRIVATE_KEY`: updater signing key matching the public key
  in `tauri.conf.json`; its password must be empty.

The macOS certificate must preserve the installed app's designated requirement
with certificate root prefix `27c0e699` (case-insensitive). Publishing fails
if the certificate secrets are missing. The runner imports them into a
temporary keychain, trusts the self-signed certificate for code signing, and
removes the temporary keychain and files even after failure.

For a dry run, choose Actions → release → Run workflow, leave `dry_run`
checked, or run `gh workflow run release.yml --ref main -f dry_run=true`.
It builds even an existing version and uploads the full release artifact
with signatures, `latest.json`, checksums and the release body, creating no
GitHub tag or release. Without the certificate secrets it warns and signs
macOS ad hoc; the updater key is still required. To publish manually, run
from `main` with `dry_run=false`; publishing dispatches from other branches
are rejected. Local release commands below remain a fallback.

### Windows installer from macOS

From v0.1.5 the Windows release uses a current-user NSIS installer, with
passive in-app updates. Install `cargo-xwin`, Homebrew NSIS (`makensis`) and
the `x86_64-pc-windows-msvc` Rust target, then run:

```bash
make full
make windows-installer
```

`make windows-installer` builds the web page and icons. Inside its recipe it
reads `TAURI_SIGNING_PRIVATE_KEY_PATH` (default
`~/.tauri/grainatlas-updater.key`) into `TAURI_SIGNING_PRIVATE_KEY` without
printing the key, then runs this command from `tauri/`:

```bash
LC_ALL=en_US.UTF-8 LANG=en_US.UTF-8 TAURI_SIGNING_PRIVATE_KEY=... cargo tauri build --runner cargo-xwin --target x86_64-pc-windows-msvc --bundles nsis --config src-tauri/tauri.release.conf.json
```

`...` represents the key contents supplied through the environment, not a
literal value to type into shell history. Homebrew `makensis` aborts with
`std::bad_alloc` under the C locale; keep both UTF-8 locale variables.
The build writes `grainatlas_<version>_x64-setup.exe` and its `.exe.sig` in
`target/x86_64-pc-windows-msvc/release/bundle/nsis/`. Attach both to the
release and add `platforms["windows-x86_64"]` to `latest.json`: `url` is the
release download URL of the setup exe, and `signature` is the contents of
its `.exe.sig`. Keep the existing macOS entries. See the
[Windows release steps](in-app-updates.md#windows-release-from-a-mac) for the
JSON entry.

On Windows, in-app downloads and installation require `uninstall.exe`
(NSIS) or `Uninstall grainatlas.lnk` (MSI) beside the running executable.
Portable copies link to the GitHub release page; run the setup file once
and use the installed app for later in-app updates.

## Release asset for UPb Lab

```bash
make release-web
```

builds `ui/dist` and packs it as
`target/release-web/grainatlas-web-<version>.tar.gz` (`index.html` at the top,
`<version>` from `ui/package.json`), printing its SHA-256 and writing it to
`grainatlas-web-<version>.tar.gz.sha256`. The automatic release workflow
builds the same archive on `ubuntu-latest` and publishes it with the desktop
assets when versioned release notes are pushed to `main`. For
`upbstudio/modules.lock.json`:

- `url`: `https://github.com/duserzym/grainatlas/releases/download/v<version>/grainatlas-web-<version>.tar.gz`
- `sha256`: of the downloaded asset, from
  `shasum -a 256 grainatlas-web-<version>.tar.gz` (macOS),
  `sha256sum grainatlas-web-<version>.tar.gz` (Linux) or
  `Get-FileHash -Algorithm SHA256 grainatlas-web-<version>.tar.gz` (Windows
  PowerShell; lower-case it). Use the hash of the published file, or the
  `.sha256` next to it: a local `make release-web` packs different bytes.

## Command line

The command line does batch work:

```bash
cargo run --release -p grainatlas-cli -- stitch <package-or-area-folder> --out <name>.grainatlas --auto --polarity both --print tabloid
```

`--print tabloid` writes print sheets for hand spot registration: every grain of
the package once (cross-area duplicates go to their owner area), with each
sample fitted as large as the sheet allows in balanced rows (`--scale 8` fixes
one scale across the mount), and the `print_sheet` registration sidecar. Sheets
follow the layout rule "context first": grains are printed in continuous pieces
of the mosaic with their neighbours, and where a piece must be cut a hatched
strip repeats the other side.
`--print-style grains` gives the older per-area layout of single grains cropped
alone, only when asked for by name. `grainatlas sheets <name>.grainatlas --out <dir>`
prints the sheets of a saved project again without stitching. See
[print_sheets.md](print_sheets.md).

The desktop app also takes `grainatlas <package-or-area-folder> [--stitch] [--segment]`
or `grainatlas <images…> --um-per-px <µm> | --field-um <µm> [--stitch]`, and
opens saved `<name>.grainatlas` folders and `<name>.gaproj` project files.

### Tabs and project files

One window holds several projects as tabs (desktop and web): **+** or Cmd/Ctrl+T for a new
tab, × or Cmd/Ctrl+W to close (a dot marks unsaved changes and closing asks), Cmd/Ctrl+1..9
and Ctrl+Tab to switch, drag to reorder. Each tab has its own session (package, mosaics,
grains, spots, undo); a stitch keeps running in its tab while you work in another. Opening
or dropping something while a project is open makes a new tab; several folders on the
command line open one tab each:

```bash
open -a grainatlas --args A.grainatlas B.grainatlas C.gaproj --stitch
```

**Save project** (Cmd/Ctrl+S) writes `<name>.gaproj` next to the package, or back to the
`.gaproj` file or `.grainatlas` folder the tab came from; **Save as…** writes a `.gaproj`
where you choose. A `.gaproj` is the project record alone (parameters, solved placements,
photometric results, grains, spots, labels, the UPbDB link; about 1-2 MB, no pixels).
Double-clicking one opens it as a tab: the package's own images are read from the recorded
path and every stitched area is rendered from its saved placement, without stitching again
(`--stitch` stitches only areas that have none). In the web build Save downloads the
`.gaproj`, and the Open screen's Project file loads one onto an opened package.

## Layout

```text
crates/grainatlas-core   all pixel operations (readers, mosaic, photometric, blend, segment, scale, spots, layout, project, atlas, laser)
crates/grainatlas-wasm   the core for the browser (wasm-bindgen)
crates/grainatlas-cli    `grainatlas` command line
ui/                    Svelte 5 + TypeScript + Vite; src/lib/core/{wasm,tauri}.ts implement the Core interface
tauri/                 Tauri 2 desktop shell (src-tauri)
docs/                  ADRs, stitch notes, legacy workflow, UX conventions, laser adapters
site/                  project website (static, no build step)
```

The repository holds no sample data or test fixtures. The screenshots in
`images/` are the only images from real mounts, with all names and metadata
removed; see [Screenshot policy](screenshots.md). `app-blank.png`
shows the app before anything opens.

The project website lives in `site/` (`make site` assembles it in
`target/site`); it is published to GitHub Pages only by running the Pages
workflow by hand.

License: MIT. Image algorithms reused from
[storytold/photocraft](https://github.com/storytold/photocraft) (MIT OR
Apache-2.0) and the lossless WebP encoder of
[image-rs/image-webp](https://github.com/image-rs/image-webp) (MIT OR
Apache-2.0); see [ATTRIBUTION.md](../ATTRIBUTION.md).

## Opened from UPb Lab

UPb Lab launches the installed standalone app with a one-time sign-in code:

```sh
open -n -b org.grainatlas.desktop --args --project <uuid> --server <base-url> --code <one-time-code> [--revision <n>]
```

A normal second launch forwards its arguments to the running instance, focuses
its window and exits. Launches with `--profile <dir>` (and development or named
profiles) skip single-instance forwarding and keep their separate storage.
`grainatlas://` links remain owned by UPb Lab.

GrainAtlas compares normalized server addresses. A different server asks
“Open project from <host>? This is not your configured server.” Nothing is
fetched from that server before confirmation. It then immediately exchanges
`{code}` at `POST /v1/auth/exchange`, reads `{token, account}`, and keeps the
token in memory for this session. The code is never saved or logged; Rust
Debug output redacts it. Do not pass a bearer token on the command line.

The project opens in View with its current mount revision. `--revision` is
the shell's observed revision; the app checks the database's current state
rather than reconstructing historical images. A locally held draft with the
same uuid opens in Edit and the chip says “Your draft here, based on r<n>”.
Hosted and standalone storage are separate; drafts are not transferred by
the launch arguments.

## Test suites and manual measurements

Run `make full` for Rust tests, wasm compilation, Svelte checks, desktop
compilation and Node/Vitest tests. The six Rust tests marked `#[ignore]` are
manual timing or large allocation benchmarks, not missing correctness fixtures.
Run all six in release mode, serially to avoid timing and memory contention:

```bash
make perf-core
# Equivalent:
cargo test -p grainatlas-core --release -- --ignored --nocapture --test-threads=1
```

The default Chromium Playwright suite discovers 337 correctness cases and has
no skip directives. The supervisor confirms zero runtime skips after `make full`
and the UI build:

```bash
cd ui
pnpm build
pnpm exec playwright test --config=playwright.config.ts --reporter=list
```

The six browser measurements in `e2e/perf-*.spec.ts` deliberately use a
separate `playwright.perf.config.ts`. They collect timings, frame distributions
and request counts on large invented mounts; the print measurement uses 4x CPU
throttling and may take 20 min. They run unconditionally when selected through
that config. `PERF=1` is no longer required and does not select benchmarks in
the default config. No tests or assertions were removed.

After building the UI above, run from the repository root:

```bash
PERF_LABEL=after make perf-browser
# Or generate the large fixture and select one measurement:
cargo run --release -p grainatlas-core --example large_bundle
cd ui
PERF_LABEL=after PERF_LATENCY_MS=150 pnpm exec playwright test -c playwright.perf.config.ts e2e/perf-area.spec.ts
```

`make perf-browser` generates `target/large-bundle`; pointer specs generate
`target/print-edit-bundle` in their existing setup hooks. All fixtures are
synthetic. Measurements write reports to `target/perf`, and Playwright output
goes to `target/perf-results`. Both browser commands use preview port 4173 and
must be run by the supervisor. Discovery alone opens no port:

```bash
cd ui
pnpm exec playwright test --list
pnpm exec playwright test -c playwright.perf.config.ts --list
```

The legacy Python suite is separate from `make full`:
`python3 scripts/legacy/test_copy_visit.py`. Its EXIF test requires Pillow
(`python3 -m pip install Pillow`); an absent dependency now fails explicitly
instead of silently returning before the EXIF assertions. Documentation image
capture remains separate under `playwright.screenshots.config.ts`; see
[screenshots.md](screenshots.md).

The ARR1 compatibility check generates 576 invented saved recipes and compares
plans, SVG pages, registration, PDF bytes and accepted/refused edit indices against
06adb5d. Extract the reference under `target/` and build it with its own
`CARGO_TARGET_DIR`; sharing the current target can overwrite identically named
WASM artifacts. With each engine exported by wasm-bindgen, run:

```bash
node scripts/perf/arrange-legacy.mjs target/arr1-reference/wasm ui/src/lib/core/pkg target/arr1-comparison.json
```

The normal Node suite keeps a 24-case reference fingerprint in
`print-arrange-legacy.test.mjs`. This check never regenerates existing print goldens
or the twelve main differential sequences. New Arrange actions use per-edit
`transform_page` and `auto_arrange_page` markers; historical actions stay unmarked.
For the complete seeded lifecycle, run from the repository root:

```bash
PRINT_LIFECYCLE_STEPS=300 node --test --test-concurrency=3 ui/src/lib/print-lifecycle-random.test.mjs
```

## Print performance checks

### Port-free viewer checks

`node scripts/bench-viewer.mjs` measures exact displayed-pixel reuse and bounded
tile dispatch with invented inputs. `GRAINATLAS_PERF_SOURCE=/path/to/export`
selects an exported source baseline without switching the working tree.
The same option on `node scripts/bench-spot-drag.mjs` selects the actual Canvas
selection branch. These are synchronous JavaScript wall timings and operation
counts; they do not measure GPU readbacks, browser paint or physical input delay.

The supervisor runs `playwright.spot-drag.config.ts` against each built UI with
the same harness, engine and 1,200-outline/500-spot fixture. The drop report keeps
handler, microtask, first-rAF, two-rAF and a 250 ms persistence tail separate.
`PERF_REQUIRE_BOUNDED=1` adds deterministic no-grain-rebuild/no-image-draw gates.
`playwright.pointer.config.ts` also selects dense viewer navigation and hover
checks in Chromium and WebKit. See the configs for commands; browser execution
requires a supervisor-managed port. The composited surface has bounded overscan;
long pans and large zoom-outs refresh at its coverage boundary to keep geometry
visible. Those boundary refreshes can still incur SVG paint work.

### Synthetic print measurements

`make windows` cross-builds the Windows x86-64 executable with cargo-xwin and
`--no-bundle`. Install `cargo-tauri`, `cargo-xwin` and the
`x86_64-pc-windows-msvc` Rust target first. The supervisor builds the installer.
Native and wasm builds use release optimisation level 3, thin LTO, four codegen
units and no debug assertions. Wasm stays on the baseline instruction set:
SIMD is not required by this change, preserving compatibility with older hosts.

Generate only invented benchmark data beneath the ignored target directory:

```bash
cargo run --release -p grainatlas-core --example large_bundle
RAYON_NUM_THREADS=4 cargo run --release -p grainatlas-core --example print_bench -- target/large-bundle
# Read a local source package without writing it; no names or paths appear in output:
RAYON_NUM_THREADS=4 cargo run --release -p grainatlas-core --example print_bench -- "$PACKAGE_PATH" --package
make full
cd ui && pnpm build
pnpm exec playwright test e2e/print-sheets.spec.ts e2e/strip-editor.spec.ts
PERF_LABEL=after pnpm exec playwright test -c playwright.perf.config.ts e2e/perf-print.spec.ts
```

The native benchmark separates planning, crop/enhancement, PNG, base64 and
serialization, preview, background quality, cached repacking and PDF bytes. Band and PNG times are summed worker time, so they exceed elapsed
render time. Package opening reports read, stitch, correction, blend, tone and
pyramid steps; bundle opening reports tile decode and mosaic/pyramid construction.
Browser first paint and WebView IPC require the supervisor's browser/app checks.
The performance spec uses four-times CPU throttling and a valid explicit
5 µm/mm scale (487 pages on the default bundle; the default auto-scale’s
672-page layout has an oversized band and correctly blocks export). It writes
a `before-pdf` JSON line and report in `target/perf` before attempting export,
then a `complete` line/report after PDF bytes are ready. It measures initial canvas imagery, first decoded preview, all
preview SVGs available, full-resolution readiness, PDF bytes after clicking
Export PDF, and cached return to Layout. Only the selected preview page is
mounted; the availability metric excludes Playwright pagination round trips.

Cache lifetime, implementation and measured results are in
[print-performance.md](print-performance.md).

## Saved display tone

The project retains the per-area `areas[].params.tone` record and the
`grainatlas_ui.tone[areaId]` display record. The point fields are `black` (0),
`white` (1), `gamma` (1, 0.1 to 5), `exposure` (0 EV, −6 to +6 EV), `contrast`
(0, −100 to +300), `highlights`, `shadows`, `whites`, `blacks` (all 0, −100 to
+100), and `invert` (false). Values beyond the earlier ±2 EV exposure or +100
contrast limits set `extended_range: true`; older saves without that flag keep
their original clamps and LUT bytes unchanged. Missing fields are neutral, and
Rust omits neutral extension fields when serializing to preserve legacy bundle
bytes. Project save and auto-recovery retain these fields. Published-source
edits use `grainatlas_ui.bundle_tone[areaId].{curve,display,on_sha256}` and
retain the original source record. Display point fields are excluded from the
base curve, and publication signatures ignore missing versus neutral extension
fields. Print image caches include the complete resolved LUT bytes.

Project tone defaults (`grainatlas_ui.tone_defaults`) record which areas have
their own saved tone and the last display tone set in the project. Areas
without their own tone start from that project default (display curve only;
stretch, CLAHE and per-grain equalization stay per area). **Reset tone**
returns the current area to defaults and marks it as its own tone; **Clear
project default** clears the shared default.

The operator order is Levels black/white, Exposure, Whites then Blacks,
Highlights then Shadows, Contrast, Gamma, Invert. Legacy image-edit byte Levels
are composed after this LUT. Gamma keeps the existing power curve exactly;
a new shadow toe would change old projects. All point operations compose into
one 256-byte LUT used by display, print preview, PDF, paper print, displayed
mosaic/grain exports, TIMS crops and atlas publication. Print PNGs carry an
sRGB greyscale tag and PDF embeds an sRGB greyscale ICC profile so print output
uses the same tone as the editor (paper still prints darker than a backlit
screen). Highlights and Shadows are global, not local.
The spatial percentile stretch, CLAHE and per-grain equalisation still produce
the base image; segmentation and snapping read the same inputs as before.

Exposure decodes with power 2.2, multiplies by `2^ev`, then encodes with power
`1/2.2`. Positive exposure uses an extended Reinhard shoulder above linear 0.5:
`y=.5+.5*z*(1+z/zw^2)/(1+z)`, `z=(linear*gain-.5)/.5`,
`zw=(gain-.5)/.5`. For normalized slider amount `t=amount/100`, Whites adds
`.2*t*x^4`, Blacks adds `.2*t*(1-x)^4`, with clamping after each. Highlights
adds `.8*t*x^2*(1-x)` and Shadows adds `.8*t*x*(1-x)^2`. Contrast uses symmetric
Hermite segments, with end slope `1-c` and midpoint slope `1+c`, `c=amount/128`:
`(1-c)*x+2*c*x^2` below .5, reflected above .5; above +100 (`extended_range`) it
steepens monotonically around the pinned midpoint. These curves are monotone
across the supported ranges; Invert intentionally reverses their direction.

The viewer uploads raw R8 tile textures within the former 96 MiB bitmap budget,
keeps the existing 32 MiB raw cache and two-request queue, and uploads a 256×1 R8
LUT only when it changes. Its SVG coordinate system and LOD rules are unchanged.
A separate Canvas2D surface provides fallback on initialization failure or
context loss; in-flight worker mappings discard stale output and map only the
latest requested LUT next. Live preview and inset mappings use the tile worker.
Spot contrast reads bounded 64×64 framebuffer blocks on WebGL (never overlays).
`__GRAINATLAS_CANVAS2D__` forces fallback in the browser harness. Browser timing,
real WebKit rendering and screenshot inspection remain supervisor checks.
