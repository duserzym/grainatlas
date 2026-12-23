import {isCancellation} from './cancellation';
import { untrack } from 'svelte';
import { toneWork } from './tone-work';
import { readProjectTone, projectToneUI, displayTone, hasDisplayTone, toneApplication, toneOutliers, type ToneScope, type ProjectToneState } from './project-tone';
import {printAhead,cancelWarmOpening} from './print-ahead';
import { neutralTone } from './bundle-tone';
import { nextSpotDiameter } from './spot-size';
import { stitchSettingsChanged, type StitchSource } from './stitch-state';
import { readLabelOptions, labelUI } from './print-labels';
import { printCache } from './print-cache';
import { DEFAULT_LAYOUT, loadLayout, saveLayout, resetLayoutStorage, type LayoutPrefs } from './layout-prefs';
export { DEFAULT_LAYOUT, type LayoutPrefs } from './layout-prefs';
import { saveBundleTones, type BundleSources } from './bundle-tone';
import { canWrite, presentation } from './presentation';
// Application state (Svelte 5 runes). The core holds pixels; the UI holds the
// project record, grains, spots and labels, and an undo history of edits.
//
// A window holds several projects as tabs. Each tab is an `AppState` with its own core (a
// native session in the desktop app, a wasm worker on the web); what belongs to the viewer
// rather than a project (theme, panel layout, UPbDB link) is shared by all tabs. `app` is
// the active tab: components read it as before and follow a tab switch. Code that awaits takes
// its tab once (`current()`) so a result lands in the tab that started the work.

import { SyncSession } from './sync-session.svelte';
import { TimsSession } from './tims-store.svelte';
import { grainMapWithoutBlankArtifacts } from './sync';
import type { ReviewGroups, ShellCommand } from './shellcmd';
import { newCore, type Core, type PackageFile, type RawImage } from './core/core';
import type { DeepLink } from './deeplink';
import { DATE_CHOICES, type DateKind } from './results';
import { persistProject, type StoredCopy } from './stored-copy';
import { appStorage } from './app-storage';
import { deferredWrites, flushWrites } from './deferred-writes';
import { loadLink, resolveServer, saveLink, type LinkSettings } from './upbdb';
import type { AreaParams, AreaRecord, Grain, ImageEntry, Label, LooseSpec, Ownership, PackageInfo, Progress, Project, Settings, Spot, StitchSummary, ToneParams } from './core/types';

export type Screen = 'open' | 'area' | 'canvas' | 'layout' | 'settings';
export type Tool = 'select' | 'spot' | 'line' | 'raster' | 'measure' | 'label' | 'delete' | 'grain-add' | 'grain-split' | 'grain-edit' | 'grain-outline' | 'grain-brush' | 'pair' | 'pluck';

/** A reference image (printout photo, post-laser frame) registered to an area's mosaic. */
export interface Overlay {
  name: string;
  /** Object URL of the image (not saved; the file is chosen again by name). */
  url: string | null;
  w: number;
  h: number;
  /** [image px, mosaic um] pairs. */
  pairs: [[number, number], [number, number]][];
  /** Image px → mosaic um affine (a b c d e f). */
  matrix: [number, number, number, number, number, number];
  rms_um: number;
  residuals_um?: number[];
  opacity: number;
  visible: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
  naming_pattern: '{sample}_{n}',
  area_patterns: {},
  spot_presets_um: [15, 20, 25, 30, 35, 50],
  default_diameter_um: 25,
  spot_cursor_colour: 'auto',
  user: '',
  snap: true,
  n_per_sample: false,
  outline_margin_um: 4,
  outline_smooth: false,
};

function loadSettings(): Settings {
  try {
    const s = localStorage.getItem('grainatlas.settings');
    if (s) {
      // The theme lives under its own key now (older builds saved 'dark' here by default).
      const { theme: _old, area_patterns: _patterns, ...rest } = JSON.parse(s);
      return { ...DEFAULT_SETTINGS, ...rest };
    }
  } catch {
    /* storage may be unavailable */
  }
  return { ...DEFAULT_SETTINGS };
}

export type ThemePref = 'light' | 'dark' | 'system';
const THEME_KEY = 'grainatlas.theme';

/**
 * The viewer's own theme choice: stored only when picked with the switch, so
 * nothing stored means the default: light, or the system theme when hosted by
 * UPb Lab (its module webviews cannot see the shell's choice yet). A
 * `?theme=light|dark` in the address wins for this page load.
 */
function loadTheme(): { pref: ThemePref; chosen: boolean } {
  try {
    // The address counts as a choice (UPb Lab passes its theme this way), but is not stored.
    const q = new URLSearchParams(location.search).get('theme');
    if (q === 'light' || q === 'dark' || q === 'system') return { pref: q, chosen: true };
    const s = localStorage.getItem(THEME_KEY);
    if (s === 'light' || s === 'dark' || s === 'system') return { pref: s, chosen: true };
  } catch {
    /* storage may be unavailable */
  }
  return { pref: 'light', chosen: false };
}

function systemDark() {
  try {
    return matchMedia('(prefers-color-scheme: dark)').matches;
  } catch {
    return false;
  }
}

const DATE_CHOICE_KEY = 'grainatlas.dateChoice';
function loadDateChoice(): DateKind {
  try {
    const v = localStorage.getItem(DATE_CHOICE_KEY);
    if (DATE_CHOICES.includes(v as DateKind)) return v as DateKind;
  } catch { /* storage may be unavailable */ }
  return '206Pb/238U';
}

/** What belongs to the viewer, not to a project: the same in every tab. */
class Shared {
  /** Hosted project folders waiting for their SEM packages (memory only). */
  pendingProjects = $state.raw<{ file: File; project: Project; name: string; files: number }[]>([]);
  /** Remembered panel geometry (Settings → Reset layout puts it back). */
  layout = $state<LayoutPrefs>(loadLayout());
  dateChoice = $state<DateKind>(loadDateChoice());
  /** UPbDB server, token and bundle settings of this computer (Settings screen). */
  link = $state<LinkSettings>(loadLink());
  /** `?server=` of this page load (deep links from UPbDB); wins over Settings. */
  serverOverride = $state<string | null>(null);
  theme0 = loadTheme();
  themePref = $state<ThemePref>(this.theme0.pref);
  /** False until the viewer picks a theme (or the address names one). */
  themeChosen = $state(this.theme0.chosen);
  systemDark = $state(systemDark());
  /** `data-theme` the UPb Lab shell put on this page's <html>, when hosted. */
  hostTheme = $state<'light' | 'dark' | null>(null);
  /** True when hosted: with nothing chosen here, follow the system like the shell's "system". */
  hosted = $state(false);
}
export const shared = new Shared();

/** Live re-rendering bookkeeping of one area (actions.ts). */
export interface LiveState { error?: string; seq: number; settled: number; timer: number; previewing: boolean; again: boolean; settling: Promise<void> | null; savedPlacement?: boolean }

interface Snapshot {
  spots: Spot[];
  labels: Label[];
  grains: Record<string, Grain[]>;
  tone: Record<string, ToneParams>;
  toneState: ProjectToneState;
  processing?:Record<string,Pick<AreaParams,'photometric'|'blend'>>;
  print_sheets?: unknown;
  print_items?: unknown;
  image_edits?: Project['image_edits'];
}

/** Display-only scope from the host. Editing and exports keep the original spots. */
export const reviewSpots = $state<{ projects: Record<string, string[]>; colors: Record<string, Record<string, string>>; groups: ReviewGroups }>({ projects: {}, colors: {}, groups: {} });

class AppState {
  readonly sync: SyncSession;
  readonly tims: TimsSession;
  viewMode = $state(false);
  sessionToken: string | null = null;
  sessionServer: string | null = null;
  draftHere = $state<number | 'unknown' | null>(null);
  discardUndo = $state.raw<import('./sync').Elements | null>(null);
  leaveEditPrompt = $state<{ answer: (decision: 'sync' | 'keep-draft' | 'stay') => void } | null>(null);
  private _screen = $state<Screen>('open');
  get screen(): Screen { return this._screen; }
  set screen(value: Screen) {
    if (value === this._screen) return;
    untrack(() => { toneWork.end(); flushWrites(); });
    this._screen = value;
  }
  grainExportPrompt = $state(false);
  mosaicExportPrompt = $state(false);
  pkg = $state<PackageInfo | null>(null);
  /** Loose images waiting for a scale (the scale dialog is open while set). */
  pendingLoose = $state<{ name: string; images: ImageEntry[]; spec: LooseSpec | null } | null>(null);
  private _project = $state<Project | null>(null);
  get project(): Project | null { return this._project; }
  set project(value: Project | null) {
    // Large row collections and print recipes are immutable. Keep their raw
    // children while the small project/UI metadata remains reactive.
    if (!value) { this._project = null; return; }
    const ui:Record<string,unknown>|undefined=value.grainatlas_ui ? {...value.grainatlas_ui as Record<string,unknown>} : undefined;
    // Only immutable row collections bypass proxying. Mutable legacy UI metadata
    // (tone, bundle bindings) retains its ordinary reactive shell.
    if(ui)for(const key of ['grains','spots','labels'])if(Object.hasOwn(ui,key))Object.defineProperty(ui,key,{value:ui[key],writable:false,configurable:true,enumerable:true});
    this._project = { ...value,
      ...(ui ? {grainatlas_ui:ui} : {}),
      ...(value.print_sheets && typeof value.print_sheets === 'object' ? {print_sheets:Object.freeze(Array.isArray(value.print_sheets)?value.print_sheets.slice():{...value.print_sheets})} : {}),
    };
  }
  /** What this tab opened (file handles or paths): set before the first await, so the tab is
   * taken while it opens; a project file for the same pixels can reopen them in another tab. */
  packageSource = $state.raw<{ name: string; files: PackageFile[] } | { paths: string[] } | null>(null);
  /** Files UPb Lab handed over while a project was open: the replace dialog asks first. */
  offer = $state.raw<{ name: string; files: PackageFile[]; projectFile?: File } | null>(null);
  /** Protect unsaved changes until the viewer answers the restore dialog. */
  storedCopy = $state.raw<StoredCopy | null>(null);
  /** Reactive: watchers that stop while a project loads must start again when it is open. */
  loadingProject = $state(false);
  cancelTask: (() => void) | null = null;
  private _areaId = $state<string | null>(null);
  get areaId(): string | null { return this._areaId; }
  set areaId(value: string | null) {
    if (value === this._areaId) return;
    untrack(() => { toneWork.end(); flushWrites(); });
    this._areaId = value;
    this.diameter = nextSpotDiameter(this.spots, value, this.settings.default_diameter_um);
  }
  stitched = $state<Record<string, StitchSummary>>({});
  stitchSources = $state<Record<string, StitchSource>>({});
  /** Bumps when pyramid pixels change (re-stitch, re-tone): the canvas drops its tile cache. */
  pixelsVersion = $state(0);
  /**
   * Live preview per area while a photometric control moves: the whole mosaic at pyramid
   * `level`, made for parameters newer than the pyramid when `over === pixelsVersion` (drawn
   * instead of the tiles), else a backdrop under the fresh tiles while they load.
   */
  preview = $state<Record<string, { level: number; img: RawImage; over: number } | null>>({});
  /** After Auto: the other parameter set for Before / After, and which one is shown. */
  compare = $state<Record<string, { other: AreaParams; showing: 'before' | 'after' } | null>>({});
  /** Areas with a live re-render pending or running (a change not yet in the full-resolution pyramid). */
  liveBusy = $state<Record<string, boolean>>({});
  /** Full-resolution recomputes running in the background (not modal). */
  rendering = $state(0);
  /** Pyramid level the image view draws now (previews are not finer than this). */
  drawLevel = $state(0);
  // Area binds tone fields directly; retain this small mutable record in snapshots.
  tone = $state<Record<string, ToneParams>>({});
  toneState = $state<ProjectToneState>({ own: [], default: null });
  toneOutliers = $derived(toneOutliers(this.project?.areas ?? [], this.tone, this.toneState));
  toneApplication(id: string, scope: ToneScope) {
    return toneApplication(this.project?.areas ?? [], this.tone, this.toneState, id, scope);
  }
  applyTone(id: string, scope: ToneScope, confirmed = false): boolean {
    if (this.readOnly || this.loadingProject || this.storedCopy || this.remote && !(this.bundle?.[id] || this.publishedAreas[id])) return false;
    const plan = this.toneApplication(id, scope);
    if (!plan?.changed.length || plan.overwrite && !confirmed) return false;
    if(this.remote && plan.changed.some(target=>!(this.bundle?.[target] || this.publishedAreas[target]))) {
      const atlas=this.remote.atlas,project=this.project?.uuid,key=JSON.stringify(displayTone(plan.tone));
      void import('./published-pixels').then(({requirePublishedAreas})=>requirePublishedAreas(this,plan.changed)).then(()=>{
        if(this.remote?.atlas!==atlas || this.project?.uuid!==project || this.readOnly)return;
        if(JSON.stringify(displayTone(this.tone[id] ?? neutralTone()))!==key)throw new Error('Tone changed while loading images. Apply it again.');
        this.applyTone(id,scope,confirmed);
      }).catch(error=>{this.error=String(error);});
      return false;
    }
    this.checkpoint();
    const display = displayTone($state.snapshot(plan.tone)), own = new Set(this.toneState.own);
    for (const target of plan.changed) {
      this.tone[target] = { ...($state.snapshot(this.tone[target] ?? this.params[target]?.tone) ?? neutralTone()), ...display };
      own.add(target);
    }
    this.toneState.own = [...own];
    if (this.toneState.carried) {
      const targets = new Set(plan.targets);
      this.toneState.carried = this.toneState.carried.filter(target => !targets.has(target));
      if (!this.toneState.carried.length) delete this.toneState.carried;
    }
    this.persist();
    return true;
  }
  /** Commit only user tone edits, never a carried value or a render completion. */
  rememberTone(id: string, carry = true) {
    if (!this.tone[id]) return;
    if (!this.toneState.own.includes(id)) this.toneState.own.push(id);
    if (this.toneState.carried) {
      this.toneState.carried = this.toneState.carried.filter(area => area !== id);
      if (!this.toneState.carried.length) delete this.toneState.carried;
    }
    if (carry) this.toneState.default = hasDisplayTone(this.tone[id]) ? { ...neutralTone(), ...displayTone($state.snapshot(this.tone[id])) } : null;
    this.refreshInheritedTone();
    this.persist();
  }
  /** Reviewing an editable image pins its effective tone without an edit or sync event. */
  pinTone(id: string): boolean {
    if (this.readOnly || this.loadingProject || this.storedCopy || !this.project?.areas.some(a=>a.id===id)
      || !this.toneState.default || this.toneState.own.includes(id) || this.remote && !(this.bundle?.[id] || this.publishedAreas[id])) return false;
    const tone = { ...($state.snapshot(this.tone[id] ?? this.params[id]?.tone) ?? neutralTone()), ...displayTone($state.snapshot(this.toneState.default)) };
    this.tone[id] = tone;
    this.toneState.own.push(id);
    this.toneState.carried = [...(this.toneState.carried ?? []), id];
    // Earlier undo entries must not unreview an image. Preserve any historical
    // explicit tone, but pin snapshots where this image was still unset.
    for (const snapshot of [...this.undoStack, ...this.redoStack]) {
      if (!snapshot.toneState.own.includes(id)) {
        snapshot.tone[id] = $state.snapshot(tone);
        snapshot.toneState.own.push(id);
        snapshot.toneState.carried = [...(snapshot.toneState.carried ?? []), id];
      }
    }
    this.persistPrintLabels(); // Project UI metadata only: no image-sync scheduling.
    return true;
  }
  refreshInheritedTone() {
    for (const a of this.project?.areas ?? []) {
      if (!this.toneState.own.includes(a.id))
        this.tone[a.id] = { ...($state.snapshot(this.tone[a.id] ?? (this.remote ? neutralTone() : this.params[a.id]?.tone)) ?? neutralTone()), ...displayTone(this.toneState.default ?? neutralTone()) };
    }
  }
  clearToneDefault() {
    this.checkpoint();
    this.toneState.default = null;
    this.refreshInheritedTone();
    this.persist();
  }
  params = $state<Record<string, AreaParams>>({});
  /** Immutable collections: replace the record/list and edited rows; undo shares them. */
  grains = $state.raw<Record<string, Grain[]>>({});
  /** Which area owns each detected grain (overlapping areas see one grain twice); null with grains in fewer than two areas. */
  ownership = $state<Ownership | null>(null);
  private ownershipTimer: ReturnType<typeof setTimeout> | null = null;
  findings = $state<import('./core/types').Finding[]>([]);
  checkLabels = $state<string[] | null>(null);
  checkLabelsError = $state<string | null>(null);
  mountLabelsCount = $state<number | null>(null);
  renamePrompt = $state<{ oldSample: string; newSample: string; answer: (choice: 'use' | 'keep' | 'cancel') => void } | null>(null);
  checksRequested = $state(false);
  checksRan = $state(false);
  checkPrompt = $state<{ summary: string; answer: (proceed: boolean) => void } | null>(null);
  private printLabelWrite = {};
  printLabels = $state(readLabelOptions(null));
  spots = $state.raw<Spot[]>([]);
  overlays = $state<Record<string, Overlay>>({});
  /** This session's next run number; null = one above the project's (or sample's) highest. */
  nextN = $state<number | null>(null);
  lastPlaced = $state<{ id: string; n: number } | null>(null);
  labels = $state.raw<Label[]>([]);
  private selected = $state<string[]>([]);
  /** A command's provenance survives until the selection changes. */
  shellSelection = $state<{ project: string; spot: string } | null>(null);
  get selection(): string[] { return this.selected; }
  set selection(ids: string[]) {
    if (ids.length !== this.selected.length || ids.some((id, i) => id !== this.selected[i])) this.shellSelection = null;
    this.selected = ids;
  }
  hover = $state<string | null>(null);
  tool = $state<Tool>('select');
  diameter = $state(25);
  busy = $state<{ label: string; progress: Progress | null } | null>(null);
  private _error = $state<string | null>(null);
  get error() { return this._error; }
  set error(value: string | null) { if (!isCancellation(value)) this._error = value; }
  private noticeText = $state<string | null>(null);
  noticeAction = $state<{ label: string; run: () => void } | null>(null);
  /** Set while this tab's project or draft cannot be written to the app's storage (storage-failure.ts). */
  storageWarning = $state<string | null>(null);
  get notice(): string | null { return this.noticeText; }
  set notice(value: string | null) {
    this.noticeAction = null;
    this.noticeText = value;
  }
  /** Viewer preference per project tab, never serialized in the project. */
  showNeighbourGrains = $state(true);
  settings = $state<Settings>(loadSettings());
  get layout(): LayoutPrefs {
    return shared.layout;
  }
  set layout(v: LayoutPrefs) {
    shared.layout = v;
  }
  get link(): LinkSettings {
    return shared.link;
  }
  set link(v: LinkSettings) {
    shared.link = v;
  }
  get serverOverride(): string | null {
    return shared.serverOverride;
  }
  set serverOverride(v: string | null) {
    shared.serverOverride = v;
  }
  /** Results of the linked mount (GET /v1/mounts/{id}/results), in memory only, never saved. */
  results = $state<{ key: string; data: import('./results').MountResults | null; at: string | null; error: string | null; loading: boolean } | null>(null);
  /** The viewer's date choice, shared across tabs, never serialized in the project. */
  get dateChoice(): DateKind { return shared.dateChoice; }
  set dateChoice(v: DateKind) {
    shared.dateChoice = v;
    try { if (canWrite()) localStorage.setItem(DATE_CHOICE_KEY, v); } catch { /* storage may be unavailable */ }
  }
  /** The results layer colours spots by this: 'date' or a metric code. */
  colourBy = $state('date');
  /** A published bundle opened from a server (pixels from its tiles); null for local projects. */
  remote = $state<import('./remote').Remote | null>(null);
  bundle = $state<BundleSources | null>(null);
  /** Exact resident sources; partial readiness is never whole-bundle readiness. */
  publishedAreas = $state<BundleSources>({});
  printSourceVersion = $state(0);
  remoteTiles: import('./remote').RemoteTiles | null = null;
  pixelsLoad = $state<{ done: number; total: number; error: string | null } | null>(null);
  cancelPixelsLoad = $state<(() => void) | null>(null);
  /** True while a bundle from a server is shown read-only (before "Edit a copy"). */
  get readOnly(): boolean {
    return presentation.current === 'viewer' || this.viewMode || !!this.remote?.readOnly;
  }
  /** The last publish of this session, with the server's full answer. */
  lastPublish = $state<(import('./core/types').Published & { response: Record<string, unknown> }) | null>(null);
  get themePref(): ThemePref {
    return shared.themePref;
  }
  get themeChosen(): boolean {
    return shared.themeChosen;
  }
  get systemDark(): boolean {
    return shared.systemDark;
  }
  set systemDark(v: boolean) {
    shared.systemDark = v;
  }
  get hostTheme(): 'light' | 'dark' | null {
    return shared.hostTheme;
  }
  set hostTheme(v: 'light' | 'dark' | null) {
    shared.hostTheme = v;
  }
  get hosted(): boolean {
    return shared.hosted;
  }
  set hosted(v: boolean) {
    shared.hosted = v;
  }

  /** The theme in effect: the shell's when it sets one, else the choice here, else light (system when hosted). */
  get theme(): 'light' | 'dark' {
    if (this.hostTheme) return this.hostTheme;
    const pref = !this.themeChosen && this.hosted ? 'system' : this.themePref;
    return pref === 'system' ? (this.systemDark ? 'dark' : 'light') : pref;
  }

  setTheme(p: ThemePref) {
    shared.themePref = p;
    shared.themeChosen = true;
    try {
      if (canWrite()) localStorage.setItem(THEME_KEY, p);
    } catch {
      /* ignore */
    }
  }
  /** A deep link (`?project=&spot=`) waiting for its package to be opened; `name` is the package, null when unknown here. */
  deepLink = $state<(DeepLink & { name: string | null }) | null>(null);
  /** Spot the canvas should center on once its view is ready (deep links). */
  focusSpot = $state<string | null>(null);
  pendingCommand = $state<ShellCommand | null>(null);
  /** One-shot grain focus; the canvas selects the row and centres its bbox. */
  focusGrain = $state<{ area: string; id: string; flash: boolean } | null>(null);
  flash = $state<{ kind: 'spot' | 'grain'; id: string; area: string } | null>(null);
  layers = $state({ mosaic: true, outlines: true, artifacts: true, numbers: false, spots: true, labels: true, scalebars: false, residuals: false, results: true });
  private undoStack: Snapshot[] = [];
  private redoStack: Snapshot[] = [];
  canUndo = $state(false);
  canRedo = $state(false);
  /** This tab's number (the desktop session is keyed by it). */
  readonly id: number;
  core: Promise<Core>;
  /** Where the project of this tab lives on disk (desktop): a `.gaproj` file or a
   * `.grainatlas/` folder; Save writes there. Null for a package opened on its own. */
  projectPath = $state<{ kind: 'file' | 'folder'; path: string } | null>(null);
  /** Changes since the project was opened or last saved (the tab's dot). */
  dirty = $state(false);
  /** Live re-rendering per area, grains last handed to the core, and the live keys App.svelte
   * compares (actions.ts, App.svelte): per tab, since two projects can have the same area ids. */
  live: Record<string, LiveState> = {};
  syncedGrains: Record<string, string> = {};
  liveKeys: Record<string, string> = {};
  /** Restored recipes must render exactly, without adopting flags from a newer recipe. */
  processingReplay = new Set<string>();
  /** The Canvas view of this tab (restored when the tab is shown again). */
  savedView: { areaId: string; view: import('./canvas/view').View } | null = null;
  mountInset = $state<import('./mount-inset').InsetState>();
  /** Tab-owned effects survive screen changes and are disposed when this tab closes. */
  readonly stopNumbering: () => void;

  constructor(id: number) {
    this.id = id;
    this.sync = new SyncSession(this);
    this.tims = new TimsSession(this);
    this.core = newCore(id);
    this.stopNumbering = $effect.root(() => {
      const stopTims = this.tims.start();
      $effect(() => { this.sync.refreshAutomatic(); });
      let context: { area: string | null; sample: string } | null = null;
      let project: string | null = null;
      $effect(() => {
        const uuid = this.project?.uuid ?? null;
        if (uuid !== project) {
          this.nextN = null;
          this.lastPlaced = null;
          project = uuid;
        }
      });
      $effect(() => {
        const area = this.areaId;
        const record = this.project?.areas.find((a) => a.id === area);
        const sample = record?.sample || record?.name || '';
        if (this.settings.n_per_sample && context && (context.area !== area || context.sample !== sample)) this.nextN = null;
        context = { area, sample };
      });
      $effect(() => {
        const last = this.lastPlaced;
        if (last && !this.spots.some((s) => s.id === last.id)) {
          if (this.nextN === last.n + 1) this.nextN = last.n;
          this.lastPlaced = null;
        }
      });
      return stopTims;
    });
  }

  /** The tab's name: the project, else the package or the published bundle. */
  get title(): string {
    return this.remote?.atlas.name || this.project?.name || this.pkg?.name || this.pendingLoose?.name || 'New tab';
  }

  /** Nothing open: a drop or a command-line path may open here instead of in a new tab. */
  get empty(): boolean {
    return !this.pkg && !this.project && !this.remote && !this.pendingLoose && !this.busy && !this.packageSource;
  }

  get area(): AreaRecord | null {
    return this.project?.areas.find((a) => a.id === this.areaId) ?? null;
  }

  get areaMeta() {
    return this.pkg?.areas.find((a) => a.id === this.areaId) ?? null;
  }

  /** The mount whose results are shown: the one the server named for a published bundle
   * (`?mount=`), else the project's link. */
  get mountId(): string | null {
    return this.remote?.mount ?? this.project?.upbdb.mount_id ?? null;
  }

  /** The UPbDB server in effect, or null. */
  get server(): string | null {
    return resolveServer(this.serverOverride, this.link.server);
  }

  saveLayout() {
    if (!canWrite()) return;
    try {
      saveLayout(localStorage, $state.snapshot(this.layout));
    } catch {
      /* ignore */
    }
  }

  /** Forgets panel positions and open states; the desktop window goes back to 1280 x 800, centred. */
  async resetLayout() {
    if (!canWrite()) return;
    try {
      resetLayoutStorage(localStorage);
    } catch {
      /* ignore */
    }
    this.layout = structuredClone(DEFAULT_LAYOUT);
    await (await this.core).resetWindow();
  }

  saveLink() {
    saveLink($state.snapshot(this.link) as LinkSettings);
  }

  saveSettings() {
    if (!canWrite()) return;
    try {
      const { area_patterns: _patterns, ...defaults } = this.settings;
      localStorage.setItem('grainatlas.settings', JSON.stringify(defaults));
    } catch {
      /* ignore */
    }
  }

  async run<T>(label: string, f: (onProgress: (p: Progress) => void) => Promise<T>): Promise<T | undefined> {
    this.busy = { label, progress: null };
    this.error = null;
    try {
      return await f((p) => {
        if (this.busy) this.busy = { label, progress: p };
      });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (!isCancellation(e)) this.error = msg;
      return undefined;
    } finally {
      this.busy = null;
    }
  }

  async cancel() {
    if (this.cancelTask) { this.cancelTask(); return; }
    (await this.core).cancel();
  }

  // ---- undo / redo over spots, labels and grains ----------------------------
  // Base plans can contain thousands of polygons. Checkpoints share an immutable
  // snapshot until the recipe itself changes; spot edits must not walk it again.
  private printItemsSnapshot = $derived($state.snapshot(this.project?.print_items));
  private printSheetsSnapshot = $derived.by(()=>{const value=this.project?.print_sheets;return value && Object.isFrozen(value) ? value : $state.snapshot(value);});
  private snap(): Snapshot {
    return { spots: this.spots, labels: this.labels, grains: this.grains, tone: $state.snapshot(this.tone) as Record<string, ToneParams>, toneState: $state.snapshot(this.toneState), processing: Object.fromEntries(Object.entries($state.snapshot(this.params)).map(([id,p])=>[id,{photometric:p.photometric,blend:p.blend}])), image_edits: $state.snapshot(this.project?.image_edits), print_sheets: this.printSheetsSnapshot, print_items: this.printItemsSnapshot };
  }
  /** Transient transaction generation; never saved in a project. */
  historyRevision = 0;
  private historyRestored = new Set<() => void>();
  onHistoryRestore(listener: () => void) { this.historyRestored.add(listener); return () => { this.historyRestored.delete(listener); }; }
  /** Call before every edit. */
  checkpoint() {
    this.historyRevision++;
    this.undoStack.push(this.snap());
    if (this.undoStack.length > 200) this.undoStack.shift();
    this.redoStack = [];
    this.canUndo = true;
    this.canRedo = false;
    this.persist();
  }
  clearHistory() { this.historyRevision++; toneWork.end(); flushWrites(); this.undoStack = []; this.redoStack = []; this.canUndo = false; this.canRedo = false; this.discardUndo = null; this.processingReplay.clear(); }
  private restore(s: Snapshot) {
    this.spots = s.spots;
    this.labels = s.labels;
    this.grains = s.grains;
    this.tone = s.tone;
    this.toneState = s.toneState;
    for(const [id,p] of Object.entries(s.processing??{}))if(this.params[id]) {
      if (JSON.stringify([this.params[id].photometric,this.params[id].blend]) !== JSON.stringify([p.photometric,p.blend])) this.processingReplay.add(id);
      this.params[id]={...this.params[id],...p};
    }
    if (this.project) {
      if (s.image_edits !== undefined) this.project.image_edits = s.image_edits;
      else delete this.project.image_edits;
      if (s.print_sheets !== undefined) this.project.print_sheets = s.print_sheets;
      else delete this.project.print_sheets;
      if (s.print_items !== undefined) this.project.print_items = s.print_items;
      else delete this.project.print_items;
    }
    this.selection = this.selection.filter((id) => this.spots.some((x) => x.id === id) || this.labels.some((x) => x.id === id));
  }
  undo() {
    const s = this.undoStack.pop();
    if (!s) return;
    this.historyRevision++;
    this.redoStack.push(this.snap());
    this.restore(s);
    this.canUndo = this.undoStack.length > 0;
    this.canRedo = true;
    for (const listener of this.historyRestored) listener();
    this.persist();
  }
  redo() {
    const s = this.redoStack.pop();
    if (!s) return;
    this.historyRevision++;
    this.undoStack.push(this.snap());
    this.restore(s);
    this.canUndo = true;
    this.canRedo = this.redoStack.length > 0;
    for (const listener of this.historyRestored) listener();
    this.persist();
  }

  /** Recomputes cross-area ownership shortly after the grains change (in the background). */
  refreshOwnership() {
    if (this.ownershipTimer) clearTimeout(this.ownershipTimer);
    this.ownershipTimer = setTimeout(async () => {
      // Raw grain rows are immutable (also shared by undo and fullProject).
      // Core transport owns its boundary copy; snapshotting here walks every
      // polygon a second time before that copy.
      const grains = this.grains;
      if (Object.values(grains).filter((g) => g.length).length < 2 || this.readOnly) {
        this.ownership = null;
        return;
      }
      try {
        this.ownership = await (await this.core).ownership(grains);
      } catch (e) {
        // Areas without stage positions have no ownership.
        console.warn('ownership:', e);
        this.ownership = null;
      }
    }, 400);
  }

  /** Plain saved project. Grains, spots and labels share immutable UI references;
   * consumers must replace rows rather than mutate them (as with undo snapshots). */
  fullProject(flushTone = true): Project | null {
    // Explicit saves/exports finish the gesture; automatic writes must never
    // end a new drag because an older background callback happened to run.
    if (flushTone) { toneWork.end(); flushWrites(); }
    if (!this.project) return null;
    // The adopted UI record can contain the original mount geometry. It is replaced
    // below, so never walk it while snapshotting the small mutable core record.
    const record = { ...this.project };
    if ('grainatlas_ui' in record) record.grainatlas_ui = null;
    const recipe = record.print_sheets;
    if ('print_sheets' in record) record.print_sheets = undefined;
    const p = $state.snapshot(record) as Project;
    if ('print_sheets' in record) p.print_sheets = recipe && !Object.isFrozen(recipe) ? $state.snapshot(recipe) : recipe;
    // Segmentation controls are UI-held until the next run; save edits immediately too.
    for (const a of p.areas) {
      if(this.tone[a.id] && (!this.remote || this.bundle?.[a.id] || this.publishedAreas[a.id])) a.params.tone=$state.snapshot(this.tone[a.id]);
      const segment = this.params[a.id]?.segment;
      if (segment) a.params.segment = { ...$state.snapshot(segment), signal: segment.signal ?? null };
    }
    p.settings = $state.snapshot(this.settings) as Settings;
    const overlays = Object.fromEntries(Object.entries($state.snapshot(this.overlays)).map(([k, o]) => [k, { ...o, url: null }]));
    p['grainatlas_ui'] = { grains: grainMapWithoutBlankArtifacts(this.grains), spots: this.spots, labels: this.labels, tone: $state.snapshot(this.tone), ...projectToneUI($state.snapshot(this.toneState)), overlays, ...labelUI($state.snapshot(this.printLabels)) };
    const pending = Object.fromEntries(p.areas.filter(a => a.placement && this.params[a.id]
      && stitchSettingsChanged(a.params.stitch, this.params[a.id].stitch)).map(a => [a.id, $state.snapshot(this.params[a.id].stitch)]));
    if (Object.keys(pending).length) (p.grainatlas_ui as Record<string, unknown>).stitch_settings = pending;
    if (Object.keys(this.stitchSources).length) (p.grainatlas_ui as Record<string, unknown>).stitch_sources = $state.snapshot(this.stitchSources);
    const adopted = $state.snapshot({ grainatlas_ui: {
      tone: (this.project.grainatlas_ui as { tone?: unknown } | undefined)?.tone,
      bundle_tone: (this.project.grainatlas_ui as { bundle_tone?: unknown } | undefined)?.bundle_tone,
    } }) as unknown as Project;
    saveBundleTones(p, $state.snapshot(this.bundle ?? (Object.keys(this.publishedAreas).length ? this.publishedAreas : null)), $state.snapshot(this.params), $state.snapshot(this.tone), adopted);
    if(this.remote && !this.bundle) {
      // An inherited display can be changed before its area is resident. Keep
      // baked publication values in the record; tone_defaults carries that edit.
      const ui=p.grainatlas_ui as {tone:Record<string,ToneParams>};
      const raw=(adopted.grainatlas_ui as {tone?:Record<string,ToneParams>})?.tone ?? {};
      for(const a of p.areas)if(!this.publishedAreas[a.id]) {
        if(Object.hasOwn(raw,a.id))ui.tone[a.id]=raw[a.id];else delete ui.tone[a.id];
      }
    }
    return p;
  }

  /** Keep unsaved changes per saved location, or per package for a package opened alone. */
  private tonePersistence = {};
  private syncWrite = {};
  private toneWatch = {};
  private toneObserved = new Map<string, string>();
  /** The observer tracks only the active record; serialization happens at idle. */
  watchTone(id: string) {
    if (!this.toneObserved.has(id)) { this.toneObserved.set(id, JSON.stringify(this.tone[id])); return; }
    toneWork.defer(this.toneWatch, () => {
      if (JSON.stringify(this.tone[id]) !== this.toneObserved.get(id)) this.persist();
    }, true);
  }
  persist() {
    if (this.readOnly || this.loadingProject || this.storedCopy) return;
    this.dirty = true;
    if (toneWork.active) toneWork.defer(this.tonePersistence, () => this.persistNow(), true);
    else this.persistNow();
  }
  private persistNow() {
    toneWork.cancel(this.tonePersistence);
    if (this.readOnly || this.loadingProject || this.storedCopy) return;
    if (this.areaId) this.toneObserved.set(this.areaId, JSON.stringify(this.tone[this.areaId]));
    this.sync.imagesEdited();
    this.dirty = true;
    const uuid = this.project?.uuid;
    const path = this.projectPath?.path ?? null;
    deferredWrites.enqueue(this, () => {
      // An open or save may have happened since this write was queued.
      if (this.readOnly || this.loadingProject || this.storedCopy || !this.dirty || this.project?.uuid !== uuid || (this.projectPath?.path ?? null) !== path) return;
      if (toneWork.active) { toneWork.defer(this.tonePersistence, () => this.persistNow(), true); return; }
      const p = this.fullProject(false);
      if (p) {
        appStorage.track(this, 'project', () => persistProject(p, path, undefined, undefined, true));
        // Keep diff/projection work out of the project serialization task.
        // flushWrites still drains project → diff → draft synchronously.
        deferredWrites.enqueue(this.syncWrite, () => {
          if (!this.readOnly && !this.loadingProject && !this.storedCopy && this.project?.uuid === uuid && (this.projectPath?.path ?? null) === path) this.sync.track();
        });
      }
    });
  }

  /** Stitch completion must reach a committed file/IndexedDB write before returning. */
  async persistDurably(): Promise<boolean> {
    if (this.readOnly || this.loadingProject || this.storedCopy || !this.project) return false;
    toneWork.end(); flushWrites();
    this.sync.imagesEdited();
    this.dirty = true;
    const p = this.fullProject();
    if (!p) return false;
    const path = this.projectPath?.path ?? null;
    const saved = await appStorage.trackDurable(this, 'project', () => persistProject(p, path, undefined, undefined, true));
    if (this.project?.uuid !== p.uuid || (this.projectPath?.path ?? null) !== path) return false;
    this.sync.track();
    return saved;
  }

  /** Presentation-only changes never schedule sync work. Read-only views keep these in memory. */
  persistPrintLabels() {
    if (this.readOnly || this.loadingProject || this.storedCopy) return;
    this.dirty = true;
    const uuid = this.project?.uuid, path = this.projectPath?.path ?? null;
    deferredWrites.enqueue(this.printLabelWrite, () => {
      if (this.readOnly || this.loadingProject || this.storedCopy || this.project?.uuid !== uuid || (this.projectPath?.path ?? null) !== path) return;
      if (toneWork.active) { toneWork.defer(this.printLabelWrite, () => this.persistPrintLabels(), true); return; }
      const p = this.fullProject(false);
      if (p) {
        appStorage.track(this, 'project', () => persistProject(p, path, undefined, undefined, true));
        this.sync.trackPrintRecipe();
      }
    });
  }

  flushPersistence() { toneWork.end(); flushWrites(); }

  /** Restores UI-held parts of a saved project. */
  adopt(p: Project) {
    toneWork.cancel(this.toneWatch); toneWork.cancel(this.tonePersistence);
    this.toneObserved.clear();
    // Bundles and files written before the UPbDB rename carry no `upbdb` link: start it
    // empty (the sync check fills the mount from the server) instead of failing later.
    p.upbdb ??= { mount_id: null };
    this.settings.naming_pattern = p.settings?.naming_pattern ?? this.settings.naming_pattern;
    this.settings.area_patterns = p.settings?.area_patterns ?? {};
    this.settings.n_per_sample = p.settings?.n_per_sample ?? false;
    this.nextN = null;
    this.lastPlaced = null;
    this.findings = [];
    this.checkLabels = null;
    this.checkLabelsError = null;
    this.mountLabelsCount = null;
    this.checksRan = false;
    const ui = p['grainatlas_ui'] as { grains?: Record<string, Grain[]>; spots?: Spot[]; labels?: Label[]; tone?: Record<string, ToneParams>; overlays?: Record<string, Overlay>; stitch_settings?: Record<string, AreaParams['stitch']>; stitch_sources?: Record<string, StitchSource> } | undefined;
    this.printLabels = readLabelOptions(ui);
    if (ui?.overlays) this.overlays = ui.overlays;
    if (ui?.grains) this.grains = grainMapWithoutBlankArtifacts(ui.grains);
    if (ui?.spots) this.spots = ui.spots;
    this.diameter = nextSpotDiameter(this.spots, this.areaId, this.settings.default_diameter_um);
    if (ui?.labels) this.labels = ui.labels;
    this.tone = $state.snapshot(ui?.tone ?? {});
    this.toneState = readProjectTone(p);
    if (this.toneState.default) for (const a of p.areas) {
      if (!this.toneState.own.includes(a.id)) this.tone[a.id] = { ...a.params.tone, ...displayTone($state.snapshot(this.toneState.default)) };
    }
    this.stitchSources = ui?.stitch_sources ?? {};
    for (const a of p.areas) {
      this.params[a.id] = JSON.parse(JSON.stringify(a.params));
      if (ui?.stitch_settings?.[a.id]) this.params[a.id].stitch = { ...a.params.stitch, ...ui.stitch_settings[a.id] };
    }
    this.sync.opened();
  }
}

export type { AppState };

/** The tabs of this window, in their order, and the active one. */
class Tabs {
  list = $state.raw<AppState[]>([]);
  activeId = $state(0);
  private next = 1;

  constructor() {
    this.add();
  }

  get active(): AppState {
    return this.list.find((t) => t.id === this.activeId) ?? this.list[0];
  }

  /** A new, empty tab after the active one (or at the end), made active. */
  add(): AppState {
    toneWork.end(); flushWrites();
    const t = new AppState(this.next++);
    const i = this.list.findIndex((x) => x.id === this.activeId);
    const list = [...this.list];
    list.splice(i < 0 ? list.length : i + 1, 0, t);
    this.list = list;
    this.activeId = t.id;
    return t;
  }

  select(id: number) {
    toneWork.end(); flushWrites();
    if (this.list.some((t) => t.id === id)) this.activeId = id;
  }

  /** Cmd+1..8 select that tab, Cmd+9 the last (as in browsers). */
  selectIndex(i: number) {
    toneWork.end(); flushWrites();
    const t = i >= 8 ? this.list[this.list.length - 1] : this.list[i];
    if (t) this.activeId = t.id;
  }

  /** Moves a tab to position `to` (drag and drop in the tab bar). */
  move(id: number, to: number) {
    const list = this.list.filter((t) => t.id !== id);
    const t = this.list.find((x) => x.id === id);
    if (!t) return;
    list.splice(Math.max(0, Math.min(to, list.length)), 0, t);
    this.list = list;
  }

  /** Drops a tab and its core (the caller asked about unsaved changes). The last tab is replaced
   * by an empty one: the window always has a tab. */
  remove(id: number) {
    toneWork.end(); flushWrites();
    const i = this.list.findIndex((t) => t.id === id);
    if (i < 0) return;
    const [t] = this.list.slice(i, i + 1);
    printCache.clearOwner(t.id, true);
    printAhead(t).clear();cancelWarmOpening(t,true);
    t.cancelPixelsLoad?.();
    t.stopNumbering();
    t.sync.dispose();
    const list = this.list.filter((x) => x.id !== id);
    this.list = list;
    if (this.activeId === id) {
      if (list.length) this.activeId = list[Math.min(i, list.length - 1)].id;
      else this.add();
    }
    void t.core.then((c) => c.dispose()).catch(() => {});
  }
}

export const tabs = new Tabs();

/** The active tab, read once: what an action that awaits keeps working on. */
export function current(): AppState {
  return tabs.active;
}

/**
 * The active tab, followed live: every property read goes to the tab active at that moment (and
 * Svelte tracks the switch), methods run on that tab.
 */
export const app: AppState = new Proxy({} as AppState, {
  get(_, k) {
    const t = tabs.active;
    const v = Reflect.get(t, k, t);
    return typeof v === 'function' ? v.bind(t) : v;
  },
  set(_, k, v) {
    const t = tabs.active;
    return Reflect.set(t, k, v, t);
  },
  has(_, k) {
    return k in tabs.active;
  },
});
