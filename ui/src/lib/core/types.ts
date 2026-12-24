// Types mirrored from grainatlas-core (serde JSON).

export interface TileMeta {
  index: number;
  file: string;
  w: number;
  h: number;
  pos_um: [number, number];
  stage_nm: [number, number] | null;
  pixel_size_nm: number;
  grid: [number, number] | null;
  meta: Record<string, string>;
}

export interface AreaMeta {
  id: string;
  name: string;
  grid: [number, number] | null;
  pixel_size_nm: number;
  field_um: [number, number] | null;
  pitch_um: [number, number] | null;
  stage_sign: [number, number];
  tiles: TileMeta[];
  meta: Record<string, string>;
}

/** How a package was opened: an instrument package folder, one area folder alone, or loose images with a stated scale. */
export type OpenKind = 'package' | 'area' | 'loose';

export interface PackageInfo {
  reader: string;
  kind: OpenKind;
  name: string;
  areas: AreaMeta[];
  meta: Record<string, string>;
  navigation: { file: string; top_left_nm: [number, number]; bottom_right_nm: [number, number] } | null;
}

export interface ImageEntry { file: string; w: number; h: number }

/** Result of opening a folder or files: a package, or images that need a scale first. */
export type OpenResult = { status: 'opened'; info: PackageInfo } | { status: 'needs_scale'; name: string; images: ImageEntry[] };

export type GridOrder = 'rows' | 'snake' | 'columns';

/** Scale and arrangement for loose images (core `readers::loose::LooseSpec`). */
export interface LooseSpec {
  um_per_px: number;
  field_width_um?: number;
  grid?: { cols: number; rows: number; overlap_pct: number; order: GridOrder; name: string };
  files: string[];
}

export interface LevelInfo { level: number; w: number; h: number; cols: number; rows: number; scale: number }

export interface MosaicJson {
  w: number;
  h: number;
  um_per_px: number;
  origin_um: [number, number];
  tile_size: number;
  format: string;
  levels: LevelInfo[];
  sha256: string;
}

export interface PairResult {
  a: number; b: number; dir: 'h' | 'v';
  prior: [number, number];
  measured: [number, number] | null;
  psr: number; used: boolean; residual: number;
}

export interface TilePlacement {
  failed?: boolean;
  index: number; prior: [number, number]; pos: [number, number];
  x: number; y: number; w: number; h: number; drift: [number, number];
}

export interface Placement {
  tiles: TilePlacement[]; pairs: PairResult[];
  width: number; height: number; rms_residual: number; max_residual: number;
}

export interface TileOverride { index: number; gain: number | null; offset: number | null; no_background?: boolean }

/** Per-grain tone normalisation (core `photometric::grain_norm::GrainNorm`). */
export interface GrainNorm { enabled: boolean; strength: number; reference: string | null; feather_um: number; robust?: boolean; signal_guard?: boolean }

export interface ToneParams {
  low_pct: number; high_pct: number; black: number; white: number; gamma: number;
  exposure?: number; extended_range?: boolean; contrast?: number; highlights?: number; shadows?: number; whites?: number; blacks?: number; invert?: boolean;
  clahe: boolean; clahe_tile: number; clahe_clip: number;
  grain_norm: GrainNorm;
}

export interface AreaParams {
  stitch: { coarse_factor: number; min_psr: number; max_drift_um: number; outlier_px: number; refine_full: boolean; consensus_px: number };
  photometric: {
    grain_guard?: boolean;
    epoxy_level?: boolean;
    model: 'affine' | 'gain' | 'none';
    regularisation: number;
    background: boolean;
    background_params: { model: 'poly2' | 'smooth'; cell: number; smooth_cells: number; threshold: number | null; dilate: number; edge_steps: boolean };
    overrides: TileOverride[];
  };
  blend: { mode: 'multiband' | 'feather'; seam_factor: number; levels: number; grain_ownership?: boolean };
  tone: ToneParams;
  segment: SegmentParams;
}

export interface OutlinePad { margin_um: number; smooth: boolean }

export interface SegmentParams {
  /** null (or absent in older projects) selects the area metadata. */
  signal?: 'cl' | 'bse' | null;
  /** 'both': bright grains plus grains brighter or darker than the local epoxy (CL-dark zircons). */
  polarity: 'bright' | 'dark' | 'both';
  method: 'background' | 'otsu';
  noise_k: number;
  contrast_frac: number;
  threshold: number | null;
  /** Click-grow only: 0..1, larger accepts more of the local contrast range. */
  click_sensitivity?: number;
  smooth_px: number;
  open_px: number;
  close_px: number;
  min_size_um: number;
  split: boolean;
  split_h: number;
  neck_ratio: number;
  grabcut: boolean;
  simplify_px: number;
  row_tolerance: number;
  work_scale: number;
  dark_rel: number;
  background_window_um: number;
  /** Artifact classifier: flag (never delete) bubbles and their halos, seam slivers, tile blocks, specks. */
  flag_bubbles: boolean;
  flag_slivers: boolean;
  flag_blocks: boolean;
  flag_specks: boolean;
  /** Grain size the artifact sizes scale with (µm); 0 = the area's median grain size. */
  reference_size_um: number;
  /** 0 = no limit */
  max_size_um: number;
}

export interface PhotometricResult {
  plain_stitching?: boolean;
  plain_background?: boolean;
  epoxy_hist?: number[];
  auto_gain: number[]; auto_offset: number[]; gain: number[]; offset: number[];
  background_median: number; background_range: number[];
  overlap_rms_before: number; overlap_rms_after: number;
  fallback?: string;
  level_spread_joint: number; level_spread_affine: number;
}

export interface StitchSummary {
  failed_tiles?: number[];
  mosaic: MosaicJson;
  placement: Placement;
  photometric: PhotometricResult;
  timings: [string, number][];
}

export interface Grain {
  id: string;
  /** Database label; absent local labels default to <area_id>/<number>. */
  label?: string;
  split_from?: string;
  merged_from?: string[];
  sample?: string | null;
  number: number;
  /** Polygon in mosaic micrometres (closed implicitly). */
  polygon_um: [number, number][];
  bbox_um: [number, number, number, number];
  centroid_um: [number, number];
  area_um2: number;
  eq_diameter_um: number;
  major_um: number;
  minor_um: number;
  orientation_deg: number;
  mean_intensity: number;
  manual: boolean;
  scale_bar_um: number;
  /** Not a grain, and why (shown dimmed, unnumbered, left off sheets and spots). */
  artifact?: ArtifactReason;
  /** The user kept this detection as a grain although it was flagged. */
  kept?: boolean;
  /** The outline was drawn or painted by hand; Find again keeps it as it is. */
  drawn?: boolean;
  added?: boolean;
}

/** What a drawn outline or brush stroke does: a new grain, or grow or cut the grain. */
export type EditOp = 'new' | 'add' | 'cut';

export type ArtifactReason = 'bubble' | 'halo' | 'sliver' | 'block' | 'speck' | 'manual';

export const ARTIFACT_LABELS: Record<ArtifactReason, string> = {
  bubble: 'epoxy bubble or pit',
  halo: 'bubble halo or rim',
  sliver: 'tile-seam sliver',
  block: 'exposure-step tile block',
  speck: 'speck',
  manual: 'marked by you',
};

export type SpotKind = 'spot' | 'line' | 'raster';

export interface Spot {
  id: string;
  area_id: string;
  name: string;
  sample: string;
  grain_id: string | null;
  grain_number: number | null;
  /** Transient export display text, resolved by grain_id. Never a sync field. */
  grain_label?: string;
  /** Local review/audit only; never sent as database identity or measurement data. */
  grain_link_review?: { action: 'review' | 'assign' | 'keep' | 'detach'; grain_id: string | null; from?: string | null; reason: string };
  n: number;
  x_um: number;
  y_um: number;
  /** End point for lines, opposite corner offset for rasters. */
  x2_um: number | null;
  y2_um: number | null;
  diameter_um: number;
  kind: SpotKind;
  /** UPbDB acquisition this spot was measured as (UI-held; set by hand or by a later import). */
  acquisition_id?: string | null;
  comment: string;
  created: string;
  created_by: string;
}

export interface Label { id: string; area_id: string; x_um: number; y_um: number; text: string }

export interface Settings {
  naming_pattern: string;
  area_patterns?: Record<string, string>;
  spot_presets_um: number[];
  default_diameter_um: number;
  spot_cursor_colour: string;
  user: string;
  /** Unused by the UI (the theme is the viewer's preference, not the project's). */
  theme?: string;
  snap: boolean;
  n_per_sample: boolean;
  outline_margin_um: number;
  outline_smooth: boolean;
}

export interface Project {
  sample_metadata?: Record<string, import('../sample-details').SampleDetails>;
  schema_version: number;
  uuid: string;
  name: string;
  created: string;
  package: { path: string; reader: string; name: string; kind: OpenKind; loose?: LooseSpec; files?: string[]; meta: Record<string, string> };
  upbdb: { mount_id: string | null; published?: Published[] };
  /** Laser stage registration per area (phase 11). */
  laser?: { areas: Record<string, AreaRegistration> };
  areas: AreaRecord[];
  settings: Settings;
  /** May contain edits from a newer version or hand-edited JSON; preserve until edited. */
  print_sheets?: unknown;
  print_items?: PrintItems | unknown;
  print_settings?: unknown;
  image_edits?: ImageEdits;
  [k: string]: unknown;
}

export interface AreaRecord {
  uuid: string;
  id: string;
  name: string;
  sample: string;
  pixel_size_nm: number;
  stage_sign: [number, number];
  failed_tiles?: number[];
  tiles: { file: string; sha256: string; pos_um: [number, number]; stage_nm: [number, number] | null; pixel_size_nm: number; w: number; h: number }[];
  params: AreaParams;
  placement: Placement | null;
  photometric: PhotometricResult | null;
  mosaic: MosaicJson | null;
  area_meta: Record<string, string>;
}

export interface Paper { name: string; w_mm: number; h_mm: number }

export interface LayoutParams {
  paper: string;
  custom_w_mm: number;
  custom_h_mm: number;
  landscape: boolean;
  margin_mm: number;
  /** micrometres of sample per millimetre of paper; 0 = fit */
  um_per_mm: number;
  items: 'grains' | 'areas';
  area_ids: string[];
  grain_margin_um: number;
  show_spots: boolean;
  show_labels: boolean;
  show_outlines: boolean;
  cut_marks: boolean;
  title: string;
  dpi: number;
  by_number: boolean;
}

export interface LayoutResult { job_id?: number; pages: string[]; um_per_mm: number; items: number; paper_mm: [number, number] }

/** Export-only enhancement: NLM denoise, unsharp mask, background strip. */
export interface EnhanceParams {
  denoise: boolean;
  denoise_h: number;
  sharpen: boolean;
  sharpen_radius: number;
  sharpen_amount: number;
  strip: boolean;
  /** 0 black … 255 white */
  strip_grey: number;
  strip_margin_um: number;
}

/** Print sheets: every owned grain of the mount at a fixed scale. */
export interface SheetParams {
  template?: TemplateId;
  item_scale_um_per_mm?: number;
  item_details_empty?: boolean;
  print_items?: PrintItems | unknown;
  planner_version?: number;
  orientation?: 'auto' | 'portrait' | 'landscape' | '';
  header?: 'compact' | 'full' | 'none';
  writing_gap_mm?: number;
  largest_grain_mm?: number;
  repeat_context?: boolean;
  grain_labels?: boolean;
  spots?: 'placed' | 'none';
  spot_names?: 'full' | 'short';
  paper: string;
  landscape: boolean;
  packing: 'lines' | 'packed';
  /** Sample order: top of the mount first (default) or by sample name. Each sample starts a new sheet. */
  organize?: 'mount' | 'sample';
  margin_mm: number;
  /** µm of sample per mm of paper, or 'auto': from the mount's grain sizes (median grain at
   *  least `target_grain_mm`, on a round scale, within the small-grain, zoning and spot-key limits). */
  um_per_mm: number | 'auto';
  target_grain_mm?: number;
  pad_um: number;
  gap_break_um: number;
  context_um: number;
  min_group: number;
  /** Omit smaller post-merge clusters, preserving the area's largest; 0 disables. */
  min_cluster_grains: number;
  overlap_um: number;
  /** 0 follows min_cluster_grains. */
  min_cut_grains?: number;
  max_repeated_fraction?: number;
  min_grain_um: number;
  max_grain_um: number;
  spot_sizes_um: number[];
  enhance: EnhanceParams;
  title: string;
  lab: string;
  project: string;
  registration_file: string;
  printed: string;
}

export interface BandRecord {
  image_rect_mm?: SheetRect;
  frame_rect_mm?: SheetRect;
  masked_um?: SheetRect[];
  transform?: { um_per_mm:number; rotation_deg:number; crop_um:SheetRect; mount_to_paper:[number,number,number,number,number,number]; paper_to_mount:[number,number,number,number,number,number] };
  sheet: number;
  sample: string;
  area: string;
  row: number;
  grains: { id: string; number: number; label?: string }[];
  context: { id: string; number: number; label?: string }[];
  repeated_um: [number, number, number, number][];
  cut_sources: string[];
  sheet_rect_mm: [number, number, number, number];
  mosaic_rect_um: [number, number, number, number];
  paper_to_mount?: [number, number, number, number, number, number];
  image_crop?: AreaImageEdits['crop'];
  background: string;
}

/** The `print_sheet` frame: paper sheet ↔ mosaic (not the laser stage registration). */
export interface PrintRegistration {
  resolution?: { sheet: number; effective_dpi: number; low_resolution: boolean }[];
  sample_metadata?: Project['sample_metadata'];
  unplaced?: UnplacedGrain[];
  spot_labels?: SpotLabelReport[];
  source?: string;
  frame: 'print_sheet';
  layout?: 'whole_area' | 'lines' | 'packed' | 'edited' | '';
  grid_step_um?: number | null;
  grid_origin_um?: [number, number] | null;
  note: string;
  package: string;
  project: string;
  paper: string;
  paper_mm: [number, number];
  um_per_mm: number;
  /** 'auto' or 'fixed'; with auto, how the scale was chosen. */
  scale?: 'auto' | 'fixed';
  sample_scales?: Record<string, { um_per_mm: number; median_um: number; p10_um: number; limit: string }>;
  auto_scale?: { um_per_mm: number; median_um: number; p10_um: number; limit: string };
  /** Spot sizes left off the key: too small to draw or tell apart at this scale. */
  spot_sizes_left_off_um?: number[];
  sheet_origin: string;
  mapping: string;
  registration_file: string;
  /** Envelope of the bodies; sheet_bodies is authoritative for each sheet. */
  body_rect_mm: [number, number, number, number];
  sheet_bodies: { sheet: number; header_mm: number; body_rect_mm: [number, number, number, number] }[];
  strays: { area: string; id: string; number: number; label?: string; eq_diameter_um: number; centroid_um: [number, number]; bbox_um: [number, number, number, number] }[];
  strip_blocks?: { sheet: number; rect_mm: SheetRect }[];
  left_off?: LeftOff[];
  edits?: EditSummary;
  bands: BandRecord[];
}

export interface SheetStats {
  resolution?: PrintRegistration['resolution'];
  placed_spots_left_off?: number;
  grain_labels_skipped?: number;
  spot_labels?: SpotLabelReport[]; sheets: number; bands: number; grains: number; duplicates: number; filtered: number; artifacts: number; stripped: number; strip_refused: number; grains_cut: number; grains_twice: number; grains_unmarked: number; isolated: number; cuts: number; forced_cuts: number; worst_repeated_fraction: number; clusters: number; strays: number; bands_outside_body: number; bands_overlapping?: number; fill: { band_area: number; line_width: number; repeated: number; empty_epoxy: number }; header_mm: [number, number]; height_budget: { sheet: number; header_mm2: number; footer_margins_mm2: number; labels_notes_mm2: number; band_mm2: number; empty_epoxy_mm2: number; blank_below_mm: number; blank_right_mm2: number; other_line_mm2: number; blank_mm2?: number }[] }

/** One detection and the area that owns the grain. */
export interface GrainOwner {
  area_id: string;
  grain_id: string;
  owner_area: string;
  /** The owner's detection of the same grain, when this one is a duplicate. */
  duplicate_of?: string;
  cut: boolean;
  interior_um: number;
  outside_drawn?: boolean;
  stage_nm?: [number, number];
}

export interface Ownership { grains: GrainOwner[]; samples: { sample: string; areas: string[] }[] }

export interface SpotLabelOptions { size_mm: number | 'auto'; pins: Record<string, [number, number]> }
export interface SpotLabelReport {
  sheet: number;
  size_mm: number;
  counts: { anchors: number; occurrences: number; next_to_spot: number; with_ticks: number; with_leaders: number; pinned: number; pinned_overlapping?: number; context_omitted: number; ambiguous?: number; still_overlapping: number };
  labels: { spot_id: string; occurrence: string; name: string; anchor_mm: [number, number]; box_mm: SheetRect; leader: [number, number][]; leader_path: string; connector_tick?: boolean; last_resort?: boolean; pinned: boolean; repeated: boolean }[];
}

export interface WholeParams {
  print_spots?: Spot[]; print_labels?: SpotLabelOptions; print_grains?: Grain[];
  paper: string;
  orientation: 'auto' | 'landscape' | 'portrait';
  margin_mm: number;
  um_per_mm: 'auto' | number;
  dpi: number;
  grid: boolean;
  title: string;
  lab: string;
  registration_file: string;
  area_id: string;
  name: string;
  project: string;
  printed: string;
}
export interface WholeResult {
  job_id?: number;
  pages: string[];
  registration: PrintRegistration;
  stats: {
    spot_labels?: SpotLabelReport[];
    sheets: number; orientation: string; um_per_mm: number; minimum_um_per_mm: number;
    image_rect_mm: number[]; gutter_rect_mm: number[]; embedded_px: number[]; embedded_dpi: number[];
    source_pixel_um: number; smallest_detail_300_um: number; smallest_detail_600_um: number;
    stage_corners_mm: ([number, number] | null)[];
  };
}

export type SheetRect = [number, number, number, number];
export interface StripKey { area: string; grains_hash: string; split: number }
export type StripEdit =
  | { op: 'move'; strip: StripKey; sheet: number; origin_mm?: [number, number] | null }
  | { op: 'add_sheet'; at: number }
  | { op: 'remove_sheet'; sheet: number; move_content?: boolean }
  | { op: 'move_sheet'; from: number; to: number }
  | { op: 'crop'; band: StripKey; mosaic_rect_um: SheetRect }
  | { op: 'split'; band: StripKey; axis: 'x' | 'y'; at_um: number }
  | { op: 'join'; band_a: StripKey; band_b: StripKey }
  | { op: 'separate' | 'hide' | 'show'; strip: StripKey }
  | { op: 'label'; strip: StripKey; text: string }
  | { op: 'repack' | 'arrange' }
  | { op: 'transform'; pieces: PiecePlacement[] }
  | { op: 'transform_page'; pieces: PiecePlacement[] }
  | { op: 'auto_arrange'; strips: StripKey[] }
  | { op: 'auto_arrange_page'; strips: StripKey[] }
  | { op: 'move_grains'; area: string; grains: string[]; to: { strip: StripKey } | { sheet: number; origin_mm?: [number, number] | null } }
  | { op: 'place'; strip: StripKey; sheet: number; row: number; index: number }
  | { op: 'order_samples'; samples: string[] }
  | { op: 'scale_section'; strips: StripKey[]; um_per_mm: number | null }
  | { op: 'unplace_grains'; area: string; grains: string[] }
  | { op: 'scale_sample'; sample: string; um_per_mm: number | null }
  | { op: 'lock'; target: { sheet: number } | { strips: StripKey[] }; locked: boolean }
  | { op: 'rerun' };
export interface PiecePlacement { strip: StripKey; sheet: number; origin_mm: [number, number]; scale: number; rotation_deg: number }
/** Persist plan.edit_base as base_plan to retain paper geometry after outline changes. */
export interface PrintEdits { version?: 1 | 2 | 3; params: SheetParams; um_per_mm: number; edits: StripEdit[]; anchors?: { key: StripKey; grains: string[] }[]; base_plan?: SheetPlan | null }
export interface DroppedEdit { index: number; reason: string }
export interface SheetProblem { kind: 'overlap' | 'outside_body' | 'grain_cut' | 'printed_twice'; strips: StripKey[]; message: string }
export type LeftOff = PrintRegistration['strays'][number] & { reason: 'cropped' | 'hidden' };
export interface EditSummary { moves: number; crops: number; splits: number; joins: number; separations: number; label_changes: number; hidden_strips: number; sheets_added: number; sheets_removed: number; sheets_reordered: number; repacks: number; grain_moves?: number; placements?: number; locks?: number }
export interface SheetBand { key: StripKey; item_id?: string; offset_mm: number; grains: string[]; mosaic_rect_um: SheetRect; core_um: SheetRect; cuts: [number, number][]; cut_sources: string[]; gap_after_um: number | null; repeated_um?: SheetRect[] }
export interface SheetStrip { image_top_mm?: number; section_um_per_mm?: number | null; section_references?: boolean; locked?: boolean; transform?: { scale: number; rotation_deg: number }; key: StripKey; sheet: number; origin_mm: [number, number]; size_mm: [number, number]; sample: string; area: string; row: number; cont: boolean; labelled: boolean; label: string; bands: SheetBand[]; hidden?: boolean; neighbours?: StripKey[]; shares_gap_with?: StripKey | null }
export interface UnplacedGrain { area: string; grain: string; reason: 'new' | 'removed' }
export interface SheetPlan {
  sheet_keys?: SheetKey[];
  next_sheet_id?: number;
  item_context?: ItemContext;
  unplaced?: UnplacedGrain[]; edited_sheets?: number[]; edit_base?: SheetPlan;
  locked_sheets?: number[];
  params: SheetParams; print_spots?: Spot[]; print_labels?: SpotLabelOptions; meta: Record<string, unknown>; paper_mm: [number, number]; um_per_mm: number;
  auto_scale: PrintRegistration['auto_scale'] | null; sample_scales?: Record<string, NonNullable<PrintRegistration['auto_scale']>>; sheet_bodies: PrintRegistration['sheet_bodies']; strips: SheetStrip[];
  lines: { sheet: number; origin_mm: [number, number]; band_height_mm: number; right_mm: number; strips: number[] }[] | null;
  targets: Record<string, string[]>; strays: PrintRegistration['strays']; cut_stats: SheetStats; edit_summary?: EditSummary; left_off?: LeftOff[];
}
export interface SheetAudit { unplaced?: number; cut: number; twice: number; unmarked: number; outside_body: number; bands_overlapping: number }
export interface SheetResult { items?: ItemPage[]; templates?: TemplateInfo[]; fonts?: FontInfo[]; job_id?: number; audit: SheetAudit; left_off_summary: { cropped: number; hidden: number }; pages: string[]; registration: PrintRegistration; stats: SheetStats; ownership: Ownership; plan: SheetPlan; problems?: SheetProblem[]; dropped?: DroppedEdit[]; left_off?: LeftOff[] }

export interface Progress { stage: string; fraction: number }

/** One publish of the atlas bundle to UPbDB (recorded in project.json). */
export interface Published {
  server: string;
  mount_id: string | null;
  version: number | null;
  /** sha256 of atlas.json (which lists the hash of every other file). */
  atlas_sha256: string;
  zip_sha256: string;
  at: string;
}

/** How the core writes an atlas bundle. */
export interface BundleOptions {
  /** 100 = lossless WebP tiles, 90 to 99 = near-lossless. */
  quality: number;
  exported: string;
  nas_path: string | null;
}

/** A fiducial: a spot in mosaic µm and the laser stage reading there. */
export interface Fiducial {
  spot_id: string | null;
  name: string;
  x_um: number;
  y_um: number;
  x_stage: number | null;
  y_stage: number | null;
}

/** Affine mosaic µm → laser stage ([a, b, c, d, e, f]: x' = a x + c y + e, y' = b x + d y + f). */
export interface LaserFit {
  matrix: [number, number, number, number, number, number];
  residuals_um: number[];
  rms_um: number;
  max_um: number;
  n: number;
  exact: boolean;
  warn: boolean;
  scale: [number, number];
  rotation_deg: number;
  mirrored: boolean;
}

export interface AreaRegistration {
  units: 'mm' | 'um';
  adapter: string;
  fiducials: Fiducial[];
  fit: LaserFit | null;
}

export interface LaserAdapterInfo { id: string; label: string; extension: string }

export interface Finding {
  code: string;
  severity: 'warning';
  area_id?: string;
  spot_ids: string[];
  grain_id?: string;
  message: string;
  label?: string;
}

/** Resident core image buffers; pyramid excludes the shared base level. */
export interface AreaMemory { base: number; source: number; pyramid: number; linear: number; coverage: number; work: number; small: number; total: number }
export interface MemoryReport { areas: Record<string, AreaMemory>; total: number; budget: number; print_replay?: number; print_replay_budget?: number; wasmBytes?: number }

export interface AreaImageEdits {
  crop?: { kind: 'rect' | 'polygon'; points_um: [number, number][] };
  rotate_deg: number;
  flip_h: boolean;
  flip_v: boolean;
  levels?: { black: number; white: number };
  masks: { points_um: [number, number][]; radius_um: number }[];
}
export interface ImageEdits { version: 1; areas: Record<string, AreaImageEdits> }

export type TemplateId = 'strip'|'header'|'side'|'corner'|'bottom';
export type SheetKey = string; // edited page id; otherwise `${firstAreaUuid}:${part}`
export type FontId = 'plex-sans'|'plex-condensed'|'plex-serif'|'plex-mono'|'dejavu';
export type FieldName = 'title'|'sheet'|'sheets'|'sample'|'grains'|'area'|'scale'|'magnification'|'median'|'imaged'|'printed'|'details'|'instrument'|'detector'|'beam'|'scan'|'tiles'|'tone'|'package'|'total'|'registration'|'source';
export type Run = {text:string} | {field:FieldName};
export interface TextStyle { font:FontId; size_mm:number; bold:boolean; italic:boolean; underline:boolean; color:string; align:'left'|'center'|'right'; line_height:number }
export type ItemKind = 'text'|'spotkey'|'map'|'line'|'rect'|'marks'|'scalebar'|'spotdot'|'grainlabel'|'group';
export interface PageItem { id:string; kind:ItemKind; sheet:number; x:number; y:number; w:number; h:number; rotation?:number; runs?:Run[]; resolved?:string; lines?:{text:string;x:number;baseline:number}[]; style?:TextStyle; group?:string; z:number; hidden?:boolean; edited:boolean; sheet_dependent:boolean; true_scale:boolean; overlaps?:string[]; stroke?:string; fill?:string; bar_um?:number }
export interface Geometry {x?:number;y?:number;w?:number;h?:number;rotation?:number}
/** Geometry belongs ONLY in positions[template]. Direct geometry is accepted for migration
 * and applies to PrintItems.template only. Other properties follow ids across templates. */
export interface ItemOverride extends Geometry { runs?:Run[]; style?:Partial<TextStyle>; z?:number; hidden?:boolean; stroke?:string; fill?:string; bar_um?:number; group?:string; positions?:Partial<Record<TemplateId,Geometry>> }
export interface AddedItem extends ItemOverride { id:string; kind:'text'|'line'|'rect'|'group'; scope:'all'|SheetKey }
export interface PrintItems {version:1;template:TemplateId;all:Record<string,ItemOverride>;sheets:Record<SheetKey,Record<string,ItemOverride>>;added:AddedItem[];zone?:{positions:Partial<Record<TemplateId,{rect_mm:[number,number,number,number]}>>};fit_grains_around_items?:boolean}
export interface TemplateInfo {id:TemplateId;name:string}
export interface FontInfo {id:FontId;family:string;bold:boolean;italic:boolean;mime:string;file:string}
export interface FontData extends FontInfo {bytes_base64:string}
export interface ItemPage {sheet:number;key:SheetKey;items:PageItem[];svg:string;warnings:string[]}

export interface ItemArea {id:string;uuid:string;name:string;sample:string;size_um:[number,number];mount_to_display:[number,number,number,number,number,number]}
export interface ItemGrain {id:string;number:number;label:string|null;bbox_um:SheetRect}
export type SpotMarkerShape = {Circle:[[number,number],number]} | {Line:[[number,number],[number,number],number]} | {Polygon:[number,number][]};
export interface ItemSpotPage {sheet:number;markers:{id:string;occurrence:string;shape:SpotMarkerShape}[];report:SpotLabelReport}
export interface ItemContext {areas:ItemArea[];grains:Record<string,ItemGrain[]>;spot_pages?:ItemSpotPage[];spots_left_off?:string[]}
