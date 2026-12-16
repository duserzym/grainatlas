# Laser spot lists and adapters

grainatlas registers each area's mosaic to the laser stage from fiducials and
writes the area's spots in the laser's own frame and units (roadmap phase 11).

## Registration

1. Place spots as usual on the Canvas. Pick three or more of them spread over
   the area as fiducials (corners of the area work best; not on one line).
2. On the laser, drive to each fiducial and read the stage position the laser
   software shows.
3. Canvas → Laser tab: choose the stage units (mm or µm), add one row per
   fiducial, pick its spot and type the two stage values.

The core fits an affine map from mosaic micrometres to the stage by least
squares (`crates/grainatlas-core/src/laser/mod.rs`, `laser::fit`). With three
fiducials the map passes through them exactly, so a fourth is the only check
on the readings; the residual of each fiducial is shown in micrometres, and
any residual above 5 µm is flagged. The fit also reports the scale, the
rotation and whether an axis is flipped, for a sanity check against the laser.

The registration is stored per area in `project.json` under
`laser.areas.<area id>` (`units`, `adapter`, `fiducials`, `fit`).

## Chromium (Teledyne Photon Machines)

Canvas → Laser tab → **Chromium laser** registers the whole mount at once and
saves the spots as a `.lase` session file that Chromium opens directly
(`ui/src/lib/chromium.ts`, `ui/src/components/ChromiumPanel.svelte`).

1. **Suggest references** picks four grain tips, one near each corner of
   the mount, ordered top left, bottom right, top right, bottom left (R1 to
   R4) and marks them on the canvas while the Laser tab is open; R1 to R4 in
   the table centre the canvas on each. A tip qualifies when the grain is at
   least 40 µm across and not flagged or unreviewed, the outline turns by at
   least 80° there (angle at most 100°, measured over 15 % of the grain's
   size), and no other grain is within 60 µm; sharper and clearer tips win
   among those near the corner. A tip is easier to hit on the laser camera
   than a centre, and four corners give the widest baseline with two spare
   readings. To pick by hand instead, select a grain on the canvas (select
   tool) and press **Add selected grain**; its centre is the reference. Add a second far away (top
   left and bottom right of the mount work well) and, recommended, a third.
   A spot can be a reference too (**Add selected spot**). References may lie in
   different areas: every area maps to the SEM stage, so the fit is from SEM
   stage µm to laser stage µm.
2. In Chromium, put a spot on each reference (the tip, or the grain's centre) in the same order and save
   the session as a `.lase` file. **Load Chromium .lase…** reads the stage
   positions (µm) and focus of its spots; the references take them in order,
   and each row's menu can change the match.
3. The fit is a similarity (rotation, offset, scale). With two references it
   is exact and the scale, which must be close to 1.0000, is the check; a
   scale off by more than 0.2 % is flagged. After two, a reference without a
   reading shows the predicted stage position to drive to. With three or more
   each reference shows how far it misses; above 10 µm is flagged.
4. **Mirror x** is a setting, kept on this computer: whether the laser stage
   is mirrored relative to the SEM stage is fixed for the instrument pair.
   With three references, the panel suggests switching when the other setting
   fits much better. Set it once with three references; later two suffice.
5. **Save .lase for Chromium** writes a copy of the loaded file with only
   `[Scans]` replaced: one spot per grainatlas spot (all on the mount, this
   area, or the selected spots), named as in grainatlas, x and y in µm with 2
   decimals, and focus z from the references (their value when all equal, a
   plane through three or more, else their mean). Preablation, ablation and
   data fields are copied from the file's first spot; with **Spot size from
   grainatlas** only `Laser.SpotSize=<d>µm` changes per spot. Gas, events and
   laser settings stay byte for byte. Lines and rasters are left out and
   counted. The file is Windows-1252 with CRLF line ends, as Chromium writes.

The references, their matches and the loaded file are kept per project in
this computer's browser storage, not in the project: registration belongs to
the session on the laser computer.

## Generic CSV

Always available; one row per spot, line or raster of the area:

```text
name,x_stage,y_stage,x_um,y_um,diameter_um,kind,grain,sample,x2_stage,y2_stage
HJ-GC1-1-1,13.0000,40.0000,500.00,250.00,25,spot,1,HJ-GC1,,
HJ-GC1-2-2,13.2000,39.9500,700.00,300.00,15,line,,HJ-GC1,13.2600,39.9500
```

Stage values are in the laser's units (4 decimals in mm, 2 in µm); `x_um`,
`y_um` are mosaic micrometres (origin top-left, y down); `x2_stage`,
`y2_stage` are the end of a line or the opposite corner of a raster (empty for
spots). The spot name is the label the operator types into Qtegra.

## Adding the lab's laser software

When the lab names its laser control software, send an example spot or
position list exported from that software (a few points are enough), with
the software name and version. The adapter is then:

1. a unit struct implementing `LaserAdapter` in
   `crates/grainatlas-core/src/laser/` (`id`, `label`, `extension`, `write`),
   written to reproduce the example file exactly: column order, header lines,
   decimal separator, line endings, units and axis directions;
2. one line in `laser::adapters()`;
3. a test that writes known rows and compares them with the example file
   (kept under `tests/fixtures/laser/`, text only).

The UI lists every adapter in the Laser tab's "Laser software" menu, and the
choice is stored with the area's registration.
